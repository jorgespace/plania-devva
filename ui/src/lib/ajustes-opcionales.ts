// The project's optional settings: the five items of the readiness list that never stop a run (how the app starts,
// QA's tests, the three context notes) but each spare the team a guess. They live in the project, not in the
// first-delivery wizard: a checklist at the top of Ajustes (components/corriente/ajustes-opcionales.tsx) and a count on
// the Ajustes door (strip.tsx). Each item says what it is, what happens without it, and how to set it; it ticks itself
// once the readiness list reads it ready. Pure and tested without a browser (test/ajustes-opcionales.test.ts).
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { LISTO_AJUSTE, type ListoItem } from "./listo.js";

type Texto = { titulo: string; que: string; como: string };

export const AJUSTES_OPCIONALES_WORDS = defineWords({
  es: {
    titulo: "Para que el equipo trabaje mejor",
    intro: "Nada de esto impide trabajar: cada uno le ahorra al equipo adivinar algo. Se marca solo en cuanto está.",
    porHacer: (n: number) => `${n} por hacer`,
    hechos: (n: number, total: number) => `${n} de ${total} hechos`,
    // The count with its number apart (set bold), the rest of the sentence after it.
    hechosResto: (total: number) => `de ${total} hechos`,
    hecho: "Hecho",
    ir: "Ir a la sección",
    // Ajustes redesign: the link names the section it opens (canvas board Main).
    irA: (seccion: string) => `Ir a «${seccion}» ›`,
    ocultar: "Ocultar",
    mostrar: (n: number) => (n === 1 ? "Ver el ajuste que falta" : `Ver los ${n} ajustes que faltan`),
    items: {
      capture: {
        titulo: "Cómo abrir la app para las fotos",
        que: "El comando con el que Plania abre una copia de tu app para probar cada entrega y tomarle fotos de pantalla. No es «Iniciar proyecto». Sin él, las entregas llegan sin fotos.",
        como: "Escríbelo en «Cómo arranca la app», o deja que Plania lo adivine con «Configurar su app» en Máquinas.",
      },
      verify: {
        titulo: "Pruebas de QA",
        que: "Los comandos que QA corre, como los tests: en cada paso o al cerrar la iniciativa. Sin ellos, QA te entrega sin probar nada.",
        como: "Escríbelos en «Lo que QA comprueba», uno por línea.",
      },
      "context.glossary": {
        titulo: "Glosario del proyecto",
        que: "Una nota con las palabras propias del proyecto y qué significan. El equipo la lee antes de cada tarea; sin ella, las aprende leyendo el código.",
        como: "En «Docs del proyecto», abre «Glosario», llena su plantilla y pulsa «Guardar».",
      },
      "context.commands": {
        titulo: "Nota de comandos",
        que: "Cómo instalar, correr y probar el proyecto. El equipo la lee antes de cada tarea; sin ella, adivina esos comandos.",
        como: "En «Docs del proyecto», abre «Comandos», llena su plantilla y pulsa «Guardar».",
      },
      "context.map": {
        titulo: "Mapa del código",
        que: "Dónde está cada cosa en el código. El equipo lo lee antes de cada tarea; sin él, busca por todo el código cada vez.",
        como: "En «Docs del proyecto», abre «Mapa», llena su plantilla y pulsa «Guardar».",
      },
    } as Record<string, Texto>,
  },
  en: {
    titulo: "So the team works better",
    intro: "None of this stops work: each one spares the team a guess. It ticks itself as soon as it is there.",
    porHacer: (n: number) => `${n} to do`,
    hechos: (n: number, total: number) => `${n} of ${total} done`,
    hechosResto: (total: number) => `of ${total} done`,
    hecho: "Done",
    ir: "Go to the section",
    irA: (seccion: string) => `Go to «${seccion}» ›`,
    ocultar: "Hide",
    mostrar: (n: number) => (n === 1 ? "See the setting left" : `See the ${n} settings left`),
    items: {
      capture: {
        titulo: "How to open the app for pictures",
        que: "The command Plania uses to open a copy of your app to test each delivery and take screenshots. It is not «Start project». Without it, deliveries arrive with no pictures.",
        como: "Write it in «How the app starts», or let Plania guess it with «Set up its app» in Machines.",
      },
      verify: {
        titulo: "QA's tests",
        que: "The commands QA runs on each delivery, such as the tests. Without them, QA delivers to you without testing anything.",
        como: "Write them in «What QA checks», one per line.",
      },
      "context.glossary": {
        titulo: "Project glossary",
        que: "A note with the project's own words and what they mean. The team reads it before each task; without it, they learn them by reading the code.",
        como: "In «Project docs», open «Glossary», fill in its template and press «Save».",
      },
      "context.commands": {
        titulo: "Commands note",
        que: "How to install, run and test the project. The team reads it before each task; without it, they guess those commands.",
        como: "In «Project docs», open «Commands», fill in its template and press «Save».",
      },
      "context.map": {
        titulo: "Code map",
        que: "Where everything is in the code. The team reads it before each task; without it, they search the whole code every time.",
        como: "In «Project docs», open «Map», fill in its template and press «Save».",
      },
    },
  },
});

export const ajustesOpcionalesWords = (language: Language = getLanguage()) => words(AJUSTES_OPCIONALES_WORDS, language);

/** The optional items, in Ajustes' order. */
export const OPCIONALES = Object.keys(LISTO_AJUSTE);

export type Opcional = Texto & { id: string; hecho: boolean; sec: string };

/** The project's optional items as the readiness list reads them: each with its words, its Ajustes section and whether
 *  it is done. An item the list does not send, or sends as not needed, is left out. */
export function opcionalesDe(items: ListoItem[], language: Language = getLanguage()): Opcional[] {
  const w = ajustesOpcionalesWords(language);
  return OPCIONALES.flatMap((id) => {
    const i = items.find((x) => x.id === id);
    if (!i || i.state === "not_needed" || !w.items[id]) return [];
    return [{ id, ...w.items[id]!, hecho: i.state === "ready", sec: LISTO_AJUSTE[id]! }];
  });
}

/** How many are left: the Ajustes door's count, and the wizard's one line. */
export const porHacer = (o: Opcional[]): number => o.filter((x) => !x.hecho).length;
