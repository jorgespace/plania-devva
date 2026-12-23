// PLA-I108-6: the words of «Al final» on the screen, in both languages (lib/i18n.ts), and their pure shaping: the
// prediction on the ficha once the plan is delivered, the owner's one card at the end («Lo que asumí», Publicar) and
// why the automatic accept stopped on a step. No "@/" imports: a test reads this file with node.
import { defineWords, words } from "./i18n.js";

export type PrevisionPaso = { title: string; n: number; motivo: "fijo" | "siempre"; kinds: string[]; mira?: boolean };
export type Prevision = { kind: "al_final"; po: boolean } | { kind: "pasos"; pasos: PrevisionPaso[]; resto: number };
export type Asumido = { question: string; answer: string; step: string | null; from: "plan" | "build" };
export type FinalCard = { assumed: Asumido[]; by_po: number; steps: number };
export type AcceptHold = { at: string; reason: string; waits: boolean };

export const AL_FINAL_WORDS = defineWords({
  es: {
    // The prediction.
    previsionCap: "Cuándo te va a necesitar",
    alFinalPo: "Esta no te va a necesitar hasta el final: PO aprueba cada paso con las comprobaciones en verde y tú la revisas entera una sola vez.",
    alFinal: "Esta no te va a necesitar hasta el final: los pasos entran solos con sus pruebas y tú la revisas entera una sola vez.",
    pasoFijo: (n: number, title: string, why: string) => `El paso ${n}, «${title}», te va a preguntar: ${why}.`,
    pasoSiempre: (n: number, title: string) => `El paso ${n}, «${title}», te va a pedir que lo aceptes: lo tienes en «Siempre».`,
    // PLA-I111-3: a screen step asks him to look at its photos; a behaviour step, to try it without a screen.
    pasoMira: (n: number, title: string) => `El paso ${n}, «${title}», te va a pedir que mires sus fotos y lo aceptes: cambia lo que se ve.`,
    pasoPrueba: (n: number, title: string) => `El paso ${n}, «${title}», te va a pedir que lo aceptes: no tiene pantalla, se comprueba con su prueba.`,
    resto: (n: number) => (n === 1 ? "El otro paso sigue sin ti." : `Los otros ${n} pasos siguen sin ti.`),
    esPrevision: "Es una previsión: lo decide lo que cada paso toque de verdad.",
    // PLA-I111-5: internal steps that went in by themselves, in the initiative's summary.
    internos: (n: number) => (n === 1 ? "1 paso interno entró solo: no cambia nada que veas y sus comprobaciones pasaron." : `${n} pasos internos entraron solos: no cambian nada que veas y sus comprobaciones pasaron.`),
    kinds: { payments: "toca pagos", deleting_data: "toca datos guardados", sign_in: "toca el inicio de sesión", releases: "cambia cómo se publica" } as Record<string, string>,
    kindsJoin: " y ",
    // The owner's one card.
    asumidoCap: "Lo que asumí",
    asumidoWho: "PO decidió esto por ti mientras se construía. Si algo no es así, pide cambios.",
    asumidoPlan: "Del plan",
    asumidoPaso: (title: string) => `En «${title}»`,
    asumidoNada: "No hubo que asumir nada: no quedó ninguna decisión abierta.",
    aprobarPublicar: "Aprobar y publicar",
    aprobarPublicarHint: "Publicar sigue siendo tuyo: se abre para que lo confirmes.",
    // The one before and after of the whole initiative, on the same card.
    // A step's holds.
    holdCap: "Por qué no se aceptó solo",
    holdWaits: "Por qué todavía no se aceptó solo",
    holdAt: (at: string) => `(${at})`,
    holdMore: (n: number) => (n === 1 ? "Antes se detuvo 1 vez más" : `Antes se detuvo ${n} veces más`),
  },
  en: {
    previsionCap: "When it will need you",
    alFinalPo: "This one will not need you until the end: the product owner approves each step on green checks and you review it whole, once.",
    alFinal: "This one will not need you until the end: the steps go in by themselves on their tests and you review it whole, once.",
    pasoFijo: (n: number, title: string, why: string) => `Step ${n}, «${title}», will ask you: ${why}.`,
    pasoSiempre: (n: number, title: string) => `Step ${n}, «${title}», will ask you to accept it: you have it at «Always».`,
    pasoMira: (n: number, title: string) => `Step ${n}, «${title}», will ask you to look at its photos and accept it: it changes what you see.`,
    pasoPrueba: (n: number, title: string) => `Step ${n}, «${title}», will ask you to accept it: it has no screen, it is checked with its test.`,
    resto: (n: number) => (n === 1 ? "The other step goes on without you." : `The other ${n} steps go on without you.`),
    esPrevision: "It is a prediction: what each step really touches decides.",
    internos: (n: number) => (n === 1 ? "1 internal step went in by itself: it changes nothing you see and its checks passed." : `${n} internal steps went in by themselves: they change nothing you see and their checks passed.`),
    kinds: { payments: "it touches payments", deleting_data: "it touches stored data", sign_in: "it touches sign-in", releases: "it changes how it ships" } as Record<string, string>,
    kindsJoin: " and ",
    asumidoCap: "What I assumed",
    asumidoWho: "The product owner decided this for you while it was built. If something is not so, ask for changes.",
    asumidoPlan: "From the plan",
    asumidoPaso: (title: string) => `On «${title}»`,
    asumidoNada: "Nothing had to be assumed: no decision was left open.",
    aprobarPublicar: "Approve and publish",
    aprobarPublicarHint: "Publishing is still yours: it opens for you to confirm.",
    holdCap: "Why it was not accepted by itself",
    holdWaits: "Why it has not been accepted by itself yet",
    holdAt: (at: string) => `(${at})`,
    holdMore: (n: number) => (n === 1 ? "It stopped 1 more time before" : `It stopped ${n} more times before`),
  },
});

