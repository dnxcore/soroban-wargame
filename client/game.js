// The game flow: create an instance, play it, submit it or a patch, read the scoreboard.
import { call, connect, invoke, read, uploadWasm } from "./chain.js";
import { fromHex, toHex } from "./hex.js";
import { addHashes } from "./history.js";

export const FACTORY_ERRORS = { 1: "unknown level" };
export const JUDGE_ERRORS = {
  1: "the factory did not deploy that instance",
  2: "not solved yet: the level's win condition does not hold",
  3: "you already cleared this level",
  4: "there is no such level",
  5: "the attack still works against your patch",
  6: "your patch breaks something honest users need",
  7: "you already patched this level",
};
export const VERDICTS = ["passed", "still exploitable", "breaks a feature"];

/** Deploy a fresh instance of `level` owned by the signer. */
export async function createInstance(deployment, signer, level) {
  const factory = await connect(deployment.factory, signer);
  const { result, hash } = await invoke(
    factory,
    "create",
    { player: signer.publicKey, level },
    FACTORY_ERRORS,
  );
  return { instance: result, hash };
}

/** Ask the judge to verify an instance and put the solve on the scoreboard. */
export async function submit(deployment, signer, instance) {
  const judge = await connect(deployment.judge, signer);
  const { result, hash } = await invoke(judge, "submit", { instance }, JUDGE_ERRORS);
  return { solve: result, hash };
}

/**
 * Have the examiner test uploaded code without sending anything: a free,
 * signature-free dry run of the on-chain exam.
 */
export async function examine(deployment, level, wasmHash) {
  const examiner = await connect(deployment.examiner);
  const verdict = await read(examiner, "examine", {
    level,
    wasm_hash: fromHex(wasmHash),
  });
  return VERDICTS[verdict];
}

/** Ask the judge to examine a patch and, if it passes, record it. */
export async function submitPatch(deployment, signer, level, wasmHash) {
  const judge = await connect(deployment.judge, signer);
  // The patched code runs during this call. Signing must approve the
  // submission itself and nothing that code asks for.
  const { result, hash } = await invoke(
    judge,
    "submit_patch",
    { player: signer.publicKey, level, wasm_hash: fromHex(wasmHash) },
    JUDGE_ERRORS,
    { refuseSubCalls: true },
  );
  return { patch: result, hash };
}

export { uploadWasm };

async function allRows(judge, countMethod, listMethod) {
  const count = await read(judge, countMethod);
  const rows = [];
  for (let start = 0; start < count; start += 50) {
    rows.push(...(await read(judge, listMethod, { start, limit: 50 })));
  }
  return rows;
}

/**
 * Solves and accepted patches, newest first. Rows come from the judge's
 * storage; `hash` is filled in from Horizon where it can be found.
 */
export async function scoreboard(deployment) {
  const judge = await connect(deployment.judge);
  const [solves, patches] = await Promise.all([
    allRows(judge, "solve_count", "solves"),
    allRows(judge, "patch_count", "patches"),
  ]);
  const rows = [
    ...solves.map((row) => ({ ...row, kind: "solve" })),
    ...patches.map((row) => ({
      ...row,
      kind: "patch",
      wasm_hash: toHex(row.wasm_hash),
    })),
  ];
  await addHashes(deployment.judge, rows);
  return rows.sort((a, b) => b.ledger - a.ledger);
}

/** Levels `player` has broken and patched. */
export async function progress(deployment, player) {
  const judge = await connect(deployment.judge);
  const [cleared, patched] = await Promise.all([
    read(judge, "cleared", { player }),
    read(judge, "patched", { player }),
  ]);
  return { cleared: new Set(cleared.map(Number)), patched: new Set(patched.map(Number)) };
}

/** `{ read, call }` bound to one contract, reporting every transaction sent. */
export async function session(contractId, signer, onTx = () => {}) {
  const client = await connect(contractId, signer);
  return {
    client,
    read: (method, args) => read(client, method, args),
    call: async (method, args, options) => {
      const sent = await call(client, method, args, undefined, { ...options, signer });
      if (sent.hash) onTx(method, sent.hash);
      return sent;
    },
  };
}
