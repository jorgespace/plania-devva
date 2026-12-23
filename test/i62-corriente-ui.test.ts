// PLA-I62: La corriente (/corriente, later /ceo). Server-rendered with react-dom/server and the pure address model
// called directly. The clicks, measures (1440x800 with the app bar, no scroll), axe and reduced motion run in the
// real-browser pass on the demo server and are recorded as Plania results.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/corriente.ts");
const parts = await load("components/corriente/parts.tsx");
const header = await load("components/corriente/header.tsx");
const piezas = await load("components/corriente/piezas.tsx");
const h = React.createElement;
const html = (el: React.ReactElement, at = "/corriente") => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: [at] }, el)));
const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");

test("I62-1: the address round-trips views, projects, tabs and what a tab has open", () => {
  // PLA-I81-1: with no t the door is the Panel (a project's entry).
  assert.deepEqual(lib.atOf(""), { view: "corriente", slug: null, tab: "panel", ver: null });
  assert.equal(lib.atOf("?v=tetoca").view, "tetoca");
  assert.equal(lib.atOf("?v=nada").view, "corriente");
  // PLA-I64-7: an old tab's address lands on its new place (the list, or Archivo).
  const at = lib.atOf("?proyecto=filmia&t=tablero&ver=paso:FIL-42");
  assert.deepEqual(at, { view: "corriente", slug: "filmia", tab: "todo", ver: { kind: "paso", key: "FIL-42" } });
  assert.equal(lib.searchOf(at), "?proyecto=filmia&ver=paso%3AFIL-42");
  // A ver without a tab opens its own place.
  assert.equal(lib.atOf("?proyecto=filmia&ver=pr:12").tab, "camino"); // PLA-I68-2
  assert.equal(lib.atOf("?proyecto=filmia&ver=miembro:taller-filmia").tab, "equipo");
  for (const v of [{ kind: "pr", n: 7 }, { kind: "doc", id: "x" }, { kind: "maq", what: "base" }, { kind: "tabla", name: "users" }, { kind: "entrega", id: "d1" }])
    assert.deepEqual(lib.verOf(lib.verParam(v)), v);
  assert.equal(lib.verOf("pr:abc"), null);
  assert.equal(lib.verOf("nada:1"), null);
  assert.equal(lib.searchOf({ view: "corriente" }), "");
  assert.equal(lib.hrefOf({ slug: "micasa" }), "/ceo?proyecto=micasa");
});

test("I62-1: a part not drawn yet links to its place in the building with the right parameters", () => {
  assert.equal(lib.legacyHref({}), "/ceo");
  // PLA-379: the Asistente page is gone; its address opens Pedir.
  assert.equal(lib.atOf("?v=asistente").view, "pedir");
  assert.equal(lib.legacyHref({ slug: "filmia", tab: "todo" }), "/ceo?piso=filmia");
  assert.equal(lib.legacyHref({ slug: "filmia", ver: { kind: "paso", key: "FIL-42" } }), "/ceo?piso=filmia&f=step%3AFIL-42");
  assert.equal(lib.legacyHref({ slug: "filmia", ver: { kind: "entrega", id: "d1" } }), "/ceo?piso=filmia&decision=d1");
  assert.equal(lib.legacyHref({ slug: "filmia", tab: "maquinas" }), "/ceo?piso=filmia&nivel=maquinas");
  assert.equal(lib.legacyHref({ slug: "filmia", ver: { kind: "maq", what: "base" } }), "/ceo?piso=filmia&nivel=maquinas&f=maq%3Abase");
});

test("I62-1: words, counts and the clock", () => {
  assert.equal(lib.seatName("product-owner"), "PO");
  assert.equal(lib.seatName("taller"), "Taller");
  assert.equal(lib.countWords(3, "agente trabajando", "agentes trabajando"), "Tres agentes trabajando");
  assert.equal(lib.countWords(1, "entrega te espera", "entregas te esperan", true), "Una entrega te espera");
  assert.equal(lib.countWords(14, "x", "pasos"), "14 pasos");
  assert.equal(lib.thousands(1140), "1,140");
  assert.match(lib.clockLine(Date.parse("2026-11-17T21:06:00Z"), "America/Mexico_City"), /^MAR 17 NOV · 15:06$/);
  assert.equal(lib.hueOf("filmia"), lib.hueOf("filmia"));
});

test("I62-1: the pieces: 44px buttons, one primary, Pedir secondary, the three lights, the logo", () => {
  const out = html(h(piezas.Piezas));
  assert.match(out, /class="cor-btn primary"[^>]*>Aceptar</);
  assert.match(out, /class="cor-btn secondary"[^>]*>Ver las fotos</);
  assert.match(out, /class="cor-btn quiet"[^>]*>Pedir ajuste</);
  assert.match(out, /aria-pressed="true" class="cor-opt"/);
  for (const c of ["cor-dot", "cor-agent", "cor-you", "cor-flowline", "cor-logo"]) assert.match(out, new RegExp(`class="([^"]* )?${c}[ "]`), c);
  assert.equal((out.match(/cor-btn primary/g) ?? []).length, 1);
  const head = html(h(header.Head, { view: "corriente", waiting: 2, now: Date.parse("2026-11-17T21:06:00Z") }));
  // PLA-I81-1: the view of every project is «Proyectos»; «Panel» is each project's entry.
  assert.match(head, /aria-current="page"[^>]*>Todos</);
  // PLA-I120-2: what waits is the count on «Te toca»; the header repeats no page name, no pill and no Pedir.
  assert.match(head, /data-place="tetoca"[^>]*>Te toca<span class="cor-count amber">2<\/span>/);
  assert.ok(!/te esperan|Pedir|>Proyectos</.test(head), "nothing said twice");
  assert.match(head, /href="\/machine"[^>]*>Plomería</);
  assert.ok(!/Plania/.test(head), "the interface never says Plania");
  const none = html(h(header.Head, { view: "tetoca", waiting: 0, now: 0 }));
  assert.ok(!none.includes("cor-count"));
  assert.match(html(h(parts.NotYet, { what: "Te toca", to: "/ceo?edificio" })), /href="\/ceo\?edificio"/);
});

