// PLA-I102-5: the words of «Llegando», the live block on an idea's sheet while a stage runs, and of the findings each
// stop keeps after its delivery (components/corriente/ficha-mesa-llegando.tsx).
import { defineWords } from "./i18n.js";

export const FICHA_LLEGANDO_WORDS = defineWords({
  es: {
    label: "Llegando",
    thePo: "El PO",
    working: (who: string) => `${who} trabaja`,
    since: (at: string) => `desde ${at}`,
    usual: (dur: string) => `suele tardar ${dur}`,
    usualLine: (who: string, dur: string) => `${who} suele tardar ${dur}`,
    lessThanMin: "menos de un minuto",
    minutes: (n: number) => (n === 1 ? "un minuto" : `unos ${n} min`),
    hours: (n: number) => (n === 1 ? "una hora" : `unas ${n} h`),
    count: (n: number) => (n === 1 ? "1 hallazgo" : `${n} hallazgos`),
    searching: "Buscando:",
    none: "Todavía sin hallazgos: lo que encuentre aparece aquí.",
    more: (n: number) => `y ${n} más`,
    kept: "Lo que fue encontrando",
    by: (who: string, at: string) => `${who} · ${at}`,
    // PLA-350: the first step could not be built ahead of the build order.
    aheadFailed: (why: string, tries: number) =>
      `No se pudo adelantar el primer paso: ${why}. ${tries > 1 ? `Plania lo intentó ${tries} veces y ya no lo intenta más. ` : ""}No se pierde nada: el equipo lo construye cuando digas «Constrúyelo».`,
    aheadFailedWhy: "algo falló mientras preparaba el trabajo",
  },
  en: {
    label: "Arriving",
    thePo: "The PO",
    working: (who: string) => `${who} is working`,
    since: (at: string) => `since ${at}`,
    usual: (dur: string) => `usually takes ${dur}`,
    usualLine: (who: string, dur: string) => `${who} usually takes ${dur}`,
    lessThanMin: "under a minute",
    minutes: (n: number) => (n === 1 ? "a minute" : `about ${n} min`),
    hours: (n: number) => (n === 1 ? "an hour" : `about ${n} h`),
    count: (n: number) => (n === 1 ? "1 finding" : `${n} findings`),
    searching: "Looking at:",
    none: "No findings yet: what it finds shows up here.",
    more: (n: number) => `and ${n} more`,
    kept: "What it found along the way",
    by: (who: string, at: string) => `${who} · ${at}`,
    aheadFailed: (why: string, tries: number) =>
      `The first step could not be built ahead: ${why}. ${tries > 1 ? `Plania tried ${tries} times and has stopped trying. ` : ""}Nothing is lost: the team builds it when you say “Build it”.`,
    aheadFailedWhy: "something failed while the work was being prepared",
  },
});
