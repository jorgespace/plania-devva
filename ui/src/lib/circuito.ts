// PLA-I81 (PLA-IDEA40): the project's Panel draws the project as a closed circuit, read clockwise: think on top
// (Buzón … Lista), build on the right (Antes de construir, Construcción), deliver on the bottom (Pruebas, Tu visto
// bueno, Integración, Publicar, Producción), done on the left (Hecho) and back to the owner. This file is the circuit's
// geometry and its rules, pure, so the tests call it without a browser. The things on it come from lib/cosas.ts, the
// same read the list (Todo) uses, so the two can never disagree.
import type { Decision, OrgMember, OrgProject, PanelUsual } from "./api";
import type { Cosa, Cosas } from "./cosas";
import { seatName } from "./corriente";
import { getLanguage, words, type Language } from "./i18n.js";
import { PANEL } from "./panel-words";
import { ago } from "./time";
import { machineWaits } from "./a-la-vez";

export const STOPS = ["buzon", "entender", "investigar", "disenar", "planear", "lista", "valvula", "obra", "pruebas", "visto", "integracion", "publicar", "produccion", "hecho"] as const;
export type Stop = (typeof STOPS)[number];
/** The stops a lane passes through: each initiative under construction runs on its own lane from Construcción to
 *  Integración (one copy of the project per initiative). */
export const LANE_STOPS = ["obra", "pruebas", "visto"] as const;
export type LaneStop = (typeof LANE_STOPS)[number];
export const MAX_LANES = 3;

// ---- geometry

export type Pt = readonly [number, number];
/** A path as points with the length walked at each one. */
export type Route = { p: Pt[]; cum: number[] };

/** Fixed measures, in px (the accepted canvas, 1000×524 at a 1440 px window). */
export const GEO = {
  /** The loop's left and right edges, from the box's sides. */
  side: 24,
  /** The top line: the stop names sit above it. */
  top: 58,
  /** Room under the bottom line for the stop names and their state. */
  foot: 100,
  radius: 48,
  /** Lane spacing, inward from the main line. */
  lane: 13,
  /** Tokens in line behind a stop. */
  gap: 13,
  /** How many tokens a stop draws before it shows a count instead. */
  cap: 6,
} as const;

const TOP_X = { buzon: 0.15, entender: 0.29, investigar: 0.43, disenar: 0.57, planear: 0.71, lista: 0.85 } as const;
const BOTTOM_X = { pruebas: 0.85, visto: 0.69, integracion: 0.53, publicar: 0.37, produccion: 0.21 } as const;

const quad = (a: Pt, c: Pt, b: Pt, n = 10): Pt[] => {
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return out;
};
const cubic = (a: Pt, c: Pt, e: Pt, b: Pt, n = 12): Pt[] => {
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * u * a[0] + 3 * u * u * t * c[0] + 3 * u * t * t * e[0] + t * t * t * b[0], u * u * u * a[1] + 3 * u * u * t * c[1] + 3 * u * t * t * e[1] + t * t * t * b[1]]);
  }
  return out;
};
const routeOf = (p: Pt[]): Route => {
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1]! + Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
  return { p, cum };
};

/** How far along a route the point nearest to (x, y) is. */
export function along(r: Route, x: number, y: number): number {
  let best = Infinity;
  let s = 0;
  for (let i = 1; i < r.p.length; i++) {
    const a = r.p[i - 1]!;
    const b = r.p[i]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
    const d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
    if (d < best) {
      best = d;
      s = r.cum[i - 1]! + t * (r.cum[i]! - r.cum[i - 1]!);
    }
  }
  return s;
}

/** The point at distance s along a route (clamped to its ends). */
export function pointAt(r: Route, s: number): Pt {
  const end = r.cum[r.cum.length - 1]!;
  const d = Math.max(0, Math.min(end, s));
  let i = 1;
  while (i < r.cum.length - 1 && r.cum[i]! < d) i++;
  const a = r.p[i - 1]!;
  const b = r.p[i]!;
  const span = r.cum[i]! - r.cum[i - 1]! || 1;
  const f = Math.max(0, Math.min(1, (d - r.cum[i - 1]!) / span));
  return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
}

const n1 = (v: number) => Math.round(v * 10) / 10;

/** The stretch of a route between two distances, as an SVG path. */
export function stretch(r: Route, from: number, to: number): string {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const pts: Pt[] = [pointAt(r, a)];
  for (let i = 0; i < r.p.length; i++) if (r.cum[i]! > a && r.cum[i]! < b) pts.push(r.p[i]!);
  pts.push(pointAt(r, b));
  return pts.map((p, i) => `${i ? "L" : "M"}${n1(p[0])} ${n1(p[1])}`).join("");
}

