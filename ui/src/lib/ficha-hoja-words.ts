// PLA-I117-4: the words of the idea's page as the canvas «La idea en una hoja: una cosa a la vez» draws it
// (ui/src/components/corriente/ficha-mesa.tsx): its left column, its top bar and the stop label on the turn card.
import { defineWords } from "./i18n.js";

export const FICHA_HOJA_WORDS = defineWords({
  es: {
    path: "Cómo llegó aquí",
    skipped: (name: string) => `${name} · no hizo falta`,
    notYet: "todavía no",
    redo: "Se rehace",
    ahead: "Si dices «Constrúyelo»",
    aheadLine: "Construcción · Publicado: sus pasos aparecen aquí",
    nobodyBuilds: "Nadie construye sin tu «Constrúyelo».",
    back: "Resumen",
    historial: "Historial",
    docs: "Docs",
    open: (name: string) => `Abrir ${name}`,
    frames: (n: number) => (n === 1 ? "1 marco" : `${n} marcos`),
  },
  en: {
    path: "How it got here",
    skipped: (name: string) => `${name} · not needed`,
    notYet: "not yet",
    redo: "Being redone",
    ahead: "If you say “Build it”",
    aheadLine: "Building · Published: its steps show up here",
    nobodyBuilds: "Nothing gets built without your «Build it».",
    back: "Summary",
    historial: "History",
    docs: "Docs",
    open: (name: string) => `Open ${name}`,
    frames: (n: number) => (n === 1 ? "1 frame" : `${n} frames`),
  },
});
