// PLA-209: a step opens in the ficha's frame, like a pedido, an idea and an initiative. The pure part (lib/paso-ficha.ts)
// and the view server-rendered with fake data. Sizes at 1440x800 and 1280x720 and axe are checked in a browser and
// recorded as Plania results.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const pf = await load("lib/paso-ficha.ts");
const view = await load("components/corriente/paso-ficha.tsx");
const h = React.createElement;

const NOW = Date.parse("2026-11-30T12:12:00Z");
const SINCE = "2026-11-30T12:00:00Z";
const taller = { agent: "taller-x", role: "taller" };
const etapa = (e: string, extra: Record<string, unknown> = {}) => ({ etapa: e, qa: null, holder: null, live: false, since: null, ci: null, reason: null, ...extra });

test("PLA-209: the tone says whose turn it is", () => {
  assert.equal(pf.toneOf(etapa("te_toca")), "you");
  assert.equal(pf.toneOf(etapa("construyendo", { live: true, holder: taller })), "live");
  assert.equal(pf.toneOf(etapa("construyendo")), "calm", "a stage with nobody on it is not violet");
  assert.equal(pf.toneOf(etapa("en_qa", { qa: "running" })), "live");
  assert.equal(pf.toneOf(etapa("en_qa", { qa: "queued" })), "calm");
  assert.equal(pf.toneOf(etapa("bloqueado")), "bad");
  assert.equal(pf.toneOf(etapa("sin_dueno")), "bad");
  assert.equal(pf.toneOf(etapa("publicado")), "done");
  assert.equal(pf.toneOf(etapa("lista")), "calm");
  assert.equal(pf.toneOf(null, "Won't do"), "done");
});

test("PLA-209: the stage comes from the board, else from the status", () => {
  const board = etapa("en_qa", { qa: "running" });
  assert.equal(pf.etapaOf(board, "In progress"), board);
  assert.equal(pf.etapaOf(null, "Done").etapa, "hecho");
  assert.equal(pf.etapaOf(null, "Ready").etapa, "lista");
  assert.equal(pf.etapaOf(null, undefined), null);
});

test("PLA-209: the rail lights the stations up to where the step is", () => {
  const live = pf.stationsView(etapa("en_qa", { qa: "running", live: true, holder: { agent: "qa-x", role: "qa" }, since: SINCE }), NOW, "es");
  assert.equal(live.at, 2);
  assert.deepEqual(
    live.cells.map((c: any) => c.state),
    ["done", "done", "here", "todo", "todo", "todo"],
  );
  assert.equal(live.cells[2].who, "QA · hace 12 min");
  assert.equal(live.cells[0].name, "Por hacer");
  const lista = pf.stationsView(etapa("lista"), NOW, "es");
  assert.equal(lista.at, 0);
  assert.equal(lista.cells[0].who, "Lista para empezar");
  const done = pf.stationsView(etapa("publicado"), NOW, "es");
  assert.equal(done.at, 5);
  assert.ok(done.cells.every((c: any) => c.state === "done"), "a finished step has every station done");
  assert.equal(done.cells[5].who, "Publicado");
  assert.equal(pf.stationsView(null, NOW, "es").at, 0);
});

test("PLA-209: «Ahora» says where it stands in one sentence", () => {
  const you = pf.ahoraOf(etapa("te_toca"), { status: "In review", delivery: true, now: NOW }, "es");
  assert.deepEqual([you.tone, you.label, you.text], ["you", "Te toca", "Su entrega te espera: mírala y apruébala o devuélvela."]);
  assert.equal(pf.ahoraOf(etapa("te_toca", { reason: "Pregunta abierta" }), { delivery: false, now: NOW }, "es").detail, "Pregunta abierta");
  const live = pf.ahoraOf(etapa("construyendo", { live: true, holder: taller, since: SINCE }), { delivery: false, now: NOW }, "es");
  assert.deepEqual([live.tone, live.label, live.text], ["live", "Trabajando", "Taller lo trabaja; empezó hace 12 min."]);
  const lista = pf.ahoraOf(etapa("lista"), { status: "Ready", delivery: false, now: NOW }, "es");
  assert.deepEqual([lista.tone, lista.label, lista.text, lista.detail], ["calm", "En el tablero", "Lista para empezar.", "Nadie lo trabaja ahora."]);
  assert.equal(pf.ahoraOf(etapa("integrado"), { delivery: false, now: NOW }, "es").text, "Ya está integrado. Falta publicarlo.");
  assert.equal(pf.ahoraOf(etapa("bloqueado", { reason: "Espera a FIL-2" }), { delivery: false, now: NOW }, "es").detail, "Espera a FIL-2");
  assert.equal(pf.ahoraOf(null, { status: "Won't do", delivery: false, now: NOW }, "es").text, "Se descartó.");
  assert.equal(pf.ahoraOf(etapa("lista"), { delivery: false, now: NOW }, "en").label, "On the board");
});

test("PLA-209: the part that opens first, and the step's place in its initiative", () => {
  assert.equal(pf.firstTab(etapa("te_toca"), { checks: [1], results: [1] }), "evidencia");
  assert.equal(pf.firstTab(etapa("te_toca"), { checks: [1], results: [] }), "hecho");
  assert.equal(pf.firstTab(etapa("lista"), { checks: [1], results: [1] }), "hecho");
  assert.equal(pf.firstTab(etapa("lista"), { checks: [], results: [] }), "pide");
  const ini = { tickets: [{ key: "A-1" }, { key: "A-2" }, { key: "A-3" }] };
  assert.deepEqual(pf.placeOf("A-2", ini), { n: 2, total: 3 });
  assert.equal(pf.placeOf("A-9", ini), null);
  assert.equal(pf.placeOf("A-2", null), null);
});