export type Geo = {
  w: number;
  h: number;
  /** The closed loop. */
  track: string;
  /** One path per lane drawn (0 to MAX_LANES), from the fork after «Antes de construir» to the merge at Integración. */
  lanes: string[];
  /** Where each stop sits on the main line. */
  at: Record<Stop, Pt>;
  /** The owner's mark, on the left side above Hecho. */
  tu: Pt;
  /** Where each lane crosses Construcción, Pruebas and Tu visto bueno. */
  laneAt: Record<LaneStop, Pt>[];
  /** The way a thing travels: route[0] the main line; route[k + 1] through lane k. Each from the Buzón's side to Hecho. */
  routes: Route[];
  /** The distance of every stop along each route. */
  stopS: Record<Stop, number>[];
  /** Where the right side starts (after the top-right corner, under the valve's mark): the line before building
   *  stays below it. */
  valveFrom: number;
  /** The loop's inner box, for what is written inside it. */
  inner: { left: number; right: number; top: number; bottom: number };
};

/** The circuit for a box of w × h px, with `lanes` lanes drawn. */
export function geoOf(w: number, h: number, lanes = 0): Geo {
  const n = Math.max(0, Math.min(MAX_LANES, Math.floor(lanes)));
  const x0 = GEO.side;
  const x1 = w - GEO.side;
  const y0 = GEO.top;
  const y1 = Math.max(y0 + 2 * GEO.radius + 40, h - GEO.foot);
  const r = GEO.radius;
  const mid = y1 - y0;
  const at = {} as Record<Stop, Pt>;
  for (const [k, f] of Object.entries(TOP_X)) at[k as Stop] = [n1(w * f), y0];
  for (const [k, f] of Object.entries(BOTTOM_X)) at[k as Stop] = [n1(w * f), y1];
  at.valvula = [x1, n1(y0 + Math.min(94, mid * 0.26))];
  at.obra = [x1, n1(y0 + mid * 0.5)];
  at.hecho = [x0, n1(y0 + mid * 0.72)];
  const tu: Pt = [x0, n1(y0 + mid * 0.25)];
  const track = `M${x0 + r} ${y0}H${x1 - r}Q${x1} ${y0} ${x1} ${y0 + r}V${y1 - r}Q${x1} ${y1} ${x1 - r} ${y1}H${x0 + r}Q${x0} ${y1} ${x0} ${y1 - r}V${y0 + r}Q${x0} ${y0} ${x0 + r} ${y0}Z`;

  // The fork sits a little under the valve; the merge just before Integración.
  const fork: Pt = [x1, n1(at.valvula[1] + 16)];
  const mx = at.integracion[0];
  // The way in starts on the left side and comes round the corner: a long line at the Buzón has room behind it.
  const head: Pt[] = [[x0, y0 + r + 70], [x0, y0 + r], ...quad([x0, y0 + r], [x0, y0], [x0 + r, y0]), [x1 - r, y0], ...quad([x1 - r, y0], [x1, y0], [x1, y0 + r])];
  const tail: Pt[] = [[x0 + r, y1], ...quad([x0 + r, y1], [x0, y1], [x0, y1 - r]), at.hecho];
  const main = routeOf([...head, [x1, y1 - r], ...quad([x1, y1 - r], [x1, y1], [x1 - r, y1]), ...tail]);
  const routes: Route[] = [main];
  const lanePaths: string[] = [];
  const laneAt: Record<LaneStop, Pt>[] = [];
  for (let k = 0; k < n; k++) {
    const off = GEO.lane * (k + 1);
    const lx = x1 - off;
    const ly = y1 - off;
    const start: Pt = [lx, n1(fork[1] + 28 + 2 * k)];
    const c1: Pt = [x1, n1(fork[1] + 14 + 4 * k)];
    const c2: Pt = [lx, n1(fork[1] + 14 - 4 * k)];
    const corner = Math.max(4, r - off);
    const straight: Pt = [n1(mx + 66 + 8 * k), ly];
    const join: Pt = [n1(mx + 22 - 4 * k), y1];
    const m1: Pt = [n1(mx + 46 + 4 * k), ly];
    const m2: Pt = [n1(mx + 42), y1];
    lanePaths.push(
      `M${fork[0]} ${fork[1]}C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${start[0]} ${start[1]}V${n1(ly - corner)}Q${lx} ${ly} ${n1(lx - corner)} ${ly}H${straight[0]}C${m1[0]} ${m1[1]} ${m2[0]} ${m2[1]} ${join[0]} ${join[1]}`,
    );
    laneAt.push({ obra: [lx, at.obra[1]], pruebas: [at.pruebas[0], ly], visto: [at.visto[0], ly] });
    routes.push(
      routeOf([
        ...head,
        fork,
        ...cubic(fork, c1, c2, start),
        [lx, ly - corner],
        ...quad([lx, ly - corner], [lx, ly], [lx - corner, ly]),
        straight,
        ...cubic(straight, m1, m2, join),
        ...tail,
      ]),
    );
  }
  const stopS = routes.map((route, i) => {
    const s = {} as Record<Stop, number>;
    for (const k of STOPS) {
      const lane = i > 0 && (LANE_STOPS as readonly string[]).includes(k) ? laneAt[i - 1]![k as LaneStop] : at[k];
      s[k] = along(route, lane[0], lane[1]);
    }
    return s;
  });
  return { w, h, track, lanes: lanePaths, at, tu, laneAt, routes, stopS, valveFrom: along(main, x1, y0 + r), inner: { left: x0, right: x1, top: y0, bottom: y1 } };
}