test("I62-1: the tokens are scoped under .cor, buttons are 44px with radius 10, and reduced motion stops every animation", () => {
  assert.match(css, /\.cor \{[^}]*--cor-bg: #050507/);
  assert.match(css, /\.cor-btn \{[^}]*min-height: 44px;[^}]*border-radius: 10px/);
  assert.match(css, /\.cor-opt \{[^}]*min-height: 44px;[^}]*border-radius: 10px/);
  assert.ok(!/border-radius: 999px/.test(css), "no pills");
  // PLA-I70-30: Camino's own sheet is held to the same house look.
  assert.ok(!/border-radius: 999px/.test(readFileSync(new URL("../ui/src/camino.css", import.meta.url), "utf8")), "no pills in camino.css");
  assert.ok(!/Bricolage|Instrument Serif/.test(css));
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const c of ["cor-agent", "cor-you", "cor-live", "cor-aura"]) assert.ok(reduced.includes(c), c);
  // Nothing global is redefined.
  assert.ok(!/^:root|^\.dark \{|^body/m.test(css));
});

// ---- PLA-I62-2: the stream
const stream = await load("lib/corriente-stream.ts");
const member = (agent: string, role: string, state = "idle", now: { ticket: string | null; title?: string } | null = null) => ({ agent, role, template: role, state, now: now ? { ...now, since: "2026-11-17T20:00:00Z" } : null, last: null, produced: null, waiting: null });
const etapa = (e: string) => ({ etapa: e, qa: null, holder: null, live: false, since: null, ci: null, reason: null });
const tk = (key: string, e: string) => ({ key, title: `Paso ${key}`, status: "x", phase: 1, parent_key: "FIL-I1", etapa: etapa(e) });
const project = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  title: slug[0]!.toUpperCase() + slug.slice(1),
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: { title: "x", key: `${slug.slice(0, 3).toUpperCase()}-42`, owner: "taller", due: null },
  work: { open: 5, in_progress: 1 },
  ...over,
});
const decision = (id: string, projectSlug: string, kind: string, ref: string | null = null) => ({ id, project: projectSlug, title: `Decisión ${id}`, kind, options: null, actions: kind === "release" ? [] : ["aceptar", "cambios"], state: null, at: "2026-11-17T20:00:00Z", ref, detail: null });
const summary = (slug: string, tasks: Record<string, unknown>[]) => ({ slug, title: slug, tasks });
const idea = (key: string, stage: string, over: Record<string, unknown> = {}) => ({ key, kind: "idea", title: key, status: "Open", stage, promoted_to: null, ...over });
const ticket = (key: string, status: string) => ({ key, kind: "ticket", title: key, status });

test("I62-2: ideas by stage, pasos by their board stage, agents on what they work on, te toca where it is about", () => {
  const p = project("filmia", {
    team: [member("taller-filmia", "taller", "running", { ticket: "FIL-42", title: "Pruebas de subida" }), member("po-filmia", "product-owner")],
    tablero: { initiatives: [{ key: "FIL-I1", title: "x", status: "Active", done: 1, total: 5, tickets: [tk("FIL-40", "lista"), tk("FIL-41", "en_espera"), tk("FIL-42", "construyendo"), tk("FIL-35", "te_toca"), tk("FIL-30", "integrado"), tk("FIL-20", "hecho"), tk("FIL-21", "despues")] }], loose: [], loose_done: 0 },
  });
  const s = summary("filmia", [idea("FIL-IDEA1", "idea"), idea("FIL-IDEA2", "research"), idea("FIL-IDEA3", "design"), idea("FIL-IDEA4", "planning"), idea("FIL-IDEA5", "idea", { promoted_to: "FIL-I1" }), idea("FIL-IDEA6", "idea", { status: "Done" })]);
  const l = stream.laneOf(p, s, [decision("d1", "filmia", "deliverable", "FIL-35"), decision("d2", "filmia", "question", "FIL-IDEA2"), decision("d3", "micasa", "deliverable", "MIC-3")]);
  assert.deepEqual(stream.COLUMNS.map((c: string) => l.cells[c].length), [1, 1, 1, 1, 2, 1, 2]);
  assert.equal(l.cells.lista.find((w: { key: string }) => w.key === "FIL-41").grey, true, "a paso waiting on a teammate is grey");
  assert.equal(l.cells.revision.find((w: { key: string }) => w.key === "FIL-30").grey, true, "waiting for publication is grey");
  assert.deepEqual(l.agents, [{ agent: "taller-filmia", seat: "Taller", key: "FIL-42", doing: "Pruebas de subida", col: "construccion", activity: null }]);
  assert.deepEqual(l.you.map((y: { col: string; verb: string }) => [y.col, y.verb]), [["revision", "Aceptar FIL-35"], ["investigacion", "Responder"]]);
  assert.equal(l.pace, "live");
  assert.equal(l.next, "FIL-42");
});

test("PLA-I88-8: Compañía's lane says what Taller is doing when the step's stage carries it", () => {
  const building = { ...tk("FIL-42", "construyendo"), etapa: { ...etapa("construyendo"), doing: { doing: "tests", attempt: 2 } } };
  const p = project("filmia", {
    team: [member("taller-filmia", "taller", "running", { ticket: "FIL-42", title: "Pruebas de subida" })],
    tablero: { initiatives: [{ key: "FIL-I1", title: "x", status: "Active", done: 0, total: 1, tickets: [building] }], loose: [], loose_done: 0 },
  });
  const l = stream.laneOf(p, summary("filmia", []), [], false, "es");
  assert.equal(l.agents[0].activity, "Corriendo las pruebas (2.º intento)");
  assert.equal(stream.laneOf(p, summary("filmia", []), [], false, "en").agents[0].activity, "Running the tests (attempt 2)");
});

