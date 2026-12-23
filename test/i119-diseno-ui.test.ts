// PLA-I119-3: the Diseño review on the screen. Pure logic (ui/src/lib/diseno.ts) and the ficha rendered with
// react-dom/server: the frames come first, the button at the foot of his notes says what happens next, Artist's options
// are a choice, a sent round says Artist is working, and the next round shows Artist's answer to each note.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const L = await load("lib/diseno.ts");
const fichaMod = await load("components/corriente/ficha.tsx");
const h = React.createElement;

const frame = (id: string, group: string | null, ronda = 1) => ({ id: `${id}-${ronda}`, frame: id, name: `Pantalla ${id}`, group, hace: `Hace ${id}`, porque: null, url: `/f/${id}-${ronda}.png`, width: 480, height: 300, ronda });
const OPTIONS = [
  { group: "A", name: "Vidrio, mismos grupos", line: "Botones de vidrio; la tuya va primero." },
  { group: "B", name: "Fila de logos grandes", line: "Logos como iconos de app." },
];

test("I119-3: the button says what happens next, from his notes and his choice", () => {
  const none = { notes: [], text: "", group: null };
  const note = { frame: "A1", x: 10, y: 20, text: "Quita el borde" };
  // No options: «Me gusta» or «Enviar N notas».
  assert.deepEqual(L.actionOf(none, [], null), { kind: "ok" });
  assert.deepEqual(L.actionOf({ ...none, notes: [note, { ...note, text: "  " }] }, [], null), { kind: "notes", n: 1 }, "an empty pin is not a note");
  assert.deepEqual(L.actionOf({ ...none, text: "Todo más claro" }, [], null), { kind: "notes", n: 1 }, "a note for the whole design counts");
  // Options: the recommended one as it is is «Me gusta»; another one, or notes, go back to Artist with that option.
  assert.deepEqual(L.actionOf(none, OPTIONS, "a"), { kind: "ok" });
  assert.deepEqual(L.actionOf({ ...none, group: "B" }, OPTIONS, "A"), { kind: "pick", group: "B" });
  assert.deepEqual(L.actionOf({ ...none, notes: [note] }, OPTIONS, "A"), { kind: "option-notes", group: "A", n: 1 });
  // What each sends.
  assert.deepEqual(L.answerOf(none, { kind: "ok" }), { verdict: "ok" });
  assert.deepEqual(L.answerOf({ ...none, group: "B" }, { kind: "pick", group: "B" }), { verdict: "opcion", group: "B" });
  assert.deepEqual(L.answerOf({ notes: [note, { ...note, text: "" }], text: " Más contraste ", group: null }, { kind: "notes", n: 2 }), { verdict: "cambios", text: "Más contraste", notes: [note] });
  assert.deepEqual(L.answerOf({ ...none, notes: [note] }, { kind: "option-notes", group: "A", n: 1 }), { verdict: "opcion", group: "A", notes: [note] });
});

test("I119-3: options are Artist's delivered options that have frames in the round; one option is no choice", () => {
  const frames = [frame("A1", "A"), frame("A2", "a"), frame("B1", "B")];
  assert.deepEqual(L.optionsOf({ options: OPTIONS }, frames).map((o: Json) => o.group), ["A", "B"]);
  assert.deepEqual(L.optionsOf({ options: OPTIONS }, frames.slice(0, 2)), [], "only A drawn: nothing to choose");
  assert.deepEqual(L.optionsOf(null, frames), []);
  const secs = L.sectionsOf(frames, L.optionsOf({ options: OPTIONS }, frames));
  assert.deepEqual(secs.map((s: Json) => [s.option?.group, s.frames.map((f: Json) => f.frame)]), [["A", ["A1", "A2"]], ["B", ["B1"]]]);
  assert.equal(L.optionOfFrame(frames, OPTIONS, "B1").group, "B");
});

test("I119-3: a draft is kept per round on the device and read back safely", () => {
  const k = L.draftKey("cine", "CINE-IDEA4", 2);
  assert.equal(k, "plania.diseno.cine.CINE-IDEA4.2");
  const mem = new Map<string, string>();
  const store = { getItem: (x: string) => mem.get(x) ?? null };
  assert.deepEqual(L.readDraft(store, k), L.EMPTY_DRAFT);
  mem.set(k, JSON.stringify({ notes: [{ frame: "A1", x: 1, y: 2, text: "uno" }, { frame: 3 }], text: "dos", group: "B" }));
  assert.deepEqual(L.readDraft(store, k), { notes: [{ frame: "A1", x: 1, y: 2, text: "uno" }], text: "dos", group: "B" }, "a broken note is dropped");
  mem.set(k, "{nope");
  assert.deepEqual(L.readDraft(store, k), L.EMPTY_DRAFT);
  assert.deepEqual(L.pinAt("A1", { left: 100, top: 50, width: 200, height: 100 }, 150, 75), { frame: "A1", x: 25, y: 25, text: "" });
  assert.equal(L.pinAt("A1", { left: 0, top: 0, width: 10, height: 10 }, 50, -5).x, 100, "clamped to the frame");
});

