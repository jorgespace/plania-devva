// PLA-I94-1 (PLA-IDEA44): the initiative ficha's frame. The rail as data (lib/ficha-riel.ts) and the frame rendered
// with react-dom/server: the header, the rail with an icon per stop, the page head's arrows, and a request or an idea
// keeping the old ficha. Clicks, measures and axe run in the real-browser pass (PLA-I94-6).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const riel = await load("lib/ficha-riel.ts");
const paradas = await load("lib/ficha-paradas.ts");
const frame = await load("components/corriente/ficha-riel.tsx");
const fichaMod = await load("components/corriente/ficha.tsx");
const h = React.createElement;

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const T0 = Date.parse("2026-12-07T08:24:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const stop = (s: string, i: number, over: Json = {}) => ({ stop: s, state: "done", by: i === 0 ? "owner" : i === 2 ? "research" : i === 3 ? "artist" : "product-owner", at: at([0, 3, 5, 8, 12, 23][i]!), delivered: s !== "lista", doc: i > 0 && i < 5 ? { id: `doc-${s}`, title: ["Idea", "Research", "Design", "Plan"][i - 1], version: 1, markdown: "" } : null, seen: true, answer: null, ...over });
const st = (n: number, etapa: string | null, status = "In progress", pr: number | null = null) => ({ key: `FIL-I69-${n}`, title: `Paso número ${n}`, status, phase: n, etapa, pr: pr ? { number: pr, state: "open", url: "u" } : null });
const initiative = (steps: Json[], over: Json = {}): Json => ({
  key: "FIL-IDEA33",
  kind: "idea",
  title: "Quiniela de los Globos de Oro 2027",
  summary: "Quiniela de los Globos de Oro 2027",
  short: "Quiniela de los Globos",
  stop: "lista",
  state: "quieta",
  who: "product-owner",
  status: "Open",
  promoted_to: "FIL-I69",
  pedido: true,
  stops: STOPS.map((s, i) => stop(s, i)),
  trail: [
    { at: at(0), who: "owner", kind: "pedido", text: "x" },
    { at: at(23), who: "owner", kind: "construir", text: "Constrúyelo" },
  ],
  built: { key: "FIL-I69", title: "Quiniela", status: "Active", version: 1, done: 0, total: steps.length, can_close: false, steps, prs: [], published_at: null, evidence: [], tiempo: { start: at(28), end: null, ms: 0, before_ms: 23 * 60_000, totals: {}, open: true, steps: [{ key: "FIL-I69-1", title: "", start: at(28), end: at(82), ms: 0, totals: {} }] } },
  ...over,
});
const fmt = (iso: string) => new Date(iso).toISOString().slice(11, 16);

test("PLA-341: an accepted step of an initiative on one branch reads accepted and counts; the step being built is the one in work", () => {
  // Accepted: its stage stays en_revision until the initiative lands.
  assert.equal(riel.stepIcon({ etapa: "en_revision", status: "In review", accepted: true }), "ok");
  assert.equal(riel.stepMeta({ etapa: "en_revision", status: "In review", accepted: true, pr: { number: 347 } }), "Aceptado");
  assert.equal(riel.stepIcon({ etapa: "en_revision", status: "In review", accepted: false }), "live");
  // Sent back after the accept, it waits on the owner again: his turn wins.
  assert.equal(riel.stepIcon({ etapa: "te_toca", status: "In review", accepted: true }), "you");
  // PLA-343: still accepted while QA runs its tests; not once it went back to its builder.
  assert.equal(riel.stepIcon({ etapa: "en_qa", status: "In review", accepted: true }), "ok");
  assert.equal(riel.stepMeta({ etapa: "en_qa", status: "In review", accepted: true, pr: null }), "Aceptado");
  assert.equal(paradas.chipOf({ etapa: "en_qa", status: "In review", accepted: true }).text, "Aceptado");
  assert.equal(riel.stepIcon({ etapa: "devuelto", status: "Ready", accepted: true }), "live");
  assert.equal(riel.stepMeta({ etapa: "devuelto", status: "Ready", accepted: true, pr: null }), "Taller lo rehace");
  assert.equal(paradas.chipOf({ etapa: "en_revision", status: "In review", accepted: true }).text, "Aceptado");
  assert.equal(paradas.chipOf({ etapa: "en_revision", status: "In review" }).text, "En revisión");

  const step = (key: string, etapa: string, status: string, accepted = false) => ({ key, title: key, status, phase: null, etapa, pr: null, accepted });
  const d = initiative([step("A-1", "en_revision", "In review", true), step("A-2", "en_revision", "In review"), step("A-3", "construyendo", "In progress"), step("A-4", "lista", "Backlog")]);
  const r = riel.rielOf(d, fmt);
  assert.deepEqual(r.steps.map((s: Json) => s.icon), ["ok", "live", "live", "todo"]);
  assert.equal(r.done, 1, "the accepted step counts in the rail and the ring");
  assert.equal(r.steps[0].meta, "Aceptado");
  assert.equal(riel.stepInWork(r.steps)?.key, "A-3", "the step being built, not the one waiting on its review");
  assert.equal(paradas.obraView(d).title, "Taller construye el paso 3");
  // Nothing is being built: the first step in review is the one in work.
  const waiting = riel.rielOf(initiative([step("A-1", "en_revision", "In review", true), step("A-2", "en_revision", "In review")]), fmt);
  assert.equal(riel.stepInWork(waiting.steps)?.key, "A-2");
});

test("I94-1: a step's icon follows its stage, and its status when an older server sends none", () => {
  assert.equal(riel.stepIcon({ etapa: "te_toca", status: "In review" }), "you");
  for (const e of ["integrado", "publicado", "hecho"]) assert.equal(riel.stepIcon({ etapa: e, status: "x" }), "ok");
  for (const e of ["construyendo", "devuelto", "en_qa", "en_revision"]) assert.equal(riel.stepIcon({ etapa: e, status: "x" }), "live");
  for (const e of ["despues", "lista", "bloqueado", "sin_dueno"]) assert.equal(riel.stepIcon({ etapa: e, status: "x" }), "todo");
  assert.equal(riel.stepIcon({ etapa: null, status: "Merged" }), "ok");
  assert.equal(riel.stepIcon({ etapa: null, status: "In progress" }), "live");
  assert.equal(riel.stepIcon({ etapa: null, status: "Backlog" }), "todo");
  assert.equal(riel.stepMeta({ etapa: "te_toca", status: "In review", pr: { number: 306 } }), "Te espera · PR #306");
  assert.equal(riel.stepMeta({ etapa: "bloqueado", status: "Blocked", pr: null }), "Detenido");
});

test("I94-1: the rail of a built initiative: the idea's stops done with their time, its yes, the steps with icons, lines and order", () => {
  const r = riel.rielOf(initiative([st(1, "hecho", "Done", 301), st(2, "te_toca", "In review", 306), st(3, "construyendo"), st(4, "despues", "Backlog")]), fmt);
  assert.deepEqual(r.camino.map((c: Json) => c.icon), ["done", "done", "done", "done", "done", "done"], "Lista counts as his yes once built");
  assert.equal(r.camino[5].time, "08:47", "Lista shows when he said «Constrúyelo»");
  assert.equal(r.camino[2].tip, "Investigación · Research · 08:29");
  assert.deepEqual(r.camino.map((c: Json) => c.line), ["solid", "solid", "solid", "solid", "solid", "none"]);
  assert.equal(r.caminoTime, "23 min");
  assert.equal(r.construyelo, "08:47");
  assert.deepEqual(r.steps.map((s: Json) => s.icon), ["ok", "you", "live", "todo"]);
  // solid from an accepted step to one that started, dashed towards what is ahead.
  assert.deepEqual(r.steps.map((s: Json) => s.line), ["solid", "dash", "dash", "dash"]);
  assert.equal(r.steps[0].time, "09:46", "an accepted step shows when it ended");
  assert.equal(r.steps[1].time, null);
  assert.equal(r.steps[1].meta, "Te espera · PR #306");
  assert.equal(r.done, 1);
  assert.equal(r.toca, 1);
  assert.equal(r.docs, 4);
  assert.equal(r.historial, 2);
  assert.deepEqual(r.order, ["resumen", ...STOPS, "construccion", "paso:FIL-I69-1", "paso:FIL-I69-2", "paso:FIL-I69-3", "paso:FIL-I69-4", "publicado", "historial", "docs"]);
  assert.deepEqual(riel.neighbours(r.order, "resumen"), { prev: null, next: "buzon" });
  assert.deepEqual(riel.neighbours(r.order, "paso:FIL-I69-2"), { prev: "paso:FIL-I69-1", next: "paso:FIL-I69-3" });
  assert.deepEqual(riel.neighbours(r.order, "docs"), { prev: "historial", next: null });
  assert.equal(riel.firstPage(), "resumen");
});

test("I94-1: an initiative that never was an idea has no idea stops; who worked on it comes in order", () => {
  const alone = initiative([st(1, "construyendo")], { kind: "initiative", stops: STOPS.map((s, i) => stop(s, i, { delivered: false })), trail: [] });
  const r = riel.rielOf(alone, fmt);
  assert.equal(r.camino.length, 0);
  assert.equal(r.construyelo, null);
  assert.ok(!r.order.includes("buzon"));
  assert.deepEqual(riel.crewOf(initiative([st(1, "construyendo")])).map((c: Json) => c.ini), ["PO", "R", "A", "T"]);
  assert.deepEqual(riel.crewOf(alone).map((c: Json) => c.name), ["Taller"]);
});

// ---- the frame, rendered
const acts = new Proxy({ busy: null, decisions: { busy: null, decide: () => undefined, withActed: (x: Json[]) => x, errors: {} } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const proj: Json = { slug: "filmia", title: "Filmia", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (d: Json) => `/e/${d.id}`, pedir: "/pedir" };
function ficha(d: Json) {
  const qc = new QueryClient();
  qc.setQueryData(["idea", "filmia", d.key], { ...d, ficha: { problema: null, tamano: null, solucion: null, riesgos: null, fuera: null }, research: { recommendation: null, options: [], unknown: [] }, plan_steps: [], frames: [], unseen: 0, quiet_since: null, queued: null, question: null, question_options: [], pictures: [], guardada: false, images: 0, understood: null, text: "x", at: at(0) });
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(fichaMod.Ficha, { p: proj, k: d.key, now: T0 + 3 * 3600_000, timeZone: "UTC", acts, decisions: [], links, onClose: () => undefined }))));
}

