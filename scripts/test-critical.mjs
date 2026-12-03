#!/usr/bin/env node
// PLA-210: `pnpm test:critical` runs the short list in test/critical.txt, the tests CI requires on every pull request.
// The full suite (`pnpm test`) runs on this machine before a merge and in the "Full suite" workflow before a release.
// Plain JavaScript so it starts from any shell, like scripts/with-env.mjs. Extra arguments go to node --test.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const list = readFileSync(new URL("../test/critical.txt", import.meta.url), "utf8")
  .split("\n")
  .map((l) => l.replace(/#.*/, "").trim())
  .filter(Boolean);
const missing = list.filter((f) => !existsSync(f));
if (missing.length) {
  console.error(`test/critical.txt names files that do not exist: ${missing.join(", ")}`);
  process.exit(2);
}

const args = [
  "--import", "tsx", "--test", "--test-concurrency=1", "--test-force-exit", "--test-timeout=300000",
  ...process.argv.slice(2), ...list,
];
const child = spawn(process.execPath, args, { stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
