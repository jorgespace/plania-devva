// PLA-I92-6 (guided test 7): «La máquina va lenta». On an 8 GB Mac deep in swap every write held 5-9 s; the idea page
// sat on «Leyendo la ficha» for about 25 minutes and the owner could not press «Constrúyelo» for 28, with no word of
// why. The server sends what it saw (src/runner/admission.ts machineLoadNow: the slowest write and the worst event-loop
// stall lately, and whether admission holds new runs for swap or memory pressure) with the reads the screen polls (the
// idea's ficha, Plomería). Here the screen decides whether to say so, and in what words: one quiet line, never a wall.
// Pure: tests load this file directly; its only import is ./i18n.js.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type WriteStallView = { write_ms: number; lag_ms: number; at: string | null };
export type OverloadView = { reason: "swap" | "pressure"; swap_used_mb: number | null; swap_total_mb: number | null; pressure: string | null };
export type MachineLoadView = { stall: WriteStallView | null; overload: OverloadView | null; cached_at?: string | null };

/** A write that waited or held this long means the owner's own clicks will feel stuck. */
export const SLOW_WRITE_MS = 5_000;
/** The server's event loop stuck this long: every answer waits that much. */
export const SLOW_LAG_MS = 2_000;
/** A first read still not back after this long: say why instead of an endless loading state. */
export const SLOW_WAIT_MS = 8_000;

export const MAQUINA_LENTA = defineWords({
  es: {
    label: "La máquina va lenta",
    writes: "lo que hagas puede tardar unos segundos en verse.",
    swap: (used: string, total: string) => `usa ${used} de ${total} GB de memoria de intercambio; no arranca trabajo nuevo hasta que baje.`,
    pressure: "la memoria está al límite; no arranca trabajo nuevo hasta que se libere.",
    waiting: "la ficha tarda en llegar; aparece en cuanto responda.",
    cached: (min: number) => (min < 1 ? "muestra la ficha de hace un momento; se pone al día en cuanto responda." : `muestra la ficha de hace ${min} min; se pone al día en cuanto responda.`),
    held: "La máquina va lenta; arranca en cuanto se libere memoria",
  },
  en: {
    label: "The machine is slow",
    writes: "what you do may take a few seconds to show.",
    swap: (used: string, total: string) => `it is using ${used} of ${total} GB of swap; no new work starts until it drops.`,
    pressure: "memory is at its limit; no new work starts until some frees up.",
    waiting: "the card is slow to arrive; it shows as soon as the machine answers.",
    cached: (min: number) => (min < 1 ? "showing the card from a moment ago; it updates as soon as the machine answers." : `showing the card from ${min} min ago; it updates as soon as the machine answers.`),
    held: "The machine is slow; it starts as soon as memory frees up",
  },
});

const gb = (mb: number | null, language: Language): string => {
  const x = (Math.round(((mb ?? 0) / 1024) * 10) / 10).toFixed(1).replace(/\.0$/, "");
  return language === "es" ? x.replace(".", ",") : x;
};

/** Whether the screen says the machine is slow: an overload, a slow write or stall lately, or a first read long overdue. */
export function machineSlow(load: MachineLoadView | null | undefined, waitedMs = 0): boolean {
  if (waitedMs >= SLOW_WAIT_MS) return true;
  if (!load) return false;
  if (load.overload) return true;
  if (load.cached_at) return true;
  const s = load.stall;
  return !!s && (s.write_ms >= SLOW_WRITE_MS || s.lag_ms >= SLOW_LAG_MS);
}

/**
 * The one line, or null when the machine is fine. waitedMs: how long the screen has waited for a first answer (a
 * pending read with nothing to show). now: for how old a cached ficha is.
 */
export function slowLine(load: MachineLoadView | null | undefined, opts: { waitedMs?: number; now?: number; language?: Language } = {}): { label: string; text: string } | null {
  const waited = opts.waitedMs ?? 0;
  if (!machineSlow(load, waited)) return null;
  const language = opts.language ?? getLanguage();
  const w = words(MAQUINA_LENTA, language);
  const o = load?.overload;
  const text =
    o?.reason === "swap" && o.swap_total_mb
      ? w.swap(gb(o.swap_used_mb, language), gb(o.swap_total_mb, language))
      : o
        ? w.pressure
        : load?.cached_at
          ? w.cached(Math.max(0, Math.floor(((opts.now ?? Date.now()) - Date.parse(load.cached_at)) / 60_000)))
          : !load && waited >= SLOW_WAIT_MS
            ? w.waiting
            : w.writes;
  return { label: w.label, text };
}

/** A queued run admission holds for an overload (held_detail.overload): the queue's words for it. */
export const overloadHeld = (detail: Record<string, unknown> | null | undefined, language: Language = getLanguage()): string | null =>
  detail?.overload === "swap" || detail?.overload === "pressure" ? words(MAQUINA_LENTA, language).held : null;
