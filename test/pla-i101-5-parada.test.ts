// PLA-I101-5: the card leads with how long a delivery waited and why it stopped, in plain words, and the step page no
// longer draws a waived check as done nor says «El plan no dice cómo probarlo» while the sample says how.
import assert from "node:assert/strict";
import { test } from "node:test";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const { paradaOf, plainReason, waitSpan } = await load("lib/parada.ts");
const { pasoOf, probarOf } = await load("lib/ficha-paso.ts");

const NOW = Date.parse("2026-12-11T02:00:00Z");
const open = { state: null, at: "2026-12-11T00:58:00Z" };

test("the lead line: the wait, then the reason without paths; the files are kept for «Ver archivos»", () => {
  const v = paradaOf({ ...open, sola: { entra: false, motivo: "Borrar datos: siempre te pregunta, la decides tú. Por drizzle/meta/0050_snapshot.json." } }, NOW, "es");
  assert.equal(v.line, "Te espera desde hace 1 h 2 min: borrar datos: siempre te pregunta, la decides tú.");
  assert.deepEqual(v.files, ["drizzle/meta/0050_snapshot.json"]);
  assert.equal(v.selfClearing, false);

  const r = paradaOf({ ...open, hold: "Toca pagos o cobros (src/app/pagos/checkout.tsx): revísala tú." }, NOW, "es");
  assert.equal(r.line, "Te espera desde hace 1 h 2 min: toca pagos o cobros: revísala tú.");
  assert.deepEqual(r.files, ["src/app/pagos/checkout.tsx"]);
});

test("no reason: only the wait; decided or going in by itself: nothing", () => {
  assert.equal(paradaOf({ ...open }, NOW, "es").line, "Te espera desde hace 1 h 2 min.");
  assert.equal(paradaOf({ ...open, state: { action: "aceptar" } }, NOW, "es"), null);
  assert.equal(paradaOf({ ...open, sola: { entra: true, motivo: null } }, NOW, "es"), null);
});

test("a reason Plania clears by itself says so", () => {
  const v = paradaOf({ ...open, hold: "Las pruebas siguen corriendo.", checks: { ci: "pending" } }, NOW, "es");
  assert.equal(v.selfClearing, true);
  assert.equal(paradaOf({ ...open, hold: "Las pruebas siguen corriendo.", verify: { state: "running" } }, NOW, "es").selfClearing, true);
});

test("plainReason keeps words that are not files, and waitSpan reads in minutes, hours and days", () => {
  assert.deepEqual(plainReason("Falta 1 check: capturas a 375."), { text: "Falta 1 check: capturas a 375.", files: [] });
  assert.equal(plainReason("Borrar datos, pagos: siempre te pregunta. Por a/b.sql, c/d.ts.").text, "Borrar datos, pagos: siempre te pregunta.");
  assert.equal(waitSpan(30_000, "es"), "un momento");
  assert.equal(waitSpan(20 * 60_000, "es"), "20 min");
  assert.equal(waitSpan(2 * 3_600_000, "es"), "2 h");
  assert.equal(waitSpan(5 * 86_400_000, "es"), "5 días");
  assert.equal(paradaOf({ ...open }, NOW, "en").line, "Waiting for you for 1 h 2 min.");
});

test("the step page: a waived check reads «Sin comprobar» with its reason, never done; «Para probarlo» falls back to the sample", () => {
  const d = { built: { steps: [{ key: "S-1", phase: 1, pr: null }] }, plan: null };
  const riel = { total: 1, steps: [{ key: "S-1", n: 1, full: "Paso", icon: "done", meta: "" }] };
  const checks = [
    { text: "Capturas a 375", done: false, waived: { at: "x", by: null, reason: "El dueño respondió: «Sí, ciérrala sin capturas»", approval_id: null } },
    { text: "Pruebas en verde", done: true, waived: null },
  ];
  const v = pasoOf(d, riel, "S-1", checks, null, ["Abre Mayor o menor", "Elige actores", "Juega una ronda"]);
  assert.deepEqual(v.listo, [
    { text: "Capturas a 375", done: false, waived: "El dueño respondió: «Sí, ciérrala sin capturas»" },
    { text: "Pruebas en verde", done: true },
  ]);
  assert.equal(v.probar, "1. Abre Mayor o menor\n2. Elige actores\n3. Juega una ronda");
  assert.equal(pasoOf(d, riel, "S-1", checks, null, null).probar, null, "nothing to fall back on");
  assert.equal(probarOf(["  ", ""]), null);
});