test("I62-2: with no board the status places the pasos; a paused project is off with no agents; why nobody works", () => {
  const s = summary("micasa", [ticket("MIC-1", "Ready"), ticket("MIC-2", "In progress"), ticket("MIC-3", "In review"), ticket("MIC-4", "Done"), ticket("MIC-5", "Backlog")]);
  const l = stream.laneOf(project("micasa"), s, []);
  assert.deepEqual(["lista", "construccion", "revision"].map((c) => l.cells[c].length), [1, 1, 1]);
  const off = stream.laneOf(project("zigzag", { paused: true, team: [member("t", "taller", "running", { ticket: null })] }), s, []);
  assert.equal(off.paused, true);
  assert.equal(off.pace, "off");
  assert.equal(off.agents.length, 0);
  const quiet = stream.laneOf(project("workia", { light: "quiet", light_reason: { text: "Nadie tiene un paso listo.", action: { label: "Arma el plan", href: "#plan" } } }), s, []);
  assert.equal(quiet.pace, "still");
  assert.equal(quiet.idle.text, "Nadie tiene un paso listo.");
  // The company stopped: nobody is drawn working.
  assert.equal(stream.laneOf(project("filmia", { team: [member("t", "taller", "running", { ticket: null })] }), s, [], true).agents.length, 0);
});

test("I62-2: the headline counts the agents and what waits; the three totals come from the per-project counts", () => {
  const lanes = [{ agents: [1, 2], you: [] }, { agents: [3], you: [] }] as never[];
  assert.deepEqual(stream.headlineOf(lanes, [decision("a", "f", "deliverable"), decision("b", "m", "pr")], false), { now: "Tres agentes trabajando.", you: "Dos entregas te esperan." });
  assert.deepEqual(stream.headlineOf([], [decision("a", "f", "question")], false), { now: "Nadie trabaja ahora.", you: "Una cosa te espera." });
  assert.equal(stream.headlineOf(lanes, [], true).now, "La compañía está detenida.");
  assert.equal(stream.headlineOf(lanes, [], false).you, null);
  const t = stream.totalsOf([project("a"), project("b")], [summary("a", [ticket("A-1", "In review"), ticket("A-2", "Done"), ticket("A-3", "Released"), idea("A-IDEA1", "idea")]), summary("b", [ticket("B-1", "Merged"), ticket("B-2", "In review")])]);
  assert.deepEqual(t, { revision: 2, open: 10, done: 3 });
  // Lanes stay by name; paused last.
  const order = stream.lanesOf([project("zigzag", { paused: true }), project("workia"), project("filmia")], [], []).map((l: { slug: string }) => l.slug);
  assert.deepEqual(order, ["filmia", "workia", "zigzag"]);
});

// ---- PLA-I62-3: the project view
const strip = await load("components/corriente/strip.tsx");
const page = await load("pages/corriente.tsx");
const fakeActs = () => {
  const calls: unknown[][] = [];
  const rec = (name: string) => (...a: unknown[]) => void calls.push([name, ...a]);
  return {
    calls,
    acts: { refresh: () => {}, decisions: { decide: rec("decide"), withActed: (d: unknown[]) => d, busy: null, errors: {}, prefill: {}, setPrefill: () => {} }, busy: null, stopRun: rec("stopRun"), resumeRun: rec("resumeRun"), start: rec("start"), plan: rec("plan"), autoAccept: rec("auto"), autoInvisible: rec("autoInv"), resend: rec("resend"), closeRequest: rec("close"), cancelOrder: rec("cancel"), pickNext: rec("next"), note: rec("note"), resume: rec("resume"), pause: rec("pause") },
  };
};
const ahoraLinks = { entrega: (d: { id: string }) => `/e/${d.id}`, tetoca: () => "/tt", paso: (k: string) => `/paso/${k}`, tablero: "/tablero", equipo: "/equipo", miembro: (a: string) => `/m/${a}`, publicar: "/pub", pagina: "/p/filmia", hash: () => "/hash" };

