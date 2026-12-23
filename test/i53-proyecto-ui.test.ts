// PLA-I53-5: one stage-to-word map for the whole app. Pure and source checks; no browser, no database. Fake names only.
//   #1  the lane grid is gone; Merged and Released are Hecho
//   #2  one stage-to-word map (lib/etapas.ts ETAPA_WORD); NOW_WORD and the seats' status words read it; visuals.tsx
//       has no WORD of its own
// The old project page (/p/<slug>) that drew the board and the Lista view is gone: /p/<slug> opens La corriente.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const etapas = await load("lib/etapas.ts");
const edificio = await load("lib/edificio.ts");
const src = (p: string) => readFileSync(new URL(`../ui/src/${p}`, import.meta.url), "utf8");

test("I53-5 #1: the lane grid is gone; Merged and Released stand under Hecho", () => {
  assert.equal(existsSync(new URL("../ui/src/components/plan/lane-grid.tsx", import.meta.url)), false);
  assert.doesNotMatch(src("lib/lanes.ts"), /LANE_COLUMNS|emptyColumns|waitsLabel/, "the column code went with the grid");
  // Merged and Released stand under Hecho, never under Revisión.
  for (const id of ["integrado", "publicado"]) assert.equal(etapas.columnOf({ etapa: id }), "hecho");
  assert.equal(etapas.statusEtapa("Merged"), "integrado");
});

test("I53-5 #2: one stage-to-word map; every other word reads it", () => {
  // The only Record of stage words is ETAPA_WORD.
  const maps = ["lib/etapas.ts", "lib/status.ts", "lib/edificio.ts", "lib/org.ts", "components/plan/visuals.tsx"]
    .map((f) => [f, (src(f).match(/"In review":\s*"/g) ?? []).length + (src(f).match(/\bdevuelto:\s*"/g) ?? []).length] as const)
    .filter(([, n]) => n > 0)
    .map(([f]) => f);
  assert.deepEqual(maps, ["lib/etapas.ts"], "one file spells the stage words");
  assert.equal((src("lib/etapas.ts").match(/Record<EtapaId, string>/g) ?? []).length, 1, "and in it, one stage-to-word map");
  assert.doesNotMatch(src("components/plan/visuals.tsx"), /const WORD\b|statusWord/);
  assert.match(src("lib/edificio.ts"), /BACK_WORD = ETAPA_WORD\.devuelto/);
  assert.equal(edificio.NOW_WORD.back, etapas.ETAPA_WORD.devuelto);
  assert.equal(edificio.NOW_WORD.you, etapas.ETAPA_WORD.te_toca);
  assert.equal(etapas.statusWord("In review"), "En revisión");
});
