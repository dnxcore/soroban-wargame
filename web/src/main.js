import deployment from "../../deployments/testnet.json";
import reference from "../../deployments/testnet-solves.json";
import { call, connect, read } from "../../client/chain.js";
import {
  createInstance,
  examine,
  progress,
  scoreboard,
  submit,
  submitPatch,
  uploadWasm,
} from "../../client/game.js";
import { LEVELS, levelById } from "../../client/levels.js";
import { accountUrl, contractUrl, txUrl } from "../../client/network.js";
import { el, link, short } from "./dom.js";
import { parseArgument, show } from "./values.js";
import {
  deleteThrowawayKey,
  restore,
  signOut,
  throwawaySecret,
  useExtension,
  useThrowawayKey,
} from "./wallet.js";

const bySlug = (files, pattern) =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [path.match(pattern)[1], text]));
const SOURCES = bySlug(
  import.meta.glob("../../contracts/levels/*/src/lib.rs", { query: "?raw", import: "default", eager: true }),
  /levels\/([^/]+)\//,
);
// One file per level, so a level page shows only its own solution.
const SOLUTIONS = bySlug(
  import.meta.glob("../../client/exploits/[0-9].js", { query: "?raw", import: "default", eager: true }),
  /(\d)\.js$/,
);

const $ = (id) => document.getElementById(id);

const state = {
  signer: null,
  level: 1,
  cleared: new Set(),
  patched: new Set(),
  log: [],
  busy: false,
  // Set by the view of the current level.
  refreshState: null,
  // Patch code the player uploaded from this page, per level.
  uploaded: {},
};

const instanceKey = (level) =>
  `soroban-wargame.instance.${deployment.judge}.${state.signer?.publicKey}.${level}`;
const instanceOf = (level) => (state.signer ? localStorage.getItem(instanceKey(level)) : null);

// ---- status and actions ----------------------------------------------------

function note(message, { hash, error } = {}) {
  state.log.unshift({ message, hash, error });
  renderLog();
}

function renderLog() {
  const list = $("log");
  if (!list) return;
  list.replaceChildren(
    ...state.log
      .slice(0, 12)
      .map((entry) =>
        el(
          "li",
          { class: entry.error ? "error" : "" },
          entry.message,
          entry.hash ? [" · ", link(txUrl(entry.hash), `tx ${entry.hash.slice(0, 8)}…`)] : null,
        ),
      ),
  );
}

/** Run one chain action at a time and report how it went. */
async function act(label, action) {
  if (state.busy) return;
  state.busy = true;
  document.body.classList.add("busy");
  note(`${label}…`);
  try {
    await action();
  } catch (error) {
    note(error.message ?? String(error), { error: true });
  } finally {
    state.busy = false;
    document.body.classList.remove("busy");
  }
}

// ---- wallet ----------------------------------------------------------------

async function setSigner(signer) {
  state.signer = signer;
  state.cleared = new Set();
  state.patched = new Set();
  renderWallet();
  renderLevels();
  await renderLevel();
  if (signer) await loadProgress();
}

async function loadProgress() {
  Object.assign(state, await progress(deployment, state.signer.publicKey));
  renderLevels();
}

const button = (text, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, text);

function renderWallet() {
  const box = $("wallet");
  if (!state.signer) {
    box.replaceChildren(
      button(
        "Play with a throwaway testnet key",
        () =>
          act("Creating and funding a testnet key", async () => {
            await setSigner(await useThrowawayKey());
            note("Ready to play.");
          }),
        { class: "primary" },
      ),
      button("Connect Varial (Freighter)", () =>
        act("Connecting the wallet", async () => {
          await setSigner(await useExtension());
          note("Wallet connected.");
        }),
      ),
    );
    return;
  }
  const throwaway = state.signer.kind === "throwaway testnet key";
  box.replaceChildren(
    el(
      "span",
      { class: "who" },
      link(accountUrl(state.signer.publicKey), short(state.signer.publicKey)),
      ` · ${state.signer.kind}`,
    ),
    button(throwaway ? "Sign out" : "Disconnect", () => {
      signOut();
      setSigner(null);
    }),
    ...(throwaway ? [button("Delete key…", confirmDelete)] : []),
  );
}

