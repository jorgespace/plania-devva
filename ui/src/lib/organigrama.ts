// PLA-I71-1: Equipo as the project's org chart (PLA-IDEA34, board Main). Pure: the tree from reports_to, the order
// the arrow keys walk, the status dot, the card's tags and where each card sits. The owner is the root; the PO (or
// any seat that reports to the company's seat, or to nobody) hangs from the owner; a seat that reports to a teammate
// hangs from it; a seat whose manager is not on the team (retired, another project's, or a loop) is listed apart
// with a warning instead of disappearing.
import type { OrgMember, OrgOrder } from "./api";

export type OrgNode = { m: OrgMember; children: OrgNode[]; depth: number; parent: string | null };
export type OrgTree = { top: OrgNode[]; loose: OrgNode[] };

const ORDER = ["product-owner", "research", "artist", "taller", "qa", "planner", "worker", "verifier", "tender"];
const rank = (m: OrgMember) => {
  const i = ORDER.indexOf(m.template ?? m.role);
  return i < 0 ? ORDER.length : i;
};
const byRank = (a: OrgMember, b: OrgMember) => rank(a) - rank(b) || a.agent.localeCompare(b.agent);

/** Company seats a project's PO reports to: they are not on the team and are drawn as the owner. */
export const COMPANY_SEATS = new Set(["ceo", "asistente"]);

export function treeOf(team: OrgMember[]): OrgTree {
  const on = new Map(team.map((m) => [m.agent, m]));
  const kids = new Map<string, OrgMember[]>();
  const top: OrgMember[] = [];
  const loose: OrgMember[] = [];
  for (const m of [...team].sort(byRank)) {
    const boss = m.reports_to ?? null;
    if (boss && boss !== m.agent && on.has(boss)) kids.set(boss, [...(kids.get(boss) ?? []), m]);
    else if (!boss || COMPANY_SEATS.has(boss)) top.push(m);
    else loose.push(m);
  }
  const seen = new Set<string>();
  const build = (m: OrgMember, depth: number, parent: string | null): OrgNode => {
    seen.add(m.agent);
    return { m, depth, parent, children: (kids.get(m.agent) ?? []).filter((c) => !seen.has(c.agent)).map((c) => build(c, depth + 1, m.agent)) };
  };
  const topNodes = top.map((m) => build(m, 1, null));
  // A loop (a reports to b, b to a) never reaches the owner: those seats are loose too.
  for (const m of [...team].sort(byRank)) if (!seen.has(m.agent) && !loose.includes(m)) loose.push(m);
  return { top: topNodes, loose: loose.map((m) => ({ m, depth: 1, parent: null, children: [] })) };
}

/** Depth first, the order Arriba/Abajo walk and Inicio/Fin jump to (the owner's card is not a control). */
export function walkOrder(t: OrgTree): string[] {
  const out: string[] = [];
  const go = (n: OrgNode) => {
    out.push(n.m.agent);
    n.children.forEach(go);
  };
  t.top.forEach(go);
  t.loose.forEach(go);
  return out;
}

const find = (t: OrgTree, agent: string): OrgNode | null => {
  let hit: OrgNode | null = null;
  const go = (n: OrgNode) => {
    if (n.m.agent === agent) hit = n;
    n.children.forEach(go);
  };
  [...t.top, ...t.loose].forEach(go);
  return hit;
};

/** Where a key moves the focus from `at`: ↑/↓ the previous or next card, ← its manager, → its first report,
 *  Inicio/Fin the first and last card. Null: the key is not the chart's. */
export function moveFrom(t: OrgTree, at: string, key: string): string | null {
  const order = walkOrder(t);
  if (!order.length) return null;
  const i = Math.max(0, order.indexOf(at));
  if (key === "Home") return order[0]!;
  if (key === "End") return order[order.length - 1]!;
  if (key === "ArrowDown") return order[Math.min(order.length - 1, i + 1)]!;
  if (key === "ArrowUp") return order[Math.max(0, i - 1)]!;
  const n = find(t, at);
  if (!n) return null;
  if (key === "ArrowRight") return n.children[0]?.m.agent ?? at;
  if (key === "ArrowLeft") return n.parent ?? at;
  return null;
}

