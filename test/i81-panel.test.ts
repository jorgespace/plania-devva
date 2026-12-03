// PLA-I81 (PLA-IDEA40): a project's Panel. Pure rules, no browser: the address (ui/src/lib/corriente.ts) and the
// circuit (ui/src/lib/circuito.ts). Fictional data.
import assert from "node:assert/strict";
import { test } from "node:test";

const load = async (rel: string) => (await import(new URL(`../ui/src/${rel}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/corriente.ts");
const cir = await load("lib/circuito.ts");
const { PANEL } = await load("lib/panel-words.ts");

test("I81-1: a project opens on its Panel; the list says its name; a thing or a step beside the list stays on the list", () => {
  assert.equal(lib.ENTRY, "panel");
  assert.equal(lib.TABS[0], "panel");
  assert.equal(lib.TABS[1], "todo");
  assert.equal(lib.atOf("?proyecto=tienda").tab, "panel");
  assert.equal(lib.searchOf({ slug: "tienda" }), "?proyecto=tienda");
  assert.equal(lib.searchOf({ slug: "tienda", tab: "panel" }), "?proyecto=tienda");
  assert.equal(lib.searchOf({ slug: "tienda", tab: "todo" }), "?proyecto=tienda&t=todo");
  assert.equal(lib.atOf("?proyecto=tienda&t=todo").tab, "todo");
  // Saved links of each kind open what they opened before: a thing over the list, a PR in Despliegue, a seat in Equipo.
  const things: [string, string, string][] = [
    ["?proyecto=tienda&ver=paso:TND-3", "todo", "paso"],
    ["?proyecto=tienda&ver=idea:TND-IDEA2", "todo", "idea"],
    ["?proyecto=tienda&ver=iniciativa:TND-I1", "todo", "iniciativa"],
    ["?proyecto=tienda&ver=entrega:d1", "todo", "entrega"],
    ["?proyecto=tienda&ver=pr:12", "camino", "pr"],
    ["?proyecto=tienda&ver=miembro:taller-tienda", "equipo", "miembro"],
  ];
  for (const [q, tab, kind] of things) {
    const at = lib.atOf(q);
    assert.equal(at.tab, tab, q);
    assert.equal(at.ver.kind, kind, q);
    assert.equal(lib.atOf(lib.searchOf(at)).tab, tab, `${q} round-trips`);
  }
  // A step beside the list (?paso=) is the list's, with or without t.
  assert.deepEqual(lib.atOf("?proyecto=tienda&paso=TND-2"), { view: "corriente", slug: "tienda", tab: "todo", ver: null, paso: "TND-2" });
  assert.equal(lib.searchOf(lib.pasoAt("tienda", "TND-2")), "?proyecto=tienda&paso=TND-2");
  // Every retired tab still lands on the list, by name.
  for (const old of ["ahora", "pedidos", "tablero", "ideas", "diseno", "archivo"]) assert.equal(lib.atOf(`?proyecto=tienda&t=${old}`).tab, "todo", old);
  // Opened from the Panel, a thing keeps the Panel in its address and comes back to it.
  const fromPanel = lib.searchOf({ slug: "tienda", tab: "panel", ver: { kind: "entrega", id: "d1" } });
  assert.equal(fromPanel, "?proyecto=tienda&t=panel&ver=entrega%3Ad1");
  assert.equal(lib.atOf(fromPanel).tab, "panel");
  assert.equal(lib.tabName("panel", "es"), "Panel");
});

test("I81-1: the circuit's geometry: fourteen stops on one closed loop, read clockwise", () => {
  const g = cir.geoOf(1000, 524, 0);
  assert.equal(cir.STOPS.length, 14);
  assert.match(g.track, /^M72 58H928Q976 58 976 106V376Q976 424 928 424H72Q24 424 24 376V106Q24 58 72 58Z$/);
  // Top, left to right; bottom, right to left.
  const top = ["buzon", "entender", "investigar", "disenar", "planear", "lista"];
  top.forEach((s, i) => {
    assert.equal(g.at[s][1], 58, s);
    if (i) assert.ok(g.at[s][0] > g.at[top[i - 1]!][0], s);
  });
  const bottom = ["pruebas", "visto", "integracion", "publicar", "produccion"];
  bottom.forEach((s, i) => {
    assert.equal(g.at[s][1], 424, s);
    if (i) assert.ok(g.at[s][0] < g.at[bottom[i - 1]!][0], s);
  });
  assert.equal(g.at.valvula[0], 976);
  assert.equal(g.at.obra[0], 976);
  assert.equal(g.at.hecho[0], 24);
  assert.ok(g.tu[1] < g.at.hecho[1], "the owner sits above Hecho, where the loop comes back");
  // The stops come in order along the way a thing travels.
  const s = g.stopS[0];
  for (let i = 1; i < cir.STOPS.length; i++) assert.ok(s[cir.STOPS[i]] > s[cir.STOPS[i - 1]], `${cir.STOPS[i]} after ${cir.STOPS[i - 1]}`);
  // A point on the way is on the loop.
  const [x, y] = cir.pointAt(g.routes[0], s.investigar);
  assert.ok(Math.abs(x - 430) < 0.5 && Math.abs(y - 58) < 0.5);
  // A smaller box keeps the loop inside it.
  const small = cir.geoOf(840, 450, 0);
  assert.ok(small.inner.bottom <= 450 - cir.GEO.foot + 0.5);
  assert.ok(small.at.valvula[1] < small.at.obra[1]);
});

test("I81-1: lanes fork after «Antes de construir» and join before Integración, each with its own stops", () => {
  const g = cir.geoOf(1000, 524, 3);
  assert.equal(g.lanes.length, 3);
  assert.equal(g.routes.length, 4);
  for (let k = 0; k < 3; k++) {
    const l = g.laneAt[k];
    assert.equal(l.obra[0], 976 - 13 * (k + 1));
    assert.equal(l.pruebas[1], 424 - 13 * (k + 1));
    assert.equal(l.visto[1], l.pruebas[1]);
    const s = g.stopS[k + 1];
    assert.ok(s.valvula < s.obra && s.obra < s.pruebas && s.pruebas < s.visto && s.visto < s.integracion, `lane ${k + 1} keeps the order`);
    const [x, y] = cir.pointAt(g.routes[k + 1], s.pruebas);
    assert.ok(Math.abs(x - 850) < 0.6 && Math.abs(y - l.pruebas[1]) < 0.6, `lane ${k + 1} passes its Pruebas`);
  }
  assert.equal(cir.geoOf(1000, 524, 9).lanes.length, cir.MAX_LANES, "never more than three lanes drawn");
});

test("I81-1: the Panel's words exist in both languages, a name for every stop", () => {
  for (const lang of ["es", "en"] as const) for (const s of cir.STOPS) assert.ok(PANEL[lang].stops[s] && PANEL[lang].about[s], `${lang} ${s}`);
  assert.equal(PANEL.es.stops.valvula, "Antes de construir");
});

// ---- PLA-I81-2: every open thing at its stop (fictional project «tienda»)

const { cosasOf } = await load("lib/cosas.ts");
const etapa = (e: string, over: Record<string, unknown> = {}) => ({ etapa: e, qa: null, holder: null, live: false, since: "2026-11-17T10:00:00Z", ci: null, reason: null, ...over });
const tk = (key: string, e: string, over: Record<string, unknown> = {}, et: Record<string, unknown> = {}) => ({ key, title: `Paso ${key}`, status: "Ready", phase: 1, parent_key: null, etapa: etapa(e, et), ...over });
const ini = (key: string, tickets: any[], over: Record<string, unknown> = {}) => ({ key, title: `Iniciativa ${key}`, status: "Active", done: tickets.filter((t) => ["hecho", "publicado", "integrado"].includes(t.etapa.etapa)).length, total: tickets.length, tickets, ...over });
const member = (agent: string, role: string, ticket: string | null = null, run = "run-1") => ({ agent, role, template: role, state: ticket ? "running" : "idle", now: ticket ? { ticket, since: "2026-11-17T18:00:00Z", run_id: run } : null, last: null, produced: null, waiting: null });
const project = (over: Record<string, unknown> = {}): any => ({
  slug: "tienda",
  title: "Tienda",
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [member("po-tienda", "product-owner"), member("research-tienda", "research"), member("artist-tienda", "artist"), member("taller-tienda", "taller")],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 0, in_progress: 0 },
  tablero: { initiatives: [], loose: [], loose_done: 0, done_initiatives: [] },
  pedidos: [],
  ...over,
});
const fIdea = (key: string, over: Record<string, unknown> = {}) => ({ key, title: `Idea ${key}`, stage: "idea", waits: null, updated_at: "2026-11-17T08:53:00Z", docs: { Idea: null, Research: null, Design: null, Plan: null }, summary: "", unseen: 0, promoted_to: null, origin: "owner", stop: null, state: null, guardada: false, question: null, ...over });
const delivery = (id: string, ref: string) => ({ id, project: "tienda", title: `Entrega ${ref}`, kind: "deliverable", options: null, actions: ["aceptar", "cambios"], state: null, at: "2026-11-17T12:00:00Z", ref, detail: null });
const release = () => ({ id: "rel", project: "tienda", title: "Publicar lo aceptado", kind: "release", options: null, actions: [], state: null, at: "2026-11-17T13:00:00Z", ref: null, detail: null });
const NOW = Date.parse("2026-11-17T18:12:00Z");

// One thing at every kind of place: requests along the idea stops, a plan waiting for «Constrúyelo», a quiet
// initiative, one being built, one in tests, one delivered, a loose step in line, a release to publish.
const busy = () => {
  const p = project({
    team: [member("po-tienda", "product-owner", "TND-IDEA2"), member("research-tienda", "research", "TND-IDEA3"), member("artist-tienda", "artist"), member("taller-tienda", "taller", "TND-11", "run-9")],
    tablero: {
      initiatives: [
        ini("TND-I1", [tk("TND-10", "hecho"), tk("TND-11", "construyendo", { phase: 2 }, { live: true, holder: { agent: "taller-tienda", role: "taller" } })]),
        ini("TND-I2", [tk("TND-20", "en_qa", {}, { qa: "queued" })]),
        ini("TND-I3", [tk("TND-30", "te_toca", {}, { reason: "Entregada: espera que la aceptes." })]),
        ini("TND-I4", [tk("TND-40", "despues", { status: "Backlog" }, { reason: "Está en Backlog: nadie la pasó a Lista." })]),
      ],
      loose: [tk("TND-50", "lista")],
      loose_done: 7,
      done_initiatives: [{ key: "TND-I0", title: "Arranque", done_at: "2026-11-16T12:00:00Z" }],
    },
  });
  const ficha = {
    ideas: [
      fIdea("TND-IDEA1", { stop: "buzon", state: "cola" }),
      fIdea("TND-IDEA2", { stop: "entendido", state: "trabajando" }),
      fIdea("TND-IDEA3", { stop: "investigacion", state: "trabajando" }),
      fIdea("TND-IDEA4", { stop: "diseno", state: "espera", question: { id: "q1", text: "¿Con o sin fotos?" } }),
      fIdea("TND-IDEA5", { stop: "lista", stage: "ready" }),
    ],
    promoted: [],
  };
  const decisions = [delivery("d30", "TND-30"), release()];
  const cosas = cosasOf({ p, decisions, ficha });
  return { p, cosas, ficha, c: cir.circuitoOf(cosas) };
};
const stopsOf = (c: any) => Object.fromEntries(c.fichas.map((f: any) => [f.key, `${f.stop}:${f.tono}`]));

test("I81-2 #1: the circuit holds exactly the list's open things, each at the stop the list names for it", () => {
  const { cosas, c } = busy();
  assert.equal(c.counts.total, cosas.abiertas, "the same total as the list");
  assert.equal(c.fichas.length, cosas.grupos.reduce((n: number, g: any) => n + g.cosas.length, 0));
  assert.deepEqual(stopsOf(c), {
    "TND-IDEA1": "buzon:fila",
    "TND-IDEA2": "entender:vivo",
    "TND-IDEA3": "investigar:vivo",
    "TND-IDEA4": "disenar:toca",
    // A request whose plan is ready waits for «Constrúyelo»: before building, and it is the owner's.
    "TND-IDEA5": "valvula:toca",
    "TND-I1": "obra:vivo",
    "TND-I2": "pruebas:fila",
    "TND-I3": "visto:toca",
    "TND-I4": "valvula:quieto",
    "TND-50": "obra:fila",
    publicar: "publicar:toca",
  });
  // Each group of the list is one tone on the circuit.
  assert.deepEqual({ toca: c.counts.toca, vivo: c.counts.vivo, fila: c.counts.fila, quieto: c.counts.quieto }, { toca: 4, vivo: 3, fila: 3, quieto: 1 });
  // The three initiatives under construction each get a lane, in key order; the loose step rides the main line.
  assert.deepEqual(c.lanes.map((f: any) => [f.key, f.lane]), [["TND-I1", 0], ["TND-I2", 1], ["TND-I3", 2]]);
  assert.equal(c.at.obra.find((f: any) => f.key === "TND-50").lane, null);
});

test("I81-2 #1: every thing is drawn once; a lane's thing sits where its lane crosses its stop; the rest queue behind their stop", () => {
  const { c } = busy();
  const g = cir.geoOf(1000, 524, c.lanes.length);
  const { tokens, more } = cir.place(g, c);
  assert.equal(tokens.length, c.counts.total);
  assert.deepEqual(more, {});
  const t = (key: string) => tokens.find((x: any) => x.key === key);
  assert.deepEqual([t("TND-I1").x, t("TND-I1").y], [963, g.at.obra[1]]);
  assert.deepEqual([t("TND-I2").x, t("TND-I2").y], [850, 398]);
  assert.deepEqual([t("TND-I3").x, t("TND-I3").y], [690, 385]);
  // Before building: the one that is the owner's stands at the valve, the quiet one behind it (up the line).
  assert.equal(t("TND-IDEA5").x, 976);
  assert.equal(t("TND-I4").x, 976);
  assert.equal(t("TND-IDEA5").y - t("TND-I4").y, cir.GEO.gap);
  // Work moves on the stretch after each stop where someone works, on its lane.
  const live = cir.liveStretches(g, c);
  assert.equal(live.length, 3, "Entender, Investigar and the lane being built");
  assert.ok(live.some((d: string) => d.startsWith("M963 ")), "lane 1 from Construcción");
});

test("I81-2 #4: past the cap a stop shows a count and draws no more", () => {
  const many = Array.from({ length: 11 }, (_, i) => fIdea(`TND-IDEA${i + 1}`, { stop: "buzon", state: "cola" }));
  const cosas = cosasOf({ p: project(), decisions: [], ficha: { ideas: many, promoted: [] } });
  const c = cir.circuitoOf(cosas);
  assert.equal(c.at.buzon.length, 11);
  const g = cir.geoOf(1000, 524, 0);
  const { tokens, more } = cir.place(g, c);
  assert.equal(tokens.length, cir.GEO.cap);
  assert.equal(more.buzon, 11 - cir.GEO.cap);
  assert.ok(tokens.every((t: any) => t.y === 58 && t.x <= 150 && t.x >= 150 - cir.GEO.gap * (cir.GEO.cap - 1)), "the line stays behind the Buzón, on the track");
  assert.equal(cir.stopViews(project(), c, NOW, "es").buzon.line, "11 pedidos sin leer");
});

test("I81-2 #2: the sentence, the pill and the bar for nothing open, only quiet things, something of the owner's, agents working", () => {
  const empty = cir.circuitoOf(cosasOf({ p: project(), decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.deepEqual(cir.fraseOf(project(), empty), { main: "empty", working: 0, you: { kind: "none", n: 0 } });
  assert.equal(empty.counts.total, 0);

  const quietP = project({ tablero: { initiatives: [ini("TND-I4", [tk("TND-40", "despues", { status: "Backlog" })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const quiet = cir.circuitoOf(cosasOf({ p: quietP, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.deepEqual(cir.fraseOf(quietP, quiet), { main: "still", working: 0, you: { kind: "none", n: 0 } });
  assert.deepEqual({ ...quiet.counts }, { total: 1, toca: 0, vivo: 0, fila: 0, quieto: 1 });

  const { p, c } = busy();
  const f = cir.fraseOf(p, c);
  assert.equal(f.main, "moving");
  assert.equal(f.working, 3);
  assert.deepEqual(f.you, { kind: "thing", n: 4 });
  assert.equal(cir.fraseOf({ ...p, paused: true }, c).main, "paused");
  assert.equal(cir.fraseOf(p, c, true).main, "paused", "a stopped company stops the project too");

  // Only deliveries wait: the sentence says deliveries.
  const dP = project({ tablero: { initiatives: [ini("TND-I3", [tk("TND-30", "te_toca")])], loose: [], loose_done: 0, done_initiatives: [] } });
  const d = cir.circuitoOf(cosasOf({ p: dP, decisions: [delivery("d30", "TND-30")], ficha: { ideas: [], promoted: [] } }));
  assert.deepEqual(cir.fraseOf(dP, d).you, { kind: "delivery", n: 1 });
  // Five or more at once is «a toda máquina».
  const five = project({ team: ["a", "b", "c", "d", "e"].map((x) => member(x, "taller", `TND-${x}`)) });
  assert.equal(cir.fraseOf(five, busy().c).main, "full");
});

test("I81-2: what each stop says: who works there and since when, who is free, what waits", () => {
  const { p, c } = busy();
  const v = cir.stopViews(p, c, NOW, "es");
  assert.deepEqual([v.buzon.n, v.buzon.line, v.buzon.tone], [1, "1 pedido sin leer", ""]);
  assert.deepEqual([v.entender.line, v.entender.lit, v.entender.tone], ["PO · 12 min", 1, "vivo"]);
  assert.deepEqual([v.investigar.line, v.investigar.lit], ["Research · 12 min", 1]);
  // Something here waits on the owner: the words say it, not the amber alone.
  assert.deepEqual([v.disenar.line, v.disenar.tone, v.disenar.lit], ["1 te espera", "toca", 0]);
  // The PO is one seat: while it reads a request, Planear says it is busy.
  assert.equal(v.planear.line, "PO · ocupado");
  assert.equal(v.visto.state.text, "1 entrega espera");
  assert.equal(v.visto.state.tone, "toca");
  assert.equal(v.publicar.state.text, "Lista para salir");
  assert.equal(v.pruebas.line, "", "no QA seat: the stop says nothing about one");
  assert.equal(v.obra.tone, "vivo");
  assert.equal(cir.stopViews(p, c, NOW, "en").entender.line, "PO · 12 min");
  assert.equal(cir.stopViews(p, c, NOW, "en").disenar.line, "1 waits on you");
  assert.equal(cir.stopViews(p, c, NOW, "en").planear.line, "PO · busy");
});

// ---- PLA-I81-3: the card (server-rendered; the clicks and the requests are checked in the browser pass)

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const h = React.createElement;
const html = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: ["/ceo"] }, el)));
const fichaUi = await load("components/corriente/panel-ficha.tsx");
const panelUi = await load("components/corriente/panel.tsx");
const cardLinks = { open: (c: any) => `/abrir/${c.key}`, door: (t: string) => `/puerta/${t}` };
const actOf = (c: any, primary: boolean) => h("button", { className: `cor-btn ${primary ? "primary" : "secondary"}`, "data-lever": c.palanca?.kind ?? "none" }, "x");

test("I81-3: the card opens on «Te toca»: the owner's things in the list's order, each with its lever, one white button", () => {
  const { c } = busy();
  const out = html(h(fichaUi.PanelFicha, { c, picked: null, onBack: () => {}, links: cardLinks, actOf }));
  assert.match(out, /data-ficha="toca"/);
  assert.match(out, /class="pn-side hot"/);
  assert.match(out, />Te toca · 4</);
  assert.equal((out.match(/data-thing=/g) ?? []).length, fichaUi.TOCA_ROWS);
  assert.match(out, /y 1 más en Todo →/);
  assert.equal((out.match(/cor-btn primary/g) ?? []).length, 1, "one white button");
  assert.equal((out.match(/data-lever=/g) ?? []).length, 3, "every row carries its lever");
  // Each thing opens from the card.
  assert.match(out, /href="\/abrir\/TND-IDEA4"/);
});

test("I81-3 #4: with nothing waiting the card says so and has no white button", () => {
  const p = project({ tablero: { initiatives: [ini("TND-I4", [tk("TND-40", "despues", { status: "Backlog" })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }));
  const out = html(h(fichaUi.PanelFicha, { c, picked: null, onBack: () => {}, links: cardLinks, actOf }));
  assert.match(out, /Nada te espera\. El equipo sigue solo\./);
  assert.ok(!out.includes("primary"), "no white button");
  assert.ok(!out.includes("hot"), "no amber on the card");
  assert.match(out, />Te toca · 0</);
});

test("I81-3 #3: a stop's card says what the stop is for, what stands there, the door with its detail and the way back", () => {
  const { c } = busy();
  for (const s of cir.STOPS) assert.ok(fichaUi.STOP_DOOR[s], `${s} has a door`);
  assert.deepEqual([fichaUi.STOP_DOOR.entender, fichaUi.STOP_DOOR.obra, fichaUi.STOP_DOOR.produccion, fichaUi.STOP_DOOR.hecho, fichaUi.STOP_DOOR.visto], ["equipo", "maquinas", "camino", "hecho", "todo"]);
  const visto = html(h(fichaUi.PanelFicha, { c, picked: "visto", onBack: () => {}, links: cardLinks, actOf }));
  assert.match(visto, /data-ficha="visto"/);
  assert.match(visto, />Tu visto bueno · 1</);
  assert.match(visto, /llega aquí con sus fotos de antes y después/);
  assert.match(visto, /data-control="panel-volver"[^>]*>← Lo que te toca</);
  assert.match(visto, /href="\/puerta\/todo"[^>]*data-control="panel-puerta"|data-control="panel-puerta"[^>]*href="\/puerta\/todo"/);
  assert.equal((visto.match(/cor-btn primary/g) ?? []).length, 1);
  // A stop with nothing: its text and no amber.
  const lista = html(h(fichaUi.PanelFicha, { c, picked: "lista", onBack: () => {}, links: cardLinks, actOf }));
  assert.match(lista, /Nada aquí ahora\./);
  assert.ok(!lista.includes("hot"));
  // Before building: the one waiting for the owner's order has «Constrúyelo» and is the white one; the quiet one keeps its own lever.
  const valve = html(h(fichaUi.PanelFicha, { c, picked: "valvula", onBack: () => {}, links: cardLinks, actOf }));
  assert.match(valve, /data-lever="construir"/);
  assert.match(valve, /cor-btn primary" data-lever="construir"/);
  assert.match(valve, /cor-btn secondary" data-lever="lista"/);
});

test("I81-2, I81-3: the Panel draws one token per open thing and says the list's total", () => {
  const { p } = busy();
  const decisions = [delivery("d30", "TND-30"), release()];
  const out = html(h(panelUi.Panel, { p, decisions, now: NOW, links: cardLinks, actOf }));
  // Without the ficha read (it loads in the browser) the ideas are the project's own requests: none here.
  const cosas = cosasOf({ p, decisions, ficha: null });
  assert.match(out, new RegExp(`data-abiertas="${cosas.abiertas}"`));
  assert.equal((out.match(/data-token=/g) ?? []).length, cosas.abiertas);
  assert.match(out, /data-panel="tienda"/);
  assert.match(out, /aria-label="Panel de Tienda: el proyecto como un circuito"/);
  for (const s of ["buzon", "entender", "investigar", "disenar", "planear", "lista", "valvula", "obra", "pruebas", "visto", "integracion", "publicar", "produccion"]) assert.match(out, new RegExp(`<button[^>]*data-stop="${s}"`), `${s} is a button`);
  assert.match(out, /Tienda avanza: 3 agentes trabajan\./);
});

// ---- PLA-I81-4: who works now

test("I81-4: who works now: the seat, the thing, the stop of its own step, the minutes and how far the run is", () => {
  const { p, c } = busy();
  const usual = [{ role: "taller", seconds: 24 * 60, runs: 5 }, { role: "research", seconds: null, runs: 2 }];
  const runs = cir.runsNow(p, c, usual, NOW, "es");
  assert.deepEqual(runs.map((r: any) => [r.seat, r.stop, r.what, r.minutes]), [
    ["PO", "entender", "Lee «Idea TND-IDEA2»", 12],
    ["Research", "investigar", "Idea TND-IDEA3", 12],
    ["Taller", "obra", "Iniciativa TND-I1 · Paso TND-11", 12],
  ]);
  const taller = runs.find((r: any) => r.role === "taller");
  assert.equal(taller.progress, 0.5, "12 of the usual 24 minutes");
  assert.equal(runs.find((r: any) => r.role === "research").progress, null, "too few finished runs: no progress is claimed");
  assert.equal(runs.find((r: any) => r.role === "product-owner").progress, null);
  assert.equal(cir.progressOf("2026-11-17T10:00:00Z", 60, NOW), 1, "never past the end");
  assert.equal(cir.runsNow(p, c, undefined, NOW, "es").length, 3, "the read still loading: the runs show, without progress");
  // The team, one row per role in the circuit's order, one bar per seat.
  const team = cir.teamRows(p, runs);
  assert.deepEqual(team.map((r: any) => [r.name, r.seats.length, r.working]), [["PO", 1, 1], ["Research", 1, 1], ["Artist", 1, 0], ["Taller", 1, 1]]);
  assert.equal(team[3].seats[0].progress, 0.5);
  // Nobody running: no rows, every seat free.
  const idle = project();
  assert.deepEqual(cir.runsNow(idle, c, usual, NOW, "es"), []);
  assert.ok(cir.teamRows(idle, []).every((r: any) => r.working === 0));
});

test("I81-4: two teammates of one role are numbered, and each lights the stop of the step it works", () => {
  // One initiative: a step delivered (it waits on the owner) while Taller builds the next one.
  const p = project({
    team: [member("taller-a", "taller", "TND-31", "r1"), member("taller-b", "taller", "TND-41", "r2"), member("po-tienda", "product-owner")],
    tablero: {
      initiatives: [ini("TND-I3", [tk("TND-30", "te_toca"), tk("TND-31", "construyendo", { phase: 2 }, { live: true })]), ini("TND-I4", [tk("TND-41", "construyendo", {}, { live: true })])],
      loose: [],
      loose_done: 0,
      done_initiatives: [],
    },
  });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [delivery("d30", "TND-30")], ficha: { ideas: [], promoted: [] } }));
  assert.equal(c.fichas.find((f: any) => f.key === "TND-I3").stop, "visto", "the thing stands where it waits on the owner");
  assert.deepEqual(cir.seatNames(p.team), { "taller-a": "Taller 1", "taller-b": "Taller 2", "po-tienda": "PO" });
  const runs = cir.runsNow(p, c, [], NOW, "es");
  assert.deepEqual(runs.map((r: any) => [r.seat, r.stop]), [["Taller 1", "obra"], ["Taller 2", "obra"]]);
  const v = cir.stopViews(p, c, NOW, "es");
  assert.deepEqual([v.obra.tone, v.obra.lit, v.obra.line], ["vivo", 2, "Taller · 2 a la vez"]);
  assert.equal(v.visto.tone, "toca");
  // Both lanes show work moving out of Construcción.
  const g = cir.geoOf(1000, 524, c.lanes.length);
  assert.equal(cir.liveStretches(g, c, p.team).filter((d: string) => /^M9(63|50) /.test(d)).length, 2);
  assert.deepEqual(cir.teamRows(p, runs).map((r: any) => [r.name, r.seats.length, r.working]), [["PO", 1, 0], ["Taller", 2, 2]]);
});

test("I81-4: the card shares its room: what waits on the owner first, then who works now", () => {
  assert.deepEqual(cir.fitCard(532, 4, 2), { toca: 2, runs: 2 });
  assert.deepEqual(cir.fitCard(532, 3, 0), { toca: 3, runs: 0 });
  assert.deepEqual(cir.fitCard(532, 1, 9), { toca: 1, runs: 9 });
  assert.deepEqual(cir.fitCard(532, 0, 9), { toca: 0, runs: 9 });
  assert.deepEqual(cir.fitCard(532, 5, 9), { toca: 2, runs: 6 });
  const small = cir.fitCard(450, 5, 9);
  assert.ok(small.toca >= 1 && small.runs >= 2, "a short screen keeps one of each at least");
  const fits = (h: number, t: number, r: number) => cir.CARD.pad + cir.CARD.head + (t ? t * cir.CARD.toca : 26) + cir.CARD.runHead + (r ? r * cir.CARD.run : cir.CARD.none) <= h;
  for (const h of [450, 480, 532, 600]) for (const t of [0, 1, 2, 3, 6]) for (const r of [0, 1, 4, 9]) { const f = cir.fitCard(h, t, r); assert.ok(fits(h, f.toca, f.runs), `${h} ${t} ${r} fits`); }
});

test("I81-4: «Ahora mismo» lists who works, and says so when nobody does", () => {
  const { p, c } = busy();
  const runs = cir.runsNow(p, c, [{ role: "taller", seconds: 24 * 60, runs: 5 }], NOW, "es");
  const out = html(h(fichaUi.RunsNow, { runs, max: 2, moreTo: "/equipo" }));
  assert.match(out, />Ahora mismo · 3 a la vez</);
  assert.equal((out.match(/data-run=/g) ?? []).length, 2);
  assert.match(out, /\+1 en Equipo →/);
  assert.match(out, />12 min</);
  const none = html(h(fichaUi.RunsNow, { runs: [], max: 5, moreTo: "/equipo" }));
  assert.match(none, /Nadie trabaja ahora\./);
  // The Panel: a lit dot per working seat under the stop's name, and a bar per seat in the centre.
  const panel = html(h(panelUi.Panel, { p, decisions: [], now: NOW, links: cardLinks, actOf }));
  assert.equal((panel.match(/data-seat=/g) ?? []).length, 4);
  assert.equal((panel.match(/class="pn-gb on/g) ?? []).length, 3);
  assert.match(panel, /data-ahora="3"/);
});

// ---- PLA-I81-5: lanes, tests, integration and production

test("I81-5: four initiatives under construction draw three lanes and count the fourth", () => {
  const p = project({
    tablero: { initiatives: [1, 2, 3, 4].map((n) => ini(`TND-I${n}`, [tk(`TND-${n}0`, "construyendo", {}, { live: true })])), loose: [tk("TND-90", "construyendo", {}, { live: true })], loose_done: 0, done_initiatives: [] },
  });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.deepEqual(c.lanes.map((f: any) => f.key), ["TND-I1", "TND-I2", "TND-I3"]);
  assert.equal(c.lanesOver, 1);
  const g = cir.geoOf(1000, 524, c.lanes.length);
  const { tokens } = cir.place(g, c);
  const at = (k: string) => tokens.find((t: any) => t.key === k);
  assert.deepEqual([at("TND-I1").x, at("TND-I2").x, at("TND-I3").x], [963, 950, 937], "each on its lane");
  // The fourth initiative and the loose step ride the main line, in line at Construcción.
  assert.equal(at("TND-I4").x, 976);
  assert.equal(at("TND-90").x, 976);
  assert.notEqual(at("TND-I4").y, at("TND-90").y);
  // Two initiatives: two lanes.
  const two = project({ tablero: { initiatives: [1, 2].map((n) => ini(`TND-I${n}`, [tk(`TND-${n}0`, "en_qa")])), loose: [], loose_done: 0, done_initiatives: [] } });
  const c2 = cir.circuitoOf(cosasOf({ p: two, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.equal(c2.lanes.length, 2);
  assert.equal(cir.geoOf(1000, 524, c2.lanes.length).lanes.length, 2);
  const t2 = cir.place(cir.geoOf(1000, 524, 2), c2).tokens;
  assert.deepEqual(t2.map((t: any) => [t.x, t.y]), [[850, 411], [850, 398]], "each at Pruebas on its own lane");
});

test("I81-5: a failing check paints the stretch after Pruebas red on its lane; green comes back when it passes", () => {
  const mk = (ci: string) =>
    project({ tablero: { initiatives: [ini("TND-I1", [tk("TND-10", "en_revision", {}, { ci })]), ini("TND-I2", [tk("TND-20", "construyendo", {}, { live: true })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const red = mk("failure");
  const c = cir.circuitoOf(cosasOf({ p: red, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.deepEqual(cir.failingOf(red), [{ key: "TND-10", title: "Paso TND-10" }]);
  const g = cir.geoOf(1000, 524, c.lanes.length);
  const bad = cir.badStretches(g, c, red);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /^M850 411L690 411$/, "from Pruebas to Tu visto bueno on lane 1");
  const v = cir.stopViews(red, c, NOW, "es");
  assert.deepEqual([v.pruebas.tone, v.pruebas.state.tone, v.pruebas.state.text], ["bad", "bad", "Falla una revisión"]);
  const ok = mk("success");
  assert.deepEqual(cir.failingOf(ok), []);
  assert.deepEqual(cir.badStretches(g, cir.circuitoOf(cosasOf({ p: ok, decisions: [], ficha: { ideas: [], promoted: [] } })), ok), []);
  assert.notEqual(cir.stopViews(ok, c, NOW, "es").pruebas.tone, "bad");
  // A delivery that was refused is the owner's call (the list: «Entregar así»): amber at Pruebas, never «the team
  // fixes it» in red. A finished step never fails.
  const refused = project({ tablero: { initiatives: [], loose: [tk("TND-50", "en_revision", { entrega_rota: { check: "tipos", line: "x", at: "2026-11-17T12:00:00Z" } }), tk("TND-51", "hecho", {}, { ci: "failure" })], loose_done: 0, done_initiatives: [] } });
  assert.deepEqual(cir.failingOf(refused), []);
  const rc = cir.circuitoOf(cosasOf({ p: refused, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.equal(stopsOf(rc)["TND-50"], "pruebas:toca");
  const rv = cir.stopViews(refused, rc, NOW, "es").pruebas;
  assert.deepEqual([rv.tone, rv.state.tone, rv.state.text, rv.line], ["toca", "toca", "1 entrega no pasó", "tú decides si se entrega así"]);
  assert.deepEqual(cir.badStretches(cir.geoOf(1000, 524, 0), rc, refused), []);
  // Several red checks: the line agrees in number.
  const many = project({ tablero: { initiatives: [], loose: [tk("TND-60", "en_revision", {}, { ci: "failure" }), tk("TND-61", "en_revision", {}, { ci: "failure" })], loose_done: 0, done_initiatives: [] } });
  const mv = cir.stopViews(many, cir.circuitoOf(cosasOf({ p: many, decisions: [], ficha: { ideas: [], promoted: [] } })), NOW, "es").pruebas;
  assert.deepEqual([mv.state.text, mv.line], ["Fallan 2 revisiones", "el equipo las arregla"]);
});

test("I81-5: Pruebas, Integración, Publicar and Producción say what the other doors know; nothing is claimed while a read is missing", () => {
  const p = project({ tablero: { initiatives: [ini("TND-I1", [tk("TND-10", "integrado"), tk("TND-11", "integrado"), tk("TND-12", "lista", { phase: 2 })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.equal(cir.integratedOf(p), 2);
  // Nothing known from outside: the stops say only what the project's own read says.
  const bare = cir.stopViews(p, c, NOW, "es");
  assert.deepEqual([bare.integracion.state.text, bare.integracion.line], ["2 pasos adelante", "de producción"]);
  assert.equal(bare.produccion.state, undefined, "no claim about production without the deploy read");
  assert.equal(bare.pruebas.state.text, "Nada en pruebas");
  // With the other doors' reads.
  const full = cir.stopViews(p, c, NOW, "es", {
    integration: true,
    published: "2026-11-17T15:12:00Z",
    tests: { ok: true, passed: 6, failed: 0, at: "2026-11-17T17:12:00Z", running: false },
  });
  assert.deepEqual([full.pruebas.state.text, full.pruebas.line, full.pruebas.tone], ["Pasan", "6 de 6 · hace 1 h", "ok"]);
  assert.deepEqual([full.produccion.state.text, full.produccion.line, full.produccion.tone], ["Publicada", "hace 3 h", "ok"]);
  assert.equal(full.publicar.line, "última: hace 3 h");
  // The project's own checks failing on this machine is red too.
  const failed = cir.stopViews(p, c, NOW, "es", { tests: { ok: false, passed: 4, failed: 2, at: "2026-11-17T17:12:00Z", running: false } });
  assert.deepEqual([failed.pruebas.state.text, failed.pruebas.line, failed.pruebas.tone], ["Fallan", "4 de 6 · hace 1 h", "bad"]);
  // No integration branch: the stop says so instead of counting.
  const trunk = cir.stopViews(p, c, NOW, "es", { integration: false, published: null });
  assert.deepEqual([trunk.integracion.state.text, trunk.integracion.line], ["Sin rama de integración", "lo aceptado sale directo"]);
  assert.equal(trunk.produccion.state.text, "Sin publicar todavía");
});

test("I81-5: a project with no code prepared shows the build and deliver stops off, with the reason", () => {
  const p = project({ pedidos: [] });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [fIdea("TND-IDEA1", { stop: "buzon", state: "cola" })], promoted: [] } }));
  const v = cir.stopViews(p, c, NOW, "es", { noCode: true, integration: null });
  for (const s of ["obra", "pruebas", "integracion", "publicar", "produccion"]) assert.equal(v[s].state.text, "Sin código preparado", s);
  assert.equal(v.obra.line, "se prepara en Ajustes");
  assert.equal(v.buzon.line, "1 pedido sin leer", "the thinking side is untouched");
  assert.deepEqual(cir.failingOf(p), []);
  assert.deepEqual(cir.badStretches(cir.geoOf(1000, 524, 0), c, p), []);
});

// ---- PLA-I81-6: what is on its way to the owner, a short screen, a phone

test("I81-6: «Viene hacia ti»: minutes to the next delivery or order from past runs; silent without enough history", () => {
  const { p, c } = busy();
  // PO reads a request (12 of its usual 4 min: at least one more), Research works an idea, Taller builds a step.
  const usual = [
    { role: "product-owner", seconds: 4 * 60, runs: 9 },
    { role: "research", seconds: 45 * 60, runs: 8 },
    { role: "artist", seconds: 20 * 60, runs: 6 },
    { role: "taller", seconds: 40 * 60, runs: 12 },
  ];
  const a = cir.arrivalsOf(p, c, usual, NOW);
  assert.equal(a.known, true);
  assert.deepEqual(a.list, [
    // Taller: 40 − 12 = 28 min left, then no QA seat to wait for: a delivery, on its lane.
    { key: "TND-I1", minutes: 28, kind: "delivery", lane: 0 },
    // Research: 45 − 12 = 33, then Artist 20 and the PO's plan 4: it will ask for the order.
    { key: "TND-IDEA3", minutes: 57, kind: "order", lane: null },
    // The PO is past its usual time: one more minute, then Research, Artist and the plan.
    { key: "TND-IDEA2", minutes: 70, kind: "order", lane: null },
  ]);
  // A seat on the way with too few runs: that thing is left out, the others stay.
  const partial = cir.arrivalsOf(p, c, usual.filter((u) => u.role !== "artist"), NOW);
  assert.deepEqual(partial.list.map((x: any) => x.key), ["TND-I1"]);
  // No history at all: nothing is listed and the Panel says it cannot estimate yet.
  assert.deepEqual(cir.arrivalsOf(p, c, [], NOW), { list: [], known: false });
  assert.deepEqual(cir.arrivalsOf(p, c, [{ role: "taller", seconds: null, runs: 2 }], NOW), { list: [], known: false });
  assert.deepEqual(cir.arrivalsOf(p, c, undefined, NOW), { list: [], known: false });
  // Nobody working: nothing is on its way.
  assert.deepEqual(cir.arrivalsOf(project(), c, usual, NOW).list, []);
  // With a QA seat its usual time is on the way to a delivery.
  const withQa = { ...p, team: [...p.team, member("qa-tienda", "qa")] };
  assert.equal(cir.arrivalsOf(withQa, c, [...usual, { role: "qa", seconds: 5 * 60, runs: 9 }], NOW).list[0].minutes, 33);
});

test("I81-6: the Panel fits a short or narrow box: neighbours never touch, the centre drops what does not fit", () => {
  assert.deepEqual(cir.fitOf(1000, 532), { compact: false, top: 134, bottom: 156, clock: true });
  const small = cir.fitOf(896, 452);
  assert.equal(small.compact, true);
  for (const [w, h] of [[1000, 532], [896, 452], [840, 450], [760, 430]] as const) {
    const g = cir.geoOf(w, h, 3);
    const f = cir.fitOf(w, h);
    const top = ["buzon", "entender", "investigar", "disenar", "planear", "lista"].map((s) => g.at[s][0]);
    const bottom = ["produccion", "publicar", "integracion", "visto", "pruebas"].map((s) => g.at[s][0]);
    for (let i = 1; i < top.length; i++) assert.ok(top[i] - top[i - 1] >= f.top, `${w}: top buttons do not touch`);
    for (let i = 1; i < bottom.length; i++) assert.ok(bottom[i] - bottom[i - 1] >= f.bottom, `${w}: bottom buttons do not touch`);
    // The lanes stay inside the loop and under the centre.
    assert.ok(g.laneAt[2].pruebas[1] > g.inner.top + 150, `${w}x${h}: room over the lanes`);
    assert.ok(g.inner.bottom <= h - cir.GEO.foot + 0.5);
  }
  // On a phone the circuit is a list: every stop once, in the loop's order, grouped the way it is read.
  assert.deepEqual(cir.STOP_GROUPS.flatMap((g: any) => g.stops), cir.STOPS.filter((s: string) => s !== "hecho"));
  assert.deepEqual(cir.STOP_GROUPS.map((g: any) => g.id), ["think", "build", "deliver"]);
});


// ---- the independent review's findings (2026-11-30)

test("I81: «Tu visto bueno» is for deliveries, and they are counted as deliveries", () => {
  // A step that waits on the owner with no delivery (an agent's question on it): it stands where it is built, and
  // the Panel never calls it a delivery.
  const q = project({ tablero: { initiatives: [ini("TND-I1", [tk("TND-10", "te_toca", {}, { reason: "Necesita tu decisión." })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const qc = cir.circuitoOf(cosasOf({ p: q, decisions: [], ficha: { ideas: [], promoted: [] } }), []);
  assert.equal(stopsOf(qc)["TND-I1"], "obra:toca");
  assert.deepEqual(cir.fraseOf(q, qc).you, { kind: "thing", n: 1 });
  const qv = cir.stopViews(q, qc, NOW, "es");
  assert.equal(qv.visto.state.text, "Nada espera");
  assert.deepEqual([qv.obra.tone, qv.obra.line], ["toca", "1 te espera"]);
  // One initiative with three delivered steps: three deliveries, as the list says.
  const three = project({ tablero: { initiatives: [ini("TND-I2", [tk("TND-20", "te_toca"), tk("TND-21", "te_toca"), tk("TND-22", "te_toca")])], loose: [], loose_done: 0, done_initiatives: [] } });
  const ds = [delivery("d20", "TND-20"), delivery("d21", "TND-21"), delivery("d22", "TND-22")];
  const tc = cir.circuitoOf(cosasOf({ p: three, decisions: ds, ficha: { ideas: [], promoted: [] } }), ds);
  assert.equal(stopsOf(tc)["TND-I2"], "visto:toca");
  assert.deepEqual(cir.fraseOf(three, tc).you, { kind: "delivery", n: 3 });
  assert.equal(cir.stopViews(three, tc, NOW, "es").visto.state.text, "3 entregas esperan");
});

test("I81: an initiative with no steps waits for its plan and takes no lane; the plan's move stands at Planear", () => {
  const p = project({ tablero: { initiatives: [ini("TND-I9", [])], loose: [], loose_done: 0, done_initiatives: [] } });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.equal(c.fichas.find((f: any) => f.key === "TND-I9").stop, "planear");
  assert.deepEqual(c.lanes, []);
  assert.equal(cir.stopOf({ key: "jugada", tipo: "jugada", hilo: { tramos: [], at: "construccion" }, grupo: "toca", palanca: { kind: "jugada", action: { kind: "plan", text: "x", label: "Arma el plan" }, decision: null }, decisions: [] }), "planear");
  assert.equal(cir.stopOf({ key: "jugada", tipo: "jugada", hilo: { tramos: [], at: "construccion" }, grupo: "toca", palanca: { kind: "jugada", action: { kind: "start", agent: "taller-tienda", label: "Que empiece" }, decision: null }, decisions: [] }), "obra");
});

test("I81: a stop names who really works there, and a pause does not hide a run that is finishing", () => {
  // The PO runs on an idea that stands at Investigar; Research is free.
  const p = project({ team: [member("po-tienda", "product-owner", "TND-IDEA3"), member("research-tienda", "research")] });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [fIdea("TND-IDEA3", { stop: "investigacion", state: "trabajando" })], promoted: [] } }));
  const v = cir.stopViews(p, c, NOW, "es").investigar;
  assert.deepEqual([v.line, v.lit, v.tone], ["PO · 12 min", 0, "vivo"], "the PO's name, and Research's own dot stays unlit");
  // Taller fixes a red check on a step in review: Pruebas does not say QA is testing.
  const fix = project({ team: [member("taller-tienda", "taller", "TND-10")], tablero: { initiatives: [], loose: [tk("TND-10", "en_revision", {}, { ci: "failure", live: true })], loose_done: 0, done_initiatives: [] } });
  const fc = cir.circuitoOf(cosasOf({ p: fix, decisions: [], ficha: { ideas: [], promoted: [] } }));
  const fv = cir.stopViews(fix, fc, NOW, "es").pruebas;
  assert.notEqual(fv.state.text, "Probando ahora");
  // Paused with a run still going: the run is listed and its stop stays lit; only the sentence says paused.
  const paused = { ...p, paused: true };
  assert.equal(cir.fraseOf(paused, c).main, "paused");
  assert.equal(cir.fraseOf(paused, c).working, 1);
  assert.equal(cir.runsNow(paused, c, [], NOW, "es").length, 1);
  assert.equal(cir.liveStretches(cir.geoOf(1000, 524, 0), c, paused.team).length, 1);
});

test("I81: a line behind a stop never runs into the stop before it, the way in, or the valve's mark", () => {
  for (const [w, h] of [[1000, 532], [896, 452], [640, 420]] as const) {
    const g = cir.geoOf(w, h, 0);
    const many = (stop: string, etapa: string | null) =>
      etapa
        ? project({ tablero: { initiatives: [], loose: Array.from({ length: 9 }, (_, i) => tk(`TND-${i}`, etapa, etapa === "despues" ? { status: "Backlog" } : {})), loose_done: 0, done_initiatives: [] } })
        : project();
    for (const [stop, etapa, ideaStop] of [["buzon", null, "buzon"], ["valvula", "despues", null], ["obra", "lista", null]] as const) {
      const p = many(stop, etapa);
      const ideas = ideaStop ? Array.from({ length: 9 }, (_, i) => fIdea(`TND-IDEA${i}`, { stop: ideaStop, state: "cola" })) : [];
      const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas, promoted: [] } }));
      assert.equal(c.at[stop].length, 9, `${w}: nine at ${stop}`);
      const { tokens, more } = cir.place(g, c);
      const here = tokens.filter((t: any) => t.stop === stop);
      assert.equal(here.length + (more[stop] ?? 0), 9, `${w} ${stop}: drawn plus counted is all of them`);
      // No two tokens on the same point, and every one a gap apart along the track.
      for (let i = 1; i < here.length; i++) assert.ok(Math.hypot(here[i].x - here[i - 1].x, here[i].y - here[i - 1].y) > cir.GEO.gap - 2.5, `${w} ${stop}: token ${i} is not on top of the one before`);
      if (stop === "valvula") assert.ok(here.every((t: any) => t.y >= g.inner.top + cir.GEO.radius - 0.5), `${w}: the line before building stays under the corner and the valve's mark`);
      if (stop === "obra") assert.ok(here.every((t: any) => t.y > g.at.valvula[1] + 6), `${w}: Construcción's line stays under the valve`);
    }
  }
});

