#!/usr/bin/env node
// Patch mode: fix a level and have the judge attack your fix.
//
//   npm run patch -- <level>              first run: copy the level into patches/
//   npm run patch -- <level>              next runs: build your copy, examine it, submit it
//   npm run patch -- <level> --check      build and examine only; records nothing
//   npm run patch -- <level|all> --reference [--record]
//                                         submit the reference fix (no Rust needed)
//
// Building your own patch needs Rust and the Stellar CLI.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fund, keypairSigner } from "../client/chain.js";
import { examine, submitPatch, uploadWasm } from "../client/game.js";
import { LEVELS, levelById } from "../client/levels.js";
import { txUrl } from "../client/network.js";
import { saveRecord } from "./record.mjs";

const root = new URL("../", import.meta.url);
const [choice, ...flags] = process.argv.slice(2);
const reference = flags.includes("--reference");
const chosen = choice === "all" && reference ? LEVELS : [levelById(choice)].filter(Boolean);
if (!chosen.length) {
  console.error("Usage: npm run patch -- <1|2|3|4|5> [--check | --reference [--record]]");
  process.exit(1);
}

/** Copy a level into patches/<slug> as a crate the player can edit. */
async function scaffold(level, dir) {
  await mkdir(new URL("src/", dir), { recursive: true });
  const source = await readFile(new URL(level.source, root), "utf8");
  await writeFile(new URL("src/lib.rs", dir), source.replace(/\n#\[cfg\(test\)\]\nmod test;\n/, ""));
  await writeFile(
    new URL("Cargo.toml", dir),
    `[package]
name = "my-${level.slug}"
version = "0.1.0"
edition = "2021"
publish = false

[lib]
crate-type = ["cdylib"]

[dependencies]
soroban-sdk = "=30.0.0"

[profile.release]
opt-level = "z"
overflow-checks = true
strip = "symbols"
panic = "abort"
codegen-units = 1
lto = true

[workspace]
`,
  );
  await copyFile(new URL("Cargo.lock", root), new URL("Cargo.lock", dir));
}

/** Build the player's crate and return the WASM bytes. */
function build(level, dir) {
  const target = fileURLToPath(new URL("target/", root));
  execFileSync(
    "stellar",
    ["contract", "build", "--manifest-path", fileURLToPath(new URL("Cargo.toml", dir))],
    { stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: target } },
  );
  return readFile(new URL(`target/wasm32v1-none/release/my_${level.slug.replaceAll("-", "_")}.wasm`, root));
}

const deployment = JSON.parse(await readFile(new URL("deployments/testnet.json", root), "utf8"));

let signer;
async function player() {
  if (signer) return signer;
  signer = keypairSigner();
  console.log(`Player (throwaway testnet key): ${signer.publicKey}`);
  await fund(signer.publicKey);
  return signer;
}

const patches = [];
for (const level of chosen) {
  console.log(`\nLevel ${level.id}: ${level.name}`);
  let wasmHash;
  if (reference) {
    wasmHash = deployment.levels.find((l) => l.id === level.id).patchHash;
  } else {
    const dir = new URL(`patches/${level.slug}/`, root);
    if (!existsSync(dir)) {
      await scaffold(level, dir);
      console.log(`Created patches/${level.slug}/. Fix the bug in src/lib.rs, then run this command again.`);
      console.log("Keep the constructor and the public functions: honest users still need them.");
      continue;
    }
    const wasm = await build(level, dir);
    ({ wasmHash } = await uploadWasm(await player(), wasm));
  }

  console.log(`  code      ${wasmHash}`);
  const verdict = await examine(deployment, level.id, wasmHash);
  console.log(`  examiner  ${verdict.toUpperCase()}`);
  if (verdict !== "passed") {
    process.exitCode = 1;
    continue;
  }
  if (flags.includes("--check")) continue;

  const { patch, hash } = await submitPatch(deployment, await player(), level.id, wasmHash);
  console.log(`  submit    ${txUrl(hash)}`);
  console.log(`  PATCHED in ledger ${patch.ledger}`);
  patches.push({ level: level.id, wasmHash, ledger: patch.ledger, hash });
}

if (flags.includes("--record") && patches.length) {
  await saveRecord(deployment, signer.publicKey, { patches });
}
