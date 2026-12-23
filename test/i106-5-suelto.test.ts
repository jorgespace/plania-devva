// PLA-I106-5: the loose step opens in the ficha's frame. The pure part (lib/ficha-suelto.ts) and the view
// server-rendered with fake data. Sizes at 1440x800 and 1280x720, the states the demo lacks and every click are
// checked in a browser and reported on the ticket.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fu = await load("lib/ficha-suelto.ts");
const co = await load("lib/corriente.ts");
const view = await load("components/corriente/paso-ficha.tsx");
const { FICHA_SUELTO_WORDS } = await load("lib/ficha-suelto-words.ts");
const h = React.createElement;
const src = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");

const NOW = Date.parse("2026-11-30T12:00:00Z");
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const etapa = (e: string, extra: Record<string, unknown> = {}) => ({ etapa: e, qa: null, holder: null, live: false, since: null, ci: null, reason: null, ...extra });
const mv = (min: number, to: string) => ({ id: min, at: at(min), type: "task.status", actor: { agent: "taller-x" }, payload: { to } });
const born = (min: number, status = "Ready") => ({ id: 0, at: at(min), type: "task.created", actor: { agent: "owner" }, payload: { status } });
const fmt = (iso: string) => `@${iso.slice(11, 16)}`;

test("PLA-I106-5: the step's status over time comes from its own log, oldest first, with no repeats", () => {
  const log = [mv(10, "In review"), born(90), mv(60, "In progress"), mv(59, "In progress"), { id: 9, at: at(5), type: "task.comment", actor: null, payload: { to: "Done" } }];
  assert.deepEqual(
    fu.movesOf(log).map((m: any) => m.status),
    ["Ready", "In progress", "In review"],
  );
  assert.deepEqual(fu.movesOf(null), []);
});

test("PLA-I106-5: the rail is the step's road, lit up to where it stands, with the time it reached each station", () => {
  const log = [born(90), mv(60, "In progress"), mv(10, "In review")];
  const you = fu.recorridoOf(etapa("te_toca"), "you", log, NOW, fmt, "es");
  assert.deepEqual(
    you.map((s: any) => s.name),
    ["Por hacer", "Taller", "QA", "Revisión", "Te toca", "Hecho"],
  );
  assert.deepEqual(
    you.map((s: any) => s.icon),
    ["done", "done", "done", "done", "you", "todo"],
  );
  assert.deepEqual(
    you.map((s: any) => s.line),
    ["solid", "solid", "solid", "solid", "dash", "none"],
  );
  assert.equal(you[0].time, fmt(at(90)));
  assert.equal(you[1].time, fmt(at(60)));
  assert.equal(you[5].time, null, "a station ahead has no time");
  assert.ok(you[4].on && you[4].tone === "you");
  const live = fu.recorridoOf(etapa("construyendo", { live: true, holder: { agent: "taller-x", role: "taller" }, since: at(12) }), "live", log, NOW, fmt, "es");
  assert.equal(live[1].icon, "live");
  assert.equal(live[1].meta, "Taller · hace 12 min");
  const stuck = fu.recorridoOf(etapa("bloqueado"), "bad", [born(5, "Blocked")], NOW, fmt, "es");
  assert.equal(stuck[0].icon, "bad");
  assert.equal(stuck[0].meta, "Bloqueado");
  const idle = fu.recorridoOf(etapa("lista"), "calm", [born(5)], NOW, null, "es");
  assert.equal(idle[0].icon, "here", "where it stands with nobody on it is neither violet nor amber");
  assert.equal(idle[0].time, null, "no formatter, no time");
  const done = fu.recorridoOf(etapa("hecho"), "done", [born(90), mv(1, "Done")], NOW, fmt, "es");
  assert.equal(done[5].icon, "ok");
  assert.ok(done[5].on);
  assert.ok(done.slice(0, 5).every((s: any) => s.icon === "done"));
});

test("PLA-I106-5: the head's chip says whose turn it is", () => {
  assert.deepEqual(fu.sueltoHead({ tone: "you", label: "Te toca" }), { tone: "you", text: "Te toca" });
  assert.deepEqual(fu.sueltoHead({ tone: "done", label: "Hecho" }), { tone: "ok", text: "Hecho" });
});

