// PLA-I106-5: a question asked from Pedir · Preguntar (a consulta) opened in the ficha's frame, as data: its short
// title, the head's chip, the page's eyebrow, the one line of a question that waits, is being read or got no answer,
// and what the answer rests on (why, what the PO read, where it saw it). Pure, tested without a browser
// (test/i106-5-duda.test.ts).
import type { ConsultaView } from "./api.js";
import { duracion } from "./cronometro.js";
import { getLanguage, words, type Language } from "./i18n.js";
import { FICHA_DUDA_WORDS } from "./ficha-duda-words.js";
import type { HeadState } from "./ficha-riel.js";

const w = (language?: Language) => words(FICHA_DUDA_WORDS, language);
const TITLE_MAX = 80;

/** The head's title: the question's first sentence, or its first ~80 characters cut at a word. The whole question
 *  is on the page. */
export function dudaTitle(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  const first = /^.{8,}?[?!.](?=\s|$)/.exec(t)?.[0] ?? t;
  if (first.length <= TITLE_MAX) return first;
  const cut = first.slice(0, TITLE_MAX);
  const at = cut.lastIndexOf(" ");
  return `${(at > 40 ? cut.slice(0, at) : cut).replace(/[,;:¿¡(«]+$/, "").trim()}…`;
}

/** The chip in the head. */
export function dudaHead(c: Pick<ConsultaView, "state">, language: Language = getLanguage()): HeadState {
  const tone = c.state === "lista" ? "ok" : c.state === "leyendo" ? "live" : c.state === "sin_respuesta" ? "bad" : "calm";
  return { tone, text: w(language).chip[c.state] };
}

/** How long the answer took (from the run's start when known, else from the question), or null. */
export function tardo(c: Pick<ConsultaView, "asked_at" | "started_at" | "answered_at">): string | null {
  if (!c.answered_at) return null;
  const ms = Date.parse(c.answered_at) - Date.parse(c.started_at ?? c.asked_at);
  return Number.isFinite(ms) && ms >= 1000 ? duracion(ms) : null;
}

/** The page's eyebrow: what it is, where it stands and since when. */
export function dudaEye(c: Pick<ConsultaView, "state" | "asked_at" | "started_at" | "answered_at">, fmt: (iso: string) => string, language: Language = getLanguage()): string {
  const x = w(language).eye;
  if (c.state === "lista") return x.lista(fmt(c.answered_at ?? c.asked_at), tardo(c));
  if (c.state === "leyendo") return x.leyendo(fmt(c.started_at ?? c.asked_at));
  return c.state === "cola" ? x.cola(fmt(c.asked_at)) : x.sin_respuesta(fmt(c.asked_at));
}

/** A question that has no answer yet, in one line: who has it and since when; null once answered. */
export function esperaLine(c: Pick<ConsultaView, "state" | "asked_at" | "started_at" | "held">, po: string, fmt: (iso: string) => string, language: Language = getLanguage()): string | null {
  const x = w(language);
  if (c.state === "cola") return c.held ? x.held(po, /[.!?]$/.test(c.held.trim()) ? c.held.trim() : `${c.held.trim()}.`, fmt(c.asked_at)) : x.waiting(po, fmt(c.asked_at));
  if (c.state === "leyendo") return x.readingLine(po, fmt(c.started_at ?? c.asked_at));
  return c.state === "sin_respuesta" ? x.failed(po) : null;
}

export type DudaSource = { path: string; note: string | null };
export type DudaComo = { why: string[]; sure: string; trail: string[]; sources: DudaSource[] };
/** «Cómo lo sabe»: the answer's reasons, how sure it is, what the PO read and where it saw it. Null when the answer
 *  carries none of it (the card is left out, never invented). */
export function comoOf(c: Pick<ConsultaView, "trail" | "answer">, language: Language = getLanguage()): DudaComo | null {
  const a = c.answer;
  if (!a) return null;
  const x = w(language);
  const why = (a.why ?? []).map((s) => s.trim()).filter(Boolean);
  const trail = (c.trail ?? []).map((s) => s.trim()).filter(Boolean);
  const sources = (a.sources ?? []).filter((s) => s?.path).map((s) => ({ path: s.path, note: [s.line ? x.line(s.line) : null, s.missing ? x.missing : null].filter(Boolean).join(" · ") || null }));
  const known = a.sure === "seen" || a.sure === "guess";
  if (!why.length && !trail.length && !sources.length && !known) return null;
  return { why, sure: known ? `${x.sure[a.sure]} ${x.notLive}` : "", trail, sources };
}

/** A follow-up is sent once it has three letters, as the thread asks. */
export const canAsk = (more: string) => more.trim().length >= 3;
