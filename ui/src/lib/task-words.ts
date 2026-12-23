// PLA-I2-10: a ticket's words, in both languages: a check's waiver in La ficha, the Hecho form and the readiness
// list's mark. Status names (In review, Done…) are the server's values and stay as they are.
// No "@/" imports: the server and node tests import wording modules directly.
import { defineWords } from "./i18n.js";

export const TASK = defineWords({
  es: {
    cancel: "Cancelar",
    note: "Nota",
    // a check's waiver (ficha-suelto)
    checkWaived: (n: number) => `Punto ${n} eximido`,
    waiveFailed: "No se pudo eximir el punto.",
    waiveLink: "eximir",
    waivePlaceholder: "Por qué no hace falta",
    waiveReason: "Razón",
    waive: "Eximir",
    // hecho
    markedDone: "Marcado como hecho",
    saveFailed: "No se pudo guardar.",
    notePlaceholder: "Nota (opcional)",
    done: "Hecho",
    // listo
    blocksStart: "impide arrancar",
  },
  en: {
    cancel: "Cancel",
    note: "Note",
    checkWaived: (n: number) => `Point ${n} waived`,
    waiveFailed: "Could not waive the point.",
    waiveLink: "waive",
    waivePlaceholder: "Why it is not needed",
    waiveReason: "Reason",
    waive: "Waive",
    markedDone: "Marked as done",
    saveFailed: "Could not save.",
    notePlaceholder: "Note (optional)",
    done: "Done",
    blocksStart: "blocks the start",
  },
});
