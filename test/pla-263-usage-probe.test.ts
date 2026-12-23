// PLA-263: the free /usage probe got killed at 60 s on a Mac where `claude -p /usage` takes about a minute, so an
// idle server never refreshed its plan reading and skipped every run. The timeout now fits, and a failed probe says
// why in the log. A fake claude binary (a shell script) stands in; the timeouts are scaled down. Unix only.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { needs } from "./platform.js";

const { defaultProbeUsage, PROBE_TIMEOUT_MS } = await import("../src/runner/runner.js");
const { parseUsageText } = await import("../src/runner/stream.js");
const TMP = mkdtempSync(path.join(tmpdir(), "plania-263-"));
const bin = path.join(TMP, "claude");
const result = "Current session: 53% used · resets soon\\nCurrent week (all models): 26% used";
writeFileSync(bin, `#!/bin/sh\nsleep 1\nprintf '%s' '{"result":"${result}"}'\n`);
chmodSync(bin, 0o755);
const env = { ...process.env, CLAUDE_CODE_BIN: bin, XDG_CACHE_HOME: path.join(TMP, "cache") };
after(() => rmSync(TMP, { recursive: true, force: true }));

test("PLA-263: the probe's timeout fits a /usage that takes about a minute", () => {
  assert.ok(PROBE_TIMEOUT_MS >= 150_000, String(PROBE_TIMEOUT_MS));
});

test("PLA-263: a slow /usage still gives its text, and a killed one says so in the log", { skip: needs({ posix: true }) }, async () => {
  const text = await defaultProbeUsage(env, 5_000)();
  assert.equal(parseUsageText(text ?? "")?.fiveHourPct, 53);
  const logs: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void logs.push(a.join(" "));
  try {
    assert.equal(await defaultProbeUsage(env, 300)(), null);
  } finally {
    console.log = log;
  }
  assert.ok(logs.some((l) => /\/usage probe failed after \d+ s: timed out/.test(l)), logs.join("\n"));
});