test("I81: old addresses for a line of the list stay on the list", () => {
  assert.equal(lib.atOf("?proyecto=tienda&ver=sueltos").tab, "todo");
  assert.equal(lib.atOf("?proyecto=tienda&ver=guardadas").tab, "todo");
  assert.equal(lib.searchOf(lib.atOf("?proyecto=tienda&ver=sueltos")), "?proyecto=tienda&t=todo");
  assert.equal(lib.atOf("?proyecto=tienda&ver=nada").tab, "panel", "anything else that names no thing is just the project");
});

test("I81: «Viene hacia ti» never guesses from another seat's time, and a team's own idea asks for no order", () => {
  const usual = [{ role: "product-owner", seconds: 4 * 60, runs: 9 }, { role: "research", seconds: 45 * 60, runs: 8 }, { role: "artist", seconds: 20 * 60, runs: 6 }, { role: "taller", seconds: 40 * 60, runs: 12 }];
  // Taller on a step in review, no QA seat: what is left of Taller's own run, not zero.
  const p = project({ team: [member("taller-tienda", "taller", "TND-10")], tablero: { initiatives: [], loose: [tk("TND-10", "en_revision", {}, { live: true })], loose_done: 0, done_initiatives: [] } });
  const c = cir.circuitoOf(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }));
  assert.deepEqual(cir.arrivalsOf(p, c, usual, NOW).list, [{ key: "TND-10", minutes: 28, kind: "delivery", lane: null }]);
  // A team's idea (not a request of the owner's) is on nobody's way to «Constrúyelo».
  const team = project({ team: [member("research-tienda", "research", "TND-IDEA7")] });
  const tc = cir.circuitoOf(cosasOf({ p: team, decisions: [], ficha: { ideas: [fIdea("TND-IDEA7", { origin: null, stop: "investigacion", state: "trabajando" })], promoted: [] } }));
  assert.deepEqual(cir.arrivalsOf(team, tc, usual, NOW).list, []);
});

