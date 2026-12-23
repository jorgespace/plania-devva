// PLA-I82-12 (guided test 4): «Constrúyelo» says the plan's size, whether it migrates the database, and the decisions the
// PO took for the owner at the Idea stage, each changeable. No «presa» in the owner's words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const lib = (f: string) => new URL(`../ui/src/lib/${f}`, import.meta.url).href;
const { buildFacts, touchesDatabase, sizeLine } = (await import(lib("construir.ts"))) as typeof import("../ui/src/lib/construir.js");
const { FICHA_WORDS } = (await import(lib("ficha-words.ts"))) as { FICHA_WORDS: Record<"es" | "en", unknown> };
const { RIO_WORDS } = (await import(lib("rio-words.ts"))) as { RIO_WORDS?: Record<"es" | "en", unknown> };

const step = (title: string, files: string[] = [], done_when = "") => ({ title, done_when, files });

test("PLA-I82-12: a step that touches a migration file, or says so, makes it a migration", () => {
  assert.equal(touchesDatabase([step("Pantalla de pagos", ["app/pagos/page.tsx"])]), false);
  assert.equal(touchesDatabase([step("Esqueleto", ["drizzle/migrations/0012_pagos.sql", "src/db/schema.ts"])]), true);
  assert.equal(touchesDatabase([step("Esqueleto", ["prisma/schema.prisma"])]), true);
  assert.equal(touchesDatabase([step("Esqueleto", ["supabase/migrations/*.sql"])]), true);
  assert.equal(touchesDatabase([step("Agregar la tabla de abonos")]), false, "a table in words alone is not enough");
  assert.equal(touchesDatabase([step("Agregar la nueva tabla de abonos")]), true);
  assert.equal(touchesDatabase([step("Guardar el abono", [], "Una migración agrega la columna pagado")]), true);
});

test("PLA-I82-12: the size line is the steps and the PO's size, short and lower case", () => {
  assert.equal(sizeLine(4, "Mediano. Unos dos días de trabajo de Taller.", "es"), "4 pasos · mediano");
  assert.equal(sizeLine(1, null, "es"), "1 paso");
  assert.equal(sizeLine(3, "Tamaño: Chico", "es"), "3 pasos · chico");
  assert.equal(sizeLine(2, "Small", "en"), "2 steps · small");
});

test("PLA-I82-12: the decisions the PO took by default are listed apart from the ones the owner picked", () => {
  const f = buildFacts(
    {
      plan: { steps: [step("Esqueleto", ["drizzle/migrations/0040_abonos.sql"]), step("Pantalla")], size: "Mediano." },
      decisions: [
        { n: 1, question: "¿En qué moneda?", options: ["Pesos", "Dólares"], state: "assumed", chosen: 1 },
        { n: 2, question: "¿Quién registra el pago?", options: ["La dueña", "Cualquier empleado"], state: "decided", chosen: 2 },
        { n: 3, question: "¿Qué pasa si paga de más?", options: ["Saldo a favor", "Se devuelve"], state: "assumed", chosen: 1 },
      ],
    },
    "es",
  );
  assert.equal(f.size, "2 pasos · mediano");
  assert.equal(f.migration, true);
  assert.deepEqual(
    f.assumed.map((a) => [a.n, a.line]),
    [
      [1, "¿En qué moneda? → Pesos"],
      [3, "¿Qué pasa si paga de más? → Saldo a favor"],
    ],
  );
  assert.deepEqual(f.confirmed.map((a) => [a.n, a.line]), [[2, "¿Quién registra el pago? → Cualquier empleado · confirmado"]]);
});

test("PLA-I92-7: the assumed line shows options[chosen - 1] for the 1-based number the API sends", () => {
  // The API's decisionView sends chosen = index + 1; a PO that applied the 2nd of 3 options sends chosen 2.
  const f = buildFacts({ plan: null, plan_steps: ["Uno"], decisions: [{ n: 1, question: "¿Cómo se paga?", options: ["Efectivo", "Tarjeta", "Transferencia"], state: "assumed", chosen: 2 }] }, "es");
  assert.deepEqual(f.assumed.map((a) => a.line), ["¿Cómo se paga? → Tarjeta"]);
  const last = buildFacts({ plan: null, decisions: [{ n: 1, question: "¿Dónde?", options: ["Arriba", "Abajo"], state: "assumed", chosen: 2 }] }, "es");
  assert.deepEqual(last.assumed.map((a) => a.line), ["¿Dónde? → Abajo"], "the last option is shown, never dropped");
  const none = buildFacts({ plan: null, decisions: [{ n: 1, question: "¿Dónde?", options: ["Arriba"], state: "assumed", chosen: 0 }] }, "es");
  assert.deepEqual(none.assumed, [], "0 is not an option number");
});

