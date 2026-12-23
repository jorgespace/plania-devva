// PLA-I90-2 (PLA-IDEA42): the Panel's orbits. Three rings around a core, each open thing a glyph on its ring, a comet
// tail behind what moved today. What waits on the owner stays where its work is, in amber with a slow halo; «Te toca»
// in the column is where it is acted on, and the two light each other up (`hot`). Drawn on a fixed stage (STAGE) and
// scaled to the box, so the geometry is the accepted canvas's at any size. The rules and the places are
// lib/orbitas.ts; this file only draws them.
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { RADIUS, RINGS, circlePath, corePath, edgeOf, type Orbitas, type Paso, type Punto } from "@/lib/orbitas";
import { ORBITAS } from "@/lib/orbitas-words";
import { words } from "@/lib/i18n";
import { COLOR, Glifo, subOf } from "./glifo";

/** The stage, in px, the rings' centre, and how much the rings are stretched across (`sx`) and down (`sy`); 1 and 1
 *  are circles. */
export type Stage = { w: number; h: number; cx: number; cy: number; sx: number; sy: number };
export const STAGE: Stage = { w: 820, h: 700, cx: 410, cy: 352, sx: 1, sy: 1 };
/** Room beside and above the outer ring for the names, in stage px. */
const MARGIN_X = 118;
const MARGIN_Y = 58;
/** Steps of 0.05, so a resize does not move every name on each pixel. */
const step = (v: number, max: number) => Math.round(Math.min(max, Math.max(1, v || 1)) * 20) / 20;
/** PLA-I90-5 polish: the stage for a map of this shape (width / height). A wide window draws the rings as ellipses
 *  that fill it, up to 1.85 times wider than tall; a tall one (a phone) stretches them down, up to twice as tall, so the
 *  names have room above and below each other instead of crowding a small circle. */
export function stageFor(aspect: number): Stage {
  const sx = step(((aspect * STAGE.h) / 2 - MARGIN_X) / RADIUS.idea, 1.85);
  const sy = sx > 1 ? 1 : step((STAGE.w / (aspect || 1) / 2 - MARGIN_Y) / RADIUS.idea, 2);
  const w = Math.round(2 * (RADIUS.idea * sx + MARGIN_X));
  const h = Math.round(2 * (RADIUS.idea * sy + MARGIN_Y)) + 4;
  return { w, h, cx: w / 2, cy: h / 2 + 2, sx, sy };
}

/** Panel redesign (Movil): a phone's map is a narrow, tall box. The stage above keeps 118 px for names beside the
 *  outer ring, which there leaves the rings at a third of their size and the words unreadable. A phone instead draws
 *  the rings as tall ellipses that fill its box, narrower than they are tall (`sx` down to PHONE_SX_MIN), with the names
 *  placed by phoneLayout, at a scale up to PHONE_SCALE (on a 390 px phone an «Ahora» glyph about 34 px, the core
 *  about 90). Only the stage's shape and margins change; the places and the name rules are the same. */
export const PHONE_W = 560;
/** The flattest a phone's rings get: a glyph at 12 o'clock on «Ahora» still clears the core. */
const SHEET_SY_MIN = 0.72;
const PHONE_SCALE = 0.85;
/** Beside the outer ring: room for half a ring name. Above it: room for the row of «Cómo leerlo» and «Te toca». */
const PHONE_MX = 22;
const PHONE_MT = 14 + 56 / PHONE_SCALE;
const PHONE_MB = 14;
/** No narrower: a glyph at 3 or 9 o'clock on «Ahora» (radius 118 × sx, 42 px) must clear the phone's 112 px core. */
const PHONE_SX_MIN = 0.7;
export function stageForPhone(w: number, h: number): Stage {
  const sx = Math.round(Math.min(1, Math.max(PHONE_SX_MIN, (w / PHONE_SCALE / 2 - PHONE_MX) / RADIUS.idea)) * 20) / 20;
  // A short box (a notice above the map) flattens the rings, down to SHEET_SY_MIN, before it shrinks the glyphs.
  const sy = Math.round(Math.min(2, Math.max(SHEET_SY_MIN, (h / PHONE_SCALE - 4 - PHONE_MT - PHONE_MB) / 2 / RADIUS.idea)) * 20) / 20;
  const sw = Math.round(2 * (RADIUS.idea * sx + PHONE_MX));
  const sh = Math.round(2 * RADIUS.idea * sy + PHONE_MT + PHONE_MB) + 4;
  return { w: sw, h: sh, cx: sw / 2, cy: PHONE_MT + RADIUS.idea * sy + 2, sx, sy };
}

/** Panel redesign (MovilCajon): with the sheet open the map refits into the room between the row of controls and the
 *  sheet: wide, rounder rings at a smaller scale, the whole system visible. The rings are as wide as the phone allows;
 *  their height follows the room, but never so flat that a glyph at 12 o'clock on «Ahora» would touch the core. */
const SHEET_MB = 24;
export function stageForSheet(w: number, h: number): Stage {
  const sw = Math.round(2 * (RADIUS.idea + PHONE_MX));
  const s = w / sw;
  const sy = Math.round(Math.min(1.4, Math.max(SHEET_SY_MIN, (h / s - 2 * SHEET_MB - 4) / 2 / RADIUS.idea)) * 20) / 20;
  const sh = Math.round(2 * RADIUS.idea * sy + 2 * SHEET_MB) + 4;
  return { w: sw, h: sh, cx: sw / 2, cy: SHEET_MB + RADIUS.idea * sy + 2, sx: 1, sy };
}

/** Where a glyph's name sits, and how wide it may be (stage px; past it the name ends in «…»). `lines`: on a phone a
 *  name wraps to two lines within its width instead of ending in «…». */
export type LabelAt = { at: "below" | "left" | "right" | "above"; w: number; lines?: number; al?: "start" | "end"; sl?: number; dx?: number; dy?: number };

/** At rest only this many names show (the picked thing, then what moves, is stopped or is new), unless the project
 *  has so few things that all fit; the rest show on hover, on focus, from «Te toca», or all with «Nombres». */
/** The `hot` value that lights every glyph waiting on the owner at once. */
export const OWNER_HOT = "@owner";

export const REST_NAMES = 4;
const FEW = 5;
const RANK: Record<Punto["estado"], number> = { stopped: 1, moving: 2, new: 3, owner: 4, queued: 5, idea: 6 };
export type Box = [number, number, number, number];
const hit = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** A point on a ring of radius `r` (its height; its width is `r * sx`) at `a` degrees clockwise from 12 o'clock. */
const at = (g: Stage, r: number, a: number): readonly [number, number] => [g.cx + r * g.sx * Math.sin((a * Math.PI) / 180), g.cy - r * g.sy * Math.cos((a * Math.PI) / 180)];
/** The arc of a ring from `a0` to `a1` (clockwise), as an SVG path. */
function arcOf(g: Stage, r: number, a0: number, a1: number): string {
  const [x0, y0] = at(g, r, a0);
  const [x1, y1] = at(g, r, a1);
  const f = (v: number) => Math.round(v * 100) / 100;
  return `M${f(x0)} ${f(y0)} A${f(r * g.sx)} ${f(r * g.sy)} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f(x1)} ${f(y1)}`;
}

