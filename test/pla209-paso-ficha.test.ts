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

// PLA-I106-5: the sheet's tabs are gone (no part «opens first»: what it must do, its checks and its evidence are all
// on the step's page), and a step of an initiative is placed by the initiative's own ficha. What an address can still
// ask for is one of the frame's pages.
test("PLA-209: the page an address opens: the step itself, its history or its PR and docs", async () => {
  const fu = await load("lib/ficha-suelto.ts");
  assert.deepEqual(fu.SUELTO_PAGES, ["paso", "historial", "docs"]);
  assert.equal(fu.sueltoPage(null), "paso");
  assert.equal(fu.sueltoPage("evidencia"), "paso", "an old tab's name opens the page that now holds it");
  assert.equal(fu.sueltoPage("historial"), "historial");
  assert.equal(pf.firstTab, undefined);
  assert.equal(pf.placeOf, undefined);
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

// PLA-I106-5: the step's sheet (its six-station strip, its tabs, the «Ahora» bar) became the ficha's frame: the same
// things, in the head, a rail on the left and cards on one page. A step of an initiative never reaches this view (it
// opens inside its initiative, PasoEnSuIniciativa), so what is drawn here is a loose step.
const loose = (e: any) => ({ ...project([]), tablero: { initiatives: [], loose: [{ ...tk("FIL-2", e), parent_key: null, phase: null }], loose_done: 0 } });

test("PLA-209 #1/#2: the step opens in the ficha frame with its rail, its checks and where it stands", () => {
  const out = draw(task({ parent_key: null }), loose(etapa("lista")));
  const order = ['class="fi fu-ficha"', "Pure helper to group rows", "Paso suelto", 'class="fi-rail fu-rail"', "Por hacer", 'class="fi-main"', "En el tablero", "Lista para empezar.", "Listo cuando", "Rows group by lender"];
  let at = -1;
  for (const s of order) {
    const i = out.indexOf(s, at + 1);
    assert.ok(i > at, `${s} comes after the one before it`);
    at = i;
  }
  assert.match(out, /<li class="fi-ri fu-ri two on" aria-current="step" data-station="por" data-icon="here">/);
  assert.match(out, /data-tone="calm"/);
  assert.match(out, /<span class="fs-count">1 de 2 comprobados<\/span>/, "the count the tab carried is on the card");
  assert.ok(!/role="tab"|data-control="paso-parte-/.test(out), "no tabs: every part is on the page or one click away in the rail");
  assert.ok(!out.includes("Historia · lo más reciente"), "the old step page is gone");
  assert.ok(!/Paso \d de/.test(out), "a loose step names no initiative");
});

test("PLA-209 #2: the owner's turn is amber, with the evidence on the page and the delivery to see", () => {
  const decisions = [{ id: "d1", state: null, actions: ["aceptar"], ref: "FIL-2", links: [], title: "Entrega" }];
  const out = draw(task({ status: "In review", parent_key: null }), loose(etapa("te_toca")), { decisions });
  assert.match(out, /class="fi fu-ficha"[^>]*data-tone="you"/);
  assert.match(out, /<span class="fi-chip big you" data-estado="you">/);
  assert.match(out, /data-station="toca" data-icon="you"/);
  assert.match(out, /pnpm test: 12 pass/, "the evidence needs no tab to be opened");
  assert.match(out, /data-control="paso-ver-entrega" href="\/e\/d1"[^>]*>Ver la entrega/);
  assert.match(out, /<span class="fi-ri-meta you">Tú<\/span>/);
});

test("PLA-209 #3: a closed step can be reopened from the head; an initiative opens in its own ficha", () => {
  const done = draw(task({ status: "Done", parent_key: null }), loose(etapa("hecho")));
  assert.match(done, /data-control="paso-reabrir-abrir">Reabrir/);
  assert.match(done, /data-tone="done"/);
  assert.match(done, /<li class="fi-ri fu-ri[^"]* on" aria-current="step" data-station="hecho" data-icon="ok">/);
  assert.ok(!/Paso \d de/.test(done), "a loose step names no initiative");
  const other = draw(task({ kind: "initiative" }), project([]), { other: () => h("div", { "data-other": true }) });
  assert.match(other, /data-other="true"/);
});

test("PLA-209: the old step page's styles are gone, and so are the sheet's (PLA-I106-5)", () => {
  const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
  assert.ok(!css.includes(".cor-paso { display: flex; gap: 40px; }"), "the old page's .cor-paso no longer collides with the thread's step segments");
  assert.ok(!css.includes(".cor-initcard"));
  assert.ok(!/cor-pf-|cor-pficha/.test(css), "the sheet's strip and tabs left with it");
  // The six stations are the rail's rows now, one under the other.
  assert.match(readFileSync(new URL("../ui/src/ficha-suelto.css", import.meta.url), "utf8"), /\.fi \.fu-road \{/);
  const page = readFileSync(new URL("../ui/src/pages/corriente.tsx", import.meta.url), "utf8");
  assert.match(page, /<PasoFicha /);
  assert.ok(!/<Paso /.test(page));
});