test("I62-3, I64-7, I3-2: Esc steps out one level at a time; one bar: the switcher keeps the door, the doors, not the tabs", () => {
  assert.deepEqual(page.escFrom(lib.atOf("?proyecto=filmia&t=tablero&ver=paso:FIL-1")), { slug: "filmia", tab: "todo" });
  // PLA-135: Archivo is gone; its address lands on the list. PLA-I81-1: the list is a door now: it steps back to the
  // Panel, and the Panel to the stream.
  assert.deepEqual(page.escFrom(lib.atOf("?proyecto=filmia&t=archivo")), { slug: "filmia" });
  assert.deepEqual(page.escFrom(lib.atOf("?proyecto=filmia&t=todo")), { slug: "filmia" });
  assert.deepEqual(page.escFrom(lib.atOf("?proyecto=filmia&t=ajustes")), { slug: "filmia" });
  assert.deepEqual(page.escFrom(lib.atOf("?proyecto=filmia&t=motores")), { slug: "filmia", tab: "equipo" });
  assert.deepEqual(page.escFrom(lib.atOf("?proyecto=filmia")), { view: "corriente" });
  assert.deepEqual(page.escFrom(lib.atOf("?v=tetoca")), { view: "corriente" });
  const lanes = [stream.laneOf(project("filmia", { team: [member("t", "taller", "running", { ticket: null })] }), undefined, [decision("d", "filmia", "deliverable")]), stream.laneOf(project("micasa"), undefined, [])];
  const base = { slug: "filmia", title: "Filmia", lanes, href: (t: string) => `/t/${t}`, projectHref: (s: string) => `/c?proyecto=${s}&t=ajustes`, back: "/c", pedirTo: "/pedir", pauseHref: "/pausar" };
  // PLA-I3-2: the strip's chips, each with its mini stream. PLA-129: the bar has no project menu any more.
  const out = html(h(strip.ProjectBar, { ...base, tab: "ajustes", paused: false }));
  assert.match(out, /aria-current="page"[^>]*href="\/c\?proyecto=filmia&amp;t=ajustes"|href="\/c\?proyecto=filmia&amp;t=ajustes"[^>]*aria-current="page"/);
  assert.match(out, /href="\/c\?proyecto=micasa&amp;t=ajustes"/);
  assert.match(out, /class="t yo"/);
  assert.match(out, /class="t ag"/);
  // PLA-I3-6: no Pedir in the bar; the bar at the foot is the only one.
  assert.ok(!out.includes("data-pedir") && !/>Pedir</.test(out), "no Pedir in the bar");
  assert.equal((out.match(/class="cor-topbar"/g) ?? []).length, 1, "one bar");
  const bar = html(h(strip.ProjectBar, { ...base, tab: "motores", team: "4 LIBRES", paused: false }));
  // PLA-129: the project's name is a link to its home (PLA-I81-1: the Panel), not a menu.
  assert.ok(!bar.includes("data-switcher") && !bar.includes("aria-haspopup"), "no project menu");
  assert.match(bar, /<a class="cor-switch-btn" data-control="abrir-panel" href="\/t\/panel"[^>]*><span class="cor-ellipsis">Filmia<\/span><\/a>/);
  // PLA-I3-2: the strip on top is back: one chip per project, the open one marked, each a link to the same door.
  assert.match(bar, /data-strip/);
  assert.match(bar, /data-chip="micasa"/);
  assert.match(bar, /href="\/c\?proyecto=micasa&amp;t=ajustes"/);
  assert.match(bar, /aria-current="page"[^>]*data-chip="filmia"/);
  assert.ok(bar.indexOf("data-strip") < bar.indexOf('class="cor-topbar"'), "the strip sits above the bar");
  for (const t of ["Todo", "Equipo", "Máquinas", "Ajustes", "Pausar"]) assert.ok(bar.includes(`>${t}<`) || bar.includes(`>${t}<span`), t);
  for (const t of ["Ahora", "Pedidos", "Tablero", "Ideas", "Diseño", "PRs", "Docs", "Archivo", "Motores", "Borrar"]) assert.ok(!bar.includes(`>${t}<`), `no ${t} in the bar`);
  assert.match(bar, /aria-current="page"[^>]*>Equipo/, "Motores opens from Equipo");
  assert.match(bar, /data-estado="marcha"[^>]*>.*En marcha/);
  // Paused, the bar shows the state and (PLA-I77-6) Reanudar when it is given; never Pausar.
  const paused = html(h(strip.ProjectBar, { ...base, tab: "todo", paused: true }));
  assert.match(paused, /data-estado="pausa"[^>]*>.*En pausa/);
  assert.ok(!/Reanudar/.test(paused) && !paused.includes('data-control="pausar"'), "no resumeHref (company stopped): no Reanudar");
  const own = html(h(strip.ProjectBar, { ...base, tab: "todo", paused: true, resumeHref: "/reanudar" }));
  assert.match(own, /<a class="cor-btn secondary small" data-control="reanudar" href="\/reanudar"[^>]*>Reanudar<\/a>/);
  assert.match(paused, /aria-current="page"[^>]*>Todo/, "Todo is the current door by default");
});

// PLA-I64-7: Ahora is retired; its card and nudges live in the list (test/i64-*.test.ts).

// ---- PLA-I62-4: Te toca, every pending kind, Entrega
const pend = await load("components/corriente/pendiente.tsx");
const toca = await load("components/corriente/tetoca.tsx");
const pendLinks = { entrega: (d: { id: string }) => `/e/${d.id}`, publicar: () => "/pub", project: (s: string) => `/p/${s}` };
const card = (d: Record<string, unknown>, p: unknown = project("filmia")) => {
  const { acts, calls } = fakeActs();
  return { out: html(h(pend.Pendiente, { d, p, acts, links: pendLinks, big: true })), calls };
};

test("I62-4: Te toca's headline, the absent kinds, and each card's word", () => {
  assert.equal(toca.tocaHeadline([]), "Nada te espera.");
  assert.equal(toca.tocaHeadline([decision("a", "f", "deliverable"), decision("b", "f", "pr")]), "Dos entregas esperan tu decisión.");
  assert.equal(toca.tocaHeadline([decision("a", "f", "question")]), "Una cosa espera tu decisión.");
  assert.equal(toca.absentLine([decision("a", "f", "deliverable")]), "Sin preguntas, planes por aprobar ni pasos tuyos pendientes.");
  assert.equal(toca.absentLine([decision("a", "f", "question"), decision("b", "f", "plan")]), "Sin pasos tuyos pendientes.");
  assert.equal(toca.absentLine([]), null);
  assert.equal(pend.kindWord({ ...decision("a", "f", "deliverable"), asker: { role: "taller" } }), "Entrega · Taller");
  assert.equal(pend.kindWord({ ...decision("a", "f", "step"), actions: ["aplicar"], file_step: { path: "x" } }), "Paso tuyo · archivo");
  assert.equal(pend.kindWord({ ...decision("a", "f", "deliverable"), actions: ["verificar"], hold: "fallan" }), "Algo falló");
});

