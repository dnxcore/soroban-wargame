// The repository holds secrets (.keys/, .env). Neither server may hand them out.
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, createServer, preview } from "vite";

const configFile = fileURLToPath(new URL("../web/vite.config.js", import.meta.url));
const MARKER = "MUST-NEVER-BE-SERVED";
const probes = [".keys/test-probe.secret", ".env.test-probe", "test-probe.secret"].map((name) =>
  fileURLToPath(new URL(`../${name}`, import.meta.url)),
);

before(async () => {
  await mkdir(new URL("../.keys/", import.meta.url), { recursive: true });
  for (const probe of probes) await writeFile(probe, MARKER);
});
after(async () => {
  for (const probe of probes) await rm(probe, { force: true });
});

/** Every way we know to ask a Vite server for a file outside the page. */
async function assertNotServed(origin) {
  for (const probe of probes) {
    const relative = probe.slice(fileURLToPath(new URL("../", import.meta.url)).length);
    for (const path of [
      `/@fs${probe}`,
      `/@fs${probe}?raw`,
      `/@fs${probe}?import&raw`,
      `/${relative}`,
      `/..%2f${relative}`,
      `/@fs${probe.replace(".keys", "%2ekeys")}`,
    ]) {
      const body = await (await fetch(origin + path)).text();
      assert.ok(!body.includes(MARKER), `${path} served the secret`);
    }
  }
}

test("the development server refuses secrets but serves the page's own sources", async () => {
  const server = await createServer({ configFile, server: { port: 4391 }, logLevel: "silent" });
  await server.listen();
  try {
    const source = fileURLToPath(new URL("../contracts/levels/open-till/src/lib.rs", import.meta.url));
    const allowed = await fetch(`http://localhost:4391/@fs${source}?raw`);
    assert.match(await allowed.text(), /INTENTIONALLY VULNERABLE/);
    await assertNotServed("http://localhost:4391");
  } finally {
    await server.close();
  }
});

test("`npm start` serves only the built files", async () => {
  await build({ configFile, logLevel: "silent" });
  const server = await preview({ configFile, preview: { port: 4392 }, logLevel: "silent" });
  try {
    assert.match(await (await fetch("http://localhost:4392/")).text(), /Soroban Wargame/);
    await assertNotServed("http://localhost:4392");
  } finally {
    await server.close();
  }
});
