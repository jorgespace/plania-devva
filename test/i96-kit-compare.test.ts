// PLA-I96-7: the compare command's verdict, on made-up replay results (no claude, no network).
//   - a shorter prompt with the same pass rate and fewer tokens is a win
//   - a pass-rate gap inside 1/√(cases × trials) is no difference seen; outside it, the higher pass rate wins
//   - every token kind, cost and minutes are reported as mean ± spread
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const { formatCompare, kitAt, noiseFloor, sideOf, spread, verdictOf } = await import("../scripts/kit-compare.js");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// cases × trials results; pass(i, n) says whether case i's trial n passed; tokens(i, n) its total (split 1:1:7:1).
function result(cases: number, trials: number, pass: (i: number, n: number) => boolean, tokens: (i: number, n: number) => number): any {
  const cs = Array.from({ length: cases }, (_, i) => {
    const ts = Array.from({ length: trials }, (_, n) => {
      const t = tokens(i, n);
      return {
        n: n + 1,
        passed: pass(i, n),
        claude: { ok: true, exit_code: 0, subtype: "success", timed_out: false },
        verify: [],
        turns: 10 + (n % 3),
        tokens: { input: t / 10, output: t / 10, cacheRead: (7 * t) / 10, cacheCreate: t / 10, total: t },
        cost_usd: t / 1_000_000,
        plania: { calls: {}, finished: true },
        duration_s: 300 + n * 30,
        error: null,
      };
    });
    const passed = ts.filter((t) => t.passed).length;
    return { id: `c${i}`, project: "p", trials: ts, passed, pass_rate: passed / trials, pass_k: passed === trials };
  });
  return { stamp: "s", started_at: "", options: { trials, role_prompt: null, kit: null, model: null, max_turns: 60 }, cases: cs, totals: {} };
}

test("PLA-I96-7: a shorter prompt with the same pass rate and fewer tokens is a win", () => {
  const passing = (i: number) => i % 5 !== 0; // 20 of 25 cases pass every trial, on both sides
  const jitter = (i: number, n: number) => ((i * 7 + n * 13) % 11) * 1_000;
  const a = sideOf("long", result(25, 3, passing, (i, n) => 400_000 + jitter(i, n)));
  const b = sideOf("short", result(25, 3, passing, (i, n) => 300_000 + jitter(i, n)));
  const v = verdictOf(a, b);
  assert.equal(a.pass_rate, b.pass_rate);
  assert.equal(v.winner, "b");
  assert.equal(v.why, "fewer_tokens");
  assert.match(formatCompare(a, b, v), /b wins: the same score with fewer tokens/);
  // The other way round, a is the one with fewer tokens.
  assert.equal(verdictOf(b, a).winner, "a");
});

test("PLA-I96-7: a pass-rate gap inside the noise floor is no difference seen; outside it the higher rate wins", () => {
  assert.ok(Math.abs(noiseFloor(75) - 0.1155) < 0.001); // 25 cases × 3 trials
  const tokens = (i: number, n: number) => 300_000 + ((i + n) % 4) * 50_000;
  // 80 % against 84 %: 3 more trials passed of 75, inside ±11.5 points.
  const a = sideOf("a", result(25, 3, (i, n) => (i * 3 + n) % 5 !== 0, tokens));
  const b = sideOf("b", result(25, 3, (i, n) => (i * 3 + n) % 5 !== 0 || (i * 3 + n) < 10, tokens));
  const close = verdictOf(a, b);
  assert.ok(b.pass_rate > a.pass_rate && b.pass_rate - a.pass_rate < close.floor);
  assert.equal(close.winner, null);
  assert.equal(close.why, "no_difference");
  assert.match(formatCompare(a, b, close), /No difference seen/);
  // 40 % against 100 %: b wins on pass rate, whatever the tokens.
  const weak = sideOf("weak", result(25, 3, (i) => i < 10, (i, n) => 100_000 + n));
  const strong = sideOf("strong", result(25, 3, () => true, (i, n) => 900_000 + n));
  const far = verdictOf(weak, strong);
  assert.equal(far.winner, "b");
  assert.equal(far.why, "pass_rate");
});

test("PLA-I96-7: the report gives every token kind, cost and minutes as mean ± spread", () => {
  assert.deepEqual(spread([2, 4, 6]), { mean: 4, sd: 2, n: 3 });
  assert.deepEqual(spread([]), { mean: 0, sd: 0, n: 0 });
  const r = result(2, 3, () => true, (i, n) => 1_000_000 + n * 100_000);
  const s = sideOf("x", r);
  assert.equal(s.tokens.mean, 1_100_000);
  assert.equal(s.cache_read.mean, 770_000);
  assert.equal(s.cost_usd.mean, 1.1);
  const text = formatCompare(s, s, verdictOf(s, s));
  for (const row of ["pass rate", "pass^k", "turns", "tokens (all kinds)", "input", "output", "cache read", "cache write", "cost (list price)", "minutes"]) assert.match(text, new RegExp(`\\n${row.replace(/[()^]/g, "\\$&")}|\\n  ${row}`), row);
  // Six trials: 1.0, 1.1 and 1.2 M twice; their spread is the sample standard deviation.
  assert.match(text, /1,100,000 ± 89,443/);
  assert.match(text, /\$1\.10 ± \$0\.09/);
});

test("PLA-I96-7: the kit at a commit is this repo's kit/ as it was then; documented in docs/developers.md", () => {
  const k = kitAt("HEAD");
  try {
    assert.ok(existsSync(path.join(k.dir, "roles")));
    assert.equal(k.sha, execFileSync("git", ["-C", ROOT, "rev-parse", "HEAD"], { encoding: "utf8" }).trim());
  } finally {
    k.done();
  }
  assert.equal(existsSync(k.dir), false);
  const doc = readFileSync(path.join(ROOT, "docs", "developers.md"), "utf8");
  assert.match(doc, /pnpm kit:compare/);
  assert.match(doc, /no difference seen/i);
});
