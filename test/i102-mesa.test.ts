// PLA-I102-1 (PLA-IDEA46): a request or an idea in the initiative frame, with the desk as its Resumen. The rail and
// the head as data (lib/ficha-riel.ts), the one-page idea and its tools (lib/ficha-mesa.ts), and the desk rendered with
// react-dom/server. Clicks, measures and axe run in the real-browser pass (PLA-I102-6).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const riel = await load("lib/ficha-riel.ts");
const mesa = await load("lib/ficha-mesa.ts");
const fichaMod = await load("components/corriente/ficha.tsx");
const h = React.createElement;

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const T0 = Date.parse("2026-12-10T08:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const SEAT = ["owner", "product-owner", "research", "artist", "product-owner", "owner"];
/** An idea at a stop: every stop before it delivered, the stop itself as given. */
function idea(stop: string, over: Json = {}, here: Json = {}): Json {
  const n = STOPS.indexOf(stop);
  return {
    key: "APP-IDEA7",
    kind: "idea",
    title: "Un reloj en el juego",
    summary: "Un reloj en el juego",
    text: "Quiero un reloj de 5, 10 o 15 segundos bajo el bote, que dé tensión.",
    pedido: true,
    who: "owner",
    stop,
    state: "trabajando",
    status: "Open",
    promoted_to: null,
    guardada: false,
    question: null,
    question_options: [],
    images: 1,
    pictures: [{ id: "p1", url: "/img/p1.png", at: at(0) }],
    understood: null,
    at: at(0),
    unseen: 0,
    quiet_since: null,
    stops: STOPS.map((s, i) => ({ stop: s, state: i < n ? "done" : i === n ? "here" : "todo", by: SEAT[i], at: i <= n ? at(i * 3) : null, delivered: i < n, doc: i > 0 && i < n ? { id: `doc-${s}`, title: s, version: 1, markdown: "" } : null, seen: true, answer: null, data: null, ...(i === n ? here : {}) })),
    ficha: { problema: null, solucion: null, fuera: null, tamano: null, riesgos: null },
    research: { recommendation: null, options: [], unknown: [], recommended: null, learned: [] },
    plan_steps: [],
    plan: null,
    decisions: [],
    frames: [],
    trail: [],
    built: null,
    ...over,
  };
}
const researched = (over: Json = {}) =>
  idea("diseno", {
    research: { recommendation: "La opción 2", options: [{ n: 1, title: "Reloj en todos los juegos", text: "Igual en todos." }, { n: 2, title: "Solo en el juego en grupo", text: "Se guarda con la partida." }, { n: 3, title: "Sin reloj", text: "Un aviso." }], unknown: [], recommended: 2, learned: [] },
    stops: idea("diseno").stops.map((s: Json) => (s.stop === "entendido" ? { ...s, data: { problem: "La jugada en grupo tarda sin límite.", who: "Grupos en una sola pantalla." } } : s)),
    ...over,
  });
const fmt = (iso: string) => iso.slice(11, 16);

test("I102-1: an idea's rail shows its stops, «Darle forma» and no Construcción or Publicado pages", () => {
  const r = riel.rielOf(idea("investigacion"), fmt);
  assert.equal(r.idea, true);
  assert.deepEqual(r.camino.map((c: Json) => c.id), STOPS);
  assert.equal(r.camino[0].name, "Lo pediste");
  assert.deepEqual(r.order, ["resumen", ...STOPS, "historial", "docs"]);
  assert.equal(r.camino.find((c: Json) => c.id === "investigacion").icon, "live", "the stop being worked spins");
  // A fresh request with nothing delivered still shows its stops (an initiative without an idea has none).
  const fresh = idea("buzon", {}, { delivered: true });
  assert.equal(riel.rielOf(fresh, fmt).camino.length, 6);
  // Built, the rail is the initiative's again.
  const built = { ...idea("lista"), built: { key: "APP-I9", title: "x", status: "In progress", version: 1, done: 0, total: 1, can_close: false, steps: [{ key: "APP-I9-1", title: "Uno", status: "Ready", phase: 1, etapa: null, pr: null }], prs: [], published_at: null, evidence: [] } };
  const rb = riel.rielOf(built, fmt);
  assert.equal(rb.idea, false);
  assert.ok(rb.order.includes("construccion") && rb.order.includes("publicado"));
  assert.equal(rb.camino[0].name, "Buzón");
});

test("I102-1: the idea's head says where it stands and whether it waits for him", () => {
  const head = (over: Json) => riel.ideaHeadOf({ ...idea("investigacion"), ...over });
  assert.deepEqual(head({}), { tone: "live", text: "Research trabaja · Investigación" });
  assert.deepEqual(head({ state: "espera" }), { tone: "you", text: "Te toca · Investigación" });
  assert.deepEqual(head({ stop: "lista", state: "quieta" }), { tone: "you", text: "Te toca: Constrúyelo" });
  assert.deepEqual(head({ question: { id: "q", text: "?" } }), { tone: "you", text: "El PO te pregunta" });
  assert.deepEqual(head({ guardada: true }), { tone: "calm", text: "Guardada" });
  assert.deepEqual(head({ status: "Cancelled" }), { tone: "bad", text: "Descartada" });
  assert.deepEqual(head({ state: "valvula" }), { tone: "live", text: "Pasando a construcción" });
  assert.deepEqual(head({ state: "cola" }), { tone: "calm", text: "En cola · Investigación" });
});

test("I102-1: the sheet fills from delivered stages and says when the rest comes, never an empty part", () => {
  const early = mesa.mesaOf(idea("entendido"));
  const part = (m: Json, k: string) => m.sheet.find((x: Json) => x.key === k);
  assert.equal(part(early, "problem").wait, "El PO la está escribiendo.");
  assert.equal(part(early, "proposal").wait, "Llega con la investigación.");
  assert.equal(part(early, "inout").wait, "Llega con el plan.");
  assert.equal(part(early, "look").wait, "Llega con el diseño.");
  for (const p of early.sheet) assert.ok(p.text || p.wait || p.inout || p.frames?.length, `${p.key} says something`);
  assert.equal(early.quote.from, "Tu pedido");
  assert.equal(early.quote.images, 1);

  const m = mesa.mesaOf(researched());
  assert.equal(part(m, "problem").text, "La jugada en grupo tarda sin límite.");
  assert.equal(part(m, "who").text, "Grupos en una sola pantalla.");
  assert.equal(part(m, "proposal").lead, "Va ganando:");
  assert.match(part(m, "proposal").text, /^Solo en el juego en grupo: Se guarda/);
  assert.equal(part(m, "look").wait, "Artist la está escribiendo.");
  assert.deepEqual(m.options.map((o: Json) => [o.letter, o.rec, o.followed]), [["A", false, false], ["B", true, false], ["C", false, false]]);
  assert.equal(m.byline, "la escriben PO y Research");
  assert.equal(m.canPick, true);
  assert.deepEqual(m.tools.map((t: Json) => [t.id, t.count]), [["supuestos", null], ["investigar", null], ["opciones", 3]], "No cuadra only while the stages disagree");

  // His pick leads once he made it; an idea saved, on its way or closed cannot switch.
  const picked = researched({ stops: researched().stops.map((s: Json) => (s.stop === "investigacion" ? { ...s, answer: { verdict: "opcion", option: 3, text: null, notes: [], at: at(9) } } : s)) });
  assert.equal(part(mesa.mesaOf(picked), "proposal").lead, "Elegiste:");
  assert.equal(mesa.mesaOf(researched({ guardada: true })).canPick, false);
  assert.equal(mesa.mesaOf(researched({ state: "valvula" })).canPick, false);
  assert.equal(mesa.mesaOf(researched({ status: "Cancelled" })).canPick, false);
  // Closed before a stop delivered: that part says it never came.
  assert.equal(mesa.waitLine({ ...idea("entendido"), status: "Cancelled" }, "plan"), "No llegó: la idea se detuvo antes.");
  // In and out from the plan and the PO's ficha.
  const planned = mesa.mesaOf(idea("lista", { plan: { steps: [{ title: "Reloj", done_when: "", try_it: "", work_type: "code" }], risks: [], size: "M" }, ficha: { problema: null, solucion: null, fuera: "Sonidos", tamano: null, riesgos: null } }));
  assert.deepEqual(part(planned, "inout").inout, { goes: ["Reloj"], more: 0, out: "Sonidos" });
  assert.equal(part(planned, "inout").wait, null);
  // An agent's idea names who proposed it.
  assert.equal(mesa.mesaOf(idea("entendido", { pedido: false, who: "research" })).quote.from, "Lo propuso Research");
  assert.equal(mesa.listWords(["PO", "Research", "Artist"]), "PO, Research y Artist");
});

function ficha(d: Json, parte?: string, acts: Json = {}) {
  const qc = new QueryClient();
  qc.setQueryData(["idea", "app", d.key], d);
  const a = new Proxy({ busy: null, decisions: { busy: null, decide: () => undefined, withActed: (x: Json[]) => x, errors: {} }, ...acts } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
  const p = { slug: "app", title: "App", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
  const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (x: Json) => `/e/${x.id}`, pedir: "/pedir" };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, { initialEntries: [parte ? `/ceo?parte=${parte}` : "/ceo"] }, h(fichaMod.Ficha, { p, k: d.key, now: T0 + 3_600_000, timeZone: "UTC", acts: a, decisions: [], links, onClose: () => undefined }))));
}

