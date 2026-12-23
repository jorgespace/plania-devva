// PLA-I94-3 (PLA-IDEA44): «El recorrido en el tiempo» on the initiative ficha's Resumen. The timeline as data
// (lib/ficha-tiempo.ts): lanes and bars on real times from the idea's stops, the trail and the stopwatch's tramos, the
// owner's diamonds, the ghosts up to «publicado ≈», the Turno ribbon and its totals, the Todo / Construcción scale,
// the ticks and the label placement; and the component rendered with react-dom/server. Hover, clicks, label boxes and
// axe run in the browser pass (.demo/pw/i94-3-tiempo.mts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const tl = await load("lib/ficha-tiempo.ts");
const comp = await load("components/corriente/ficha-tiempo.tsx");
const h = React.createElement;

const T0 = Date.parse("2026-12-07T08:24:00Z");
const MIN = 60_000;
const at = (m: number) => new Date(T0 + m * MIN).toISOString();
const seg = (tramo: string, a: number, b: number) => ({ tramo, from: at(a), to: at(b), ms: (b - a) * MIN });
const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const BY = ["owner", "product-owner", "research", "artist", "product-owner", "product-owner"];
const AT = [0, 3, 5, 8, 12, null];
const step = (n: number, etapa: string, status: string) => ({ key: `ACME-I9-${n}`, title: `Paso número ${n}`, status, phase: n, etapa, pr: null });

/** Four steps: 1 accepted after a send-back, 2 waits for the owner now, 3 and 4 to do. Now is minute 160. */
function building(over: Json = {}): Json {
  return {
    stops: STOPS.map((s, i) => ({ stop: s, state: "done", by: BY[i], at: AT[i] === null ? null : at(AT[i]!), delivered: s !== "lista", doc: null, seen: true, answer: null })),
    trail: [
      { at: at(0), who: "owner", kind: "pedido", text: "x" },
      { at: at(6), who: "product-owner", kind: "pregunta", text: "¿?", stop: "investigacion" },
      { at: at(7), who: "owner", kind: "respuesta", text: "sí", stop: "investigacion" },
      { at: at(23), who: "owner", kind: "construir", text: "Constrúyelo" },
    ],
    decisions: [{ n: 1, question: "Una sola quiniela", options: ["Sí", "No"], recommended: 1, why: "", state: "decided", chosen: 1, at: at(4) }],
    built: {
      key: "ACME-I9",
      title: "x",
      status: "Active",
      version: 1,
      done: 1,
      total: 4,
      can_close: false,
      steps: [step(1, "hecho", "Done"), step(2, "te_toca", "In review"), step(3, "despues", "Backlog"), step(4, "despues", "Backlog")],
      prs: [],
      published_at: null,
      evidence: [],
      tiempo: {
        start: at(27),
        end: null,
        ms: 0,
        before_ms: 27 * MIN,
        totals: {},
        open: true,
        steps: [
          { key: "ACME-I9-1", title: "", start: at(28), end: at(84), ms: 56 * MIN, totals: {}, segments: [seg("construye", 28, 60), seg("verifica", 60, 64), seg("rehace", 64, 72), seg("verifica", 72, 80), seg("dueno", 80, 82), seg("detenido", 82, 84)] },
          { key: "ACME-I9-2", title: "", start: at(86), end: null, ms: 0, totals: {}, segments: [seg("construye", 86, 118), seg("fotos", 118, 128), seg("dueno", 128, 160)] },
          { key: "ACME-I9-3", title: "", start: null, end: null, ms: 0, totals: {}, segments: [] },
          { key: "ACME-I9-4", title: "", start: null, end: null, ms: 0, totals: {}, segments: [] },
        ],
      },
    },
    ...over,
  };
}
const NOW = T0 + 160 * MIN;
const of = (x: Json, kind?: string) => (x.items as Json[]).filter((i) => !kind || i.kind === kind);
const find = (x: Json, title: string) => (x.items as Json[]).find((i) => i.title === title);