test("I119-3: the phase of the latest round and the round before it", () => {
  const r1 = { ronda: 1, at: null, frames: [frame("A1", "A")], answer: null };
  assert.equal(L.phaseOf(true, r1, null), "review");
  assert.equal(L.phaseOf(true, r1, { verdict: "cambios" }), "sent");
  assert.equal(L.phaseOf(true, r1, { verdict: "opcion" }), "sent");
  assert.equal(L.phaseOf(true, r1, { verdict: "ok" }), "closed");
  assert.equal(L.phaseOf(false, r1, null), "closed");
  const r2 = { ronda: 2, at: null, frames: [frame("A1", "A", 2)], answer: null };
  assert.equal(L.answeredRound([r1, r2]).ronda, 1);
  assert.equal(L.answeredRound([r1]), null);
  assert.equal(L.previousFrame([r1, r2], 2, "A1").id, "A1-1");
  assert.equal(L.previousFrame([r1, r2], 2, "Z9"), null);
});

// ---- rendered
const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const T = "2026-12-21T10:12:00Z";
function idea(over: Json = {}, diseno: Json = {}): Json {
  return {
    key: "CINE-IDEA4",
    kind: "idea",
    title: "Dónde ver la película",
    short: "Dónde ver la película",
    summary: "Dónde ver la película",
    text: "Quiero ver dónde está la película.",
    pedido: true,
    who: "artist",
    stop: "diseno",
    state: "espera",
    status: "Open",
    stage: "design",
    promoted_to: null,
    guardada: false,
    question: null,
    question_options: [],
    images: 0,
    pictures: [],
    understood: "Entendí",
    understood_text: "quieres verla",
    at: T,
    unseen: 0,
    quiet_since: null,
    queued: null,
    stops: STOPS.map((s, i) => ({ stop: s, state: i < 3 ? "done" : i === 3 ? "here" : "todo", by: "artist", at: i <= 3 ? T : null, delivered: i <= 3, doc: null, seen: true, answer: null, data: null, ...(s === "diseno" ? diseno : {}) })),
    ficha: { problema: "x", solucion: "y", fuera: null, tamano: "Chico", riesgos: null },
    research: { recommendation: null, options: [], unknown: [], recommended: null, learned: [] },
    plan_steps: [],
    plan: null,
    decisions: [],
    frames: [],
    rounds: [],
    trail: [],
    gist: { buzon: null, entendido: null, investigacion: null, diseno: null, plan: null, lista: null },
    built: null,
    ...over,
  };
}
const acts = new Proxy({ busy: null, decisions: { busy: null, decide: () => undefined, withActed: (x: Json[]) => x, errors: {} } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const proj: Json = { slug: "cine", title: "Cine", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (d: Json) => `/e/${d.id}`, pedir: "/pedir" };
function ficha(d: Json) {
  const qc = new QueryClient();
  qc.setQueryData(["idea", "cine", d.key], d);
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, { initialEntries: ["/ceo?parte=diseno"] }, h(fichaMod.Ficha, { p: proj, k: d.key, now: Date.parse("2026-12-21T12:00:00Z"), timeZone: "America/Mexico_City", acts, decisions: [], links, onClose: () => undefined }))));
}
const primaries = (out: string) => (out.match(/cor-btn primary/g) ?? []).length;

test("I119-3: round 1 with Artist's options: frames under their option, the choice, «Va con la A, que siga»", () => {
  const frames = [frame("A1", "A"), frame("A2", "A"), frame("B1", "B")];
  const out = ficha(idea({ frames, rounds: [{ ronda: 1, at: T, frames, answer: null }] }, { data: { approach: "Cada plataforma es un botón de vidrio.", scope: ["Ver la sección"], out_of_scope: ["Cambiar qué plataformas"], options: OPTIONS, recommended: "A" } }));
  assert.match(out, /data-diseno="review"/);
  assert.match(out, /<p class="dz-approach-t">Cada plataforma es un botón de vidrio\.</);
  assert.match(out, /data-control="diseno-detalles"[^>]*>Detalles</, "scope waits behind «Detalles»");
  assert.doesNotMatch(out, /Ver la sección/);
  assert.ok(out.indexOf("dz-approach") < out.indexOf("dz-cols"));
  assert.match(out, /data-opcion="A"><p class="dz-sec-h"><b>Opción A<\/b><span class="dz-tag on">elegida/);
  assert.match(out, /data-opcion="B"><p class="dz-sec-h"><b>Opción B<\/b>/);
  assert.match(out, /Artist hizo 2 opciones y recomienda la A\./);
  assert.match(out, /role="radio" aria-checked="true" class="dz-opt" data-control="diseno-opcion" data-opcion="A"/);
  assert.match(out, /data-control="diseno-enviar" data-accion="ok">Va con la A, que siga</);
  assert.match(out, /Si no dices nada, sigue con la recomendada\./);
  assert.equal(primaries(out), 1, "one white button: the one at the foot of the notes");
  assert.match(out, /data-pin="on"/, "the frame takes a pin");
  assert.doesNotMatch(out, /data-control="ficha-ok"|data-control="ficha-notas"/, "the bar no longer holds the answer");
});

