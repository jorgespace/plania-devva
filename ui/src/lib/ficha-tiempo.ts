// PLA-I94-3 (PLA-IDEA44, canvas pass 2): «El recorrido en el tiempo», the initiative's timeline on Resumen, as data.
// One lane per role (Tú, PO, Research, Artist, Taller, Plania) with bars on real times: the idea's stops (who
// delivered each and when), the owner's answers and his «Constrúyelo» from the trail, and the build from the
// stopwatch (src/api/cronometro.ts: each step's tramos). Ghost bars estimate what is left up to «publicado ≈». The
// Turno ribbon says whose turn it was over time and its totals add up the same pieces. The scale (Todo gives the idea
// part 26 % of the width; Construcción is linear from the build start), the ticks and the label placement that keeps
// tick labels off the «ahora» and «publicado» labels are here too. Pure, tested without a browser
// (test/i94-tiempo.test.ts). Old data (no times) gives gaps: an item without both ends is left out, never drawn broken.
import type { IdeaDetail, PedidoStop } from "./api.js";
import { duracion, type Tramo } from "./cronometro.js";
import { stepIcon, type PageId } from "./ficha-riel.js";
import { words } from "./i18n.js";
import { LOCALE } from "./locale.js";
import { FICHA_TIEMPO_WORDS } from "./ficha-tiempo-words.js";

const w = () => words(FICHA_TIEMPO_WORDS);

export type LaneId = "you" | "po" | "rs" | "ar" | "ta" | "pl";
export const LANES: LaneId[] = ["you", "po", "rs", "ar", "ta", "pl"];
/** work: done work; redo: Taller redoing a step sent back; wait: the owner's turn; waitLive: his turn now; live: a
 *  step being built now; ghost: an estimate of what is left; mark: one of his decisions (a diamond on Tú). */
export type ItemKind = "work" | "redo" | "wait" | "waitLive" | "live" | "ghost" | "mark";
export type TItem = { id: string; lane: LaneId; kind: ItemKind; from: number; to: number; label: string; title: string; note: string | null; open: PageId };
export type Turn = "ag" | "you" | "pl" | "no";
export const TURNS: Turn[] = ["ag", "you", "pl", "no"];
export type TurnPiece = { turn: Turn; from: number; to: number };
export type Timeline = {
  items: TItem[];
  /** The first real time on it (null: nothing timed). */
  start: number | null;
  /** When building started: the stopwatch's start, else his «Constrúyelo». */
  build: number | null;
  /** The right end: now while open, the estimate, the publication, the last bar. */
  end: number;
  now: number;
  open: boolean;
  eta: number | null;
  published: number | null;
  ribbon: TurnPiece[];
  totals: Record<Turn, number>;
  /** Steps with no times kept (an older initiative, no stopwatch): the stretch shown as a gap, not as nobody's turn. */
  gap: { from: number; to: number } | null;
};

/** The lane of whoever did it: a seat slug from a stop's `by` or a trail item's `who`. */
export function laneOf(by: string | null | undefined): LaneId {
  const x = (by ?? "").toLowerCase();
  if (x === "owner" || x === "you") return "you";
  if (x.includes("research")) return "rs";
  if (x.includes("artist") || x.includes("design")) return "ar";
  if (x.includes("taller") || x.includes("builder")) return "ta";
  if (x.includes("plania") || x === "qa" || x.includes("system") || x.includes("probador")) return "pl";
  return "po";
}
export const turnOfLane = (l: LaneId): Turn => (l === "you" ? "you" : l === "pl" ? "pl" : "ag");

const time = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

type Seg = { tramo: Tramo; from: string; to: string; ms: number };
type StepCrono = { key: string; start: string | null; end: string | null; ms: number; segments?: Seg[] };

/** A step's whole cycle when none has finished yet (and the floor and ceiling of an average). */
export const DEFAULT_STEP_MS = 45 * 60_000;
const MIN_STEP_MS = 10 * 60_000;
const MAX_STEP_MS = 8 * 3_600_000;
/** Publishing once every step is in. */
export const PUBLISH_MS = 10 * 60_000;
const CLOSED = new Set(["Done", "Released", "Cancelled", "Canceled"]);
const IDEA_STOPS: PedidoStop[] = ["entendido", "investigacion", "diseno", "plan"];

type In = Pick<IdeaDetail, "stops" | "trail" | "built"> & { decisions?: IdeaDetail["decisions"] };

