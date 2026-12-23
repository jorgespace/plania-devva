// PLA-I111-5: «Lo que alcanza», on a step's page: the app's parts the step reaches, as named tiles with their words,
// never a strip of dots. Pure; test/i111-5-alcance.test.ts reads it with node. No "@/" imports.
//
// The facts come from the app's map (PLA-I111-4: screensReached(db, projectId, files) over PLA-I110's map): for each
// part of the app (a group of screens, «Agenda», «Clientas»), how many screens it has, how many the step's files
// change, whether the step's muestra shows it, and whether a shared file the step touches may change it. Until the
// server sends `alcance` on the step's read, nothing is drawn.
import { defineWords, words } from "./i18n.js";

export type AlcancePart = { name: string; screens: number; changed: number; shown?: boolean; maybe?: boolean };
export type Alcance = { parts: AlcancePart[] };
export type AlcanceState = "cambia" | "puede" | "muestra" | "sin_tocar";
export type AlcanceTile = { name: string; state: AlcanceState; words: string; tip: string };
export type AlcanceView = { title: string; line: string; tiles: AlcanceTile[] };

export const LO_QUE_ALCANZA_WORDS = defineWords({
  es: {
    title: "Lo que alcanza",
    cambia: (n: number, of: number) => `cambia ${n} de ${of}`,
    muestra: "muestra · igual",
    puede: "puede cambiar",
    sinTocar: "sin tocar",
    tip: {
      cambia: (name: string, n: number, of: number) => `El paso cambia ${n === 1 ? "una pantalla" : `${n} pantallas`} de las ${of} de «${name}».`,
      muestra: (name: string) => `Las fotos del paso enseñan «${name}», pero el paso no la cambia.`,
      puede: (name: string) => `El paso toca algo que «${name}» comparte: puede verse distinta aunque no sea su objetivo.`,
      sinTocar: (name: string) => `El paso no toca «${name}».`,
    },
    // The kind of step, in one line over the tiles (boards PasoInterno, PasoVisible, PasoBase).
    interno: "No alcanza ninguna pantalla: cambia lo que no se ve.",
    visible: (n: number) => (n === 1 ? "Cambia una parte de la app; el resto queda igual." : `Cambia ${n} partes de la app; el resto queda igual.`),
    base: (n: number) => (n === 1 ? "Toca algo compartido: una parte puede cambiar sin ser su objetivo." : `Toca algo compartido: ${n} partes pueden cambiar sin ser su objetivo.`),
  },
  en: {
    title: "What it reaches",
    cambia: (n: number, of: number) => `changes ${n} of ${of}`,
    muestra: "shown · unchanged",
    puede: "may change",
    sinTocar: "untouched",
    tip: {
      cambia: (name: string, n: number, of: number) => `The step changes ${n === 1 ? "one screen" : `${n} screens`} of the ${of} in «${name}».`,
      muestra: (name: string) => `The step's photos show «${name}», but the step does not change it.`,
      puede: (name: string) => `The step touches something «${name}» shares: it may look different although it is not the aim.`,
      sinTocar: (name: string) => `The step does not touch «${name}».`,
    },
    interno: "It reaches no screen: it changes what you do not see.",
    visible: (n: number) => (n === 1 ? "It changes one part of the app; the rest stays the same." : `It changes ${n} parts of the app; the rest stays the same.`),
    base: (n: number) => (n === 1 ? "It touches something shared: one part may change without being the aim." : `It touches something shared: ${n} parts may change without being the aim.`),
  },
});

const ORDER: Record<AlcanceState, number> = { cambia: 0, puede: 1, muestra: 2, sin_tocar: 3 };

function stateOf(p: AlcancePart): AlcanceState {
  if (p.changed > 0) return "cambia";
  if (p.maybe) return "puede";
  if (p.shown) return "muestra";
  return "sin_tocar";
}

/** The tiles, what the step changes first, and the one line over them. null: no map read for this step. */
export function alcanceView(a: Alcance | null | undefined): AlcanceView | null {
  if (!a?.parts?.length) return null;
  const w = words(LO_QUE_ALCANZA_WORDS);
  const tiles = a.parts
    .map((p, i) => ({ p, i, state: stateOf(p) }))
    .sort((x, y) => ORDER[x.state] - ORDER[y.state] || x.i - y.i)
    .map(({ p, state }): AlcanceTile => {
      const of = Math.max(p.screens, p.changed);
      if (state === "cambia") return { name: p.name, state, words: w.cambia(p.changed, of), tip: w.tip.cambia(p.name, p.changed, of) };
      if (state === "puede") return { name: p.name, state, words: w.puede, tip: w.tip.puede(p.name) };
      if (state === "muestra") return { name: p.name, state, words: w.muestra, tip: w.tip.muestra(p.name) };
      return { name: p.name, state, words: w.sinTocar, tip: w.tip.sinTocar(p.name) };
    });
  const n = (s: AlcanceState) => tiles.filter((t) => t.state === s).length;
  const line = n("cambia") ? w.visible(n("cambia")) : n("puede") ? w.base(n("puede")) : w.interno;
  return { title: w.title, line, tiles };
}
