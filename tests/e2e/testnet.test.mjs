// The whole game in a real browser against testnet: break, submit, fix, submit,
// with the throwaway key and with a stand-in wallet extension.
//   npm run test:e2e
// This sends real testnet transactions and adds rows to the public scoreboard
// under fresh keys. `npm run build:contracts` first (it uploads a built patch).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { settled, startPage } from "../browser.mjs";

const SHOTS = process.env.E2E_SCREENSHOTS;
let app;
before(async () => (app = await startPage(4394)));
after(() => app.close());

const newPage = () => app.browser.newPage({ viewport: { width: 1440, height: 900 } });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const value = (page, name) => page.locator(`dd[data-state="${name}"]`);

async function openLevel(page, number) {
  await page.locator("#levels button").nth(number - 1).click();
  await page.getByRole("heading", { name: new RegExp(`^Level ${number}:`) }).waitFor();
}

async function deploy(page) {
  await button(page, "Deploy instance").click();
  await settled(page);
  await value(page, "is_solved").waitFor({ timeout: 60_000 });
}

async function callForm(page, fn, values) {
  const form = page.locator(`form[data-fn="${fn}"]`);
  for (const [name, input] of Object.entries(values)) {
    await form.locator(`input[name="${name}"]`).fill(input);
  }
  await form.getByRole("button", { name: "Call" }).click();
  await settled(page);
}

async function submitLevel(page, level) {
  await button(page, "Submit to judge").click();
  await settled(page);
  await page.locator("#log li").filter({ hasText: `Level ${level} cleared` }).waitFor();
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test("throwaway key: break levels 1 and 5, then fix level 1", { timeout: 600_000 }, async () => {
  const page = await newPage();
  await page.goto(app.url);
  await button(page, "Play with a throwaway testnet key").click();
  await settled(page);
  const player = await page.evaluate(() => localStorage.getItem("soroban-wargame.testnet-key"));
  const address = Keypair.fromSecret(player).publicKey();
  console.log(`throwaway player ${address}`);

  await deploy(page);
  const owner = (await value(page, "owner").textContent()).trim();
  await callForm(page, "withdraw", { owner, to: address, amount: "1000" });
  await value(page, "is_solved").filter({ hasText: "true" }).waitFor();
  await shot(page, "level-1-solved");
  await submitLevel(page, 1);

  await openLevel(page, 5);
  await deploy(page);
  await page.locator("#root-only").check();
  await callForm(page, "deposit", { from: address, amount: "1000" });
  await value(page, "is_solved").filter({ hasText: "true" }).waitFor();
  assert.equal((await value(page, "instance holds").textContent()).trim(), "0");
  await submitLevel(page, 5);

  await openLevel(page, 1);
  const wasm = fileURLToPath(
    new URL("../../target/wasm32v1-none/release/patch_open_till.wasm", import.meta.url),
  );
  await page.getByLabel("Your patched WASM").setInputFiles(wasm);
  await button(page, "Upload and examine").click();
  await settled(page);
  await page.locator("#log li").filter({ hasText: "Examiner on your patch: passed" }).waitFor();
  await button(page, "Submit patch to judge").click();
  await settled(page);
  await page.locator("#levels button").first().getByText("✓ broken · ✓ fixed").waitFor();

  await button(page, "Examine the original").click();
  await settled(page);
  await page.locator("#verdict").getByText("still exploitable").waitFor();

  // All three rows are on the scoreboard, each with its transaction link.
  await page.locator("#scores tr.mine").nth(2).waitFor({ timeout: 60_000 });
  for (let attempt = 0; attempt < 6; attempt++) {
    if ((await page.locator("#scores tr.mine a[href*='/tx/']").count()) === 3) break;
    await page.waitForTimeout(5000);
    await button(page, "Refresh").click();
  }
  assert.equal(await page.locator("#scores tr.mine a[href*='/tx/']").count(), 3);
  await page.locator("#scoreboard").scrollIntoViewIfNeeded();
  await shot(page, "scoreboard");
  await page.close();
});

/**
 * Answers the wallet SDK's messages the way the Varial extension does, signing
 * with a key held by the test. This exercises our wallet code, not the real
 * extension, which has to be checked by hand.
 */
async function withStubWallet(page, keypair, network) {
  await page.exposeFunction("stubSign", (xdr) => {
    const transaction = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    transaction.sign(keypair);
    return transaction.toXDR();
  });
  await page.addInitScript(
    ({ publicKey, passphrase }) => {
      window.addEventListener("message", async ({ data, source }) => {
        if (source !== window || data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        const reply = {
          REQUEST_CONNECTION_STATUS: async () => ({ isConnected: true }),
          REQUEST_ACCESS: async () => ({ publicKey }),
          REQUEST_NETWORK_DETAILS: async () => ({
            networkDetails: { network: "STUB", networkUrl: "", networkPassphrase: passphrase },
          }),
          SUBMIT_TRANSACTION: async () => ({
            signedTransaction: await window.stubSign(data.transactionXdr),
            signerAddress: publicKey,
          }),
        }[data.type];
        if (!reply) return;
        window.postMessage(
          { source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: data.messageId, ...(await reply()) },
          window.location.origin,
        );
      });
    },
    { publicKey: keypair.publicKey(), passphrase: network },
  );
}

test("stub wallet: a wallet on the wrong network is turned away", { timeout: 60_000 }, async () => {
  const page = await newPage();
  await withStubWallet(page, Keypair.random(), Networks.PUBLIC);
  await page.goto(app.url);
  await button(page, "Connect Varial (Freighter)").click();
  await page.locator("#log li.error").getByText("Switch the wallet to Testnet").waitFor();
  await page.close();
});

test("stub wallet: connect, deploy, exploit and submit level 2", { timeout: 600_000 }, async () => {
  const page = await newPage();
  const keypair = Keypair.random();
  console.log(`stub wallet player ${keypair.publicKey()}`);
  await withStubWallet(page, keypair, Networks.TESTNET);
  await page.goto(app.url);
  await button(page, "Connect Varial (Freighter)").click();
  await page.getByText("extension wallet").waitFor({ timeout: 60_000 });
  await settled(page);

  await openLevel(page, 2);
  await deploy(page);
  const house = (await value(page, "house").textContent()).trim();
  await callForm(page, "transfer", { from: house, to: keypair.publicKey(), amount: "1000" });
  await value(page, "is_solved").filter({ hasText: "true" }).waitFor();
  await submitLevel(page, 2);
  await shot(page, "stub-wallet-level-2");
  await page.close();
});
