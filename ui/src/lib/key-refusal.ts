// PLA-I92-11: what the owner reads when a service refuses a saved key, by its most likely cause (src/camino/key-health.ts
// reads it from the service's own error body). Before, every refusal said only «rechazó la llave guardada», and an
// expired 7-day Vercel token read like a key for the wrong team. Tested in test/i92-11-key-health.test.ts.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type RefusalCause = "expired" | "invalid" | "no_access";

export const KEY_REFUSAL_WORDS = defineWords({
  es: {
    expired: (s: string) => `La llave venció: ${s} ya no la acepta. Crea una nueva en ${s} y guárdala en Conexiones y llaves.`,
    invalid: (s: string) => `${s} ya no reconoce la llave guardada: venció o la borraron. Crea una nueva y guárdala en Conexiones y llaves.`,
    no_access: (s: string) => `La llave no tiene acceso al equipo de ${s} donde está este proyecto. Crea una con acceso a ese equipo y guárdala en Conexiones y llaves.`,
    generic: (s: string) => `${s} rechazó la llave guardada: no es que no tengas proyectos. Cámbiala en Conexiones y llaves.`,
  },
  en: {
    expired: (s: string) => `The key expired: ${s} no longer accepts it. Create a new one in ${s} and save it in Connections and keys.`,
    invalid: (s: string) => `${s} no longer knows the saved key: it expired or was deleted. Create a new one and save it in Connections and keys.`,
    no_access: (s: string) => `The key has no access to the ${s} team this project is in. Create one with access to that team and save it in Connections and keys.`,
    generic: (s: string) => `${s} refused the saved key: it is not that you have no projects. Change it in Connections and keys.`,
  },
});

export const isCause = (x: unknown): x is RefusalCause => x === "expired" || x === "invalid" || x === "no_access";

/** The plain line for a refused key: its cause when the service said, else the generic one. */
export function refusalLine(service: string, cause: RefusalCause | null | undefined, language: Language = getLanguage()): string {
  const w = words(KEY_REFUSAL_WORDS, language);
  return (cause ? w[cause] : w.generic)(service);
}
