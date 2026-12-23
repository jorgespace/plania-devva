// PLA-I120: Todos (/ceo). The rows, the paths, what is overdue, what landed today and the one count of what waits on the
// owner are pure (ui/src/lib/todos.ts); the page is rendered to HTML. Looks were checked in a browser at 1440 and 390.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/todos.ts");
const ui = await load("components/corriente/stream.tsx");
const toca = await load("components/corriente/tetoca.tsx");
const { placeBy } = await load("components/corriente/ancla.tsx");
const h = React.createElement;
const html = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, null, el)));

const NOW = Date.parse("2026-12-21T21:02:00Z");
const TZ = "America/Mexico_City";
type J = Record<string, any>;
const etapa = (e: string) => ({ etapa: e, qa: null, holder: null, live: false, since: null, ci: null, reason: null });
const tk = (key: string, e: string, over: J = {}) => ({ key, title: `Paso ${key}`, status: "x", phase: 1, parent_key: null, etapa: etapa(e), ...over });
const member = (agent: string, role: string, over: J = {}) => ({ agent, role, template: role, state: "idle", now: null, last: null, produced: null, waiting: null, ...over });
const project = (slug: string, over: J = {}) => ({
  slug, title: slug[0]!.toUpperCase() + slug.slice(1), paused: false, light: "ok", goal: "Una meta", usage: { used: 0 }, team: [], thread: { id: "t", unread: 0, last: null },
  plan: null, this_week: { done: 0, docs: 0, prs: 0, last_at: null }, next: null, work: { open: 5, in_progress: 1 }, ...over,
});
const decision = (id: string, slug: string, kind: string, ref: string | null = null, over: J = {}) => ({ id, project: slug, title: `Decisión ${id}`, kind, options: null, actions: kind === "question" ? ["responder"] : ["aceptar", "cambios"], state: null, at: "2026-12-21T19:27:00Z", ref, detail: null, ...over });
const pedido = (key: string, stop: string, state: string | null = null) => ({ key, title: `Ficha ${key}`, stop, state, question: null, at: "2026-12-21T10:00:00Z", guardada: false });
const idea = (key: string, stage: string) => ({ key, kind: "idea", title: `La idea ${key}`, status: "Open", stage, promoted_to: null });
const summary = (slug: string, over: J = {}) => ({ slug, title: slug, tasks: [], ...over });
const board = (loose: J[], initiatives: J[] = []) => ({ initiatives, loose, loose_done: 0 });
const todosOf = (projects: J[], over: J = {}, lang = "es") => lib.todosOf({ projects, summaries: undefined, decisions: [], companyPaused: false, now: NOW, timeZone: TZ, ...over }, lang);
const itemOf = (t: J, key: string) => [...t.active, ...t.paused].flatMap((r: J) => r.items).find((i: J) => i.id.endsWith(`:${key}`));

test("PLA-I120-1: a thing stands on its stage with the stages it went through and the ones it skipped", () => {
  const p = project("filmia", { tablero: board([tk("FIL-1", "construyendo"), tk("FIL-2", "lista")]) });
  const t = todosOf([p], { summaries: [summary("filmia", { tasks: [idea("FIL-IDEA9", "planning")], paths: [{ key: "FIL-IDEA9", idea: "FIL-IDEA9", skip: ["research"] }, { key: "FIL-1", idea: "FIL-IDEA3", skip: ["design"] }] })] });
  const nine = itemOf(t, "FIL-IDEA9");
  assert.deepEqual([nine.col, nine.done, nine.skipped, nine.idea], ["plan", ["idea", "diseno"], ["investigacion"], "FIL-IDEA9"]);
  const one = itemOf(t, "FIL-1");
  assert.deepEqual([one.col, one.done, one.skipped], ["construccion", ["idea", "investigacion", "plan", "lista"], ["diseno"]]);
  const two = itemOf(t, "FIL-2");
  assert.deepEqual([two.col, two.done, two.skipped], ["lista", [], []], "work with no idea claims no idea stages");
});

test("PLA-I120-1: overdue is a day behind his calendar, not the server's; done today is his day too", () => {
  assert.equal(lib.daysLate("2026-12-21", Date.parse("2026-12-22T03:00:00Z"), TZ), 0, "9 at night there is still the 21st");
  assert.equal(lib.daysLate("2026-12-18", NOW, TZ), 3);
  const p = project("filmia", { tablero: board([tk("FIL-2", "lista"), tk("FIL-3", "lista")]) });
  const t = todosOf([p], { summaries: [summary("filmia", { due: [{ key: "FIL-2", due_on: "2026-12-18" }, { key: "FIL-3", due_on: "2026-12-30" }], landed: [{ key: "FIL-8", title: "Hoy", at: "2026-12-21T06:30:00Z" }, { key: "FIL-7", title: "Ayer", at: "2026-12-21T05:30:00Z" }] })] });
  assert.deepEqual([itemOf(t, "FIL-2").kind, itemOf(t, "FIL-2").sub], ["late", "Venció hace 3 días"]);
  assert.equal(itemOf(t, "FIL-3").kind, "ready");
  assert.deepEqual(t.active[0].landed.map((x: J) => x.key), ["FIL-8"]);
});

