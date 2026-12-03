// PLA-I82-14 (guided test 4): a delivery card read «Pruebas: 0 pasan · 0 fallan · Sin vista previa» although Taller had
// recorded a passing test run. The card shows the latest passing run's counts and what ran. Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceRow } from "../src/api/company-decisions.js";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const v2 = await load("lib/v2.ts");
const ev = await load("lib/evidencia.ts");

const row = (verdict: string, pass: number | null, fail: number | null, cite = "pnpm test") => ({ verdict, cite, counts: pass == null && fail == null ? null : { pass: pass ?? undefined, fail: fail ?? undefined } });

test("the card's result: the newest, unless it is a pass that counted nothing and an older pass counted", () => {
  const counted = row("pass", 42, 0);
  const empty = row("pass", 0, 0, "revisión del commit");
  assert.equal(evidenceRow([empty, counted]), counted, "the passing run's counts, not 0 · 0");
  assert.equal(evidenceRow([row("pass", null, null), counted]), counted);
  const failed = row("fail", 0, 0);
  assert.equal(evidenceRow([failed, counted]), failed, "a newer failure is never hidden");
  const warn = row("warn", 0, 0);
  assert.equal(evidenceRow([warn, counted]), warn, "nor a newer result that is not a pass");
  const newer = row("pass", 50, 0);
  assert.equal(evidenceRow([newer, counted]), newer);
  assert.equal(evidenceRow([empty]), empty, "nothing better: the newest");
  assert.equal(evidenceRow([]), null);
});

test("the card's line says the counts and what ran; 0 and 0 say the verdict instead", () => {
  const at = "2026-12-01T10:00:00Z";
  assert.equal(v2.evidenceText({ evidence: { verdict: "pass", kind: "test", cite: "pnpm test", pass: 42, fail: 0, at }, files: 3 }).text, "Pruebas: 42 pasan · 0 fallan (pnpm test) · 3 archivos cambiados");
  assert.equal(v2.evidenceText({ evidence: { verdict: "pass", kind: "verify", cite: "", pass: 0, fail: 0, at }, files: null }).text, "Pruebas: en verde");
  assert.doesNotMatch(v2.evidenceText({ evidence: { verdict: "pass", kind: "verify", cite: "x", pass: 0, fail: 0, at }, files: null }).text, /0 pasan/);
  const long = "node --test test/a.test.ts test/b.test.ts test/c.test.ts test/d.test.ts test/e.test.ts";
  assert.ok(v2.evidenceText({ evidence: { verdict: "pass", kind: "test", cite: long, pass: 9, fail: 0, at }, files: null }).text.endsWith("…)"));
  // The delivery's evidence panel: the counts and what ran; 0 of 0 is the verdict.
  const d = (e: Record<string, unknown>) => ({ links: [], evidence: { kind: "test", at, ...e } });
  assert.deepEqual(ev.evidenceView(null, d({ verdict: "pass", cite: "pnpm test", pass: 42, fail: 0 })).tests, { value: "42 de 42", ok: true, sub: "pnpm test" });
  assert.equal(ev.evidenceView(null, d({ verdict: "pass", cite: "pnpm test", pass: 0, fail: 0 })).tests.value, "Pasan");
});
