// Lets `npm start` and `npm run solve` be the only command on a fresh clone:
// install the locked dependencies if they are missing.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
if (!existsSync(new URL("node_modules/@stellar/stellar-sdk", root))) {
  console.log("Installing dependencies (first run only)...");
  execSync("npm ci --no-audit --no-fund", { cwd: root, stdio: "inherit" });
}