// ---- the things on the circuit (PLA-I81-2)


/** How a thing looks on the line: it waits on the owner, someone works it now, it waits its turn, nobody moves it. */
export type Tono = "toca" | "vivo" | "fila" | "quieto";
export const TONOS: Tono[] = ["toca", "vivo", "fila", "quieto"];
const TONO: Record<Cosa["grupo"], Tono> = { toca: "toca", mueve: "vivo", fila: "fila", quieto: "quieto" };

/** One open thing of the project (a row of the list, lib/cosas.ts) at its stop. */
export type Ficha = {
  /** Unique on the circuit (two rows of the list can share a key; the second gets a suffix). The thing's own key is `cosa.key`. */
  key: string;
  title: string;
  tono: Tono;
  stop: Stop;
  lane: number | null;
  cosa: Cosa;
  /** How many deliveries of this thing wait for the owner's acceptance (a step that waits on him for another reason is not one). */
  deliveries: number;
};

const IDEA_STOP: Record<string, Stop> = { buzon: "buzon", entendido: "entender", investigacion: "investigar", diseno: "disenar", plan: "planear", lista: "lista", valvula: "valvula" };
/** Where a step stands by its stage (src/api/etapa.ts). What does not move by itself waits before building. */
const ETAPA_STOP: Record<string, Stop> = {
  despues: "valvula",
  pospuesto: "valvula",
  en_espera: "valvula",
  bloqueado: "valvula",
  sin_dueno: "valvula",
  lista: "obra",
  construyendo: "obra",
  devuelto: "obra",
  en_qa: "pruebas",
  en_revision: "pruebas",
  te_toca: "visto",
  integrado: "integracion",
  publicado: "produccion",
  hecho: "produccion",
};

/** The stop a thing stands at. The same thing the list shows, read for its place on the circuit. */
export function stopOf(c: Cosa, deliveries = c.palanca?.kind === "entregas" ? c.palanca.ids.length : 0): Stop {
  const lever = c.palanca?.kind;
  if (c.tipo === "publicar") return "publicar";
  if (lever === "reenviar") return "buzon";
  if (c.hilo.tramos.length === 0) {
    if (c.tipo === "pedido" || c.tipo === "idea") {
      // A request whose plan is ready waits for the owner's «Constrúyelo»: that is the valve.
      if (c.hilo.at === "valvula" || lever === "construir") return "valvula";
      return IDEA_STOP[c.hilo.at] ?? "buzon";
    }
    // An initiative with no steps yet, or the move that asks for a plan: it waits for its plan.
    if (c.tipo === "iniciativa" || (c.palanca?.kind === "jugada" && c.palanca.action.kind === "plan")) return "planear";
    // A decision with no row of its own, or a teammate to start: where the work is.
    return "obra";
  }
  if (lever === "cerrar") return "produccion";
  if (lever === "entregar") return "pruebas";
  // «Tu visto bueno» is for deliveries. A step that waits on the owner for another reason (a question, a hold)
  // stands where it is being built.
  if (c.grupo === "toca" && deliveries > 0) return "visto";
  if (c.grupo === "toca" && c.hilo.tramos.some((x) => x.tono === "toca")) return "obra";
  const tono = TONO[c.grupo];
  // The step that puts the thing in its group; else its first step still open.
  const t = c.hilo.tramos.find((x) => x.tono === tono) ?? c.hilo.tramos.find((x) => x.tono !== "hecho");
  if (t) return ETAPA_STOP[t.etapa] ?? "obra";
  // Every step landed and the thing is still open: it waits to be published or closed.
  return c.hilo.tramos.some((x) => x.etapa === "integrado") ? "integracion" : "produccion";
}

const ORDER: Record<Tono, number> = { vivo: 0, toca: 1, fila: 2, quieto: 3 };
const byKey = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export type Circuito = {
  fichas: Ficha[];
  /** The things at each stop, in the order they stand: the one being worked first, then what waits on the owner,
   *  then the line, then what is quiet; the longest waiting first. */
  at: Record<Stop, Ficha[]>;
  /** The initiatives under construction that have a lane, in lane order. */
  lanes: Ficha[];
  /** Initiatives under construction beyond the lanes drawn (they ride the main line and are counted). */
  lanesOver: number;
  counts: Record<Tono, number> & { total: number };
};

/** A decision that is a delivery to accept (the list's own rule, lib/cosas.ts). */
const isDelivery = (d: Pick<Decision, "kind" | "actions">) => (d.kind === "deliverable" || d.kind === "pr") && d.actions.some((a) => a === "aceptar" || a === "fusionar");

/** Every open thing of the project at its stop. `cosas` is the list's own read, so the totals are the list's.
 *  `decisions` tells a delivery from any other thing that waits on the owner; without them a thing's own lever does. */