/** Deleting a key is permanent, so say what is lost and offer a copy first. */
function confirmDelete() {
  const dialog = el(
    "dialog",
    { "aria-labelledby": "delete-title", onclose: () => dialog.remove() },
    el("h2", { id: "delete-title" }, "Delete this testnet key?"),
    el(
      "p",
      {},
      "The secret key is removed from this browser and cannot be recovered. Your scoreboard rows stay on-chain, but you will no longer be able to sign as this account.",
    ),
    el(
      "div",
      { class: "actions" },
      button("Copy secret key", async (event) => {
        await navigator.clipboard.writeText(throwawaySecret());
        event.target.textContent = "Copied";
      }),
      button("Delete the key", () => {
        dialog.close();
        deleteThrowawayKey();
        setSigner(null);
      }),
      button("Keep it", () => dialog.close(), { class: "primary", autofocus: true }),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
}

// ---- levels ----------------------------------------------------------------

function renderLevels() {
  $("levels").replaceChildren(
    ...LEVELS.map((level) => {
      const done = [
        state.cleared.has(level.id) && "✓ broken",
        state.patched.has(level.id) && "✓ fixed",
      ].filter(Boolean);
      return el(
        "button",
        {
          type: "button",
          class: level.id === state.level ? "current" : "",
          "aria-current": level.id === state.level ? "page" : undefined,
          onclick: () => {
            state.level = level.id;
            renderLevels();
            renderLevel();
          },
        },
        el("strong", {}, `${level.id}. ${level.name}`),
        el("span", {}, done.length ? done.join(" · ") : level.difficulty),
      );
    }),
  );
}

const code = (text) => el("pre", { class: "source", tabindex: "0" }, el("code", {}, text));

async function renderLevel() {
  const level = levelById(state.level);
  const instance = instanceOf(level.id);
  const stateBox = el("dl", { id: "state" });
  const consoleBox = el("div", { id: "console" });

  $("level").replaceChildren(
    el(
      "div",
      { class: "column" },
      el("h2", {}, `Level ${level.id}: ${level.name}`),
      el("p", {}, level.goal),
      code(SOURCES[level.slug].replace(/\n#\[cfg\(test\)\]\nmod test;\n/, "")),
      el("details", {}, el("summary", {}, "Hint"), el("p", {}, level.hint)),
      el(
        "details",
        { class: "spoiler" },
        el("summary", {}, "Bug class and reference solution (spoiler)"),
        el("p", { class: "tag" }, level.bug),
        el("p", {}, level.lesson),
        el("p", {}, "Run it from the repository with ", el("code", {}, `npm run solve -- ${level.id}`), "."),
        code(SOLUTIONS[level.id]),
      ),
    ),
    el(
      "div",
      { class: "column" },
      el("h3", {}, "1. Get your own copy"),
      el(
        "p",
        {},
        instance
          ? ["Your instance: ", link(contractUrl(instance), short(instance))]
          : "The factory deploys a fresh instance that only counts for you.",
      ),
      button(
        state.signer ? (instance ? "New instance" : "Deploy instance") : "Choose a wallet first",
        () =>
          act(`Deploying ${level.name}`, async () => {
            const created = await createInstance(deployment, state.signer, level.id);
            localStorage.setItem(instanceKey(level.id), created.instance);
            note("Instance deployed.", { hash: created.hash });
            await renderLevel();
          }),
        { class: instance ? "" : "primary", disabled: !state.signer },
      ),
      el("h3", {}, "2. Break it"),
      instance ? stateBox : el("p", { class: "muted" }, "Deploy an instance to call it."),
      consoleBox,
      el("h3", {}, "3. Have it judged"),
      button(
        "Submit to judge",
        () =>
          act("Asking the judge", async () => {
            const { solve, hash } = await submit(deployment, state.signer, instance);
            note(`Level ${level.id} cleared in ledger ${solve.ledger}.`, { hash });
            await loadProgress();
            await renderScores();
          }),
        { class: "primary", disabled: !instance },
      ),
      patchPanel(level),
      el("h3", {}, "Activity"),
      el("ul", { id: "log", "aria-live": "polite" }),
    ),
  );
  renderLog();
  if (instance) await renderConsole(level, instance, stateBox, consoleBox);
}

// ---- patch mode ------------------------------------------------------------

function patchPanel(level) {
  const addresses = deployment.levels.find((l) => l.id === level.id);
  const verdict = el("output", { id: "verdict", "aria-live": "polite" });

  /** A free dry run of the on-chain exam: nothing is signed or recorded. */
  const dryRun = (label, hash) =>
    act(`Examining ${label}`, async () => {
      verdict.textContent = "examining…";
      try {
        const result = await examine(deployment, level.id, hash);
        verdict.textContent = `${label}: ${result}`;
        note(`Examiner on ${label}: ${result}.`);
      } catch (error) {
        verdict.textContent = "";
        throw error;
      }
    });

  const uploaded = state.uploaded[level.id];
  const file = el("input", { type: "file", accept: ".wasm", "aria-label": "Your patched WASM" });

  return el(
    "section",
    { class: "patch" },
    el("h3", {}, "4. Fix it (patch mode)"),
    el(
      "p",
      {},
      "Write a version of this contract without the bug. The examiner deploys your code, uses every feature as an honest user would, and attacks it. Both have to hold.",
    ),
    el("p", {}, "From the repository: ", el("code", {}, `npm run patch -- ${level.id}`), ". Or upload WASM you built:"),
    el(
      "div",
      { class: "actions" },
      file,
      button(
        "Upload and examine",
        () =>
          act("Uploading your code", async () => {
            if (!file.files[0]) throw new Error("Choose a .wasm file first.");
            const wasm = new Uint8Array(await file.files[0].arrayBuffer());
            const { wasmHash, hash } = await uploadWasm(state.signer, wasm);
            state.uploaded[level.id] = wasmHash;
            note("Code uploaded.", { hash });
            const result = await examine(deployment, level.id, wasmHash);
            note(`Examiner on your patch: ${result}.`);
            await renderLevel();
          }),
        { disabled: !state.signer },
      ),
      button(
        "Submit patch to judge",
        () =>
          act("Submitting your patch", async () => {
            const { patch, hash } = await submitPatch(deployment, state.signer, level.id, uploaded);
            note(`Level ${level.id} fixed in ledger ${patch.ledger}.`, { hash });
            await loadProgress();
            await renderScores();
          }),
        { disabled: !(state.signer && uploaded) },
      ),
    ),
    uploaded && el("p", { class: "muted" }, `Your uploaded code: ${uploaded.slice(0, 16)}…`),
    el(
      "p",
      {},
      "See the examiner work, free and without a wallet (spoiler: the second button runs our fixed code):",
    ),
    el(
      "div",
      { class: "actions" },
      button("Examine the original", () => dryRun("the original contract", addresses.wasmHash)),
      button("Examine the reference fix", () => dryRun("the reference fix", addresses.patchHash)),
    ),
    verdict,
    level.examCaveat && el("details", {}, el("summary", {}, "Limit of this exam (spoiler)"), el("p", {}, level.examCaveat)),
  );
}

// ---- calling an instance ---------------------------------------------------

/** A form for every function the instance exposes, read from its on-chain spec. */
async function renderConsole(level, instance, stateBox, consoleBox) {
  consoleBox.replaceChildren(el("p", { class: "muted" }, "Loading the contract's functions…"));
  let client;
  try {
    client = await connect(instance, state.signer);
  } catch (error) {
    consoleBox.replaceChildren(el("p", { class: "error" }, error.message));
    return;
  }

  // The player may have switched level while the client was loading.
  if (!consoleBox.isConnected) return;

  state.refreshState = async () => {
    const values = [];
    for (const [label, method, args] of level.watch(state.signer.publicKey)) {
      values.push([label, await read(client, method, args)]);
    }
    if (level.holdsToken) {
      const token = await connect(await read(client, "token"));
      values.push(["instance holds", await read(token, "balance", { id: instance })]);
    }
    values.push(["is_solved", await read(client, "is_solved")]);
    stateBox.replaceChildren(
      ...values.flatMap(([name, value]) => [
        el("dt", {}, name),
        el("dd", { "data-state": name }, show(value)),
      ]),
    );
  };

  const rootOnly = el("input", { type: "checkbox", id: "root-only" });
  const functions = client.spec
    .funcs()
    .map((f) => ({
      name: String(f.name),
      inputs: f.inputs.map((input) => ({
        name: String(input.name),
        type: input.type.type,
        size: input.type.value?.n,
      })),
    }))
    .filter((f) => !f.name.startsWith("__"));

  consoleBox.replaceChildren(
    el(
      "label",
      { class: "option" },
      rootOnly,
      el("span", {}, "Advanced: sign only the call itself, none of the calls it makes"),
    ),
    ...functions.map((fn) => callForm(client, fn, rootOnly)),
  );
  await state.refreshState().catch((error) => note(error.message, { error: true }));
}

function callForm(client, fn, rootOnly) {
  const fields = fn.inputs.map((input) => {
    const kind = input.type.replace("scSpecType", "") + (input.size ? `<${input.size}>` : "");
    const field = el("input", {
      name: input.name,
      required: true,
      placeholder: kind === "Address" ? "G… or C… address" : input.size ? "hex" : "number",
      autocomplete: "off",
      spellcheck: "false",
    });
    const me = kind === "Address" && button("me", () => (field.value = state.signer.publicKey));
    return el("label", {}, el("span", {}, `${input.name}: ${kind}`), field, me);
  });
  const output = el("output", {});
  return el(
    "form",
    {
      "data-fn": fn.name,
      onsubmit: (event) => {
        event.preventDefault();
        const form = new FormData(event.target);
        act(`Calling ${fn.name}`, async () => {
          const args = {};
          for (const input of fn.inputs) {
            args[input.name] = parseArgument(input.type, form.get(input.name), input.size);
          }
          output.textContent = "…";
          try {
            const { result, hash } = await call(client, fn.name, args, undefined, {
              rootOnly: rootOnly.checked,
              signer: state.signer,
            });
            // A call signed this way reports no return value.
            const shown = hash && result === undefined ? "done" : show(result);
            output.textContent = shown;
            note(`${fn.name} → ${shown}${hash ? "" : " (read only, nothing sent)"}`, { hash });
            if (hash) await state.refreshState();
          } catch (error) {
            output.textContent = "failed";
            throw error;
          }
        });
      },
    },
    el("strong", {}, fn.name),
    fields,
    el("button", { type: "submit" }, "Call"),
    output,
  );
}

// ---- scoreboard ------------------------------------------------------------

function scoreRow(row) {
  const mine = row.player === state.signer?.publicKey;
  const ours = reference.players.includes(row.player);
  return el(
    "tr",
    { class: mine ? "mine" : "" },
    el(
      "td",
      {},
      link(accountUrl(row.player), short(row.player)),
      mine && " (you)",
      ours && el("span", { class: "badge", title: "This project's own test key, not a player" }, "project test key"),
    ),
    el("td", {}, `${row.level}. ${levelById(row.level)?.name ?? "?"}`),
    el("td", {}, row.kind === "patch" ? "fixed" : "broke"),
    el("td", {}, new Date(Number(row.timestamp) * 1000).toISOString().slice(0, 16).replace("T", " "), " UTC"),
    el(
      "td",
      {},
      row.kind === "patch"
        ? el("code", { title: row.wasm_hash }, `code ${row.wasm_hash.slice(0, 8)}…`)
        : link(contractUrl(row.instance), short(row.instance)),
    ),
    el("td", {}, row.hash ? link(txUrl(row.hash), `${row.hash.slice(0, 8)}…`) : "not found"),
  );
}

async function renderScores() {
  const box = $("scores");
  try {
    const rows = await scoreboard(deployment);
    if (!rows.length) {
      box.textContent = "No solves yet. Be the first.";
      return;
    }
    box.replaceChildren(
      el(
        "table",
        {},
        el(
          "thead",
          {},
          el("tr", {}, ["Player", "Level", "Work", "When", "Checked", "Transaction"].map((h) => el("th", {}, h))),
        ),
        el("tbody", {}, rows.map(scoreRow)),
      ),
    );
  } catch (error) {
    box.textContent = `Could not read the scoreboard: ${error.message}`;
  }
}

// ---- start -----------------------------------------------------------------

$("refresh").addEventListener("click", renderScores);
$("footer").replaceChildren(
  "Judge ",
  link(contractUrl(deployment.judge), short(deployment.judge)),
  " · Factory ",
  link(contractUrl(deployment.factory), short(deployment.factory)),
  " · Examiner ",
  link(contractUrl(deployment.examiner), short(deployment.examiner)),
  " · Stellar testnet",
);
renderWallet();
renderLevels();
renderLevel();
renderScores();
restore()
  .then((signer) => signer && setSigner(signer).then(renderScores))
  .catch((error) => note(error.message, { error: true }));
