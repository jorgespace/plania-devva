// PLA-I110-3: where the Mapa door draws each part, pure and tested without a browser (test/i110-3-mapa-door.test.ts).
// The owner's rule:
//   - the app's home page at the centre;
//   - the tabs of the app's menu bar on a ring around it, in their order (the ring is «La barra de la app»);
//   - each other part next to the tab that opens it most (links counted between the parts' screens);
//   - what arrives from outside in the left corners, what few people use in the right ones;
//   - a circle's size is its screen count only; lines are the links between parts, thicker for more, dotted for one;
//   - names and lines never overlap.
// mapaLayout tries sizes from large to small until every rule holds; mapaConflicts says what overlaps, so the tests (and
// the door, in dev) can check any layout. Words come in as functions: this file has none of its own.
import { barParts, homePart, partLinks, sinCamino, type MapaMap } from "./mapa-door.js";
import type { MapaPlace } from "./mapa.js";

export type Box = { x: number; y: number; w: number; h: number };
export type LabelSide = "below" | "above" | "right" | "left" | "below-right" | "below-left" | "above-right" | "above-left";
export type MapaNode = {
  key: string;
  name: string;
  place: MapaPlace;
  screens: number;
  home: boolean;
  /** The part it sits next to (abre), null otherwise. */
  anchor: string | null;
  x: number;
  y: number;
  r: number;
  tile: { w: number; h: number };
  side: LabelSide;
  label: Box;
  sub: string;
};
/** quiet: a corner part's line beyond its two strongest, drawn only while one of its ends is chosen (Mapa redesign: a
 *  corner that links to everything sent a fan of long lines across the map). */
export type MapaLine = { a: string; b: string; n: number; width: number; weak: boolean; quiet: boolean; d: string; pts: [number, number][] };
export type MapaTag = Box & { kind: "barra" | "fuera" | "pocos"; text: string };
export type MapaLayout = { w: number; h: number; nodes: MapaNode[]; lines: MapaLine[]; ring: { cx: number; cy: number; rx: number; ry: number } | null; tags: MapaTag[]; scale: number };
/** sin: the words added to a part's line while the screens with no way in are shown («sin camino»); the name is sized
 *  for that longer line, so it never grows into a neighbour. */
export type MapaLayoutWords = { screens: (n: number) => string; homeSub: string; ringTag: string; fueraTag: string; pocosTag: string; sin?: string };

const PAD = 10;
const GAP = 8;
const LABEL_H = 36;
const TAG_H = 22;

// Text widths, a little wide on purpose (Geist at 13px semibold and 11.5px regular): an estimate that errs on the side of room.
const textW = (s: string, px: number, k: number) => Math.ceil(s.length * px * k);
const labelSize = (name: string, sub: string) => ({ w: Math.max(textW(name, 13, 0.6), textW(sub, 11.5, 0.56)) + 8, h: LABEL_H });
const tagSize = (text: string) => ({ w: textW(text, 11, 0.6) + 22, h: TAG_H });

/** The circle's radius: by screen count only, scaled to fit. */
export const radiusOf = (screens: number, scale = 1) => Math.round(scale * Math.min(64, 26 + 7 * Math.sqrt(Math.max(1, screens))));
// Mapa redesign: the photo sits inside the circle (it was wider than the circle).
const tileOf = (r: number) => ({ w: Math.round(r * 1.06), h: Math.round(r * 0.76) });

export const hit = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const inside = (p: [number, number], b: Box, gap = 0) => p[0] > b.x - gap && p[0] < b.x + b.w + gap && p[1] > b.y - gap && p[1] < b.y + b.h + gap;
const within = (b: Box, w: number, h: number) => b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h;

/** The box a part's circle and photo take. */
export function nodeBox(n: Pick<MapaNode, "x" | "y" | "r" | "tile">): Box {
  const half = Math.max(n.r, n.tile.w / 2) + 4;
  return { x: n.x - half, y: n.y - n.r - 4, w: 2 * half, h: 2 * n.r + 8 };
}