test("I62-4: every kind draws /ceo's actions with one white button", () => {
  const one = (out: string) => assert.equal((out.match(/cor-btn primary/g) ?? []).length, 1, out.slice(0, 200));
  const del = card({ ...decision("d", "filmia", "deliverable", "FIL-35"), auto: 1 });
  one(del.out);
  assert.match(del.out, /data-action="aceptar"[^>]*>Aceptar</);
  assert.match(del.out, /href="\/e\/d"[^>]*>(?:<svg[^]*?<\/svg>)?Ver las fotos/);
  assert.match(del.out, /Pedir ajuste/);
  assert.match(del.out, /Aprobar sola si las pruebas pasan · apagado/);
  assert.match(del.out, /Solo lo que no se ve · apagado/);
  const held = card({ ...decision("d", "filmia", "deliverable"), hold: "Falta 1 check." });
  assert.match(held.out, /data-action="aceptar"[^>]*disabled=""|disabled=""[^>]*data-action="aceptar"/);
  assert.match(held.out, /data-hold="true">Falta 1 check\./);
  const auto = card(decision("d", "filmia", "deliverable"), project("filmia", { auto_accept: { on: true, hold: "QA no pasó", invisible: false } }));
  assert.match(auto.out, /No se aprobó sola: QA no pasó/);
  const plan = card({ ...decision("p", "mianovia", "plan"), actions: ["empezar", "cambiar", "despues"], plan: { understood: "x", steps: [{ title: "Tablas", done_when: "y" }], cost: null, leg: { key: "MIA-I2", title: "R" }, questions: [{ text: "¿Teléfono?", options: ["Sí", "No"], suggested: 0 }], checklist: ["Abre rápido"] } });
  one(plan.out);
  assert.match(plan.out, />Empezar</);
  assert.match(plan.out, />Cambiar algo</);
  assert.match(plan.out, />Después</);
  assert.match(plan.out, /aria-checked="true"[^>]*>Sí<small>sugerida/);
  assert.match(plan.out, /value="Abre rápido"/);
  const q = card({ ...decision("q", "micasa", "question"), actions: ["elegir", "responder"], options: [{ n: 1, label: "Un día antes", recommended: true }, { n: 2, label: "El mismo día", recommended: false }] });
  one(q.out);
  assert.match(q.out, /aria-checked="true"[^>]*>Un día antes/);
  assert.match(q.out, />Responder</);
  assert.match(q.out, />Cambiar algo</);
  const step = card({ ...decision("s", "workia", "step"), actions: ["hecho", "aplazar"] });
  one(step.out);
  assert.match(step.out, />Hecho</);
  assert.match(step.out, />Aplazar</);
  const file = card({ ...decision("f", "plania", "step"), actions: ["aplicar", "hecho"], file_step: { path: ".env.example", lines: "A=1", pr_url: "https://github.com/x/y/pull/12", source: "agent" } });
  one(file.out);
  assert.match(file.out, />Agregar al PR #12 y marcar hecho</);
  assert.match(file.out, />Ya lo hice yo</);
  const fail = card({ ...decision("x", "plania", "deliverable"), actions: ["cambios", "verificar"], hold: "Las pruebas fallan.", asker: { agent: "t", role: "taller" } });
  one(fail.out);
  assert.match(fail.out, /class="cor-state bad">Las pruebas fallan\.</);
  assert.match(fail.out, /class="cor-btn primary"[^>]*>Que Taller vuelva a probar</);
  const rel = card({ ...decision("r", "plania", "release"), release: { from: "sandbox", into: "main", env: "prod", ahead: 3, tickets: [], open_checks: 0, before: 0 } });
  one(rel.out);
  assert.match(rel.out, /href="\/pub"[^>]*>(?:<svg[^]*?<\/svg>)?Publicar</);
  const doneCard = card({ ...decision("d", "filmia", "deliverable"), state: { action: "aceptar", at: "x", result: {} } });
  // PLA-299: the done-line keeps its label apart from what follows, so the rest can wrap inside the card.
  assert.match(doneCard.out, /class="cor-state ok cor-done"/);
  assert.ok(!/cor-btn primary/.test(doneCard.out), "an answered card has no button");
  const long = "Ya puse la llave y las compilaciones ya la reciben. ".repeat(8).trim();
  const answered = card({ ...decision("q", "filmia", "question"), state: { action: "responder", at: "x", result: { text: long } } });
  assert.match(answered.out, /<span class="cor-done-h">✓ Respondiste<\/span><span class="cor-done-t">Ya puse la llave/);
  assert.ok(answered.out.includes(long), "the whole answer is in the card");
});

// ---- PLA-I62-5: Pedir, Pedidos, Asistente
const images = await load("components/corriente/images.tsx");

// PLA-I64-7: the Pedidos tab is retired; a pedido is a row of the list (test/i64-cosas.test.ts).

test("I62-5: pictures: type and size, said once; no count per request (PLA-I88-13)", () => {
  const f = (type: string, size = 10) => ({ type, size, name: "x" }) as unknown as File;
  const png = f("image/png");
  assert.deepEqual(images.pickImages([png, f("image/gif")], []), { files: [png], error: "Solo se aceptan imágenes PNG, JPEG o WebP." });
  assert.equal(images.pickImages([f("image/png", 6 * 1024 * 1024)], []).error, "Esa imagen pesa más de 5 MB.");
  const nineteen = Array.from({ length: 19 }, () => f("image/png"));
  const twenty = images.pickImages([f("image/webp")], nineteen);
  assert.deepEqual([twenty.files.length, twenty.error], [20, null]);
  assert.equal(stream.projectOfKey("MIA-IDEA9", [summary("mianovia", [ticket("MIA-1", "Done")]), summary("filmia", [ticket("FIL-1", "Done")])]), "mianovia");
  assert.equal(stream.projectOfKey("ZZZ-1", []), null);
});

test("PLA-379: Asistente has no page: no tab, its addresses open Pedir on «No sé de qué proyecto»", async () => {
  const picker = await load("lib/pedir-picker.ts");
  assert.ok(!html(h(header.Head, { view: "corriente", waiting: 0, now: 0 })).includes("Asistente"));
  assert.equal(picker.pedirInitial("?v=asistente"), picker.UNSURE);
  assert.equal(picker.pedirInitial("?v=pedir&p=_"), picker.UNSURE);
  assert.equal(picker.pedirInitial("?v=pedir&p=filmia"), "filmia");
});

test("PLA-379: Pedir without a project goes to Asistente: no modes, no pictures, no past questions", async () => {
  const { Pedir } = await load("components/corriente/pedir.tsx");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const at = (props: Record<string, unknown>) =>
    html(h(QueryClientProvider, { client: new QueryClient() }, h(Pedir, { projects: [project("filmia")], initial: "_", onAsk: async () => ({}), onPictures: () => {}, pedidosTo: () => "/t", onResume: async () => {}, ...props })));
  const unsure = at({ onUnsure: async () => {} });
  assert.match(unsure, /aria-checked="true"[^>]*data-project="_"[^>]*>No sé de qué proyecto</);
  assert.match(unsure, /te lo pregunta en Te toca/);
  assert.ok(!/data-mode=|data-anteriores|type="file"/.test(unsure));
  const chosen = at({ onUnsure: async () => {}, initial: "filmia" });
  assert.match(chosen, /data-project="_"/);
  assert.match(chosen, /data-mode="forma"/);
  assert.ok(!at({}).includes('data-project="_"'), "not offered where nothing receives it");
});

test("PLA-379: the Brief's notices are Asistente's messages, newest first, never the owner's", async () => {
  const { AvisosList } = await load("components/corriente/brief-avisos.tsx");
  const m = (id: string, at: string, body: string, over: Record<string, unknown> = {}) => ({ id, at, body, author: { agent: "asistente", role: "asistente" }, links: [], actions: [], action_state: null, question_id: null, ...over });
  const out = html(h(AvisosList, { language: "es", now: Date.parse("2026-12-22T12:00:00Z"), messages: [
    m("a", "2026-12-20T10:00:00Z", "Filmia lleva 2 días sin movimiento."),
    m("b", "2026-12-22T10:00:00Z", "Está en sandbox.", { question_id: "q1" }),
    m("c", "2026-12-22T11:00:00Z", "Quiero algo", { author: { agent: "owner", role: "ceo" } }),
  ] }));
  assert.ok(out.indexOf('data-aviso="b"') < out.indexOf('data-aviso="a"'));
  assert.ok(!out.includes("Quiero algo") && !out.includes("sandbox"));
  assert.equal((out.match(/Ver en Te toca/g) ?? []).length, 1);
});

// ---- PLA-I62-6: Tablero, Paso, Equipo
const equipo = await load("components/corriente/equipo.tsx");

// PLA-I64-7: the board is retired; its levers (Detener, Hacer primero, Cerrar) are the list's (test/i64-todo-ui.test.ts).

// PLA-I71-1: Equipo is the org chart; its headline counts agents (test/i71-equipo-ui.test.ts covers the chart).
test("I62-6: the seats' lines and who a seat reports to", () => {
  assert.equal(equipo.ROLE_LINE.taller, "Construye lo que está en el plan");
  const team = [{ ...member("po-x", "product-owner"), reports_to: "ceo" }, { ...member("taller-x", "taller"), reports_to: "po-x" }];
  assert.equal(equipo.bossName(team[1], team), "PO");
  assert.equal(equipo.bossName(team[0], team), "Tú");
  assert.deepEqual(equipo.reportsOf(team[0], team).map((m: { agent: string }) => m.agent), ["taller-x"]);
});

// ---- PLA-I62-7: Ideas, Idea abierta, Diseño, PRs, Docs
const ideaMod = await load("components/corriente/idea.tsx");

test("I62-7: an idea opens on the newest delivery not seen; each stop says where it stands", () => {
  const st = (stop: string, state: string, over: Record<string, unknown> = {}) => ({ stop, state, by: "artist", at: "2026-11-17T20:00:00Z", delivered: true, doc: null, seen: true, answer: null, ...over });
  const d = { stop: "plan", stops: [st("buzon", "done"), st("entendido", "done"), st("investigacion", "done"), st("diseno", "done", { seen: false }), st("plan", "here", { delivered: false }), st("lista", "todo", { delivered: false })] };
  assert.equal(ideaMod.firstStop(d), "diseno");
  assert.equal(ideaMod.firstStop({ ...d, stops: d.stops.map((x: Record<string, unknown>) => ({ ...x, seen: true })) }), "plan");
  const base = { quiet_since: null, state: "quieta", queued: null };
  assert.deepEqual(ideaMod.stopLine(st("diseno", "done", { seen: false }), base), { text: "Artist · sin ver", tone: "new" });
  assert.deepEqual(ideaMod.stopLine(st("investigacion", "done", { by: "research", answer: { verdict: "ok" } }), base), { text: "Research · te gustó", tone: "ok" });
  assert.deepEqual(ideaMod.stopLine(st("lista", "here", { delivered: false }), base), { text: "Espera «Constrúyelo»", tone: "you" });
  assert.deepEqual(ideaMod.stopLine(st("plan", "here", { delivered: false, by: "product-owner" }), { ...base, state: "trabajando" }), { text: "PO la trabaja", tone: "live" });
});

// PLA-I64-7: the Ideas tab is retired; ideas are rows of the list grouped by what they need (test/i64-cosas.test.ts).

// ---- PLA-I62-8: Motores, Máquinas, Plomería, the sheets
const plomeria = await load("components/corriente/plomeria.tsx");

test("I62-8: the sheets open from the address; Plomería's headline says how the company runs", () => {
  assert.deepEqual(page.hojaOf("?hoja=pausar:filmia"), { kind: "pausar", slug: "filmia" });
  assert.deepEqual(page.hojaOf("?proyecto=filmia&hoja=meta"), { kind: "meta", slug: "filmia" });
  assert.deepEqual(page.hojaOf("?nuevo"), { kind: "nuevo", slug: null });
  // NEWPROJ-7: borrar is a sheet now (Borrar proyecto); an unknown kind still opens nothing.
  assert.deepEqual(page.hojaOf("?hoja=borrar:filmia"), { kind: "borrar", slug: "filmia" });
  assert.equal(page.hojaOf("?hoja=quemar:filmia"), null);
  const pl = (over: Record<string, unknown> = {}) => ({ company: { paused: false, paused_at: null }, plan: { five_hour_pct: 20, guard_pct: 70, override: false }, usage: { asistente: { used: 0 }, projects: [{ slug: "a", title: "A", paused: false, usage: { used: 0 } }, { slug: "b", title: "B", paused: true, usage: { used: 0 } }] }, ...over });
  assert.equal(plomeria.plumbingHead(pl()).title, "La compañía está en marcha.");
  assert.equal(plomeria.plumbingHead(pl({ company: { paused: true, paused_at: null } })).tone, "stop");
  assert.equal(plomeria.plumbingHead(pl({ plan: { five_hour_pct: 20, guard_pct: 70, override: true } })).title, "La compañía trabaja sin el freno del plan.");
  assert.match(plomeria.plumbingHead(pl({ plan: { five_hour_pct: 80, guard_pct: 70, override: false } })).sub, /80% y el freno está en 70%/);
  assert.equal(plomeria.weekParts({ usage: { week: { used: 584710, cache_read: 5, cache_create: 2 }, asistente: { used: 0 }, projects: [] } }).main, 584710);
});

// PLA-I62-9: every address the building used still lands, now on its La corriente screen.
test("I62-9: each old building address opens its screen in La corriente", async () => {
  const cor = await load("lib/corriente.ts");
  const ficha = await load("lib/ficha.ts");
  const compania = await load("lib/compania.ts");
  const D = "00000000-0000-4000-8000-0000000000d1";
  const moved = (s: string) => {
    const f = ficha.fichaOf(s);
    return cor.fromBuilding(s, f?.ref ?? null, f?.slug ?? null);
  };
  const cases: [string, string][] = [
    ["?edificio", "?v=tetoca"],
    ["?asistente", "?v=pedir&p=_"],
    ["?nuevo", "?hoja=nuevo"],
    ["?decision=abc", "?v=tetoca&decision=abc"],
    ["?piso=filmia", "?proyecto=filmia"],
    ["?piso=filmia&nivel=maquinas", "?proyecto=filmia&t=maquinas"],
    ["?piso=filmia&f=tab:prs", "?proyecto=filmia&t=camino"],
    ["?piso=filmia&f=step:FIL-3", "?proyecto=filmia&ver=paso%3AFIL-3"],
    ["?piso=filmia&f=idea:FIL-IDEA2", "?proyecto=filmia&ver=idea%3AFIL-IDEA2"],
    ["?piso=filmia&f=maq:tabla:cortos", "?proyecto=filmia&t=maquinas&ver=tabla%3Acortos"],
    ["?m=filmia:taller-filmia", "?proyecto=filmia&t=equipo&ver=miembro%3Ataller-filmia"],
    ["?plan=filmia", "?proyecto=filmia&t=todo"],
    ["?add=filmia", "?proyecto=filmia&t=equipo&ver=sumar"],
    [`?piso=filmia&doc=${D}`, `?proyecto=filmia&doc=${D}`],
  ];
  for (const [from, to] of cases) assert.equal(moved(from), to, from);
  assert.equal(moved("?proyecto=filmia"), null, "La corriente's own address stays");
  assert.equal(compania.ceoRedirect("?p=filmia"), "/p/filmia");
  assert.equal(compania.ceoRedirect("?vista=filmia"), "/p/filmia");
  assert.equal(compania.ceoRedirect("?equipo"), "/machine");
  const ceo = await load("pages/ceo.tsx");
  assert.equal(ceo.ownAddress("?v=pedir&p=filmia"), true, "Pedir's ?p= is La corriente's, not the old /p/<slug> route");
  assert.equal(ceo.ownAddress("?p=filmia"), false);
});

test("I62-9: /ceo is La corriente; the building's code and .edi- rules are gone, the .city- rules stay (PLA-I63-5 retired .bc-; the old project page took .sb-/.ahl- with it)", () => {
  const app = readFileSync(new URL("../ui/src/App.tsx", import.meta.url), "utf8");
  const ceo = readFileSync(new URL("../ui/src/pages/ceo.tsx", import.meta.url), "utf8");
  const index = readFileSync(new URL("../ui/src/index.css", import.meta.url), "utf8");
  assert.match(app, /path="\/ceo"/);
  assert.match(ceo, /<CorrientePage \/>/);
  assert.doesNotMatch(ceo, /edificio\//);
  assert.doesNotMatch(index, /\.edi-/);
  assert.ok(index.includes(".city-"), ".city-");
  for (const k of [".sb-", ".ahl"]) assert.ok(!index.includes(k), `${k} rules are gone`);
  assert.ok(!index.includes(".bc-"), ".bc- rules are gone");
});

// PLA-59, PLA-I66-1: La corriente draws each project's own logo when Plania has one (found in its repo); a project
// with none gets its monogram. No logo lives in the product's code (PLA-I2-3).
test("PLA-59/I66-1: a project's logo is its real logo when Plania has one; without one, its monogram", async () => {
  const parts = await load("components/corriente/parts.tsx");
  const client = new QueryClient();
  client.setQueryData(["logos"], { tienda: { v: 2, file: `${"a".repeat(64)}.svg`, mime: "image/svg+xml", variant: "icon", colors: ["#ff6a3d", "#c4237f"], source: "repo", path: "public/logo.svg" } });
  const withLogo = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client }, h(MemoryRouter, { initialEntries: ["/corriente"] }, el)));
  const tienda = withLogo(h(parts.Logo, { slug: "tienda", title: "Tienda" }));
  assert.match(tienda, /<img[^>]*src="\/api\/company\/projects\/tienda\/logo\?v=2"/);
  assert.match(tienda, /class="[^"]*cor-logo/);
  assert.match(tienda, /data-logo="repo"/);
  const none = withLogo(h(parts.Logo, { slug: "otra", title: "Otra", size: "sm" }));
  assert.match(none, /class="[^"]*cor-logo sm"/);
  assert.match(none, /<text[^>]*>O<\/text>/);
});