export type Dot = "vivo" | "espera" | "libre" | "pausa";
/** The one sign of work the chart keeps. */
export function dotOf(m: OrgMember, paused: boolean): Dot {
  if (m.state === "running") return "vivo";
  if (paused || m.state === "paused" || m.paused_at) return "pausa";
  if (m.state === "waiting_owner") return "espera";
  return "libre";
}

// ---- layout (desktop), the canvas «Equipo y Máquinas» (board Main): one ring per seat with its name and state
// beside it (or under it when the row is tight), over one SVG of lines: straight from the owner to the PO, curves
// from the PO to each seat, straight down to a seat's reports. Phone width uses the nested list as is.

/** Ring diameters: the owner, the first seat under it (the PO), a seat, a seat's reports; the company's ghost. */
export const RING = { owner: 72, top: 60, seat: 56, deep: 48, ghost: 44 };
/** Room a seat's ring and label want beside each other, and the least a seat takes with its label under the ring. */
export const SLOT = { ideal: 205, right: 186, below: 112, labelGap: 13, labelMax: 150, labelH: 34 };
/** Vertical steps between ring centres (owner → PO → seats → reports), as drawn and at their tightest. */
export const STEP = { ideal: [164, 170, 150] as const, tight: [104, 112, 84] as const };
/** How far under the tight steps a crowded chart may go (a share of ideal − tight): steps of about 83, 92 and 61. */
const K_MIN = -0.35;

export type Label = "right" | "below";
/** A ring: its centre, diameter and where its label sits (lw: the label's width). */
export type Ring = { id: string; cx: number; cy: number; d: number; label: Label; lw: number };
export type Box = { id: string; x: number; y: number; w: number; h: number };
/** tone: live (the line into a seat at work), prop (a proposal), dashed (the company's ghost). */
export type Line = { d: string; dashed?: boolean; tone?: "live" | "prop" };
export type Layout = { boxes: Map<string, Box>; rings: Map<string, Ring>; lines: Line[]; height: number; width: number; compact: boolean };

const r2 = (n: number) => Math.round(n * 10) / 10;
/** The hit area of a ring and its label (what the tests keep apart and inside the width). */
const boxOf = (r: Ring): Box =>
  r.label === "right" ? { id: r.id, x: r2(r.cx - r.d / 2), y: r2(r.cy - r.d / 2), w: r2(r.d + SLOT.labelGap + r.lw), h: r.d } : { id: r.id, x: r2(r.cx - r.lw / 2), y: r2(r.cy - r.d / 2), w: r.lw, h: r.d + SLOT.labelH + 6 };

// A live line is painted with a gradient, which needs a box with some width: a straight one leans by 0.01 px.
const curve = (x1: number, y1: number, x2: number, y2: number, live = false) => {
  if (Math.abs(x1 - x2) < 0.5) return live ? `M${r2(x1)} ${r2(y1)}L${r2(x1) + 0.01} ${r2(y2)}` : `M${r2(x1)} ${r2(y1)}V${r2(y2)}`;
  const ym = r2((y1 + y2) / 2);
  return `M${r2(x1)} ${r2(y1)}C${r2(x1)} ${ym} ${r2(x2)} ${ym} ${r2(x2)} ${r2(y2)}`;
};

/** live/prop tone of the line that ends in a seat. */
export type ToneOf = (m: OrgMember) => "live" | "prop" | undefined;
const defaultTone: ToneOf = (m) => (m.agent.startsWith("propuesta:") ? "prop" : m.state === "running" ? "live" : undefined);