/** The timeline of an initiative's ficha at `now`. */
export function timelineOf(d: In, now: number): Timeline {
  const t = w();
  const items: TItem[] = [];
  let n = 0;
  const add = (x: Omit<TItem, "id">) => {
    if (!Number.isFinite(x.from) || !Number.isFinite(x.to) || x.to < x.from) return;
    items.push({ ...x, id: `t${n++}` });
  };
  const mark = (at: number | null, title: string, open: PageId, note: string | null = null) => {
    if (at === null) return;
    // The same decision told twice (a stop's answer and its trail line) is one diamond.
    if (items.some((i) => i.kind === "mark" && i.open === open && Math.abs(i.from - at) < 60_000)) return;
    add({ lane: "you", kind: "mark", from: at, to: at, label: "", title, note, open });
  };
  const stops = d.stops ?? [];
  const trail = [...(d.trail ?? [])].filter((x) => time(x.at) !== null).sort((a, b) => time(a.at)! - time(b.at)!);
  const b = d.built ?? null;
  const tiempo = b?.tiempo ?? null;
  const published = time(b?.published_at);
  const open = !!b && published === null && !CLOSED.has(b.status);

  // ---- the idea: from his request to «Constrúyelo»
  const alone = !stops.some((s) => s.delivered);
  const asked = alone ? null : (time(stops.find((s) => s.stop === "buzon")?.at) ?? time(trail.find((x) => x.kind === "pedido")?.at));
  mark(asked, t.asked, "buzon");
  let cursor = asked;
  if (!alone) {
    for (const s of stops) {
      if (!IDEA_STOPS.includes(s.stop)) continue;
      const at = s.delivered ? time(s.at) : null;
      if (at === null) continue;
      const lane = laneOf(s.by);
      add({ lane, kind: "work", from: cursor !== null && cursor <= at ? cursor : at, to: at, label: "", title: t.stops[s.stop], note: t.lanes[lane], open: s.stop });
      cursor = cursor === null ? at : Math.max(cursor, at);
      if (s.answer) mark(time(s.answer.at), t.answered(t.stops[s.stop]), s.stop);
    }
  }
  // His answers to the PO's questions: the wait from the question to the answer is his turn.
  for (let i = 0; i < trail.length; i++) {
    const q = trail[i]!;
    if (q.kind !== "pregunta" || q.who === "owner") continue;
    const a = trail.slice(i + 1).find((x) => x.kind === "respuesta" && x.who === "owner");
    const stop = (IDEA_STOPS as string[]).includes(q.stop ?? "") ? (q.stop as PedidoStop) : "entendido";
    if (!a) continue;
    add({ lane: "you", kind: "wait", from: time(q.at)!, to: time(a.at)!, label: "", title: t.waitAnswer, note: null, open: stop });
    mark(time(a.at), t.answered(t.stops[stop]), stop);
  }
  // His verdicts on a stop's delivery (accepted, changes asked).
  for (const x of trail) {
    if (x.who !== "owner" || x.kind !== "veredicto") continue;
    const stop: PedidoStop = (IDEA_STOPS as string[]).includes(x.stop ?? "") ? (x.stop as PedidoStop) : "plan";
    mark(time(x.at), x.text || t.answered(t.stops[stop]), stop);
  }
  for (const dec of d.decisions ?? []) if (dec.state === "decided") mark(time(dec.at), t.decided(dec.question), "entendido", dec.options[dec.chosen - 1] ?? null);
  const construir = time([...trail].reverse().find((x) => x.kind === "construir")?.at);
  if (construir !== null) {
    if (cursor !== null && construir > cursor) add({ lane: "you", kind: "wait", from: cursor, to: construir, label: "", title: t.waitBuild, note: null, open: "lista" });
    mark(construir, t.built, "lista");
  }
  const buildStart = time(tiempo?.start) ?? construir;
  if (construir !== null && buildStart !== null && buildStart - construir >= 30_000 && buildStart - construir < 12 * 3_600_000) {
    add({ lane: "po", kind: "work", from: construir, to: buildStart, label: "", title: t.created, note: t.lanes.po, open: "lista" });
  }

  // ---- the build: each step's tramos
  const steps = b?.steps ?? [];
  const crono = new Map(((tiempo?.steps ?? []) as StepCrono[]).map((c) => [c.key, c]));
  steps.forEach((s, i) => {
    const k = i + 1;
    const c = crono.get(s.key);
    const segs = (c?.segments ?? []).filter((g) => time(g.from) !== null && time(g.to) !== null);
    const icon = stepIcon(s);
    const page: PageId = `paso:${s.key}`;
    segs.forEach((g, j) => {
      const from = time(g.from)!;
      const running = open && !c?.end && j === segs.length - 1;
      const to = running ? Math.max(time(g.to)!, now) : time(g.to)!;
      const next = segs[j + 1];
      switch (g.tramo) {
        case "construye":
          add({ lane: "ta", kind: running && icon === "live" ? "live" : "work", from, to, label: t.step(k), title: running && icon === "live" ? t.building(k) : t.build(k), note: s.title, open: page });
          break;
        case "rehace":
          add({ lane: "ta", kind: "redo", from, to, label: "", title: t.redo(k), note: s.title, open: page });
          break;
        case "fotos":
          add({ lane: "pl", kind: "work", from, to, label: "", title: t.photos(k), note: s.title, open: page });
          break;
        case "verifica":
          add({ lane: "pl", kind: "work", from, to, label: "", title: t.check(k), note: s.title, open: page });
          break;
        case "dueno": {
          const live = running && icon === "you";
          add({ lane: "you", kind: live ? "waitLive" : "wait", from, to, label: "", title: live ? t.waits(k) : t.review(k), note: live ? t.nowNote : s.title, open: page });
          if (!live) {
            if (next && (next.tramo === "rehace" || next.tramo === "construye")) mark(to, t.changes(k), page);
            else if (c?.end) mark(to, t.accepted(k), page);
          }
          break;
        }
        default:
          // detenido: nobody's turn; turno (PLA-I101-5): in line behind a sibling step. The ribbon shows both hatched,
          // the lanes leave them empty.
          break;
      }
    });
  });

  // ---- what is left: ghosts from the average step up to publishing
  let eta: number | null = null;
  if (open && tiempo) {
    const ended = ((tiempo.steps ?? []) as StepCrono[]).map((c) => (time(c.start) !== null && time(c.end) !== null ? time(c.end)! - time(c.start)! : null)).filter((x): x is number => x !== null && x > 0);
    const avg = Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, ended.length ? ended.reduce((a, x) => a + x, 0) / ended.length : DEFAULT_STEP_MS));
    let cur = now;
    steps.forEach((s, i) => {
      const icon = stepIcon(s);
      if (icon !== "live") return;
      const st = time(crono.get(s.key)?.start);
      const left = Math.max(avg - (st !== null ? now - st : 0), avg * 0.15);
      add({ lane: "ta", kind: "ghost", from: now, to: now + left, label: t.step(i + 1), title: t.rest(i + 1), note: t.estimated, open: `paso:${s.key}` });
      cur = Math.max(cur, now + left);
    });
    steps.forEach((s, i) => {
      if (stepIcon(s) !== "todo") return;
      add({ lane: "ta", kind: "ghost", from: cur + avg * 0.08, to: cur + avg, label: t.step(i + 1), title: t.estimate(i + 1), note: t.estimated, open: `paso:${s.key}` });
      cur += avg;
    });
    add({ lane: "pl", kind: "ghost", from: cur, to: cur + PUBLISH_MS, label: "", title: t.publish, note: null, open: "publicado" });
    eta = cur + PUBLISH_MS;
  }

  const real = items.filter((i) => i.kind !== "ghost");
  const start = real.length ? Math.min(...real.map((i) => i.from)) : null;
  const lastReal = real.length ? Math.max(...real.map((i) => i.to)) : null;
  const end = Math.max(open || start === null ? now : -Infinity, eta ?? -Infinity, published ?? -Infinity, lastReal ?? -Infinity);
  // The ribbon covers what happened: up to now while open, else up to the last real time (or the publication). With
  // steps but no times for them, it stops at the last thing known: the rest is a gap, not nobody's turn.
  const timed = items.some((i) => i.open.startsWith("paso:") && i.kind !== "ghost");
  const blind = steps.length > 0 && !timed;
  const ribbonTo = blind ? (lastReal ?? -Infinity) : open ? now : Math.max(lastReal ?? -Infinity, published ?? -Infinity);
  const ribbon = start !== null && ribbonTo > start ? turnsOf(real, start, ribbonTo) : [];
  const gapFrom = Math.max(buildStart ?? -Infinity, lastReal ?? -Infinity);
  const gapTo = open ? now : (published ?? end);
  const gap = blind && Number.isFinite(gapFrom) && gapTo > gapFrom ? { from: gapFrom, to: gapTo } : null;
  return { items, start, build: buildStart, end, now, open, eta, published, ribbon, totals: totalsOf(ribbon), gap };
}