test("I94-3: a seat lands on its lane; unknown agents on PO's", () => {
  assert.equal(tl.laneOf("owner"), "you");
  assert.equal(tl.laneOf("product-owner"), "po");
  assert.equal(tl.laneOf("research"), "rs");
  assert.equal(tl.laneOf("artist"), "ar");
  assert.equal(tl.laneOf("taller"), "ta");
  assert.equal(tl.laneOf("plania"), "pl");
  assert.equal(tl.laneOf(null), "po");
});

test("I94-3: an initiative in progress: bars on the stops' and tramos' real times, on the right lanes, with the pages they open", () => {
  const x = tl.timelineOf(building(), NOW);
  // The idea part: each stop from the previous one to its delivery, on its author's lane.
  assert.deepEqual(
    of(x, "work").filter((i: Json) => !String(i.open).startsWith("paso:")).map((i: Json) => [i.lane, i.open, (i.from - T0) / MIN, (i.to - T0) / MIN]),
    [["po", "entendido", 0, 3], ["rs", "investigacion", 3, 5], ["ar", "diseno", 5, 8], ["po", "plan", 8, 12], ["po", "lista", 23, 27]],
  );
  // His turns: the question he answered, his «Constrúyelo», his review of step 1.
  assert.deepEqual(of(x, "wait").map((i: Json) => [i.title, (i.from - T0) / MIN, (i.to - T0) / MIN]), [["Esperó tu respuesta", 6, 7], ["Esperó tu «Constrúyelo»", 12, 23], ["Revisaste el paso 1", 80, 82]]);
  // The build: Taller builds, redoes (striped), Plania checks and takes photos.
  assert.deepEqual(of(x).filter((i: Json) => i.lane === "ta" && i.kind !== "ghost").map((i: Json) => [i.kind, i.title, (i.from - T0) / MIN, (i.to - T0) / MIN]), [["work", "Paso 1 · construir", 28, 60], ["redo", "Paso 1 · rehecho", 64, 72], ["work", "Paso 2 · construir", 86, 118]]);
  assert.deepEqual(of(x).filter((i: Json) => i.lane === "pl" && i.kind !== "ghost").map((i: Json) => i.title), ["Verificó el paso 1", "Verificó el paso 1", "Tomó fotos del paso 2"]);
  // Step 2 waits for him now: the live wait runs to now.
  const live = of(x, "waitLive");
  assert.equal(live.length, 1);
  assert.equal(live[0]!.title, "El paso 2 te espera");
  assert.equal(live[0]!.to, NOW);
  assert.equal(live[0]!.open, "paso:ACME-I9-2");
  // Diamonds: his request, his answers and decision, «Constrúyelo», step 1 accepted. All on Tú.
  assert.deepEqual(of(x, "mark").map((i: Json) => [i.title, i.open, (i.from - T0) / MIN]), [
    ["Lo pediste", "buzon", 0],
    ["Respondiste en Investigación", "investigacion", 7],
    ["Decidiste: Una sola quiniela", "entendido", 4],
    ["Dijiste «Constrúyelo»", "lista", 23],
    ["Aceptaste el paso 1", "paso:ACME-I9-1", 82],
  ]);
  assert.ok(of(x, "mark").every((i: Json) => i.lane === "you"));
  assert.equal(x.open, true);
  assert.equal(x.start, T0);
  assert.equal(x.build, T0 + 27 * MIN);
});

test("I94-3: what is left: ghosts from the average step, then publishing; the estimate is the end of the scale", () => {
  const x = tl.timelineOf(building(), NOW);
  const ghosts = of(x, "ghost");
  // Step 1 took 56 min (28 → 84): steps 3 and 4 get 56 min each from now, publishing 10 min after.
  assert.deepEqual(ghosts.map((g: Json) => [g.lane, g.open]), [["ta", "paso:ACME-I9-3"], ["ta", "paso:ACME-I9-4"], ["pl", "publicado"]]);
  assert.equal(ghosts[1]!.to, NOW + 112 * MIN);
  assert.equal(x.eta, NOW + 122 * MIN);
  assert.equal(x.end, x.eta);
  assert.ok(ghosts.every((g: Json) => g.from >= NOW));
});

