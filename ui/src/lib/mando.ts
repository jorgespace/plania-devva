// PLA-I80-1 (PLA-IDEA41, El mando): the one list of actions on an item. The menu on a Todo row, the ficha's «Acciones»
// and each step's «⋯» read it, so an action added here shows everywhere at once. Each action says which kinds it is
// for, its key, and why it is not allowed now; a disallowed action is drawn dimmed with that reason, never hidden.
// Only what the screen's PATCH route already takes (status, priority, note, reason) plus the existing calls (Hacer
// primero, a team note, a request's Descartar); title, date, «esperar a» and moving come in PLA-I80-3.
// No "@/" imports: a test reads this file with node directly.
import { words, type Language } from "./i18n.js";
import { MANDO_WORDS } from "./mando-words.js";

export type MandoKind = "ticket" | "initiative" | "idea";
export type MandoChild = { key: string; status: string; /** Checks not done or waived (a landed step closes as Done only with none). */ open_checks?: number };
export type MandoItem = {
  key: string;
  kind: MandoKind;
  title: string;
  status: string;
  priority: string | null;
  version: number;
  blocked_note?: string | null;
  /** PLA-I80-3: what the four editing forms start from. */
  summary?: string;
  due_on?: string | null;
  parent_key?: string | null;
  /** The tasks it waits for (task blockers only). */
  waits?: string[];
  /** PLA-I88-1: an idea that became an initiative or a ticket: it is closed from what it became. */
  promoted_to?: string | null;
  /** An initiative's steps (key and status), read when the menu opens. */
  children?: MandoChild[];
};

const CLOSED = new Set(["Done", "Won't do"]);
/** Work already on main: it counts as open for an initiative's close, but it is not discarded with it. */
const LANDED = new Set(["Merged", "Released"]);
const DONE_FROM = new Set(["In review", "Merged", "Released"]);
const BLOCK_FROM = new Set(["Backlog", "Ready", "In progress", "In review"]);

export const isClosed = (status: string) => CLOSED.has(status);

/** The steps an initiative's close waits on (anything not Done or Won't do). */
export const openChildren = (item: Pick<MandoItem, "children">): MandoChild[] => (item.children ?? []).filter((c) => !CLOSED.has(c.status));

/** What discarding an initiative does to its steps: open ones are discarded too, work already on main closes as done
 *  (the server closes an initiative only once every step is Done or Won't do). */
export function stepsOf(item: Pick<MandoItem, "children">): { discard: string[]; done: string[] } {
  const open = openChildren(item);
  return { discard: open.filter((c) => !LANDED.has(c.status)).map((c) => c.key), done: open.filter((c) => LANDED.has(c.status)).map((c) => c.key) };
}

/** Steps already on main whose checks are still open: Done refuses them, so the initiative cannot be discarded yet. */
export const stuckLanded = (item: Pick<MandoItem, "children">): string[] => openChildren(item).filter((c) => LANDED.has(c.status) && (c.open_checks ?? 0) > 0).map((c) => c.key);

/** Where Reabrir puts a closed item. */
export const reopenTo = (kind: MandoKind): string => (kind === "initiative" ? "Planning" : kind === "idea" ? "Open" : "Backlog");

/** The statuses the menu offers as chips, per kind. Ideas move through their own stages; only Descartar and Reabrir. */
export const CHIPS: Record<MandoKind, readonly string[]> = {
  ticket: ["Backlog", "Ready", "Blocked", "Done"],
  initiative: ["Planning", "Active", "On hold", "Done"],
  idea: [],
};

export type Chip = { status: string; label: string; on: boolean; why: string | null; asks: "note" | null };