/** Bars that overlap on one lane (steps built side by side) share it in rows, at most three: each bar's row and how
 *  many rows its group of overlapping bars needs. A bar that overlaps nothing keeps the whole lane; diamonds stay on
 *  the middle line. */
export function rowsOf(items: Pick<TItem, "id" | "lane" | "kind" | "from" | "to">[]): Map<string, { row: number; rows: number }> {
  const out = new Map<string, { row: number; rows: number }>();
  for (const lane of LANES) {
    const bars = items.filter((i) => i.lane === lane && i.kind !== "mark").sort((a, b) => a.from - b.from || a.to - b.to);
    let group: { id: string; row: number }[] = [];
    let ends: number[] = [];
    let reach = -Infinity;
    const close = () => {
      for (const g of group) out.set(g.id, { row: g.row, rows: Math.max(1, ends.length) });
      group = [];
      ends = [];
    };
    for (const x of bars) {
      if (x.from >= reach) close();
      let r = ends.findIndex((e) => e <= x.from);
      if (r < 0 && ends.length < 3) r = ends.push(x.to) - 1;
      else if (r < 0) r = ends.indexOf(Math.min(...ends));
      ends[r] = Math.max(ends[r] ?? x.to, x.to);
      group.push({ id: x.id, row: r });
      reach = Math.max(reach, x.to);
    }
    close();
  }
  return out;
}

