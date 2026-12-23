// PLA-I86-10 «Cuándo me pregunta», the screen's pure logic (ui/src/lib/cuando-pregunta.ts): the rows per kind, the
// quick choices, «Modo experto»'s refusals, and the page's place in Ajustes. Two levels since PLA-I93-3. No browser,
// no database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ASK_LEVELS, FIXED_KINDS, WORK_KINDS } from "../src/asking/levels.js";
import * as ui from "../ui/src/lib/cuando-pregunta.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const layer = { tokens: 0, runs: 0, unknown: 0 };
const nulls = { build: null, verify: null, redo: null };
const kindRead = (patch: Partial<ui.KindRead>): ui.KindRead => ({
  kind: "screen",
  fixed: false,
  level: "always",
  stored: "always",
  ignored: null,
  choices: ["always", "at_end"],
  streak: 3,
  needed: 10,
  offer: null,
  price: { kind: "screen", accepted: 0, layers: { build: layer, verify: layer, redo: layer }, per_accepted: nulls, unknown_runs: 0 },
  ...patch,
});
const read = (kinds: ui.KindRead[]): ui.AskingRead => ({ project: "micasa", version: 1, offer_after: 10, fixed: [...FIXED_KINDS], kinds, unknown_runs: 0 });

test("I86-10: kindRows: label, level, choices with the current one, the fixed line, the streak and no price yet", () => {
  const rows = ui.kindRows(read([kindRead({ choices: ["always", "at_end"], level: "at_end", stored: "at_end" }), kindRead({ kind: "sign_in", fixed: true, choices: [], offer: "at_end" })]), "es");
  const [screen, sign] = rows;
  assert.equal(screen!.label, "Lo que se ve");
  assert.equal(screen!.level, "Al final");
  assert.deepEqual(
    screen!.choices.map((c) => [c.level, c.label, c.current]),
    [
      ["always", "Siempre", false],
      ["at_end", "Al final", true],
    ],
  );
  assert.equal(screen!.locked, null);
  assert.equal(screen!.streak, "3 de 10 entregas aceptadas sin cambios");
  assert.equal(screen!.price, "Sin datos todavía");
  assert.equal(screen!.unknown, null);
  assert.equal(sign!.label, "Iniciar sesión");
  assert.equal(sign!.locked, "Siempre te pregunta: no se puede cambiar.");
  assert.equal(sign!.offer, null, "a fixed kind never shows an offer, whatever the data says");
  assert.equal(sign!.streak, null);
  // A streak past the needed count reads as the needed count.
  assert.equal(ui.kindRows(read([kindRead({ streak: 14 })]), "es")[0]!.streak, "10 de 10 entregas aceptadas sin cambios");
  // English beside it.
  assert.equal(ui.kindRows(read([kindRead({})]), "en")[0]!.label, "What you see");
});

test("I86-10: the quick choices: presetOf reads the stored levels, presetLevel gives each preset's level", () => {
  assert.equal(ui.presetOf({}), "cuidado", "nothing stored is «Todo me pregunta»");
  assert.equal(ui.presetOf({ screen: "at_end", behaviour: "at_end", internal: "at_end", research: "at_end" }), "final");
  assert.equal(ui.presetOf({ screen: "at_end" }), null, "a mix is no preset");
  assert.equal(ui.presetOf({ payments: "always" }), "cuidado", "the fixed kinds do not decide the preset");
  assert.deepEqual(ui.PRESETS.map((p) => p.id), ["cuidado", "final"], "PLA-I93-3: «Confío en lo probado» is gone");
  for (const p of ui.PRESETS) {
    assert.ok(ui.CUANDO_WORDS.es.presets[p.id] && ui.CUANDO_WORDS.en.presets[p.id], p.id);
    for (const k of ui.FREE_KINDS) assert.equal(ui.presetLevel(p.id, k), p.levels[k], `${p.id} ${k}`);
  }
  // Never a fixed kind in a preset.
  for (const p of ui.PRESETS) for (const k of Object.keys(p.levels)) assert.ok(!(FIXED_KINDS as readonly string[]).includes(k), `${p.id} ${k}`);
});

