#!/usr/bin/env node
// Reference solver:  npm run solve -- <1..5|all> [--record]
// Makes a throwaway testnet account, then for each level: creates an instance,
// runs the exploit against it, and submits it to the judge.
// --record writes the result to deployments/testnet-solves.json.
import { readFile } from "node:fs/promises";
import { fund, keypairSigner } from "../client/chain.js";
import { EXPLOITS } from "../client/exploits/index.js";
import { createInstance, session, submit } from "../client/game.js";
import { LEVELS, levelById } from "../client/levels.js";
import { contractUrl, txUrl } from "../client/network.js";
import { saveRecord } from "./record.mjs";

const [choice, ...flags] = process.argv.slice(2);
const chosen = choice === "all" ? LEVELS : [levelById(choice)].filter(Boolean);
if (!chosen.length) {
  console.error("Usage: npm run solve -- <1|2|3|4|5|all> [--record]");
  process.exit(1);
}

const deployment = JSON.parse(
  await readFile(new URL("../deployments/testnet.json", import.meta.url), "utf8"),
);

const signer = keypairSigner();
console.log(`Player (throwaway testnet key): ${signer.publicKey}`);
await fund(signer.publicKey);

const solves = [];
for (const level of chosen) {
  console.log(`\nLevel ${level.id}: ${level.name} (${level.bug})`);
  const transactions = [];
  const log = (label, hash) => {
    transactions.push({ step: label, hash });
    console.log(`  ${label.padEnd(9)} ${txUrl(hash)}`);
  };

  const { instance, hash } = await createInstance(deployment, signer, level.id);
  console.log(`  instance  ${contractUrl(instance)}`);
  log("create", hash);

  const target = await session(instance, signer, log);
  await EXPLOITS[level.id]({ level: target, player: signer.publicKey });
  console.log(`  is_solved ${await target.read("is_solved")}`);

  const submitted = await submit(deployment, signer, instance);
  log("submit", submitted.hash);
  console.log(`  CLEARED in ledger ${submitted.solve.ledger}`);
  solves.push({ level: level.id, instance, ledger: submitted.solve.ledger, transactions });
}

if (flags.includes("--record")) await saveRecord(deployment, signer.publicKey, { solves });