test("PLA-I88-3: Te toca asks for the goal of a live project whose PO has none, and drops it once set", () => {
  const po = [member("po-filmia", "product-owner")];
  const company = (projects: unknown[]) => ({ projects, brief: null, asistente: { thread_id: "t", state: "idle" } });
  const { acts } = fakeActs();
  const render = (projects: unknown[]) => html(h(toca.TeToca, { company: company(projects), decisions: [], focus: null, now: 0, timeZone: "UTC", acts, links: { ...pendLinks, consulta: () => "/c" }, onFocus: () => {}, askTo: "/pedir", onFijar: () => {} }));
  const none = render([project("filmia", { team: po }), project("micasa", { team: po, paused: true }), project("zigzag", { team: [] })]);
  assert.match(none, /data-sin-meta="1"/);
  assert.match(none, /Fijar la meta de Filmia/);
  assert.match(none, /data-action="fijar-meta"/);
  assert.match(none, /Una cosa espera tu decisión\./);
  assert.doesNotMatch(none, /data-toca-empty/, "no «Nada te espera» while a goal is missing");
  assert.doesNotMatch(none, /Micasa|Zigzag/, "a paused project and one with no PO are not asked");
  const set = render([project("filmia", { team: po, goal: "Lanzar la beta" })]);
  assert.doesNotMatch(set, /data-sin-meta/);
  assert.match(set, /data-toca-empty/);
  assert.equal(toca.tocaHeadline([], "es", 2), "Dos cosas esperan tu decisión.");
});

