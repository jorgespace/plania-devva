// PLA-I3-9 (Tu uso es la ley): the words the owner reads about his walks through a change's preview, and the plain line
// each recorded step becomes. Pure: the server renders a walk-made scenario's steps with stepLine (src/world/walks.ts)
// and a later screen page uses the rest. Its only import is lib/i18n.ts, so tests load it directly.
//
// A step is intent, never coordinates: what was acted on, by its role and its visible name or label. A field marked
// secret (a password, a one-time code, a card) carries no text: only that it was filled.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type WalkAction = "open" | "click" | "type" | "choose" | "check" | "uncheck" | "see";
export type WalkStep = { action: WalkAction | string; role?: string; name?: string; text?: string; secret?: true; path?: string };
/** Where a behaviour stands, as list_behaviours and the owner's route say it (src/world/records.ts). */
export type WalkBehaviourStatus = "waiting_owner" | "waiting_scenarios" | "unproven" | "failing" | "not_proof" | "proven" | "needs_review" | "retired";

const q = (s: string | undefined) => `"${(s ?? "").trim()}"`;

export const WALK_WORDS = defineWords({
  es: {
    okButton: "Así está bien",
    okHint: "Guarda tu recorrido como la prueba de este comportamiento. Reemplaza las que escribió el verificador; esas quedan en el historial.",
    recording: "Grabando tu recorrido",
    recordingHint: "Usa la vista previa como siempre. Se guarda qué pulsas, qué escribes y qué aparece; nunca lo que escribes en una contraseña, un código o una tarjeta.",
    discard: "Descartar el recorrido",
    empty: "Todavía no hiciste nada en la vista previa",
    noSession: "Abre la vista previa desde Plania",
    noPreview: "La vista previa no responde",
    previewOff: "Enciende la copia de la entrega de este cambio para recorrerla",
    needsReview: "sin revisar",
    needsReviewHint: (n: number) => `El verificador no encontró el paso ${n} en la versión nueva. No cuenta como aprobado hasta que lo revise.`,
    superseded: "reemplazado por tu recorrido",
    fromWalk: "tu recorrido",
    repaired: (n: number, before: string, after: string) => `Paso ${n} reparado: antes «${before}», ahora «${after}»`,
    repairedBy: (who: string, when: string) => `por ${who}, ${when}`,
    stripped: (n: number) => `${n} ${n === 1 ? "dato no se guardó" : "datos no se guardaron"} (contraseñas, códigos o tarjetas)`,
    status: {
      waiting_owner: "espera tu aprobación",
      waiting_scenarios: "sin prueba todavía",
      unproven: "sin comprobar",
      failing: "falla",
      not_proof: "no prueba nada: ya pasaba antes",
      proven: "comprobado",
      needs_review: "sin revisar",
      retired: "retirado",
    } satisfies Record<WalkBehaviourStatus, string>,
    roles: { button: "el botón", link: "el enlace", tab: "la pestaña", menuitem: "la opción", option: "la opción", switch: "el interruptor", checkbox: "la casilla", radio: "la opción" } as Record<string, string>,
    open: (path: string) => `abre la página ${path}`,
    click: (role: string, name: string) => `pulsa ${role ? `${role} ` : ""}${name}`,
    type: (name: string, text: string) => `escribe ${text} en ${name}`,
    fillSecret: (name: string) => `rellena ${name} (lo escrito no se guarda)`,
    choose: (name: string, text: string) => `elige ${text} en ${name}`,
    check: (name: string) => `marca ${name}`,
    uncheck: (name: string) => `desmarca ${name}`,
    see: (text: string) => `aparece ${text}`,
  },
  en: {
    okButton: "This is right",
    okHint: "Saves your walk as the test of this behaviour. It replaces the ones the verifier wrote; those stay in the history.",
    recording: "Recording your walk",
    recordingHint: "Use the preview as usual. What you press, type and see is kept; never what you type in a password, a code or a card.",
    discard: "Discard the walk",
    empty: "You have not done anything in the preview yet",
    noSession: "Open the preview from Plania",
    noPreview: "The preview does not answer",
    previewOff: "Turn on this change's delivery copy to walk through it",
    needsReview: "needs review",
    needsReviewHint: (n: number) => `The verifier could not find step ${n} on the new version. It does not count as passing until it is reviewed.`,
    superseded: "replaced by your walk",
    fromWalk: "your walk",
    repaired: (n: number, before: string, after: string) => `Step ${n} repaired: before «${before}», now «${after}»`,
    repairedBy: (who: string, when: string) => `by ${who}, ${when}`,
    stripped: (n: number) => `${n} ${n === 1 ? "value was" : "values were"} not kept (passwords, codes or cards)`,
    status: {
      waiting_owner: "waits for your approval",
      waiting_scenarios: "no test yet",
      unproven: "not checked",
      failing: "fails",
      not_proof: "proves nothing: it already passed before",
      proven: "checked",
      needs_review: "needs review",
      retired: "retired",
    } satisfies Record<WalkBehaviourStatus, string>,
    roles: { button: "the button", link: "the link", tab: "the tab", menuitem: "the option", option: "the option", switch: "the switch", checkbox: "the box", radio: "the option" } as Record<string, string>,
    open: (path: string) => `opens the page ${path}`,
    click: (role: string, name: string) => `presses ${role ? `${role} ` : ""}${name}`,
    type: (name: string, text: string) => `types ${text} in ${name}`,
    fillSecret: (name: string) => `fills ${name} (what was typed is not kept)`,
    choose: (name: string, text: string) => `picks ${text} in ${name}`,
    check: (name: string) => `ticks ${name}`,
    uncheck: (name: string) => `unticks ${name}`,
    see: (text: string) => `${text} appears`,
  },
});

export const walkWords = (language: Language = getLanguage()) => words(WALK_WORDS, language);

/** One step as a plain line («pulsa el botón "Guardar"»). Never a coordinate; a secret field never shows text. */
export function stepLine(s: WalkStep, language: Language = "es"): string {
  const w = words(WALK_WORDS, language);
  switch (s.action) {
    case "open":
      return w.open(s.path ?? "/");
    case "click":
      return w.click(w.roles[s.role ?? ""] ?? "", q(s.name));
    case "type":
      return s.secret ? w.fillSecret(q(s.name)) : w.type(q(s.name), q(s.text));
    case "choose":
      return w.choose(q(s.name), q(s.text));
    case "check":
      return w.check(q(s.name));
    case "uncheck":
      return w.uncheck(q(s.name));
    case "see":
      return w.see(q(s.text ?? s.name));
    default:
      return q(s.name ?? s.text);
  }
}

/** A behaviour's status in the owner's words; «sin revisar» for a walk a verifier could not replay. */
export const statusWords = (status: WalkBehaviourStatus, language: Language = getLanguage()): string => words(WALK_WORDS, language).status[status] ?? status;

/** A repair as the owner reads it: the step's number (from 1), and the line before and after. */
export const repairLine = (r: { step: number; before: WalkStep; after: WalkStep }, language: Language = getLanguage()): string =>
  words(WALK_WORDS, language).repaired(r.step + 1, stepLine(r.before, language), stepLine(r.after, language));
