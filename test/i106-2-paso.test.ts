// PLA-I106-2: a step's page and an agent's question read in full. The pure parts (lib/ficha-paso.ts) and the pages
// rendered with react-dom/server from seeded reads: the step's own checks with their count, «Para probarlo» as numbered
// steps, no photos as one line with the step's actions, photos beside the text, a step that is no longer there, the
// question card inside the frame (a named link, what answering sets off) and the question on the initiative itself in
// the page's flow. Sizes, wrapping and the sticky photos are measured in the real browser (.demo/pw/i106-2-fotos.mts).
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
const i18n = await load("lib/i18n.ts");
const riel = await load("lib/ficha-riel.ts");
const paso = await load("lib/ficha-paso.ts");
const frame = await load("components/corriente/ficha-riel.tsx");
const pasoPage = await load("components/corriente/ficha-paso.tsx");
const pend = await load("components/corriente/pendiente.tsx");
const aqui = await load("components/corriente/aqui.tsx");
const WORDS = { paso: await load("lib/ficha-paso-words.ts"), gasto: await load("lib/gasto.ts"), pend: await load("lib/pendiente-words.ts") };
const h = React.createElement;
i18n.setLanguageForTests?.("es");
const src = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const T0 = Date.parse("2026-12-07T08:24:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const fmt = (iso: string) => new Date(iso).toISOString().slice(11, 16);
const st = (n: number, etapa: string | null, status = "In progress", pr: number | null = null) => ({ key: `ABC-I9-${n}`, title: `Paso número ${n}`, status, phase: n, etapa, pr: pr ? { number: pr, state: "open", url: "u" } : null });
const TRY = ["Abre Extras y mira la tarjeta.", "Abre Extras. Toca la tarjeta nueva. ¿Se abre la quiniela? Entonces está bien.", "", ""];
const initiative = (steps: Json[]): Json => ({
  key: "ABC-IDEA3",
  kind: "idea",
  title: "Quiniela",
  stop: "lista",
  state: "quieta",
  stops: STOPS.map((s, i) => ({ stop: s, state: "done", by: "product-owner", at: at(i), delivered: true, doc: null, seen: true, answer: null })),
  plan: { steps: steps.map((_, i) => ({ title: `p${i + 1}`, done_when: `En Extras aparece la tarjeta ${i + 1} con su nombre.`, try_it: TRY[i] ?? "", work_type: "code" })), risks: [], size: null },
  trail: [],
  built: { key: "ABC-I9", title: "Quiniela", status: "Active", version: 1, done: 0, total: steps.length, can_close: false, steps, prs: [], published_at: null, evidence: [], tiempo: { start: at(28), end: null, ms: 0, before_ms: 0, totals: {}, open: true, steps: [] }, activity: [] },
});
const steps = [st(1, "hecho", "Done", 301), st(2, "te_toca", "In review", 306), st(3, "construyendo"), st(4, "despues", "Backlog")];
const CHECKS = [
  { n: 1, text: "La tarjeta abre la quiniela", done: true },
  { n: 2, text: "El nombre cabe en dos líneas (ver https://example.test/pull/306)", done: false },
  { n: 3, text: "Funciona sin conexión", done: false, waived: { reason: "no hay modo sin conexión todavía" } },
];
const NONE = { key: "ABC-I9-2", muestra: null, state: null, vistas: [], entrega: null, preguntas: [], toca_pantalla: false };
// PLA-I109-3: a step's photos are its builder's look photos, one per page and size.
const WITH = { ...NONE, mira: [{ id: "q1", key: "extras/quinielas", label: "Quinielas del mundial, con el nombre completo de cada grupo", path: "/extras/quinielas", viewport: "desktop", image_url: "/img/q1.png", commit: "5a4db0c", dirty: false, taken_at: at(120), current: true, part: null, width: 1440, height: 900 }] };

const acts = new Proxy({ busy: null, decisions: { busy: null, errors: {}, decide: () => undefined, withActed: (d: Json[]) => d } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const proj: Json = { slug: "demo", title: "Demo", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (d: Json) => `/e/${d.id}`, pedir: "/pedir" };
const delivery = { id: "m-1", project: "demo", title: "Listo el paso 2", kind: "deliverable", ref: "ABC-I9-2", actions: ["aceptar", "cambios"], options: null, state: null, at: at(130), links: [{ kind: "ticket", ref: "ABC-I9-2", title: "x" }] };
const question = (over: Json = {}): Json => ({
  id: "q-1", project: "demo", kind: "question", ref: "ABC-I9-2", state: null, at: at(131), detail: null, links: [], actions: ["elegir", "responder", "descartar"],
  title: "Los cambios ya están subidos (https://example.test/pr/306), pero no pude medirlos.",
  body: "Los cambios ya están subidos (https://example.test/pr/306), pero no pude medirlos. ¿Aceptas las fotos de la muestra como prueba?",
  options: [{ n: 1, label: "Acepto las fotos de la muestra como prueba", recommended: true }, { n: 2, label: "Que alguien las mida antes en el navegador", recommended: false }],
  asker: { agent: "taller-demo", role: "taller" },
  ...over,
});
function render(page: string, o: { probador?: Json | null; task?: Json; decisions?: Json[]; d?: Json } = {}) {
  const d = o.d ?? initiative(steps);
  const r = riel.rielOf(d, fmt);
  const qc = new QueryClient();
  const k = page.startsWith("paso:") ? page.slice(5) : null;
  if (k && o.probador !== undefined) qc.setQueryData(["probador", "demo", k], o.probador);
  if (k && o.task) qc.setQueryData(["task", "demo", k], o.task);
  const props = { p: proj, d, riel: r, page, go: () => undefined, hint: {}, acts, decisions: o.decisions ?? [], links, now: T0, timeZone: "UTC", compact: false, fmt, head: (t: string, extra: Json = {}) => h(frame.PageHead, { title: t, prev: null, next: null, go: () => undefined, ...extra }), legacy: { delivery: null, ahora: null, trail: null } };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(pasoPage.PasoPage, props))));
}