/** Smallest width a bar is drawn at, in px (its CSS min-width plus padding), and the gap kept between two bars. */
export const BAR_MIN_PX = 12;
const BAR_GAP_PX = 2;
/** PLA-I94-6: rows by what is drawn, not by time. Two short bars minutes apart (the PO's «Entendido» then «Plan») are
 *  drawn at their minimum width and would cover each other, leaving one impossible to point at or click: they share
 *  the lane in rows like bars that overlap in time. placed is each item's left and width in percent of widthPx. */
export function screenRows(placed: { it: Pick<TItem, "id" | "lane" | "kind">; at: { l: number; w: number } }[], widthPx: number): Map<string, { row: number; rows: number }> {
  const px = (pct: number) => (pct / 100) * widthPx;
  return rowsOf(placed.map(({ it, at }) => ({ id: it.id, lane: it.lane, kind: it.kind, from: px(at.l), to: px(at.l) + Math.max(px(at.w), BAR_MIN_PX) + BAR_GAP_PX })));
}

/** PLA-I106-3: a lane is as many rows tall as its bars stack (four at most), so a stacked bar keeps a 24px hit area.
 *  rows: each lane's row count, in order; tops: where each lane starts, in percent of the lanes' height, plus 100. */
export function laneRows(lanes: readonly LaneId[], placed: { it: Pick<TItem, "id" | "lane" | "kind"> }[], rows: Map<string, { row: number; rows: number }>): { rows: number[]; tops: number[] } {
  const per = lanes.map((lane) => Math.min(4, Math.max(1, ...placed.filter((x) => x.it.lane === lane && x.it.kind !== "mark").map((x) => rows.get(x.it.id)?.rows ?? 1))));
  const total = per.reduce((a, b) => a + b, 0) || 1;
  const tops: number[] = [0];
  for (const r of per) tops.push(tops.at(-1)! + (r / total) * 100);
  return { rows: per, tops };
}
const RANK: Record<Turn, number> = { ag: 0, pl: 1, you: 2, no: 3 };
/** Whose turn it was between from and to: agents at work beat Plania checking, which beats the owner's turn; a time
 *  nobody covers is nobody's. Diamonds take no time. */
