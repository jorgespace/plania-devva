// PLA-I87-24: a failed check's tail keeps the real error, not only a wrapper script's stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepErrorLines, tailOf } from "../src/runner/verify.js";

const WRAPPED = [
  "> app@1.0.0 build",
  "> next build",
  "Creating an optimized production build ...",
  "Error: DATABASE_URL is not set",
  "    at loadEnv (/w/src/lib/env.ts:12:11)",
  ...Array.from({ length: 30 }, (_, i) => `Collecting page data ${i}`),
  "node:child_process:942",
  "    throw err;",
  "Error: Command failed: npm run build",
  "    at checkExecSyncError (node:child_process:942:11)",
  "    at execSync (node:child_process:1014:15)",
  "    at run (file:///w/scripts/build.mjs:4:3)",
  "  status: 1,",
  "  signal: null,",
  "  output: [ null, null, null ],",
  "  pid: 52464,",
  "  stdout: null,",
  "  stderr: null",
  "}",
  "Node.js v24.21.0",
];

test("PLA-I87-24: a build wrapped by a script keeps its first real error and drops the wrapper's stack", () => {
  const out = keepErrorLines(WRAPPED, 15);
  assert.ok(out.length <= 15, `within the line cap (${out.length})`);
  assert.ok(out.includes("Error: DATABASE_URL is not set"), out.join("\n"));
  assert.ok(!out.some((l) => /pid: 52464|stdout: null|Node\.js v24/.test(l)), "the wrapper's stack is gone");
  assert.ok(out.includes("…"), "a marker shows lines were skipped");
});

test("PLA-I87-24: a plain failure with its error at the end keeps the last lines as they were", () => {
  const lines = [...Array.from({ length: 50 }, (_, i) => `ok ${i}`), "not ok 51 - adds", "Error: expected 2, got 3", "# fail 1"];
  assert.deepEqual(keepErrorLines(lines, 10), lines.slice(-10));
});

test("PLA-I87-24: a short output is kept whole, and a stack-only output is not emptied", () => {
  assert.deepEqual(keepErrorLines(["a", "b"], 10), ["a", "b"]);
  const stack = ["    at x (y:1:1)", "Node.js v24.21.0"];
  assert.deepEqual(keepErrorLines(stack, 10), stack);
});

test("PLA-I87-24: tailOf keeps the error, scrubs known values and stays within its size", () => {
  const text = WRAPPED.join("\n").replace("DATABASE_URL is not set", "cannot reach postgres://u:topsecret-i87-24@h/db"); // gitleaks:allow
  const t = tailOf(text, ["postgres://u:topsecret-i87-24@h/db"]); // gitleaks:allow
  assert.match(t, /cannot reach/);
  assert.doesNotMatch(t, /topsecret-i87-24/);
  assert.ok(t.length <= 4000);
});
