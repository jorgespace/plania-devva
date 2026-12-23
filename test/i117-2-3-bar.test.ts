// PLA-I117-2: Entendido's bar names the route's real next stop. PLA-I117-3: the «Ahora» bar names Research's options
// with the sheet's letters (A, B, C), not 1, 2, 3. Rendered with react-dom/server.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const paradas = await load("lib/ficha-paradas.ts");
const mesa = await load("lib/ficha-mesa.ts");
const fichaMod = await load("components/corriente/ficha.tsx");
const h = React.createElement;

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const SEAT = ["owner", "product-owner", "research", "artist", "product-owner", "owner"];
const T0 = Date.parse("2026-12-10T08:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

function idea(stop: string, delivered: string[], over: Json = {}, stopOver: Record<string, Json> = {}): Json {
  return {
    key: "APP-IDEA8", kind: "idea", title: "Un solo mazo", summary: "Un solo mazo", text: "Un solo mazo.", pedido: true, who: "owner",
    stop, state: "quieta", status: "Open", promoted_to: null, guardada: false, question: null, question_options: [], images: 0, pictures: [],
    understood: null, at: at(0), unseen: 0, quiet_since: null,
    stops: STOPS.map((s, i) => ({ stop: s, state: delivered.includes(s) ? "done" : s === stop ? "here" : "todo", by: SEAT[i], at: delivered.includes(s) ? at(i * 3) : null, delivered: delivered.includes(s), doc: null, seen: true, answer: null, data: null, skipped: null, ...stopOver[s] })),
    ficha: { problema: null, solucion: null, fuera: null, tamano: null, riesgos: null },
    research: { recommendation: null, options: [], unknown: [], recommended: null, learned: [] },
    plan_steps: [], plan: null, decisions: [], frames: [], trail: [], built: null,
    ...over,
  };
}
function ficha(d: Json, parte: string) {
  const qc = new QueryClient();
  qc.setQueryData(["idea", "app", d.key], d);
  const a = new Proxy({ busy: null, decisions: { busy: null, decide: () => undefined, withActed: (x: Json[]) => x, errors: {} } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
  const p = { slug: "app", title: "App", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
  const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (x: Json) => `/e/${x.id}`, pedir: "/pedir" };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, { initialEntries: [`/ceo?parte=${parte}`] }, h(fichaMod.Ficha, { p, k: d.key, now: T0 + 3_600_000, timeZone: "UTC", acts: a, decisions: [], links, onClose: () => undefined }))));
}
const SKIP = { investigacion: { skipped: { why: "No hay nada que averiguar.", by: "product-owner", at: at(2) } } };

test("PLA-I117-2: the next stop on the route, past the skipped ones", () => {
  assert.equal(paradas.nextOnRoute(idea("entendido", ["buzon", "entendido"]), "entendido"), "investigacion");
  assert.equal(paradas.nextOnRoute(idea("entendido", ["buzon", "entendido"], {}, SKIP), "entendido"), "diseno");
  assert.equal(paradas.nextOnRoute(idea("lista", []), "lista"), null);
});

test("PLA-I117-2: Entendido's bar says it goes on to Diseño when research is skipped", () => {
  const skipped = ficha(idea("entendido", ["buzon", "entendido"], {}, SKIP), "entendido");
  assert.match(skipped, /Si dices «Así es», sigue a Diseño\./);
  assert.doesNotMatch(skipped, /sigue a Investigación/);
  assert.match(ficha(idea("entendido", ["buzon", "entendido"]), "entendido"), /Si dices «Así es», sigue a Investigación\./);
});

const OPTIONS = { research: { recommendation: "La B", options: [{ n: 1, title: "Uno", text: "" }, { n: 2, title: "Dos", text: "" }, { n: 3, title: "Tres", text: "" }], unknown: [], recommended: 2, learned: [] } };

test("PLA-I117-3: the bar names options with the sheet's letters", () => {
  assert.equal(mesa.optionLetter(OPTIONS, 2), "B");
  assert.equal(mesa.optionLetter(OPTIONS, 9), "9", "an option Research no longer lists keeps its number");
  const out = ficha(idea("diseno", ["buzon", "entendido", "investigacion"], OPTIONS), "investigacion");
  assert.match(out, /Research recomienda la opción B\./);
  for (const l of ["A", "B", "C"]) assert.match(out, new RegExp(`data-option="\\d"[^>]*>${l}<`), l);
  assert.doesNotMatch(out, /la opción 2/);
  // Answered: «Pediste la opción C.»
  const answered = idea("diseno", ["buzon", "entendido", "investigacion"], OPTIONS, { investigacion: { answer: { verdict: "opcion", option: 3, text: null, notes: [], at: at(9) } } });
  assert.match(ficha(answered, "investigacion"), /Pediste la opción C\./);
  // The sheet uses the same letters.
  assert.deepEqual(mesa.optionChips({ ...OPTIONS, stops: [] }).map((c: Json) => c.letter), ["A", "B", "C"]);
});