function labelAt(n: Pick<MapaNode, "x" | "y" | "r" | "tile">, size: { w: number; h: number }, side: LabelSide): Box {
  const half = Math.max(n.r, n.tile.w / 2);
  // Mapa redesign: clear of the circle's edge (and its dots) at the corners, now that the photo sits inside it.
  const dx = Math.max(n.r * 0.8, n.tile.w / 2 + 4);
  const dy = Math.max(n.r * 0.8, n.tile.h / 2 + 4);
  switch (side) {
    case "below":
      return { x: n.x - size.w / 2, y: n.y + n.r + 4, w: size.w, h: size.h };
    case "above":
      return { x: n.x - size.w / 2, y: n.y - n.r - 4 - size.h, w: size.w, h: size.h };
    case "right":
      return { x: n.x + half + 8, y: n.y - size.h / 2, w: size.w, h: size.h };
    case "left":
      return { x: n.x - half - 8 - size.w, y: n.y - size.h / 2, w: size.w, h: size.h };
    // The corners: beside the circle's lower or upper half, clear of the lines that leave it straight down or up.
    case "below-right":
      return { x: n.x + dx, y: n.y + dy, w: size.w, h: size.h };
    case "below-left":
      return { x: n.x - dx - size.w, y: n.y + dy, w: size.w, h: size.h };
    case "above-right":
      return { x: n.x + dx, y: n.y - dy - size.h, w: size.w, h: size.h };
    case "above-left":
      return { x: n.x - dx - size.w, y: n.y - dy - size.h, w: size.w, h: size.h };
  }
}

const SIDES: LabelSide[] = ["right", "below-right", "below", "below-left", "left", "above-left", "above", "above-right"];
/** Mapa redesign: the sides to try for a name, the one facing away from the centre first, then its neighbours. */
export function sidesOut(dx: number, dy: number): LabelSide[] {
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return ["below", "above", "right", "left", "below-right", "below-left", "above-right", "above-left"];
  const k = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  return [0, 1, -1, 2, -2, 3, -3, 4].map((o) => SIDES[(((k + o) % 8) + 8) % 8]!);
}

/** Mapa redesign: parts with no menu bar go round the home page in an order that keeps linked parts side by side:
 *  the biggest first, then each time the part linked most with the last one placed. */
function chainOrder<T extends { key: string; screens: number }>(parts: T[], links: { a: string; b: string; n: number }[]): T[] {
  const left = [...parts].sort((a, b) => b.screens - a.screens || a.key.localeCompare(b.key));
  const out: T[] = left.length ? [left.shift()!] : [];
  const w = (a: string, b: string) => links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))?.n ?? 0;
  while (left.length) {
    const last = out[out.length - 1]!.key;
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (w(last, left[i]!.key) > w(last, left[bi]!.key)) bi = i;
    out.push(left.splice(bi, 1)[0]!);
  }
  return out;
}

const bez = (a: [number, number], c: [number, number], b: [number, number], t: number): [number, number] => [
  (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0],
  (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1],
];

/** A line's points, from one circle's centre to the other's, bent by `bend` (a share of its length, to one side). */
function curve(A: MapaNode, B: MapaNode, bend: number): { d: string; pts: [number, number][] } {
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const c: [number, number] = [(A.x + B.x) / 2 - dy * bend, (A.y + B.y) / 2 + dx * bend];
  const pts: [number, number][] = [];
  for (let i = 0; i <= 64; i++) pts.push(bez([A.x, A.y], c, [B.x, B.y], i / 64));
  return { d: `M${A.x.toFixed(1)} ${A.y.toFixed(1)} Q${c[0].toFixed(1)} ${c[1].toFixed(1)} ${B.x.toFixed(1)} ${B.y.toFixed(1)}`, pts };
}