test("I94-1: an initiative opens in the new frame on Resumen: header, the rail with an icon per stop, no tab row", () => {
  const out = ficha(initiative([st(1, "hecho", "Done", 301), st(2, "te_toca", "In review", 306), st(3, "construyendo")]));
  // PLA-I118-1: the idea's frame (PLA-I117): a slim top bar with no key, the name in the left column.
  assert.match(out, /<section class="fi obra fh" data-ficha="FIL-I69"[^>]*data-page="resumen"/);
  assert.match(out, /class="fh-title">Quiniela de los Globos de Oro 2027</);
  assert.match(out, /class="fi-kind fh-kind" data-kind="initiative">Iniciativa</);
  assert.doesNotMatch(out, /fi-key-born|class="fi-key"/);
  // PLA-365: the head carries no team badges any more.
  assert.doesNotMatch(out, /class="fi-crew"/);
  // PLA-365: the close is an ✕ that says it closes the window, not the initiative.
  assert.match(out, /fi-close" aria-label="Cerrar la ficha" title="Cerrar esta ventana \(Esc\)" aria-keyshortcuts="Escape" data-control="ficha-cerrar"><svg/);
  assert.ok(!/role="tablist"/.test(out), "no tab row");
  assert.ok(!/cor-ficha-rio/.test(out), "no river");
  assert.match(out, /class="fi-resumen on" aria-current="page"/);
  for (const s of STOPS) assert.match(out, new RegExp(`data-control="ficha-parada-${s}" data-icon="done"`));
  assert.match(out, /data-construyelo[\s\S]*Dijiste «Constrúyelo»[\s\S]*08:47/);
  assert.match(out, /data-control="ficha-parada-paso:FIL-I69-1" data-icon="ok"/);
  assert.match(out, /title="2 · Paso número 2 · Te espera · PR #306" data-control="ficha-parada-paso:FIL-I69-2" data-icon="you"[\s\S]*?<i class="fi-core">/);
  assert.match(out, /data-control="ficha-parada-paso:FIL-I69-3" data-icon="live"[\s\S]*?<i class="fi-spin">/);
  assert.match(out, /data-control="ficha-parada-publicado" data-icon="todo"/);
  assert.match(out, /data-control="ficha-parada-historial"[\s\S]*Historial[\s\S]*data-control="ficha-parada-docs"[\s\S]*Docs[\s\S]*>4</);
  // Every rule of the frame is by class: no bare element selector can hide a stop's name again.
  const css = (await_css());
  assert.ok(!/(^|[\s,>])(span|b|i)\s*\{/m.test(css), "no bare span, b or i rule");
});

function await_css(): string {
  return readFileSync(new URL("../ui/src/ficha-iniciativa.css", import.meta.url), "utf8");
}

test("I94-1: a page's head walks the pages in order; the arrows stop at either end", () => {
  const go = () => undefined;
  const mid = renderToStaticMarkup(h(frame.PageHead, { eye: "Paso 2 de 4", title: "Nominados", prev: "paso:A", next: "paso:C", go }));
  assert.match(mid, /fi-ph-eye[^>]*>Paso 2 de 4/);
  assert.ok(!/disabled/.test(mid));
  const first = renderToStaticMarkup(h(frame.PageHead, { title: "Lo que pediste", prev: null, next: "entendido", go }));
  assert.match(first, /disabled=""[^>]*aria-label="Parada anterior"/);
  assert.ok(!/disabled=""[^>]*aria-label="Parada siguiente"/.test(first));
  // The rail marks the page it is on.
  const r = riel.rielOf(initiative([st(1, "te_toca")]), fmt);
  const rail = renderToStaticMarkup(h(frame.Rail, { riel: r, page: "paso:FIL-I69-1", go, compact: true }));
  assert.match(rail, /class="fi-ri two on" aria-current="page"[^>]*data-control="ficha-parada-paso:FIL-I69-1"/);
  // Compact: one line per stop, except the steps that wait or are being built.
  assert.match(rail, /class="fi-ri"[^>]*data-control="ficha-parada-publicado"/);
});

test("I102-1: a request and an idea not built open in the same frame, marked as an idea, on the desk", () => {
  const idea = initiative([], { promoted_to: null, built: null, stop: "plan", state: "espera" });
  const out = ficha(idea);
  assert.match(out, /<section class="fi idea fh"/);
  assert.ok(!/class="cor-ficha /.test(out) && !/cor-ficha-rio/.test(out), "not the old ficha");
  assert.match(out, /data-kind="idea">Idea · aún no es iniciativa</);
  assert.match(out, /data-ahead[\s\S]*Si dices «Constrúyelo»[\s\S]*Construcción[\s\S]*Publicado[\s\S]*sus pasos aparecen en este mismo riel/);
  assert.doesNotMatch(out, /data-control="ficha-parada-construccion"|data-control="ficha-parada-publicado"/, "not pages yet");
  assert.match(out, /data-mesa="FIL-IDEA33"/, "Resumen is the desk");
  assert.match(out, /Darle forma/);
  assert.match(out, /Lo pediste/);
});

test("PLA-325: on a phone the rail folds behind one button that names the open page", () => {
  const r = riel.rielOf(initiative([st(1, "hecho", "Done", 301), st(2, "te_toca", "In review", 306)]), fmt);
  const names = { resumen: "Resumen", construccion: "Construcción", historial: "Historial", docs: "Docs" };
  assert.equal(riel.pageLabel(r, "resumen", names), "Resumen");
  assert.equal(riel.pageLabel(r, "historial", names), "Historial");
  assert.equal(riel.pageLabel(r, "investigacion", names), "Investigación");
  assert.equal(riel.pageLabel(r, r.steps[1].id, names), "2 · Paso número 2");
  assert.equal(riel.pageLabel(r, "publicado", names), r.publicado.name);
  const out = ficha(initiative([st(1, "te_toca")]));
  assert.match(out, /<button type="button" class="fi-fold" aria-expanded="false" aria-controls="([^"]+)"[^>]*data-control="ficha-paradas-fold">[\s\S]*?Paradas[\s\S]*?class="fi-fold-name">Resumen</);
  const id = /class="fi-fold" aria-expanded="false" aria-controls="([^"]+)"/.exec(out)![1]!;
  assert.match(out, new RegExp(`<nav id="${id.replace(/[:]/g, "\\:")}" class="fi-rail"`), "the button controls the rail, closed until pressed");
  const css = readFileSync(new URL("../ui/src/ficha-iniciativa.css", import.meta.url), "utf8");
  assert.match(css, /^\.fi-fold \{ display: none; \}/m, "above 640px the button is not shown");
  assert.match(css, /@media \(max-width: 639px\) \{[\s\S]*?\.fi-rail \{ display: none;[\s\S]*?\.fi-rail\.open \{ display: flex; \}/);
});
