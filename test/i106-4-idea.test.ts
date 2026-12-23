// PLA-I106-4: an idea and a request in the polished frame. The turn comes first and says the whole question with every
// option; the desk says when there is more than it shows; an idea's stop is the page the initiative draws plus the
// idea's own parts. Pure logic (lib/ficha-idea.ts, lib/ficha-cuadra.ts, lib/ficha-mesa.ts) and the ficha rendered with
// react-dom/server. Sizes, clicks and the real layout run in the browser pass.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const ideaLib = await load("lib/ficha-idea.ts");
const cuadra = await load("lib/ficha-cuadra.ts");
const mesa = await load("lib/ficha-mesa.ts");
const fichaMod = await load("components/corriente/ficha.tsx");
const h = React.createElement;

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const SEAT = ["owner", "product-owner", "research", "artist", "product-owner", "owner"];
const T = "2026-12-10T08:00:00Z";
/** An idea at a stop: every stop before it delivered, the stop itself delivered unless it is Lista. */
function idea(stop: string, over: Json = {}): Json {
  const n = STOPS.indexOf(stop);
  return {
    key: "APP-IDEA7",
    kind: "idea",
    title: "Un reloj en el juego",
    short: "Un reloj en el juego",
    summary: "Un reloj en el juego",
    text: "Quiero un reloj bajo el bote.",
    pedido: true,
    who: "product-owner",
    stop,
    state: stop === "lista" ? "quieta" : "espera",
    status: "Open",
    stage: "planning",
    promoted_to: null,
    guardada: false,
    question: null,
    question_options: [],
    images: 0,
    pictures: [],
    understood: "Entendí: quieres un reloj",
    understood_text: "quieres un reloj que dé tensión",
    at: T,
    unseen: 0,
    quiet_since: null,
    queued: null,
    stops: STOPS.map((s, i) => ({ stop: s, state: i < n ? "done" : i === n ? "here" : "todo", by: SEAT[i], at: i <= n ? T : null, delivered: i < n || (i === n && i < 5), doc: null, seen: true, answer: null, data: null })),
    ficha: { problema: "La jugada **tarda**", solucion: "Un reloj", fuera: null, tamano: "Chico", riesgos: null },
    research: { recommendation: "La opción 2", options: [{ n: 1, title: "En todos", text: "x" }, { n: 2, title: "Solo en grupo", text: "y" }], unknown: [], recommended: 2, learned: [] },
    plan_steps: ["Reloj", "Aviso", "Pausa"],
    plan: null,
    decisions: [],
    frames: [],
    trail: [],
    gist: { buzon: null, entendido: null, investigacion: null, diseno: null, plan: null, lista: null },
    built: null,
    ...over,
  };
}
const acts = new Proxy({ busy: null, decisions: { busy: null, decide: () => undefined, withActed: (x: Json[]) => x, errors: {} } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const proj: Json = { slug: "app", title: "App", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (d: Json) => `/e/${d.id}`, pedir: "/pedir" };
function ficha(d: Json, parte?: string) {
  const qc = new QueryClient();
  qc.setQueryData(["idea", "app", d.key], d);
  const at = { initialEntries: [parte ? `/ceo?parte=${parte}` : "/ceo"] };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, at, h(fichaMod.Ficha, { p: proj, k: d.key, now: Date.parse("2026-12-10T09:00:00Z"), timeZone: "America/Mexico_City", acts, decisions: [], links, onClose: () => undefined }))));
}
/** What the main column holds, in order: the names of its direct blocks. */
const main = (out: string) => out.slice(out.indexOf('class="fi-main'));
const order = (out: string, ...marks: string[]) => marks.map((m) => main(out).indexOf(m));
const rising = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]!));

test("I106-4: «Cambiar» offers every option by its own number and marks the one in force today", () => {
  const c = cuadra.changeChoices({ options: ["WhatsApp", "Correo", "Los dos"], chosen: 2 });
  assert.deepEqual(c, [
    { n: 1, label: "WhatsApp", current: false },
    { n: 2, label: "Correo", current: true },
    { n: 3, label: "Los dos", current: false },
  ]);
  assert.equal(cuadra.changeChoices({ options: ["A", "B"], chosen: 1 }).find((x: Json) => x.current).label, "A", "chosen counts from one");
  assert.deepEqual(cuadra.changeChoices({ options: [], chosen: 1 }), []);
});

