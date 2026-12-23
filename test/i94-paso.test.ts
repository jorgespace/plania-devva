// PLA-I94-5 (PLA-IDEA44): a step's page, Historial and Docs of the initiative ficha. The pure parts (lib/ficha-paso.ts,
// lib/ficha-historial.ts) and the pages rendered with react-dom/server from seeded reads: a step with photos (list, the
// large photo with its address, Antes / Después), one without (why, and how it was verified), the owner's actions only
// on a step that waits on him, Historial's switch, Docs' links, and the old step address. Clicks, the accept write and
// the no-scroll measures run in the real browser (.demo/pw/i94-5-paso.mts).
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
const paso = await load("lib/ficha-paso.ts");
const hist = await load("lib/ficha-historial.ts");
const frame = await load("components/corriente/ficha-riel.tsx");
const pasoPage = await load("components/corriente/ficha-paso.tsx");
const histPage = await load("components/corriente/ficha-historial.tsx");
const h = React.createElement;

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const T0 = Date.parse("2026-12-07T08:24:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const fmt = (iso: string) => new Date(iso).toISOString().slice(11, 16);
const stop = (s: string, i: number) => ({ stop: s, state: "done", by: i === 0 ? "owner" : i === 2 ? "research" : i === 3 ? "artist" : "product-owner", at: at([0, 3, 5, 8, 12, 23][i]!), delivered: s !== "lista", doc: i > 0 && i < 5 ? { id: `doc-${s}`, title: ["Idea", "Research", "Design", "Plan"][i - 1], version: i, markdown: "" } : null, seen: true, answer: null });
const st = (n: number, etapa: string | null, status = "In progress", pr: number | null = null) => ({ key: `ABC-I9-${n}`, title: `Paso número ${n}`, status, phase: n, etapa, pr: pr ? { number: pr, state: "open", url: "u" } : null });
const tot = (o: Json) => ({ construye: 0, rehace: 0, fotos: 0, verifica: 0, dueno: 0, detenido: 0, ...o });
const initiative = (steps: Json[], over: Json = {}): Json => ({
  key: "ABC-IDEA3",
  kind: "idea",
  title: "Quiniela",
  stop: "lista",
  state: "quieta",
  stops: STOPS.map((s, i) => stop(s, i)),
  plan: { steps: steps.map((_, i) => ({ title: `p${i + 1}`, done_when: i === 0 ? "" : `Listo ${i + 1}: aparece la tarjeta.`, try_it: i === 0 ? "" : `Abre Extras y mira el paso ${i + 1}.`, work_type: "code" })), risks: [], size: null },
  trail: [
    { at: at(0), who: "owner", kind: "pedido", text: "Lo pediste." },
    { at: at(3), who: "product-owner", kind: "doc", text: "Escribió «Idea».", doc: { id: "doc-entendido", title: "Idea" } },
    { at: at(4), who: "plania", kind: "despertar", text: "Lo despertó." },
    { at: at(23), who: "owner", kind: "construir", text: "Dijiste «Constrúyelo»." },
    { at: at(24), who: "product-owner", kind: "doc", text: "Escribió «Notas».", doc: { id: "doc-extra", title: "Notas" } },
  ],
  built: {
    key: "ABC-I9",
    title: "Quiniela",
    status: "Active",
    version: 1,
    done: 1,
    total: steps.length,
    can_close: false,
    steps,
    prs: [],
    published_at: null,
    evidence: [{ key: "ABC-I9-1", kind: "test", cite: "28 categorías cargadas, pruebas en verde", commit: null, env: null, at: at(60) }],
    tiempo: { start: at(28), end: null, ms: 0, before_ms: 0, totals: tot({}), open: true, steps: [{ key: "ABC-I9-2", title: "", start: at(86), end: null, ms: 50 * 60_000, totals: tot({ construye: 32 * 60_000, verifica: 10 * 60_000, dueno: 8 * 60_000 }) }] },
    activity: [
      { at: at(90), who: "taller", kind: "task.status", text: "Empezó el paso 2", step: "ABC-I9-2", pr: null, machine: false },
      { at: at(91), who: "plania", kind: "claim.acquired", text: "Tomó el paso 2", step: "ABC-I9-2", pr: null, machine: true },
      { at: at(130), who: "taller", kind: "task.status", text: "Entregó el paso 2 · PR #306", step: "ABC-I9-2", pr: 306, machine: false },
    ],
  },
  ...over,
});
const steps = [st(1, "hecho", "Done", 301), st(2, "te_toca", "In review", 306), st(3, "construyendo"), st(4, "despues", "Backlog")];
const still = (id: string) => ({ id, image_url: `/img/${id}.png`, width: 1440, height: 900, taken_at: at(120) });
const side = (s: Json | null) => ({ still: s, error: null, missing: !s });
const vista = (key: string, label: string, path: string, kind: string, antes: Json | null, despues: Json | null) => ({ key, label, path, estado: null, kind, desktop: { antes: side(antes), despues: side(despues), diff: null }, phone: { antes: side(null), despues: side(null), diff: null } });
const PROBADOR = { key: "ABC-I9-2", muestra: { frase: "x", vistas: [], pasos: [] }, state: { state: "lista", attempts: 1, error: null, commit: null, at: at(120) }, vistas: [vista("q", "Quinielas", "/extras/quinielas", "cambio", still("a1"), still("d1")), vista("t", "Tarjeta", "/extras/quinielas/globos", "nueva", null, still("d2"))], entrega: { phase: "live", port: 4100, url: "http://127.0.0.1:4100", error: null, key: "ABC-I9-2", branch: null, commit: null }, preguntas: [] };

test("I94-5: a step's view: eyebrow, the plan's «Listo cuando» and «Para probarlo», its time, whether it waits", () => {
  const d = initiative(steps);
  const r = riel.rielOf(d, fmt);
  const v = paso.pasoOf(d, r, "ABC-I9-2");
  assert.equal(v.eye, "Paso 2 de 4 · PR #306 · abierto · 50 min");
  assert.deepEqual(v.listo, [{ text: "Listo 2: aparece la tarjeta.", done: null }]);
  assert.equal(v.probar, "Abre Extras y mira el paso 2.");
  assert.equal(v.waits, true);
  assert.deepEqual(v.bars.map((b: Json) => [b.tramo, b.text]), [["construye", "32 min"], ["verifica", "10 min"], ["dueno", "8 min"]]);
  assert.equal(v.chip.text, "Te espera");
  // No plan text: the ticket's checks, once read.
  const v1 = paso.pasoOf(d, r, "ABC-I9-1", [{ text: "Funciona", done: true }, { text: "Rápido", done: false, waived: null }]);
  assert.deepEqual(v1.listo, [{ text: "Funciona", done: true }, { text: "Rápido", done: false }]);
  assert.equal(v1.probar, null);
  assert.equal(v1.waits, false);
  assert.equal(paso.pasoOf(d, r, "ABC-I9-99"), null);
});


test("I94-5: no photos says why and how it was verified", () => {
  // PLA-I105-4: «no cambia ninguna pantalla» only when the read knows it (toca_pantalla false).
  const none = { state: null, muestra: null, vistas: [], toca_pantalla: false };
  assert.deepEqual(paso.sinFotosOf(none, { icon: "ok", evidence: [{ kind: "test", cite: "28 categorías ABC-I9-1 en sandbox" }] }), { why: "Este paso no cambia ninguna pantalla, así que no tiene fotos.", how: "Plania lo verificó así: 28 categorías en copia de prueba" });
  assert.deepEqual(paso.sinFotosOf(none, { icon: "you", evidence: [] }), { why: "Este paso no cambia ninguna pantalla, así que no tiene fotos.", how: "Plania lo verificó con sus pruebas." });
  assert.equal(paso.sinFotosOf(null, { icon: "todo", evidence: [] }).why, "Cuando Taller entregue este paso, aquí verás las fotos del cambio.");
  assert.equal(paso.sinFotosOf(none, { icon: "you", evidence: [] }, { error: true }).why, "No se pudieron leer las fotos de este paso.");
  // PLA-310: a step that names views is not «no cambia ninguna pantalla». PLA-I109-3: no pass, so no retake.
  const withViews = { state: { state: "lista" }, muestra: { frase: "f", pasos: [], vistas: [{ key: "a", label: "A", path: "/a" }] }, vistas: [] } as never;
  assert.deepEqual(paso.sinFotosOf(withViews, { icon: "you", evidence: [] }), { why: "Este paso cambia pantallas, pero no tiene fotos del cambio.", how: null });
});

test("PLA-I105-4: a step that touches the screen never says it changes no screen; unknown is never a guess", () => {
  const touches = { state: null, muestra: null, vistas: [], toca_pantalla: true };
  const pending = "Este paso cambia una pantalla y sus fotos todavía no se han tomado.";
  assert.deepEqual(paso.sinFotosOf(touches, { icon: "now", evidence: [] }), { why: pending, how: null }, "being built");
  assert.deepEqual(paso.sinFotosOf(touches, { icon: "now", evidence: [{ kind: "test", cite: "pruebas en verde" }] }), { why: pending, how: null }, "with evidence it used to say «no cambia ninguna pantalla»");
  assert.deepEqual(paso.sinFotosOf(touches, { icon: "you", evidence: [] }), { why: pending, how: null }, "delivered");
  // A muestra keeps its own line.
  assert.equal(paso.sinFotosOf({ ...touches, muestra: { frase: "f", pasos: [], vistas: [{ key: "a", label: "A", path: "/a" }] } }, { icon: "you", evidence: [] }).why, "Este paso cambia pantallas, pero no tiene fotos del cambio.");
  // Unknown (null, or a read without the field): not delivered keeps «cuando Taller entregue»; delivered says only the fact.
  for (const unknown of [{ state: null, muestra: null, vistas: [], toca_pantalla: null }, { state: null, muestra: null, vistas: [] }]) {
    assert.equal(paso.sinFotosOf(unknown, { icon: "now", evidence: [] }).why, "Cuando Taller entregue este paso, aquí verás las fotos del cambio.");
    assert.equal(paso.sinFotosOf(unknown, { icon: "now", evidence: [{ kind: "test", cite: "pruebas" }] }).why, "Cuando Taller entregue este paso, aquí verás las fotos del cambio.");
    assert.deepEqual(paso.sinFotosOf(unknown, { icon: "ok", evidence: [] }), { why: "Este paso se entregó sin fotos.", how: "Plania lo verificó con sus pruebas." });
  }
  // Known not to touch it: the old line, delivered or with evidence.
  assert.equal(paso.sinFotosOf({ state: null, muestra: null, vistas: [], toca_pantalla: false }, { icon: "now", evidence: [{ kind: "test", cite: "pruebas" }] }).why, "Este paso no cambia ninguna pantalla, así que no tiene fotos.");
});

const mira = (id: string, key: string, label: string, viewport: string, current: boolean) => ({ id, key, label, path: `/${key}`, viewport, image_url: `/img/${id}.png`, commit: "5a4db0c", dirty: !current, taken_at: at(100), current });
const MIRA = [mira("m1", "lista", "Lista", "desktop", true), mira("m2", "lista", "Lista", "phone", false), mira("m3", "alta", "Alta de cliente", "tablet-ancha", true)];


// PLA-I109-3: the step's photos are its builder's photos of the change, in the one gallery (fotos-cambio.tsx).
test("PLA-I109-3: a step's photos of the change show as one gallery, a tab per page; with none, «Sin fotos» says why", () => {
  const building = { ...PROBADOR, key: "ABC-I9-3", vistas: [], muestra: null, state: null, entrega: null, toca_pantalla: true, mira: MIRA };
  const out = render(pasoPage.PasoPage, "paso:ABC-I9-3", { probador: building });
  assert.match(out, /<h4 class="fs-ft">Fotos del cambio<\/h4>/);
  assert.match(out, /data-fotos-cambio="3"/);
  assert.match(out, /role="tab"[^>]*data-vista="lista">Lista<[\s\S]*data-vista="alta">Alta de cliente</);
  assert.match(out, /src="\/img\/m1\.png"/);
  assert.doesNotMatch(out, /Antes|Después|paso-mira-abrir|5a4db0c|ABC-I9-3</, "no before, no commit, no step key");
  const bare = render(pasoPage.PasoPage, "paso:ABC-I9-3", { probador: { ...building, mira: [] } });
  assert.match(bare, /Sin fotos[\s\S]*data-sin-fotos=""[\s\S]*Este paso cambia una pantalla y sus fotos todavía no se han tomado\./);
});

test("PLA-I109-3 (was PLA-I105-4): the gallery's CSS is class-only, grows with its photos, wraps its names and draws no left stripe", () => {
  const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
  const mine = css.slice(css.indexOf("/* PLA-I109: «Fotos del cambio»"), css.indexOf(".cor-entrega-fotos {"));
  assert.ok(mine.length > 200);
  const rules = mine.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const sel of rules.match(/^[^{}@]+(?=\{)/gm) ?? []) for (const one of sel.split(",")) assert.match(one.trim(), /^[a-z]*\.fc(-|\b)/, one);
  assert.doesNotMatch(rules, /border-left|inset\s+\d+px\s+0\s+0\s+0/);
  assert.doesNotMatch(rules, /overflow-y: auto|text-overflow: ellipsis/, "the page scrolls, never the gallery; a page's name wraps");
  assert.match(rules, /\.fc-tabs \.cor-tab \{[^}]*overflow-wrap: anywhere/);
});

test("I94-5: the old step address: a step of an initiative opens the ficha at its page; a loose one does not", () => {
  const tablero = { initiatives: [{ key: "ABC-I9", tickets: [{ key: "ABC-I9-2" }] }], loose: [{ key: "ABC-7" }] };
  assert.equal(paso.pasoParent("ABC-I9-2", tablero), "ABC-I9");
  assert.equal(paso.pasoParent("ABC-7", tablero), null);
  assert.equal(paso.pasoParent("ABC-7", null), null);
  assert.equal(paso.pageFromSearch("?proyecto=x&ver=iniciativa%3AABC-I9&parte=paso%3AABC-I9-2"), "paso:ABC-I9-2");
  assert.equal(paso.pageFromSearch("?parte=historial"), "historial");
  assert.equal(paso.pageFromSearch("?parte=<script>"), null);
  assert.equal(paso.pageFromSearch(""), null);
});

test("I94-5: Historial folds machine notices unless asked; chips open the stop or the step", () => {
  const d = initiative(steps);
  const r = riel.rielOf(d, fmt);
  const lo = hist.historialOf(d, r, false, fmt);
  const all = hist.historialOf(d, r, true, fmt);
  assert.equal(all.total, 8);
  assert.equal(lo.rows.length, 6);
  assert.equal(lo.hidden, 2);
  assert.ok(lo.rows.every((x: Json) => !x.machine));
  assert.equal(all.rows.filter((x: Json) => x.machine).length, 2);
  assert.deepEqual(all.rows[0].chip, { label: "Paso 2", page: "paso:ABC-I9-2" });
  assert.equal(all.rows[0].text, "Entregó el paso 2 · PR #306");
  assert.deepEqual(all.rows[0].person, { name: "Taller", ini: "T", cls: "taller" });
  const pedido = all.rows.find((x: Json) => x.text === "Lo pediste.");
  assert.deepEqual(pedido.chip, { label: "Buzón", page: "buzon" });
  assert.deepEqual(pedido.person.ini, "Tú");
  assert.deepEqual(all.rows.find((x: Json) => x.text === "Escribió «Idea».").chip, { label: "Entendido", page: "entendido" }, "the stop whose doc it wrote");
  assert.deepEqual(all.rows.find((x: Json) => x.text === "Dijiste «Constrúyelo».").chip, { label: "Lista", page: "lista" });
  assert.equal(all.first, "08:24");
  // historyOf keeps its shape for Resumen.
  assert.equal(hist.historyOf(d).length, 8);
  assert.equal(hist.isMachine({ kind: "despertar", who: "po" }), true);
});

test("I94-5: Docs lists the stops' docs with who and version, then any other the trail names", () => {
  const docs = paso.docsOf(initiative(steps));
  // PLA-I106-2: a stage doc is named as its stage is on screen (stored «Research» reads «Investigación»); the stop is
  // only named when it says more than the doc's own name.
  assert.deepEqual(docs.map((x: Json) => [x.title, x.who, x.version, x.stop]), [["Idea", "PO", 1, "Entendido"], ["Investigación", "Research", 2, null], ["Diseño", "Artist", 3, null], ["Plan", "PO", 4, null], ["Notas", "PO", null, null]]);
  assert.equal(paso.docName("Research"), "Investigación");
  assert.equal(paso.docName(" design "), "Diseño");
  assert.equal(paso.docName("Notas de la reunión"), "Notas de la reunión");
});

// ---- the pages, rendered
const acts = new Proxy({ busy: null, decisions: { busy: null, errors: {}, decide: () => undefined, withActed: (d: Json[]) => d } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const proj: Json = { slug: "demo", title: "Demo", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (d: Json) => `/e/${d.id}`, pedir: "/pedir" };
const delivery = { id: "m-1", project: "demo", title: "Listo el paso 2", kind: "deliverable", ref: "ABC-I9-2", actions: ["aceptar", "cambios"], options: null, state: null, at: at(130), links: [{ kind: "ticket", ref: "ABC-I9-2", title: "x" }] };
function render(Page: any, page: string, o: { hint?: Json; probador?: Json | null; d?: Json; decisions?: Json[]; compact?: boolean } = {}) {
  const d = o.d ?? initiative(steps);
  const r = riel.rielOf(d, fmt);
  const qc = new QueryClient();
  const k = page.startsWith("paso:") ? page.slice(5) : null;
  if (k && o.probador !== undefined) qc.setQueryData(["probador", "demo", k], o.probador);
  const props = { p: proj, d, riel: r, page, go: () => undefined, hint: o.hint ?? {}, acts, decisions: o.decisions ?? [], links, now: T0, timeZone: "UTC", compact: !!o.compact, fmt, head: (t: string, extra: Json = {}) => h(frame.PageHead, { title: t, prev: null, next: null, go: () => undefined, ...extra }), legacy: { delivery: null, ahora: null, trail: null } };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(Page, props))));
}

