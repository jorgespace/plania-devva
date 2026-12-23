// PLA-I111-6: on a project's Panel, how often its ideas' routes were right: «Ruta acertada 8 de 10». When more than
// two of the last ten missed (a step changed a screen on an idea whose route left Design out), Design is the default
// of the next ideas and the owner reads why in one line. Pure; test/i111-6-ruta-acertada.test.ts reads it with node.
import { defineWords, words } from "./i18n.js";

export type RutaScore = { hits: number; total: number; misses: number; design_by_default: boolean };

export const RUTA_ACERTADA_WORDS = defineWords({
  es: {
    score: (hits: number, total: number) => `Ruta acertada ${hits} de ${total}`,
    tip: "De las últimas ideas, en cuántas acertó qué paradas hacían falta.",
    porDefecto: (misses: number, total: number) => `Diseño va siempre ahora: en ${misses} de las últimas ${total} ideas se saltó y un paso acabó cambiando una pantalla.`,
  },
  en: {
    score: (hits: number, total: number) => `Route right ${hits} of ${total}`,
    tip: "Of the latest ideas, in how many the stops it needed were right.",
    porDefecto: (misses: number, total: number) => `Design always goes now: in ${misses} of the last ${total} ideas it was skipped and a step changed a screen anyway.`,
  },
});

/** The Panel's line, and the reason when Design is the default; null before any route was decided. */
export function rutaLine(s: RutaScore | null | undefined): { score: string; tip: string; why: string | null } | null {
  if (!s?.total) return null;
  const w = words(RUTA_ACERTADA_WORDS);
  return { score: w.score(s.hits, s.total), tip: w.tip, why: s.design_by_default ? w.porDefecto(s.misses, s.total) : null };
}
