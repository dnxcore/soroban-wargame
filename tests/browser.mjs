// Shared by the browser tests: the built play page, served as `npm start` does.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";

const configFile = fileURLToPath(new URL("../web/vite.config.js", import.meta.url));

export async function startPage(port) {
  await build({ configFile, logLevel: "silent" });
  const server = await preview({ configFile, preview: { port }, logLevel: "silent" });
  const browser = await chromium.launch();
  return {
    url: `http://localhost:${port}/`,
    browser,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

/** Wait until the page has finished its current chain action; fail if it did. */
export async function settled(page) {
  await page.waitForFunction(() => !document.body.classList.contains("busy"), null, { timeout: 120_000 });
  const latest = page.locator("#log li").first();
  if ((await latest.getAttribute("class")) === "error") throw new Error(await latest.textContent());
}