test("PLA-I106-5: where the time went comes from the step's own moves, and says nothing when they do not tell", () => {
  const log = [born(100), mv(60, "In progress"), mv(30, "In review"), mv(20, "In progress"), mv(10, "Needs owner")];
  const t = fu.tiempoOf(log, log.length, NOW, "es");
  assert.equal(t.time, "1 h");
  assert.deepEqual(
    t.bars.map((b: any) => [b.tramo, b.text]),
    [
      ["construye", "40 min"],
      ["verifica", "10 min"],
      ["dueno", "10 min"],
    ],
  );
  assert.equal(Math.round(t.bars.reduce((a: number, b: any) => a + b.pct, 0)), 100);
  assert.equal(fu.tiempoOf([born(100)], 1, NOW, "es"), null, "never taken");
  assert.equal(fu.tiempoOf(log, 80, NOW, "es"), null, "its first moves are older than what the read keeps");
  assert.equal(fu.tiempoOf(null, 0, NOW, "es"), null);
  const blocked = fu.tiempoOf([born(100), mv(60, "In progress"), mv(30, "Blocked")], 3, NOW, "es");
  assert.equal(blocked.bars[1].tramo, "detenido");
  assert.equal(blocked.bars[1].label, FICHA_SUELTO_WORDS.es.timeBlocked);
});

const ticket = (over: Record<string, unknown> = {}) => ({
  key: "DEMO-7",
  kind: "ticket",
  title: "A bigger button on the podium",
  status: "In review",
  version: 4,
  parent_key: null,
  priority: "P1",
  scope: "Make the **button** bigger.",
  checks: [
    { n: 1, text: "The button is gold", done: true, waived: null },
    { n: 2, text: "It fits on a phone", done: false, waived: null },
    { n: 3, text: "It fits on a tablet", done: false, waived: { at: at(5), by: "owner", reason: "No tablet" } },
  ],
  results: [
    { id: "r1", kind: "test", verdict: "pass", cite: "unit tests: 12 pass", at: at(40) },
    { id: "r2", kind: "manual", verdict: "fail", cite: "the phone cuts it", at: at(20), stale_for_head: true },
  ],
  docs: [{ id: "d1", title: "Podium notes", version: 2, updated_at: at(30) }],
  log: [born(100), mv(60, "In progress"), mv(30, "In review")],
  log_total: 3,
  pr: { number: 44, url: "https://example.test/pull/44", state: "open" },
  branch: "work/demo-7",
  blocked_by: [],
  blocked_note: null,
  questions: [],
  muestra: null,
  ...over,
});

test("PLA-I106-5: the page is the initiative's step page, built from the ticket's own read", () => {
  const v = fu.sueltoPaso(ticket(), etapa("te_toca"), { tone: "you", label: "Te toca" }, { now: NOW, fmt, pasos: ["Open the podium", "Look at the button"], language: "es" });
  assert.equal(v.icon, "you");
  assert.equal(v.waits, true);
  assert.equal(v.eye, "Te toca · PR #44 · abierto · 1 h");
  assert.deepEqual(v.count, { done: 1, total: 3 });
  assert.deepEqual(v.listo[2], { text: "It fits on a tablet", done: false, waived: "" }, "a waived check is never drawn as checked; who waived it is the page's own line");
  assert.equal(v.probar, "1. Open the podium\n2. Look at the button");
  assert.equal(v.time, "1 h");
  assert.deepEqual(v.pr, { number: 44, url: "https://example.test/pull/44", state: "open" });
  assert.ok(!JSON.stringify(v).includes("work/demo-7"), "the branch is not shown");
  const bare = fu.sueltoPaso(ticket({ checks: [], pr: null, log: [born(5, "Ready")], log_total: 1, status: "Ready" }), etapa("lista"), { tone: "calm", label: "En el tablero" }, { now: NOW, language: "es" });
  assert.equal(bare.count, null);
  assert.equal(bare.eye, "En el tablero");
  assert.equal(bare.time, null);
  assert.deepEqual(bare.bars, []);
  assert.equal(bare.icon, "todo");
});

test("PLA-I106-5: evidence is every result, newest first, with its verdict", () => {
  const rows = fu.evidenciaOf(ticket().results as any[]);
  assert.deepEqual(
    rows.map((r: any) => [r.id, r.verdict, r.stale]),
    [
      ["r2", "fail", true],
      ["r1", "pass", false],
    ],
  );
  assert.equal(fu.evidenciaOf([{ id: "x", verdict: "info", cite: "c", at: at(1) }])[0].verdict, "warn");
});