// ---- PLA-204: the bar's count beside «Todo» is the list's and the Panel's

test("PLA-204: the bar, the list and the Panel say the same number of open things; nothing open, no number", async () => {
  const strip = await load("components/corriente/strip.tsx");
  const listas = await load("components/corriente/listas.tsx");
  const todoUi = await load("components/corriente/todo.tsx");
  const { p: base, ficha } = busy();
  // The project's open tickets are another number: an initiative is one thing whatever its steps.
  const p = { ...base, work: { open: 19, in_progress: 1 } };
  const decisions = [delivery("d30", "TND-30"), release()];
  const Bar = ({ of, waits = decisions }: { of: any; waits?: any[] }) =>
    h(strip.ProjectBar, { slug: "tienda", title: "Tienda", lanes: [], tab: "panel", href: (t: string) => `/puerta/${t}`, projectHref: () => "/p", back: "/c", paused: false, pauseHref: "/pausar", open: listas.useAbiertas(of, waits, false) });
  const render = (el: React.ReactElement, read: unknown) => {
    const client = new QueryClient();
    if (read) client.setQueryData(["company-ficha", "tienda", "rows"], read);
    return renderToStaticMarkup(h(QueryClientProvider, { client }, h(MemoryRouter, { initialEntries: ["/ceo"] }, el)));
  };
  const barCount = (out: string) => /data-door="todo"[^>]*>[^<]*<span class="n">(\d+) ABIERTAS?<\/span>/.exec(out)?.[1] ?? null;
  // With the project's read in hand the three agree; while it loads, the bar says what the Panel says.
  for (const read of [ficha, null]) {
    const cosas = cosasOf({ p, decisions, ficha: read });
    assert.notEqual(cosas.abiertas, p.work.open, "the fixture tells things from tickets");
    assert.equal(barCount(render(h(Bar, { of: p }), read)), String(cosas.abiertas), "the bar");
    assert.match(render(h(panelUi.Panel, { p, decisions, now: NOW, links: cardLinks, actOf }), read), new RegExp(`data-abiertas="${cosas.abiertas}"`), "the Panel");
    const links = { open: () => "/x", hecho: "/hecho", pedir: "/pedir" };
    const list = render(h(todoUi.Todo, { p, decisions, links, companyPaused: false }), read);
    // The list draws nothing countable until its read is in: it never shows another number.
    if (read) assert.match(list, new RegExp(`data-abiertas="${cosas.abiertas}"`), "the list");
    else assert.ok(!list.includes("data-abiertas"), "the list waits for its read");
  }
  assert.equal(cosasOf({ p, decisions, ficha }).abiertas, 11);
  // Nothing open: no number beside «Todo», whatever the ticket count says.
  const empty = project({ work: { open: 3, in_progress: 0 } });
  const none = render(h(Bar, { of: empty, waits: [] }), { ideas: [], promoted: [] });
  assert.match(none, /data-door="todo"/);
  assert.equal(barCount(none), null);
  // No project open: no number and no read asked for.
  let asked = 0;
  const Probe = () => (h("i", null, String(listas.useAbiertas(null, [], false))));
  const client = new QueryClient({ defaultOptions: { queries: { queryFn: () => (asked++, null) } } });
  assert.equal(renderToStaticMarkup(h(QueryClientProvider, { client }, h(Probe))), "<i>undefined</i>");
  assert.equal(asked, 0);
  // The page hands the bar that count, not the ticket count.
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(new URL("../ui/src/pages/corriente.tsx", import.meta.url), "utf8");
  assert.match(page, /const abiertas = useAbiertas\(project, decisions, paused\);/);
  assert.match(page, /<ProjectBar[\s\S]*?open=\{abiertas\}[\s\S]*?\/>/);
  assert.ok(!/open=\{project\.work\.open\}/.test(page));
});
