#!/usr/bin/env node
// Extend the lifetime of the deployed contracts:  npm run keep-alive -- [days]
// New entries live 7 days on testnet. Anyone may extend them; this pays the
// rent with free test XLM and adds the transactions to deployments/testnet.json.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Contract, Operation, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { server } from "../client/chain.js";
import { deployerKey, deploymentFile, send, solvesFile, transactions } from "./testnet.mjs";

const LEDGERS_PER_DAY = 17_280;

export const codeKey = (hash) =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));

/** Extend every code and instance entry of `deployment` to `days` from now. */
export async function keepAlive(deployment, keypair, days, instances = []) {
  const extendTo = days * LEDGERS_PER_DAY;
  const code = [
    ...deployment.levels.flatMap((level) => [
      [`${level.name} code`, level.wasmHash],
      [`${level.name} reference fix code`, level.patchHash],
    ]),
    ...Object.entries(deployment.wasmHashes).map(([name, hash]) => [`${name} code`, hash]),
  ];
  const contracts = [
    ...["factory", "judge", "examiner"].map((name) => [name, deployment[name]]),
    ...instances,
  ];
  const entries = [
    ...code.map(([name, hash]) => [name, codeKey(hash)]),
    ...contracts.map(([name, id]) => [`${name} instance`, new Contract(id).getFootprint()]),
  ];
  // One entry per transaction, so each fee stays as small as it can.
  for (const [name, key] of entries) {
    const { entries: found, latestLedger } = await server.getLedgerEntries(key);
    const remaining = (found[0]?.liveUntilLedgerSeq ?? 0) - latestLedger;
    if (remaining >= extendTo - LEDGERS_PER_DAY) continue;
    await send(
      `extend ${name} (${days}d)`,
      keypair,
      Operation.extendFootprintTtl({ extendTo }),
      new SorobanDataBuilder().setReadOnly([key]).build(),
    );
  }
}

/** The reference solve instances recorded in deployments/testnet-solves.json. */
export async function referenceInstances(judge) {
  const recorded = await readFile(solvesFile, "utf8").then(JSON.parse, () => null);
  if (recorded?.judge !== judge) return [];
  return recorded.solves.map((solve) => [`level ${solve.level} reference`, solve.instance]);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const days = Number(process.argv[2] ?? 120);
  const deployment = JSON.parse(await readFile(deploymentFile, "utf8"));
  const instances = await referenceInstances(deployment.judge);
  await keepAlive(deployment, await deployerKey(), days, instances);
  deployment.transactions.push(...transactions);
  await writeFile(deploymentFile, `${JSON.stringify(deployment, null, 2)}
`);
  console.log(`Done: ${transactions.length} transactions.`);
}
