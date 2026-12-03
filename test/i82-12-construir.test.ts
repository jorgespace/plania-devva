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

test("PLA-I82-12: the decisions the PO took by default are listed; the ones the owner picked are not", () => {
  const f = buildFacts(
    {
      plan: { steps: [step("Esqueleto", ["drizzle/migrations/0040_abonos.sql"]), step("Pantalla")], size: "Mediano." },
      decisions: [
        { n: 1, question: "¿En qué moneda?", options: ["Pesos", "Dólares"], state: "assumed", chosen: 0 },
        { n: 2, question: "¿Quién registra el pago?", options: ["La dueña", "Cualquier empleado"], state: "decided", chosen: 1 },
        { n: 3, question: "¿Qué pasa si paga de más?", options: ["Saldo a favor", "Se devuelve"], state: "assumed", chosen: 0 },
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
