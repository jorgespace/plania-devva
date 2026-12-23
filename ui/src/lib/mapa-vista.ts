// Mapa redesign (canvas «Todo, Mapa y Marca redesign», boards Mapa*): the map takes the whole screen and what was the
// side card goes in chips on top and in a floating drawer (a sheet on a phone). This file holds what the new screen
// decides and says, pure and tested without a browser (test/mapa-vista.test.ts): the chips' figures, which drawer is
// open, which parts stand out or fade when one is chosen, the photo pass's news as toned strips, the phone's split
// between the ring and the lists, and the words. What a part or a screen holds is lib/mapa-door.ts; where each part
// sits is lib/mapa-layout.ts.
import { barParts, homePart, mapaDoorWords, missingRoutes, partLinks, screenView, sinCamino, type MapaMap } from "./mapa-door.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import type { MapaFotos, MapaPlace } from "./mapa.js";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** A line with bold first words: [bold, rest]. */
const pair = (bold: string, rest: string): readonly [string, string] => [bold, rest];

export const MAPA_VISTA_WORDS = defineWords({
  es: {
    // The chips on top
    screensNoun: (n: number): string => (n === 1 ? "pantalla" : "pantallas"),
    partsNoun: (n: number): string => (n === 1 ? "parte" : "partes"),
    sinChip: (n: number) => `${n} sin camino`,
    fotosChip: (total: number) => `de ${total} con foto`,
    legendChip: "Cómo leerlo",
    chipsLabel: "El mapa en números",
    // The legend
    legendTitle: "Cómo leer el mapa",
    legendWhere: "Dónde está",
    legendSays: "Qué dice",
    legendCentre: pair("En el centro", ", la pantalla de inicio"),
    legendRing: pair("En el anillo", ", las pestañas de la barra de la app"),
    legendNext: pair("Junto a cada pestaña", ", lo que se abre desde ella"),
    legendCorners: pair("En las esquinas", ", lo que llega desde fuera y lo que usan pocos"),
    legendSize: "El tamaño es cuántas pantallas tiene",
    legendDots: "Cada punto del borde, una pantalla más",
    legendLines: "Las líneas, los enlaces entre partes",
    legendWeak: "Punteada, un solo enlace",
    legendNoPhoto: "La pantalla aún no tiene foto",
    legendSin: pair("Sin camino", ": ningún enlace ni pestaña lleva a ella"),
    legendFoot: "Plania lo lee del código de la rama principal, sin abrir la app.",
    // The drawer
    close: "Cerrar",
    hechaSub: (screens: number, parts: number) => `${plural(screens, "pantalla", "pantallas")} en ${plural(parts, "parte", "partes")}, leídas del código`,
    partSub: (where: string, screens: number, groups: number) => `Parte · ${where} · ${plural(screens, "pantalla", "pantallas")} en ${plural(groups, "grupo", "grupos")}`,
    partSubShort: (screens: number, groups: number) => `Parte · ${plural(screens, "pantalla", "pantallas")} en ${plural(groups, "grupo", "grupos")}`,
    sharePiece: (name: string, n: number) => `${name}, ${plural(n, "pantalla", "pantallas")}`,
    mainChip: "principal",
    fileList: "Sus archivos",
    sinPart: (part: string) => part,
    // The empty states
    reading: "Leyendo el código…",
  },
  en: {
    screensNoun: (n: number): string => (n === 1 ? "screen" : "screens"),
    partsNoun: (n: number): string => (n === 1 ? "part" : "parts"),
    sinChip: (n: number) => `${n} with no way in`,
    fotosChip: (total: number) => `of ${total} with a photo`,
    legendChip: "How to read it",
    chipsLabel: "The map in figures",
    legendTitle: "How to read the map",
    legendWhere: "Where things are",
    legendSays: "What it says",
    legendCentre: pair("In the centre", ", the home page"),
    legendRing: pair("On the ring", ", the tabs of the app's menu bar"),
    legendNext: pair("Next to each tab", ", what opens from it"),
    legendCorners: pair("In the corners", ", what arrives from outside and what few people use"),
    legendSize: "Size is how many screens it has",
    legendDots: "Each dot on the edge, one more screen",
    legendLines: "Lines, the links between parts",
    legendWeak: "Dotted, a single link",
    legendNoPhoto: "The screen has no photo yet",
    legendSin: pair("No way in", ": no link or tab leads to it"),
    legendFoot: "Plania reads it from the main branch's code, without opening the app.",
    close: "Close",
    hechaSub: (screens: number, parts: number) => `${plural(screens, "screen", "screens")} in ${plural(parts, "part", "parts")}, read from the code`,
    partSub: (where: string, screens: number, groups: number) => `Part · ${where} · ${plural(screens, "screen", "screens")} in ${plural(groups, "group", "groups")}`,
    partSubShort: (screens: number, groups: number) => `Part · ${plural(screens, "screen", "screens")} in ${plural(groups, "group", "groups")}`,
    sharePiece: (name: string, n: number) => `${name}, ${plural(n, "screen", "screens")}`,
    mainChip: "main",
    fileList: "Its files",
    sinPart: (part: string) => part,
    reading: "Reading the code…",
  },
});

