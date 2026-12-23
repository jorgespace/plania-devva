// PLA-I2-10: a question card's words (the Bandeja), in both languages.
// No "@/" imports: the server and node tests import wording modules directly.
import { defineWords } from "./i18n.js";

export const RESUME = defineWords({
  es: {
    otherAnswer: "Otra respuesta",
    answer: "Responder",
    decisionPlaceholder: "Si esto decide algo, una línea para el registro de decisiones (opcional)",
    decision: "Decisión",
  },
  en: {
    otherAnswer: "Another answer",
    answer: "Answer",
    decisionPlaceholder: "If this decides something, one line for the decision log (optional)",
    decision: "Decision",
  },
});
