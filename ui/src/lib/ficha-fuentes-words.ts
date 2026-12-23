// PLA-I102-3 (PLA-IDEA46): the words of «De dónde sale», the sources column of the idea's desk
// (ui/src/components/corriente/ficha-mesa-fuentes.tsx).
import { defineWords } from "./i18n.js";

export const FICHA_FUENTES_WORDS = defineWords({
  es: {
    title: "De dónde sale",
    count: (n: number) => (n === 1 ? "1 fuente" : `${n} fuentes`),
    kinds: { pedido: "Tu pedido", app: "En la app", web: "Afuera", diseno: "Del diseño" } as Record<string, string>,
    secondhand: "de segunda mano",
    none: "Todavía nadie citó de dónde sale.",
    add: "+ Agregar una fuente",
    line: "Qué es",
    linePh: "Un artículo, una app que lo hace bien…",
    url: "Enlace (opcional)",
    save: "Agregar",
    cancel: "Cancelar",
    added: "Fuente agregada: Research y Artist la leerán.",
    cites: (ns: string) => `Fuentes ${ns}`,
    cite: (n: number, line: string) => `Fuente ${n}: ${line}`,
  },
  en: {
    title: "Where it comes from",
    count: (n: number) => (n === 1 ? "1 source" : `${n} sources`),
    kinds: { pedido: "Your request", app: "In the app", web: "Outside", diseno: "From the design" } as Record<string, string>,
    secondhand: "secondhand",
    none: "Nobody has cited where it comes from yet.",
    add: "+ Add a source",
    line: "What it is",
    linePh: "An article, an app that does it well…",
    url: "Link (optional)",
    save: "Add",
    cancel: "Cancel",
    added: "Source added: Research and Artist will read it.",
    cites: (ns: string) => `Sources ${ns}`,
    cite: (n: number, line: string) => `Source ${n}: ${line}`,
  },
});