export function circuitoOf(cosas: Cosas, decisions: Decision[] = []): Circuito {
  const delivery = new Set(decisions.filter(isDelivery).map((d) => d.id));
  const used = new Map<string, number>();
  const fichas: Ficha[] = cosas.grupos.flatMap((g) =>
    g.cosas.map((c) => {
      const lever = c.palanca?.kind === "entregas" ? c.palanca.ids.length : 0;
      const deliveries = c.grupo === "toca" ? Math.max(lever, c.decisions.filter((id) => delivery.has(id)).length) : 0;
      const n = used.get(c.key) ?? 0;
      used.set(c.key, n + 1);
      return { key: n ? `${c.key}#${n}` : c.key, title: c.title, tono: TONO[c.grupo], stop: stopOf(c, deliveries), lane: null, cosa: c, deliveries };
    }),
  );
  const building = fichas.filter((f) => f.cosa.tipo === "iniciativa" && f.cosa.hilo.tramos.length > 0 && (LANE_STOPS as readonly string[]).includes(f.stop)).sort((a, b) => byKey(a.key, b.key));
  const lanes = building.slice(0, MAX_LANES);
  lanes.forEach((f, k) => (f.lane = k));
  const at = {} as Record<Stop, Ficha[]>;
  for (const s of STOPS) at[s] = [];
  for (const f of fichas) at[f.stop].push(f);
  for (const s of STOPS) at[s].sort((a, b) => ORDER[a.tono] - ORDER[b.tono] || (a.cosa.since ?? "9").localeCompare(b.cosa.since ?? "9") || byKey(a.key, b.key));
  const counts = { total: fichas.length, toca: 0, vivo: 0, fila: 0, quieto: 0 };
  for (const f of fichas) counts[f.tono]++;
  return { fichas, at, lanes, lanesOver: building.length - lanes.length, counts };
}

/** A thing drawn on the line. */
export type Token = { key: string; tono: Tono; stop: Stop; lane: number | null; x: number; y: number };

/** Where each thing is drawn. A thing with a lane sits where its lane crosses its stop; the rest stand in line behind
 *  their stop on the main line, and past the cap a stop shows a count instead (`more`). */
export function place(geo: Geo, c: Circuito): { tokens: Token[]; more: Partial<Record<Stop, number>> } {
  const tokens: Token[] = [];
  const more: Partial<Record<Stop, number>> = {};
  const sAt = geo.stopS[0]!;
  for (const [n, s] of STOPS.entries()) {
    // The line behind a stop never reaches the stop before it (nor the way in, nor the valve's mark).
    const from = s === "valvula" ? geo.valveFrom : n === 0 ? 0 : sAt[STOPS[n - 1]!];
    const room = Math.max(1, Math.min(GEO.cap, Math.floor((sAt[s] - from - 6) / GEO.gap)));
    let i = 0;
    for (const f of c.at[s]) {
      if (f.lane !== null && f.lane < geo.lanes.length) {
        const p = geo.laneAt[f.lane]![s as LaneStop];
        tokens.push({ key: f.key, tono: f.tono, stop: s, lane: f.lane, x: p[0], y: p[1] });
        continue;
      }
      if (i >= room) {
        more[s] = (more[s] ?? 0) + 1;
        continue;
      }
      const p = pointAt(geo.routes[0]!, geo.stopS[0]![s] - GEO.gap * i);
      tokens.push({ key: f.key, tono: f.tono, stop: s, lane: null, x: n1(p[0]), y: n1(p[1]) });
      i++;
    }
  }
  return { tokens, more };
}

/** The stop after each one, the way a thing travels. */
const NEXT: Partial<Record<Stop, Stop>> = { entender: "investigar", investigar: "disenar", disenar: "planear", planear: "lista", obra: "pruebas", pruebas: "visto", integracion: "publicar" };

/** The stretches where work moves now: from each stop where someone works to the next one, on its lane if it has
 *  one. A thing that moves counts, and so does a teammate running on a step of a thing that stands elsewhere. */