/** Where each glyph is drawn: on its ring, at the angle of how far it is. */
export const placeOf = (p: Punto, g: Stage = STAGE): readonly [number, number] => at(g, RADIUS[p.ring], p.angle);

/** The box a name takes on one side of its glyph. */
function boxOf(p: Punto, side: LabelAt["at"], w: number, k: number, g: Stage, lines = 1, al?: LabelAt["al"], sl = 1): Box {
  const [x, y] = placeOf(p, g);
  const r = p.size / 2;
  // `sl`: the small line's lines (0: left out, the last resort for a name that must show).
  const h = (lines * 17 + (subOf(p) && sl > 0 ? 2 + 15 * sl : 2)) * k;
  // Above or below, a name may also line up with the glyph's left edge (`start`) or right edge (`end`) instead of its middle.
  const x0 = al === "start" ? x - r : al === "end" ? x + r - w : x - w / 2;
  return side === "below" ? [x0, y + r + 6, x0 + w, y + r + 6 + h]
    : side === "above" ? [x0, y - r - 6 - h, x0 + w, y - r - 6]
    : side === "left" ? [x - r - 8 - w, y - h / 2, x - r - 8, y + h / 2]
    : [x + r + 8, y - h / 2, x + r + 8 + w, y + h / 2];
}
/** PLA-I90-5 polish: one rule for where a name goes: away from the centre. On the sides of a ring it sits beside the
 *  glyph on the outer side (left-aligned on the right half, right-aligned on the left); at the top and bottom, above
 *  or below. The other sides are only the fallback when that place is taken. */
const sidesOf = (p: Punto, g: Stage): LabelAt["at"][] => {
  const [x, y] = placeOf(p, g);
  const r = RADIUS[p.ring];
  const nx = (x - g.cx) / (r * g.sx);
  const out: LabelAt["at"] = nx >= 0 ? "right" : "left";
  const inn: LabelAt["at"] = nx >= 0 ? "left" : "right";
  const vert: LabelAt["at"] = y >= g.cy ? "below" : "above";
  const vInn: LabelAt["at"] = y >= g.cy ? "above" : "below";
  return Math.abs(nx) > 0.5 ? [out, vert, vInn, inn] : [vert, out, inn, vInn];
};
/** Panel redesign: the widths a name may take on a computer, measured: on one line, else on two (the narrowest split
 *  of its words), never wider than DESK_NAME_W and never cut short: a name that fits neither is left out. */
const DESK_NAME_W = 210;
const widthsOf = (p: Punto, k: number): { w: number; lines: number }[] => {
  const title = p.folded ? words(ORBITAS).more(p.folded.length) : p.title;
  const font = NAME_FONT[p.ring];
  const name = textW(title, font, 7.3);
  const sub = textW(subOf(p), "400 12px", 6.2);
  const out: { w: number; lines: number }[] = [];
  if (name <= DESK_NAME_W) out.push({ w: Math.max(sub, name) * k, lines: 1 });
  const ws = title.split(/\s+/);
  let two = Infinity;
  for (let i = 1; i < ws.length; i++) two = Math.min(two, Math.max(textW(ws.slice(0, i).join(" "), font, 7.3), textW(ws.slice(i).join(" "), font, 7.3)));
  if (two <= DESK_NAME_W && (!out[0] || Math.max(sub, two) * k < out[0].w - 8 * k)) out.push({ w: Math.max(sub, two + 4) * k, lines: 2 });
  return out;
};
const inside = (b: Box, g: Stage) => b[0] >= 0 && b[1] >= 0 && b[2] <= g.w && b[3] <= g.h;

/** Which names show at rest, and where: the most important first, each under its glyph, else beside it (the outer
 *  side first), else above, on two lines when one does not fit, left out when neither does (never cut short); never
 *  over another name, a glyph, the core or a ring name, and never off the stage. `all`: every glyph is a candidate («Nombres»). `k`: how much names grow so
 *  they stay readable when the stage shrinks. */
export function labelsOf(walk: Punto[], selected: string | null, k = 1, names: readonly (readonly [number, number])[] = [], all = false, g: Stage = STAGE, tails: ReadonlyMap<string, Box[]> = new Map()): Map<string, LabelAt> {
  const glyphs = walk.map((p) => {
    const [x, y] = placeOf(p, g);
    const r = p.size / 2 + 2;
    return { id: p.id, box: [x - r, y - r, x + r, y + r] as Box };
  });
  const core = 64 + 8;
  const placed: Box[] = [[g.cx - core, g.cy - core, g.cx + core, g.cy + core], ...names.map(([x, y]): Box => {
    // The ring name's chip as drawn (its text grows with k up to 1.6), plus a gap so a name never sits against it.
    const hw = 56 * Math.min(k, 1.6) + 8;
    const hh = 9 * Math.min(k, 1.6) + 8;
    return [x - hw, y - hh, x + hw, y + hh];
  })];
  const rank = (p: Punto) => (p.id === selected ? -1 : RANK[p.estado]);
  const ranked = [...walk].sort((a, b) => rank(a) - rank(b) || b.size - a.size);
  const candidates = all || walk.length <= FEW ? ranked : ranked.filter((p) => p.id === selected || p.estado === "moving" || p.estado === "stopped" || p.estado === "new").slice(0, REST_NAMES);
  const shown = new Map<string, LabelAt>();
  for (const p of candidates) {
    let got: { box: Box; at: LabelAt } | null = null;
    for (const { w, lines } of widthsOf(p, k)) {
      for (const side of sidesOf(p, g)) {
        const box = boxOf(p, side, w, k, g, lines);
        // A little air around each name, so two never touch.
        const air = 4 * k;
        const roomy: Box = [box[0] - air, box[1] - air, box[2] + air, box[3] + air];
        // Panel redesign: never across its own tail (the side flips instead).
        if (!inside(box, g) || placed.some((b) => hit(roomy, b)) || glyphs.some((q) => q.id !== p.id && hit(box, q.box)) || (tails.get(p.id) ?? []).some((b) => hit(box, b))) continue;
        got = { box, at: { at: side, w, ...(lines > 1 ? { lines } : {}) } };
        break;
      }
      if (got) break;
    }
    if (!got) continue;
    placed.push(got.box);
    shown.set(p.id, got.at);
  }
  return shown;
}

/** A name shown on hover or focus: full width, the first side that stays on the stage; it floats above the rest. */
export function peekOf(p: Punto, k = 1, g: Stage = STAGE): LabelAt {
  const { w, lines } = widthsOf(p, k)[0] ?? { w: DESK_NAME_W * k, lines: 2 };
  const side = sidesOf(p, g).find((s) => inside(boxOf(p, s, w, k, g, lines), g)) ?? "below";
  return { at: side, w, ...(lines > 1 ? { lines } : {}) };
}