export const mapaVistaWords = (language: Language = getLanguage()) => words(MAPA_VISTA_WORDS, language);

// ---- the chips on top

export type MapaChips = {
  screens: number;
  parts: number;
  sin: number;
  /** Screens with a photo, out of those that can have one (a screen that only leads elsewhere cannot). */
  withPhoto: number;
  photographable: number;
  /** The screens «Tomar las N que faltan» asks for. */
  missing: string[];
};

export function mapaChips(map: MapaMap): MapaChips {
  const redirects = Object.keys(map.redirects ?? {}).length;
  return {
    screens: map.screens.length,
    parts: map.parts.length,
    sin: sinCamino(map).length,
    withPhoto: map.screens.filter((s) => map.photos?.[s.route]).length,
    photographable: map.screens.length - redirects,
    missing: missingRoutes(map),
  };
}

// ---- which drawer is open

/** What floats over the map: the facts («Cómo está hecha»), the screens with no way in, renaming, the legend (a card,
 *  not the drawer), a part, a screen. A part and a screen live in the address; the others are the screen's own. */
export type MapaCajon = { kind: "hecha" } | { kind: "sin" } | { kind: "renombrar" } | { kind: "leyenda" } | { kind: "parte"; key: string } | { kind: "pantalla"; route: string };
export type MapaOwn = Extract<MapaCajon, { kind: "hecha" | "sin" | "renombrar" | "leyenda" }>;

/** The address wins: a part or a screen it names (and that the map has) is what shows; else the screen's own choice. */
export function cajonOf(map: MapaMap, address: { kind: "parte"; key: string } | { kind: "pantalla"; route: string } | null, own: MapaOwn | null): MapaCajon | null {
  if (address?.kind === "pantalla" && map.screens.some((s) => s.route === address.route)) return address;
  if (address?.kind === "parte" && map.parts.some((p) => p.key === address.key)) return address;
  return own;
}

/** A chip that opens a drawer is pressed while its drawer is open; pressing it again closes it. */
export const toggleOwn = (now: MapaOwn | null, want: MapaOwn["kind"]): MapaOwn | null => (now?.kind === want ? null : { kind: want });

// ---- what stands out on the map

export type MapaFocus = {
  /** The chosen part, drawn in blue. */
  sel: string | null;
  /** Parts that keep their full light while the rest fade; null: nothing fades. */
  keep: Set<string> | null;
  /** Parts with a screen no link or tab leads to, ringed in amber (while their list is open). */
  warn: Set<string>;
};

/** A part open: it and the parts it links with stay lit. A screen open: its part and the parts of the screens that lead
 *  to it or that it leads to. The list of screens with no way in: their parts, ringed. Renaming: the part whose name
 *  is being edited. */