test("I106-4: the desk says how many steps and frames it leaves for their own page", () => {
  const part = (m: Json, k: string) => m.sheet.find((x: Json) => x.key === k);
  const few = mesa.mesaOf(idea("lista"));
  assert.equal(part(few, "inout").inout.more, 0);
  const many = mesa.mesaOf(idea("lista", { plan_steps: ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete"] }));
  assert.equal(part(many, "inout").inout.goes.length + part(many, "inout").inout.more, 7, "what it shows plus what it names adds up");
  assert.ok(part(many, "inout").inout.more > 0);
  const frame = (n: number) => ({ id: `f${n}`, frame: String(n), name: `Marco ${n}`, url: `/f${n}.png`, width: 480, height: 300, hace: null, porque: null });
  const drawn = mesa.mesaOf(idea("plan", { frames: [1, 2, 3, 4, 5].map(frame) }));
  assert.equal(part(drawn, "look").frames.length + part(drawn, "look").framesMore, 5);
  const out = ficha(idea("lista", { plan_steps: ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete"] }), "resumen");
  assert.match(out, /data-control="mesa-ver-mas-pasos"[^>]*>y \d más en Plan/);
});

test("I106-4: which stops of an idea draw the initiative's page", () => {
  const d = idea("diseno");
  assert.equal(ideaLib.sharesPage(d, "buzon"), true);
  assert.equal(ideaLib.sharesPage(d, "entendido"), true);
  assert.equal(ideaLib.sharesPage(d, "diseno"), true);
  assert.equal(ideaLib.sharesPage(d, "plan"), false, "not delivered: one line instead");
  assert.equal(ideaLib.sharesPage(d, "lista"), false);
  assert.equal(ideaLib.sharesPage(idea("lista"), "lista"), false, "waiting for his yes, the page's «you said yes» is not true");
  assert.equal(ideaLib.sharesPage(idea("lista", { state: "valvula" }), "lista"), true);
  assert.equal(ideaLib.sharesPage(idea("lista", { built: { key: "APP-I9" } }), "lista"), true);
});

test("I106-4: what the PO wrote is said once: the page's cells are not repeated in the idea's own card", () => {
  const po = ideaLib.poExtras(idea("entendido"));
  assert.equal(po.understood, "quieres un reloj que dé tensión");
  assert.deepEqual(po.cells.map((c: Json) => c.key), ["solucion", "tamano"], "the problem is the page's cell; empty fields are left out");
  // With no cell on the page, the page itself says what the PO understood.
  const bare = ideaLib.poExtras(idea("entendido", { ficha: { problema: null, solucion: null, fuera: null, tamano: null, riesgos: null } }));
  assert.deepEqual(bare, { understood: null, cells: [] });
  // PLA-112 (F-5): the PO's own doc wins over the merged ficha, so Research's words are not shown as the PO's.
  const own = ideaLib.poExtras(idea("entendido", { ficha_po: { problema: "La jugada **tarda**", solucion: null, fuera: null, tamano: "Chico", riesgos: null } }));
  assert.deepEqual(own.cells.map((c: Json) => c.key), ["tamano"]);
  const out = ficha(idea("entendido"), "entendido");
  assert.equal((out.match(/La jugada/g) ?? []).length, 1);
  assert.match(out, /data-po-celda="entendio"[\s\S]*data-po-celda="solucion"[\s\S]*data-po-celda="tamano"/);
});

test("I106-4: the turn is the first thing under the head, on the desk and on every stop", () => {
  const d = idea("lista");
  const desk = ficha(d, "resumen");
  // PLA-I117-4: under the slim top bar, the turn is the page's first card, then the sheet; the ask bar comes last.
  assert.ok(desk.indexOf('class="fh-top"') < desk.indexOf('class="fi-main'), "the top bar sits above the page");
  assert.ok(rising(order(desk.replace('class="fi-main fh-page"', 'class="fi-main"'), 'class="fh-title"', 'class="cor-ficha-ahora', 'fm-sheet"', 'data-control="mesa-preguntar"')), "title, turn, sheet, then asking Research");
  assert.match(desk, /data-ahora="you"[\s\S]*data-control="ficha-construir"[^>]*>Constrúyelo</);
  for (const s of STOPS) {
    const out = ficha(d, s);
    const marks = ['class="fi-ph"', 'class="cor-ficha-ahora', s === "lista" ? 'data-lista="espera"' : 'class="fp-body"'];
    assert.ok(rising(order(out, ...marks)), `${s}: head, turn, page`);
    assert.equal((main(out).match(/class="cor-ficha-ahora /g) ?? []).length, 1, `${s}: one turn`);
    assert.equal((main(out).match(/class="fi-ph"/g) ?? []).length, 1, `${s}: one head`);
    assert.doesNotMatch(out, /cor-ficha-empty|cor-ficha-cells|cor-ficha-ask/, `${s}: none of the old panels`);
  }
  // Lista waiting for his yes: the steps he would say yes to, never «you said yes».
  const lista = ficha(d, "lista");
  assert.match(lista, /data-lista="espera"[\s\S]*3 pasos esperan tu sí[\s\S]*data-lista="pasos" data-pasos="3"/);
  assert.doesNotMatch(lista, /Le diste el sí/);
});

test("I106-4: a question is asked whole with every option, once, and answered right there", () => {
  const text = `¿El reloj corre también mientras alguien piensa su jugada? ${"Esto cambia cómo se guarda la partida. ".repeat(6)}`.trim();
  const options = ["Sí, siempre corre", "Solo cuando le toca a alguien", "Se pausa al abrir el menú", "Lo decide quien crea la partida", "Sin reloj por ahora, lo vemos después de probarlo con un grupo"];
  const q = idea("investigacion", { question: { id: "q1", text }, question_options: options });
  for (const page of ["resumen", "investigacion"]) {
    const out = ficha(q, page);
    assert.equal((out.match(/data-control="ficha-opcion-respuesta"/g) ?? []).length, 5, `${page}: every option`);
    for (const o of options) assert.ok(out.includes(`>${o}</button>`), `${page}: «${o}» whole`);
    assert.equal((out.match(/¿El reloj corre también/g) ?? []).length, 1, `${page}: asked once`);
    assert.equal((out.match(/Esto cambia cómo se guarda la partida/g) ?? []).length, 6, `${page}: whole`);
    assert.match(out, /data-pregunta-texto/);
    assert.match(out, /class="cor-ficha-free"[\s\S]*data-control="ficha-contestar"/);
    assert.doesNotMatch(main(out), /cor-ellipsis/, `${page}: nothing cut with an ellipsis`);
  }
});

test("I106-4: an open idea changes its decisions in its own block; the page does not list them a second time", () => {
  const dec = { n: 1, question: "¿El aviso suena o solo se ve?", options: ["Suena", "Solo se ve"], recommended: 1, why: "En grupo nadie mira la pantalla.", state: "assumed", chosen: 1, at: null };
  const open = ficha(idea("entendido", { decisions: [dec] }), "entendido");
  assert.equal((open.match(/>¿El aviso suena o solo se ve\?</g) ?? []).length, 1);
  assert.match(open, /class="fi-legacy fi-own"[\s\S]*data-decisiones="1"[\s\S]*data-control="idea-decision-confirmar"/);
  // Closed, there is nothing to change: the page's read-only card says it.
  const closed = ficha(idea("entendido", { decisions: [{ ...dec, state: "confirmed" }], status: "Cancelled" }), "entendido");
  assert.equal((closed.match(/>¿El aviso suena o solo se ve\?</g) ?? []).length, 1);
  assert.doesNotMatch(closed, /idea-decision-confirmar|idea-decision-cambiar/);
});

test("I106-4 / PLA-I119-3: the frames he can pin notes on come once, with the frame's name whole", () => {
  const frame = (n: number, name: string) => ({ id: `f${n}`, frame: String(n), name, url: `/f${n}.png`, width: 480, height: 300, hace: "Muestra el reloj", porque: "Se ve de lejos" });
  const out = ficha(idea("diseno", { frames: [frame(1, "El reloj bajo el bote con la cuenta en grande"), frame(2, "Aviso")] }), "diseno");
  assert.match(out, /class="dz" data-diseno="review"/);
  assert.match(out, /data-control="ficha-ampliar"/);
  assert.equal((main(out).match(/data-control="ficha-marco"/g) ?? []).length, 2, "the strip is the only set of frames");
  assert.ok(out.includes("El reloj bajo el bote con la cuenta en grande"));
  assert.doesNotMatch(main(out), /fi-pins|fp-frames/, "no second set of frames");
  // Answered or closed, there is nothing to pin: the frames are read only.
  const closed = ficha(idea("diseno", { frames: [frame(1, "Aviso")], status: "Cancelled" }), "diseno");
  assert.match(closed, /data-diseno="closed"/);
  assert.doesNotMatch(closed, /data-pin="on"/);
});

test("I106-4: the idea's styles keep the frame's sizes: no text under 11px, nothing clamped", () => {
  for (const f of ["ficha-mesa", "ficha-cuadra", "ficha-fuentes", "ficha-investigar", "ficha-llegando"]) {
    const css = readFileSync(new URL(`../ui/src/${f}.css`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/font-size:\s*([\d.]+)px/g)) assert.ok(Number(m[1]) >= 11, `${f}: font-size ${m[1]}px`);
    assert.doesNotMatch(css, /-webkit-line-clamp:\s*\d|text-overflow:\s*ellipsis/, `${f}: nothing clamped`);
  }
});

test("PLA-I117-4: the idea's Resumen is the canvas's page: a slim top bar, «Cómo llegó aquí», the turn, the sheet", () => {
  const desk = ficha(idea("lista"), "resumen");
  const top = desk.slice(desk.indexOf('class="fh-top"'), desk.indexOf('class="fi-main'));
  // The top bar: the project, what it is, Historial, Docs, Acciones, ✕; no old head or rail column on the desktop.
  for (const m of ['class="fi-mono fh-proj"', "Idea · aún no es iniciativa", 'data-control="ficha-parada-historial"', 'data-control="ficha-parada-docs"', 'data-control="mando-abrir"', 'data-control="ficha-cerrar"']) assert.ok(top.includes(m), m);
  assert.doesNotMatch(desk, /class="fi-head"|class="fi-ph"|La idea en una hoja<\/h/);
  // «Cómo llegó aquí»: each stop but his request, the one that waits marked, then what «Constrúyelo» starts.
  assert.match(desk, /Cómo llegó aquí/);
  assert.doesNotMatch(desk, /data-camino="buzon"/);
  assert.match(desk, /data-camino="entendido"[\s\S]*data-camino="plan"[\s\S]*class="fh-stop you last" data-camino="lista"[\s\S]*data-ahead/);
  assert.match(desk, /data-control="ficha-construir"[^>]*>Constrúyelo<\/button><span class="fh-hint">Nadie construye sin tu «Constrúyelo»\.<\/span>/);
  // No bar at the bottom: asking Research opens from a link under the sheet.
  assert.doesNotMatch(desk, /class="fh-ask"/);
  assert.match(desk, /data-control="mesa-preguntar">Preguntar a Research ›</);
  // Any other stop keeps the frame with its rail.
  assert.match(ficha(idea("lista"), "entendido"), /class="fi-ph"/);
});

test("PLA-I117-4: a timeline row's line is the first sentence of what the stop left", async () => {
  const hoja = await load("lib/ficha-hoja.ts");
  assert.equal(hoja.firstSentence("Entendí: quitar la página. Y **más** cosas."), "Entendí: quitar la página.");
  assert.equal(hoja.firstSentence("  sin punto  "), "sin punto");
  assert.equal(hoja.firstSentence(""), null);
});
