// PLA-302: a keychain child that exits without reading its stdin must never crash the server. The live server died
// four times in 15 minutes on an uncaught EPIPE from child.stdin (src/camino/keys.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { needs } from "./platform.js";

const { runWithStdin } = await import("../src/camino/keys.js");

test("a child that exits before reading a large stdin resolves through its exit, with no uncaught error", { skip: needs({ posix: true }) }, async () => {
  const uncaught: unknown[] = [];
  const onErr = (e: unknown) => uncaught.push(e);
  process.on("uncaughtException", onErr);
  try {
    // 4 MB is far past the pipe buffer: the write is still pending when the child is gone.
    for (let i = 0; i < 5; i++) assert.equal(await runWithStdin("/bin/sh", ["-c", "exit 0"], "x".repeat(4 * 1024 * 1024), 5_000), "");
    await assert.rejects(runWithStdin("/bin/sh", ["-c", "exit 3"], "x".repeat(4 * 1024 * 1024), 5_000));
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    process.off("uncaughtException", onErr);
  }
  assert.deepEqual(uncaught, []);
});

test("a call with no input still reads the child's output", { skip: needs({ posix: true }) }, async () => {
  assert.equal(await runWithStdin("/bin/sh", ["-c", "printf ok"], "", 5_000), "ok");
  assert.equal(await runWithStdin("/bin/cat", [], "fed", 5_000), "fed");
});
