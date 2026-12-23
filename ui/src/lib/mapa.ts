// PLA-I110-1: the Mapa door's shape and words, tested without a browser. The door shows how a project's app is built
// (its screens, the parts they group into, how you get from one to another), read from its code; never the reach of
// a change (that lives on a step's page). The read is src/screen/map/store.ts (GET /api/company/projects/:slug/mapa).
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type MapaPlace = "inicio" | "barra" | "abre" | "fuera" | "pocos";
export type MapaStatus = "ok" | "sin_pantallas" | "error";
/** Who gave a part its name: the reader (from its route), the product owner (a proposal) or the owner (PLA-I110-5). */
export type MapaNameBy = "reader" | "po" | "owner";
export type MapaPart = { key: string; name: string; nameBy: MapaNameBy; place: MapaPlace; menuOrder: number | null; screens: number };
export type MapaScreen = { route: string; file: string; part: string; files: string[] };
/** PLA-I110-3: a screen's latest still (the newest good desktop photo whose page matches the screen's route). */
export type MapaPhoto = { url: string; takenAt: string };
/** PLA-I114-4: the project's last «Tomar fotos» pass (in memory: none since Plania started is null). */
export type MapaFotos = {
  state: "taking" | "done" | "failed";
  /** Screens asked for, those with an address to shoot, and how they went. */
  asked: number;
  total: number;
  taken: number;
  failed: number;
  /** Screens whose address has a value and no real address was found: no page Plania opened links to one. */
  needExample: string[];
  /** PLA-I115-1: screens whose address Plania is still looking for, by opening the pages that lead there. */
  searching?: string[];
  /** PLA-I115-3: Plania asked the project for test data for the needExample screens (a ticket is open for it). */
  datosPedidos?: boolean;
  failedRoutes: string[];
  /** PLA-I114-7: screens that only lead to another page (not failures). */
  redirected?: number;
  /** PLA-I114-6: why each failed screen's photo did not come out, as the capture said it. */
  failedWhy?: Record<string, string>;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
};
export type MapaRead = {
  slug: string;
  /** PLA-I114-4: the photo pass, when one ran. */
  fotos?: MapaFotos | null;
  read: null | {
    status: MapaStatus;
    framework: string | null;
    commit: string | null;
    home: string | null;
    error: string | null;
    readAt: string;
    parts: MapaPart[];
    screens: MapaScreen[];
    links: { from: string; to: string }[];
    pieces: { file: string; name: string; routes: string[] }[];
    /** PLA-I110-3: by route; a screen with no photo is absent. Optional so a read from before it still types. */
    photos?: Record<string, MapaPhoto>;
    /** PLA-I114-7: a screen that only leads elsewhere: the path it lands on. */
    redirects?: Record<string, string>;
    /** PLA-I114-7: why a screen's last photo did not come out (then it shows none). */
    fallos?: Record<string, string>;
  };
};

export const MAPA_WORDS = defineWords({
  es: {
    title: (project: string) => `Mapa de ${project}`,
    eyebrow: "El mapa de la app",
    unread: "El mapa aún no se ha leído",
    unreadLine: "Plania lo lee del código de la rama principal, sin abrir la app: sus pantallas, cómo se agrupan y cómo se llega de una a otra.",
    none: "Esta app no tiene pantallas que Plania sepa leer",
    noneLine: "Plania lee las apps hechas con Next o con React Router. Si esta tiene pantallas de otra forma, aún no las ve.",
    failed: "No se pudo leer el mapa",
    summary: (screens: number, parts: number) => `${screens} ${screens === 1 ? "pantalla" : "pantallas"} · ${parts} ${parts === 1 ? "parte" : "partes"}`,
    readFrom: (commit: string) => `leído de ${commit}`,
    doorCount: (screens: number) => `${screens} ${screens === 1 ? "PANTALLA" : "PANTALLAS"}`,
    screens: (n: number) => `${n} ${n === 1 ? "pantalla" : "pantallas"}`,
    place: { inicio: "La pantalla de inicio", barra: "En la barra de la app", abre: "Se abre desde la barra", fuera: "Llega desde fuera", pocos: "Para pocos" } as Record<MapaPlace, string>,
    reread: "Leer otra vez",
    rename: "Renombrar partes",
    proposed: "Propuesto por el equipo",
    nameLimit: (max: number) => `Hasta ${max} letras`,
    rereading: "Leyendo el código…",
    noRepo: "Este proyecto no tiene un repositorio que Plania pueda leer.",
  },
  en: {
    title: (project: string) => `${project}'s map`,
    eyebrow: "The app's map",
    unread: "The map has not been read yet",
    unreadLine: "Plania reads it from the main branch's code, without opening the app: its screens, how they group and how you get from one to another.",
    none: "This app has no screens Plania can read",
    noneLine: "Plania reads apps built with Next or React Router. If this one has screens some other way, it does not see them yet.",
    failed: "The map could not be read",
    summary: (screens: number, parts: number) => `${screens} ${screens === 1 ? "screen" : "screens"} · ${parts} ${parts === 1 ? "part" : "parts"}`,
    readFrom: (commit: string) => `read from ${commit}`,
    doorCount: (screens: number) => `${screens} ${screens === 1 ? "SCREEN" : "SCREENS"}`,
    screens: (n: number) => `${n} ${n === 1 ? "screen" : "screens"}`,
    place: { inicio: "The home page", barra: "On the app's menu bar", abre: "Opened from the menu bar", fuera: "Arrives from outside", pocos: "For a few" },
    reread: "Read again",
    rename: "Rename parts",
    proposed: "Proposed by the team",
    nameLimit: (max: number) => `Up to ${max} characters`,
    rereading: "Reading the code…",
    noRepo: "This project has no repository Plania can read.",
  },
});

export const mapaWords = (language: Language = getLanguage()) => words(MAPA_WORDS, language);

/** The door's state: not read yet, read with no screens, a failed read, or a map to draw. */
export type MapaState = "unread" | "none" | "failed" | "map";
export const mapaState = (r: MapaRead): MapaState => (!r.read ? "unread" : r.read.status === "sin_pantallas" ? "none" : r.read.status === "error" ? "failed" : "map");

/** The count beside the door: the screens of a read map, nothing before a read or when there are none. */
export const mapaDoorCount = (r: MapaRead | undefined, language: Language = getLanguage()): string | null =>
  r?.read?.status === "ok" && r.read.screens.length ? mapaWords(language).doorCount(r.read.screens.length) : null;

/** The head's line under the title: «9 pantallas · 7 partes» and the commit it was read from. */
export function mapaHead(r: MapaRead, language: Language = getLanguage()): { summary: string; from: string | null } | null {
  if (!r.read || r.read.status !== "ok") return null;
  const w = mapaWords(language);
  return { summary: w.summary(r.read.screens.length, r.read.parts.length), from: r.read.commit ? w.readFrom(r.read.commit.slice(0, 7)) : null };
}