test("PLA-I120-1: one count: decisions, things with none and missing goals, the same in the rows, the headline and Te toca", () => {
  const ps = [project("filmia", { pedidos: [pedido("FIL-IDEA9", "lista")] }), project("micasa", { goal: null, team: [member("po", "product-owner")] }), project("zigzag", { paused: true })];
  const ds = [decision("d1", "filmia", "question", "FIL-4"), decision("d2", "zigzag", "deliverable", "ZIG-2"), decision("d3", "filmia", "pr", null, { state: { action: "aceptar", at: "x", result: {} } })];
  const t = todosOf(ps, { decisions: ds });
  assert.equal(t.waiting, 4);
  assert.deepEqual(t.headline, { now: "Nadie trabaja ahora.", you: "Cuatro cosas te esperan.", why: null });
  assert.equal([...t.active, ...t.paused].flatMap((r: J) => r.items).filter((i: J) => i.kind === "you").length, 4);
  assert.deepEqual(t.things.map((x: J) => x.item.id), ["filmia:FIL-IDEA9"], "the goal has its own card in Te toca");
  const company = { projects: ps, brief: null };
  const page = html(h(toca.TeToca, { company, decisions: ds, focus: null, now: NOW, timeZone: TZ, acts: acts(), links: { entrega: () => "/e", publicar: () => "/p", project: () => "/x", consulta: () => "/c" }, onFocus: () => {}, askTo: "/a", onFijar: () => {}, things: t.things, actOf: () => "ACTO" }));
  assert.match(page, /data-tetoca="4"/);
  assert.match(page, /data-cosa="filmia:FIL-IDEA9"[^]*?Ficha FIL-IDEA9[^]*?ACTO/);
});

test("PLA-I120-1: all caught up, and who works", () => {
  assert.deepEqual(todosOf([project("filmia")]).headline, { now: "Todo al día.", you: null, why: "Nadie trabaja ahora y nada te espera." });
  assert.equal(todosOf([project("filmia")], {}, "en").headline.now, "All caught up.");
  const p = project("filmia", { team: [member("taller-filmia", "taller", { state: "running", now: { ticket: "FIL-1", title: "Pruebas", since: "2026-12-21T20:52:00Z" } })], tablero: board([tk("FIL-1", "construyendo", { etapa: { ...etapa("construyendo"), live: true } })]) });
  const t = todosOf([p]);
  assert.equal(t.headline.now, "Un agente trabajando.");
  const agents = t.active[0].items.filter((i: J) => i.kind === "agent");
  assert.equal(agents.length, 1, "the worker and its step are one card");
  assert.match(agents[0].sub, /^Taller · .*10 min/);
});

test("PLA-I120-2: with the company stopped nothing can be started, what he can answer still waits", () => {
  const p = project("filmia", { pedidos: [pedido("FIL-IDEA9", "lista")], tablero: board([tk("FIL-2", "lista")]) });
  const t = todosOf([p], { companyPaused: true, decisions: [decision("d1", "filmia", "question", "FIL-4")] });
  assert.equal(t.waiting, 1);
  assert.equal(itemOf(t, "FIL-IDEA9").kind, "wait");
  assert.equal(itemOf(t, "FIL-IDEA9").sub, "Lista: empieza al reanudar");
  assert.ok(t.active[0].items.every((i: J) => !i.start));
  assert.equal(t.headline.now, "La compañía está detenida.");
  const out = page(t, { stopped: { busy: false, onResume: () => {} } });
  assert.equal((out.match(/data-control="reanudar-compania"/g) ?? []).length, 1);
  assert.ok(!out.includes("data-start="));
});

test("PLA-I120-1: two things share a line when they do not touch; a busy row never hides what waits or is being worked on", () => {
  const item = (id: string, col: string, kind: string) => ({ id, col, kind, done: [], skipped: [] });
  assert.deepEqual(lib.linesOf([item("a", "idea", "you"), item("b", "lista", "ready"), item("c", "plan", "wait")]).map((l: J[]) => l.map((i) => i.id)), [["a", "b"], ["c"]]);
  const many = [item("a", "plan", "you"), item("b", "plan", "you"), item("c", "plan", "agent"), item("d", "plan", "ready"), item("e", "plan", "wait")];
  const cut = lib.cutLines(many, 2);
  assert.deepEqual([cut.lines.length, cut.hidden], [3, 2]);
});