export function useBox(el: HTMLElement | null): { w: number; h: number } {
  const [box, setBox] = useState<{ w: number; h: number }>({ w: STAGE.w, h: STAGE.h });
  const read = () => {
    if (!el) return;
    const w = Math.round(el.clientWidth);
    const h = Math.round(el.clientHeight);
    if (w > 0 && h > 0) setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
  };
  // Panel redesign: the box is read again after every render of its owner, before paint, so a render that changes it
  // (the pause banner going when fresh data comes in) re-renders the map at its new size before that frame shows. A
  // ResizeObserver alone delivers one frame late, and the core showed that frame unfitted (PLA panel audit).
  useLayoutEffect(read);
  useLayoutEffect(() => {
    if (!el) return;
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return box;
}

/** Panel redesign (Movil): on a phone, names by priority and only where they collide with nothing; this file's words
 *  stay, only where they go changes. What waits on the owner, then what is stopped, then what moves, then the rest;
 *  each name wraps to two lines within PHONE_NAME_W instead of ending in «…»; none touches the core, a glyph, a ring
 *  name, a tail, another name, the stage's edge or the controls over the map (`avoid`). The ring names sit at the top
 *  of their ring, clear of the core; when a name that must show (the picked thing, what waits on the owner, what is
 *  stopped) finds no room, the ring name makes way for it. `only`: the picked thing's name alone (the sheet is open). */
const PHONE_NAME_W = 130;
export const PHONE_CORE = 112;
/** The empty core's widest, in stage units: clear of the inner ring's name chip, which sits on RADIUS.now. */
const EMPTY_CORE_MAX = 190;
/** Panel redesign: the rings around an empty phone core that would like `d` stage units: the inner ring steps out
 *  until its name chip (at the ring's top, where the phone's rings are flattest) clears the core, the middle one
 *  halfway to the outer ring, which stays where the stage put it. The three names keep about 10 px between them on
 *  screen, so on a squat map the inner ring stops short and the core takes what is left. */
function ringsAround(d: number, k: number, ik: number, g: Stage, least: number): { rad: Record<Punto["ring"], number>; d: number } {
  const chipH = 11 * Math.min(k, 1.6) + 3;
  // The inner ring keeps RING_AIR on screen from the core all round: the phone's rings are ellipses, so its narrower
  // half decides.
  const flat = Math.min(g.sx, g.sy);
  // The ring's line is drawn inside its box: 2 px more keeps the room to the line itself.
  const air = (RING_AIR + 2) * ik;
  const want = (dd: number) => Math.max(RADIUS.now, (dd / 2 + chipH + 6 * k) / g.sy, (dd / 2 + air) / flat);
  const most = RADIUS.idea - (2 * (22 + 10) * k) / g.sy;
  let now = Math.min(most, want(d));
  let fit = Math.min(d, 2 * (now * g.sy - chipH - 6 * k), 2 * (now * flat - air));
  // `least`: the core its title needs on one line with CORE_AIR. Never smaller: the ring names close up instead.
  if (fit < least) {
    fit = least;
    now = Math.min(RADIUS.idea - (2 * (22 + 2) * k) / g.sy, want(least));
  }
  return { rad: { now, next: Math.max(RADIUS.next, (now + RADIUS.idea) / 2), idea: RADIUS.idea }, d: Math.max(PHONE_CORE, fit) };
}
/** Panel redesign: the empty phone core that holds its title alone on one line, CORE_AIR inside, in stage units (the
 *  title's size as orbitas.css sets it: 15 px grown with the stage, never under 11 px on screen). */
function emptyLeast(title: string, k: number, ik: number): number {
  const px = Math.max(15 * Math.min(k, 1.3), 11 * ik);
  const half = textW(title, `600 ${px}px`, px * 0.6) / 2;
  return 2 * (Math.hypot(half, px * 0.62) + CORE_AIR * ik) + 8;
}
/** Panel redesign: room between the core and the inner ring around an empty phone core, on screen. */
const RING_AIR = 14;
/** Panel redesign: every line the core shows keeps this much room to its edge, on screen. */
const CORE_AIR = 6;
/** How long, at most, the core's optional lines wait for its web font on the first load (PLA panel audit). */
const FONT_WAIT_MS = 2000;
/** Whether every line of text the core shows sits `air` or more inside its circle. Measured in the stage's own units
 *  (`stageW`: the stage's width there), so the answer does not depend on how far the map's scale transition has got
 *  (PLA panel audit, section 9). */
function coreFits(el: HTMLElement, stageW: number, air: number): boolean {
  const ratio = (el.parentElement?.getBoundingClientRect().width ?? 0) / stageW || 1;
  const c = el.getBoundingClientRect();
  const r = c.width / 2, cx = c.left + r, cy = c.top + c.height / 2;
  // The stage's transform: an element's own sizes (its line height) times this are its size on screen.
  const k = el.offsetWidth ? c.width / el.offsetWidth : 1;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const host = n.parentElement;
    // Text kept only for a screen reader is a 1 px box: it does not count.
    if (!host || host.offsetWidth <= 1) continue;
    range.selectNodeContents(n);
    // Each rendered line of the text as drawn: as wide as its letters, as tall as its line (its line height, or its
    // letters if they are taller). Not the element's block, whose empty corners hold no text (PLA panel audit: a
    // wrapped line's block is wider than its two balanced lines).
    const lh = parseFloat(getComputedStyle(host).lineHeight) * k || 0;
    for (const b of range.getClientRects()) {
      const half = Math.max(b.height, lh) / 2, mid = (b.top + b.bottom) / 2;
      for (const [x, y] of [[b.left, mid - half], [b.right, mid - half], [b.left, mid + half], [b.right, mid + half]] as const)
        if ((r - Math.hypot(x - cx, y - cy)) / ratio < air) return false;
    }
  }
  return true;
}
const PRIO: Record<Punto["estado"], number> = { owner: 0, stopped: 1, moving: 2, new: 3, queued: 4, idea: 5 };
/** A text's width in px at k = 1, measured with the page's own font where there is a page (a guess per letter elsewhere). */
let pen: CanvasRenderingContext2D | null | undefined;
function textW(t: string, font: string, perChar: number): number {
  if (pen === undefined) pen = typeof document !== "undefined" ? (document.createElement("canvas").getContext?.("2d") ?? null) : null;
  if (!pen) return t.length * perChar;
  pen.font = `${font} "Geist Variable", system-ui, sans-serif`;
  return pen.measureText(t).width * 1.04 + 2;
}
const NAME_FONT: Record<Punto["ring"], string> = { now: "600 13.5px", next: "500 13px", idea: "500 12.5px" };
function phoneWidths(p: Punto, k: number, w = words(ORBITAS), paused = false, bare = false, heavy = false): { w: number; lines: number; sl?: number }[] {
  // The picked thing's name is drawn bold (600), so it is measured bold.
  const name = textW(p.folded ? w.more(p.folded.length) : p.title, heavy ? NAME_FONT[p.ring].replace(/^\d+/, "600") : NAME_FONT[p.ring], 7.3);
  if (bare) return [{ w: Math.min(name, PHONE_NAME_W) * k, lines: name > PHONE_NAME_W ? 2 : 1, sl: 0 }, { w: Math.min(PHONE_NAME_W, name / 2 + 14) * k, lines: 2, sl: 0 }];
  const sub = textW(subOf(p, w, paused), "400 12px", 6.2);
  const one = { w: Math.max(sub, Math.min(name, PHONE_NAME_W)) * k, lines: name > PHONE_NAME_W ? 2 : 1 };
  // A two-line name half as wide often fits beside a glyph where one long line does not.
  const two = { w: Math.max(sub, Math.min(PHONE_NAME_W, name / 2 + 14)) * k, lines: 2 };
  // Narrower still: the small line wraps too («3 de 4 ·» / «te espera»), for a glyph close to the stage's edge.
  const three = { w: Math.max(sub / 2 + 18, Math.min(PHONE_NAME_W, name > 70 ? name / 2 + 14 : name)) * k, lines: name > 70 ? 2 : 1, sl: 2 };
  const out = name > 70 && two.w < one.w - 8 * k ? [one, two] : [one];
  return sub > 70 && three.w < out[out.length - 1]!.w - 8 * k ? [...out, three] : out;
}
export function phoneLayout(
  o: Orbitas,
  walk: Punto[],
  selected: string | null,
  k: number,
  g: Stage,
  tails: ReadonlyMap<string, Box[]>,
  avoid: Box[] = [],
  only = false,
  chipHalf: Record<Punto["ring"], number> = { now: 56, next: 56, idea: 56 },
  paused = false,
  rad: Record<Punto["ring"], number> = RADIUS,
  coreD = PHONE_CORE,
): { named: Map<string, LabelAt>; chipsAt: Record<Punto["ring"], readonly [number, number]> } {
  // The core is round: a box clears it when its nearest point is further than the core's radius (plus air).
  const cr = coreD / 2 + 6;
  const onCore = (b: Box) => Math.hypot(Math.max(b[0] - g.cx, 0, g.cx - b[2]), Math.max(b[1] - g.cy, 0, g.cy - b[3])) < cr;
  const core: Box = [g.cx - cr, g.cy - cr, g.cx + cr, g.cy + cr];
  const glyphs = walk.map((p) => {
    const [x, y] = placeOf(p, g);
    const r = p.size / 2 + 3;
    return { id: p.id, box: [x - r, y - r, x + r, y + r] as Box };
  });
  const allTails = [...tails.values()].flat();
  const edge = 4;
  const within = (b: Box) => b[0] >= edge && b[1] >= edge && b[2] <= g.w - edge && b[3] <= g.h - edge;
  // `dr`: a ring name may sit a little outside (or inside) its ring's line when a glyph holds the top of it.
  const chip = (r: Punto["ring"], a: number, dr = 0): Box => {
    const [x, y] = at(g, rad[r] + dr, a);
    const hw = chipHalf[r] * Math.min(k, 1.6) + 4;
    const hh = 11 * Math.min(k, 1.6) + 3;
    return [x - hw, y - hh, x + hw, y + hh];
  };
  const placed: Box[] = [];
  const named = new Map<string, LabelAt>();
  const air = 4 * k;
  const spotsOf = (p: Punto): [LabelAt["at"], LabelAt["al"]][] => {
    const out: LabelAt["al"] = placeOf(p, g)[0] < g.cx ? "end" : "start";
    return sidesOf(p, g).flatMap((side): [LabelAt["at"], LabelAt["al"]][] => (side === "below" || side === "above" ? [[side, undefined], [side, out]] : [[side, undefined]]));
  };
  const keep = (p: Punto, box: Box, at: LabelAt) => {
    placed.push(box);
    named.set(p.id, at);
  };
  // `bare`: without its small line («3 de 4 · te espera»), only for a name that must show and found no room with it.
  const tryPlace = (p: Punto, blockers: Box[], close = false, bare = false): boolean => {
    // Above and below, centred first, then lined up with the glyph's outer edge (away from the core).
    const spots = spotsOf(p);
    for (const { w, lines, sl } of phoneWidths(p, k, undefined, paused, bare, p.id === selected))
      for (const [side, al] of spots) {
        const box = boxOf(p, side, w, k, g, lines, al, sl);
        const roomy: Box = [box[0] - air, box[1] - air, box[2] + air, box[3] + air];
        // Well clear of other glyphs, so a name never reads as a neighbour's.
        // (A name that must show may come as close as any two names do.)
        const wide: Box = close ? roomy : [box[0] - 8 * k, box[1] - 4 * k, box[2] + 8 * k, box[3] + 4 * k];
        if (!within(box) || onCore(box) || glyphs.some((q) => q.id !== p.id && hit(wide, q.box)) || allTails.some((b) => hit(box, b))) continue;
        if (avoid.some((b) => hit(box, b)) || placed.some((b) => hit(roomy, b)) || blockers.some((b) => hit(roomy, b))) continue;
        keep(p, box, { at: side, w, lines, ...(al ? { al } : {}), ...(sl !== undefined ? { sl } : {}) });
        return true;
      }
    return false;
  };
  const rank = (p: Punto) => (p.id === selected ? -1 : PRIO[p.estado]);
  const ranked = [...walk].sort((a, b) => rank(a) - rank(b) || RINGS.indexOf(a.ring) - RINGS.indexOf(b.ring) || b.size - a.size);
  const must = ranked.filter((p) => p.id === selected || (!only && !p.folded && (p.estado === "owner" || p.estado === "stopped")));
  // The names that must show come first, clear of where the ring names would sit; failing that, the ring names move.
  const atTop = RINGS.map((r) => chip(r, 0));
  // Last resorts, in order: the name without its small line, then (it must be drawn) the spot that covers the least.
  // Shifted a little off its usual place (away along the side, or further out), the nearest spot that hits nothing;
  // only when none does, the one that covers the least.
  const shifts: [number, number][] = [[0, 0]];
  for (let d = 8; d <= 96; d += 8) shifts.push([d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, d], [d, -d], [-d, -d]);
  // `free`: only a spot that hits nothing (clear of `extra` too, with the usual air); else the least covering one.
  // `reach`: how far off its place a name may go (a name too far off would read as a neighbour's).
  const least = (p: Punto, free = false, extra: Box[] = [], reach = 96): boolean => {
    let best: { box: Box; at: LabelAt; n: number } | null = null;
    const over = (b: Box, x: Box) => Math.max(0, Math.min(b[2], x[2]) - Math.max(b[0], x[0])) * Math.max(0, Math.min(b[3], x[3]) - Math.max(b[1], x[1]));
    search: for (const [sx, sy] of shifts.filter(([a, b]) => Math.max(Math.abs(a), Math.abs(b)) <= reach))
      for (const { w, lines, sl } of phoneWidths(p, k, undefined, paused, true, p.id === selected))
        for (const [side, al] of spotsOf(p)) {
          const b0 = boxOf(p, side, w, k, g, lines, al, sl);
          const dx = sx * k, dy = sy * k;
          const box: Box = [b0[0] + dx, b0[1] + dy, b0[2] + dx, b0[3] + dy];
          // Its own glyph stays clear too: a shifted name never covers the thing it names.
          const own = glyphs.find((q) => q.id === p.id)!.box;
          const roomy: Box = [box[0] - air, box[1] - air, box[2] + air, box[3] + air];
          const n = (within(box) ? 0 : 1e7) + (onCore(box) ? 1e5 : 0) + over(box, own) * 50 + avoid.reduce((m, x) => m + over(box, x) * 50, 0) + [...placed, ...extra].reduce((m, x) => m + over(roomy, x) * 50, 0) + glyphs.reduce((m, q) => m + (q.id === p.id ? 0 : over(roomy, q.box) * 10), 0) + allTails.reduce((m, x) => m + over(box, x), 0);
          if (!best || n < best.n) best = { box, at: { at: side, w, lines, sl, ...(al ? { al } : {}), ...(dx || dy ? { dx, dy } : {}) }, n };
          if (n === 0) break search;
        }
    if (!best || (free && best.n > 0)) return false;
    keep(p, best.box, best.at);
    return true;
  };
  for (const p of must)
    if (!tryPlace(p, atTop) && !tryPlace(p, []) && !tryPlace(p, atTop, true) && !tryPlace(p, [], true) && !tryPlace(p, [], true, true)) least(p);
  // The ring names: at the top of their ring (on its line, else just outside or inside it), else the nearest angle up
  // to 90° either side, else anywhere on it.
  const near = [0, 10, -10, 20, -20, 30, -30, 40, -40];
  const tries: [number, number][] = [
    ...near.flatMap((a): [number, number][] => [[a, 0], [a, 20], [a, -20], [a, 34], [a, -34], [a, 48], [a, 62], [a, 76]]),
    ...[50, -50, 60, -60, 70, -70, 80, -80, 90, -90].flatMap((a): [number, number][] => [[a, 0], [a, 20], [a, -20], [a, 34], [a, -34]]),
    ...Array.from({ length: 17 }, (_, i): [number, number][] => [[100 + i * 10, 0], [100 + i * 10, 20], [100 + i * 10, -20], [100 + i * 10, 34], [100 + i * 10, -34]]).flat(),
    ...[5, -5, 15, -15, 25, -25, 35, -35, 45, -45].flatMap((a): [number, number][] => [[a, 0], [a, 20], [a, -20], [a, 34], [a, 48]]),
  ];
  const chips: Box[] = [];
  const chipsAt = {} as Record<Punto["ring"], readonly [number, number]>;
  for (const r of RINGS) {
    const fits = ([a, dr]: [number, number]) => {
      const b = chip(r, a, dr);
      // A ring name keeps clear of the core's whole square, not just its circle: it reads as sitting on it otherwise.
      return within(b) && !hit(b, core) && !glyphs.some((q) => hit(b, q.box)) && !allTails.some((t) => hit(b, t)) && !avoid.some((x) => hit(b, x)) && !placed.some((x) => hit(b, x)) && !chips.some((x) => hit(b, x));
    };
    // With no free place, the one that covers the least.
    const area = ([a, dr]: [number, number]) => {
      const b = chip(r, a, dr);
      const over = (x: Box) => Math.max(0, Math.min(b[2], x[2]) - Math.max(b[0], x[0])) * Math.max(0, Math.min(b[3], x[3]) - Math.max(b[1], x[1]));
      return [core, ...chips, ...avoid].reduce((n, x) => n + over(x) * 100, 0) + [...glyphs.map((q) => q.box), ...placed].reduce((n, x) => n + over(x), 0) + (within(b) ? 0 : 1e6);
    };
    const [a, dr] = tries.find(fits) ?? [...tries].sort((x, y) => area(x) - area(y))[0]!;
    chipsAt[r] = at(g, rad[r] + dr, a);
    chips.push(chip(r, a, dr));
  }
  // The rest, as many as fit with nothing hit: in their place, else without their small line, else a little off it.
  if (!only) for (const p of ranked) if (!named.has(p.id) && !tryPlace(p, chips) && !tryPlace(p, chips, false, true)) least(p, true, chips, 16);
  return { named, chipsAt };
}

/** How much room a ring's name has at angle `a`: its distance to the nearest glyph or name (-Infinity on a tail). */
function ringRoom(o: Orbitas, ring: Punto["ring"], a: number, k: number, names: Box[], g: Stage): number {
  // PLA-I90-5: clear of every glyph, not only its own ring's, and of the names already placed (names come first).
  const half = 56 * Math.min(k, 1.6) + 8;
  const tall = 12 * Math.min(k, 1.6) + 4;
  const r = RADIUS[ring];
  // A tail runs along its ring behind the glyph: the name never sits on it.
  const pad = (half / r) * (180 / Math.PI);
  const onTail = o.puntos.some((p) => p.ring === ring && p.trail > 0 && (((p.angle - a) % 360) + 360) % 360 < p.trail + pad + (p.size / 2 / r) * (180 / Math.PI));
  if (onTail) return -Infinity;
  const [x, y] = at(g, r, a);
  return Math.min(
    Infinity,
    ...o.puntos.map((p) => {
      const [px, py] = placeOf(p, g);
      const dx = Math.max(0, Math.abs(px - x) - half);
      const dy = Math.max(0, Math.abs(py - y) - tall);
      return Math.hypot(dx, dy) - p.size / 2;
    }),
    ...names.map((b) => Math.hypot(Math.max(0, b[0] - (x + half), x - half - b[2]), Math.max(0, b[1] - (y + tall), y - tall - b[3]))),
  );
}

/** PLA-I90-5 polish: where the three rings' names sit. On one axis, like a ruler: at 12 o'clock when it is free on
 *  every ring, else the nearest angle free on all three; only when none is, each ring's own nearest free place. */
export function ringNamesAt(o: Orbitas, k = 1, names: Box[] = [], g: Stage = STAGE, pad = 0): Record<Punto["ring"], number> {
  const tries = Array.from({ length: 37 }, (_, i) => (360 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 10) % 360);
  // A name's chip as drawn; three on one axis must also clear each other (on a tall phone stage, at 3 o'clock the
  // rings are close together across and the chips stacked into one row).
  const chip = (r: Punto["ring"], a: number): Box => {
    const [x, y] = at(g, RADIUS[r], a);
    const hw = 56 * Math.min(k, 1.6) + 4;
    const hh = 10 * Math.min(k, 1.6) + 3;
    return [x - hw, y - hh, x + hw, y + hh];
  };
  const apart = (a: number) => !hit(chip("now", a), chip("next", a)) && !hit(chip("next", a), chip("idea", a)) && !hit(chip("now", a), chip("idea", a));
  // Panel redesign: and whole on the map, clear of its faded edge (`pad`, stage px). On a computer the margins beside
  // the rings are wider than any chip; on a phone's narrow stage a chip at 3 or 9 o'clock would hang off the edge.
  const inside = (r: Punto["ring"], a: number) => {
    const [x0, y0, x1, y1] = chip(r, a);
    return x0 >= pad && y0 >= pad && x1 <= g.w - pad && y1 <= g.h - pad;
  };
  const shared = tries.find((a) => apart(a) && RINGS.every((r) => inside(r, a) && ringRoom(o, r, a, k, names, g) > 6));
  if (shared !== undefined) return { now: shared, next: shared, idea: shared };
  const taken: Box[] = [...names];
  const own = (r: Punto["ring"]) => {
    let best = 0;
    let bestRoom = -Infinity;
    for (const a of tries) {
      if (!inside(r, a)) continue;
      const m = ringRoom(o, r, a, k, taken, g);
      if (m > 6) {
        best = a;
        break;
      }
      if (m > bestRoom) [best, bestRoom] = [a, m];
    }
    taken.push(chip(r, best));
    return best;
  };
  return { now: own("now"), next: own("next"), idea: own("idea") };
}

type Tail = { d: string; from: readonly [number, number]; to: readonly [number, number]; boxes: Box[] };
function tailOf(p: Punto, g: Stage, all: Punto[]): Tail | null {
  if (!p.trail) return null;
  const r = RADIUS[p.ring];
  const deg = (px: number) => (px / r) * (180 / Math.PI);
  const end = p.angle - deg(p.size / 2 + 4);
  // PLA-I90-5 polish: it stops short of the glyph behind it on the ring, so it never reads as a line between two things.
  const behind = all
    .filter((q) => q !== p && q.ring === p.ring)
    .map((q) => ({ q, gap: (((p.angle - q.angle) % 360) + 360) % 360 }))
    .sort((a, b) => a.gap - b.gap)[0];
  const room = behind ? behind.gap - deg(p.size / 2 + 4) - deg(behind.q.size / 2 + 14) : p.trail;
  const len = Math.min(p.trail, room);
  if (len < 4) return null;
  // Small boxes along it, so a name can keep off it.
  const n = Math.max(2, Math.ceil(len / 3));
  const boxes = Array.from({ length: n + 1 }, (_, i): Box => {
    const [x, y] = at(g, r, end - (len * i) / n);
    return [x - 3, y - 3, x + 3, y + 3];
  });
  return { d: arcOf(g, r, end - len, end), from: at(g, r, end - len), to: at(g, r, end), boxes };
}

/** The order the arrow keys walk: each ring from the centre out, clockwise. */
export const walkOf = (o: Orbitas): Punto[] => RINGS.flatMap((r) => o.puntos.filter((p) => p.ring === r).sort((a, b) => a.angle - b.angle));

export function Sistema({
  o,
  selected,
  onSelect,
  paused,
  scale = 1,
  hot = null,
  onHot,
  g = STAGE,
  onToca,
  phone = false,
  only = false,
  avoid = [],
}: {
  o: Orbitas;
  selected: string | null;
  onSelect: (id: string) => void;
  paused: boolean;
  scale?: number;
  /** The glyph lit from outside (a «Te toca» row pointed at) or by the pointer here: its name shows, the rest dim. */
  hot?: string | null;
  onHot?: (id: string | null) => void;
  /** The stage's shape for this map (stageFor). */
  g?: Stage;
  /** PLA-I90-5 polish: the core's amber half opens «Te toca». */
  onToca?: () => void;
  /** Panel redesign (Movil): a phone's names (phoneLayout); `only`: the picked thing's name alone; `avoid`: stage
   *  boxes under the controls over the map. */
  phone?: boolean;
  only?: boolean;
  avoid?: Box[];
}) {
  const w = words(ORBITAS);
  const walk = walkOf(o);
  const sel = walk.find((p) => p.id === selected) ?? null;
  const tailBy = new Map<string, Tail>();
  for (const p of o.puntos) {
    const t = tailOf(p, g, o.puntos);
    if (t) tailBy.set(p.id, t);
  }
  const tails = [...tailBy.values()];
  const tailBoxes = new Map([...tailBy].map(([id, t]) => [id, t.boxes]));
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step || walk.length < 2) return;
    e.preventDefault();
    const i = walk.findIndex((p) => p.id === id);
    const next = walk[(i + step + walk.length) % walk.length]!;
    onSelect(next.id);
    const root = e.currentTarget.closest(".ob-sys");
    (root?.querySelector(`[data-id="${CSS.escape(next.id)}"]`) as HTMLElement | null)?.focus();
  };
  // Names, ring names and the core's word keep their size on the page as the stage shrinks or is zoomed in: they read
  // at 12 px or more, and zooming makes the glyphs bigger and the room between them wider, not the words.
  const k = Math.min(2.2, Math.max(0.45, 1 / scale));
  // PLA-I90-5: names first (the moving thing's name matters more than where «Ideas» sits), then each ring's name in the
  // room they leave. Every name that fits shows: a map you have to hover to read is not read.
  // A ring name's chip, half its width at k = 1: mono 11 px with wide letters, its count, its padding.
  const per0 = (r: Punto["ring"]) => o.puntos.filter((p) => p.ring === r).reduce((n, p) => n + (p.folded ? p.folded.length : 1), 0);
  const chipHalf = Object.fromEntries(RINGS.map((r) => [r, (w.rings[r].length * 7.9 + (per0(r) > 0 ? 7 + String(per0(r)).length * 7.9 : 0) + 22) / 2])) as Record<Punto["ring"], number>;
  // Panel redesign: an empty project has no glyphs to make room for, so on a phone its core takes the room its two
  // lines need (about 136 px on screen, as in the artboard's empty map), and the inner rings step out around it so
  // the inner ring's name stays clear of it.
  const around = phone && !paused && walk.length === 0 ? ringsAround(Math.min(EMPTY_CORE_MAX, Math.max(PHONE_CORE, 136 / scale)), k, 1 / scale, g, emptyLeast(w.coreEmpty, k, 1 / scale)) : null;
  const emptyD = around?.d ?? null;
  const rad = around?.rad ?? RADIUS;
  const lay = phone ? phoneLayout(o, walk, selected, k, g, tailBoxes, avoid, only, chipHalf, paused, rad, emptyD ?? PHONE_CORE) : null;
  const named = lay ? lay.named : labelsOf(walk, selected, k, [], true, g, tailBoxes);
  const nameBoxes = [...named].map(([id, l]) => boxOf(walk.find((p) => p.id === id)!, l.at, l.w, k, g, l.lines, l.al, l.sl));
  const angles = lay ? null : ringNamesAt(o, k, nameBoxes, g, 24 / scale);
  // How many things each ring holds, clusters counted by what is inside them.
  const per = (r: Punto["ring"]) => o.puntos.filter((p) => p.ring === r).reduce((n, p) => n + (p.folded ? p.folded.length : 1), 0);
  const names = RINGS.map((r) => (lay ? lay.chipsAt[r] : at(g, RADIUS[r], angles![r])));
  const hotP = hot ? (walk.find((p) => p.id === hot) ?? null) : null;
  // PLA-I90-5: pointing at «Te toca» lights every glyph that waits on the owner.
  const allOwner = hot === OWNER_HOT;
  // `--ob-ik`: the true inverse of the scale, uncapped, for the few words that must hold a size on screen whatever the
  // stage (the core's main line on a small phone map).
  const style = { width: g.w, height: g.h, transform: `scale(${scale})`, "--ob-k": k, "--ob-ik": 1 / scale } as CSSProperties;
  // Panel redesign: on a phone the core's words keep 11 px or more on screen, so what it shows follows its size there.
  // With a sheet open (the small map) it shows only its main line (the count, «En pausa»); paused, a core under 80 px
  // does too. Under 60 px there is no room for «En pausa» on one line, so the paused core shows a pause mark. A count
  // with the sheet closed always keeps the line that says what it counts. The words left out stay for a screen reader.
  const coreD = (emptyD ?? PHONE_CORE) * scale;
  const lean = phone && (only || (paused && coreD < 80));
  const tiny = phone && coreD < 60;
  const coreRef = useRef<HTMLDivElement>(null);
  const coreKind = paused ? "paused" : walk.length === 0 ? "empty" : o.toca.length ? "toca" : "calm";
  // Panel redesign: one rule for every core, on a phone and a computer: after layout, each line it shows sits CORE_AIR
  // or more inside its circle. What gives way, in order:
  //  - a count or calm core: its number closes up, shrinks (to 22 px on screen, 16 px on a computer) and rises a
  //    little; then, on a phone, a count's third line («1 en curso») steps out. Its second line («te esperan», «en
  //    curso») stays: a bare number only shows with a sheet open, or where nothing else can keep the rule.
  //  - a paused or empty core: its small line wraps to two lines; then it steps out; then the main line steps down,
  //    to 11 px on screen (9 px on a computer).
  //  - any core whose main line still fails at that floor: the line steps out, and a paused core shows its pause mark.
  // Lines that step out stay for a screen reader.
  // The fit is a pure function of the target scale and the content: every run starts from the unfitted core, and
  // every size it works with is in the stage's units at the scale the map is going to (`scale`), not the one a
  // transition is passing through. It runs before paint after each render, and again when the core's box changes or a
  // font arrives (a ResizeObserver and `document.fonts`).
  const fitRef = useRef<() => void>(() => {});
  const firstFit = useRef<number | null>(null);
  const fontWaitOver = useRef(false);
  fitRef.current = () => {
    const el = coreRef.current;
    if (!el) return;
    const fits = () => coreFits(el, g.w, CORE_AIR / scale);
    const subs = [...el.querySelectorAll<HTMLElement>(":scope > span, :scope > button > span, :scope > i")];
    const counts = coreKind === "toca" || coreKind === "calm";
    const main = el.querySelector<HTMLElement>(":scope > b, :scope > button > b");
    const tight = [el, el.querySelector<HTMLElement>(":scope > button")].filter((t): t is HTMLElement => !!t);
    const kids = [...el.children] as HTMLElement[];
    const lift = (px: number) => { for (const c of kids) c.style.translate = px ? `0 ${-px}px` : ""; };
    const wrap = (on: boolean) => {
      for (const x of subs) Object.assign(x.style, on ? { whiteSpace: "normal", maxWidth: "82%", textWrap: "balance" } : { whiteSpace: "", maxWidth: "", textWrap: "" });
    };
    for (const x of subs) x.removeAttribute("data-cut");
    main?.removeAttribute("data-cut");
    el.removeAttribute("data-mark");
    if (main) main.style.fontSize = "";
    for (const t of tight) t.style.gap = "";
    lift(0);
    wrap(false);
    // On the first load only, while the core's own font is not there yet, the lines the fit may drop wait hidden: the
    // fallback font is narrower, and a line shown with it and cut when the font arrives flashes (PLA panel audit:
    // «Lo tuyo sigue aquí» for 80–160 ms). The wait ends for good when that font is there or FONT_WAIT_MS after the
    // first fit, whichever is first (a font that never answers must not hide them); after that a refit just fits with
    // the font being drawn, so a line already drawn is never hidden because a font is loading.
    const optional = coreKind === "paused" || coreKind === "empty" ? subs : phone && !lean && coreKind === "toca" ? subs.filter((x) => x.matches(".mv, i")) : [];
    firstFit.current ??= performance.now();
    if (!fontWaitOver.current) {
      const fonts = document.fonts;
      // The core's own font: the first family its lines use (the core itself while it shows none that can step out).
      // It is waited for only while a face of it is loading; one that failed or was never asked for does not count.
      fits(); // lays the core out, which asks for the faces its text needs
      const own = new Set([el, main, ...subs].filter((x): x is HTMLElement => !!x).map((x) => (getComputedStyle(x).fontFamily.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "")));
      let ready = true;
      fonts?.forEach?.((f) => { if (f.status === "loading" && own.has(f.family.replace(/^["']|["']$/g, ""))) ready = false; });
      if (ready || performance.now() - firstFit.current >= FONT_WAIT_MS) fontWaitOver.current = true;
    }
    if (!fontWaitOver.current && optional.length) {
      for (const x of optional) x.setAttribute("data-cut", "");
      if (fits()) return;
    } else if (fits()) return;
    const shrink = (floorPx: number) => {
      if (!main) return false;
      let px = parseFloat(getComputedStyle(main).fontSize);
      const floor = floorPx / scale;
      while (!fits() && px > floor) {
        px = Math.max(floor, px - 1 / scale);
        main.style.fontSize = `${px}px`;
      }
      return fits();
    };
    const drop = (from: HTMLElement[], then: () => boolean) => {
      const shown = from.filter((x) => x.offsetWidth > 1);
      while (shown.length && !fits()) {
        shown.pop()!.setAttribute("data-cut", "");
        // A divider left last goes with the line it divided.
        while (shown.at(-1)?.tagName === "I") shown.pop()!.setAttribute("data-cut", "");
        if (then()) return true;
      }
      return fits();
    };
    if (counts) {
      const squeeze = () => {
        if (main) main.style.fontSize = "";
        lift(0);
        for (const t of tight) t.style.gap = "0px";
        shrink(phone ? 22 : 16);
        for (let up = 1; up <= 16 && !fits(); up++) lift(up / scale);
        if (!fits()) lift(0);
        return fits();
      };
      if (squeeze()) return;
      if (phone && !lean && coreKind === "toca" && drop(subs.filter((x) => x.matches(".mv, i")), squeeze)) return;
      // Past this point a line at its floor would be drawn outside the rule: the small lines step out, then the number
      // goes down to the words' floor, then it steps out too (below).
      if (drop(subs, squeeze)) return;
      if (shrink(phone ? 11 : 9)) return;
    } else {
      wrap(true);
      if (fits()) return;
      if (drop(subs, () => false)) return;
      // The 11 px floor is the phone's; a computer's small map (a drawer open) already draws its small lines near 9 px.
      if (shrink(phone ? 11 : 9)) return;
    }
    // A line that fails at its floor is never drawn: it steps out (it stays for a screen reader), and a paused core
    // shows the pause mark in its place (PLA panel audit: «En pausa» at 11 px 5.4 px from the edge of a 60.3 px core).
    if (main) main.setAttribute("data-cut", "");
    if (coreKind === "paused") el.setAttribute("data-mark", "");
  };
  useLayoutEffect(() => fitRef.current());
  useLayoutEffect(() => {
    const el = coreRef.current;
    if (!el) return;
    const again = () => fitRef.current();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    ro?.observe(el);
    document.fonts?.addEventListener?.("loadingdone", again);
    document.fonts?.addEventListener?.("loadingerror", again);
    void document.fonts?.ready?.then(again);
    // The end of the first-load font wait (above): fit then with whatever font is drawn.
    const cap = setTimeout(again, FONT_WAIT_MS + 50);
    return () => {
      ro?.disconnect();
      clearTimeout(cap);
      document.fonts?.removeEventListener?.("loadingdone", again);
      document.fonts?.removeEventListener?.("loadingerror", again);
    };
  }, []);
  const ring = (r: Punto["ring"], extra = 0): CSSProperties => ({ left: g.cx, top: g.cy, width: (rad[r] * g.sx + extra) * 2, height: (rad[r] * g.sy + extra) * 2 });
  return (
    <div className={["ob-sys", phone && "phone", lean && "lean", tiny && "tiny", paused && "paused", (hotP || allOwner) && "has-hot"].filter(Boolean).join(" ")} role="group" aria-label={w.system} style={style} onMouseLeave={() => onHot?.(null)}>
      <div className="ob-glow" aria-hidden="true" style={ring("next", 40)} />
      {RINGS.map((r) => (
        <div key={r} className={`ob-ring ${r} ${hotP?.ring === r ? "hot" : ""}`} aria-hidden="true" style={ring(r)} />
      ))}
      {RINGS.map((r, i) => (
        <span key={r} className={`ob-rn ${r}`} aria-hidden="true" style={{ left: names[i]![0], top: names[i]![1] }}>
          {w.rings[r]}
          {per(r) > 0 && <em>{per(r)}</em>}
        </span>
      ))}

      <svg className="ob-lines" aria-hidden="true" width={g.w} height={g.h}>
        {/* Each tail fades in from nothing to its glyph. */}
        <defs>
          {tails.map((t, i) => (
            <linearGradient key={i} id={`ob-tail-${i}`} gradientUnits="userSpaceOnUse" x1={t.from[0]} y1={t.from[1]} x2={t.to[0]} y2={t.to[1]}>
              <stop offset="0" stopColor="#a78bfa" stopOpacity="0" />
              <stop offset="1" stopColor="#a78bfa" stopOpacity="1" />
            </linearGradient>
          ))}
        </defs>
        {tails.map((t, i) => (
          <g key={i} stroke={`url(#ob-tail-${i})`}>
            <path d={t.d} className="tl soft" />
            <path d={t.d} className="tl line" />
          </g>
        ))}
      </svg>

      {/* PLA-I90-5 polish: the core answers the owner's question first: what waits on him (amber, opens «Te toca»),
          then what is under way. Paused or empty, it says so in its place. */}
      <div ref={coreRef} className={["ob-core", paused ? "paused" : walk.length === 0 ? "empty" : o.toca.length ? "toca" : "calm"].join(" ")} style={{ left: g.cx, top: g.cy, ...(emptyD ? { width: emptyD, height: emptyD } : {}) }}>
        {paused ? (
          <>
            <b className="w">{w.corePaused}</b>
            <span>{w.corePausedSub}</span>
          </>
        ) : walk.length === 0 ? (
          <>
            <b className="w">{w.coreEmpty}</b>
            <span>{w.coreEmptySub}</span>
          </>
        ) : o.toca.length ? (
          <>
            <button type="button" className="ob-core-toca" onClick={onToca} onMouseEnter={() => onHot?.(OWNER_HOT)} onMouseLeave={() => onHot?.(null)} onFocus={() => onHot?.(OWNER_HOT)} onBlur={() => onHot?.(null)} aria-label={w.tocaPillAria(o.toca.length)} data-control="orbitas-nucleo-toca">
              <b>{o.toca.length}</b>
              <span>{w.coreToca(o.toca.length)}</span>
            </button>
            <i aria-hidden="true" />
            <span className="mv">{w.coreMoving(o.core)}</span>
          </>
        ) : (
          <>
            <b>{o.core}</b>
            <span>{w.coreCalm}</span>
          </>
        )}
      </div>

      {sel && (() => {
        const [x, y] = placeOf(sel, g);
        return <i className="ob-ret" aria-hidden="true" style={{ left: x, top: y, width: sel.size + 18, height: sel.size + 18 }} />;
      })()}

      {walk.map((p, i) => {
        const [x, y] = placeOf(p, g);
        const isHot = p.id === hot || (allOwner && p.estado === "owner");
        // A name that found no room floats above the rest for the one pointed at or picked.
        // (On a phone the picked thing always has its own place, so it never floats over a neighbour.)
        const float = (p.id === hot || p.id === selected) && !named.has(p.id) && !(phone && p.id === selected);
        const label = float ? peekOf(p, k, g) : (named.get(p.id) ?? null);
        return (
          <Glifo
            key={p.id}
            p={p}
            x={x}
            y={y}
            i={i}
            selected={p.id === selected}
            hot={isHot}
            peek={float}
            label={label}
            onPick={onSelect}
            onKey={onKey}
            onHot={onHot}
            paused={paused}
          />
        );
      })}
    </div>
  );
}

/** A small glyph for the legend, drawn like the real ones: its edge in three steps (one done in its state's colour, the
 *  current one white, the last dim), dashed for an idea, a dot for what is stopped, a spark for what is new. */
function Mini({ estado }: { estado: Punto["estado"] }) {
  const c = COLOR[estado];
  const s = 18;
  const stroke = 2.8;
  const dashed = estado === "idea";
  const pasos: Paso[] = estado === "new" ? [{ title: "", s: "now" }, { title: "", s: "next" }, { title: "", s: "next" }] : [{ title: "", s: "done" }, { title: "", s: "now" }, { title: "", s: "next" }];
  const edge = dashed ? { done: "", now: "", next: circlePath(s / 2, s / 2, s / 2 - stroke / 2 - 1) } : edgeOf(pasos, s, stroke);
  return (
    <svg className={`ob-mini ${estado}`} width={s} height={s} viewBox={`0 0 ${s} ${s}`} aria-hidden="true">
      <path d={edge.next} fill="none" stroke={dashed ? "rgba(255,255,255,.3)" : "rgba(255,255,255,.14)"} strokeWidth={stroke} strokeDasharray={dashed ? "2 4.5" : undefined} strokeLinecap="round" />
      <path d={edge.done} fill="none" stroke={c} strokeWidth={stroke} strokeLinecap="round" />
      <path d={edge.now} fill="none" stroke="#fff" strokeWidth={stroke} strokeLinecap="round" />
      {estado === "stopped" && <circle cx={s / 2} cy={s / 2} r={s * 0.28} fill={c} />}
      {estado === "new" && <path d={corePath("new", s)} fill="#fff" />}
    </svg>
  );
}

/** What the map means: where a thing is (its ring) and how it is (its colour), with the real shapes. */
export function Leyenda() {
  const w = words(ORBITAS);
  return (
    <div className="ob-legend">
      <section>
        <h3>{w.legendWhere}</h3>
        <ul>
          {RINGS.map((r) => (
            <li key={r}>
              <i className={`ob-legend-ring ${r}`} aria-hidden="true" />
              <span>
                <b>{w.rings[r]}</b>: {w.legendRings[r]}
              </span>
            </li>
          ))}
        </ul>
        <p>{w.legendCloser}</p>
      </section>
      <section>
        <h3>{w.legendHow}</h3>
        <ul>
          {(["owner", "moving", "stopped", "queued", "idea", "new"] as const).map((e) => (
            <li key={e}>
              <Mini estado={e} />
              <span>{w.legendStates[e]}</span>
            </li>
          ))}
        </ul>
        <p>{w.legendEdge}</p>
      </section>
    </div>
  );
}
