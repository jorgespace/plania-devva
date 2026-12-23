// PLA-I94-5: Historial of the initiative ficha as data: the idea's trail and the initiative's activity in one list,
// and which of its rows are machine notices (folded on Resumen's «Lo último», shown on «Todo, con máquinas»).
// Pure, tested without a browser (test/i94-paso.test.ts). PLA-I94-2 imports isMachine and historyOf from here.
import type { IdeaActivity, IdeaDetail, PedidoStop, PedidoTrailItem } from "./api.js";
import { seatName } from "./corriente.js";
import { words } from "./i18n.js";
import { FICHA_PASO_WORDS } from "./ficha-paso-words.js";
import { FICHA_RIEL_WORDS } from "./ficha-riel-words.js";
import type { PageId, Riel } from "./ficha-riel.js";
import { docNamesIn } from "./ficha-docs.js";

export type HistoryRow = { at: string; who: string; text: string; stop: string | null; step: string | null; pr: number | null; machine: boolean };

/** A trail item written by Plania's own machinery rather than by a person or an agent's work. */
export const isMachine = (t: Pick<PedidoTrailItem, "kind" | "who">): boolean => t.kind === "despertar" || t.kind === "valvula" || t.who === "plania";

const STOPS: PedidoStop[] = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
/** The stop a trail item belongs to when the server did not say: by its kind, or the stop whose doc it wrote. */
function stopOfTrail(t: PedidoTrailItem, stops: IdeaDetail["stops"] | undefined): string | null {
  if (t.stop && STOPS.includes(t.stop as PedidoStop)) return t.stop;
  if (t.doc) {
    const s = stops?.find((x) => x.doc?.id === t.doc!.id);
    if (s) return s.stop;
  }
  switch (t.kind) {
    case "pedido":
      return "buzon";
    case "entendi":
      return "entendido";
    case "marcos":
      return "diseno";
    case "construir":
    case "valvula":
      return "lista";
    default:
      return t.stop ?? null;
  }
}

/** Every row, newest first. With the stops, a trail item without one takes the stop its kind or its doc says. */
export function historyOf(d: Pick<IdeaDetail, "trail" | "built"> & Partial<Pick<IdeaDetail, "stops">>): HistoryRow[] {
  // PLA-I106-3: a row that names a stage doc says it in Spanish («Escribió «Investigación».»).
  const trail: HistoryRow[] = (d.trail ?? []).map((t) => ({ at: t.at, who: t.who, text: t.kind === "doc" || t.doc ? docNamesIn(t.text) : t.text, stop: stopOfTrail(t, d.stops), step: null, pr: null, machine: isMachine(t) }));
  const act: HistoryRow[] = (d.built?.activity ?? []).map((a: IdeaActivity) => ({ at: a.at, who: a.who, text: a.text, stop: null, step: a.step, pr: a.pr, machine: a.machine }));
  return [...trail, ...act].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Who as the rows show them: a name, the avatar's letters and its colour class (the header's .fi-av classes). */
export function personOf(who: string): { name: string; ini: string; cls: string } {
  if (who === "owner") {
    const you = words(FICHA_RIEL_WORDS).you;
    return { name: you, ini: you, cls: "owner" };
  }
  const name = seatName(who || "plania");
  return { name, ini: name === "PO" ? "PO" : name.slice(0, 1).toUpperCase(), cls: who || "plania" };
}

export type HistorialRow = HistoryRow & { key: string; time: string; person: { name: string; ini: string; cls: string }; chip: { label: string; page: PageId | null } | null };
export type Historial = { rows: HistorialRow[]; total: number; hidden: number; first: string | null };

/** Historial's rows: «Lo que importa» (machines folded) or «Todo, con máquinas»; each with a chip to its stop's page. */
export function historialOf(d: Pick<IdeaDetail, "trail" | "built"> & Partial<Pick<IdeaDetail, "stops">>, riel: Pick<Riel, "steps" | "order">, machines: boolean, fmt: (iso: string) => string): Historial {
  const all = historyOf(d);
  const shown = machines ? all : all.filter((r) => !r.machine);
  const r = words(FICHA_RIEL_WORDS);
  const x = words(FICHA_PASO_WORDS);
  const chipOf = (h: HistoryRow): HistorialRow["chip"] => {
    if (h.step) {
      const s = riel.steps.find((y) => y.key === h.step);
      return s ? { label: x.pasoChip(s.n), page: s.id } : null;
    }
    if (h.stop && STOPS.includes(h.stop as PedidoStop)) return { label: r.stops[h.stop as PedidoStop], page: riel.order.includes(h.stop as PageId) ? (h.stop as PageId) : null };
    return null;
  };
  const oldest = all.at(-1)?.at ?? null;
  return {
    rows: shown.map((h, i) => ({ ...h, key: `${h.at}-${i}`, time: fmt(h.at), person: personOf(h.who), chip: chipOf(h) })),
    total: all.length,
    hidden: all.length - shown.length,
    first: oldest ? fmt(oldest) : null,
  };
}