function acts(calls: unknown[][] = []): J {
  const rec = (name: string) => (...a: unknown[]) => void calls.push([name, ...a]);
  return { decisions: { decide: rec("decide"), busy: null, errors: {}, prefill: {}, setPrefill: () => {} }, busy: null, failed: {}, start: rec("start"), pickNext: rec("next"), pedido: rec("pedido"), empezar: rec("empezar"), despertar: rec("despertar"), resend: rec("resend"), entregar: rec("entregar"), cerrar: rec("cerrar"), plan: rec("plan"), answerQuestion: rec("answer") };
}
const links = { project: (s: string) => `/p/${s}`, list: (s: string) => `/l/${s}`, thing: (s: string, i: J) => `/t/${i.id}`, open: (s: string, i: J) => `/o/${i.id}`, idea: (s: string, k: string) => `/i/${k}`, step: (s: string, k: string) => `/s/${k}`, reason: (_s: string, x: string) => x, toca: "/tt" };
function page(t: J, over: J = {}) {
  return html(h(ui.Stream, { todos: t, projects: [], now: NOW, timeZone: TZ, acts: acts(), links, pendLinks: {}, onResume: () => {}, onNew: () => {}, onGoal: () => {}, resuming: null, pedir: null, ...over }));
}

test("PLA-I120-2: the page draws the panel, one amber action per waiting thing, the path and the paused strip", () => {
  const ps = [project("filmia", { pedidos: [pedido("FIL-IDEA9", "lista")] }), project("workia"), project("zigzag", { paused: true })];
  const t = todosOf(ps, { decisions: [decision("d1", "filmia", "question", "FIL-4"), decision("d2", "zigzag", "deliverable", "ZIG-2")], summaries: [summary("filmia", { paths: [{ key: "FIL-IDEA9", idea: "FIL-IDEA9", skip: ["design"] }], landed: [{ key: "FIL-8", title: "Hoy", at: "2026-12-21T18:30:00Z" }] })] });
  const out = page(t);
  assert.match(out, /<h1 data-headline="true">Nadie trabaja ahora\. <a href="\/tt"[^>]*>Tres cosas te esperan\.<\/a><\/h1>/);
  for (const c of ["Idea", "Investigación", "Diseño", "Plan", "Lista", "Construcción", "Revisión"]) assert.ok(out.includes(`>${c}</span>`), c);
  const row = out.slice(out.indexOf('data-row="filmia"'), out.indexOf('data-row="workia"'));
  assert.equal((row.match(/class="tds-act"/g) ?? []).length, 2);
  assert.match(row, /data-act="construir"[^>]*>Constrúyelo</);
  assert.match(row, /aria-haspopup="dialog"[^>]*data-act="answer"[^>]*>Responder</);
  assert.match(row, /aria-label="Idea: ver lo que se hizo"[^>]*href="\/i\/FIL-IDEA9"/);
  assert.match(row, /role="img" aria-label="Diseño: se saltó"/);
  assert.match(row, /aria-label="Una cosa hecha hoy en Filmia"/);
  assert.match(out, /data-row="workia"[^]*?Nada en camino\. Pídele algo abajo\./);
  assert.match(out, /data-paused="zigzag"[^]*?>Revisar<[^]*?aria-label="Reanudar Zigzag"/);
  assert.ok(!/Plania|Hoy \/ Después/.test(out));
});

test("PLA-I120-2: one press runs today's call; a ready step starts exactly that step", () => {
  const calls: unknown[][] = [];
  const t = todosOf([project("filmia", { pedidos: [pedido("FIL-IDEA9", "lista")] })]);
  ui.runTodo("filmia", itemOf(t, "FIL-IDEA9"), acts(calls));
  assert.deepEqual(calls, [["pedido", "filmia", "FIL-IDEA9", "construir"]]);
  // A delivery is reviewed before it is accepted; a question is answered in place.
  const d = (kind: string) => lib.actOf(todosOf([project("filmia")], { decisions: [decision("d", "filmia", kind, "FIL-1")] }).active[0].items[0], "es");
  assert.deepEqual([d("deliverable"), d("question")], [{ kind: "open", word: "Revisar" }, { kind: "answer", word: "Responder" }]);
});

test("PLA-I120-3: the phone shows every waiting thing with its action, and the panel stays inside the window", () => {
  const t = todosOf([project("filmia", { pedidos: [pedido("FIL-IDEA9", "lista")] })], { decisions: [decision("d1", "filmia", "question", "FIL-4")] });
  const out = page(t);
  const row = out.slice(out.indexOf('data-mrow="filmia"'));
  assert.equal((row.match(/data-mitem=/g) ?? []).length, 2);
  const win = { width: 1440, height: 900 };
  assert.deepEqual(placeBy({ left: 600, right: 700, top: 200, bottom: 234 }, { width: 440, height: 300 }, win), { left: 260, top: 244 });
  assert.deepEqual(placeBy({ left: 20, right: 90, top: 800, bottom: 834 }, { width: 440, height: 300 }, win), { left: 16, top: 490 });
  const css = readFileSync(new URL("../ui/src/todos.css", import.meta.url), "utf8");
  assert.match(css, /prefers-reduced-motion: reduce/);
});