export function turnsOf(items: Pick<TItem, "lane" | "kind" | "from" | "to">[], from: number, to: number): TurnPiece[] {
  const bars = items.filter((i) => i.kind !== "mark" && i.kind !== "ghost" && i.to > from && i.from < to && i.to > i.from);
  const cuts = new Set<number>([from, to]);
  for (const x of bars) {
    cuts.add(Math.max(from, x.from));
    cuts.add(Math.min(to, x.to));
  }
  const pts = [...cuts].sort((a, b) => a - b);
  const out: TurnPiece[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const z = pts[i + 1]!;
    if (z <= a) continue;
    const mid = (a + z) / 2;
    let turn: Turn = "no";
    for (const x of bars) if (x.from <= mid && x.to > mid && RANK[turnOfLane(x.lane)] < RANK[turn]) turn = turnOfLane(x.lane);
    const last = out[out.length - 1];
    if (last && last.turn === turn && last.to === a) last.to = z;
    else out.push({ turn, from: a, to: z });
  }
  return out;
}

export function totalsOf(pieces: TurnPiece[]): Record<Turn, number> {
  const out: Record<Turn, number> = { ag: 0, you: 0, pl: 0, no: 0 };
  for (const p of pieces) out[p.turn] += p.to - p.from;
  return out;
}

/** A duration in the owner's words; nothing at all is «0 min». */
export const dur = (ms: number) => (ms < 1_000 ? w().zero : duracion(ms));

/** «Tú 21 min · agentes 1 h 28 · Plania 22 min». */
export const totalsLine = (x: Record<Turn, number>) => w().totals(dur(x.you), dur(x.ag), dur(x.pl));

// ---- the scale

export type Zoom = "todo" | "obra";
export type Scale = {
  zoom: Zoom;
  from: number;
  to: number;
  /** Todo with an idea part: where building starts, in % of the width (26). */
  split: number | null;
  /** How much the idea part is stretched against the build part (×N), Todo only. */
  factor: number | null;
  /** The build start when the scale is split there. */
  buildT: number | null;
  /** A time's place, in % of the width. Times before `from` fall below 0. */
  at: (t: number) => number;
};
/** The idea part's share of the width in Todo, and the room kept right of the end for its label. */
export const IDEA_SHARE = 26;
export const RIGHT = 97;

export function scaleOf(tl: Pick<Timeline, "start" | "build" | "end" | "now">, zoom: Zoom): Scale {
  const first = tl.start ?? tl.build ?? tl.now;
  const build = tl.build !== null && tl.build > first + 30_000 && tl.build < tl.end ? tl.build : null;
  const from = zoom === "obra" && tl.build !== null ? Math.max(first, Math.min(tl.build, tl.end - 60_000)) : first;
  const to = Math.max(tl.end, from + 60_000);
  if (zoom === "todo" && build !== null) {
    const factor = IDEA_SHARE / (build - from) / ((RIGHT - IDEA_SHARE) / (to - build));
    return {
      zoom,
      from,
      to,
      split: IDEA_SHARE,
      factor,
      buildT: build,
      at: (t) => (t <= build ? ((t - from) / (build - from)) * IDEA_SHARE : IDEA_SHARE + ((t - build) / (to - build)) * (RIGHT - IDEA_SHARE)),
    };
  }
  return { zoom, from, to, split: null, factor: null, buildT: null, at: (t) => ((t - from) / (to - from)) * RIGHT };
}

/** «×12» when the idea part is stretched, «÷3» when it is squeezed, nothing when it is about the same. */
export function factorText(f: number | null): string {
  if (f === null || !Number.isFinite(f) || f <= 0) return "";
  if (f >= 1.5) return `×${Math.round(f).toLocaleString(LOCALE)}`;
  if (f <= 1 / 1.5) return `÷${Math.round(1 / f).toLocaleString(LOCALE)}`;
  return "";
}

/** An item's left and width in % of the width, clipped to the scale; null when it is out of view. */
export function placeOf(sc: Scale, x: Pick<TItem, "from" | "to" | "kind">): { l: number; w: number } | null {
  if (x.kind === "mark") return x.from < sc.from || x.from > sc.to ? null : { l: sc.at(x.from), w: 0 };
  if (x.to <= sc.from) return null;
  const l = Math.max(0, sc.at(Math.max(x.from, sc.from)));
  return { l, w: Math.max(0, sc.at(x.to) - l) };
}

// ---- ticks and labels

/** Minutes since local midnight in a time zone. */
function localMinutes(t: number, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts(new Date(t));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return (h % 24) * 60 + m;
}
export const hmOf = (t: number, timeZone?: string) => new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(t));
const dayOf = (t: number, timeZone?: string) => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", timeZone }).format(new Date(t)).replace(".", "");