export function layoutOf(t: OrgTree, width: number, opts: { ghost?: boolean; maxH?: number; tone?: ToneOf; k?: number } = {}): Layout {
  const tone = opts.tone ?? defaultTone;
  const single = t.top.length === 1 ? t.top[0]! : null;
  const level = single ? single.children : t.top;
  const n = level.length;
  // The row: labels beside the rings when each seat has its slot, else under them; rows when even that does not fit.
  const right = n === 0 || n * SLOT.right <= width;
  const cols = right ? Math.max(1, n) : Math.max(1, Math.min(n, Math.floor(width / SLOT.below)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const wrapped = rows > 1;
  const slot = right ? Math.min(SLOT.ideal, width / Math.max(1, n)) : Math.min(SLOT.right, (width - (wrapped ? 28 : 0)) / cols);
  const label: Label = right ? "right" : "below";
  const lwOf = (d: number) => (right ? Math.max(40, Math.min(SLOT.labelMax, slot - d - SLOT.labelGap - 14)) : Math.max(60, slot - 12));
  // The stack under each seat (its reports, theirs below them).
  const depthOf = (x: OrgNode): number => x.children.reduce((s, c) => s + 1 + depthOf(c), 0);
  const deepest = Math.max(0, ...level.map(depthOf));
  const under = label === "below" ? SLOT.labelH + 6 : 0; // the label box, as boxOf draws it
  // Fit the height: between the tight steps and the drawn ones.
  const heightAt = (k: number) => {
    const s = STEP.tight.map((v, i) => v + (STEP.ideal[i]! - v) * k);
    let h = RING.owner / 2 + (single ? s[0]! : 0) + (n ? (single ? s[1]! : s[0]!) : 0);
    h += (rows - 1) * (s[1]! + under) + deepest * (s[2]! + under) + (n ? RING.seat / 2 + under : RING.top / 2);
    if (t.loose.length) h += s[2]! + under + RING.seat;
    return h;
  };
  let k = opts.k ?? 1;
  if (opts.maxH && opts.k === undefined) {
    // Below the tight steps only as far as K_MIN: the rings still clear each other with their labels.
    if (heightAt(1) > opts.maxH) k = Math.max(K_MIN, (opts.maxH - heightAt(0)) / Math.max(1, heightAt(1) - heightAt(0)));
  }
  const s = STEP.tight.map((v, i) => r2(v + (STEP.ideal[i]! - v) * k));
  const rings = new Map<string, Ring>();
  const lines: Line[] = [];
  const put = (id: string, cx: number, cy: number, d: number, lb: Label, lw: number) => rings.set(id, { id, cx: r2(cx), cy: r2(cy), d, label: lb, lw: r2(lw) });
  // The level's centres: one row centred with its labels (a right label weighs to the right), or rows.
  const lw0 = lwOf(RING.seat);
  const rowW = (c: number) => (right ? (c - 1) * slot + RING.seat + SLOT.labelGap + lw0 : c * slot);
  const xsOf = (c: number) => {
    const w = rowW(c);
    const left = (width - w) / 2 + (wrapped ? 14 : 0);
    return Array.from({ length: c }, (_, i) => (right ? left + RING.seat / 2 + i * slot : left + slot / 2 + i * slot));
  };
  const firstXs = xsOf(Math.min(n, cols));
  // The owner (and the PO) sit over the middle of the first row; alone, in the middle of the width.
  const ownerLw = 150;
  const mid = n ? (firstXs[0]! + firstXs[firstXs.length - 1]!) / 2 : width / 2 - (RING.owner + SLOT.labelGap + ownerLw) / 2 + RING.owner / 2;
  const cx = Math.max(RING.owner / 2, Math.min(mid, width - RING.owner / 2 - SLOT.labelGap - ownerLw));
  let y = RING.owner / 2;
  put("__owner", cx, y, RING.owner, "right", ownerLw);
  if (opts.ghost ?? true) {
    const gx = cx + Math.max(270, slot * 1.35);
    const glw = 110;
    if (gx + RING.ghost / 2 + SLOT.labelGap + glw <= width) {
      put("__ghost", gx, y, RING.ghost, "right", glw);
      lines.push({ d: `M${r2(cx + RING.owner / 2)} ${r2(y)}H${r2(gx - RING.ghost / 2)}`, dashed: true });
    }
  }
  let from = { x: cx, y: y + RING.owner / 2 };
  if (single) {
    y += s[0]!;
    put(single.m.agent, cx, y, RING.top, label === "right" ? "right" : "right", Math.min(SLOT.labelMax, Math.max(60, width - cx - RING.top / 2 - SLOT.labelGap)));
    lines.push({ d: `M${r2(cx)} ${r2(from.y)}V${r2(y - RING.top / 2)}` });
    from = { x: cx, y: y + RING.top / 2 };
  }
  if (n) y += single ? s[1]! : s[0]!;
  // Wrapped: a bus over each row joined by a spine on the left, the drops straight into each ring.
  const spine = r2(Math.min(...firstXs) - slot / 2 - 4);
  let lastBus = 0;
  let bottom = y;
  for (let r = 0; r < rows; r++) {
    const row = level.slice(r * cols, r * cols + cols);
    const xs = xsOf(row.length);
    const top = y - RING.seat / 2;
    if (wrapped) {
      const bus = r2(top - (s[1]! - RING.seat) / 2 + (r ? under / 2 : 0));
      if (r === 0) lines.push({ d: `M${r2(from.x)} ${r2(from.y)}V${bus}` });
      else lines.push({ d: `M${spine} ${lastBus}V${bus}` });
      lines.push({ d: `M${spine} ${bus}H${r2(Math.max(xs[xs.length - 1]!, r === 0 ? from.x : spine))}` });
      lastBus = bus;
      row.forEach((_, i) => lines.push({ d: `M${r2(xs[i]!)} ${bus}V${r2(top)}` }));
    }
    let rowBottom = y + RING.seat / 2 + under;
    row.forEach((node, i) => {
      const x = xs[i]!;
      put(node.m.agent, x, y, RING.seat, label, lwOf(RING.seat));
      if (!wrapped) lines.push({ d: curve(from.x, from.y, x, top, tone(node.m) === "live"), tone: tone(node.m) });
      // Its reports, straight down; theirs indented under them.
      const stack = (parent: { x: number; y: number; d: number }, kids: OrgNode[], indent: number): number => {
        let py = parent.y;
        let prev = parent;
        for (const c of kids) {
          py += s[2]! + under;
          const kx = parent.x + indent;
          put(c.m.agent, kx, py, RING.deep, label, lwOf(RING.deep) - indent);
          lines.push({ d: indent ? `M${r2(prev.x)} ${r2(prev.y + prev.d / 2 + under)}V${r2(py)}H${r2(kx - RING.deep / 2)}` : curve(kx, prev.y + prev.d / 2 + under, kx, py - RING.deep / 2, tone(c.m) === "live"), tone: tone(c.m) });
          prev = indent ? prev : { x: kx, y: py, d: RING.deep };
          py = stack({ x: kx, y: py, d: RING.deep }, c.children, 28);
        }
        return py;
      };
      const end = stack({ x, y, d: RING.seat }, node.children, 0);
      rowBottom = Math.max(rowBottom, end + RING.deep / 2 + under);
    });
    bottom = rowBottom;
    if (r < rows - 1) y = rowBottom + s[1]! - RING.seat / 2 - under + under;
  }
  if (!n) bottom = single ? from.y : y + RING.owner / 2;
  if (t.loose.length) {
    const ly = bottom + s[2]! - RING.seat / 2 + RING.seat / 2;
    const c = Math.max(1, Math.min(t.loose.length, Math.floor(width / SLOT.right)));
    t.loose.forEach((node, i) => put(node.m.agent, 24 + RING.seat / 2 + (i % c) * SLOT.right, ly + Math.floor(i / c) * (RING.seat + 24), RING.seat, "right", SLOT.right - RING.seat - SLOT.labelGap - 14));
  }
  const boxes = new Map<string, Box>([...rings.values()].map((r) => [r.id, boxOf(r)]));
  const height = Math.ceil(Math.max(...[...boxes.values()].map((b) => b.y + b.h)));
  // The estimate above counts rings, not label boxes: when the drawn chart still overflows, draw it tighter.
  if (opts.maxH && height > opts.maxH && k > K_MIN) return layoutOf(t, width, { ...opts, k: Math.max(K_MIN, k - 0.1) });
  return { boxes, rings, lines, height, width, compact: k < 1 };
}

/** Below this width the chart is the nested list itself (the phone). */
export const LIST_BELOW = 640;

/** The ficha's «Su trabajo» (board EquipoPerfil): the title of the task its run is on now and, when an order's run is
 *  this seat's and that order has a plan, which of its steps («paso 3 de 6»). Null when the seat has no task in hand:
 *  the ficha then says its state instead. A run with no ticket title has nothing to name. */
export function seatTask(m: OrgMember, orders: OrgOrder[] = []): { title: string; step: number | null; steps: number | null } | null {
  const title = m.now?.title?.trim();
  if (!title) return null;
  const o = orders.find((x) => x.run?.agent === m.agent && x.run.status === "running" && (!m.now?.ticket || x.run.ticket === m.now.ticket));
  const plan = o?.plan && o.plan.steps > 0 ? o.plan : null;
  return { title, step: plan ? Math.min(plan.done + 1, plan.steps) : null, steps: plan ? plan.steps : null };
}
