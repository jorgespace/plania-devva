// PLA-I117-5: the words of the deck under the turn (ui/src/components/corriente/ficha-mesa-baraja.tsx). The lines of
// each card are Entendido's (decisiones-words.ts) and the old Supuestos tab's (ficha-cuadra-words.ts).
import { defineWords } from "./i18n.js";

export const FICHA_BARAJA_WORDS = defineWords({
  es: {
    title: "Lo que se dio por hecho",
    poDecided: (n: number) => (n === 1 ? "El PO decidió 1 cosa por ti" : `El PO decidió ${n} cosas por ti`),
    takenForGranted: "Lo que la idea da por hecho",
    ofN: (i: number, n: number) => `${i} de ${n}`,
    noCuadra: "No cuadra · las etapas responden distinto",
    first: "Revisa primero",
    confirmed: "✓ Confirmada",
    prev: "Anterior",
    next: "Siguiente",
    goTo: (i: number) => `Ir a la ${i}`,
    seeAll: (n: number) => `Ver las ${n}`,
    seeOne: "Una a la vez",
    foot: "La marcada se aplica si no la cambias; nada te espera.",
    applied: "se aplica",
    confirmedShort: "✓ confirmada",
    toCheck: "no cuadra",
  },
  en: {
    title: "What was taken for granted",
    poDecided: (n: number) => (n === 1 ? "The PO decided 1 thing for you" : `The PO decided ${n} things for you`),
    takenForGranted: "What the idea takes for granted",
    ofN: (i: number, n: number) => `${i} of ${n}`,
    noCuadra: "Doesn't add up · the stages answer differently",
    first: "Check first",
    confirmed: "✓ Confirmed",
    prev: "Previous",
    next: "Next",
    goTo: (i: number) => `Go to ${i}`,
    seeAll: (n: number) => `See all ${n}`,
    seeOne: "One at a time",
    foot: "The marked one applies unless you change it; nothing waits on you.",
    applied: "applies",
    confirmedShort: "✓ confirmed",
    toCheck: "doesn't add up",
  },
});