test("I94-3: a step being built now is live up to now and its rest is a ghost", () => {
  const d = building();
  d.built.steps[1] = step(2, "construyendo", "In progress");
  d.built.tiempo.steps[1].segments = [seg("construye", 86, 140)];
  const x = tl.timelineOf(d, NOW);
  const live = of(x, "live")[0]!;
  assert.equal(live.title, "Paso 2 · construyendo");
  assert.equal(live.to, NOW);
  const rest = find(x, "Paso 2 · lo que falta")!;
  assert.equal(rest.kind, "ghost");
  assert.equal(rest.from, NOW);
});

test("I94-3: a step sent back gets «Pediste cambios»", () => {
  const d = building();
  d.built.tiempo.steps[0].segments = [seg("construye", 28, 60), seg("dueno", 60, 64), seg("rehace", 64, 72), seg("dueno", 72, 80)];
  const x = tl.timelineOf(d, NOW);
  assert.deepEqual(of(x, "mark").filter((i: Json) => i.open === "paso:ACME-I9-1").map((i: Json) => i.title), ["Pediste cambios en el paso 1", "Aceptaste el paso 1"]);
});

test("I94-3: a finished initiative: no now, no ghosts, the line at its publication", () => {
  const d = building();
  d.built.published_at = at(200);
  d.built.steps = d.built.steps.map((s: Json) => ({ ...s, etapa: "publicado", status: "Released" }));
  d.built.tiempo.steps[1].end = at(150);
  d.built.tiempo.steps[1].segments = [seg("construye", 86, 118), seg("dueno", 118, 150)];
  const x = tl.timelineOf(d, NOW + 600 * MIN);
  assert.equal(x.open, false);
  assert.equal(of(x, "ghost").length, 0);
  assert.equal(of(x, "waitLive").length, 0);
  assert.equal(x.eta, null);
  assert.equal(x.published, T0 + 200 * MIN);
  assert.equal(x.end, T0 + 200 * MIN);
  // The ribbon ends at the publication, not at now.
  assert.equal(x.ribbon.at(-1).to, T0 + 200 * MIN);
});

test("I94-3: the Turno ribbon covers start to now without holes, agents beat Plania beat the owner, and the totals are its pieces", () => {
  const x = tl.timelineOf(building(), NOW);
  const r = x.ribbon as Json[];
  assert.equal(r[0]!.from, x.start);
  assert.equal(r.at(-1)!.to, NOW);
  for (let i = 1; i < r.length; i++) assert.equal(r[i]!.from, r[i - 1]!.to, "no holes");
  for (let i = 1; i < r.length; i++) assert.notEqual(r[i]!.turn, r[i - 1]!.turn, "neighbours merged");
  const sum = (k: string) => r.filter((p) => p.turn === k).reduce((a, p) => a + p.to - p.from, 0);
  for (const k of tl.TURNS) assert.equal(x.totals[k], sum(k), k);
  assert.equal(x.totals.ag + x.totals.you + x.totals.pl + x.totals.no, NOW - x.start);
  // Minute by minute, from the fixture: agents 0–12 (his 6–7 answer falls inside Artist's 5–8), 23–27, 28–60, 64–72,
  // 86–118; Plania 60–64, 72–80, 118–128; him 12–23, 80–82, 128–160; nobody 27–28 and 82–86.
  assert.equal(x.totals.ag / MIN, 12 + 4 + 32 + 8 + 32);
  assert.equal(x.totals.pl / MIN, 4 + 8 + 10);
  assert.equal(x.totals.you / MIN, 11 + 2 + 32);
  assert.equal(x.totals.no / MIN, 1 + 4);
  assert.equal(tl.totalsLine(x.totals), "Tú 45 min · agentes 1 h 28 · Plania 22 min");
  // Overlap: a Taller bar over his wait is the agents' turn.
  assert.deepEqual(tl.turnsOf([{ lane: "you", kind: "wait", from: 0, to: 10 }, { lane: "ta", kind: "work", from: 5, to: 8 }], 0, 12).map((p: Json) => [p.turn, p.from, p.to]), [["you", 0, 5], ["ag", 5, 8], ["you", 8, 10], ["no", 10, 12]]);
});

