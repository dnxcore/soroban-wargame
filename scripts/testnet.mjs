// Deployment plumbing: keys, funding, and transactions whose rent may not fit
// in an ordinary fee.
//
// A transaction's `fee` field is 32 bits (about 429 XLM). When testnet's live
// state is above its target size, rent for uploading even a 2 KB contract can
// be several times that. A fee-bump transaction carries a 64-bit fee, so such
// transactions are sent wrapped in one.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { server } from "../client/chain.js";
import { NETWORK, txUrl } from "../client/network.js";

export const root = new URL("../", import.meta.url);
export const deploymentFile = new URL("deployments/testnet.json", root);
export const solvesFile = new URL("deployments/testnet-solves.json", root);
const keyFile = new URL(".keys/soroban-wargame-deployer.secret", root);
const STROOPS = 10_000_000n;
const MAX_UINT32 = 4_294_967_295n;

/** The throwaway deployer key: from DEPLOYER_SECRET, or a git-ignored file. */
export async function deployerKey() {
  if (process.env.DEPLOYER_SECRET) return Keypair.fromSecret(process.env.DEPLOYER_SECRET);
  try {
    return Keypair.fromSecret((await readFile(keyFile, "utf8")).trim());
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const keypair = Keypair.random();
  await mkdir(new URL(".keys/", root), { recursive: true });
  await writeFile(keyFile, `${keypair.secret()}\n`, { mode: 0o600 });
  return keypair;
}

/** Records every transaction sent, so deployments can be checked on-chain. */
export const transactions = [];

function record(step, hash) {
  transactions.push({ step, hash });
  console.log(`${step.padEnd(34)} ${txUrl(hash)}`);
}

async function friendbot(address) {
  const response = await fetch(`${NETWORK.friendbotUrl}/?addr=${address}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Friendbot could not fund ${address}: ${body.detail ?? response.status}`);
  }
  return body.hash;
}

/** Spendable XLM, in stroops, leaving a small reserve. */
async function spendable(address) {
  try {
    const entry = await server.getAccountEntry(address);
    return BigInt(entry.balance.toString()) - 5n * STROOPS;
  } catch {
    return null;
  }
}

/**
 * Make sure `keypair` holds at least `needed` stroops of test XLM. Friendbot
 * funds an address once, so extra funds come from fresh accounts merged in.
 */
export async function ensureFunds(keypair, needed) {
  if ((await spendable(keypair.publicKey())) === null) {
    record("fund deployer (friendbot)", await friendbot(keypair.publicKey()));
  }
  while ((await spendable(keypair.publicKey())) < needed) {
    const donor = Keypair.random();
    record("fund donor (friendbot)", await friendbot(donor.publicKey()));
    const merge = new TransactionBuilder(await server.getAccount(donor.publicKey()), {
      fee: BASE_FEE,
      networkPassphrase: NETWORK.passphrase,
    })
      .addOperation(Operation.accountMerge({ destination: keypair.publicKey() }))
      .setTimeout(120)
      .build();
    merge.sign(donor);
    await settle("merge donor into deployer", merge);
  }
}

async function settle(step, tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") {
    const reason = sent.errorResult?.toXDR?.("base64") ?? "";
    throw new Error(`${step}: send returned ${sent.status} ${reason}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (result.status !== "SUCCESS") {
    throw new Error(`${step}: transaction ${sent.hash} ended as ${result.status}`);
  }
  record(step, sent.hash);
  return result;
}

/** Simulate, sign and send one Soroban operation, fee-bumping it if needed. */
export async function send(step, keypair, operation, sorobanData) {
  const builder = new TransactionBuilder(await server.getAccount(keypair.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK.passphrase,
  })
    .addOperation(operation)
    .setTimeout(180);
  if (sorobanData) builder.setSorobanData(sorobanData);
  const draft = builder.build();

  const simulation = await server.simulateTransaction(draft);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(`${step}: ${simulation.error.split("\n")[0]}`);
  }
  const data = simulation.transactionData.build();
  // 5% headroom: rent moves from ledger to ledger. Unused resource fee is refunded.
  const resourceFee = data.resourceFee + data.resourceFee / 20n;
  data.resourceFee = resourceFee;
  await ensureFunds(keypair, resourceFee + STROOPS);

  // Assemble with a placeholder fee (the builder rejects fees above 32 bits),
  // then put the real resource data and fee into the envelope.
  simulation.minResourceFee = "0";
  simulation.transactionData.setResourceFee(0);
  const envelope = rpc.assembleTransaction(draft, simulation).build().toEnvelope();
  envelope.v1.tx.ext = xdr.TransactionExt.sorobanData(data);

  const needsBump = resourceFee + BigInt(BASE_FEE) > MAX_UINT32;
  envelope.v1.tx.fee = Number(needsBump ? 1_000n : resourceFee + BigInt(BASE_FEE));
  const tx = TransactionBuilder.fromXDR(envelope.toXDR("base64"), NETWORK.passphrase);
  tx.sign(keypair);
  if (!needsBump) return settle(step, tx);

  const bump = TransactionBuilder.buildFeeBumpTransaction(
    keypair,
    "2000",
    tx,
    NETWORK.passphrase,
  ).toEnvelope();
  bump.feeBump.tx.fee = resourceFee + 10_000n;
  bump.feeBump.signatures.length = 0;
  const outer = TransactionBuilder.fromXDR(bump.toXDR("base64"), NETWORK.passphrase);
  outer.sign(keypair);
  return settle(step, outer);
}
