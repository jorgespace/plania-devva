// PLA-I102-1 (PLA-IDEA46, canvas «A's frame with B's desk»): an idea's Resumen as data. A request or an idea opens in the
// initiative's frame; its first page is a desk: his request on the left, the idea on one sheet in the middle (the
// problem, who it is for, the proposal with Research's options, what goes in and what does not, how it will look),
// each part from the stage that delivers it or a line saying when it comes, and the tools on the right. Pure, tested
// without a browser (test/i102-mesa.test.ts).
import type { IdeaDetail, IdeaFrame, PedidoStop } from "./api.js";
import { seatName } from "./corriente.js";
import { approachOf, entendidoCells, followedOption, plain, recommendedOption, stopOf } from "./ficha-paradas.js";
import { crewOf, stopSeat } from "./ficha-riel.js";
import { FICHA_MESA_WORDS } from "./ficha-mesa-words.js";
import { disagreements, supuestosCount } from "./ficha-cuadra.js";
import { investigarCount } from "./ficha-investigar.js";
import { words } from "./i18n.js";

const w = () => words(FICHA_MESA_WORDS);
const ORDER: PedidoStop[] = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? plain(v) : null);

export type PartKey = "problem" | "who" | "proposal" | "inout" | "look";
export type OptionChip = { n: number; letter: string; title: string; text: string; rec: boolean; followed: boolean };
export type SheetPart = {
  key: PartKey;
  /** The stop that delivers it (the link under the part). */
  stop: PedidoStop;
  label: string;
  text: string | null;
  /** When the part is not delivered yet: who writes it now, or when it comes. */
  wait: string | null;
  lead?: string | null;
  chips?: OptionChip[];
  /** PLA-I106-4: more says how many of the plan's steps the sheet leaves for the Plan page (it lists the first four). */
  inout?: { goes: string[]; more: number; out: string | null };
  frames?: IdeaFrame[];
  /** PLA-I106-4: the frames the sheet leaves for the Diseño page (it shows the first three). */
  framesMore?: number;
};
/** The tools, in the canvas's order; each later ticket's own (PLA-I102-2..4). */
export type ToolId = "supuestos" | "investigar" | "opciones" | "nocuadra";
/** badge: the count is something to look at (amber), not just a size. */
export type ToolTab = { id: ToolId; label: string; count: number | null; badge?: boolean };
export type Mesa = {
  quote: { text: string; owner: boolean; from: string; pictures: { id: string; url: string }[]; images: number };
  byline: string;
  sheet: SheetPart[];
  options: OptionChip[];
  /** Whether he may switch the path from here (open, not saved, not on its way to building, research delivered). */
  canPick: boolean;
  tools: ToolTab[];
};

export const letterOf = (i: number) => String.fromCharCode(65 + i);
/** PLA-I117-3: Research's option `n` as the sheet names it (A, B, C), so the bar and the sheet agree. */
export function optionLetter(d: Pick<IdeaDetail, "research">, n: number | string | null | undefined): string {
  const i = d.research.options.findIndex((o) => String(o.n) === String(n));
  return i >= 0 ? letterOf(i) : String(n ?? "");
}
export const isOpenIdea = (d: Pick<IdeaDetail, "status" | "promoted_to" | "kind">) => d.status === "Open" && !d.promoted_to && d.kind !== "initiative";