const NICE_MIN = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 10080];
export type Tick = { t: number; x: number; label: string };
/** Round times along the build part (the whole width when there is no idea part), about one per 110 px. */
export function ticksOf(sc: Scale, widthPx: number, timeZone?: string): Tick[] {
  const startT = sc.buildT ?? sc.from;
  const span = sc.to - startT;
  if (span <= 0 || widthPx <= 0) return [];
  const room = widthPx * ((RIGHT - (sc.split ?? 0)) / 100);
  const want = Math.max(2, Math.floor(room / 110));
  const step = NICE_MIN.find((m) => span / (m * 60_000) <= want) ?? NICE_MIN[NICE_MIN.length - 1]!;
  const t0 = Math.ceil(startT / 60_000) * 60_000;
  const lm = localMinutes(t0, timeZone);
  const mod = step >= 1440 ? 1440 : step;
  let t = t0 + ((mod - (lm % mod)) % mod) * 60_000;
  const out: Tick[] = [];
  for (let guard = 0; t <= sc.to && guard < 200; guard++, t += step * 60_000) {
    const day = step >= 1440 || localMinutes(t, timeZone) === 0;
    out.push({ t, x: sc.at(t), label: day ? dayOf(t, timeZone) : hmOf(t, timeZone) });
  }
  return out;
}
/** The width of a label in Geist Mono at 10.5 px (0.6 em a character) plus its padding. */
export const labelW = (text: string, pad = 0) => Math.ceil(text.length * 6.3) + pad;
/** PLA-I106-3: a bar's label, only when the whole of it fits the bar as drawn (6px of padding each side); a bar too
 *  narrow for it carries none, never half a word: its name is in its tooltip and its accessible name. */
export const barLabel = (label: string, widthPx: number): string => (label && labelW(label, 12) <= widthPx ? label : "");
/** PLA-I106-3: whether a line fits a hatch of this width wrapped on up to lines lines (8px of padding each side). */
export const fitsWrapped = (text: string, widthPx: number, lines = 3): boolean => {
  const room = widthPx - 16;
  const longest = Math.max(0, ...text.split(/\s+/).map((x) => labelW(x)));
  return room >= longest && labelW(text) <= room * lines * 0.85;
};
export type Lbl = { id: string; x: number; w: number; anchor: "center" | "end"; prio: number };
export type Placed = { id: string; left: number; w: number };
/** Places labels on a line of `width` px. Higher priority first. «ahora» and «publicado» (prio ≥ 3) are never dropped:
 *  when they meet, the later one moves right of the earlier (or the earlier left). A tick that would touch any kept
 *  label is dropped. */
export function fitLabels(ls: Lbl[], width: number, gap = 8): Placed[] {
  const box = (l: Lbl) => {
    const left = l.anchor === "end" ? l.x - l.w : l.x - l.w / 2;
    return Math.max(0, Math.min(Math.max(0, width - l.w), left));
  };
  const kept: Placed[] = [];
  const hits = (left: number, wd: number) => kept.some((k) => left < k.left + k.w + gap && k.left < left + wd + gap);
  const order = [...ls].sort((a, b) => b.prio - a.prio || a.x - b.x);
  for (const l of order) {
    let left = box(l);
    if (hits(left, l.w) && l.prio >= 3) {
      const right = Math.max(...kept.map((k) => k.left + k.w)) + gap;
      if (right + l.w <= width) left = right;
      else {
        // No room on the right: this one goes to the end and what it meets slides left.
        left = Math.max(0, width - l.w);
        for (const k of kept) if (k.left + k.w + gap > left) k.left = Math.max(0, left - gap - k.w);
      }
    }
    if (hits(left, l.w) && l.prio < 3) continue;
    kept.push({ id: l.id, left, w: l.w });
  }
  return kept;
}

/** A bar's or diamond's tooltip line: «02:52 – 03:24 · 32 min · note», «≈» before an estimate. */
export function subOf(x: Pick<TItem, "from" | "to" | "kind" | "note">, timeZone?: string): string {
  if (x.kind === "mark") return [hmOf(x.from, timeZone), x.note].filter(Boolean).join(" · ");
  const span = `${x.kind === "ghost" ? "≈ " : ""}${hmOf(x.from, timeZone)} – ${hmOf(x.to, timeZone)}`;
  return [span, dur(x.to - x.from), x.note].filter(Boolean).join(" · ");
}
