// The project's own reference runs, kept so that `npm run verify` can check them.
import { readFile, writeFile } from "node:fs/promises";
import { solvesFile } from "./testnet.mjs";

/** Merge `{ solves }` or `{ patches }` into the record for this judge. */
export async function saveRecord(deployment, player, update) {
  const old = await readFile(solvesFile, "utf8").then(JSON.parse, () => null);
  const record = old?.judge === deployment.judge ? old : { judge: deployment.judge };
  record.players ??= [];
  if (!record.players.includes(player)) record.players.push(player);
  for (const [kind, rows] of Object.entries(update)) {
    record[kind] = [
      ...(record[kind] ?? []).filter((old) => !rows.some((row) => row.level === old.level)),
      ...rows.map((row) => ({ player, ...row })),
    ].sort((a, b) => a.level - b.level);
  }
  await writeFile(solvesFile, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`\nRecorded in deployments/testnet-solves.json`);
}
