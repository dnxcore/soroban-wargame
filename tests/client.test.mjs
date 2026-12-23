// Offline checks of the client code: no network, no keys.
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { test } from "node:test";
import { Address, Networks, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { CallFailed, approvesSubCalls, failure, rootAuthOnly } from "../client/chain.js";
import { EXPLOITS } from "../client/exploits/index.js";
import { fromHex, toHex } from "../client/hex.js";
import { addHashes, contractCall } from "../client/history.js";
import { LEVELS, levelById } from "../client/levels.js";
import { parseArgument, show } from "../web/src/values.js";

const root = new URL("../", import.meta.url);

/** A stand-in level that answers reads and remembers calls. */
function fakeLevel(reads, results = {}) {
  const calls = [];
  return {
    calls,
    read: async (method) => reads[method],
    call: async (method, args, options) => {
      calls.push(options ? [method, args, options] : [method, args]);
      return { result: results[method] };
    },
  };
}

async function calls(level, reads, results) {
  const fake = fakeLevel(reads, results);
  await EXPLOITS[level]({ level: fake, player: "ME" });
  return fake.calls;
}

test("each reference solution makes the calls its bug needs", async () => {
  assert.deepEqual(await calls(1, { owner: "HOUSE", till: 1000n }), [
    ["withdraw", { owner: "HOUSE", to: "ME", amount: 1000n }],
  ]);
  assert.deepEqual(await calls(2, { house: "HOUSE", balance: 1000n }), [
    ["transfer", { from: "HOUSE", to: "ME", amount: 1000n }],
  ]);
  assert.deepEqual(await calls(3, {}), [
    ["claim", { who: "ME" }],
    ["claim", { who: "ME" }],
  ]);
  assert.deepEqual(await calls(4, { prize_name: "NAME" }, { open: "VAULT" }), [
    ["open", { owner: "ME", name: "NAME" }],
    ["collect", { vault: "VAULT" }],
  ]);
  assert.deepEqual(await calls(5, {}), [["deposit", { from: "ME", amount: 1000n }, { rootOnly: true }]]);
});

test("every level has a labelled source, a solution and a reference fix", async () => {
  assert.equal(LEVELS.length, 5);
  for (const level of LEVELS) {
    assert.equal(levelById(level.id), level);
    assert.equal(typeof EXPLOITS[level.id], "function");
    assert.match(await readFile(new URL(level.source, root), "utf8"), /INTENTIONALLY VULNERABLE/);
    await access(new URL(`contracts/patches/${level.slug}/src/lib.rs`, root));
  }
});

test("the recorded deployment is testnet, covers every level and matches its reference runs", async () => {
  const load = async (name) => JSON.parse(await readFile(new URL(`deployments/${name}`, root), "utf8"));
  const deployment = await load("testnet.json");
  const reference = await load("testnet-solves.json");
  assert.equal(deployment.networkPassphrase, Networks.TESTNET);
  assert.deepEqual(
    deployment.levels.map((level) => [level.id, level.name]),
    LEVELS.map((level) => [level.id, level.name]),
  );
  for (const id of [deployment.factory, deployment.judge, deployment.examiner]) {
    assert.match(id, /^C[A-Z2-7]{55}$/);
  }
  assert.equal(reference.judge, deployment.judge);
  assert.deepEqual(reference.solves.map((solve) => solve.level), [1, 2, 3, 4, 5]);
  assert.deepEqual(reference.patches.map((patch) => patch.level), [1, 2, 3, 4, 5]);
});

test("signing only the call drops every sub-call, and only those", () => {
  const invocation = (name, subInvocations = []) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC").toScAddress(),
          functionName: name,
          args: [],
        }),
      ),
      subInvocations,
    });
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: invocation("deposit", [invocation("transfer")]),
  });

  assert.equal(approvesSubCalls([entry]), true);
  const [pruned] = rootAuthOnly([entry]);
  assert.equal(approvesSubCalls([pruned]), false);
  assert.deepEqual(pruned.rootInvocation.function, entry.rootInvocation.function);
});

const horizonCall = (hash, target, method, args, extra = {}) => ({
  type: "invoke_host_function",
  transaction_hash: hash,
  transaction_successful: true,
  parameters: [new Address(target), nativeToScVal(method, { type: "symbol" }), ...args].map((value) => ({
    value: (value instanceof Address ? value.toScVal() : value).toXDR("base64"),
  })),
  ...extra,
});

test("scoreboard rows are matched to their transactions in Horizon", async () => {
  const judge = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const player = "GAIKA2XKPMQ27YZWDM2DWVXGN4CE4OCRKX2O6EMDXZ7VYQ5MD56I266A";
  const instance = "CCTARY3YYGMLZDJJVZ2YVPLGZQRQMLKNIBCI5J5JTS7DOJZIOO7VYB6L";
  const rows = [
    { kind: "solve", player, level: 1, instance },
    { kind: "patch", player, level: 2 },
    { kind: "solve", player, level: 3, instance: "CUNKNOWN" },
  ];
  const records = [
    horizonCall("failed", judge, "submit", [new Address(instance)], { transaction_successful: false }),
    horizonCall("elsewhere", instance, "submit", [new Address(instance)]),
    horizonCall("patched", judge, "submit_patch", [new Address(player), nativeToScVal(2, { type: "u32" })]),
    horizonCall("solved", judge, "submit", [new Address(instance)]),
    { type: "create_account" },
  ];
  assert.equal(contractCall(records.at(-1)), null);

  await addHashes(judge, rows, async () => ({ _embedded: { records } }));
  assert.deepEqual(rows.map((row) => row.hash), ["solved", "patched", undefined]);
});

test("a Horizon outage leaves the rows without links instead of failing", async (t) => {
  t.mock.method(console, "warn", () => {});
  const rows = [{ kind: "solve", player: "G", instance: "C" }];
  await addHashes("J", rows, async () => {
    throw new Error("down");
  });
  assert.equal(rows[0].hash, undefined);
});

test("form input is parsed by the contract's own types", () => {
  assert.equal(parseArgument("scSpecTypeU32", " 3 "), 3);
  assert.equal(parseArgument("scSpecTypeI128", "-5"), -5n);
  assert.throws(() => parseArgument("scSpecTypeI128", "1.5"), /whole number/);
  assert.deepEqual(parseArgument("scSpecTypeBytesN", "0x00ff", 2), Uint8Array.of(0, 255));
  assert.throws(() => parseArgument("scSpecTypeBytesN", "ab", 2), /2 bytes/);
  assert.equal(parseArgument("scSpecTypeAddress", " GABC "), "GABC");
  assert.equal(show(Uint8Array.of(1, 171)), "01ab");
  assert.equal(show({ a: 1n }), '{"a":"1"}');
  assert.equal(toHex(fromHex("deadbeef")), "deadbeef");
});

test("contract errors are reported by name", () => {
  const error = failure("submit", new Error("HostError: Error(Contract, #2)"), { 2: "not solved yet" });
  assert.ok(error instanceof CallFailed);
  assert.equal(error.message, "submit failed: not solved yet");
  assert.equal(error.code, 2);
});