test("I119-3: no options: «Me gusta, que siga», and how to leave a note", () => {
  const frames = [frame("A1", null), frame("A2", null)];
  const out = ficha(idea({ frames, rounds: [{ ronda: 1, at: T, frames, answer: null }] }));
  assert.doesNotMatch(out, /dz-choice|Opción A/);
  assert.match(out, /data-accion="ok">Me gusta, que siga</);
  assert.match(out, /¿Algo que cambiarías\?/);
  assert.match(out, /\+ Nota para todo el diseño/);
});

test("I119-3: sent, Artist works: what he sent, and «Añadir otra nota a esta ronda»", () => {
  const frames = [frame("A1", "A"), frame("B1", "B")];
  const answer = { verdict: "opcion", text: null, option: null, group: "A", notes: [{ frame: "A1", x: 30, y: 40, text: "Quita el borde naranja" }, { frame: "B1", x: 50, y: 50, text: "Usa estos logos" }], at: "2026-12-21T10:42:00Z" };
  const out = ficha(idea({ state: "trabajando", frames, rounds: [{ ronda: 1, at: T, frames, answer }] }, { answer, data: { approach: "x", options: OPTIONS, recommended: "A" } }));
  assert.match(out, /data-diseno="sent"/);
  assert.match(out, /Ronda 2 en curso/);
  assert.match(out, /Elegiste la A\./);
  assert.match(out, /Artist está rehaciendo el diseño con tus 2 notas\./);
  assert.match(out, /Quita el borde naranja[\s\S]*A1 · Pantalla A1/);
  assert.match(out, /Pantalla B1<span class="dz-from"> · tomado de la B/, "a note on B's frame says it takes from B");
  assert.match(out, /data-control="diseno-otra-nota"[^>]*>Añadir otra nota a esta ronda</);
  assert.doesNotMatch(out, /data-pin="on"/, "nothing to pin until he adds a note");
  assert.match(out, /class="cor-pin dz-pin"[^>]*>1</, "what he sent stays on the frame");
});

test("I119-3: round 2: tabs for every round, and Artist's answer beside each note of round 1", () => {
  const r1 = [frame("A1", "A", 1), frame("A2", "A", 1)];
  const r2 = [frame("A1", "A", 2), frame("A2", "A", 2)];
  const answer = { verdict: "cambios", text: null, option: null, group: null, notes: [{ frame: "A1", x: 30, y: 40, text: "Quita el borde naranja" }, { frame: "A2", x: 50, y: 50, text: "Úsalo en la lista" }], at: "2026-12-21T10:42:00Z" };
  const data = { approach: "Vidrio.", answers: [{ note: 1, done: true, text: "Sin borde; la tuya lleva la etiqueta." }, { note: 2, done: false, text: "La lista quedó fuera de esta idea." }] };
  const out = ficha(idea({ frames: r2, rounds: [{ ronda: 1, at: T, frames: r1, answer }, { ronda: 2, at: "2026-12-21T12:05:00Z", frames: r2, answer: null }] }, { data }));
  assert.match(out, /role="tablist" aria-label="Rondas del diseño"/);
  assert.match(out, /data-ronda="1"><b>Ronda 1<\/b><small>2 notas/);
  assert.match(out, /aria-selected="true" class="dz-tab" data-control="diseno-ronda" data-ronda="2"><b>Ronda 2 · ahora/);
  assert.match(out, /Tus 2 notas de la ronda 1/);
  assert.match(out, /1 hecha/);
  assert.match(out, /✓ Hecho<\/span> «Quita el borde naranja»[\s\S]*Sin borde; la tuya lleva la etiqueta\./);
  assert.match(out, /No lo hizo<\/span> «Úsalo en la lista»[\s\S]*La lista quedó fuera de esta idea\./);
  assert.match(out, /data-control="diseno-comparar"[^>]*>Comparar con la ronda 1</, "the same frame of round 1 to compare");
  assert.match(out, /data-diseno="review" data-ronda="2"/);
});

test("I119-3: «Me gusta» given, or closed: read only, no button", () => {
  const frames = [frame("A1", null)];
  const ok = { verdict: "ok", text: null, option: null, group: null, notes: [], at: T };
  const out = ficha(idea({ frames, rounds: [{ ronda: 1, at: T, frames, answer: null }] }, { answer: ok }));
  assert.match(out, /data-diseno="closed"/);
  assert.doesNotMatch(out, /data-control="diseno-enviar"|data-pin="on"/);
  assert.match(out, /Hace A1/);
});
