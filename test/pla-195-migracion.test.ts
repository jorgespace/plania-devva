// PLA-195: a migration at Publicar. A constraint dropped and added back in the same file is a replaced rule and holds
// nothing; statements that lose data still hold the release; each held statement reads as one plain sentence.
import assert from "node:assert/strict";
import { test } from "node:test";
import { destructive, sqlChanges } from "../src/camino/prod.js";
import { riesgoOf } from "../src/api/riesgo.js";

const { explainSql } = (await import(new URL("../ui/src/lib/migracion-words.ts", import.meta.url).href)) as Record<string, any>;

// Shaped like a drizzle-kit file that allows one more value in a CHECK (fictional table).
const WIDEN = `ALTER TABLE "pedido" DROP CONSTRAINT "pedido_estado";--> statement-breakpoint\nALTER TABLE "pedido" ADD CONSTRAINT "pedido_estado" CHECK ("pedido"."estado" in ('nuevo', 'pagado', 'enviado'));`;

test("PLA-195 #1: a rule dropped and added back under the same name holds nothing, here or in the delivery risk", async () => {
  assert.deepEqual(sqlChanges(WIDEN), []);
  assert.deepEqual(destructive(WIDEN), []);
  assert.equal(await riesgoOf(["drizzle/0013_x.sql"], async () => WIDEN), null);
  // Added back on another table, or another name: still a rule removed (shown, never held).
  const other = `ALTER TABLE "pedido" DROP CONSTRAINT "pedido_estado"; ALTER TABLE "envio" ADD CONSTRAINT "pedido_estado" CHECK (true);`;
  assert.deepEqual(sqlChanges(other), [{ sql: `ALTER TABLE "pedido" DROP CONSTRAINT "pedido_estado"`, loses: false }]);
  assert.deepEqual(destructive(other), []);
});

test("PLA-195 #2: what loses data holds; an index, a view, a type or a lone rule does not", () => {
  const sql = `DROP TABLE "sesion"; DROP INDEX "x_idx"; DROP VIEW v; DROP TYPE t; ALTER TABLE a DROP CONSTRAINT c; TRUNCATE "log";
    DELETE FROM "carrito"; DELETE FROM b WHERE id = 1; ALTER TABLE "cliente" DROP COLUMN "telefono";
    ALTER TABLE cliente ALTER COLUMN nota DROP DEFAULT; ALTER TABLE cliente ALTER COLUMN nota DROP NOT NULL;
    ALTER TABLE "cita" RENAME COLUMN "hora" TO "inicio"; ALTER TABLE "cita" ALTER COLUMN "precio" SET DATA TYPE numeric;`;
  const c = sqlChanges(sql);
  assert.deepEqual(c.filter((x) => x.loses).map((x) => x.sql), [`DROP TABLE "sesion"`, `TRUNCATE "log"`, `DELETE FROM "carrito"`, `ALTER TABLE "cliente" DROP COLUMN "telefono"`, `ALTER TABLE "cita" RENAME COLUMN "hora" TO "inicio"`, `ALTER TABLE "cita" ALTER COLUMN "precio" SET DATA TYPE numeric`]);
  assert.deepEqual(c.filter((x) => !x.loses).map((x) => x.sql), [`DROP INDEX "x_idx"`, "DROP VIEW v", "DROP TYPE t", "ALTER TABLE a DROP CONSTRAINT c"]);
});

test("PLA-195 #3: each statement reads as one sentence about the app's data, never SQL", () => {
  const cases: [string, string][] = [
    [`DROP TABLE "sesion"`, "Borra la tabla «sesion» con todo lo que guarda."],
    [`ALTER TABLE "cliente" DROP COLUMN "telefono"`, "Borra el dato «telefono» de «cliente»: se pierde lo guardado ahí."],
    [`TRUNCATE "log"`, "Vacía la tabla «log»: borra todas sus filas."],
    [`DELETE FROM "public"."carrito"`, "Borra todas las filas de «carrito»."],
    [`ALTER TABLE "cita" RENAME COLUMN "hora" TO "inicio"`, "Cambia el nombre de «hora» a «inicio» en «cita»: lo que use el nombre viejo deja de encontrarlo."],
    [`ALTER TABLE "cita" ALTER COLUMN "precio" SET DATA TYPE numeric`, "Cambia la forma en que se guarda «precio» en «cita»: los datos se convierten y alguno podría no caber."],
    [`ALTER TABLE "pedido" DROP CONSTRAINT "pedido_estado"`, "Quita la regla «pedido_estado» de «pedido»: no borra datos, deja de revisar lo que se guarda."],
    [`DROP INDEX "x_idx"`, "Quita el índice «x_idx»: no borra datos; algunas búsquedas pueden ir más lentas."],
    [`ALTER TABLE "a" DROP CONSTRAINT "c", DROP COLUMN "d"`, "Borra el dato «d» de «a»: se pierde lo guardado ahí."],
    ["CREATE something odd", "Cambia la forma de los datos."],
  ];
  for (const [sql, want] of cases) {
    const got = explainSql(sql, "es");
    assert.equal(got, want, sql);
    assert.ok(!/\b(ALTER|DROP|TABLE|COLUMN)\b/.test(got), `no SQL in «${got}»`);
  }
  assert.equal(explainSql(`DROP TABLE "sesion"`, "en"), "Deletes the table «sesion» with everything in it.");
});
