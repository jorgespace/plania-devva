// PLA-I90 (PLA-IDEA42): the words of a project's Panel drawn as orbits (lib/orbitas.ts and its parts), in both
// languages. Plain words for the owner: no ticket keys, no branch names, no agent names.
import { defineWords } from "./i18n.js";
import type { Estado, Frase, Ring } from "./orbitas";

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/** The header sentence in up to three parts: the main one, what waits on the owner (amber), what is stopped (red). */
export type FraseParts = { main: string; owner: string; stopped: string };

export const ORBITAS = defineWords({
  es: {
    aria: (title: string) => `Panel de ${title}: lo abierto, en órbita`,
    rings: { now: "Ahora", next: "Siguiente", idea: "Ideas" } as Record<Ring, string>,
    estados: { moving: "se mueve", owner: "te espera", stopped: "parado", queued: "en fila", idea: "idea", new: "nueva" } as Record<Estado, string>,
    frase: (f: Frase, title: string): FraseParts => ({
      main:
        f.main === "empty"
          ? "Nada en marcha"
          : f.main === "paused"
            ? `${title} está en pausa`
            : f.main === "still"
              ? "Nada se mueve ahora"
              : `${f.moving} en marcha`,
      owner: f.main === "empty" || f.owner === 0 ? "" : ` · ${f.owner} ${f.owner === 1 ? "te espera" : "te esperan"}`,
      stopped: f.main === "empty" || f.main === "paused" || f.stopped === 0 ? "" : ` · ${n(f.stopped, "parado", "parados")}`,
    }),
    sub: { moving: "Más cerca del centro, más cerca de salir.", still: "Más cerca del centro, más cerca de salir.", paused: "Nada arranca hasta que reanudes. Lo que te espera sigue aquí.", empty: "Pide algo abajo: aparece en el anillo de fuera y viaja hacia el centro." } as Record<Frase["main"], string>,
    // The core counts what moves; paused, that is none, and the sentence says why.
    core: (_paused: boolean): string => "en curso",
    coreToca: (k: number): string => (k === 1 ? "te espera" : "te esperan"),
    coreMoving: (k: number) => `${k} en curso`,
    coreCalm: "en curso",
    corePaused: "En pausa",
    corePausedSub: "Lo tuyo sigue aquí",
    coreEmpty: "Nada en curso",
    coreEmptySub: "Pide algo abajo",
    // PLA-I82-1: work held by the machine, not by the project.
    // PLA-I92-6: swap or pressure, the machine is overloaded and starts nothing new.
    machine: (k: number, short: "memory" | "disk" | "swap" | "pressure" | null) =>
      `${k === 1 ? "Una cosa espera" : `${k} cosas esperan`} a la máquina, no al proyecto: ${short === "disk" ? "le queda poco disco libre" : short === "memory" ? "le queda poca memoria libre" : short === "swap" || short === "pressure" ? "va lenta, con la memoria al límite" : "le falta memoria o disco libre"}.`,
    stoppedFor: (days: number) => (days < 1 ? "parado hoy" : `parado ${days} d`),
    steps: (done: number, total: number) => `${done} de ${total}`,
    allDone: "listo",
    // PLA-I116-1: every step landed but it is not in the release: what it waits for, never «listo · en fila».
    landed: { toPublish: "por publicar", published: "publicada · por cerrar" },
    pausedState: "en pausa",
    more: (k: number) => `${k} más`,
    system: "Lo abierto del proyecto en tres anillos: más cerca del centro, más cerca de salir",
    glyph: (title: string, state: string) => `${title}, ${state}`,
    legendName: "Cómo leer el panel",
    legendWhere: "Dónde está",
    legendHow: "Cómo está",
    legendRings: { now: "se construye o espera tu visto bueno", next: "tiene plan y espera su turno", idea: "todavía se piensa" } as Record<Ring, string>,
    legendCloser: "Más cerca del centro, más cerca de salir.",
    legendStates: { owner: "Te espera: ábrelo desde el centro", moving: "Alguien lo trabaja ahora", stopped: "Parado: nadie lo mueve", queued: "En fila", idea: "Idea", new: "Nueva: la acabas de pedir" } as Record<Estado, string>,
    legendEdge: "El borde son sus pasos; el blanco es el de ahora.",
    toca: (k: number) => `Te toca · ${k}`,
    tocaMore: (k: number) => `Ver ${k} más`,
    since: (when: string) => `desde ${when}`,
    moved: (when: string) => `Se movió ${when}`,
    open: "Abrir ficha",
    ofSteps: (done: number, total: number) => `${done} de ${total}`,
    stepsTitle: "Pasos",
    waiting: (k: number) => `${k} esperando`,
    stepNow: "Ahora",
    stepNext: "Luego",
    howTo: "Cómo leerlo",
    folded: "Agrupadas para que el anillo se lea",
    clusterTitle: (ring: Ring, k: number): string => (ring === "idea" ? `${k} ideas más` : ring === "next" ? `${k} más en Siguiente` : `${k} más en Ahora`),
    tocaPill: "Te toca",
    tocaPillAria: (k: number) => `${k === 1 ? "Una cosa te espera" : `${k} cosas te esperan`}: ver cuáles`,
    tocaEmpty: "Nada te espera ahora.",
    backToca: (k: number) => `Te toca · ${k}`,
    close: "Cerrar",
    zoomIn: "Acercar",
    zoomOut: "Alejar",
    zoomFit: "Ver todo",
    zoomHint: "También: la rueda del ratón o pellizca; arrastra para moverte",
    nothingSel: "Toca un punto para ver qué es y cómo va.",
  },
  en: {
    aria: (title: string) => `${title} panel: what is open, in orbit`,
    rings: { now: "Now", next: "Next", idea: "Ideas" } as Record<Ring, string>,
    estados: { moving: "moving", owner: "waiting on you", stopped: "stopped", queued: "queued", idea: "idea", new: "new" } as Record<Estado, string>,
    frase: (f: Frase, title: string): FraseParts => ({
      main:
        f.main === "empty"
          ? "Nothing under way"
          : f.main === "paused"
            ? `${title} is paused`
            : f.main === "still"
              ? "Nothing is moving now"
              : `${f.moving} under way`,
      owner: f.main === "empty" || f.owner === 0 ? "" : ` · ${f.owner} waiting on you`,
      stopped: f.main === "empty" || f.main === "paused" || f.stopped === 0 ? "" : ` · ${f.stopped} stopped`,
    }),
    sub: { moving: "Closer to the centre, closer to going out.", still: "Closer to the centre, closer to going out.", paused: "Nothing starts until you resume. What waits on you stays here.", empty: "Ask for something below: it appears on the outer ring and travels to the centre." } as Record<Frase["main"], string>,
    core: (_paused: boolean) => "under way",
    coreToca: (_k: number) => "waiting on you",
    coreMoving: (k: number) => `${k} under way`,
    coreCalm: "under way",
    corePaused: "Paused",
    corePausedSub: "Your items stay here",
    coreEmpty: "Nothing under way",
    coreEmptySub: "Ask for something below",
    machine: (k: number, short: "memory" | "disk" | "swap" | "pressure" | null) =>
      `${k === 1 ? "One thing waits" : `${k} things wait`} for the machine, not the project: ${short === "disk" ? "it is low on free disk" : short === "memory" ? "it is low on free memory" : short === "swap" || short === "pressure" ? "it is slow, with memory at its limit" : "it is low on free memory or disk"}.`,
    stoppedFor: (days: number) => (days < 1 ? "stopped today" : `stopped ${days} d`),
    steps: (done: number, total: number) => `${done} of ${total}`,
    allDone: "done",
    landed: { toPublish: "to publish", published: "published · to close" },
    pausedState: "paused",
    more: (k: number) => `${k} more`,
    system: "What is open in the project, on three rings: closer to the centre, closer to going out",
    glyph: (title: string, state: string) => `${title}, ${state}`,
    legendName: "How to read the panel",
    legendWhere: "Where it is",
    legendHow: "How it is",
    legendRings: { now: "being built or waiting for your approval", next: "has a plan and waits its turn", idea: "still being thought" } as Record<Ring, string>,
    legendCloser: "Closer to the centre, closer to going out.",
    legendStates: { owner: "Waiting on you: open it from the centre", moving: "Someone works on it now", stopped: "Stopped: nobody moves it", queued: "Queued", idea: "Idea", new: "New: you just asked for it" } as Record<Estado, string>,
    legendEdge: "The edge is its steps; the white one is now.",
    toca: (k: number) => `Your turn · ${k}`,
    tocaMore: (k: number) => `See ${k} more`,
    since: (when: string) => `since ${when}`,
    moved: (when: string) => `Moved ${when}`,
    open: "Open",
    ofSteps: (done: number, total: number) => `${done} of ${total}`,
    stepsTitle: "Steps",
    waiting: (k: number) => `${k} waiting`,
    stepNow: "Now",
    stepNext: "Next",
    howTo: "How to read it",
    folded: "Grouped so the ring stays readable",
    clusterTitle: (ring: Ring, k: number): string => (ring === "idea" ? `${k} more ideas` : ring === "next" ? `${k} more in Next` : `${k} more in Now`),
    tocaPill: "Your turn",
    tocaPillAria: (k: number) => `${k === 1 ? "One thing waits" : `${k} things wait`} on you: see which`,
    tocaEmpty: "Nothing waits on you now.",
    backToca: (k: number) => `Your turn · ${k}`,
    close: "Close",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    zoomFit: "See all",
    zoomHint: "Also: the mouse wheel or a pinch; drag to move around",
    nothingSel: "Pick a dot to see what it is and how it goes.",
  },
});