test("I94-3: Todo gives the idea part 26 % with its stretch factor; Construcción is linear from the build start", () => {
  const x = tl.timelineOf(building(), NOW);
  const todo = tl.scaleOf(x, "todo");
  assert.equal(todo.split, 26);
  assert.equal(todo.at(x.start), 0);
  assert.ok(Math.abs(todo.at(x.build) - 26) < 1e-9);
  assert.ok(Math.abs(todo.at(x.end) - tl.RIGHT) < 1e-9);
  // 27 min in 26 %, 255 min in 71 %: the idea part is stretched about ×3.
  assert.equal(tl.factorText(todo.factor), "×3");
  const obra = tl.scaleOf(x, "obra");
  assert.equal(obra.split, null);
  assert.equal(obra.from, x.build);
  assert.ok(Math.abs(obra.at(x.build)) < 1e-9);
  const mid = (x.build + x.end) / 2;
  assert.ok(Math.abs(obra.at(mid) - tl.RIGHT / 2) < 1e-9, "linear");
  // In Construcción the idea's bars are out of view and a bar across the start is clipped.
  assert.equal(tl.placeOf(obra, find(x, "Entendido")), null);
  assert.equal(tl.placeOf(obra, { from: x.build - 5 * MIN, to: x.build + 5 * MIN, kind: "work" }).l, 0);
  assert.equal(tl.factorText(null), "");
  assert.equal(tl.factorText(1.1), "");
  assert.equal(tl.factorText(0.25), "÷4");
});

test("I94-3: ticks are round local times along the build part, never on the idea part", () => {
  const x = tl.timelineOf(building(), NOW);
  const sc = tl.scaleOf(x, "todo");
  const ticks = tl.ticksOf(sc, 1000, "UTC");
  assert.ok(ticks.length >= 2);
  assert.ok(ticks.every((k: Json) => k.x >= 26 - 1e-9 && k.x <= 100));
  assert.ok(ticks.every((k: Json) => /^\d\d:\d\d$/.test(k.label)));
  const step = ticks[1].t - ticks[0].t;
  assert.ok([15, 20, 30, 60, 120].includes(step / MIN), String(step / MIN));
  assert.equal(new Date(ticks[0].t).getUTCMinutes() % (step / MIN > 60 ? 60 : step / MIN), 0);
});

test("I94-3: labels never touch: ticks under «ahora» or «publicado» are dropped, and those two make room for each other", () => {
  const W = 1000;
  const placed = tl.fitLabels(
    [
      { id: "k1", x: 300, w: 40, anchor: "center", prio: 1 },
      { id: "k2", x: 500, w: 40, anchor: "center", prio: 1 },
      { id: "k3", x: 990, w: 40, anchor: "center", prio: 1 },
      { id: "now", x: 510, w: 80, anchor: "center", prio: 3 },
      { id: "end", x: 1000, w: 120, anchor: "end", prio: 3 },
    ],
    W,
  );
  const ids = placed.map((p: Json) => p.id).sort();
  assert.deepEqual(ids, ["end", "k1", "now"]);
  for (const a of placed) {
    assert.ok(a.left >= 0 && a.left + a.w <= W, `${a.id} inside`);
    for (const b of placed) if (a !== b) assert.ok(a.left + a.w <= b.left || b.left + b.w <= a.left, `${a.id} × ${b.id}`);
  }
  // «ahora» right on «publicado»: both kept, side by side.
  const both = tl.fitLabels([{ id: "now", x: 960, w: 80, anchor: "center", prio: 3 }, { id: "end", x: 1000, w: 120, anchor: "end", prio: 3 }], W);
  assert.equal(both.length, 2);
  assert.ok(both[0].left + both[0].w <= both[1].left || both[1].left + both[1].w <= both[0].left);
  assert.ok(both.every((p: Json) => p.left >= 0 && p.left + p.w <= W));
});