const w = () => words(AL_FINAL_WORDS);

/** The prediction as lines: what will happen, then that it is a prediction. null: nothing to say (no plan yet). */
export function previsionLines(p: Prevision | null | undefined): { tone: "calm" | "you"; lines: string[]; note: string } | null {
  if (!p) return null;
  if (p.kind === "al_final") return { tone: "calm", lines: [p.po ? w().alFinalPo : w().alFinal], note: w().esPrevision };
  const siempre = (s: PrevisionPaso) => (s.mira === true ? w().pasoMira(s.n, s.title) : s.mira === false ? w().pasoPrueba(s.n, s.title) : w().pasoSiempre(s.n, s.title));
  const lines = p.pasos.map((s) => (s.motivo === "fijo" ? w().pasoFijo(s.n, s.title, s.kinds.map((k) => w().kinds[k] ?? k).join(w().kindsJoin)) : siempre(s)));
  if (p.resto > 0) lines.push(w().resto(p.resto));
  return { tone: "you", lines, note: w().esPrevision };
}

/** PLA-I111-5: the summary's line for internal steps that went in without him; null when none did. */
export function internosLine(steps: readonly { internal?: boolean; sola_at?: string | null }[] | null | undefined): string | null {
  const n = (steps ?? []).filter((s) => s.internal && s.sola_at).length;
  return n ? w().internos(n) : null;
}

/** «Lo que asumí» as rows: where each was decided, the question and the answer taken. */
export function asumidoRows(f: FinalCard | null | undefined): { where: string; question: string; answer: string }[] {
  return (f?.assumed ?? []).map((a) => ({ where: a.from === "plan" || !a.step ? w().asumidoPlan : w().asumidoPaso(a.step), question: a.question, answer: a.answer }));
}

/** Whether a card is the owner's one card for an initiative (a module review): it offers Publicar beside the answer. */
export const esFinal = (d: { kind: string; final?: FinalCard | null; state?: unknown }): boolean => d.kind === "question" && !!d.final && !d.state;

/** PLA-349: the final card with photos is taller than the view (at 1440x800 its answer sat below the fold): its
 *  options and buttons stay at the foot of the view. A card without photos is short and keeps them in place. */
// PLA-I109-3: photos of the change from any step.
export const pieFijo = (d: { kind: string; final?: FinalCard | null; state?: unknown; fotos?: { pasos?: readonly { fotos?: readonly unknown[] }[] } | null }): boolean =>
  esFinal(d) && !!d.fotos?.pasos?.some((p) => !!p.fotos?.length);

/** The index (1-based) of «Se ve bien» among a module review's options: the first one, as the server asks it. */
export const OK_OPTION = 1;

/** A step's holds for its page: the newest, what it is called, and how many came before. null: it never stopped. */
export function holdView(holds: readonly AcceptHold[] | null | undefined, fmt: (iso: string) => string, landed: boolean): { cap: string; reason: string; at: string; more: string | null } | null {
  const [last, ...rest] = holds ?? [];
  if (!last) return null;
  // A wait that ended (the step went in) is no longer news; a real hold stays as the record of why he was asked.
  if (last.waits && landed) return null;
  return { cap: last.waits ? w().holdWaits : w().holdCap, reason: last.reason, at: w().holdAt(fmt(last.at)), more: rest.length ? w().holdMore(rest.length) : null };
}
