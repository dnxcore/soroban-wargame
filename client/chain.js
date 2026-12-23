// Thin helpers over the Stellar SDK, shared by the scripts and the play page.
import {
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  contract,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { toHex } from "./hex.js";
import { NETWORK } from "./network.js";

export const server = new rpc.Server(NETWORK.rpcUrl);

/** A signer for a key held in this process: throwaway testnet keys only. */
export function keypairSigner(keypair = Keypair.random()) {
  return {
    publicKey: keypair.publicKey(),
    ...contract.basicNodeSigner(keypair, NETWORK.passphrase),
  };
}

/** Create and fund a testnet account. A no-op if the account already exists. */
export async function fund(address) {
  const exists = await server.getAccount(address).then(
    () => true,
    () => false,
  );
  if (exists) return;
  const response = await fetch(`${NETWORK.friendbotUrl}/?addr=${encodeURIComponent(address)}`);
  if (!response.ok) {
    throw new Error(`Friendbot could not fund ${address} (HTTP ${response.status}). Try again in a minute.`);
  }
}

/** A client for any deployed contract; its methods come from the on-chain spec. */
export function connect(contractId, signer) {
  return contract.Client.from({
    contractId,
    networkPassphrase: NETWORK.passphrase,
    rpcUrl: NETWORK.rpcUrl,
    publicKey: signer?.publicKey,
    signTransaction: signer?.signTransaction,
  });
}

/** A contract call that the chain (or its simulation) rejected. */
export class CallFailed extends Error {
  constructor(method, detail, code) {
    super(`${method} failed${detail ? `: ${detail}` : ""}`);
    this.method = method;
    this.code = code;
  }
}

export function failure(method, error, errorNames) {
  if (error instanceof CallFailed) return error;
  const text = String(error?.message ?? error);
  const match = text.match(/Error\(Contract, #(\d+)\)/);
  if (match) {
    const code = Number(match[1]);
    return new CallFailed(method, errorNames?.[code] ?? `contract error #${code}`, code);
  }
  return new CallFailed(method, text.split("\n")[0]);
}

async function assemble(client, method, args, errorNames) {
  if (typeof client[method] !== "function") {
    throw new CallFailed(method, "the contract has no such function");
  }
  let tx;
  try {
    tx = await (args && Object.keys(args).length ? client[method](args) : client[method]());
  } catch (error) {
    throw failure(method, error, errorNames);
  }
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
    throw failure(method, tx.simulation.error, errorNames);
  }
  return tx;
}

const unwrap = (value) => (value && typeof value.unwrap === "function" ? value.unwrap() : value);

/** Simulate a read-only call and return its result. Nothing is signed or sent. */
export async function read(client, method, args, errorNames) {
  const tx = await assemble(client, method, args, errorNames);
  return unwrap(tx.result);
}

/**
 * The same authorization entries with every sub-call removed: the signer
 * approves the call they make, and nothing that call does in turn.
 */
export function rootAuthOnly(entries) {
  return entries.map(
    (entry) =>
      new xdr.SorobanAuthorizationEntry({
        credentials: entry.credentials,
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: entry.rootInvocation.function,
          subInvocations: [],
        }),
      }),
  );
}

/** True when signing would approve more than the single call being made. */
export const approvesSubCalls = (entries) =>
  entries.some((entry) => entry.rootInvocation.subInvocations.length > 0);

/** Sign a built transaction, send it, and wait until it is in a ledger. */
export async function signAndWait(transaction, signer, method) {
  const signed = await signer.signTransaction(transaction.toXDR(), {
    networkPassphrase: NETWORK.passphrase,
  });
  const sent = await server.sendTransaction(
    TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK.passphrase),
  );
  if (sent.status !== "PENDING") {
    throw new CallFailed(method, `the network refused the transaction (${sent.status})`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (final.status !== "SUCCESS") {
    throw new CallFailed(method, `transaction ${sent.hash} ended as ${final.status}`);
  }
  return { hash: sent.hash, final };
}

/**
 * Rebuild an assembled call so that it authorizes only its top level, then
 * simulate again: with entries supplied, the network enforces them and reports
 * what the call really touches.
 */
async function sendRootAuthOnly(tx, signer, method, errorNames) {
  const [operation] = tx.built.operations;
  const draft = new TransactionBuilder(await server.getAccount(signer.publicKey), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK.passphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({ func: operation.func, auth: rootAuthOnly(operation.auth) }),
    )
    .setTimeout(180)
    .build();
  const simulation = await server.simulateTransaction(draft);
  if (rpc.Api.isSimulationError(simulation)) throw failure(method, simulation.error, errorNames);
  const assembled = rpc.assembleTransaction(draft, simulation).build();
  const { hash } = await signAndWait(assembled, signer, method);
  return { hash };
}

async function sendAssembled(tx, method, errorNames) {
  let sent;
  try {
    // `force` lets calls that change nothing still be sent.
    sent = await tx.signAndSend({ force: true });
  } catch (error) {
    throw failure(method, error, errorNames);
  }
  const hash = sent.sendTransactionResponse?.hash;
  const status = sent.getTransactionResponse?.status;
  if (status !== "SUCCESS") {
    throw new CallFailed(method, `transaction ${hash} ended as ${status}`);
  }
  return { result: unwrap(sent.result), hash };
}

/**
 * Sign, send and wait for a call. Returns its result and transaction hash.
 * Options: `rootOnly` signs the call but none of its sub-calls (`signer` is then
 * required); `refuseSubCalls` refuses to sign anything that would approve one.
 */
export async function invoke(client, method, args, errorNames, options = {}) {
  const tx = await assemble(client, method, args, errorNames);
  if (options.refuseSubCalls && approvesSubCalls(tx.built.operations[0].auth ?? [])) {
    throw new CallFailed(
      method,
      "refused to sign: this call would also approve other calls in your name",
    );
  }
  if (options.rootOnly) return sendRootAuthOnly(tx, options.signer, method, errorNames);
  return sendAssembled(tx, method, errorNames);
}

/**
 * Do whatever the call needs: a call that changes nothing is only simulated
 * (no `hash`), anything else is signed and sent.
 */
export async function call(client, method, args, errorNames, options = {}) {
  const tx = await assemble(client, method, args, errorNames);
  if (tx.isReadCall) return { result: unwrap(tx.result) };
  if (options.rootOnly) return sendRootAuthOnly(tx, options.signer, method, errorNames);
  return sendAssembled(tx, method, errorNames);
}

/** Upload contract code and return its hash (hex). */
export async function uploadWasm(signer, wasm) {
  const draft = new TransactionBuilder(await server.getAccount(signer.publicKey), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK.passphrase,
  })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(180)
    .build();
  let prepared;
  try {
    prepared = await server.prepareTransaction(draft);
  } catch (error) {
    throw failure("upload", error);
  }
  const { hash, final } = await signAndWait(prepared, signer, "upload");
  return { wasmHash: toHex(scValToNative(final.returnValue)), hash };
}