test("PLA-I88-6: a queued question says it waits, with the hold when known; only a running one says the PO reads", async () => {
  const pedir = await load("components/corriente/pedir.tsx");
  assert.equal(pedir.consultaLine({ state: "cola", held: null, answer: null }), "le llegó tu pregunta; empieza en cuanto termine lo que corre");
  assert.equal(pedir.consultaLine({ state: "cola", held: "Espera a que termine la corrida del PO", answer: null }), "en cola: espera a que termine la corrida del PO");
  assert.equal(pedir.consultaLine({ state: "leyendo", held: null, answer: null }), "lee el código…");
  assert.doesNotMatch(pedir.consultaLine({ state: "cola", held: null, answer: null }), /lee|leyendo/);
});

// ---- PLA-368: what the orbits put in Te toca with no decision behind it reaches the stream (and Plania Light) too.
const cosasMod = await load("lib/cosas.ts");
const pedido = (key: string, stop: string, state: string | null = null) => ({ key, title: `Ficha ${key}`, stop, state, question: null, at: "2026-12-20T10:00:00Z", guardada: false });
const tocaOf = (p: unknown, ds: unknown[]) => cosasMod.cosasOf({ p, decisions: ds, ficha: null }, "es").grupos.find((g: { grupo: string }) => g.grupo === "toca").cosas;