test("PLA-I106-5: «En el tablero» says the status, the priority, who has it and what it waits on; a blocked step says why in one line", () => {
  const titleOf = (k: string) => (k === "DEMO-3" ? "The key for the screen" : null);
  const t = { status: "Blocked", priority: "P2", blocked_note: " Ask the venue ", blocked_by: [{ type: "task", satisfied: false, task: "DEMO-3", status: "In progress" }, { type: "task", satisfied: true, task: "DEMO-1", status: "Done" }, { type: "human_action", satisfied: false, text: "Buy the cable" }] };
  const rows = fu.tableroOf(t, null, titleOf, fmt, "es");
  assert.deepEqual(
    rows.map((r: any) => r.id),
    ["estado", "prioridad", "quien", "espera", "nota"],
  );
  assert.equal(rows[2].value, FICHA_SUELTO_WORDS.es.nadie);
  assert.match(rows[3].value, /The key for the screen/);
  assert.match(rows[3].value, / · Buy the cable$/);
  assert.ok(!rows[3].value.includes("DEMO-3"), "another step is named by its title, not its key");
  assert.ok(!rows[3].value.includes("DEMO-1"), "what is already met is not listed");
  assert.equal(rows[4].value, "Ask the venue");
  assert.equal(fu.bloqueoLine("Missing the key", rows, "es"), "Missing the key.");
  assert.equal(fu.bloqueoLine(null, rows, "es"), `${rows[3].value}.`);
  assert.equal(fu.bloqueoLine("", [], "es"), FICHA_SUELTO_WORDS.es.blockedBare);
  const free = fu.tableroOf({ status: "Ready", priority: null, blocked_note: null }, "Taller", titleOf, null, "es");
  assert.deepEqual(
    free.map((r: any) => [r.id, r.value]),
    [
      ["estado", "Lista para empezar"],
      ["quien", "Taller"],
    ],
  );
});

test("PLA-I106-5: the arrows go to the rows before and after this one in the list", () => {
  const rows = [{ key: "A" }, { key: "B" }, { key: "C" }];
  assert.deepEqual(fu.vecinos(rows, "B"), { prev: { key: "A" }, next: { key: "C" } });
  assert.deepEqual(fu.vecinos(rows, "A"), { prev: null, next: { key: "B" } });
  assert.deepEqual(fu.vecinos(rows, "Z"), { prev: null, next: null });
  assert.equal(fu.sueltoPage("historial"), "historial");
  assert.equal(fu.sueltoPage("docs"), "docs");
  assert.equal(fu.sueltoPage("tiempo"), "paso");
  assert.equal(fu.sueltoPage(null), "paso");
});

const project = (e: any) => ({ slug: "demo", title: "Demo", team: [], orders: [], paused: false, tablero: { initiatives: [], loose: [{ key: "DEMO-7", title: "A bigger button on the podium", status: "In review", phase: null, parent_key: null, etapa: e }], loose_done: 0 } });
const links = { iniciativa: (k: string) => `/ini/${k}`, entrega: (d: any) => `/e/${d.id}`, doc: (id: string) => `/d/${id}` };
const draw = (t: any, p: any, extra: Record<string, unknown> = {}) => {
  const qc = new QueryClient();
  qc.setQueryData(["task", p.slug, t.key], t);
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(view.PasoFicha, { p, k: t.key, now: NOW, timeZone: "UTC", links, onClose: () => {}, ...extra }))));
};
const inOrder = (out: string, order: string[]) => {
  let i = -1;
  for (const s of order) {
    const j = out.indexOf(s, i + 1);
    assert.ok(j > i, `${s} comes after the one before it`);
    i = j;
  }
};

test("PLA-I106-5: the loose step is drawn in the frame: head, rail, then the cards, with everything the old sheet held", () => {
  const out = draw(ticket(), project(etapa("en_revision")), { vecinos: { prev: "/row/a", next: null } });
  assert.doesNotMatch(out, /class="fi-crew"/);
  inOrder(out, [
    'class="fi fu-ficha"',
    'class="fi-head"',
    '<h2 class="fi-title">A bigger button on the podium</h2>',
    'data-kind="suelto">Paso suelto<',
    '<span class="fi-key">DEMO-7</span>',
    // PLA-365: the close is an ✕ whose tooltip names Esc.
    'title="Cerrar esta ventana (Esc)" aria-keyshortcuts="Escape" data-control="ficha-cerrar"',
    'class="fi-rail fu-rail"',
    'data-control="ficha-parada-paso"',
    "El recorrido del paso",
    'data-station="por"',
    'data-station="hecho"',
    'data-control="ficha-parada-historial"',
    'data-control="ficha-parada-docs"',
    'class="fi-main"',
    'class="fi-ph"',
    'data-control="ficha-anterior"',
    "Qué pide",
    "<strong>button</strong>",
    "Listo cuando",
    "1 de 3 comprobados",
    "It fits on a tablet",
    "data-waived-by",
    "Para probarlo",
    "Dónde se fue el tiempo",
    "Evidencia",
    'data-control="paso-pr"',
    "PR #44",
    "the phone cuts it",
    "unit tests: 12 pass",
    "En el tablero",
    "Prioridad",
    "P1",
  ]);
  assert.match(out, /<a class="fi-btn sq" aria-label="Anterior en la lista"[^>]*data-control="ficha-anterior" href="\/row\/a"/);
  assert.match(out, /<button type="button" class="fi-btn sq" disabled="" aria-label="Siguiente en la lista"/);
  assert.match(out, /<li class="fi-ri fu-ri[^"]* on" aria-current="step" data-station="rev"/);
  assert.match(out, /href="https:\/\/example\.test\/pull\/44" target="_blank" rel="noreferrer" data-control="paso-pr"/);
  assert.ok(!out.includes("work/demo-7"), "no branch name on the screen");
  assert.ok(!/cor-pf-|cor-pficha|role="tab"/.test(out), "the old sheet and its tabs are gone");
  assert.ok(!/data-control="paso-dile"|data-eximir/.test(out), "read without the building's writes, nothing is offered that could not be done");
});