test("PLA-I106-2: «Listo cuando» is the step's own checks, each with its state and a count; the plan's text when it has none", () => {
  const d = initiative(steps);
  const r = riel.rielOf(d, fmt);
  const v = paso.pasoOf(d, r, "ABC-I9-2", CHECKS);
  assert.deepEqual(v.listo.map((x: Json) => [x.text.slice(0, 12), x.done, x.waived]), [["La tarjeta a", true, undefined], ["El nombre ca", false, undefined], ["Funciona sin", false, "no hay modo sin conexión todavía"]]);
  assert.deepEqual(v.count, { done: 1, total: 3 }, "a waived check is not proved");
  const bare = paso.pasoOf(d, r, "ABC-I9-2", []);
  assert.deepEqual(bare.listo, [{ text: "En Extras aparece la tarjeta 2 con su nombre.", done: null }]);
  assert.equal(bare.count, null);
  assert.equal(paso.pasoOf(d, r, "ABC-I9-2", null).count, null, "not read yet: the plan's text stands in");

  const out = render("paso:ABC-I9-2", { probador: NONE, task: { checks: CHECKS } });
  assert.match(out, /Listo cuando<span class="fs-count">1 de 3 comprobados<\/span>/);
  assert.equal(out.match(/class="fs-check[ "]/g)?.length, 3);
  assert.match(out, /class="fs-check done"[^>]*><i class="fs-tick" aria-hidden="true"><\/i><span class="fs-check-t">La tarjeta abre la quiniela<\/span>/);
  assert.match(out, /class="fs-check waived"[\s\S]*Sin comprobar: no hay modo sin conexión todavía/);
  assert.doesNotMatch(out, /En Extras aparece la tarjeta 2/, "the plan's paragraph gives way to the checks");
  // An address inside a check is a named link.
  assert.match(out, /\(ver <a class="cor-inline fi-link" href="https:\/\/example\.test\/pull\/306" target="_blank" rel="noreferrer" data-enlace="pr">PR #306 ↗<\/a>\)/);
  assert.doesNotMatch(out, />[^<]*https:\/\/example\.test[^<]*</, "the raw address is never text on the page");
  const plan = render("paso:ABC-I9-2", { probador: NONE, task: { checks: [] } });
  assert.match(plan, /Listo cuando<\/h4><p class="fs-text">En Extras aparece la tarjeta 2 con su nombre\.<\/p>/);
  assert.doesNotMatch(plan, /fs-count">\d+ de/);
  assert.match(render("paso:ABC-I9-2", { probador: NONE, task: { checks: [CHECKS[0]] } }), /1 de 1 comprobado</);
});

test("PLA-I106-2: «Para probarlo» with several sentences is a numbered list; one sentence stays a paragraph", () => {
  const many = render("paso:ABC-I9-2", { probador: NONE });
  assert.match(many, /<ol class="fs-steps" data-pasos="4"><li class="fs-step"><span class="fs-step-t">Abre Extras\.<\/span><\/li><li class="fs-step"><span class="fs-step-t">Toca la tarjeta nueva\.<\/span>/);
  const one = render("paso:ABC-I9-1", { probador: null });
  assert.match(one, /Para probarlo<\/h4><p class="fs-text">Abre Extras y mira la tarjeta\.<\/p>/);
  assert.doesNotMatch(one, /fs-steps/);
  assert.match(render("paso:ABC-I9-3", { probador: null }), /Para probarlo<\/h4><p class="fs-muted">El plan no dice cómo probarlo\.<\/p>/);
  // The sample's ways to try it (one per line, numbered) read as steps too.
  assert.match(render("paso:ABC-I9-3", { probador: { ...NONE, key: "ABC-I9-3", muestra: { frase: "x", vistas: [], pasos: ["Abre la mesa", "Mira arriba"] } } }), /data-pasos="2"><li class="fs-step"><span class="fs-step-t">Abre la mesa<\/span>/);
});

test("PLA-I106-2: no photos is one line with the step's actions, and time sits beside spend", () => {
  const out = render("paso:ABC-I9-2", { probador: NONE, decisions: [delivery] });
  assert.match(out, /<div class="fs nofotos" /);
  assert.match(out, /<section class="fs-card fs-fotos strip"[^>]*data-fotos="0"><div class="fs-fh"><h4 class="fs-ft">Sin fotos<\/h4><\/div><div class="fs-none" data-sin-fotos="">/);
  assert.match(out, /fs-fotos strip[\s\S]*Este paso no cambia ninguna pantalla[\s\S]*Plania lo verificó con sus pruebas\.[\s\S]*data-control="paso-aceptar"[\s\S]*data-control="paso-cambios"[\s\S]*data-control="paso-preguntar"[\s\S]*data-control="paso-copia-encender"/);
  assert.match(out, /<div class="fs-duo"><section class="fs-card fs-time">[\s\S]*<section class="fs-card gs-card"/);
  assert.ok(out.indexOf("fs-duo") < out.indexOf("fs-fotos strip"), "the line comes after the text cards");
  // A step not started says so in the same line, with nothing to press.
  const todo = render("paso:ABC-I9-4");
  assert.match(todo, /<div class="fs nofotos" [\s\S]*fs-fotos strip[\s\S]*Cuando Taller entregue este paso/);
  assert.doesNotMatch(todo, /paso-aceptar|paso-preguntar/);
});

test("PLA-I106-2: with photos the text and the photos sit side by side (PLA-I109-3: the photos are the change's gallery)", () => {
  const out = render("paso:ABC-I9-2", { probador: WITH, decisions: [delivery] });
  assert.match(out, /<div class="fs" /);
  assert.match(out, /<section class="fs-card fs-fotos"[^>]*data-fotos="1">/);
  assert.match(out, /<section class="fc compact" aria-label="Fotos del cambio" data-fotos-cambio="1">/);
  assert.match(out, /src="\/img\/q1\.png"/);
  assert.match(out, /data-control="fotos-grande"[\s\S]*data-control="paso-aceptar"/, "the photo, then the owner's actions");
  assert.doesNotMatch(out, /paso-antes|paso-despues/);
  const css = src("ficha-paso.css");
  const fs = css.slice(css.indexOf("/* ---- the step page"), css.indexOf("/* ---- Historial"));
  assert.doesNotMatch(fs, /overflow-y: auto|overflow: auto|text-overflow: ellipsis|-webkit-line-clamp/, "nothing on the step page scrolls in a box or is cut");
  assert.match(fs, /\.fs-fotos \{[^}]*position: sticky; top: var\(--fs-top/);
  assert.match(fs, /\.fs-b \{ height: var\(--fi-h-lg\)/);
  assert.match(fs, /\.fs-link \{[^}]*min-height: var\(--fi-h\)/);
  assert.match(fs, /\.fs-tick \{[^}]*width: 16px; height: 16px/);
  assert.match(fs, /\.fs-duo \{ display: grid; grid-template-columns: repeat\(auto-fit, minmax\(200px, 1fr\)\)/);
  assert.doesNotMatch(fs, /:has\(/, "the no-photos layout is a class, not :has()");
  assert.doesNotMatch(fs, /border-left: [2-9]px|border-left: 1\dpx/, "no coloured stripe on a card's left edge");
});

test("PLA-I106-2: a step the initiative no longer has says so, with the way back", () => {
  const out = render("paso:ABC-I9-99");
  assert.match(out, /class="fi-ph-title">Este paso ya no está</);
  assert.match(out, /data-paso-ausente[\s\S]*Ya no forma parte de esta iniciativa[\s\S]*<button type="button" class="fs-b" data-control="paso-volver-resumen">Volver a Resumen<\/button>/);
  assert.doesNotMatch(out, /ABC-I9-99/, "no step key on screen");
  assert.match(src("components/corriente/ficha.tsx"), /riel\.order\.includes\(ui\.page\) \|\| pasoKey\(ui\.page\) \? ui\.page : "resumen"/, "the frame keeps a gone step's page open");
});

test("PLA-I106-2: a question inside the frame: a named link, whole options, what answering sets off", () => {
  const html = (el: React.ReactElement, at = "/") => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: [at] }, el)));
  const pl = { entrega: () => "/e", publicar: () => "/p", project: () => "/x" };
  const inFrame = html(h(pend.Pendiente, { d: question(), p: proj, acts, links: pl, big: true, here: true, frame: true }));
  assert.match(inFrame, /<h3 class="cor-pend-title">Los cambios ya están subidos \(<a class="cor-inline fi-link" href="https:\/\/example\.test\/pr\/306" target="_blank" rel="noreferrer" data-enlace="pr">PR #306 ↗<\/a>\), pero no pude medirlos\. ¿Aceptas las fotos de la muestra como prueba\?<\/h3>/);
  assert.doesNotMatch(inFrame, />[^<]*https?:\/\/[^<]*</, "no raw address");
  assert.match(inFrame, /data-option="1"[^>]*>Acepto las fotos de la muestra como prueba<small>sugerida<\/small><\/button>/);
  assert.match(inFrame, /data-action="descartar"[\s\S]*<span class="cor-pend-hint" data-al-responder="true">Al responder, Taller sigue con el trabajo\.<\/span>/);
  assert.match(html(h(pend.Pendiente, { d: question({ asker: null }), p: proj, acts, links: pl, big: true, here: true, frame: true })), /Al responder, el equipo sigue con el trabajo\./);
  // Everywhere else the card is as it was: the text as written, no hint.
  const outside = html(h(pend.Pendiente, { d: question(), p: proj, acts, links: pl, big: true, here: true }));
  assert.match(outside, /<h2 class="cor-pend-title">Los cambios ya están subidos \(https:\/\/example\.test\/pr\/306\), pero/);
  assert.doesNotMatch(outside, /cor-pend-hint|fi-link/);
  // The step's page asks inside the frame.
  assert.match(render("paso:ABC-I9-2", { probador: NONE, decisions: [question()] }), /class="cor-aqui"[\s\S]*PR #306 ↗[\s\S]*Al responder, Taller sigue con el trabajo\./);
  // The frame's rules for the card are all under .fi; the base card is untouched.
  const css = src("ficha-paso.css");
  const mine = css.slice(css.indexOf("/* ---- PLA-I106-2: an agent's question inside the ficha's frame"));
  assert.ok(mine.length > 400);
  for (const sel of mine.replace(/\/\*[\s\S]*?\*\//g, "").match(/^\s*[^{}@\s][^{}@]*(?=\{)/gm) ?? []) for (const one of sel.split(",")) assert.match(one.trim(), /^\.fi /, one);
  assert.match(mine, /\.fi \.cor-aqui \{[^}]*max-height: none; overflow: visible/);
  assert.match(mine, /\.fi \.cor-aqui \.cor-pend\.big \.cor-pend-title \{ max-width: 82ch; font-size: var\(--fi-t-lead\); line-height: 1\.5/);
  assert.match(mine, /\.fi \.cor-aqui \.cor-opt \{ min-height: var\(--fi-h-lg\); height: auto;[^}]*white-space: normal; text-align: left/);
  assert.match(mine, /\.fi \.cor-aqui \.cor-btn \{ min-height: var\(--fi-h-lg\)/);
});

test("PLA-I106-2: a question on the initiative itself is part of the page: open, in the flow, nothing floating", () => {
  const html = (el: React.ReactElement, at = "/") => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: [at] }, el)));
  const q = question({ id: "q-9", ref: "ABC-I9" });
  const out = html(h(aqui.AquiTira, { p: proj, k: "ABC-I9", decisions: [q], acts }));
  assert.match(out, /<div class="fi-aqui open" data-aqui-tira="ABC-I9"><div class="fi-aqui-bar">[\s\S]*Te espera aquí[\s\S]*<button type="button" class="fi-aqui-btn" aria-expanded="true" data-control="ficha-aqui-responder">Ocultar<\/button><\/div><section class="cor-aqui"/);
  assert.match(out, /PR #306 ↗[\s\S]*Al responder, Taller sigue con el trabajo\./, "inside the frame: named link and hint");
  assert.doesNotMatch(out, /fi-aqui-pop|role="dialog"/);
  assert.equal(html(h(aqui.AquiTira, { p: proj, k: "ABC-I9", decisions: [], acts })), "");
  // A delivery is not asked here (the step's page has its own row), and a skipped question is not shown twice.
  assert.equal(html(h(aqui.AquiTira, { p: proj, k: "ABC-I9", decisions: [{ ...delivery, ref: "ABC-I9" }], acts })), "");
  assert.equal(html(h(aqui.AquiTira, { p: proj, k: "ABC-I9", decisions: [q], acts, skip: ["q-9"] })), "");
  const css = src("ficha-iniciativa.css");
  assert.doesNotMatch(css, /fi-aqui-pop/);
  assert.match(css, /\.fi-main > \.fi-ph \{ order: -2; \}\n\.fi-aqui \{ order: -1;/, "drawn right under the page's head");
  assert.doesNotMatch(css.slice(css.indexOf(".fi-aqui {"), css.indexOf(".fi-body {")), /position: absolute|overflow: auto|max-height/);
  assert.match(src("components/corriente/ficha.tsx"), /const aqui = <AquiTira [\s\S]*\{body\(\)\}[\s\S]{0,400}\{aqui\}/, "the frame draws it inside the page");
});

test("PLA-I106-2: the words: plain Spanish, both languages, no run jargon in what is new", () => {
  const w = WORDS.paso.FICHA_PASO_WORDS;
  assert.deepEqual(Object.keys(w.es).sort(), Object.keys(w.en).sort());
  assert.equal(w.es.comprobados(0, 3), "0 de 3 comprobados");
  assert.equal(w.es.comprobados(1, 1), "1 de 1 comprobado");
  assert.deepEqual(w.es.docNames, { idea: "Idea", research: "Investigación", design: "Diseño", plan: "Plan" });
  const g = WORDS.gasto.GASTO_WORDS;
  assert.equal(g.es.open, "Ver el detalle");
  assert.equal(g.es.close, "Ocultar el detalle");
  const p = WORDS.pend.PENDIENTE_WORDS;
  assert.deepEqual(Object.keys(p.es).sort(), Object.keys(p.en).sort());
  for (const text of [w.es.yaNoEsta, w.es.yaNoEstaWhy, w.es.volverResumen, g.es.open, g.es.close, p.es.afterAnswer("Taller"), p.es.afterAnswer(null)]) assert.doesNotMatch(text, /corrida|sandbox|gate|\b[A-Z]{2,5}-I?\d+\b/i, text);
  // The control that opens the spend's detail is a 32px target.
  assert.match(src("gasto.css"), /\.gs-open \{[^}]*min-height: 32px/);
});