test("PLA-368: a request ready for «Constrúyelo» waits on the owner in the lane and the headline, as on the orbits", () => {
  const p = project("mianovia", { pedidos: [pedido("MIA-IDEA9", "lista"), pedido("MIA-IDEA8", "plan", "trabajando")] });
  const l = stream.laneOf(p, summary("mianovia", []), [], false, "es");
  assert.deepEqual(
    l.you.map((y: { col: string; verb: string; title: string; key: string; decision: unknown; lever: string }) => [y.col, y.verb, y.title, y.key, y.decision, y.lever]),
    [["lista", "Constrúyelo", "Ficha MIA-IDEA9", "MIA-IDEA9", null, "construir"]],
  );
  assert.equal(l.idle, null, "Te toca speaks for the lane");
  assert.equal(stream.headlineOf([l], [], false, "es").you, "Una cosa te espera.");
  // A decision and a thing: both count once each.
  const l2 = stream.laneOf(p, summary("mianovia", []), [decision("d1", "mianovia", "deliverable", "MIA-3")], false, "es");
  assert.equal(stream.headlineOf([l2], [decision("d1", "mianovia", "deliverable", "MIA-3")], false, "es").you, "Dos cosas te esperan.");
});

test("PLA-368: every orbit Te toca thing is in the lane, by its decisions or as a thing of its own", () => {
  const p = project("mianovia", {
    pedidos: [pedido("MIA-IDEA9", "lista"), pedido("MIA-IDEA7", "plan", "valvula"), pedido("MIA-IDEA6", "investigacion")],
    stale_requests: [{ key: "MIA-50", title: "Nadie lo tomó", since: "2026-12-19T10:00:00Z" }],
  });
  const ds = [decision("d1", "mianovia", "question", "MIA-IDEA6"), decision("d2", "mianovia", "deliverable", "MIA-3"), decision("d9", "otro", "deliverable", "OTR-1")];
  const toca = tocaOf(p, ds);
  const l = stream.laneOf(p, summary("mianovia", []), ds, false, "es");
  // Each Te toca thing of the orbits is one decision of the lane or one thing of it.
  const viaDecision = new Set(l.you.filter((y: { decision: unknown }) => y.decision).map((y: { id: string }) => y.id));
  const viaThing = new Set(l.you.filter((y: { decision: unknown }) => !y.decision).map((y: { key: string }) => y.key));
  for (const c of toca) assert.ok(c.decisions.some((id: string) => viaDecision.has(id)) || viaThing.has(c.key), `${c.key} reaches the lane`);
  assert.deepEqual(([...viaThing] as string[]).sort((a, b) => a.localeCompare(b)), ["MIA-50", "MIA-IDEA7", "MIA-IDEA9"]);
  assert.equal(toca.length, l.you.length, "one thing each: no decision is counted twice");
  // Nothing from another project.
  assert.ok(!l.you.some((y: { id: string }) => y.id === "d9"));
});
