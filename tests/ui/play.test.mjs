// The play page's own behaviour, in a real browser with the network cut off:
// no testnet, no keys on any server, so it runs anywhere.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { LEVELS } from "../../client/levels.js";
import { startPage } from "../browser.mjs";

let app;
before(async () => (app = await startPage(4393)));
after(() => app.close());

/** A page where friendbot "succeeds" and every other outside request fails. */
async function offlinePage() {
  const page = await app.browser.newPage();
  await page.route(/^https:\/\//, (route) =>
    route.request().url().startsWith("https://friendbot.")
      ? route.fulfill({ status: 200, body: "{}", headers: { "access-control-allow-origin": "*" } })
      : route.abort(),
  );
  await page.goto(app.url);
  return page;
}

test("each level shows its source and only its own reference solution", async () => {
  const page = await offlinePage();
  for (const level of LEVELS) {
    await page.locator("#levels button").nth(level.id - 1).click();
    await page.getByRole("heading", { name: `Level ${level.id}: ${level.name}` }).waitFor();
    assert.match(await page.locator("#level pre.source").first().textContent(), /INTENTIONALLY VULNERABLE/);

    const spoiler = page.locator("details.spoiler");
    assert.equal(await spoiler.getAttribute("open"), null, "the solution starts hidden");
    const solution = await readFile(new URL(`../../client/exploits/${level.id}.js`, import.meta.url), "utf8");
    assert.equal(await spoiler.locator("pre").textContent(), solution);
    assert.equal((await page.content()).match(/\/\/ Level \d, /g).length, 1);
  }
  await page.close();
});

test("signing out keeps the throwaway key; deleting it warns first", async () => {
  const page = await offlinePage();
  const storedKey = () => page.evaluate(() => localStorage.getItem("soroban-wargame.testnet-key"));
  const play = () => page.getByRole("button", { name: "Play with a throwaway testnet key" }).click();

  await play();
  await page.getByRole("button", { name: "Sign out" }).waitFor();
  const key = await storedKey();
  assert.match(key, /^S[A-Z2-7]{55}$/);

  await page.getByRole("button", { name: "Sign out" }).click();
  assert.equal(await storedKey(), key);
  await play();

  await page.getByRole("button", { name: "Delete key…" }).click();
  const dialog = page.locator("dialog");
  assert.match(await dialog.textContent(), /cannot be recovered/);
  await dialog.getByRole("button", { name: "Keep it" }).click();
  assert.equal(await storedKey(), key);

  await page.getByRole("button", { name: "Delete key…" }).click();
  await page.locator("dialog").getByRole("button", { name: "Delete the key" }).click();
  assert.equal(await storedKey(), null);
  await page.close();
});

test("an unreachable network is reported, not shown as an empty scoreboard", async () => {
  const page = await offlinePage();
  await page.locator("#scores").getByText("Could not read the scoreboard").waitFor();
  await page.close();
});

test("without an extension, connecting a wallet says so", async () => {
  const page = await offlinePage();
  await page.getByRole("button", { name: "Connect Varial (Freighter)" }).click();
  await page.locator("#log li.error").getByText("No Varial").waitFor({ timeout: 15_000 });
  await page.close();
});