/** «el PO, Research y Artist». */
export function listWords(xs: string[]): string {
  if (xs.length < 2) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} ${w().and} ${xs[xs.length - 1]}`;
}

/** The line in place of a part its stop has not delivered: who writes it now, the queue, or when it comes. */
export function waitLine(d: Pick<IdeaDetail, "stops" | "stop" | "state" | "status" | "promoted_to" | "kind" | "guardada">, stop: PedidoStop): string | null {
  const t = w();
  const s = stopOf(d, stop);
  if (s?.delivered) return null;
  // PLA-I117-1: a stop the route skipped never comes; say so instead of waiting for it.
  if (s?.skipped) return t.skipped;
  const po = stopSeat(stop) === "product-owner";
  const who = po ? t.thePo : seatName(stopSeat(stop));
  const passed = ORDER.indexOf(d.stop) > ORDER.indexOf(stop);
  if (!isOpenIdea(d) || d.guardada) return passed ? null : t.stopped;
  if (d.stop === stop && d.state === "trabajando") return t.writing(who);
  if (d.stop === stop && d.state === "cola") return t.queued(po ? t.thePoIn : who);
  return t.comesWith(t.stopWord[stop] ?? stop);
}

/** Research's options as chips: a letter each, the recommended one and the one the work follows. */
export function optionChips(d: Pick<IdeaDetail, "research" | "stops">): OptionChip[] {
  const rec = recommendedOption(d);
  const followed = followedOption(d);
  return d.research.options.map((o, i) => ({ n: o.n, letter: letterOf(i), title: plain(o.title), text: plain(o.text), rec: o.n === rec, followed: o.n === followed }));
}

export function mesaOf(d: IdeaDetail): Mesa {
  const t = w();
  const owner = d.pedido || d.who === "owner";
  const pictures = (d.pictures ?? []).map((p) => ({ id: p.id, url: p.url }));
  const crew = crewOf(d).map((c) => c.name);
  const sheet: SheetPart[] = [];

  // El problema y para quién: Entendido.
  const cells = entendidoCells(d);
  const problem = cells.find((c) => c.key === "problem")?.text ?? null;
  sheet.push({ key: "problem", stop: "entendido", label: t.parts.problem, text: problem, wait: problem ? null : waitLine(d, "entendido") });
  const who = cells.find((c) => c.key === "who")?.text ?? null;
  if (who || !stopOf(d, "entendido")?.delivered) sheet.push({ key: "who", stop: "entendido", label: t.parts.who, text: who, wait: who ? null : waitLine(d, "entendido") });

  // La propuesta: Research's options, the one followed or recommended leading.
  const chips = optionChips(d);
  const lead = chips.find((c) => c.followed) ?? chips.find((c) => c.rec) ?? null;
  const researched = !!stopOf(d, "investigacion")?.delivered;
  const recText = str(d.research.recommendation);
  const proposalText = lead ? `${lead.title}${lead.text ? `: ${lead.text}` : ""}` : researched ? recText : null;
  sheet.push({
    key: "proposal",
    stop: "investigacion",
    label: t.parts.proposal,
    text: proposalText,
    lead: lead ? (lead.followed ? t.chosen : t.winning) : null,
    chips,
    wait: proposalText ? null : waitLine(d, "investigacion"),
  });

  // Qué entra y qué no: the plan's steps (or the PO's solution) and what stays out.
  const goes = d.plan?.steps?.length ? d.plan.steps.map((s) => plain(s.title)) : d.plan_steps.length ? d.plan_steps.map(plain) : str(d.ficha?.solucion) ? [str(d.ficha.solucion)!] : [];
  const out = str(d.ficha?.fuera);
  const planned = !!stopOf(d, "plan")?.delivered;
  const hasInout = goes.length > 0 || !!out;
  sheet.push({ key: "inout", stop: "plan", label: t.parts.inout, text: null, inout: hasInout ? { goes: goes.slice(0, 4), more: Math.max(0, goes.length - 4), out } : undefined, wait: hasInout && (planned || out) ? null : waitLine(d, "plan") });

  // Cómo se verá: Diseño's approach and Artist's frames.
  const look = stopOf(d, "diseno")?.delivered ? approachOf(d) : null;
  const frames = d.frames ?? [];
  sheet.push({ key: "look", stop: "diseno", label: t.parts.look, text: look, frames: frames.slice(0, 3), framesMore: Math.max(0, frames.length - 3), wait: look || frames.length ? null : waitLine(d, "diseno") });

  return {
    quote: { text: (d.text || d.title).trim(), owner, from: owner ? t.asked : t.proposed(seatName(d.who)), pictures, images: pictures.length || d.images || 0 },
    byline: crew.length ? t.byline(listWords(crew)) : t.bylineNone,
    sheet,
    options: chips,
    canPick: researched && chips.length > 1 && isOpenIdea(d) && !d.guardada && d.state !== "valvula",
    tools: toolsOf(d, chips.length),
  };
}

/** The tools' tabs: Supuestos, Investigar and Opciones always; No cuadra only while the stages disagree. */
export function toolsOf(d: IdeaDetail, options: number): ToolTab[] {
  const t = w().tabs;
  const off = disagreements(d).length;
  return [
    { id: "supuestos", label: t.supuestos!, count: supuestosCount(d) || null },
    { id: "investigar", label: t.investigar!, count: investigarCount(d) },
    { id: "opciones", label: t.opciones!, count: options || null },
    ...(off ? [{ id: "nocuadra" as const, label: t.nocuadra!, count: off, badge: true }] : []),
  ];
}
