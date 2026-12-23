// PLA-I106-3: every stop of the initiative without cut text. The pure parts: a decision as it reads (the answer, who
// chose it, what stays behind the disclosure), the design's scope, a plan step's way to try it, Lista's lists, the
// stage docs by their Spanish names, the whole question on Resumen's «Te toca», a timeline bar's label only when it
// fits, and the style rules that keep a text whole. What it looks like at 1440×800 and 1280×720 is measured in a
// real browser (.demo/pw/i106.mts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const L = await load("lib/ficha-paradas.ts");
const docs = await load("lib/ficha-docs.ts");
const hist = await load("lib/ficha-historial.ts");
const tiempo = await load("lib/ficha-tiempo.ts");
const aqui = await load("lib/aqui.ts");
const resumen = await load("lib/ficha-resumen.ts");
const css = (name: string) => readFileSync(new URL(`../ui/src/${name}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const q = (over: Json = {}) => ({ n: 1, question: "¿Una boleta o dos?", options: ["Una sola boleta", "Dos boletas", "Ninguna por ahora"], recommended: 1, why: "Es más simple de explicar", state: "assumed", chosen: 1, at: null, ...over });

test("I106-3: a decision reads as its answer in full, who chose it and what stays behind the disclosure", () => {
  const po = L.decisionView(q());
  assert.deepEqual([po.answer, po.by, po.tag], ["Una sola boleta", "po", "Recomendada por el PO"]);
  assert.equal(po.why, "Es más simple de explicar");
  assert.deepEqual(po.others, [{ text: "Dos boletas", rec: false }, { text: "Ninguna por ahora", rec: false }]);
  assert.equal(po.more, "Por qué, y las otras 2 opciones");
  // He picked another one: the tag says so and the recommended option is marked among the others.
  const you = L.decisionView(q({ state: "decided", chosen: 2 }));
  assert.deepEqual([you.answer, you.by, you.tag], ["Dos boletas", "you", "La elegiste tú"]);
  assert.deepEqual(you.others.map((o: Json) => [o.text, o.rec]), [["Una sola boleta", true], ["Ninguna por ahora", false]]);
  // He confirmed the recommended one himself: still his.
  assert.equal(L.decisionView(q({ state: "decided" })).by, "you");
  // The summary's words: singular, plural, only the why, only the others; nothing to open, no disclosure.
  assert.equal(L.decisionView(q({ options: ["Una", "Dos"] })).more, "Por qué, y la otra opción");
  assert.equal(L.decisionView(q({ options: ["Una"] })).more, "Por qué");
  assert.equal(L.decisionView(q({ why: "" })).more, "Las otras 2 opciones");
  assert.equal(L.decisionView(q({ why: " ", options: ["Una"] })).more, null);
});

test("I106-3: Diseño says what goes in and what stays out, and its text once without «Elegida:» in front", () => {
  const d = (data: Json) => ({ stops: [{ stop: "diseno", state: "done", delivered: true, doc: null, data }] });
  assert.deepEqual(L.designScope(d({ approach: "x", scope: ["Una boleta por grupo", " "], out_of_scope: ["Premios en dinero"] })), { scope: ["Una boleta por grupo"], out: ["Premios en dinero"] });
  assert.deepEqual(L.designScope(d({ approach: "x" })), { scope: [], out: [] });
  assert.equal(L.approachOf(d({ approach: "Diseño elegido: una sola boleta con selector" })), "una sola boleta con selector");
  assert.equal(L.approachOf(d({ approach: "Elegida: una sola boleta" })), "una sola boleta");
});

test("I106-3: a plan step carries how to try it and the step it became; the title says the order, the size is said once", () => {
  const d = {
    plan: { steps: [{ title: "Boleta", done_when: "Se ve la boleta", try_it: "Abre el grupo y mira la boleta", work_type: "screen" }, { title: "Cierre", done_when: "Cierra sola", try_it: "", work_type: "logic" }], risks: ["Un riesgo que se lee entero, por largo que sea"], size: "M" },
    plan_steps: [],
    built: { key: "APP-I9", total: 2, steps: [{ key: "APP-I9-1", title: "Boleta", status: "Done", phase: 1, etapa: "hecho", pr: null }, { key: "APP-I9-2", title: "Cierre", status: "Backlog", phase: 2, etapa: "despues", pr: null }] },
    stops: [],
  };
  const v = L.planView(d);
  assert.equal(v.title, "2 pasos en orden, uno tras otro");
  assert.ok(!/tamaño|M\b/.test(v.title));
  assert.deepEqual(v.steps.map((s: Json) => [s.n, s.title, s.done, s.try, s.key]), [[1, "Boleta", "Se ve la boleta", "Abre el grupo y mira la boleta", "APP-I9-1"], [2, "Cierre", "Cierra sola", null, "APP-I9-2"]]);
  assert.deepEqual(v.risks, ["Un riesgo que se lee entero, por largo que sea"]);
});

test("I106-3: a step still to do with only stopped time has not started: «Sin empezar» and no bar", () => {
  const step = (n: number, etapa: string, status: string) => ({ key: `APP-I9-${n}`, title: `Paso ${n}`, status, phase: n, etapa, pr: null });
  const tot = (o: Json) => ({ construye: 0, rehace: 0, fotos: 0, verifica: 0, dueno: 0, turno: 0, detenido: 0, ...o });
  const ts = (key: string, o: Json) => ({ key, title: "", start: "2026-12-07T08:52:00.000Z", end: null, ms: 60_000 * 40, totals: tot(o), open: false, redos: 0 });
  const d = {
    plan: null,
    built: {
      key: "APP-I9",
      total: 3,
      steps: [step(1, "construyendo", "In progress"), step(2, "despues", "Backlog"), step(3, "despues", "Backlog")],
      tiempo: { start: "2026-12-07T08:52:00.000Z", end: null, ms: 0, before_ms: 0, open: true, totals: tot({}), steps: [ts("APP-I9-1", { construye: 40 * 60_000 }), ts("APP-I9-2", { detenido: 40 * 60_000 })] },
    },
  };
  const cards = L.obraView(d).cards;
  assert.deepEqual(cards.map((c: Json) => [c.started, c.time]), [[true, cards[0].time], [false, "Sin empezar"], [false, "Sin empezar"]]);
  assert.notEqual(cards[0].time, "Sin empezar");
});

test("I106-3: the stage docs go by their Spanish names, alone and inside a sentence the server wrote", () => {
  assert.deepEqual(["Idea", "Research", "Design", "Plan", "Notas"].map(docs.docName), ["Idea", "Investigación", "Diseño", "Plan", "Notas"]);
  assert.equal(docs.docNamesIn("Escribió «Research»."), "Escribió «Investigación».");
  assert.equal(docs.docNamesIn("Escribió «Design» (versión 2)."), "Escribió «Diseño» (versión 2).");
  assert.equal(docs.docNamesIn("Dijiste «Constrúyelo»."), "Dijiste «Constrúyelo».");
  // A word outside quotes is not a doc's name.
  assert.equal(docs.docNamesIn("Research buscó tres opciones."), "Research buscó tres opciones.");
  // Historial and Resumen's «Lo último» read it that way; a row that names no doc stays as written.
  const d = {
    stops: [],
    trail: [
      { kind: "doc", who: "research", text: "Escribió «Research».", at: "2026-12-07T08:29:00.000Z", doc: { id: "x1", title: "Research" } },
      { kind: "note", who: "owner", text: "Pidió «Design» más simple.", at: "2026-12-07T08:30:00.000Z", doc: null },
    ],
    built: null,
  };
  const rows = hist.historyOf(d).map((r: Json) => r.text);
  assert.ok(rows.includes("Escribió «Investigación»."));
  assert.ok(rows.includes("Pidió «Design» más simple."));
});

test("I106-3: «Te toca» writes the whole question; the bar's line keeps its short one", () => {
  const long = "¿Aceptas que las fotos de la muestra sirvan como prueba, o prefieres que alguien las mida antes en una tableta horizontal y en un teléfono vertical?";
  const d = { kind: "question", title: `${long.slice(0, 60)}…`, body: long, asker: { role: "taller" } };
  assert.ok(aqui.waitLine({ ...d, title: long }, "es").length < long.length);
  assert.ok(aqui.waitLine({ ...d, title: long }, "es", true).includes(long));
  const r = { steps: [{ n: 1, key: "APP-I9-1", full: "Boleta", icon: "you", pr: null }] };
  const toca = resumen.tocaOf(r, { published_at: null, can_close: false, deploy: null }, { asked: d });
  assert.ok(toca.body.includes(long), toca.body);
  assert.ok(!toca.body.includes("…"));
});

test("I106-3: a timeline bar shows its label only when all of it fits; a lane is as many rows tall as its bars stack", () => {
  assert.equal(tiempo.barLabel("Paso 12", 80), "Paso 12");
  assert.equal(tiempo.barLabel("Paso 12", tiempo.labelW("Paso 12", 12)), "Paso 12");
  assert.equal(tiempo.barLabel("Paso 12", tiempo.labelW("Paso 12", 12) - 1), "");
  assert.equal(tiempo.barLabel("", 200), "");
  assert.equal(tiempo.fitsWrapped("Sin tiempos guardados para esta parte.", 300), true);
  assert.equal(tiempo.fitsWrapped("Sin tiempos guardados para esta parte.", 60), false);
  const placed = [
    { it: { id: "a", lane: "po", kind: "work" } },
    { it: { id: "b", lane: "po", kind: "work" } },
    { it: { id: "c", lane: "ta", kind: "work" } },
    { it: { id: "m", lane: "you", kind: "mark" } },
  ];
  const rows = new Map([["a", { row: 0, rows: 2 }], ["b", { row: 1, rows: 2 }], ["c", { row: 0, rows: 1 }], ["m", { row: 0, rows: 3 }]]);
  const lr = tiempo.laneRows(["you", "po", "ta"], placed, rows);
  assert.deepEqual(lr.rows, [1, 2, 1]);
  assert.deepEqual(lr.tops, [0, 25, 75, 100]);
});

test("I106-3: no style of these pages cuts a text, scrolls inside a card or sets a size under 11px", () => {
  const paso = css("ficha-paso.css");
  const historial = [...paso.matchAll(/(^|\})\s*([^{}@]*\.fh-(?!doc)[^{}]*)\{([^{}]*)\}/g)].map((m) => `${m[2]}{${m[3]}}`).join("\n");
  assert.ok(historial.length > 500);
  for (const [name, text] of [["ficha-paradas.css", css("ficha-paradas.css")], ["ficha-resumen.css", css("ficha-resumen.css")], ["ficha-tiempo.css", css("ficha-tiempo.css")], ["historial", historial]] as const) {
    assert.ok(!/text-overflow\s*:\s*ellipsis/.test(text), `${name}: ellipsis`);
    assert.ok(!/line-clamp/.test(text), `${name}: clamp`);
    assert.ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(text), `${name}: a scroll box`);
    for (const m of text.matchAll(/font-size\s*:\s*([\d.]+)px/g)) assert.ok(Number(m[1]) >= 11, `${name}: ${m[0]}`);
  }
  // The controls are 32px targets: the timeline's switch, Historial's switch and its chips, the disclosure.
  assert.match(css("ficha-tiempo.css"), /\.ft-seg-b \{[^}]*height: var\(--fi-h\)/);
  assert.match(paso, /\.fh-sb \{[^}]*height: var\(--fi-h\)/);
  assert.match(paso, /\.fh-chip \{[^}]*min-height: var\(--fi-h\)/);
  assert.match(css("ficha-paradas.css"), /\.fp-more-s \{[^}]*min-height: var\(--fi-h\)/);
  assert.match(css("ficha-resumen.css"), /\.fr-btn \{[^}]*height: var\(--fi-h-lg\)/);
});
