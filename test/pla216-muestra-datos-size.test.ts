// PLA-216 (guided test 4): finish's muestra.datos is nested in the input, and nested strings without their own limit
// were capped at 500 characters, so a builder's three-row sample (~700) was refused although the schema allows 20000.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSizes } from "../src/mcp/limits.js";

test("PLA-216: muestra.datos takes up to 20000 characters; frase keeps 160; other nested strings keep 500", () => {
  const sql = `insert into novia (id, nombre) values ('mia-i13-3-a', 'Novia de prueba');`.repeat(10);
  assert.ok(sql.length > 700);
  assert.doesNotThrow(() => checkSizes({ key: "MIA-1", muestra: { frase: "Se ve el saldo", datos: sql } }));
  assert.throws(() => checkSizes({ muestra: { datos: "x".repeat(20_001) } }), /TOO_LARGE/);
  assert.throws(() => checkSizes({ muestra: { frase: "x".repeat(161) } }), /TOO_LARGE/);
  assert.throws(() => checkSizes({ algo: { otro: "x".repeat(501) } }), /TOO_LARGE/);
});
