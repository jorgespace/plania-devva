// Redesign of Todo and Hecho (canvas «Todo, Mapa y Marca redesign»): the pure rules and words behind the new rows,
// the fold, the menu's blocks, the bar's kinds line and Hecho's day sentence. No browser: the boards themselves were
// compared on the running screen.
import assert from "node:assert/strict";
import { test } from "node:test";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fila = await load("lib/fila.ts");
const mando = await load("lib/mando.ts");
const { HECHO_WORDS } = await load("lib/hecho-words.ts");
const { TODO_WORDS } = await load("lib/todo-words.ts");
const { words } = await load("lib/i18n.ts");

const tr = (tono: string, etapa = "lista") => ({ key: `K-${tono}`, title: tono, tono, etapa, since: null });
const cosa = (grupo: string, tonos: string[], palanca: any = null) => ({ grupo, palanca, hilo: { idea: null, tramos: tonos.map((t) => tr(t)) } });

test("filaTono: the row's tone is its group; a stuck row is «parado», a quiet one that only waits stays grey", () => {
  assert.equal(fila.filaTono(cosa("toca", [])), "toca");
  assert.equal(fila.filaTono(cosa("quieto", [], { kind: "reenviar", key: "X" })), "parado");
  assert.equal(fila.filaTono(cosa("fila", [])), "fila");
  const quiet = (etapa: string) => ({ grupo: "quieto", palanca: null, hilo: { idea: null, tramos: [tr("hecho", "hecho"), tr("quieto", etapa), tr("quieto", "despues")] } });
  assert.equal(fila.filaTono(quiet("bloqueado")), "parado", "blocked");
  assert.equal(fila.filaTono(quiet("sin_dueno")), "parado", "its owner's lease ran out");
  assert.equal(fila.filaTono(quiet("despues")), "quieto", "it only waits its turn");
  assert.equal(fila.filaTono(quiet("en_espera")), "quieto");
  assert.equal(fila.filaTono({ grupo: "quieto", palanca: null, hilo: { idea: 1, tramos: [] } }), "quieto", "an idea");
  assert.deepEqual(fila.segmentosOf(quiet("bloqueado")), ["hecho", "ahora", "resto"], "the stuck step is the row's «now»");
});

test("capSolo: the caps line drops the count the steps already show", () => {
  assert.equal(fila.capSolo("3 DE 4 · TE ESPERA"), "TE ESPERA");
  assert.equal(fila.capSolo("2 of 5 · WAITS FOR YOU"), "WAITS FOR YOU");
  assert.equal(fila.capSolo("LISTA"), "LISTA");
});

test("segmentosOf: done in the row's tone, the live or waiting step white, a stopped row's first open step", () => {
  assert.deepEqual(fila.segmentosOf(cosa("toca", ["hecho", "hecho", "toca", "fila"])), ["hecho", "hecho", "ahora", "resto"]);
  assert.deepEqual(fila.segmentosOf(cosa("mueve", ["hecho", "vivo", "quieto"])), ["hecho", "ahora", "resto"]);
  assert.deepEqual(fila.segmentosOf(cosa("fila", ["hecho", "fila", "fila"])), ["hecho", "resto", "resto"], "a queued row has no «now»");
  assert.deepEqual(fila.segmentosOf(cosa("quieto", ["hecho", "quieto", "quieto"], { kind: "reenviar", key: "X" })), ["hecho", "ahora", "resto"]);
});

test("anilloOf: solid once every step is done (it waits to be published), dashed before", () => {
  assert.equal(fila.anilloOf(cosa("fila", ["hecho", "hecho"])), "espera");
  assert.equal(fila.anilloOf(cosa("fila", ["hecho", "fila"])), "abierto");
  assert.equal(fila.anilloOf(cosa("fila", [])), "abierto");
});

test("puntosOf and paradaDe: an idea's six stops as dots, and the stop it stands at by name", () => {
  assert.deepEqual(fila.puntosOf({ idea: 0 }), ["ahora", "resto", "resto", "resto", "resto", "resto"]);
  assert.deepEqual(fila.puntosOf({ idea: 3 }), ["hecho", "hecho", "hecho", "ahora", "resto", "resto"]);
  assert.deepEqual(fila.puntosOf({ idea: null }), Array(6).fill("resto"));
  assert.equal(fila.paradaDe({ idea: 0 }, "es"), "Buzón");
  assert.equal(fila.paradaDe({ idea: 3 }, "es"), "Diseño");
  assert.equal(fila.paradaDe({ idea: null }, "es"), null);
});