export function mapaFocus(map: MapaMap, cajon: MapaCajon | null, editing: string | null = null): MapaFocus {
  const none: MapaFocus = { sel: null, keep: null, warn: new Set() };
  if (!cajon) return none;
  if (cajon.kind === "parte") {
    const keep = new Set([cajon.key]);
    for (const l of partLinks(map)) {
      if (l.a === cajon.key) keep.add(l.b);
      if (l.b === cajon.key) keep.add(l.a);
    }
    return { sel: cajon.key, keep, warn: new Set() };
  }
  if (cajon.kind === "pantalla") {
    const v = screenView(map, cajon.route, 0);
    if (!v) return none;
    const keep = new Set([v.part.key, ...v.from.map((s) => s.part), ...v.to.map((s) => s.part)]);
    return { sel: v.part.key, keep, warn: new Set() };
  }
  if (cajon.kind === "sin") {
    const warn = new Set(sinCamino(map).map((s) => s.part));
    return { sel: null, keep: warn, warn };
  }
  if (cajon.kind === "renombrar") return { sel: editing, keep: null, warn: new Set() };
  return none;
}

// ---- the photo pass's news

export type MapaNews = { tone: "blue" | "green" | "amber" | "red"; text: string };

/** The last «Tomar fotos» pass as strips: blue while it runs, red when it failed, green for what came out and amber for
 *  the screens no link reaches on the test copy. Empty when no pass ran. */
export function fotosNews(f: MapaFotos | null | undefined, language: Language = getLanguage()): MapaNews[] {
  if (!f) return [];
  const w = mapaDoorWords(language);
  if (f.state === "taking") return [{ tone: "blue", text: w.tomando(f.total) }];
  if (f.state === "failed") return [{ tone: "red", text: w.fotosFailed(f.error ?? "") }];
  const out: MapaNews[] = [];
  if (f.total || !f.needExample.length) out.push({ tone: f.failed && !f.taken ? "red" : "green", text: w.fotosDone(f.taken, f.failed, f.redirected ?? 0) });
  if (f.needExample.length) out.push({ tone: "amber", text: `${w.sinDireccion(f.needExample.length)}${f.datosPedidos ? ` ${w.datosPedidos}` : ""}` });
  return out;
}

/** A pass's news are told once: the key of what was shown, so closing them hides them until the next pass. */
export const newsKey = (f: MapaFotos | null | undefined): string | null => (f ? `${f.startedAt}|${f.state}` : null);

// ---- the phone

export type MapaPhone = {
  /** The map the phone draws: the home page and the menu bar's tabs only. */
  ring: MapaMap;
  /** The rest, as chips under it, by where they sit. */
  lists: { place: Exclude<MapaPlace, "inicio" | "barra">; parts: MapaMap["parts"] }[];
};

/** A phone has no room for the corners: the map keeps the home page and the ring, and the other parts go in lists
 *  under it («Se abre desde la barra», «Llega desde fuera», «Para pocos»), biggest first. */
export function phoneSplit(map: MapaMap): MapaPhone {
  const home = homePart(map);
  const inRing = new Set([...(home ? [home.key] : []), ...barParts(map).map((p) => p.key)]);
  const parts = map.parts.filter((p) => inRing.has(p.key));
  const screens = map.screens.filter((s) => inRing.has(s.part));
  const routes = new Set(screens.map((s) => s.route));
  const ring: MapaMap = { ...map, parts, screens, links: map.links.filter((l) => routes.has(l.from) && routes.has(l.to)), pieces: [] };
  const rest = map.parts.filter((p) => !inRing.has(p.key)).sort((a, b) => b.screens - a.screens || a.name.localeCompare(b.name));
  const lists = (["abre", "fuera", "pocos"] as const).map((place) => ({ place, parts: rest.filter((p) => p.place === place) })).filter((l) => l.parts.length);
  return { ring, lists };
}

/** A part's photo: its main screen's, else the newest of any of its screens. */
export function partPhoto(map: MapaMap, key: string, main: string | null): string | null {
  if (main && map.photos?.[main]) return map.photos[main]!.url;
  const all = map.screens.filter((s) => s.part === key && map.photos?.[s.route]).map((s) => map.photos![s.route]!);
  return all.sort((a, b) => b.takenAt.localeCompare(a.takenAt))[0]?.url ?? null;
}
