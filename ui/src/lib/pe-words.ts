// The words the night pages inside a project add (components/corriente/pe-parts.tsx): a read that failed said as a
// title and a line under it, the way the canvas «Dentro de un proyecto» draws its states. No "@/" imports.
import { defineWords } from "./i18n.js";

export const PE_WORDS = defineWords({
  es: {
    readTitle: (what: string) => `No se pudo leer ${what}.`,
    asleep: "Si la máquina está dormida, intenta al despertar.",
  },
  en: {
    readTitle: (what: string) => `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be read.`,
    asleep: "If the machine is asleep, try when it wakes.",
  },
});
