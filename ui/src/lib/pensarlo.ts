// PLA-I3-16 «Pensarlo mejor»: the words the owner reads about a use, and the pure shaping of what the routes return
// (GET /api/projects/:slug/tasks/:key/pensarlo). The question he answers is built here too (questionOf), so the server
// and a later screen say it the same way. He sees at most two options, each with its worst case and how to undo it,
// and which one the judge would take; never the drafts, the critic's notes or a transcript. No page uses it yet: the
// screen's page is a later step.
// Pure: no "@/" imports, because node tests import this file.
import { defineWords, words, type Language } from "./i18n.js";

export type PensarloStatus = "queued" | "running" | "done" | "failed";
export type PensarloOption = { title: string; what: string; worst_case: string; can_undo: boolean; undo: string };
export type PensarloResult = { options: PensarloOption[]; pick: number; why: string };
/** One use as the screen's route returns it: never its runs. */
export type PensarloView = { id: string; status: PensarloStatus; question: string; result: PensarloResult | null; question_id: string | null; failed: boolean; created_at: string; ended_at: string | null };

export const PENSARLO_WORDS = defineWords({
  es: {
    title: "Pensarlo mejor",
    button: "Pensarlo mejor",
    help: "Para un paso que no se puede deshacer: dos o tres borradores hechos por separado, una crítica y un juez. Te llegan como mucho dos opciones, cada una con lo peor que puede pasar.",
    status: { queued: "En espera", running: "Pensándolo", done: "Listo: te llegó como pregunta", failed: "No salió: no te mostramos nada" } as Record<PensarloStatus, string>,
    intro: (q: string) => `Lo pensamos mejor antes de un paso que no se puede deshacer: «${q}»`,
    option: (n: number, title: string) => `Opción ${n}: ${title}`,
    worst: (w: string) => `Lo peor que puede pasar: ${w}`,
    undo: (u: string) => `Cómo se deshace: ${u}`,
    noUndo: (u: string) => `No se puede deshacer: ${u}`,
    pick: (n: number, why: string) => `Yo tomaría la opción ${n}: ${why}`,
    capWeek: (n: number) => `Ya se usó ${n} veces esta semana; vuelve a estar disponible el lunes.`,
    belowAlways: "Solo para trabajo que siempre te pregunta antes.",
  },
  en: {
    title: "Think it through",
    button: "Think it through",
    help: "For a step that cannot be undone: two or three drafts made apart, one critique and one judge. You get at most two options, each with the worst that can happen.",
    status: { queued: "Waiting", running: "Thinking it through", done: "Ready: it reached you as a question", failed: "It did not work out: nothing is shown" } as Record<PensarloStatus, string>,
    intro: (q: string) => `We thought it through before a step that cannot be undone: «${q}»`,
    option: (n: number, title: string) => `Option ${n}: ${title}`,
    worst: (w: string) => `The worst that can happen: ${w}`,
    undo: (u: string) => `How to undo it: ${u}`,
    noUndo: (u: string) => `It cannot be undone: ${u}`,
    pick: (n: number, why: string) => `I would take option ${n}: ${why}`,
    capWeek: (n: number) => `It was already used ${n} times this week; it is available again on Monday.`,
    belowAlways: "Only for work that always asks you first.",
  },
});

const end = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** The question the owner answers: the options with their worst case and way back, then the judge's pick. */
export function questionOf(question: string, r: PensarloResult, language?: Language): { question: string; options: string[] } {
  const w = words(PENSARLO_WORDS, language);
  const blocks = r.options.map((o, i) => [w.option(i + 1, o.title), end(o.what), end(w.worst(o.worst_case)), end(o.can_undo ? w.undo(o.undo) : w.noUndo(o.undo))].join("\n"));
  const text = [w.intro(question.trim()), ...blocks, end(w.pick(r.pick + 1, r.why))].join("\n\n");
  return { question: text, options: r.options.map((o, i) => w.option(i + 1, o.title)) };
}