test("I94-3: bars that overlap on a lane share it in rows; a bar that overlaps nothing keeps the whole lane", () => {
  const rows = tl.rowsOf([
    { id: "a", lane: "ta", kind: "work", from: 0, to: 10 },
    { id: "b", lane: "ta", kind: "work", from: 5, to: 15 },
    { id: "c", lane: "ta", kind: "work", from: 12, to: 20 },
    { id: "d", lane: "pl", kind: "work", from: 0, to: 10 },
    { id: "e", lane: "ta", kind: "ghost", from: 30, to: 40 },
  ]);
  assert.deepEqual([rows.get("a"), rows.get("b"), rows.get("c"), rows.get("d"), rows.get("e")], [{ row: 0, rows: 2 }, { row: 1, rows: 2 }, { row: 0, rows: 2 }, { row: 0, rows: 1 }, { row: 0, rows: 1 }]);
});

test("I94-6: bars drawn at their minimum width split into rows even when their times do not overlap", () => {
  // At 1000 px, 0.2% is 2 px: «Entendido» at 10% and «Plan» at 10.6% are both drawn 12 px wide and would cover each other.
  const at = (l: number) => ({ l, w: 0.2 });
  const rows = tl.screenRows(
    [
      { it: { id: "ent", lane: "po", kind: "work" }, at: at(10) },
      { it: { id: "plan", lane: "po", kind: "work" }, at: at(10.6) },
      { it: { id: "far", lane: "po", kind: "work" }, at: at(40) },
    ],
    1000,
  );
  assert.deepEqual([rows.get("ent"), rows.get("plan"), rows.get("far")], [{ row: 0, rows: 2 }, { row: 1, rows: 2 }, { row: 0, rows: 1 }]);
});

test("I94-3: old data shows gaps: no stopwatch, no segments, no times — never a broken bar", () => {
  const d = building();
  delete d.built.tiempo;
  const x = tl.timelineOf(d, NOW);
  assert.equal(of(x).filter((i: Json) => String(i.open).startsWith("paso:")).length, 0);
  assert.equal(x.eta, null);
  assert.ok(x.items.length > 0, "the idea part still shows");
  // The build part is a gap, not nobody's turn: the ribbon stops at the last known time.
  assert.deepEqual(x.gap, { from: T0 + 23 * MIN, to: NOW }); // from his «Constrúyelo»
  assert.equal(x.ribbon.at(-1).to, T0 + 23 * MIN);
  assert.equal(x.totals.no, 0);
  // Segments missing or with bad dates.
  const e = building();
  e.built.tiempo.steps = e.built.tiempo.steps.map((s: Json) => ({ ...s, segments: undefined }));
  e.built.tiempo.steps[0].segments = [{ tramo: "construye", from: "nope", to: at(5), ms: 0 }];
  const y = tl.timelineOf(e, NOW);
  assert.ok(y.items.every((i: Json) => Number.isFinite(i.from) && Number.isFinite(i.to) && i.to >= i.from));
  // Nothing at all: an initiative that never was an idea, no stopwatch.
  const z = tl.timelineOf({ stops: STOPS.map((s) => ({ stop: s, state: "done", by: null, at: null, delivered: false, doc: null, seen: false, answer: null })), trail: [], built: { ...building().built, tiempo: undefined } }, NOW);
  assert.equal(z.items.length, 0);
  assert.equal(tl.timelineOf(building(), NOW).gap, null);
  assert.equal(z.start, null);
  assert.deepEqual(z.ribbon, []);
  const sc = tl.scaleOf(z, "todo");
  assert.ok(Number.isFinite(sc.at(NOW)));
  assert.equal(tl.totalsLine(z.totals), "Tú 0 min · agentes 0 min · Plania 0 min");
});