test("PLA-I92-7: a decision the owner just confirmed stays in the summary, marked confirmed", () => {
  const before = buildFacts({ plan: null, decisions: [{ n: 1, question: "¿En qué moneda?", options: ["Pesos", "Dólares"], state: "assumed", chosen: 1 }] }, "es");
  assert.equal(before.assumed.length, 1);
  const after = buildFacts({ plan: null, decisions: [{ n: 1, question: "¿En qué moneda?", options: ["Pesos", "Dólares"], state: "decided", chosen: 1 }] }, "es");
  assert.deepEqual(after.assumed, []);
  assert.deepEqual(after.confirmed.map((a) => a.line), ["¿En qué moneda? → Pesos · confirmado"]);
  const src = readFileSync(new URL("../ui/src/components/corriente/ficha.tsx", import.meta.url), "utf8");
  assert.match(src, /facts\.confirmed\.map/, "the Constrúyelo bar draws the confirmed ones");
});

test("PLA-I92-7: API and screen agree on one numbering, documented at both types", () => {
  const api = readFileSync(new URL("../src/api/company-idea.ts", import.meta.url), "utf8");
  assert.match(api, /chosen: s\.chosen \+ 1/, "the API sends 1-based option numbers");
  assert.match(api, /option numbers \(1-based\)/);
  const ui = readFileSync(new URL("../ui/src/lib/api.ts", import.meta.url), "utf8");
  assert.match(ui, /option numbers \(from 1\)/);
  const lib = readFileSync(new URL("../ui/src/lib/construir.ts", import.meta.url), "utf8");
  assert.match(lib, /1-based/);
});

test("PLA-I82-12: a plan written by hand (no data) says nothing about migrations, never «no»", () => {
  const f = buildFacts({ plan: null, plan_steps: ["Uno", "Dos"] }, "es");
  assert.equal(f.size, "2 pasos");
  assert.equal(f.migration, null);
  assert.deepEqual(f.assumed, []);
});

test("PLA-I82-12: the ficha's words and the current's label have no «presa» or dam", () => {
  const blob = JSON.stringify([FICHA_WORDS, RIO_WORDS ?? null]);
  assert.doesNotMatch(blob, /presa|\bdam\b/i);
  const rio = readFileSync(new URL("../ui/src/lib/rio-words.ts", import.meta.url), "utf8");
  assert.doesNotMatch(rio, /presa|\bdam waits\b/i);
});

test("PLA-I82-12: the Constrúyelo bar draws the facts and a Cambiar per decision", () => {
  const src = readFileSync(new URL("../ui/src/components/corriente/ficha.tsx", import.meta.url), "utf8");
  assert.match(src, /buildFacts\(d\)/);
  assert.match(src, /data-control="ficha-cambiar-decision"/);
  assert.match(src, /set\(\{ sel: "entendido" \}\)/, "Cambiar opens the stop where the decisions are changed");
});

test("PLA-I82-36: the PO's decisions fold to one line that opens them, and the Lista bar scrolls inside the ficha", async () => {
  const { CONSTRUIR_WORDS } = (await import(lib("construir.ts"))) as typeof import("../ui/src/lib/construir.js");
  assert.equal(CONSTRUIR_WORDS.es.fold(4, 0), "El PO decidió 4 cosas por ti");
  assert.equal(CONSTRUIR_WORDS.es.fold(1, 2), "El PO decidió 1 cosa por ti · ya confirmaste 2");
  assert.equal(CONSTRUIR_WORDS.es.fold(0, 2), "Ya confirmaste 2");
  assert.equal(CONSTRUIR_WORDS.en.fold(0, 1), "You already confirmed 1");
  const src = readFileSync(new URL("../ui/src/components/corriente/ficha.tsx", import.meta.url), "utf8");
  assert.match(src, /data-control="ficha-ver-decisiones"/);
  assert.match(src, /aria-expanded=\{ui\.decided\}/);
  // The list renders only once opened; every «Cambiar» is still in it.
  // PLA-I117-5: off the Resumen (where the deck under the card shows them) the fold still opens them.
  assert.match(src, /const folded = !enMesa && facts\.assumed\.length \+ facts\.confirmed\.length > 0;/);
  assert.match(src, /\{ui\.decided && folded && \(/);
  const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
  assert.match(css, /\.cor-ficha-ahora:has\(\.cor-build-facts, \.cor-build-fold\) \{ flex: 0 1 auto; min-height: 100px; overflow: hidden; \}/);
  assert.match(css, /> \.cor-ficha-ahora-tx \{ align-self: stretch; min-height: 0; overflow-y: auto;/);
});