export function liveStretches(geo: Geo, c: Circuito, team: Pick<OrgMember, "state" | "now">[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (f: Ficha, from: Stop) => {
    const to = NEXT[from];
    if (!to) return;
    const r = f.lane !== null && f.lane < geo.lanes.length && (LANE_STOPS as readonly string[]).includes(from) ? f.lane + 1 : 0;
    const id = `${r}:${from}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(stretch(geo.routes[r]!, geo.stopS[r]![from], geo.stopS[r]![to]));
  };
  for (const f of c.fichas) if (f.tono === "vivo") add(f, f.stop);
  for (const m of team) {
    const w = workOf(m, c);
    if (w) add(w.ficha, w.stop);
  }
  return out;
}

// ---- who works where

/** The seat that works each stop (the others are the owner's, or nobody's). */
export const STOP_ROLE: Partial<Record<Stop, string>> = { entender: "product-owner", investigar: "research", disenar: "artist", planear: "product-owner", obra: "taller", pruebas: "qa" };

/** Where a running teammate works: the thing, the step of it (when it works a step) and the stop. A step has its own
 *  stop: Taller can build one step of an initiative while another step of it waits on the owner. */
export function workOf(m: Pick<OrgMember, "state" | "now">, c: Circuito): { ficha: Ficha; stop: Stop; step: Cosa["hilo"]["tramos"][number] | null } | null {
  const key = m.state === "running" ? m.now?.ticket : null;
  if (!key) return null;
  for (const f of c.fichas) {
    if (f.cosa.key === key) return { ficha: f, stop: f.stop, step: null };
    const step = f.cosa.hilo.tramos.find((t) => t.key === key);
    if (step) return { ficha: f, stop: ETAPA_STOP[step.etapa] ?? f.stop, step };
  }
  return null;
}

/** The teammates working at this stop now. */
export function workersAt(p: Pick<OrgProject, "team">, c: Circuito, s: Stop): OrgMember[] {
  return p.team.filter((m) => workOf(m, c)?.stop === s);
}

/** Minutes since an ISO time, never negative. */
export const minutesSince = (iso: string | null | undefined, now: number): number => (iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)) : 0);

// ---- the sentence and the bar

// PLA-I82-1: machine, present only when queued work waits for the machine (memory or disk), not for the project.
export type Frase = {
  main: "empty" | "paused" | "full" | "moving" | "still";
  working: number;
  you: { kind: "none" | "delivery" | "publish" | "thing"; n: number };
  machine?: { n: number; short: "memory" | "disk" | null };
};

/** What the centre says: how the project is doing, and in amber what waits on the owner (only when something does). */
export function fraseOf(p: Pick<OrgProject, "team" | "paused"> & Partial<Pick<OrgProject, "runner">>, c: Circuito, companyPaused = false): Frase {
  // PLA-I82-19 (guided test 4): one seat per running member undercounted (three builds of one Taller read as one, and a
  // company seat's run as none). The server's count of the project's live runs wins; older servers fall back to seats.
  const working = p.runner?.live.total ?? p.team.filter((m) => m.state === "running").length;
  const waits = machineWaits(p.runner);
  const toca = c.fichas.filter((f) => f.tono === "toca");
  const publish = toca.filter((f) => f.stop === "publicar").length;
  const you: Frase["you"] =
    toca.length === 0
      ? { kind: "none", n: 0 }
      : toca.every((f) => f.deliveries > 0)
        ? { kind: "delivery", n: toca.reduce((n, f) => n + f.deliveries, 0) }
        : publish === toca.length
          ? { kind: "publish", n: publish }
          : { kind: "thing", n: toca.length };
  const main: Frase["main"] = c.counts.total === 0 ? "empty" : p.paused || companyPaused ? "paused" : working >= 5 ? "full" : working >= 1 ? "moving" : "still";
  return { main, working, you, ...(waits > 0 && !p.paused && !companyPaused ? { machine: { n: waits, short: p.runner?.machine?.short ?? null } } : {}) };
}

// ---- what each stop says under its name

export type StopTone = "" | "vivo" | "toca" | "ok" | "bad";
export type StopView = {
  /** How many things stand here. */
  n: number;
  /** The ring: someone works here, something here waits on the owner. */
  tone: StopTone;
  /** The line under the name. */
  line: string;
  /** The seats that work this stop, and how many of them work here now (one lit dot each). */
  seats: number;
  lit: number;
  /** The state in words (the deliver side). */
  state?: { tone: "vivo" | "toca" | "ok" | "bad" | "mute"; text: string };
};

/** PLA-I81-5: what the Panel knows from the project's other doors (Máquinas, Despliegue). Every field is optional:
 *  a read that is loading or failed leaves its part unsaid, and the rest of the circuit stays. */
export type Outside = {
  /** The project has no code prepared (it said so, or nothing is set up to run it). */
  noCode?: boolean;
  /** Whether what is accepted joins on an integration branch before production (null: not known). */
  integration?: boolean | null;
  /** When production last took a release (null: none on record; undefined: not known). */
  published?: string | null;
  /** The project's own checks, as last run on this machine. */
  tests?: { ok: boolean; passed: number | null; failed: number | null; at: string; running: boolean } | null;
};

type Board = Pick<OrgProject, "tablero">;
const ticketsOf = (p: Board) => [...(p.tablero?.initiatives.flatMap((i) => i.tickets) ?? []), ...(p.tablero?.loose ?? [])];
const OPEN_DONE = new Set(["hecho", "publicado", "integrado"]);

/** The open steps whose change has a red check: the team is on it. (A delivery that was refused is not here: that
 *  one waits on the owner, in amber, with «Entregar así».) */
export function failingOf(p: Board): { key: string; title: string }[] {
  return ticketsOf(p)
    .filter((t) => !OPEN_DONE.has(t.etapa.etapa) && t.etapa.ci === "failure" && !t.entrega_rota)
    .map((t) => ({ key: t.key, title: t.title }));
}
/** The steps joined on the integration branch that production does not have yet. */
export const integratedOf = (p: Board): number => ticketsOf(p).filter((t) => t.etapa.etapa === "integrado").length;

/** The stretch after Pruebas that a failing step cuts, on its lane when its thing has one. */
export function badStretches(geo: Geo, c: Circuito, p: Board): string[] {
  const out: string[] = [];
  const seen = new Set<number>();
  for (const x of failingOf(p)) {
    const f = c.fichas.find((y) => y.cosa.key === x.key || y.cosa.hilo.tramos.some((t) => t.key === x.key));
    const r = f && f.lane !== null && f.lane < geo.lanes.length ? f.lane + 1 : 0;
    if (seen.has(r)) continue;
    seen.add(r);
    out.push(stretch(geo.routes[r]!, geo.stopS[r]!.pruebas, geo.stopS[r]!.visto));
  }
  return out;
}

export function stopViews(p: Pick<OrgProject, "team"> & Partial<Board>, c: Circuito, now: number, language: Language = getLanguage(), o: Outside = {}): Record<Stop, StopView> {
  const w = words(PANEL, language);
  const out = {} as Record<Stop, StopView>;
  const mins = (m: OrgMember) => w.minutes(minutesSince(m.now?.since, now));
  for (const s of STOPS) {
    const here = c.at[s];
    const toca = here.filter((f) => f.tono === "toca").length;
    const role = STOP_ROLE[s];
    const seats = role ? p.team.filter((m) => m.role === role) : [];
    // Whoever works here now, of any seat: the PO can run on an idea that stands at Investigar.
    const workers = workersAt(p, c, s);
    const own = workers.filter((m) => m.role === role).length;
    const v: StopView = { n: here.length, tone: workers.length || here.some((f) => f.tono === "vivo") ? "vivo" : toca ? "toca" : "", line: "", seats: seats.length, lit: own };
    if (role || workers.length) {
      const seat = seatName(role ?? workers[0]!.role);
      const idle = seats.filter((m) => m.state !== "running").length;
      const one = workers.length ? seatName(workers[0]!.role) : seat;
      v.line =
        workers.length > 1
          ? workers.every((m) => m.role === workers[0]!.role)
            ? w.atOnce(one, workers.length)
            : w.severalAtOnce(workers.length)
          : workers.length === 1
            ? w.seatAt(one, mins(workers[0]!))
            : toca
              ? w.needsYou(toca)
              : seats.length === 0
              ? w.noSeat
              : idle === 0
                ? w.busy(seat)
                : here.some((f) => f.tono === "fila")
                  ? w.waitsFor(seat)
                  : seats.length > 1
                    ? w.frees(seat)
                    : w.free(seat);
    }
    if (s === "buzon") v.line = here.length ? w.unread(here.length) : w.nothingNew;
    if (s === "lista") v.line = w.listaLine(here.length);
    // A project with no QA seat still has its checks: the stop says nothing about a seat then.
    if (s === "pruebas" && seats.length === 0 && workers.length === 0) v.line = "";
    if (s === "pruebas")
      v.state = toca
        ? // A delivery that was refused is the owner's call (the list: «Entregar así»), not something being fixed.
          { tone: "toca", text: w.refused(toca) }
        : own
          ? { tone: "vivo", text: w.testing }
          : workers.length
            ? { tone: "vivo", text: w.fixing }
            : here.length
              ? { tone: "mute", text: w.inReview(here.length) }
              : { tone: "mute", text: w.noTests };
    if (s === "pruebas" && toca) v.line = w.refusedLine;
    if (s === "visto") {
      const n = here.reduce((k, f) => k + f.deliveries, 0);
      v.state = n ? { tone: "toca", text: w.deliveries(n) } : { tone: "mute", text: w.noDelivery };
      v.line = n ? w.withPictures : w.youAccept;
    }
    if (s === "integracion") v.state = here.length ? { tone: "mute", text: w.joined(here.length) } : { tone: "mute", text: w.upToDate };
    if (s === "publicar") v.state = toca ? { tone: "toca", text: w.readyToShip } : { tone: "mute", text: w.nothingToPublish };
    if (s === "produccion" && toca) v.state = { tone: "toca", text: w.readyToClose(toca) };
    out[s] = v;
  }
  // PLA-I81-5: the deliver side says what the other doors already know.
  const failing = failingOf({ tablero: p.tablero });
  const pr = out.pruebas;
  if (pr.state?.tone === "toca") {
    // The owner's turn comes first; a red check elsewhere still paints its stretch.
  } else if (failing.length) {
    pr.state = { tone: "bad", text: w.failing(failing.length) };
    pr.tone = "bad";
    pr.line = w.failingLine(failing.length);
  } else if (pr.state?.tone !== "vivo" && pr.n === 0 && o.tests) {
    const total = (o.tests.passed ?? 0) + (o.tests.failed ?? 0);
    const when = ago(o.tests.at, now, language);
    pr.state = o.tests.running ? { tone: "vivo", text: w.testsRunning } : { tone: o.tests.ok ? "ok" : "bad", text: o.tests.ok ? w.testsPass : w.testsFail };
    // While they run, the counts on record are the last run's: only say since when.
    pr.line = !o.tests.running && total > 0 ? w.testsOf(o.tests.passed ?? 0, total, when) : w.testsWhen(when);
    if (!o.tests.ok && !o.tests.running) pr.tone = "bad";
    else if (!pr.tone) pr.tone = "ok";
  }
  const ahead = integratedOf({ tablero: p.tablero });
  const ig = out.integracion;
  if (o.integration === false) {
    ig.state = { tone: "mute", text: w.noIntegration };
    ig.line = w.straight;
  } else {
    ig.state = ahead ? { tone: "mute", text: w.ahead(ahead) } : { tone: "mute", text: w.upToDate };
    ig.line = ahead ? w.aheadLine : w.sameAsProd;
  }
  if (o.published) out.publicar.line = w.lastRelease(ago(o.published, now, language));
  const prod = out.produccion;
  if (!prod.state && o.published !== undefined) {
    prod.state = o.published ? { tone: "ok", text: w.published } : { tone: "mute", text: w.notPublished };
    prod.line = o.published ? ago(o.published, now, language) : "";
    if (o.published && !prod.tone) prod.tone = "ok";
  }
  if (o.noCode) {
    for (const s of ["obra", "pruebas", "integracion", "publicar", "produccion"] as Stop[]) {
      if (out[s].n > 0 || out[s].lit > 0) continue;
      out[s].state = { tone: "mute", text: w.noCode };
      out[s].line = s === "obra" ? w.noCodeLine : "";
      out[s].tone = "";
    }
  }
  return out;
}

// ---- who works now (PLA-I81-4)

/** A seat's name; when several teammates share a role they are numbered («Taller 1», «Taller 2»). */
export function seatNames(team: Pick<OrgMember, "agent" | "role">[]): Record<string, string> {
  const out: Record<string, string> = {};
  const count: Record<string, number> = {};
  for (const m of team) count[m.role] = (count[m.role] ?? 0) + 1;
  const seen: Record<string, number> = {};
  for (const m of team) {
    seen[m.role] = (seen[m.role] ?? 0) + 1;
    out[m.agent] = count[m.role]! > 1 ? `${seatName(m.role)} ${seen[m.role]}` : seatName(m.role);
  }
  return out;
}

/** How far a run is against what a run of its seat usually takes: 0 to 1, or null when that is not known. */
export function progressOf(since: string | null | undefined, usualSeconds: number | null | undefined, now: number): number | null {
  if (!since || !usualSeconds) return null;
  return Math.max(0.04, Math.min(1, (now - new Date(since).getTime()) / 1000 / usualSeconds));
}

export type RunNow = { agent: string; seat: string; role: string; stop: Stop | null; what: string; minutes: number; progress: number | null; run: string | null };

/** Every teammate running now: its seat, the thing it works on and the stop that thing stands at, since when, and how
 *  far the run is. */
export function runsNow(p: Pick<OrgProject, "team">, c: Circuito, usual: PanelUsual[] | undefined, now: number, language: Language = getLanguage()): RunNow[] {
  const w = words(PANEL, language);
  const names = seatNames(p.team);
  const secs = new Map((usual ?? []).map((u) => [u.role, u.seconds]));
  const out: RunNow[] = [];
  for (const m of p.team) {
    if (m.state !== "running" || !m.now) continue;
    const at = workOf(m, c);
    const f = at?.ficha;
    const step = at?.step;
    const title = m.now.title ?? step?.title ?? f?.title ?? null;
    const what = !title ? w.general : at?.stop === "entender" ? w.reads(title) : at?.stop === "planear" ? w.plans(title) : f && step && f.cosa.tipo === "iniciativa" ? `${f.title} · ${title}` : title;
    out.push({ agent: m.agent, seat: names[m.agent]!, role: m.role, stop: at?.stop ?? null, what, minutes: minutesSince(m.now.since, now), progress: progressOf(m.now.since, secs.get(m.role), now), run: m.now.run_id ?? null });
  }
  return out;
}

export type TeamRow = { role: string; name: string; seats: { agent: string; working: boolean; progress: number | null }[]; working: number; paused: boolean };
const TEAM_ORDER = ["product-owner", "research", "artist", "taller", "qa"];

/** The team by role, in the order of the circuit: one bar per seat. */
export function teamRows(p: Pick<OrgProject, "team">, runs: RunNow[]): TeamRow[] {
  const roles = [...new Set(p.team.map((m) => m.role))].sort((a, b) => (TEAM_ORDER.indexOf(a) + 1 || 99) - (TEAM_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  return roles.map((role) => {
    const members = p.team.filter((m) => m.role === role);
    const seats = members.map((m) => {
      const r = runs.find((x) => x.agent === m.agent);
      return { agent: m.agent, working: !!r, progress: r ? r.progress : null };
    });
    return { role, name: seatName(role), seats, working: seats.filter((s) => s.working).length, paused: members.every((m) => m.state === "paused") };
  });
}

/** How many rows of each kind the card shows at a given height: what waits on the owner comes first, and what runs
 *  now takes the room that is left. */
export const CARD = { pad: 28, head: 24, toca: 132, runHead: 30, run: 29, none: 24 } as const;
export function fitCard(h: number, toca: number, runs: number): { toca: number; runs: number } {
  const inner = h - CARD.pad;
  let t = Math.min(toca, 3);
  const room = (k: number) => inner - CARD.head - (k ? k * CARD.toca : 26) - CARD.runHead;
  // Keep room for at least two of the runs when there are any (one, when the owner has a single thing).
  while (t > 1 && runs > 0 && room(t) < CARD.run * Math.min(runs, 2)) t--;
  // «Ahora mismo» always has its line, even to say nobody works.
  while (t > 1 && room(t) < (runs > 0 ? CARD.run : CARD.none)) t--;
  return { toca: t, runs: Math.max(0, Math.min(runs, Math.floor(room(t) / CARD.run))) };
}

// ---- what is on its way to the owner (PLA-I81-6)

export type Arrival = { key: string; minutes: number; kind: "delivery" | "order" | "publish"; lane: number | null };

/** The stops a thing still has to pass before it needs the owner, from where it stands (its own stop included). */
const AHEAD: Partial<Record<Stop, { stops: Stop[]; kind: Arrival["kind"] }>> = {
  entender: { stops: ["entender", "investigar", "disenar", "planear"], kind: "order" },
  investigar: { stops: ["investigar", "disenar", "planear"], kind: "order" },
  disenar: { stops: ["disenar", "planear"], kind: "order" },
  planear: { stops: ["planear"], kind: "order" },
  obra: { stops: ["obra", "pruebas"], kind: "delivery" },
  pruebas: { stops: ["pruebas"], kind: "delivery" },
};

/** The next things that will need the owner and in how many minutes: only things someone works on now, and only
 *  when the usual duration of every seat on the way is known. An estimate from past runs, never a promise:
 *  `known` is false when no seat has enough finished runs, and the Panel then says so instead of guessing. */
export function arrivalsOf(p: Pick<OrgProject, "team">, c: Circuito, usual: PanelUsual[] | undefined, now: number): { list: Arrival[]; known: boolean } {
  const secs = new Map((usual ?? []).map((u) => [u.role, u.seconds]));
  const known = [...secs.values()].some((s) => s !== null);
  const out: Arrival[] = [];
  const seen = new Set<string>();
  for (const m of p.team) {
    const at = workOf(m, c);
    if (!at || seen.has(at.ficha.key)) continue;
    const path = AHEAD[at.stop];
    // A team's own idea never asks for the owner's order (only a request of his does).
    if (!path || (path.kind === "order" && at.ficha.cosa.tipo !== "pedido")) continue;
    // What is left of this run, by its own seat's usual time; then every seat on the way.
    const mine = secs.get(m.role);
    if (!mine) continue;
    let total = Math.max(60, mine - (now - new Date(m.now!.since).getTime()) / 1000);
    let ok = true;
    for (const s of path.stops.slice(1)) {
      const role = STOP_ROLE[s];
      // A stop nobody is seated at (no QA in the team) costs no run.
      if (!role || !p.team.some((x) => x.role === role)) continue;
      const u = secs.get(role);
      if (!u) {
        ok = false;
        break;
      }
      total += u;
    }
    if (!ok) continue;
    seen.add(at.ficha.key);
    out.push({ key: at.ficha.key, minutes: Math.max(1, Math.round(total / 60)), kind: path.kind, lane: path.kind === "delivery" ? at.ficha.lane : null });
  }
  return { list: out.sort((a, b) => a.minutes - b.minutes), known };
}

// ---- how the Panel fits a short or narrow box (PLA-I81-6)

export type Fit = {
  /** A short box: the centre keeps the sentence and the bar; the team's bars and Hecho's days go (the card still
   *  lists who works now). */
  compact: boolean;
  /** How wide a stop's button may be on the top and the bottom line, so neighbours never touch. */
  top: number;
  bottom: number;
  /** Whether the centre has room for the clock beside the pills. */
  clock: boolean;
};
export function fitOf(w: number, h: number): Fit {
  return { compact: h < 500, top: Math.min(134, Math.floor(w * 0.14) - 4), bottom: Math.min(168, Math.floor(w * 0.16) - 4), clock: w * 0.48 >= 440 };
}

/** The circuit as a list, for a phone: its stops in order, grouped the way the loop is read. */
export const STOP_GROUPS: { id: "think" | "build" | "deliver"; stops: Stop[] }[] = [
  { id: "think", stops: ["buzon", "entender", "investigar", "disenar", "planear", "lista"] },
  { id: "build", stops: ["valvula", "obra"] },
  { id: "deliver", stops: ["pruebas", "visto", "integracion", "publicar", "produccion"] },
];

/** PLA-I82-29 (guided test 4): when the project was last published, for the Panel's «Producción». A project that
 *  releases by branch has no deploy to stamp deployed_at: its last Publicar is the release. Null: never published. */
export function publishedAt(cam: { plania: { by_branch?: boolean; released_at?: string | null } }, env: { deployed_at: string | null } | undefined): string | null {
  if (env?.deployed_at) return env.deployed_at;
  return cam.plania.by_branch ? (cam.plania.released_at ?? null) : null;
}