/** The points of a line that are outside its own two circles: the part of it the screen shows between them. */
const openPts = (l: MapaLine, at: Map<string, MapaNode>) => {
  const A = at.get(l.a)!;
  const B = at.get(l.b)!;
  return l.pts.filter((p) => !inside(p, nodeBox(A), -2) && !inside(p, nodeBox(B), -2));
};

/** Everything that overlaps in a layout: two parts, a name and anything, a tag and anything, a line over a name, a tag
 *  or another part, or a thing outside the stage. Empty when the drawing keeps the rule. */
export function mapaConflicts(L: MapaLayout): string[] {
  const out: string[] = [];
  const at = new Map(L.nodes.map((n) => [n.key, n]));
  const things: { id: string; box: Box; owner: string | null }[] = [
    ...L.nodes.map((n) => ({ id: `part ${n.key}`, box: nodeBox(n), owner: n.key })),
    ...L.nodes.map((n) => ({ id: `name ${n.key}`, box: n.label, owner: n.key })),
    ...L.tags.map((t) => ({ id: `tag ${t.kind}`, box: t as Box, owner: null })),
  ];
  for (const t of things) if (!within(t.box, L.w, L.h)) out.push(`${t.id} is outside the stage`);
  // A name never covers its own photo.
  for (const n of L.nodes) if (hit(n.label, { x: n.x - n.tile.w / 2, y: n.y - n.tile.h / 2, w: n.tile.w, h: n.tile.h })) out.push(`name ${n.key} covers its photo`);
  for (let i = 0; i < things.length; i++)
    for (let j = i + 1; j < things.length; j++) {
      const a = things[i]!;
      const b = things[j]!;
      if (a.owner && a.owner === b.owner) continue;
      if (hit(a.box, b.box)) out.push(`${a.id} overlaps ${b.id}`);
    }
  for (const l of L.lines) {
    if (l.quiet) continue;
    const pts = openPts(l, at);
    for (const t of things) {
      // A line may cross its own ends' circles, never a name (its own ends' included) or anything else.
      if (t.id.startsWith("part ") && (t.owner === l.a || t.owner === l.b)) continue;
      if (pts.some((p) => inside(p, t.box, 1))) out.push(`line ${l.a}-${l.b} crosses ${t.id}`);
    }
  }
  return out;
}

type Opts = { w: number; h: number; words: MapaLayoutWords };

/** Which part each other part («abre») sits next to: the tab of the menu bar its screens link with most; else the part
 *  it links with most; else the home page. */
export function anchors(map: MapaMap): Map<string, string> {
  const home = homePart(map);
  const tabs = new Set(barParts(map).map((p) => p.key));
  const links = partLinks(map);
  const out = new Map<string, string>();
  const others = map.parts.filter((p) => p.place === "abre" && p.key !== home?.key);
  const withPart = (k: string) =>
    links
      .filter((l) => l.a === k || l.b === k)
      .map((l) => ({ other: l.a === k ? l.b : l.a, n: l.n }))
      .sort((a, b) => b.n - a.n || (map.parts.find((p) => p.key === a.other)?.menuOrder ?? 1e9) - (map.parts.find((p) => p.key === b.other)?.menuOrder ?? 1e9));
  for (const p of others) {
    const ws = withPart(p.key);
    const tab = ws.find((x) => tabs.has(x.other));
    const any = ws.find((x) => x.other === home?.key || tabs.has(x.other) || map.parts.find((q) => q.key === x.other)?.place === "abre");
    const a = tab?.other ?? any?.other ?? home?.key ?? [...tabs][0];
    if (a) out.set(p.key, a);
  }
  return out;
}

/** How many tries got as far as the lines (the costly part); mapaLayout stops the strict pass after a few. */
let routed = 0;

/** strict: no line over a name, a tag or a part. names: a line may pass behind a name (the drawing masks it there),
 *  never over a part or a tag. loose: the last try before the grid, any line conflict let go. */
type Mode = "strict" | "names" | "loose";