test("I102-1: the desk renders his request, the sheet, Opciones and the idea's own bar and buttons", () => {
  const out = ficha(researched());
  // PLA-I117-4: the idea's Resumen is its own page (fh), under a slim top bar.
  assert.match(out, /<section class="fi idea fh" data-ficha="APP-IDEA7"/);
  assert.match(out, /data-mesa="APP-IDEA7"/);
  assert.match(out, /«Quiero un reloj de 5, 10 o 15 segundos/);
  assert.match(out, /La idea en una hoja/);
  assert.match(out, /data-parte="look"[\s\S]*data-espera[^>]*>Artist la está escribiendo\./);
  // PLA-I117-6: Research's paths open from the proposal, no longer from a tab.
  assert.match(out, /data-parte="proposal"[\s\S]*data-control="mesa-caminos"[^>]*>Cambiar de camino ›</);
  assert.doesNotMatch(out, /data-control="mesa-tab-/);
  // PLA-365: the head keeps Acciones and the ✕; Nota, Guardar and Descartar moved into Acciones.
  for (const c of ["mando-abrir", "ficha-cerrar"]) assert.match(out, new RegExp(`data-control="${c}"`), c);
  for (const c of ["ficha-nota", "ficha-guardar", "ficha-descartar"]) assert.doesNotMatch(out, new RegExp(`data-control="${c}"`), c);
  // Lista: the bar says Constrúyelo on the desk too.
  assert.match(ficha(idea("lista", { state: "quieta" })), /data-control="ficha-construir"[^>]*>Constrúyelo</);
  // Saved: Restaurar is the bar's, Guardar is gone.
  const saved = ficha(researched({ guardada: true, state: "quieta" }));
  assert.match(saved, /data-control="ficha-restaurar-ahora"/);
  assert.doesNotMatch(saved, /data-control="ficha-guardar"/);
  // A stop's page keeps its delivery with its answers.
  assert.match(ficha(researched(), "investigacion"), /data-page="investigacion"[\s\S]*data-parada="investigacion"/);
});

test("I102-4/5: an answered question to Research shows among Investigación's findings, with its source", async () => {
  const ll = await load("lib/ficha-llegando.ts");
  const d = { findings: [{ stop: "investigacion", line: "Uno", source: null, url: null, by: "research", at: at(5) }], consultas: [{ id: "c1", question: "¿Y los equipos?", state: "answered", answer: "Cinco segundos alcanzan en equipo. Más detalle.", sources: [{ line: "Guía de juego", url: "https://example.com/g" }], at: at(6), answered_at: at(8) }] };
  const rows = ll.findingsOf(d, "investigacion");
  assert.equal(rows.length, 2);
  assert.match(rows[1].line, /^Cinco segundos alcanzan en equipo/);
  assert.equal(rows[1].url, "https://example.com/g");
  assert.equal(ll.findingsOf(d, "diseno").length, 0);
});
