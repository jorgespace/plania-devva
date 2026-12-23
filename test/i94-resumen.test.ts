// PLA-I94-2 (PLA-IDEA44): the initiative ficha's Resumen page. The data (lib/ficha-resumen.ts): the ring, its legend
// and the estimate of when it is published from the steps' states and measured times; the Te toca card for a step
// that waits and for one that does not; the patched read right after an accept; the feed with machine notices folded.
// Then the page rendered with react-dom/server. Clicks, the accept and the sizes run in the real-browser pass
// (.demo/pw/i94-2-resumen.mts).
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
const lib = await load("lib/ficha-resumen.ts");
const riel = await load("lib/ficha-riel.ts");
const page = await load("components/corriente/ficha-resumen.tsx");
const tiempo = await load("lib/ficha-tiempo.ts");
const h = React.createElement;

const T0 = Date.parse("2026-12-07T08:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const fmt = (iso: string) => new Date(iso).toISOString().slice(11, 16);
const st = (n: number, etapa: string | null, status = "In progress", pr: number | null = null) => ({ key: `ACM-I7-${n}`, title: `Paso número ${n}`, status, phase: n, etapa, pr: pr ? { number: pr, state: "open", url: `https://example.test/pr/${pr}` } : null });
const crono = (key: string, start: number | null, end: number | null) => ({ key, title: "", start: start === null ? null : at(start), end: end === null ? null : at(end), ms: start !== null && end !== null ? (end - start) * 60_000 : 0, totals: {} });

const built = (steps: Json[], over: Json = {}): Json => ({ key: "ACM-I7", title: "Quiniela", status: "Active", version: 3, done: 0, total: steps.length, can_close: false, steps, prs: [], published_at: null, evidence: [], tiempo: { start: at(0), end: null, ms: 0, before_ms: null, totals: {}, open: true, steps: [] }, activity: [], ...over });
const detail = (b: Json, over: Json = {}): Json => ({
  key: "ACM-IDEA3",
  kind: "initiative",
  title: "Quiniela",
  summary: "Quiniela",
  stop: "lista",
  state: "quieta",
  status: "Open",
  stops: [{ stop: "buzon", state: "done", by: "owner", at: at(-60), delivered: true, doc: null, seen: true, answer: null }],
  trail: [],
  decisions: [],
  plan: null,
  plan_steps: [],
  research: { recommendation: null, options: [], unknown: [] },
  text: "Quiniela",
  ficha: { problema: null, tamano: null, solucion: null, riesgos: null, fuera: null },
  frames: [],
  pictures: [],
  images: 0,
  understood: null,
  who: "owner",
  built: b,
  ...over,
});
const dec = (ref: string, over: Json = {}): Json => ({ id: `m-${ref}`, project: "acme", title: "Entrega", kind: "deliverable", options: null, actions: ["aceptar", "cambios"], state: null, at: at(150), ref, detail: null, links: [{ kind: "pr", ref: "44", title: "" }], ...over });

// The common case: 1 and 2 accepted (30 and 50 min), 3 waits on the owner, 4 being built for 10 min, 5 and 6 to do.
const six = () => built([st(1, "hecho", "Done", 41), st(2, "integrado", "Merged", 42), st(3, "te_toca", "In review", 43), st(4, "construyendo"), st(5, "lista", "Ready"), st(6, "despues", "Backlog")], {
  tiempo: { start: at(0), end: null, ms: 0, before_ms: null, totals: {}, open: true, steps: [crono("ACM-I7-1", 0, 30), crono("ACM-I7-2", 30, 80), crono("ACM-I7-3", 80, 120), crono("ACM-I7-4", 150, null)] },
});
const rielOf = (d: Json) => riel.rielOf(d, fmt);

test("I94-2: the ring has one arc per step in order, coloured by state, and the legend counts them", () => {
  const r = rielOf(detail(six()));
  const ring = lib.ringOf(r.steps);
  assert.deepEqual(ring.map((s: Json) => s.tone), ["ok", "ok", "you", "live", "todo", "todo"]);
  // Each arc is a sixth of the circle minus the gap, and they start one sixth apart.
  const seg = lib.RING_C / 6;
  const [dash, rest] = ring[0].dash.split(" ").map(Number);
  assert.ok(dash < seg && dash > seg * 0.75, `arc ${dash} of ${seg}`);
  assert.ok(Math.abs(dash + rest - lib.RING_C) < 0.05);
  assert.ok(Math.abs(Number(ring[1].offset) - Number(ring[0].offset) + seg) < 0.05);
  assert.deepEqual(
    lib.legendOf(r.steps).map((l: Json) => [l.tone, l.label, l.n]),
    [
      ["ok", "Aceptados", 2],
      ["you", "Te espera", 1],
      ["live", "Construyéndose", 1],
      ["todo", "Por hacer", 2],
    ],
  );
  // One step: a whole ring, no gap. None: no arcs.
  assert.equal(lib.ringOf([{ icon: "ok" }])[0].dash.split(" ")[0], lib.RING_C.toFixed(2));
  assert.deepEqual(lib.ringOf([]), []);
  // Twenty steps keep a visible arc each.
  assert.ok(lib.ringOf(Array.from({ length: 20 }, () => ({ icon: "todo" }))).every((s: Json) => Number(s.dash.split(" ")[0]) > 8));
});

test("I94-2: «Aceptaste el paso N» holds while the call is out and while the step reads accepted, not after a clash", () => {
  const ok = { etapa: "integrado", status: "Merged" };
  const back = { etapa: "devuelto", status: "In progress" };
  assert.equal(lib.acceptHolds({ decision: null, step: back, inFlight: true }), true);
  assert.equal(lib.acceptHolds({ decision: { state: null }, step: ok, inFlight: false }), true);
  assert.equal(lib.acceptHolds({ decision: { state: { action: "aceptar", at: at(1), result: {} } }, step: ok, inFlight: false }), true);
  // A clash: acts marks the decision «cambios» and the step goes back to Taller.
  assert.equal(lib.acceptHolds({ decision: { state: { action: "cambios", at: at(1), result: { conflict: true } } }, step: ok, inFlight: false }), false);
  // The next read still has the step waiting or back with Taller.
  assert.equal(lib.acceptHolds({ decision: { state: null }, step: { etapa: "te_toca", status: "In review" }, inFlight: false }), false);
  assert.equal(lib.acceptHolds({ decision: null, step: back, inFlight: false }), false);
  assert.equal(lib.acceptHolds({ decision: null, step: null, inFlight: false }), false);
});

test("I94-2: Te toca for a step that waits on the owner: since when, its title, the delivery's words", () => {
  const b = six();
  const r = rielOf(detail(b));
  const d3 = dec("ACM-I7-3", { body: "Cargó las 28 categorías." });
  const t = lib.tocaOf(r, b, { dl: d3, since: "hoy 10:30" });
  assert.equal(t.kind, "you");
  assert.equal(t.waits, true);
  assert.equal(t.eye, "Te toca · desde 10:30");
  assert.equal(t.title, "Acepta el paso 3: Paso número 3.");
  assert.equal(t.body, "Cargó las 28 categorías.");
  assert.equal(t.step.key, "ACM-I7-3");
  // No words on the delivery: a line with its PR.
  assert.match(lib.tocaOf(r, b, { dl: dec("ACM-I7-3") }).body, /PR #43/);
  // The delivery is the one that names the step and is still open.
  assert.equal(lib.deliveryOf("ACM-I7-3", [dec("ACM-I7-2"), dec("ACM-I7-3")]).ref, "ACM-I7-3");
  assert.equal(lib.deliveryOf("ACM-I7-3", [dec("ACM-I7-3", { state: { action: "aceptar", at: at(1), result: {} } })]), null);
  assert.equal(lib.acceptAction(dec("x", { actions: ["fusionar", "cambios"] })), "fusionar");
  // Green chips only for what passed.
  assert.deepEqual(lib.chipsOf({ tests: { ok: true }, review: { ok: true } }), ["Pruebas en verde", "Plania verificó"]);
  assert.deepEqual(lib.chipsOf({ tests: { ok: true }, review: { ok: null } }), ["Pruebas en verde"]);
  assert.deepEqual(lib.chipsOf({ tests: { ok: false }, review: { ok: false } }), []);
});

test("I94-2: Te toca when nothing waits: who builds, what is next, published, closing, a failed deploy", () => {
  const live = built([st(1, "hecho", "Done"), st(2, "construyendo"), st(3, "despues", "Backlog")]);
  const t = lib.tocaOf(rielOf(detail(live)), live, { eta: "hoy 12:10", justAccepted: { n: 1, pr: true }, live: "Taller" });
  assert.equal(t.kind, "live");
  assert.equal(t.waits, false);
  // PLA-I118-2: the eyebrow says who works it, in violet; the card is not tinted.
  assert.equal(t.eye, "Taller construye");
  assert.equal(lib.tocaTone(t), "live");
  assert.equal(t.title, "Taller construye el paso 2: Paso número 2.");
  assert.equal(t.body, "Aceptaste el paso 1 y se fusiona solo. Te avisa cuando entregue el 2. Publicar queda estimado para las 12:10.");
  const next = built([st(1, "hecho", "Done"), st(2, "lista", "Ready")]);
  assert.equal(lib.tocaOf(rielOf(detail(next)), next).title, "Sigue el paso 2: Paso número 2.");
  const pub = built([st(1, "publicado", "Released")], { published_at: at(200) });
  assert.equal(lib.tocaOf(rielOf(detail(pub)), pub, { publishedAt: "hoy 11:20" }).title, "Publicada a las 11:20.");
  assert.equal(lib.tocaOf(rielOf(detail(pub)), pub, { publishedAt: "6 dic 11:20" }).title, "Publicada el 6 dic 11:20.");
  const close = { ...pub, can_close: true };
  assert.deepEqual([lib.tocaOf(rielOf(detail(close)), close).kind, lib.tocaOf(rielOf(detail(close)), close).waits], ["close", true]);
  const failed = built([st(1, "integrado", "Merged")], { deploy: { state: "error", sha: null, url: null, probe_url: null, log: null, at: at(1), fix_key: null } });
  assert.equal(lib.tocaOf(rielOf(detail(failed)), failed).kind, "failed");
  assert.equal(lib.tocaOf(rielOf(detail(built([]))), built([])).kind, "empty");
  // PLA-I108 (browser pass): every step accepted and the owner's one review of the initiative open on the page: it
  // waits on him (it said «Nada te espera · Falta publicarlos» under the card that asks him).
  const all = built([st(1, "integrado", "Merged"), st(2, "integrado", "Merged")]);
  assert.deepEqual([lib.tocaOf(rielOf(detail(all)), all).eye, lib.tocaOf(rielOf(detail(all)), all).waits], ["Nada te espera", false]);
  const review = lib.tocaOf(rielOf(detail(all)), all, { review: true });
  assert.deepEqual([review.kind, review.eye, review.waits, review.title], ["all", "Te toca", true, "Falta que la revises completa."]);
  assert.equal(lib.tocaOf(rielOf(detail(pub)), pub, { publishedAt: "hoy 11:20", review: true }).kind, "published");
});

test("I94-2: right after an accept the read has that step accepted, so the card, the ring and the rail move together", () => {
  const d = detail(six());
  const after = lib.acceptedRead(d, "ACM-I7-3");
  assert.notEqual(after, d);
  assert.equal(after.built.steps[2].etapa, "integrado");
  assert.equal(d.built.steps[2].etapa, "te_toca", "the read before is not changed");
  const r = rielOf(after);
  assert.equal(r.steps[2].icon, "ok");
  assert.equal(r.done, 3);
  assert.deepEqual(lib.ringOf(r.steps).map((s: Json) => s.tone), ["ok", "ok", "ok", "live", "todo", "todo"]);
  assert.equal(lib.tocaOf(r, after.built, { justAccepted: { n: 3, pr: true } }).kind, "live");
  // Another initiative's read, or a step it does not have, comes back as it was.
  assert.equal(lib.acceptedRead(d, "OTRA-1"), d);
  assert.equal(lib.acceptedRead({ built: null }, "ACM-I7-3").built, null);
});

test("I94-2: Lo último keeps the newest rows that are not machine notices and counts the folded ones", () => {
  const d = detail(
    built([st(1, "te_toca", "In review")], {
      activity: [
        { at: at(10), who: "taller", kind: "entrega", text: "Entregó el paso 1", step: "ACM-I7-1", pr: 44, machine: false },
        { at: at(9), who: "plania", kind: "poll", text: "Leyó el PR", step: null, pr: null, machine: true },
        { at: at(8), who: "plania", kind: "verifica", text: "Verificó el paso 1", step: "ACM-I7-1", pr: null, machine: false },
        { at: at(7), who: "plania", kind: "poll", text: "Reinició", step: null, pr: null, machine: true },
      ],
    }),
    { trail: [{ at: at(1), who: "owner", kind: "pedido", text: "Lo pediste." }, { at: at(2), who: "product-owner", kind: "despertar", text: "Lo despertó" }] },
  );
  assert.deepEqual(lib.decisionsOf({ decisions: [{ n: 1, question: "cuántas", options: ["Una", "Dos"], recommended: 1, why: "", state: "decided", chosen: 2, at: null }] }), [{ a: "Dos", b: "cuántas" }]);
  assert.deepEqual(lib.chipOf("live"), { tone: "live", label: "Construyendo" });
  assert.equal(lib.askedAgo(d, T0 + 76 * 60_000), "Pedido hace 2 h 16");
  // PLA-I109-3: the strip shows the step's photos of the change at desktop width (two at most).
  const ph = lib.photosOf({ mira: [{ label: "A", viewport: "desktop" }, { label: "A", viewport: "phone" }, { label: "C", viewport: "desktop" }, { label: "D", viewport: "desktop" }] });
  assert.equal(ph.strip.map((p: Json) => [p.i, p.label]).join(), "0,A,1,C");
  assert.equal(ph.all, 3);
});

// ---- the page, rendered
const decide: Json[] = [];
const acts = new Proxy({ busy: null, decisions: { busy: null, errors: {}, withActed: (x: Json[]) => x, decide: (...a: Json[]) => decide.push(a) } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const render = (d: Json, o: { compact?: boolean; decisions?: Json[] } = {}) => {
  const qc = new QueryClient();
  const r = rielOf(d);
  const props = { p: { slug: "acme", team: [] }, d, riel: r, page: "resumen", go: () => undefined, hint: {}, acts, decisions: o.decisions ?? [], links: {}, now: T0 + 160 * 60_000, compact: !!o.compact, fmt, head: () => null, legacy: { delivery: h("div", { className: "old-delivery" }), ahora: h("div", { className: "old-ahora" }), trail: null }, recorrido: h("div", { className: "the-timeline" }) };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(page.ResumenPage, props))));
};

test("I94-2: Resumen rendered for a step that waits: the card, Aceptar, the ring, the timeline slot, the panels, no old content", () => {
  const html = render(detail(six(), { decisions: [{ n: 1, question: "cuántas", options: ["Una", "Dos"], recommended: 1, why: "", state: "decided", chosen: 1, at: null }], plan: { steps: [], risks: ["Un riesgo"], size: null } }), { decisions: [dec("ACM-I7-3")] });
  assert.match(html, /data-toca="you"/);
  assert.match(html, /Aceptar el paso 3/);
  assert.match(html, /Pedir cambios/);
  assert.match(html, /PR #43/);
  assert.match(html, /data-tone="you"/);
  assert.equal((html.match(/class="fr-arc (ok|you|live|todo)"/g) ?? []).length, 6);
  assert.match(html, /class="the-timeline"/);
  assert.match(html, /Qué se construye/);
  // PLA-I118-1: the sheet says what goes in; the risk sits with his decisions in the left column now.
  assert.match(html, /Qué entra y qué no/);
  // Avance's «Publicado ≈» is the timeline's own estimate.
  const tl = tiempo.timelineOf(detail(six()), T0 + 160 * 60_000);
  assert.ok(tl.eta !== null);
  assert.match(html, new RegExp(`data-eta="${fmt(new Date(tl.eta).toISOString())}"`));
  assert.doesNotMatch(html, /old-ahora|old-delivery/);
  // PLA-I106-3: the risk stays at 1280 too (the page grows; nothing is dropped to fit a height).
  // A step that waits but whose delivery has not reached the owner: no Aceptar, the step opens instead.
  const none = render(detail(six()));
  assert.doesNotMatch(none, /Aceptar el paso/);
  assert.match(none, /Ver las fotos/);
});

test("PLA-I118-2: the card says a publish on its way and a step Plania checks, from what the client already reads", () => {
  const pub = { ...built([st(1, "integrado", "Merged")]), deploy: { state: "building", sha: null, url: null, probe_url: null, log: null, at: at(5), fix_key: null } };
  const p = lib.tocaOf(rielOf(detail(pub)), pub);
  assert.deepEqual([p.kind, p.eye, lib.tocaTone(p)], ["publishing", "Se está publicando", "live"]);
  const qa = built([st(1, "hecho", "Done"), st(2, "en_qa", "In progress")]);
  const q = lib.tocaOf(rielOf(detail(qa)), qa);
  assert.deepEqual([q.kind, q.eye, q.title, lib.tocaTone(q)], ["qa", "Plania revisa", "Plania revisa el paso 2: Paso número 2.", "live"]);
  const bad = { ...built([st(1, "integrado", "Merged")]), deploy: { state: "error", sha: null, url: null, probe_url: null, log: null, at: at(5), fix_key: null } };
  assert.equal(lib.tocaTone(lib.tocaOf(rielOf(detail(bad)), bad)), "bad");
});

test("I94-2: Resumen rendered when nothing waits: who builds, «Ver el paso», no Aceptar", () => {
  const html = render(detail(built([st(1, "hecho", "Done"), st(2, "construyendo"), st(3, "despues", "Backlog")])));
  assert.match(html, /data-toca="live"/);
  // PLA-I118-2: the eyebrow names who works it, in violet, on an untinted card.
  assert.match(html, /class="fi-mono fr-eye live" data-tone="live">Taller construye</);
  assert.match(html, /Ver el paso 2/);
  assert.doesNotMatch(html, /Aceptar el paso|Deshacer|Undo/);
});

test("I94-2: the page's styles are class-only, all under .fr", () => {
  const css = readFileSync(new URL("../ui/src/ficha-resumen.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim()).filter((s) => s && !s.startsWith("@") && !/^\(/.test(s));
  assert.ok(selectors.length > 20);
  for (const group of selectors) for (const s of group.split(",")) assert.match(s.trim(), /^\.fr(-|\s|\b)/, `selector ${s}`);
  assert.ok(!/(^|[\s,>])(span|b|i|button|div|p)\s*[{.,:]/m.test(css), "no bare element rule");
});