test("I86-10: «Modo experto» refuses what the server would, in the owner's words", () => {
  const parse = (v: unknown) => ui.parseExpert(typeof v === "string" ? v : JSON.stringify(v), "es");
  const why = (v: unknown) => {
    const r = parse(v);
    assert.equal(r.ok, false, JSON.stringify(v));
    return !r.ok ? r.why : "";
  };
  const w = ui.CUANDO_WORDS.es;
  assert.equal(why("{asking: nope"), w.codeUnreadable);
  assert.equal(why({ asking: {} }), w.codeNoLevels);
  assert.equal(why({ levels: { screen: "always" } }), w.codeNoLevels, "the levels sit under asking");
  assert.equal(why({ asking: { levels: [] } }), w.codeNoLevels);
  assert.equal(why({ asking: { levels: { payments: "at_end" } } }), "«Pagos» siempre te pregunta: no se puede bajar.");
  assert.equal(why({ asking: { levels: { deleting_data: "on_failure" } } }), "«Borrar datos» siempre te pregunta: no se puede bajar.");
  assert.equal(why({ asking: { levels: { recetas: "always" } } }), "«recetas» no es un tipo de trabajo.");
  assert.equal(why({ asking: { levels: { screen: "nunca" } } }), "«nunca» no es un nivel: always o at_end.");
  assert.equal(why({ asking: { levels: { screen: "on_failure" } } }), "«on_failure» no es un nivel: always o at_end.", "PLA-I93-3");
  // What it takes: the four kinds the owner may change, the rest «Siempre»; a fixed kind at always is fine.
  assert.deepEqual(parse({ asking: { levels: { screen: "at_end", internal: "at_end", payments: "always" } } }), { ok: true, levels: { screen: "at_end", behaviour: "always", internal: "at_end", research: "always" } });
  assert.deepEqual(parse({ asking: { levels: {} } }), { ok: true, levels: { screen: "always", behaviour: "always", internal: "always", research: "always" } });
  // English beside it.
  assert.equal((ui.parseExpert("{", "en") as { why: string }).why, ui.CUANDO_WORDS.en.codeUnreadable);
});

test("I86-10: the stops a kind's channel draws: three for «Siempre», one at the end", () => {
  assert.equal(ui.stopsOf("always").length, 3);
  assert.equal(ui.stopsOf("at_end").length, 1);
});

// Every key, at every depth, the same in both languages (functions compared by name only).
const shape = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape((v as Record<string, unknown>)[k])])) : typeof v);

test("I86-10: the words: es and en have the same keys, every kind and level is named, plain Spanish with no ticket keys", () => {
  assert.deepEqual(shape(ui.CUANDO_WORDS.en), shape(ui.CUANDO_WORDS.es));
  for (const lang of ["es", "en"] as const) {
    const w = ui.CUANDO_WORDS[lang];
    for (const k of WORK_KINDS) assert.ok(w.kinds[k] && w.shortKinds[k], `${lang} ${k}`);
    for (const l of ASK_LEVELS) assert.ok(w.levels[l] && w.levelHelp[l], `${lang} ${l}`);
  }
  assert.doesNotMatch(JSON.stringify(ui.CUANDO_WORDS.es), /PLA-|sandbox|plania2|jl\//);
});

test("I86-10: Ajustes mounts «Cuándo me pregunta» between Vista and Arranque", () => {
  const src = readFileSync(path.join(ROOT, "ui/src/components/corriente/ajustes.tsx"), "utf8");
  const vista = src.indexOf("<Vista");
  const cuando = src.indexOf("<CuandoPregunta");
  const arranque = src.indexOf("<Arranque");
  assert.ok(vista >= 0 && cuando >= 0 && arranque >= 0, "all three are mounted");
  assert.ok(vista < cuando && cuando < arranque, "Vista, then «Cuándo me pregunta», then Arranque");
  assert.equal(src.split("<CuandoPregunta").length - 1, 1, "mounted once");
  assert.match(src, /import \{[^}]*\bCuandoPregunta\b[^}]*\} from "\.\/cuando-pregunta(\.js)?"/);
});

test("PLA-I93-3: the page has no third level, no test-copy banner and no list of what went in by itself", () => {
  const page = readFileSync(path.join(ROOT, "ui/src/components/corriente/cuando-pregunta.tsx"), "utf8");
  assert.doesNotMatch(page, /on_failure|world_on|VideoPrueba|askingSample|askingReel|cp-world/);
  const words = JSON.stringify(ui.CUANDO_WORDS);
  assert.doesNotMatch(words, /Solo si falla|Only if it fails|copia de prueba|pruebas ocultas|entró sol/i);
});
