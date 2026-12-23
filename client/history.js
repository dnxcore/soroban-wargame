// Transaction links for scoreboard rows. The RPC server forgets events after
// about a week, so look the transaction up in Horizon, which keeps every
// operation since the last testnet reset.
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { NETWORK } from "./network.js";

const PAGES = 5;

/** What a Horizon operation called, or null if it is not a contract call. */
export function contractCall(operation) {
  if (operation.type !== "invoke_host_function" || !operation.parameters?.length) return null;
  try {
    const [target, method, ...args] = operation.parameters.map((parameter) =>
      scValToNative(xdr.ScVal.fromXDR(parameter.value, "base64")),
    );
    return { target: String(target), method: String(method), args };
  } catch {
    return null;
  }
}

/** The key a scoreboard row is found by. */
export const rowKey = (row) =>
  row.kind === "patch" ? `patch ${row.player} ${row.level}` : `solve ${row.instance}`;

function keyOfCall({ method, args }) {
  if (method === "submit") return `solve ${args[0]}`;
  if (method === "submit_patch") return `patch ${args[0]} ${args[1]}`;
  return null;
}

/** Fill in `hash` on each row whose submit transaction Horizon still has. */
export async function addHashes(judgeId, rows, fetchJson = getJson) {
  const byPlayer = Map.groupBy(rows, (row) => row.player);
  await Promise.all(
    [...byPlayer].map(async ([player, mine]) => {
      const wanted = new Map(mine.map((row) => [rowKey(row), row]));
      let url = `${NETWORK.horizonUrl}/accounts/${player}/operations?order=desc&limit=200`;
      try {
        for (let page = 0; page < PAGES && url && wanted.size; page++) {
          const body = await fetchJson(url);
          const records = body._embedded?.records ?? [];
          for (const operation of records) {
            const call = contractCall(operation);
            if (call?.target !== judgeId || operation.transaction_successful === false) continue;
            const key = keyOfCall(call);
            const row = wanted.get(key);
            if (!row) continue;
            row.hash = operation.transaction_hash;
            wanted.delete(key);
          }
          url = records.length === 200 ? body._links?.next?.href : null;
        }
      } catch (error) {
        // The scoreboard is still correct without links.
        console.warn("Could not look up transaction hashes:", error.message ?? error);
      }
    }),
  );
  return rows;
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Horizon answered HTTP ${response.status}`);
  return response.json();
}