const task = (over: Record<string, unknown> = {}) => ({
  key: "FIL-2",
  kind: "ticket",
  title: "Pure helper to group rows",
  status: "Ready",
  version: 3,
  parent_key: "FIL-I1",
  scope: "Group the **rows**.",
  checks: [
    { n: 1, text: "Rows group by lender", done: true, waived: null },
    { n: 2, text: "Tested", done: false, waived: null },
  ],
  results: [{ id: "r1", kind: "test", verdict: "pass", cite: "pnpm test: 12 pass", at: "2026-11-30T11:00:00Z" }],
  docs: [],
  log: [{ id: 1, at: "2026-11-30T10:00:00Z", type: "task.status", actor: { agent: "owner" }, payload: { to: "Ready" } }],
  log_total: 1,
  pr: null,
  branch: null,
  questions: [],
  ...over,
});
const project = (tickets: any[]) => ({
  slug: "filmia",
  title: "Filmia",
  team: [],
  orders: [],
  paused: false,
  tablero: { initiatives: [{ key: "FIL-I1", title: "Agrupar", status: "Active", done: 0, total: tickets.length, tickets }], loose: [], loose_done: 0 },
});
const links = { iniciativa: (k: string) => `/ini/${k}`, entrega: (d: any) => `/e/${d.id}`, doc: (id: string) => `/d/${id}` };
const draw = (t: any, p: any, extra: Record<string, unknown> = {}) => {
  const qc = new QueryClient();
  qc.setQueryData(["task", p.slug, t.key], t);
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(view.PasoFicha, { p, k: t.key, now: NOW, links, onClose: () => {}, ...extra }))));
};
const tk = (key: string, e: any) => ({ key, title: `Paso ${key}`, status: "Ready", phase: 1, parent_key: "FIL-I1", etapa: e });

test("PLA-209 #1/#2: the step opens in the ficha frame with its place, its rail and «Ahora»", () => {
  const p = project([tk("FIL-1", etapa("hecho")), tk("FIL-2", etapa("lista")), tk("FIL-3", etapa("despues"))]);
  const out = draw(task(), p);
  // PLA-I82-8: the head names the initiative by its title and no longer shows the step's key.
  const order = ['class="cor-ficha cor-pficha', "Paso 2 de 3 de", 'href="/ini/FIL-I1"', "Pure helper to group rows", "cor-pf-rail", "Por hacer", "Hecho cuando", "cor-pf-panel", "Rows group by lender", "cor-ficha-ahora calm", "En el tablero", "Lista para empezar."];
  let at = -1;
  for (const s of order) {
    const i = out.indexOf(s, at + 1);
    assert.ok(i > at, `${s} comes after the one before it`);
    at = i;
  }
  assert.match(out, /<li class="cor-pf-st here" aria-current="step" data-station="por">/);
  assert.match(out, /aria-selected="true"[^>]*data-control="paso-parte-hecho"/, "a step with checks opens on Hecho cuando");
  assert.match(out, /data-control="paso-parte-hecho">Hecho cuando<span class="cor-pf-count">1 de 2<\/span>/);
  assert.ok(!out.includes("Historia · lo más reciente"), "the old step page is gone");
});

test("PLA-209 #2: the owner's turn is amber and opens on the evidence, with the delivery to see", () => {
  const p = project([tk("FIL-2", etapa("te_toca"))]);
  const decisions = [{ id: "d1", state: null, actions: ["aceptar"], ref: "FIL-2", links: [], title: "Entrega" }];
  const out = draw(task({ status: "In review" }), p, { decisions });
  assert.match(out, /class="cor-ficha cor-pficha you"/);
  assert.match(out, /cor-ficha-ahora you/);
  assert.match(out, /aria-selected="true"[^>]*data-control="paso-parte-evidencia"/);
  assert.match(out, /pnpm test: 12 pass/);
  assert.match(out, /data-control="paso-ver-entrega" href="\/e\/d1"[^>]*>Ver la entrega/);
  assert.match(out, /<span class="cor-ficha-who amber">Tú<\/span>/);
});

test("PLA-209 #3: a closed step can be reopened from the head; an initiative opens in its own ficha", () => {
  const p = project([]);
  const done = draw(task({ status: "Done", parent_key: null }), p);
  assert.match(done, /data-control="paso-reabrir-abrir">Reabrir/);
  assert.match(done, /class="cor-ficha-ahora done"/);
  assert.match(done, /<li class="cor-pf-st done" aria-current="step" data-station="hecho">/);
  assert.ok(!/Paso \d de/.test(done), "a loose step names no initiative");
  const other = draw(task({ kind: "initiative" }), p, { other: () => h("div", { "data-other": true }) });
  assert.match(other, /data-other="true"/);
});

test("PLA-209: the old step page's styles are gone and the rail has its own", () => {
  const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
  assert.ok(!css.includes(".cor-paso { display: flex; gap: 40px; }"), "the old page's .cor-paso no longer collides with the thread's step segments");
  assert.ok(!css.includes(".cor-initcard"));
  assert.match(css, /\.cor-pf-stations \{[^}]*grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);/);
  const page = readFileSync(new URL("../ui/src/pages/corriente.tsx", import.meta.url), "utf8");
  assert.match(page, /<PasoFicha /);
  assert.ok(!/<Paso /.test(page));
});