function attempt(map: MapaMap, o: Opts, scale: number, ringF: number, turn: number, mode: Mode = "strict"): MapaLayout | null {
  const strict = mode === "strict";
  const { w: W, h: H, words } = o;
  const home = homePart(map);
  const tabs = barParts(map);
  const anchorOf = anchors(map);
  const sinParts = new Set(words.sin ? sinCamino(map).map((s) => s.part) : []);
  const mk = (p: MapaMap["parts"][number], x: number, y: number, isHome = false): MapaNode => {
    const r = radiusOf(p.screens, scale);
    // Mapa redesign: the home page says what it is, not its count.
    const sub = isHome ? words.homeSub : words.screens(p.screens);
    const n = { key: p.key, name: p.name, place: p.place, screens: p.screens, home: isHome, anchor: anchorOf.get(p.key) ?? null, x, y, r, tile: tileOf(r), side: "below" as LabelSide, sub, label: { x: 0, y: 0, w: 0, h: 0 } };
    n.label = labelAt(n, labelSize(p.name, sinParts.has(p.key) ? `${sub} · ${words.sin}` : sub), "below");
    return n;
  };
  const nodes: MapaNode[] = [];
  const tags: MapaTag[] = [];
  const boxes = () => [...nodes.flatMap((n) => [nodeBox(n), n.label]), ...tags];
  const free = (n: MapaNode) => {
    const mine = [nodeBox(n), n.label];
    if (!mine.every((b) => within(b, W, H))) return false;
    return !boxes().some((b) => mine.some((m) => hit(m, b, GAP)));
  };
  const half = (n: MapaNode) => Math.max(nodeBox(n).w, n.label.w) / 2;
  const facesOut = (n: MapaNode, ox: number, oy: number) => (n.label.x + n.label.w / 2 - n.x) * (n.x - ox) + (n.label.y + n.label.h / 2 - n.y) * (n.y - oy) >= 0;
  /** Mapa redesign: the name on the outer side of its circle (away from the centre), else the nearest side that is free. */
  const placeOut = (n: MapaNode, ox: number, oy: number): boolean => {
    const size = { w: n.label.w, h: n.label.h };
    // The outer side first, then the others that still face out; never one facing the centre.
    for (const side of sidesOut(n.x - ox, n.y - oy)) {
      n.label = labelAt(n, size, side);
      n.side = side;
      if (!facesOut(n, ox, oy)) continue;
      if (free(n)) return true;
    }
    return false;
  };

  // The corners: what arrives from outside on the left, what few people use on the right; first at the top, last at the bottom.
  const column = (place: MapaPlace, left: boolean, text: string, kind: MapaTag["kind"]): number => {
    const ps = map.parts.filter((p) => p.place === place && p.key !== home?.key).sort((a, b) => b.screens - a.screens || a.key.localeCompare(b.key));
    if (!ps.length) return 0;
    const made = ps.map((p) => mk(p, 0, 0));
    const tag = tagSize(text);
    const colW = Math.max(tag.w, ...made.map((n) => 2 * half(n)));
    const cx = left ? PAD + colW / 2 : W - PAD - colW / 2;
    const top = PAD + TAG_H + 6;
    const heights = made.map((n) => 2 * n.r + 8 + LABEL_H);
    const room = H - PAD - top - heights.reduce((s, x) => s + x, 0);
    if (room < 0) return -1;
    const step = made.length > 1 ? room / (made.length - 1) : 0;
    let y = top;
    made.forEach((n, i) => {
      const placed = mk(ps[i]!, cx, y + 4 + n.r);
      nodes.push(placed);
      y += heights[i]! + step;
    });
    const first = nodes[nodes.length - made.length]!;
    tags.push({ kind, text, x: Math.max(PAD, Math.min(W - PAD - tag.w, cx - tag.w / 2)), y: nodeBox(first).y - TAG_H - 4, w: tag.w, h: TAG_H });
    return colW + 2 * GAP;
  };
  const leftW = column("fuera", true, words.fueraTag, "fuera");
  const rightW = column("pocos", false, words.pocosTag, "pocos");
  if (leftW < 0 || rightW < 0) return null;
  for (const n of nodes) if (!within(nodeBox(n), W, H) || !within(n.label, W, H)) return null;

  // The centre and the ring.
  const mx0 = PAD + leftW;
  const mx1 = W - PAD - rightW;
  const cx = (mx0 + mx1) / 2;
  const cy = PAD + (H - 2 * PAD) / 2 - LABEL_H / 3;
  if (home) {
    const n = mk(home, cx, cy, true);
    if (!free(n)) return null;
    nodes.push(n);
  }
  let ring: MapaLayout["ring"] = null;
  if (tabs.length) {
    const made = tabs.map((p) => mk(p, 0, 0));
    const hw = Math.max(...made.map(half));
    const rMax = Math.max(...made.map((n) => n.r));
    const rx = ringF * ((mx1 - mx0) / 2 - hw);
    const ry = ringF * Math.min(cy - PAD - rMax - 6, H - PAD - cy - rMax - LABEL_H - 6);
    if (rx < 40 || ry < 40) return null;
    ring = { cx, cy, rx, ry };
    for (let i = 0; i < tabs.length; i++) {
      // From the left, clockwise over the top, evenly; turned by a share of one step when that leaves more room.
      const th = Math.PI - ((i + turn) * 2 * Math.PI) / tabs.length;
      const n = mk(tabs[i]!, cx + rx * Math.cos(th), cy - ry * Math.sin(th));
      if (!placeOut(n, cx, cy)) return null;
      nodes.push(n);
    }
  } else {
    // Mapa redesign: no menu bar. The parts opened from the home page spread round it over the whole free stage, on one
    // ellipse, or on two when one has no room for them all; no ring is drawn (there is no bar to show).
    const ab = chainOrder(
      map.parts.filter((p) => p.place === "abre" && p.key !== home?.key),
      partLinks(map),
    );
    if (ab.length) {
      const made = ab.map((p) => mk(p, 0, 0));
      // Room for the circles; a name that would leave the stage turns to another outward side (placeOut checks).
      const hw = Math.max(...made.map((n) => nodeBox(n).w / 2)) + 24;
      const rMax = Math.max(...made.map((n) => n.r));
      // A little wider than the bar's ring would be: there is nothing else to leave room for.
      const f = Math.min(1, ringF * 1.15);
      // The corner columns hold their parts at the top and the bottom only: across the middle the ellipse may reach
      // past them (free() keeps every circle and name clear of the corners).
      const RX = f * (Math.min(cx - PAD, W - PAD - cx) - hw);
      const RY = f * Math.min(cy - PAD - rMax - LABEL_H - 6, H - PAD - cy - rMax - LABEL_H - 6);
      if (RX < 60 || RY < 40) return null;
      const base = nodes.length;
      const onEllipse = (ps: typeof ab, rx: number, ry: number, t: number): boolean => {
        for (let i = 0; i < ps.length; i++) {
          // From the left, clockwise over the top, evenly (two parts: one each side of the home page).
          const th = Math.PI - ((i + t) * 2 * Math.PI) / ps.length;
          const n = mk(ps[i]!, cx + rx * Math.cos(th), cy - ry * Math.sin(th));
          if (!placeOut(n, cx, cy)) return false;
          nodes.push(n);
        }
        return true;
      };
      let ok = false;
      // All on one ellipse; else the smallest parts on an inner one, half a step turned.
      // Rings from the outside in, each a share of the parts (the smallest go inwards) and a size; one ring first, then
      // two, then three when a narrow stage (a drawer or the legend open) has no room for many parts on fewer.
      const N = ab.length;
      const plans: { share: number; q: number }[][] = [
        [{ share: 1, q: 1 }],
        ...[1 / 4, 1 / 3, 2 / 5, 1 / 2].flatMap((k) => [0.52, 0.6].map((q) => [{ share: 1 - k, q: 1 }, { share: k, q }])),
        ...[[0.45, 0.35], [0.4, 0.35], [0.5, 0.3]].map(([o, m]) => [{ share: o!, q: 1 }, { share: m!, q: 0.66 }, { share: 1 - o! - m!, q: 0.36 }]),
      ];
      const bySize = [...ab].sort((x, y) => y.screens - x.screens || x.key.localeCompare(y.key));
      for (const plan of plans) {
        nodes.length = base;
        let from = 0;
        ok = true;
        for (let r = 0; r < plan.length && ok; r++) {
          const count = r === plan.length - 1 ? N - from : Math.round(N * plan[r]!.share);
          if (count <= 0) continue;
          const keys = new Set(bySize.slice(from, from + count).map((x) => x.key));
          from += count;
          // Each ring keeps the chain's order, so linked parts stay side by side; inner rings turn half a step.
          ok = onEllipse(ab.filter((x) => keys.has(x.key)), RX * plan[r]!.q, RY * plan[r]!.q, turn + r / 2);
        }
        if (ok) break;
      }
      if (!ok) return null;
    }
  }

  // The parts opened from a tab, next to it: the nearest free place, preferring the side away from the centre. Biggest first.
  const abre = map.parts
    .filter((p) => !nodes.some((n) => n.key === p.key))
    .sort((a, b) => {
      const ta = tabs.some((t) => t.key === anchorOf.get(a.key)) ? 0 : 1;
      const tb = tabs.some((t) => t.key === anchorOf.get(b.key)) ? 0 : 1;
      return ta - tb || b.screens - a.screens || a.key.localeCompare(b.key);
    });
  for (const p of abre) {
    const A = nodes.find((n) => n.key === anchorOf.get(p.key)) ?? nodes.find((n) => n.home) ?? null;
    const probe = mk(p, 0, 0);
    const ax = A?.x ?? cx;
    const ay = A?.y ?? cy;
    const out = A && !A.home ? Math.atan2(ay - cy, ax - cx) : Math.PI / 2;
    let best: { n: MapaNode; score: number } | null = null;
    for (let k = 0; k < 14; k++) {
      const d = (A ? nodeBox(A).w / 2 : 0) + nodeBox(probe).w / 2 + 34 + k * 14;
      for (let i = 0; i < 36; i++) {
        const th = (i * Math.PI) / 18;
        const n = mk(p, ax + d * Math.cos(th), ay + d * Math.sin(th));
        if (!free(n)) continue;
        // Next to its own tab: no other tab (nor the home page) nearer to it.
        if (A && nodes.some((m) => m !== A && (m.home || m.place === "barra") && Math.hypot(m.x - n.x, m.y - n.y) < Math.hypot(A.x - n.x, A.y - n.y))) continue;
        // A straight line to its tab that would cross a name or another part counts against the place.
        let crosses = 0;
        if (A) {
          const seg = curve(A, n, 0).pts.filter((q) => !inside(q, nodeBox(A), -2) && !inside(q, nodeBox(n), -2));
          for (const m of nodes) if (seg.some((q) => inside(q, m.label, 3) || (m !== A && inside(q, nodeBox(m), 2)))) crosses++;
          for (const t of tags) if (seg.some((q) => inside(q, t, 3))) crosses++;
        }
        const score = d + 50 * (1 - Math.cos(th - out)) + 400 * crosses;
        if (!best || score < best.score) best = { n, score };
      }
      if (best && k > 2 && best.score < 400) break;
    }
    if (!best) return null;
    nodes.push(best.n);
  }

  // The lines, each bent the least that keeps it off names, tags and other parts.
  routed++;
  const at = new Map(nodes.map((n) => [n.key, n]));
  const pl = partLinks(map).filter((l) => at.has(l.a) && at.has(l.b));
  const maxN = Math.max(1, ...pl.map((l) => l.n));
  // A corner part shows its two strongest lines; the others wait until one of their ends is chosen.
  const loud = new Set<string>();
  for (const n of nodes.filter((x) => x.place === "fuera" || x.place === "pocos"))
    pl.filter((l) => l.a === n.key || l.b === n.key)
      .sort((a, b) => b.n - a.n || `${a.a}-${a.b}`.localeCompare(`${b.a}-${b.b}`))
      .slice(0, 2)
      .forEach((l) => loud.add(`${l.a}-${l.b}`));
  const isQuiet = (a: string, b: string) => {
    const corner = (k: string) => ["fuera", "pocos"].includes(at.get(k)!.place) && !at.get(k)!.home;
    return (corner(a) || corner(b)) && !loud.has(`${a}-${b}`);
  };
  // The loose pass bends a line a little at most: a wide arc round a crowd only crosses more of it.
  const BENDS = mode !== "loose" ? [0, 0.16, -0.16, 0.3, -0.3, 0.45, -0.45, 0.6, -0.6, 0.8, -0.8, 1, -1] : [0, 0.16, -0.16, 0.3, -0.3];
  const offStage = (l: MapaLine) => l.pts.some((q) => q[0] < 0 || q[1] < 0 || q[0] > W || q[1] > H);
  // In the names pass a line behind a name costs little; over a part or a tag it costs as much as ever.
  const nameCost = mode === "names" ? 0.01 : 1;
  const lineHits = (l: MapaLine) => {
    const pts = openPts(l, at);
    let n = 0;
    for (const m of nodes) {
      if (m.key !== l.a && m.key !== l.b && pts.some((p) => inside(p, nodeBox(m), 1))) n++;
      if (pts.some((p) => inside(p, m.label, 2))) n += nameCost;
    }
    for (const t of tags) if (pts.some((p) => inside(p, t, 2))) n++;
    return n;
  };
  const route = (a: string, b: string, n: number): MapaLine => {
    const A = at.get(a)!;
    const B = at.get(b)!;
    const quiet = isQuiet(a, b);
    let best: { l: MapaLine; s: number } | null = null;
    for (const bend of quiet ? [0.16] : BENDS) {
      const c = curve(A, B, bend);
      const l: MapaLine = { a, b, n, width: +(1.2 + (1.8 * n) / Math.max(maxN, 6)).toFixed(1), weak: n === 1, quiet, ...c };
      // Off the stage is worse than over a name: a line cut by the edge reads as going nowhere.
      const s = lineHits(l) * 1000 + (offStage(l) ? 1e6 : 0) + Math.abs(bend) * 10;
      if (!best || s < best.s) best = { l, s };
      if (s < 1000 && bend === 0) break;
    }
    return best!.l;
  };
  let lines = pl.map((l) => route(l.a, l.b, l.n));

  // A name a line still crosses moves to another side of its circle; then those lines are routed again.
  const sizes = new Map(nodes.map((n) => [n.key, { w: n.label.w, h: n.label.h }]));
  for (let round = 0; round < 3; round++) {
    // A corner part's name stays under it (and the home page's, unless every line must keep off names); the others
    // move only to a side that still faces out.
    const crossed = nodes.filter((n) => (n.home ? strict : n.place !== "fuera" && n.place !== "pocos")).filter((n) => lines.some((l) => !l.quiet && openPts(l, at).some((p) => inside(p, n.label, 2))));
    if (!crossed.length) break;
    for (const n of crossed) {
      for (const side of sidesOut(n.x - cx, n.y - cy)) {
        const box = labelAt(n, sizes.get(n.key)!, side);
        if (!n.home && (box.x + box.w / 2 - n.x) * (n.x - cx) + (box.y + box.h / 2 - n.y) * (n.y - cy) < 0) continue;
        if (!within(box, W, H)) continue;
        const others = [...nodes.filter((m) => m !== n).flatMap((m) => [nodeBox(m), m.label]), ...tags];
        if (others.some((b) => hit(box, b, 4))) continue;
        if (lines.some((l) => !l.quiet && openPts(l, at).some((p) => inside(p, box, 2)))) continue;
        n.label = box;
        n.side = side;
        break;
      }
    }
    lines = lines.map((l) => (!l.quiet && lineHits(l) ? route(l.a, l.b, l.n) : l));
  }

  // «La barra de la app» on the ring, where nothing else is: from the bottom outwards.
  if (ring) {
    const size = tagSize(words.ringTag);
    let placed = false;
    for (let i = 0; i < 36 * 3 && !placed; i++) {
      const j = i % 36;
      const th = -Math.PI / 2 + (j % 2 ? 1 : -1) * Math.ceil(j / 2) * (Math.PI / 18);
      // On the ring first; then just inside it, then just outside.
      const off = [0, -16, 16][Math.floor(i / 36)]!;
      const box = { x: ring.cx + (ring.rx + off) * Math.cos(th) - size.w / 2, y: ring.cy - (ring.ry + off) * Math.sin(th) - size.h / 2, w: size.w, h: size.h };
      if (!within(box, W, H) || boxes().some((b) => hit(box, b, 4))) continue;
      if (strict && lines.some((l) => !l.quiet && l.pts.some((p) => inside(p, box, 3)))) continue;
      tags.push({ kind: "barra", text: words.ringTag, ...box });
      placed = true;
    }
    if (!placed) return null;
  }
  const L: MapaLayout = { w: W, h: H, nodes, lines, ring, tags, scale };
  // The soft pass lets a line cross a name (an app whose parts all link to each other leaves no way round); never a
  // part over a part or a name.
  const counts = (c: string) => (mode === "strict" ? true : mode === "names" ? !/^line \S+ crosses name /.test(c) : !c.startsWith("line "));
  return mapaConflicts(L).filter(counts).length ? null : L;
}

