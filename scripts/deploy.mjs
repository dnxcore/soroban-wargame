#!/usr/bin/env node
// Deploy the wargame to Stellar testnet:  npm run deploy
// (`deploy` builds the WASM first.) Writes deployments/testnet.json.
// KEEP_DAYS sets how long the contracts are kept alive (default 120, 0 to skip).
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Address, Asset, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { server } from "../client/chain.js";
import { LEVELS } from "../client/levels.js";
import { NETWORK, contractUrl } from "../client/network.js";
import { codeKey, keepAlive } from "./keep-alive.mjs";
import { deployerKey, deploymentFile, ensureFunds, root, send, transactions } from "./testnet.mjs";

const keepDays = Number(process.env.KEEP_DAYS ?? 120);

const deployer = await deployerKey();
console.log(`Deployer: ${deployer.publicKey()} (testnet)`);
await ensureFunds(deployer, 0n);

/** Upload a contract's WASM unless that exact code is already on the network. */
async function upload(crate) {
  const code = await readFile(new URL(`target/wasm32v1-none/release/${crate}.wasm`, root));
  const hash = createHash("sha256").update(code).digest("hex");
  const { entries } = await server.getLedgerEntries(codeKey(hash));
  if (entries.length) console.log(`${`upload ${crate}`.padEnd(34)} already on testnet`);
  else await send(`upload ${crate}`, deployer, Operation.uploadContractWasm({ wasm: code }));
  return hash;
}

async function create(crate, wasmHash, constructorArgs) {
  const result = await send(
    `deploy ${crate}`,
    deployer,
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash: Buffer.from(wasmHash, "hex"),
      constructorArgs,
    }),
  );
  return { id: scValToNative(result.returnValue), ledger: result.ledger };
}

const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
const address = (id) => new Address(id).toScVal();

const levels = [];
for (const level of LEVELS) {
  levels.push({
    id: level.id,
    name: level.name,
    wasmHash: await upload(level.crate),
    // The reference fix, so it can be examined without a Rust toolchain.
    patchHash: await upload(level.patchCrate),
  });
}
const wasmHashes = {
  factory: await upload("wargame_factory"),
  judge: await upload("wargame_judge"),
  examiner: await upload("wargame_examiner"),
  puppet: await upload("wargame_puppet"),
  playToken: await upload("wargame_play_token"),
};

// The asset the levels may use: testnet's native XLM contract.
const token = Asset.native().contractId(NETWORK.passphrase);
const factory = await create("wargame_factory", wasmHashes.factory, [
  xdr.ScVal.scvVec(levels.map((level) => bytes(level.wasmHash))),
  address(token),
]);
const examiner = await create("wargame_examiner", wasmHashes.examiner, [
  bytes(wasmHashes.puppet),
  bytes(wasmHashes.playToken),
]);
const judge = await create("wargame_judge", wasmHashes.judge, [
  address(factory.id),
  address(examiner.id),
]);

const deployment = {
  network: "testnet",
  networkPassphrase: NETWORK.passphrase,
  deployedAt: new Date().toISOString(),
  deployer: deployer.publicKey(),
  token,
  factory: factory.id,
  judge: judge.id,
  examiner: examiner.id,
  judgeLedger: judge.ledger,
  levels,
  wasmHashes,
  transactions,
};
const save = () => writeFile(deploymentFile, `${JSON.stringify(deployment, null, 2)}\n`);
await mkdir(new URL("deployments/", root), { recursive: true });
await save();

if (keepDays > 0) {
  console.log(`\nKeeping the contracts alive for ${keepDays} days...`);
  await keepAlive(deployment, deployer, keepDays);
  await save();
}

console.log(`\nFactory  ${contractUrl(factory.id)}`);
console.log(`Judge    ${contractUrl(judge.id)}`);
console.log(`Examiner ${contractUrl(examiner.id)}`);
console.log("Wrote deployments/testnet.json");