test("I94-3: a tooltip line: times, duration and note; «≈» for an estimate", () => {
  assert.equal(tl.subOf({ from: T0 + 28 * MIN, to: T0 + 60 * MIN, kind: "work", note: "Paso uno" }, "UTC"), "08:52 – 09:24 · 32 min · Paso uno");
  assert.equal(tl.subOf({ from: T0, to: T0 + 90 * MIN, kind: "ghost", note: null }, "UTC"), "≈ 08:24 – 09:54 · 1 h 30");
  assert.equal(tl.subOf({ from: T0, to: T0, kind: "mark", note: "Sí" }, "UTC"), "08:24 · Sí");
});

test("I94-3: the component: six lanes with avatars, bars as labelled buttons, diamonds, the ribbon, the switch", () => {
  const d = building();
  const html = renderToStaticMarkup(
    h(comp.Tiempo, { d, now: NOW, timeZone: "UTC", compact: false, riel: { order: ["resumen", "buzon", "entendido", "investigacion", "diseno", "plan", "lista", "construccion", "paso:ACME-I9-1", "paso:ACME-I9-2", "paso:ACME-I9-3", "paso:ACME-I9-4", "publicado"] }, go: () => {} }),
  );
  for (const lane of ["you", "po", "rs", "ar", "ta", "pl"]) assert.ok(html.includes(`data-lane="${lane}"`), lane);
  for (const name of ["Tú", "PO", "Research", "Artist", "Taller", "Plania"]) assert.ok(html.includes(`</b>${name}</div>`), name);
  assert.ok(html.includes('aria-label="Paso 1 · rehecho, 09:28 – 09:36 · 8 min · Paso número 1"'));
  assert.ok(html.includes("ft-k-redo") && html.includes("ft-k-waitLive") && html.includes("ft-k-ghost") && html.includes("ft-dia"));
  assert.equal((html.match(/class="ft-dia/g) ?? []).length, 5);
  assert.ok(html.includes('aria-pressed="true"') && html.includes(">Todo<") && html.includes(">Construcción<"));
  assert.ok(html.includes("Tú 45 min · agentes 1 h 28 · Plania 22 min"));
  assert.ok(html.includes('class="ft-now"'), "the now line while open");
  assert.ok(!/[A-Z]+-I\d/.test(html.replace(/data-open="[^"]*"/g, "")), "no ticket keys on screen");
  // Nothing timed: the empty line, no error.
  const empty = renderToStaticMarkup(h(comp.Tiempo, { d: { stops: [], trail: [], built: { ...d.built, tiempo: undefined, steps: [] } }, now: NOW, compact: true, riel: { order: ["resumen"] }, go: () => {} }));
  assert.ok(empty.includes("Todavía no hay tiempos que mostrar."));
  assert.ok(empty.includes("ft-compact"));
});

test("I94-3: the timeline's CSS is by class only, every rule prefixed .ft, and reduced motion stops its animations", () => {
  const css = readFileSync(new URL("../ui/src/ficha-tiempo.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/(^|[\s,>}])(span|b|i|div|button|ul|li)\s*[{,:]/m.test(css), "no bare element selector");
  const selectors = [...css.matchAll(/(^|})\s*([^{}@]+)\{/g)].map((m) => m[2]!.trim()).filter((s) => !/^(from|to|\d+%)/.test(s));
  for (const s of selectors) for (const part of s.split(",")) assert.match(part.trim(), /^\.ft/, part);
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{[^}]*ft-k-waitLive[^}]*ft-now-dot[^}]*animation: none/);
});
