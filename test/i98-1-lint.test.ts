// PLA-I98-1: `pnpm lint` compares oxlint's findings with config/lint-baseline.json, which may only shrink.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
// @ts-expect-error plain JavaScript script, no types
import { compare, count } from "../scripts/lint.mjs";

type F = { file: string; rule: string; line: number; message: string };
const f = (file: string, rule: string, line = 1): F => ({ file, rule, line, message: "m" });

test("a file and rule over the baseline is reported with its lines", () => {
  const { over } = compare([f("a.ts", "r", 3), f("a.ts", "r", 9)], { "a.ts": { r: 1 } });
  assert.equal(over.length, 1);
  assert.equal(over[0].n, 2);
  assert.equal(over[0].allowed, 1);
  assert.deepEqual(over[0].lines.map((l: F) => l.line), [3, 9]);
});

test("a rule new to a file counts against a baseline of zero", () => {
  const { over } = compare([f("b.ts", "new-rule")], { "b.ts": { r: 4 } });
  assert.deepEqual(over.map((o: { rule: string }) => o.rule), ["new-rule"]);
});

test("fewer findings pass and are listed as shrunk", () => {
  const { over, shrunk } = compare([f("a.ts", "r")], { "a.ts": { r: 3 }, "gone.ts": { r: 1 } });
  assert.equal(over.length, 0);
  assert.deepEqual(shrunk.map((s: { file: string; n: number }) => [s.file, s.n]), [["a.ts", 1], ["gone.ts", 0]]);
});

test("counts are per file and rule, so lines moving inside a file change nothing", () => {
  assert.deepEqual(count([f("a.ts", "r", 1), f("a.ts", "r", 50), f("a.ts", "q", 2)]), { "a.ts": { r: 2, q: 1 } });
});

test("pnpm lint is the ratchet, and the baseline is committed", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.lint, "node scripts/lint.mjs");
  const baseline = JSON.parse(readFileSync(new URL("../config/lint-baseline.json", import.meta.url), "utf8"));
  assert.ok(Object.keys(baseline).length > 0);
});

test("both tsconfigs keep noFallthroughCasesInSwitch and noImplicitReturns on", () => {
  for (const p of ["../tsconfig.json", "../ui/tsconfig.json"]) {
    const o = JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8")).compilerOptions;
    assert.equal(o.noFallthroughCasesInSwitch, true, p);
    assert.equal(o.noImplicitReturns, true, p);
  }
});