const STRICT_TRIES = 12;
const SCALES = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52];
const RINGS = [0.82, 0.92, 0.72, 1, 0.62];
const TURNS = [0, 0.25, 0.5, 0.75];

/** Where every part of a read map sits on a stage of w×h, keeping the owner's rule; the largest size that fits. When
 *  nothing fits (a stage too small for the app), the smallest try, whose conflicts mapaConflicts names. */
export function mapaLayout(map: MapaMap, o: Opts): MapaLayout {
  // Mapa redesign: a dense app where no drawing keeps every line off every name fails each strict try only after
  // routing all its lines; after STRICT_TRIES of those the soft pass starts, so opening a drawer does not freeze the
  // screen (a count, not a clock: the same map always gets the same drawing).
  // An app with no menu bar whose parts all link to each other can leave no drawing where no line crosses a name;
  // then lines may pass behind names, and last any line conflict is let go, before the grid.
  for (const mode of ["strict", "names", "loose"] as const) {
    routed = 0;
    pass: for (const s of SCALES)
      for (const t of TURNS)
        for (const f of RINGS) {
          const L = attempt(map, o, s, f, t, mode);
          if (L) return L;
          if (mode !== "loose" && routed >= STRICT_TRIES) break pass;
        }
  }
  return fallback(map, o);
}

/** The last resort: every part in a grid, no lines, so the door still shows the parts on a stage too small. */
function fallback(map: MapaMap, o: Opts): MapaLayout {
  const cols = Math.max(1, Math.floor(o.w / 150));
  const nodes = map.parts.map((p, i): MapaNode => {
    const r = radiusOf(p.screens, 0.5);
    const n = { key: p.key, name: p.name, place: p.place, screens: p.screens, home: p.place === "inicio", anchor: null, x: 75 + (i % cols) * 150, y: 50 + Math.floor(i / cols) * 120, r, tile: tileOf(r), side: "below" as LabelSide, sub: o.words.screens(p.screens), label: { x: 0, y: 0, w: 0, h: 0 } };
    n.label = labelAt(n, labelSize(p.name, n.sub), "below");
    return n;
  });
  return { w: o.w, h: o.h, nodes, lines: [], ring: null, tags: [], scale: 0.5 };
}
