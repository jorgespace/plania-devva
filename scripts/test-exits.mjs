#!/usr/bin/env node
// PLA-332: `pnpm test` ends each file's process once its tests are done (--test-force-exit), which hides a test file
// that leaves a socket, pool or timer open. Run by hand without that flag, such a file holds the suite for good:
// test/i52-vivo.test.ts held one for 72 minutes after all its tests passed.
// `pnpm test:exits [files…]` runs each file on its own, without --test-force-exit, with scripts/test-exits-hook.mjs
// loaded: a file whose process is still alive EXIT_WAIT_S seconds after its last test is named, with what is still
// open. Default: every test file, one at a time (two runs of one file share its lobes). Failing tests are
// listed but are pnpm test's business. Plain JavaScript so it starts from any shell, like scripts/test-critical.mjs.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";

const FILE_LIMIT_S = Number(process.env.FILE_LIMIT_S ?? 900);
const hook = new URL("./test-exits-hook.mjs", import.meta.url).href;
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync("test").filter((f) => f.endsWith(".test.ts")).sort().map((f) => `test/${f}`);

/** One file, run directly: under --test the parent only reports once the file's process has ended. */
function run(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", "--import", hook, file], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    const limit = setTimeout(() => child.kill("SIGKILL"), FILE_LIMIT_S * 1000);
    child.on("exit", (code, signal) => {
      clearTimeout(limit);
      const open = /PLA-332 STUCK (.*)$/m.exec(err)?.[1] ?? "";
      if (code === 3 && open) resolve({ verdict: "stuck", note: open });
      else if (signal) resolve({ verdict: "stuck", note: `still running after ${FILE_LIMIT_S} s (a test or a hook hangs)` });
      else resolve({ verdict: code === 0 ? "ok" : "fail", note: "" });
    });
  });
}

const stuck = [];
const failed = [];
for (const file of files) {
  const { verdict, note } = await run(file);
  if (verdict === "stuck") stuck.push(`${file}: ${note}`);
  if (verdict === "fail") failed.push(file);
  console.log(`${verdict === "ok" ? "ok   " : verdict === "fail" ? "fail " : "STUCK"} ${file}${note ? `  (${note})` : ""}`);
}
if (failed.length) console.log(`\n${failed.length} file(s) had failing tests (run them with pnpm test): ${failed.join(", ")}`);
if (stuck.length) {
  console.error(`\n${stuck.length} file(s) did not exit on their own:\n  ${stuck.join("\n  ")}`);
  console.error("Something they opened is still open (a pool, a server or its keep-alive or upgraded sockets, a timer). Close it where it was opened.");
  process.exit(1);
}
console.log(`\ntest:exits: ${files.length} file(s), every one exits on its own.`);