export function chipsOf(item: MandoItem, language?: Language): Chip[] {
  const w = words(MANDO_WORDS, language);
  if (isClosed(item.status)) return [];
  return CHIPS[item.kind].map((status) => {
    const on = status === item.status;
    let why: string | null = null;
    if (!on && item.kind === "ticket") {
      if (status === "Done" && !DONE_FROM.has(item.status)) why = w.why.doneTooSoon;
      else if (status !== "Done" && LANDED.has(item.status)) why = w.why.landed;
      else if (status === "Blocked" && !BLOCK_FROM.has(item.status)) why = w.why.blockFrom;
    }
    if (!on && item.kind === "initiative" && status === "Done") {
      const n = openChildren(item).length;
      if (n) why = w.why.stepsOpen(n);
    }
    return { status, label: status === "Blocked" && !on ? w.blockChip : (w.status[status] ?? status), on, why, asks: status === "Blocked" ? "note" : null };
  });
}

type W = (typeof MANDO_WORDS)["es"];

export type ActionId = "first" | "postpone" | "wait" | "note" | "edit" | "date" | "move" | "copy" | "discard" | "reopen";
export type Action = { id: ActionId; label: string; key: string; why: string | null; danger?: boolean };

/** Each action: the kinds it is for, its key in the menu, and why it is not allowed now (null: allowed). */
const ACTIONS: { id: ActionId; key: string; kinds: readonly MandoKind[]; open: boolean | null; danger?: boolean; why: (i: MandoItem, w: W) => string | null }[] = [
  {
    id: "first",
    key: "F",
    kinds: ["ticket", "initiative"],
    open: true,
    why: (i, w) => (i.kind === "ticket" ? (i.status === "Ready" ? null : w.why.firstNotReady) : firstStep(i) ? null : w.why.firstNoStep),
  },
  {
    id: "postpone",
    key: "A",
    kinds: ["ticket", "initiative"],
    open: true,
    why: (i, w) => (i.kind === "ticket" ? (i.status === "Ready" ? null : w.why.postponeNotReady) : i.status === "On hold" ? w.why.postponeHeld : null),
  },
  // PLA-I80-3: «Esperar a» and the date are a step's; a step moves to another initiative (it is re-keyed).
  { id: "wait", key: "B", kinds: ["ticket"], open: true, why: () => null },
  { id: "note", key: "N", kinds: ["ticket", "initiative", "idea"], open: true, why: () => null },
  { id: "edit", key: "E", kinds: ["ticket", "initiative", "idea"], open: true, why: () => null },
  { id: "date", key: "T", kinds: ["ticket"], open: true, why: () => null },
  { id: "move", key: "M", kinds: ["ticket"], open: true, why: () => null },
  { id: "copy", key: "C", kinds: ["ticket", "initiative", "idea"], open: null, why: () => null },
  { id: "discard", key: "D", kinds: ["ticket", "initiative", "idea"], open: true, danger: true, why: (i, w) => (i.kind === "initiative" && stuckLanded(i).length ? w.why.landedChecks(stuckLanded(i).join(", ")) : i.kind === "idea" && i.promoted_to ? w.why.promoted(i.promoted_to) : null) },
  { id: "reopen", key: "R", kinds: ["ticket", "initiative", "idea"], open: false, why: () => null },
];

/** The initiative's step «Hacer primero» picks: its first Ready step. */
export const firstStep = (item: Pick<MandoItem, "children">): string | null => (item.children ?? []).find((c) => c.status === "Ready")?.key ?? null;

/** Where Aplazar sends it: a Ready step back to En espera, an initiative On hold. */
export const postponeTo = (kind: MandoKind): string => (kind === "initiative" ? "On hold" : "Backlog");

/** The actions under the chips, for this item now. Open-only actions leave a closed item (Reabrir takes Descartar's
 *  place); the rest are listed and, when not allowed, carry the reason. */
export function actionsOf(item: MandoItem, language?: Language): Action[] {
  const w = words(MANDO_WORDS, language);
  const closed = isClosed(item.status);
  return ACTIONS.filter((a) => a.kinds.includes(item.kind) && (a.open === null || a.open === !closed)).map((a) => ({
    id: a.id,
    label: w.action[a.id] ?? a.id,
    key: a.key,
    why: a.why(item, w),
    ...(a.danger ? { danger: true } : {}),
  }));
}

/** The menu's single-key shortcuts while it is open (the chips and priorities are clicked). */
export const keyOf = (item: MandoItem, key: string, language?: Language): Action | null => actionsOf(item, language).find((a) => a.key.toLowerCase() === key.toLowerCase()) ?? null;