test("PLA-I106-5: a blocked step says why in one line at the top, and a done one can be reopened from the head", () => {
  const blocked = draw(ticket({ status: "Blocked", results: [], pr: null }), project(etapa("bloqueado", { reason: "Missing the key" })));
  inOrder(blocked, ['class="fi-ph"', "data-bloqueo", "Missing the key.", "Qué pide"]);
  assert.match(blocked, /data-tone="bad"/);
  assert.match(blocked, /<i class="fi-ic fu-ic bad"/);
  const done = draw(ticket({ status: "Done" }), project(etapa("hecho")));
  assert.match(done, /data-control="paso-reabrir-abrir">Reabrir/);
  assert.match(done, /data-estado="ok"/);
  assert.ok(!done.includes("data-bloqueo"));
});

test("PLA-I106-5: a read that is on its way, and another kind under the same address", () => {
  const qc = new QueryClient();
  const loading = renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(view.PasoFicha, { p: project(etapa("lista")), k: "DEMO-7", now: NOW, links, onClose: () => {} }))));
  assert.match(loading, /class="fi-state"[^>]*role="status" aria-busy="true"/);
  const other = draw(ticket({ kind: "initiative" }), project(etapa("lista")), { other: () => h("div", { "data-other": true }) });
  assert.match(other, /data-other="true"/);
});

test("PLA-I106-5: the frame's wiring: one address kind more, the old sheet's styles gone, sizes from the frame's tokens", () => {
  const page = src("pages/corriente.tsx");
  assert.match(page, /<PasoFicha /);
  assert.match(page, /vecinos=\{/);
  const view = src("components/corriente/paso-ficha.tsx");
  for (const c of ["ficha-cerrar", "ficha-reintentar", "paso-dile", "paso-reabrir-abrir", "ficha-parada-historial", "ficha-parada-docs", "ficha-parada-paso", "ficha-paradas-fold"]) assert.ok(view.includes(`data-control="${c}"`), c);
  assert.match(view, /useEscCloses\(onClose\)/);
  const cards = src("components/corriente/ficha-suelto.tsx");
  for (const c of ["paso-eximir", "paso-pr", "paso-doc", "paso-pensarlo", "paso-ver-entrega"]) assert.ok(cards.includes(`data-control="${c}"`), c);
  for (const f of ["corriente.css", "gasto.css", "ficha-suelto.css"]) assert.ok(!/cor-pf-|cor-pficha/.test(src(f)), `${f} holds no rule of the old sheet`);
  const css = src("ficha-suelto.css");
  assert.ok(!/!important/.test(css));
  assert.ok(!/border-left:\s*[2-9]px/.test(css), "no stripe on a card's left edge");
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.match(m[1]!, /var\(--fi-t-|inherit/, `font-size ${m[1]} comes from the frame's tokens`);
  assert.match(src("index.css"), /@import "\.\/ficha-suelto\.css";/);
  assert.equal(co.verParam({ kind: "paso", key: "DEMO-7" }), "paso:DEMO-7");
});

test("PLA-I106-5: every word in both languages, and none names a ticket, a branch or the machinery", () => {
  const flat = (o: Record<string, unknown>): string[] => Object.values(o).flatMap((v) => (typeof v === "string" ? [v] : typeof v === "function" ? [String((v as (...a: unknown[]) => unknown)("x", "y"))] : v && typeof v === "object" ? flat(v as Record<string, unknown>) : []));
  assert.deepEqual(Object.keys(FICHA_SUELTO_WORDS.es).sort(), Object.keys(FICHA_SUELTO_WORDS.en).sort());
  for (const s of flat(FICHA_SUELTO_WORDS.es)) assert.doesNotMatch(s, /sandbox|\bgate\b|corrida|\brama\b|ticket|[A-Z]{2,}-\d/i, s);
});
