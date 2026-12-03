// PLA-I82-15 (guided test 4): Pedir took 8 to 20 s with only «Enviando…» on the button. The box now clears at once
// and the status line says the request is on its way; the answer replaces it when it arrives. A failed send puts the
// words back, unless the owner already typed something new. Pure; components/corriente/pedir.tsx holds the state.
import { ideaName } from "./nombre.js";
import { getLanguage, words, type Language } from "./i18n.js";
import { PEDIR } from "./pedir-words.js";

/** The status line shown the moment Pedir is pressed. */
export const onItsWayLine = (text: string, question: boolean, language: Language = getLanguage()): string => {
  const name = ideaName(text);
  // ideaName drops the closing mark; a Spanish question keeps both of its own.
  return words(PEDIR, language).onItsWay(name.startsWith("\u00bf") && !/[?…]$/.test(name) ? `${name}?` : name, question);
};

/** What goes back in the box after a failed send: the sent words, unless the box holds new ones. */
export const restoreText = (sent: string, now: string): string => (now.trim() ? now : sent);