test("I94-5: a step with photos: the gallery of the change and the owner's actions", () => {
  const fotos = { ...PROBADOR, mira: [mira("d1", "extras/quinielas", "Quinielas", "desktop", true), mira("d2", "extras/quinielas/globos", "Tarjeta", "desktop", true)] };
  const out = render(pasoPage.PasoPage, "paso:ABC-I9-2", { probador: fotos, decisions: [delivery] });
  assert.match(out, /Paso 2 de 4 · PR #306 · abierto · 50 min/);
  assert.match(out, /class="fi-ph-title">Paso número 2</);
  assert.match(out, /Listo cuando[\s\S]*Listo 2: aparece la tarjeta\.[\s\S]*Para probarlo[\s\S]*Abre Extras/);
  assert.match(out, /Dónde se fue el tiempo<span class="fs-count">50 min<\/span>[\s\S]*Taller construye · 32 min/);
  assert.match(out, /Fotos del cambio[\s\S]*data-vista="extras\/quinielas">Quinielas<[\s\S]*Tarjeta/);
  assert.match(out, /src="\/img\/d1\.png"/);
  assert.match(out, /data-control="paso-aceptar" data-action="aceptar"[\s\S]*Aceptar el paso/);
  assert.match(out, /data-control="paso-cambios">Pedir cambios/);
  assert.match(out, /data-control="paso-preguntar">Preguntar/);
  assert.match(out, /href="http:\/\/127\.0\.0\.1:4100\/extras\/quinielas"[^>]*data-control="paso-copia">Abrir la copia de prueba ↗/);
  assert.doesNotMatch(out, /ABC-I9-2<|data-lado|paso-antes/, "no step key, no before");
});

test("I94-5: the step's turn keeps its decision once answered: accepted or changes asked, never «sin entrega»", () => {
  assert.equal(paso.turnoOf("ABC-I9-2", [delivery]).state, "open");
  const acc = { ...delivery, actions: [], state: { action: "aceptar", at: at(140), result: {} } };
  const back = { ...delivery, actions: [], state: { action: "cambios", at: at(140), result: {} } };
  assert.equal(paso.turnoOf("ABC-I9-2", [acc]).state, "accepted");
  assert.equal(paso.turnoOf("ABC-I9-2", [back]).state, "changes");
  assert.equal(paso.turnoOf("ABC-I9-3", [acc]), null);
  const out = render(pasoPage.PasoPage, "paso:ABC-I9-2", { probador: PROBADOR, decisions: [acc] });
  assert.match(out, /data-paso-turno="accepted"[\s\S]*Aceptaste este paso\./);
  assert.doesNotMatch(out, /sin-entrega|ya no está abierta/);
  assert.match(render(pasoPage.PasoPage, "paso:ABC-I9-2", { probador: PROBADOR, decisions: [back] }), /data-paso-turno="changes"[\s\S]*Pediste cambios/);
});

test("I94-5: a step without photos says why; a step that does not wait has no actions", () => {
  const empty = { ...PROBADOR, vistas: [], muestra: null, entrega: null, toca_pantalla: false };
  const out = render(pasoPage.PasoPage, "paso:ABC-I9-1", { probador: empty });
  assert.match(out, /Sin fotos/);
  assert.match(out, /data-sin-fotos=""[\s\S]*Este paso no cambia ninguna pantalla[\s\S]*Plania lo verificó así: 28 categorías cargadas, pruebas en verde/);
  assert.doesNotMatch(out, /paso-aceptar|paso-preguntar|paso-cambios/);
  const todo = render(pasoPage.PasoPage, "paso:ABC-I9-4");
  assert.match(todo, /Cuando Taller entregue este paso/);
  assert.doesNotMatch(todo, /paso-aceptar/);
});

test("I94-5: Historial renders its switch and rows; hint.machines opens it on «Todo»", () => {
  const lo = render(histPage.HistorialPage, "historial");
  assert.match(lo, /aria-pressed="true"[^>]*data-control="historial-importa">Lo que importa/);
  assert.match(lo, /data-historial="importa" data-rows="6"/);
  assert.match(lo, /8 cosas pasaron · de 08:24 a ahora/);
  assert.match(lo, /2 avisos de máquinas ocultos/);
  assert.match(lo, /<time class="fh-time"[^>]*>10:34<\/time><b class="fh-av taller"[^>]*>T<\/b><span class="fh-who">Taller<\/span><span class="fh-what">Entregó el paso 2 · PR #306<\/span><button[^>]*data-control="historial-ir-paso:ABC-I9-2"><span class="fh-chip-in">Paso 2</);
  const all = render(histPage.HistorialPage, "historial", { hint: { machines: true } });
  assert.match(all, /data-historial="todo" data-rows="8"/);
  assert.match(all, /class="fh-row machine" data-machine=""/);
});

test("I94-5: Docs opens each doc in the full-page reader", () => {
  const out = render(pasoPage.DocsPage, "docs");
  assert.match(out, /5 docs · todos en Plania/);
  for (const id of ["doc-entendido", "doc-investigacion", "doc-diseno", "doc-plan", "doc-extra"]) assert.match(out, new RegExp(`href="/doc/${id}"`));
  assert.match(out, /Idea<\/b><span class="fh-doc-m">Entendido · PO · versión 1 · 08:27/);
  assert.match(out, /Investigación<\/b><span class="fh-doc-m">Research · versión 2 · 08:29/);
  assert.doesNotMatch(out, /fh-doc-t">(Research|Design)</, "PLA-I106-2: never the stored English title");
});

test("I94-5: the CSS is class-only, with this ticket's prefixes", () => {
  const css = readFileSync(new URL("../ui/src/ficha-paso.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/(^|[\s,>])(span|b|i|p|li|ul|ol|a|button|img|figure|div|h4|time)\s*[{,:]/m.test(css), "no bare element selector");
  // PLA-I106-2: and what the frame restyles inside itself (the shared question card), always under .fi.
  for (const sel of css.match(/^[^{}@]+(?=\{)/gm) ?? []) for (const one of sel.split(",")) assert.match(one.trim(), /^\.(fs|fh|fi )/, one);
});
