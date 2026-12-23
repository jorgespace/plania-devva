// PLA-I52-4: El Probador, the pure part: the words on the delivery card and what «Si aceptas» says.
// PLA-I109-3: the before-and-after viewer is gone; the card shows the builder's photos of the change
// (components/corriente/fotos-cambio.tsx). test/i52-probador-ui.test.ts feeds these plain objects.
import type { MiraFoto, ProbadorRead } from "./api";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

// PLA-I2-10: El Probador's words in both languages; probadorWords() follows the screen's language.
export const PROBADOR_ALL = defineWords({
  es: {
    card: {
      // An image file the delivery changes (an icon), shown as it was and as it is (PLA-127).
      antes: "Antes",
      despues: "Después",
      vivo: "Pruébala en vivo",
      encender: "Encender la copia",
      encendiendo: "Encendiendo la copia…",
    },
    ifAccepted: "Pasa a tu copia de prueba; lo publicado no cambia. A producción solo llega cuando tú lances. Se puede deshacer.",
    ifNot: (waiting: string) => `Si no: ${waiting} espera a esta.`,
  },
  en: {
    card: {
      antes: "Before",
      despues: "After",
      vivo: "Try it live",
      encender: "Turn on the copy",
      encendiendo: "Turning on the copy…",
    },
    ifAccepted: "It goes to your test copy; what is published does not change. It reaches production only when you release. It can be undone.",
    ifNot: (waiting: string) => `If not: ${waiting} waits for this one.`,
  },
});
export const probadorWords = (language: Language = getLanguage()) => words(PROBADOR_ALL, language).card;

/** PLA-I109-3: the photo a delivery's card shows: the builder's photo of its first view at desktop width, the current
 *  one first; null when it has none. */
export function shotOf(r: Pick<ProbadorRead, "mira"> | null | undefined): MiraFoto | null {
  const desk = (r?.mira ?? []).filter((m) => m.viewport === "desktop");
  return desk.find((m) => m.current) ?? desk[0] ?? null;
}
export const hasShots = (r: Pick<ProbadorRead, "mira"> | null | undefined): boolean => !!shotOf(r);

// What accepting does, in the owner's words. into: where an accepted delivery lands (the project's release from).
export function siAceptas(into: string | null, waiting: string | null, language: Language = getLanguage()): string[] {
  // PLA-42: the branch name (sandbox) stays off screen: it is «tu copia de prueba».
  void into;
  const w = words(PROBADOR_ALL, language);
  const out = [w.ifAccepted];
  if (waiting) out.push(w.ifNot(waiting));
  return out;
}
