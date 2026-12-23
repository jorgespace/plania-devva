// PLA-296, PLA-297: a question is answered where it lives. Inside a project, whatever waits on the owner opens in the
// ficha of the thing it hangs on (an idea, a request, an initiative, a step), never on the company's Te toca; a
// decision that hangs on nothing opens in the project's own decision view. One rule for every per-project link
// (Panel, Todo, the drawer, a step's bar) and one sentence for «what waits» (the initiative's bar and the step's).
// Pure: test/aqui.test.ts feeds it plain objects. No "@/" imports.
import type { Decision } from "./api.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { seatName } from "./corriente.js";

/** The key of the thing a decision hangs on: its ref, else the first ticket or idea it links. */
export function thingKeyOf(d: Pick<Decision, "ref" | "links">): string | null {
  if (d.ref && !/^https?:/i.test(d.ref)) return d.ref;
  return (d.links ?? []).find((l) => l.kind === "ticket" || l.kind === "idea")?.ref ?? null;
}

export type ThingVer = { kind: "idea" | "iniciativa" | "paso"; key: string };
/** Keys are the server's: PREFIX-IDEA<n> an idea (a request too), PREFIX-I<n> an initiative, anything else a step. */
export const verOfKey = (key: string): ThingVer => ({ kind: /-IDEA\d+$/i.test(key) ? "idea" : /-I\d+$/i.test(key) ? "iniciativa" : "paso", key });

export const isDelivery = (d: Pick<Decision, "kind">) => d.kind === "deliverable" || d.kind === "pr";

/** Where answering a decision opens inside its project: the ver of the address plus decision=<id> so the ficha shows
 *  that card first. A delivery keeps its Entrega (before/after, Aceptar, Así no); a release is Publicar's (null). */
export function answerAt(d: Pick<Decision, "id" | "kind" | "ref" | "links">): { ver: ThingVer | { kind: "entrega"; id: string }; extra: Record<string, string> } | null {
  if (d.kind === "release") return null;
  if (isDelivery(d)) return { ver: { kind: "entrega", id: d.id }, extra: {} };
  const key = thingKeyOf(d);
  return key ? { ver: verOfKey(key), extra: { decision: d.id } } : { ver: { kind: "entrega", id: d.id }, extra: {} };
}

const open = (d: Decision) => d.state === null && d.actions.length > 0 && !d.plan?.later_at;
const ORDER: Record<string, number> = { question: 0, proposal: 1, plan: 2, action: 3, step: 4, leccion: 5, deliverable: 6, pr: 6 };

/** An in-project address with decision=<id>, so the ficha it opens shows that card first. */
export function withDecision(href: string, id: string): string {
  const [path, query = ""] = href.split("?");
  const q = new URLSearchParams(query);
  q.set("decision", id);
  return `${path}?${q.toString()}`;
}

/** What waits on the owner on this thing, oldest first with questions before deliveries (a question blocks the work). */
export function waitingOn(key: string, decisions: Decision[]): Decision[] {
  return decisions
    .filter((d) => d.kind !== "release" && open(d) && thingKeyOf(d) === key)
    .sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9) || a.at.localeCompare(b.at));
}

/** The next decision of this project that waits, other than the one just shown. */
export function nextWaiting(slug: string, decisions: Decision[], except: string): Decision | null {
  return decisions.filter((d) => d.project === slug && d.id !== except && d.kind !== "release" && open(d)).sort((a, b) => a.at.localeCompare(b.at))[0] ?? null;
}