test("foldRows: every group with rows shows one, Te toca all of its own, then the room goes in order up to three", () => {
  const px = { row: 68, head: 28, group: 42, tail: 42 };
  const groups = [
    { grupo: "toca", n: 2 },
    { grupo: "mueve", n: 1 },
    { grupo: "fila", n: 6 },
    { grupo: "quieto", n: 4 },
  ];
  // Board Main's room: 2 toca, 1 mueve, then fila and quieto get what is left.
  const main = fila.foldRows(groups, new Set(), 700, px, 2);
  assert.deepEqual(main, { toca: 2, mueve: 1, fila: 2, quieto: 1 });
  // Little room: still one row each, and every Te toca row.
  assert.deepEqual(fila.foldRows(groups, new Set(), 100, px, 2), { toca: 2, mueve: 1, fila: 1, quieto: 1 });
  // Much room: three per group until opened.
  assert.deepEqual(fila.foldRows(groups, new Set(), 4000, px, 2), { toca: 2, mueve: 1, fila: 3, quieto: 3 });
  // An opened group shows all of its rows.
  assert.equal(fila.foldRows(groups, new Set(["fila"]), 100, px, 2).fila, 6);
  // An empty group takes no head and no row.
  assert.deepEqual(fila.foldRows([{ grupo: "toca", n: 0 }, { grupo: "fila", n: 1 }], new Set(), 700, px, 0), { toca: 0, mueve: 0, fila: 1, quieto: 0 });
});

test("menuBlock: the menu's actions in three blocks; an unknown one sits in the middle", () => {
  assert.deepEqual(["first", "postpone", "note"].map(mando.menuBlock), [0, 0, 0]);
  assert.deepEqual(["edit", "date", "copy"].map(mando.menuBlock), [1, 1, 1]);
  assert.deepEqual(["discard", "reopen"].map(mando.menuBlock), [2, 2]);
  assert.equal(mando.menuBlock("something-new"), 1);
});

test("kindsLine: what the chosen items are, by kind, in a fixed order", () => {
  assert.equal(mando.kindsLine(["initiative", "idea", "initiative"], "es"), "2 iniciativas · 1 idea");
  assert.equal(mando.kindsLine(["ticket"], "es"), "1 paso");
  assert.equal(mando.kindsLine([], "es"), "");
  assert.equal(mando.kindsLine(["idea", "idea"], "en"), "2 ideas");
});

test("Hecho's day sentence: whose steps they were, what closed, the PRs", () => {
  const w = words(HECHO_WORDS, "es");
  assert.equal(w.daySentence({ n: 3, parents: ["Citas en línea", "Citas en línea", "Citas en línea"], closed: [], prs: 1 }), "Tres pasos de «Citas en línea». Un PR fusionado.");
  assert.equal(w.daySentence({ n: 1, parents: ["Horario"], closed: ["Horario en la portada"], prs: 1 }), "Se cerró «Horario en la portada». Un PR fusionado.");
  assert.equal(w.daySentence({ n: 1, parents: [null], closed: [], prs: 1 }), "Un paso suelto. Un PR fusionado.");
  assert.equal(w.daySentence({ n: 2, parents: ["A", "B"], closed: [], prs: 2 }), "Dos pasos de «A» y «B». Dos PRs fusionados.");
  assert.equal(w.daySentence({ n: 2, parents: ["A", null], closed: [], prs: 0 }), "Dos pasos de «A» y alguno suelto.");
  assert.equal(w.daySentence({ n: 4, parents: [], closed: ["X", "Y"], prs: 0 }), "Se cerraron dos iniciativas: «X» y «Y».");
  assert.equal(w.dayHead2("Hoy", 3), "Hoy · 3 pasos");
  assert.equal(w.doneOn("18 dic"), "Hecho · 18 dic");
  const en = words(HECHO_WORDS, "en");
  assert.equal(en.daySentence({ n: 3, parents: ["A", "A", "A"], closed: [], prs: 1 }), "Three steps of «A». One PR merged.");
});

test("Todo's new words, in both languages", () => {
  const es = words(TODO_WORDS, "es");
  const en = words(TODO_WORDS, "en");
  assert.equal(es.drawerSub("Iniciativa", "3 de 6 pasos"), "Iniciativa · 3 de 6 pasos");
  assert.equal(es.stepLine(4, 6, "Construyendo"), "Paso 4 de 6 · Construyendo");
  assert.equal(es.pausedLine("Barbería"), "Barbería está en pausa.");
  assert.equal(es.sheetSub("3 de 6"), "Pasos de la iniciativa · 3 de 6");
  for (const k of ["itsSteps", "readingDots", "readFailedLine", "retry", "askSomething", "resume", "drawerSteps", "drawerClick", "openFicha", "close"]) {
    assert.equal(typeof es[k], "string", k);
    assert.equal(typeof en[k], "string", k);
    assert.ok(es[k].length > 0 && en[k].length > 0, k);
  }
});
