#!/usr/bin/env node
// Check the public claims against testnet:  npm run verify
// Read-only: no keys, no transactions. The examinations are simulated.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { connect, read, server } from "../client/chain.js";
import { examine, scoreboard } from "../client/game.js";

const root = new URL("../", import.meta.url);
const load = async (name) => JSON.parse(await readFile(new URL(`deployments/${name}`, root), "utf8"));
const deployment = await load("testnet.json");
const recorded = await load("testnet-solves.json");

let failures = 0;
function check(label, ok) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) failures += 1;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const codeHash = async (contractId) => sha256(await server.getContractWasmByContractId(contractId));

/** The hash of a locally built contract, or null if it has not been built. */
const builtHash = (crate) =>
  readFile(new URL(`target/wasm32v1-none/release/${crate}.wasm`, root)).then(sha256, () => null);

async function matchesBuild(label, crate, expected) {
  const built = await builtHash(crate);
  if (built) check(`${label} equals your local build`, built === expected);
}

for (const name of ["factory", "judge", "examiner"]) {
  const onChain = await codeHash(deployment[name]);
  check(`${name} ${deployment[name]} runs the recorded code`, onChain === deployment.wasmHashes[name]);
  await matchesBuild(`${name} code`, `wargame_${name}`, onChain);
}

const factory = await connect(deployment.factory);
const judge = await connect(deployment.judge);
check("judge trusts that factory", (await read(judge, "factory")) === deployment.factory);
check("judge asks that examiner", (await read(judge, "examiner")) === deployment.examiner);
check(
  `factory offers ${deployment.levels.length} levels`,
  (await read(factory, "level_count")) === deployment.levels.length,
);

const rows = await scoreboard(deployment);
for (const level of deployment.levels) {
  const slug = level.name.toLowerCase().replaceAll(" ", "_").replace("vault_", "");
  await matchesBuild(`level ${level.id} code`, `level_${slug}`, level.wasmHash);
  check(
    `level ${level.id} ${level.name}: the examiner finds the original exploitable`,
    (await examine(deployment, level.id, level.wasmHash)) === "still exploitable",
  );
  check(
    `level ${level.id} ${level.name}: the examiner passes the reference fix`,
    (await examine(deployment, level.id, level.patchHash)) === "passed",
  );
}

for (const solve of recorded.solves) {
  const level = deployment.levels.find((l) => l.id === solve.level);
  check(`level ${level.id} reference instance runs that code`, (await codeHash(solve.instance)) === level.wasmHash);
  const row = rows.find((r) => r.kind === "solve" && r.instance === solve.instance);
  check(`level ${level.id} reference solve is on the scoreboard`, row?.player === solve.player);
  check(`level ${level.id} reference solve has its transaction`, row?.hash === solve.transactions.at(-1).hash);
}
for (const patch of recorded.patches) {
  const row = rows.find((r) => r.kind === "patch" && r.player === patch.player && r.level === patch.level);
  check(`level ${patch.level} reference fix is on the scoreboard`, row?.wasm_hash === patch.wasmHash);
  check(`level ${patch.level} reference fix has its transaction`, row?.hash === patch.hash);
}

const others = rows.filter((row) => !recorded.players.includes(row.player)).length;
console.log(
  `\nScoreboard: ${rows.length} row(s), ${rows.length - others} from this project's own reference keys, ${others} from other keys.`,
);
console.log(failures ? `${failures} check(s) failed.` : "All checks passed.");
process.exit(failures ? 1 : 0);