export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
/** Priority is a step's; an initiative's order is its steps'. */
export const hasPriority = (item: Pick<MandoItem, "kind" | "status">) => item.kind === "ticket" && !isClosed(item.status);

/** A reason is one line, not blank. */
export const reasonOk = (text: string) => text.trim().length > 0 && text.trim().length <= 500;

// ---- PLA-I80-2: several at once. The bar runs one action over the chosen items, each read fresh, and says which did
// not change and why. These are the rules it applies before writing anything.
export type BulkAction = "discard" | "postpone" | "priority";

/** Why this item cannot take the bulk action (null: it can). The same reasons the one-item menu shows. */
export function bulkWhy(item: MandoItem, action: BulkAction, language?: Language): string | null {
  const w = words(MANDO_WORDS, language);
  if (isClosed(item.status)) return w.why.closed;
  if (action === "priority") return hasPriority(item) ? null : w.why.noPriority;
  const a = actionsOf(item, language).find((x) => x.id === action);
  return a ? a.why : w.why.notForKind;
}

/** Shift+click: every key between the last one clicked and this one, in the list's order, both ends included. */
export function rangeOf(order: readonly string[], from: string | null, to: string): string[] {
  const a = from === null ? -1 : order.indexOf(from);
  const b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return order.slice(lo, hi + 1);
}

/** Toggle one key, or add a whole range (a range only adds: shift+click never unselects). */
export function pick(sel: ReadonlySet<string>, keys: readonly string[], range: boolean): Set<string> {
  const out = new Set(sel);
  if (range) for (const k of keys) out.add(k);
  else for (const k of keys) out.has(k) ? out.delete(k) : out.add(k);
  return out;
}

export type BulkOutcome = { changed: string[]; failed: { key: string; why: string }[] };
/** The one line after a bulk run. */
export function bulkLine(action: BulkAction, o: BulkOutcome, steps: number, language?: Language): string {
  const w = words(MANDO_WORDS, language);
  return w.bulkDone[action]!(o.changed.length, steps);
}

// ---- PLA-I80-3: the places a step can wait on or move to, from the project's items.
export type Lugar = { key: string; kind: string; title: string; status: string; parent_key: string | null };
/** What a step can wait for: any other open step or initiative of the project, never itself or its own initiative. */
export const waitChoices = (all: readonly Lugar[], self: Pick<Lugar, "key" | "parent_key">): Lugar[] =>
  all.filter((t) => t.kind !== "idea" && t.key !== self.key && t.key !== self.parent_key && !isClosed(t.status));
/** Where a step can move: an open initiative other than the one it is in. */
export const moveChoices = (all: readonly Lugar[], self: Pick<Lugar, "parent_key">): Lugar[] =>
  all.filter((t) => t.kind === "initiative" && t.key !== self.parent_key && !isClosed(t.status));
/** A date the owner typed (the date input gives YYYY-MM-DD), or null to clear it. */
export const dateOk = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

// ---- the redesigned menu and bar (canvas «Todo, Mapa y Marca redesign», boards TodoMando, TodoElegidos*)

/** The menu's actions in three blocks, each under a thin line: what moves it, what changes it, what takes it away. */
export const MENU_BLOCK: Record<string, 0 | 1 | 2> = { first: 0, postpone: 0, wait: 0, note: 0, move: 0, edit: 1, date: 1, copy: 1, discard: 2, reopen: 2 };
export const menuBlock = (id: string): 0 | 1 | 2 => MENU_BLOCK[id] ?? 1;

/** What the chosen items are, counted by kind in a fixed order: «2 iniciativas · 1 idea». */
export function kindsLine(kinds: readonly MandoKind[], language?: Language): string {
  const w = words(MANDO_WORDS, language);
  return (["initiative", "ticket", "idea"] as const)
    .map((k) => [k, kinds.filter((x) => x === k).length] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${w.bulkKinds[k]![n === 1 ? 0 : 1]}`)
    .join(" · ");
}