export const AQUI_WORDS = defineWords({
  es: {
    asks: (who: string, t: string) => `${who} te pregunta: «${t}».`,
    proposes: (who: string, t: string) => `${who} te propone opciones: «${t}».`,
    plan: (t: string) => `Su plan espera que lo apruebes: «${t}».`,
    action: (t: string) => `Te pide que hagas algo: «${t}».`,
    delivery: "Su entrega espera que la aceptes o la devuelvas.",
    other: (t: string) => `Espera tu decisión: «${t}».`,
    team: "El equipo",
    // The initiative's bar, naming its step.
    stepAsks: (n: number, title: string) => `El paso ${n}, «${title}», tiene algo para ti.`,
    stepDelivered: (n: number, title: string) => `El paso ${n}, «${title}», espera que lo aceptes.`,
    stepDecide: (n: number, title: string) => `El paso ${n}, «${title}», espera tu decisión.`,
    answerHere: "Ver y responder",
    waitsHere: (n: number) => (n === 1 ? "Te espera aquí" : `Te esperan aquí ${n}`),
    // The project's own decision view.
    back: "Volver",
    nextOne: "Lo siguiente que te espera",
    nothingElse: "Nada más te espera en este proyecto.",
    openThing: "Abrir de qué se trata",
    gone: "Esto ya no te espera.",
    // The initiative ficha's strip.
    answer: "Responder",
    hide: "Ocultar",
    more: (n: number) => `y ${n} más`,
  },
  en: {
    asks: (who: string, t: string) => `${who} asks you: «${t}».`,
    proposes: (who: string, t: string) => `${who} offers options: «${t}».`,
    plan: (t: string) => `Its plan waits for your approval: «${t}».`,
    action: (t: string) => `You are asked to do something: «${t}».`,
    delivery: "Its delivery waits for you to accept it or send it back.",
    other: (t: string) => `Waits for your decision: «${t}».`,
    team: "The team",
    stepAsks: (n: number, title: string) => `Step ${n}, «${title}», has something for you.`,
    stepDelivered: (n: number, title: string) => `Step ${n}, «${title}», waits for you to accept it.`,
    stepDecide: (n: number, title: string) => `Step ${n}, «${title}», waits for your decision.`,
    answerHere: "See and answer",
    waitsHere: (n: number) => (n === 1 ? "Waits for you here" : `${n} wait for you here`),
    back: "Back",
    nextOne: "The next thing waiting for you",
    nothingElse: "Nothing else waits for you in this project.",
    openThing: "Open what it is about",
    gone: "This no longer waits for you.",
    answer: "Answer",
    hide: "Hide",
    more: (n: number) => `and ${n} more`,
  },
});

const whoOf = (d: Pick<Decision, "asker">, language: Language) => {
  const r = d.asker?.role;
  return r ? seatName(r === "po" ? "product-owner" : r) : words(AQUI_WORDS, language).team;
};
const clip = (s: string, n = 90) => {
  const one = s.replace(/\s+/g, " ").trim().replace(/[.…]+$/, "");
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
};

/** The one sentence a bar says about what waits: the same for the initiative's bar and the step's. */
export function waitLine(d: Pick<Decision, "kind" | "title" | "asker">, language: Language = getLanguage(), whole = false): string {
  const w = words(AQUI_WORDS, language);
  // PLA-I106-3: whole, the title is not shortened (Resumen's «Te toca» reads the question in full).
  const t = whole ? clip(d.title, Infinity) : clip(d.title);
  if (d.kind === "question") return w.asks(whoOf(d, language), t);
  if (d.kind === "proposal") return w.proposes(whoOf(d, language), t);
  if (d.kind === "plan") return w.plan(t);
  if (d.kind === "action") return w.action(t);
  if (isDelivery(d)) return w.delivery;
  return w.other(t);
}

/** The initiative's bar about its step n: a question (or any other call) says so; only a delivery says «acéptalo». */
export function stepWaitLine(n: number, title: string, first: Pick<Decision, "kind"> | null, delivered: boolean, language: Language = getLanguage()): string {
  const w = words(AQUI_WORDS, language);
  if (first && !isDelivery(first)) return w.stepAsks(n, title);
  if (first || delivered) return w.stepDelivered(n, title);
  return w.stepDecide(n, title);
}
