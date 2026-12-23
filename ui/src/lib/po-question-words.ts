// PLA-362: the answer a team question gets when the owner answered the product owner's own question that stood in for
// it, in both languages. The asker reads it, and the owner sees it on the step's questions. No keys, no branch names.
// No "@/" imports: the server and node tests import wording modules directly.
import { defineWords } from "./i18n.js";

export const PO_QUESTION = defineWords({
  es: {
    /** The owner's answer, carried over from the product owner's question (quoted). */
    answeredVia: (answer: string, question: string) => `${answer}\n\n(El dueño lo respondió en la pregunta del PO: «${question}»)`,
  },
  en: {
    answeredVia: (answer: string, question: string) => `${answer}\n\n(The owner answered it in the PO's question: «${question}»)`,
  },
});
