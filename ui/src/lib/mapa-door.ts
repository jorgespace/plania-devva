// PLA-I110-3/4: what the Mapa door says about a read map, pure and tested without a browser (test/i110-3-mapa-door.test.ts).
// The side card's facts (the menu bar, the biggest part, the most repeated pieces, the screens nothing leads to), a
// part opened (its groups, its ways in, its shared pieces) and a screen opened (its address, files, ways in and out,
// what it shares, «Pedir un cambio aquí»). The door shows how the app is built, never a change, step or initiative.
// Where the parts sit is lib/mapa-layout.ts.
import { ago } from "./compania.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import type { MapaFotos, MapaPart, MapaRead, MapaScreen } from "./mapa.js";

export type MapaMap = NonNullable<MapaRead["read"]>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const listEs = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);
const listEn = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export const MAPA_DOOR_WORDS = defineWords({
  es: {
    noPhoto: "sin foto todavía",
    ringTag: "La barra de la app",
    fueraTag: "Llega desde fuera",
    pocosTag: "Para pocos",
    homeSub: "la pantalla de inicio",
    screens: (n: number) => plural(n, "pantalla", "pantallas"),
    sideTitle: (project: string) => `Cómo está hecha ${project}`,
    sideLine: (screens: number, parts: number) =>
      `${plural(screens, "pantalla", "pantallas")} en ${plural(parts, "parte", "partes")}, leídas del código. En el centro, la pantalla de inicio. En el anillo, las pestañas de la barra de la app. Junto a cada pestaña, lo que se abre desde ella. En las esquinas, lo que llega desde fuera y lo que usan pocos. El tamaño es cuántas pantallas tiene; las líneas, los enlaces entre partes.`,
    factBar: "La barra",
    factBiggest: "Lo más grande",
    factPieces: "Piezas que más se repiten",
    factSin: "Sin camino",
    bar: (names: string[]) => names.join(" · "),
    noBar: "Esta app no tiene barra de pestañas que Plania vea.",
    biggest: (name: string, n: number, from: string[]) =>
      `${name}, ${plural(n, "pantalla", "pantallas")}${from.length ? `: se abre sobre todo desde ${from[0]}${from.length > 1 ? `, y también desde ${listEs(from.slice(1, 3))}` : ""}` : ""}`,
    piece: (name: string, n: number) => `${name}, en ${plural(n, "pantalla", "pantallas")}`,
    noPieces: "Ninguna pieza se repite en varias pantallas.",
    sinCount: (n: number) => plural(n, "pantalla", "pantallas"),
    sinRest: (n: number) =>
      `${n === 1 ? "no tiene" : "no tienen"} ningún enlace ni pestaña que lleve a ${n === 1 ? "ella" : "ellas"}: se llega por un enlace que alguien manda, un aviso o un paso de otro flujo.`,
    sinNone: "Todas las pantallas tienen un enlace o una pestaña que lleva a ellas.",
    verSin: (n: number) => `Ver las ${n} sin camino`,
    sinTitle: "Pantallas sin camino",
    sinBack: "Volver",
    openPart: (name: string) => `Abrir ${name}`,
    rename: "Renombrar partes",
    // A part opened
    crumb: (project: string) => `Mapa de ${project}`,
    partHead: (screens: number, groups: number) => `${plural(screens, "pantalla", "pantallas")} · ${plural(groups, "grupo", "grupos")}`,
    partEye: (name: string) => `${name} · parte`,
    partTitle: (screens: number, groups: number) => `${plural(screens, "pantalla", "pantallas")} en ${plural(groups, "grupo", "grupos")}`,
    partLine: (main: string) => `Su pantalla principal es ${main}. Cada grupo junta las pantallas que comparten el principio de la dirección.`,
    hubEye: "La pantalla principal",
    comeFrom: "Cómo se llega",
    comeFromLine: (names: string[]) => (names.length ? `Llegan desde ${listEs(names)}` : "Ninguna otra parte enlaza aquí"),
    fromOutside: "Desde fuera",
    outsideLine: (names: string[]) => (names.length ? `Sin enlace que lleve: ${listEs(names)}. Se llega por un enlace que alguien manda o un aviso.` : "Todas sus pantallas tienen un camino dentro de la app."),
    photos: "Fotos",
    photosLine: (withPhoto: number, total: number) =>
      withPhoto === 0 ? "Ninguna pantalla tiene foto todavía" : withPhoto === total ? "Todas sus pantallas tienen foto" : `${plural(withPhoto, "pantalla tiene", "pantallas tienen")} foto; ${total - withPhoto === 1 ? "la otra" : `las otras ${total - withPhoto}`} todavía no`,
    shares: "Piezas que comparten",
    shareN: (n: number) => plural(n, "pantalla", "pantallas"),
    shareHow: "Cambiar una de estas cambia todas esas pantallas a la vez.",
    noShares: "Sus pantallas no comparten piezas entre ellas.",
    othersGroup: "Las demás pantallas",
    ownGroup: "Sus pantallas",
    outChip: "sin enlace",
    backMap: "Volver al mapa",
    openScreen: (name: string) => `Abrir ${name}`,
    // A screen opened
    screenEye: (part: string) => `${part} · pantalla`,
    address: "Dirección",
    madeOf: "La forman",
    filesLine: (n: number, own: number) => `${plural(n, "archivo", "archivos")} · ${own} solo ${own === 1 ? "suyo" : "suyos"}`,
    lastPhoto: "Última foto",
    arriveFrom: "Se llega desde",
    leadsTo: "Lleva a",
    sharesWith: "Comparte",
    shareLine: (name: string, others: number) => (others ? `${name}, con ${plural(others, "pantalla", "pantallas")} más` : name),
    nothingIn: "Ningún enlace lleva aquí",
    nothingOut: "No enlaza a otra pantalla",
    nothingShared: "Ninguna pieza compartida",
    andMore: (n: number) => `${n} más`,
    pedir: "Pedir un cambio aquí",
    pedirText: (name: string, route: string) => `En la pantalla «${name}» (${route}): `,
    itsFiles: "Sus archivos",
    hideFiles: "Ocultar archivos",
    backPart: (name: string) => `Volver a ${name}`,
    home: "Inicio",
    eachOne: (name: string) => `Ficha de ${name.toLowerCase()}`,
    // Renaming the parts
    renameTitle: "Renombrar partes",
    renameLine: "El nombre es solo para ti y los agentes: no cambia nada de la app. Plania lo guarda aunque vuelva a leer el código.",
    save: "Guardar",
    saving: "Guardando…",
    cancel: "Cancelar",
    renameError: "No se pudo guardar el nombre. Prueba otra vez.",
    renameEmpty: "El nombre no puede quedar vacío.",
    // PLA-I114-2: a screen's photo, big
    verGrande: "Ver en grande",
    grandeOf: (name: string) => `Foto de ${name}, en grande`,
    grandePos: (i: number, n: number) => `Pantalla ${i} de ${n}`,
    grandeAge: (ago: string) => `Foto de ${ago}, en escritorio`,
    grandeKeys: "← → para pasar · Esc para cerrar",
    grandePrev: "Pantalla anterior",
    grandeNext: "Pantalla siguiente",
    grandeClose: "Cerrar",
    // PLA-I114-4: «Tomar fotos»
    tomarFaltan: (n: number) => (n === 1 ? "Tomar la que falta" : `Tomar las ${n} que faltan`),
    tomarUna: "Tomar foto",
    tomarOtra: "Volver a tomar",
    tomando: (n: number) => `Tomando ${plural(n, "foto", "fotos")} en la copia de prueba… Puedes seguir usando Plania; el mapa se llena solo.`,
    tomandoCorto: "Tomando fotos…",
    fotosDone: (taken: number, failed: number, led: number) => {
      const parts = [
        taken ? plural(taken, "foto nueva", "fotos nuevas") : null,
        // PLA-I114-7: screens that only lead to another page are not failures.
        led ? `${plural(led, "pantalla solo lleva", "pantallas solo llevan")} a otra` : null,
        failed ? (taken || led ? (failed === 1 ? "1 no salió" : `${failed} no salieron`) : failed === 1 ? "1 foto no salió" : `${failed} fotos no salieron`) : null,
      ].filter(Boolean);
      return parts.length ? `${parts.join("; ")}.` : "No había fotos que tomar.";
    },
    // PLA-I115-3: nothing here asks the owner for an address; Plania looks for one and, when there is none, asks for test data.
    sinDireccion: (n: number) => `${plural(n, "pantalla sigue", "pantallas siguen")} sin foto: en la copia de prueba ningún enlace lleva a ${n === 1 ? "ella" : "ellas"}.`,
    datosPedidos: "Plania ya pidió agregar datos de prueba para fotografiarlas.",
    buscando: "Plania busca una dirección real de esta pantalla abriendo las que llevan a ella.",
    sinDatos: "Sin foto todavía: en la copia de prueba ningún enlace lleva a esta pantalla, así que no hay qué fotografiar.",
    sinDatosPedidos: "Sin foto todavía: en la copia de prueba ningún enlace lleva a esta pantalla. Plania ya pidió agregar datos de prueba para fotografiarla.",
    fotosFailed: (error: string) => `No se pudieron tomar: ${error}`,
    fotosRunning: "Ya se están tomando fotos de este proyecto.",
    tomarError: "No se pudieron pedir las fotos. Prueba otra vez.",
    tomarHint: "Plania abre una copia de prueba de la app en este Mac y fotografía las pantallas. No cuesta nada.",
    fotoFallo: "La última vez la foto no salió.",
    fotoFalloPor: (why: string) => `La última vez la foto no salió: ${why}`,
    // PLA-I114-7: a screen that only leads elsewhere.
    llevaEye: "Solo lleva a otra pantalla",
    llevaTile: "lleva a",
    llevaA: "Esta dirección no tiene página propia: al abrirla, la app lleva a",
    llevaFuera: (path: string) => `Esta dirección no tiene página propia: al abrirla, la app lleva a ${path}, que no está en el mapa.`,
    llevanLine: (n: number) => `${plural(n, "pantalla solo lleva", "pantallas solo llevan")} a otra.`,
  },
  en: {
    noPhoto: "no photo yet",
    ringTag: "The app's menu bar",
    fueraTag: "Arrives from outside",
    pocosTag: "For a few",
    homeSub: "the home page",
    screens: (n: number) => plural(n, "screen", "screens"),
    sideTitle: (project: string) => `How ${project} is built`,
    sideLine: (screens: number, parts: number) =>
      `${plural(screens, "screen", "screens")} in ${plural(parts, "part", "parts")}, read from the code. In the centre, the home page. On the ring, the tabs of the app's menu bar. Next to each tab, what opens from it. In the corners, what arrives from outside and what few people use. Size is how many screens a part has; lines are the links between parts.`,
    factBar: "The menu bar",
    factBiggest: "The biggest",
    factPieces: "Most repeated pieces",
    factSin: "No way in",
    bar: (names: string[]) => names.join(" · "),
    noBar: "This app has no tab bar Plania can see.",
    biggest: (name: string, n: number, from: string[]) =>
      `${name}, ${plural(n, "screen", "screens")}${from.length ? `: opened mostly from ${from[0]}${from.length > 1 ? `, and also from ${listEn(from.slice(1, 3))}` : ""}` : ""}`,
    piece: (name: string, n: number) => `${name}, in ${plural(n, "screen", "screens")}`,
    noPieces: "No piece repeats across screens.",
    sinCount: (n: number) => plural(n, "screen", "screens"),
    sinRest: (n: number) => `${n === 1 ? "has" : "have"} no link or tab that leads to ${n === 1 ? "it" : "them"}: you get there through a link someone sends, a notice or a step of another flow.`,
    sinNone: "Every screen has a link or a tab that leads to it.",
    verSin: (n: number) => `See the ${n} with no way in`,
    sinTitle: "Screens with no way in",
    sinBack: "Back",
    openPart: (name: string) => `Open ${name}`,
    rename: "Rename parts",
    crumb: (project: string) => `${project}'s map`,
    partHead: (screens: number, groups: number) => `${plural(screens, "screen", "screens")} · ${plural(groups, "group", "groups")}`,
    partEye: (name: string) => `${name} · part`,
    partTitle: (screens: number, groups: number) => `${plural(screens, "screen", "screens")} in ${plural(groups, "group", "groups")}`,
    partLine: (main: string) => `Its main screen is ${main}. Each group gathers the screens whose address starts the same way.`,
    hubEye: "The main screen",
    comeFrom: "How you get here",
    comeFromLine: (names: string[]) => (names.length ? `From ${listEn(names)}` : "No other part links here"),
    fromOutside: "From outside",
    outsideLine: (names: string[]) => (names.length ? `No link leads to: ${listEn(names)}. You get there through a link someone sends or a notice.` : "Every screen has a way in from inside the app."),
    photos: "Photos",
    photosLine: (withPhoto: number, total: number) =>
      withPhoto === 0 ? "No screen has a photo yet" : withPhoto === total ? "Every screen has a photo" : `${plural(withPhoto, "screen has", "screens have")} a photo; the other ${total - withPhoto} not yet`,
    shares: "Pieces they share",
    shareN: (n: number) => plural(n, "screen", "screens"),
    shareHow: "Changing one of these changes all those screens at once.",
    noShares: "Its screens share no pieces.",
    othersGroup: "The other screens",
    ownGroup: "Its screens",
    outChip: "no link",
    backMap: "Back to the map",
    openScreen: (name: string) => `Open ${name}`,
    screenEye: (part: string) => `${part} · screen`,
    address: "Address",
    madeOf: "Made of",
    filesLine: (n: number, own: number) => `${plural(n, "file", "files")} · ${own} used by no other screen`,
    lastPhoto: "Latest photo",
    arriveFrom: "You get here from",
    leadsTo: "Leads to",
    sharesWith: "Shares",
    shareLine: (name: string, others: number) => (others ? `${name}, with ${plural(others, "more screen", "more screens")}` : name),
    nothingIn: "No link leads here",
    nothingOut: "Links to no other screen",
    nothingShared: "No shared piece",
    andMore: (n: number) => `${n} more`,
    pedir: "Ask for a change here",
    pedirText: (name: string, route: string) => `On the screen “${name}” (${route}): `,
    itsFiles: "Its files",
    hideFiles: "Hide files",
    backPart: (name: string) => `Back to ${name}`,
    home: "Home",
    eachOne: (name: string) => `${name} page`,
    renameTitle: "Rename parts",
    renameLine: "The name is only for you and the agents: nothing in the app changes. Plania keeps it when it reads the code again.",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    renameError: "The name could not be saved. Try again.",
    renameEmpty: "The name cannot be empty.",
    // PLA-I114-2: a screen's photo, big
    verGrande: "View large",
    grandeOf: (name: string) => `Photo of ${name}, large`,
    grandePos: (i: number, n: number) => `Screen ${i} of ${n}`,
    grandeAge: (ago: string) => `Photo from ${ago}, desktop`,
    grandeKeys: "← → to move · Esc to close",
    grandePrev: "Previous screen",
    grandeNext: "Next screen",
    grandeClose: "Close",
    // PLA-I114-4: «Tomar fotos»
    tomarFaltan: (n: number) => (n === 1 ? "Take the missing one" : `Take the ${n} missing`),
    tomarUna: "Take photo",
    tomarOtra: "Take again",
    tomando: (n: number) => `Taking ${plural(n, "photo", "photos")} on the test copy… You can keep using Plania; the map fills in by itself.`,
    tomandoCorto: "Taking photos…",
    fotosDone: (taken: number, failed: number, led: number) => {
      const parts = [taken ? plural(taken, "new photo", "new photos") : null, led ? `${plural(led, "screen only leads", "screens only lead")} elsewhere` : null, failed ? (taken || led ? `${failed} failed` : `${plural(failed, "photo", "photos")} failed`) : null].filter(Boolean);
      return parts.length ? `${parts.join("; ")}.` : "There were no photos to take.";
    },
    sinDireccion: (n: number) => `${plural(n, "screen still has", "screens still have")} no photo: on the test copy no link leads to ${n === 1 ? "it" : "them"}.`,
    datosPedidos: "Plania already asked for test data to photograph them.",
    buscando: "Plania is looking for a real address of this screen by opening the ones that lead to it.",
    sinDatos: "No photo yet: on the test copy no link leads to this screen, so there is nothing to photograph.",
    sinDatosPedidos: "No photo yet: on the test copy no link leads to this screen. Plania already asked for test data to photograph it.",
    fotosFailed: (error: string) => `The photos could not be taken: ${error}`,
    fotosRunning: "Photos of this project are already being taken.",
    tomarError: "The photos could not be asked for. Try again.",
    tomarHint: "Plania opens a test copy of the app on this Mac and photographs the screens. It costs nothing.",
    fotoFallo: "Last time the photo failed.",
    fotoFalloPor: (why: string) => `Last time the photo failed: ${why}`,
    llevaEye: "Only leads to another screen",
    llevaTile: "leads to",
    llevaA: "This address has no page of its own: opening it, the app goes to",
    llevaFuera: (path: string) => `This address has no page of its own: opening it, the app goes to ${path}, which is not on the map.`,
    llevanLine: (n: number) => `${plural(n, "screen only leads", "screens only lead")} elsewhere.`,
  },
});

export const mapaDoorWords = (language: Language = getLanguage()) => words(MAPA_DOOR_WORDS, language);

// ---- routes

const segs = (route: string) => route.split("/").filter(Boolean);
const dynamic = (seg: string) => /^\[.*\]$/.test(seg) || seg.startsWith(":") || seg === "*";

/** A readable name for a screen from its address: its last fixed word («/cuenta/pedidos» → «Pedidos»); one that ends in
 *  a value is one of many («/producto/[id]» → «Ficha de producto»); the root is the home. */
export function screenName(route: string, language: Language = getLanguage()): string {
  const w = mapaDoorWords(language);
  const s = segs(route).filter((x) => !/^\(.*\)$/.test(x));
  if (!s.length) return w.home;
  const fixed = s.filter((x) => !dynamic(x));
  if (!fixed.length) return route;
  const last = fixed[fixed.length - 1]!.replace(/[-_]+/g, " ");
  const name = last.charAt(0).toUpperCase() + last.slice(1);
  return dynamic(s[s.length - 1]!) ? w.eachOne(name) : name;
}

/** The screen a part opens on, the one its tab or link opens: the shortest address (fewest words, fewest values),
 *  and among those the one whose first word most of the part's screens share («/estantes» before «/diario»). */
export function mainScreen(map: MapaMap, part: string): MapaScreen | null {
  const own = map.screens.filter((s) => s.part === part);
  const firsts = new Map<string, number>();
  for (const s of own) firsts.set(segs(s.route)[0] ?? "", (firsts.get(segs(s.route)[0] ?? "") ?? 0) + 1);
  const weight = (r: string) => [segs(r).length, segs(r).filter(dynamic).length, -(firsts.get(segs(r)[0] ?? "") ?? 0)] as const;
  return (
    [...own].sort((a, b) => {
      const [la, da, fa] = weight(a.route);
      const [lb, db, fb] = weight(b.route);
      return la - lb || da - db || fa - fb || a.route.localeCompare(b.route);
    })[0] ?? null
  );
}

/** The part at the centre: the home page's part (place inicio), else the part of the read's home route. */
export function homePart(map: MapaMap): MapaPart | null {
  return map.parts.find((p) => p.place === "inicio") ?? (map.home ? (map.parts.find((p) => p.key === map.screens.find((s) => s.route === map.home)?.part) ?? null) : null);
}

/** The tabs of the menu bar, in their order. */
export const barParts = (map: MapaMap): MapaPart[] => {
  const home = homePart(map);
  return map.parts.filter((p) => p.place === "barra" && p.key !== home?.key).sort((a, b) => (a.menuOrder ?? 1e9) - (b.menuOrder ?? 1e9) || a.key.localeCompare(b.key));
};

/** The links between parts, both ways added up, a part's own links left out; heaviest first. */
export function partLinks(map: MapaMap): { a: string; b: string; n: number }[] {
  const partOf = new Map(map.screens.map((s) => [s.route, s.part]));
  const count = new Map<string, number>();
  for (const l of map.links) {
    const a = partOf.get(l.from);
    const b = partOf.get(l.to);
    if (!a || !b || a === b) continue;
    const k = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  return [...count.entries()].map(([k, n]) => ({ a: k.split("\u0000")[0]!, b: k.split("\u0000")[1]!, n })).sort((x, y) => y.n - x.n || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

/** The parts that link into a part, with how many links, most first (its screens' own links left out). */
export function linksInto(map: MapaMap, part: string): { part: MapaPart; n: number }[] {
  const partOf = new Map(map.screens.map((s) => [s.route, s.part]));
  const count = new Map<string, number>();
  for (const l of map.links) {
    const from = partOf.get(l.from);
    if (partOf.get(l.to) !== part || !from || from === part) continue;
    count.set(from, (count.get(from) ?? 0) + 1);
  }
  return [...count.entries()]
    .map(([k, n]) => ({ part: map.parts.find((p) => p.key === k)!, n }))
    .filter((x) => x.part)
    .sort((a, b) => b.n - a.n || a.part.name.localeCompare(b.part.name));
}

/** PLA-I110-3: the screens nothing leads to. No link from another screen points to them, and they are not the home page
 *  or the screen a tab of the menu bar opens (the bar is a link too). Listed by «Ver las sin camino». */
export function sinCamino(map: MapaMap): MapaScreen[] {
  const reached = new Set(map.links.filter((l) => l.from !== l.to).map((l) => l.to));
  const home = homePart(map);
  const doors = new Set<string>();
  if (map.home) doors.add(map.home);
  for (const p of [...(home ? [home] : []), ...barParts(map)]) {
    const m = mainScreen(map, p.key);
    if (m) doors.add(m.route);
  }
  return map.screens.filter((s) => !reached.has(s.route) && !doors.has(s.route));
}

export type MapaFacts = {
  bar: string[];
  biggest: { part: MapaPart; from: string[] } | null;
  pieces: { name: string; n: number }[];
  sin: MapaScreen[];
};

/** The facts of «Cómo está hecha»: the bar (home first), the biggest part and where it opens from, the three most
 *  repeated pieces (Mapa redesign; two before), the screens with no way in. */
export function mapaFacts(map: MapaMap): MapaFacts {
  const home = homePart(map);
  const bar = [...(home ? [home.name] : []), ...barParts(map).map((p) => p.name)];
  const big = [...map.parts].sort((a, b) => b.screens - a.screens || a.name.localeCompare(b.name))[0];
  const pieces = [...map.pieces]
    .filter((p) => p.routes.length > 1)
    .sort((a, b) => b.routes.length - a.routes.length || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((p) => ({ name: p.name, n: p.routes.length }));
  return { bar, biggest: big && big.screens > 0 ? { part: big, from: linksInto(map, big.key).map((x) => x.part.name) } : null, pieces, sin: sinCamino(map) };
}

// ---- a part opened (PLA-I110-4)

export type MapaGroup = { key: string; name: string; screens: MapaScreen[]; rest: boolean };

const humanize = (seg: string) => {
  const t = seg.replace(/[-_]+/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** A part's screens in groups by the start of their address: under the part's common start, the screens that share the
 *  next word make a group (two or more); the main screen and the ones alone gather in one more group. */
export function partGroups(map: MapaMap, part: string, language: Language = getLanguage()): MapaGroup[] {
  const w = mapaDoorWords(language);
  const own = map.screens.filter((s) => s.part === part);
  if (!own.length) return [];
  // The part's start: the first word most of its screens begin with (e.g. /cuenta for /cuenta, /cuenta/pedidos).
  const firsts = new Map<string, number>();
  for (const s of own) {
    const f = segs(s.route)[0] ?? "";
    firsts.set(f, (firsts.get(f) ?? 0) + 1);
  }
  const top = [...firsts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const keyOf = (s: MapaScreen): string => {
    const x = segs(s.route);
    if (x[0] !== top) return x[0] ?? "";
    return x[1] && !dynamic(x[1]) ? x[1] : "";
  };
  const by = new Map<string, MapaScreen[]>();
  for (const s of own) by.set(keyOf(s), [...(by.get(keyOf(s)) ?? []), s]);
  const groups: MapaGroup[] = [];
  const rest: MapaScreen[] = [];
  for (const [k, screens] of by) {
    if (k && screens.length > 1) groups.push({ key: k, name: humanize(k), screens, rest: false });
    else rest.push(...screens);
  }
  groups.sort((a, b) => b.screens.length - a.screens.length || a.key.localeCompare(b.key));
  if (rest.length) groups.push({ key: "", name: groups.length ? w.othersGroup : w.ownGroup, screens: rest.sort((a, b) => a.route.localeCompare(b.route)), rest: true });
  return groups;
}

/** The pieces two or more of a part's screens share, with how many of its screens use each; most first. */
export function partPieces(map: MapaMap, part: string): { name: string; file: string; n: number }[] {
  const own = new Set(map.screens.filter((s) => s.part === part).map((s) => s.route));
  return map.pieces
    .map((p) => ({ name: p.name, file: p.file, n: p.routes.filter((r) => own.has(r)).length }))
    .filter((p) => p.n > 1)
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

export type MapaPartView = {
  part: MapaPart;
  main: MapaScreen | null;
  groups: MapaGroup[];
  from: string[];
  outside: MapaScreen[];
  pieces: { name: string; file: string; n: number }[];
  photos: number;
};

/** A part opened: its groups, the parts it is reached from, its screens with no way in, its shared pieces. */
export function partView(map: MapaMap, key: string, language: Language = getLanguage()): MapaPartView | null {
  const part = map.parts.find((p) => p.key === key);
  if (!part) return null;
  const sin = new Set(sinCamino(map).map((s) => s.route));
  const own = map.screens.filter((s) => s.part === key);
  return {
    part,
    main: mainScreen(map, key),
    groups: partGroups(map, key, language),
    from: linksInto(map, key).map((x) => x.part.name),
    outside: own.filter((s) => sin.has(s.route)),
    pieces: partPieces(map, key),
    photos: own.filter((s) => map.photos?.[s.route]).length,
  };
}

// ---- a screen opened (PLA-I110-4)

export type MapaScreenView = {
  screen: MapaScreen;
  part: MapaPart;
  name: string;
  own: number;
  from: MapaScreen[];
  to: MapaScreen[];
  shares: { name: string; others: number }[];
  photo: { url: string; ago: string } | null;
  /** PLA-I114-7: where it only leads (the path, and the map's screen there with its photo), and why its last photo
   *  failed. */
  leads: { path: string; screen: MapaScreen | null; name: string | null; photo: string | null } | null;
  fallo: string | null;
};

function leadsOf(map: MapaMap, route: string, language: Language): MapaScreenView["leads"] {
  const path = map.redirects?.[route];
  if (!path) return null;
  const to = screenAt(map, path);
  return { path, screen: to, name: to ? screenName(to.route, language) : null, photo: to ? (map.photos?.[to.route]?.url ?? null) : null };
}

/** A screen opened: its files (and how many no other screen uses), the screens that lead to it and those it leads to,
 *  the pieces it shares and with how many other screens, its latest photo. */
export function screenView(map: MapaMap, route: string, now: number, language: Language = getLanguage()): MapaScreenView | null {
  const screen = map.screens.find((s) => s.route === route);
  const part = screen && map.parts.find((p) => p.key === screen.part);
  if (!screen || !part) return null;
  const elsewhere = new Set(map.screens.filter((s) => s.route !== route).flatMap((s) => s.files));
  const at = (r: string) => map.screens.find((s) => s.route === r);
  const uniq = (xs: (MapaScreen | undefined)[]) => [...new Map(xs.filter((x): x is MapaScreen => Boolean(x)).map((s) => [s.route, s])).values()];
  const photo = map.photos?.[route];
  return {
    screen,
    part,
    name: screenName(route, language),
    own: screen.files.filter((f) => !elsewhere.has(f)).length,
    from: uniq(map.links.filter((l) => l.to === route && l.from !== route).map((l) => at(l.from))),
    to: uniq(map.links.filter((l) => l.from === route && l.to !== route).map((l) => at(l.to))),
    shares: map.pieces
      .filter((p) => p.routes.includes(route) && p.routes.length > 1)
      .sort((a, b) => b.routes.length - a.routes.length || a.name.localeCompare(b.name))
      .map((p) => ({ name: p.name, others: p.routes.length - 1 })),
    photo: photo ? { url: photo.url, ago: ago(photo.takenAt, now, language) } : null,
    leads: leadsOf(map, route, language),
    fallo: map.fallos?.[route] ?? null,
  };
}

// ---- a screen's photo, big (PLA-I114-2)

export type MapaFotoGrande = { route: string; name: string; url: string; ago: string };

/** The photos a big view steps through: the part's screens that have one, in the order the part lists them (its
 *  groups, then each group's screens), and where the asked screen sits in it (0 when it has no photo). */
export function photoTour(map: MapaMap, route: string, now: number, language: Language = getLanguage()): { list: MapaFotoGrande[]; at: number } {
  const screen = map.screens.find((s) => s.route === route);
  if (!screen) return { list: [], at: 0 };
  const list = partGroups(map, screen.part, language)
    .flatMap((g) => g.screens)
    .flatMap((s) => {
      const ph = map.photos?.[s.route];
      return ph ? [{ route: s.route, name: screenName(s.route, language), url: ph.url, ago: ago(ph.takenAt, now, language) }] : [];
    });
  return { list, at: Math.max(0, list.findIndex((x) => x.route === route)) };
}

/** One step along the tour, wrapping at both ends. */
export const tourStep = (at: number, n: number, by: 1 | -1): number => (n ? (at + by + n) % n : 0);

// ---- «Tomar fotos» (PLA-I114-4)

/** The screens of the map (or of one part) still without a photo. */
// PLA-I114-7: a screen that only leads elsewhere is not missing a photo.
export const missingRoutes = (map: MapaMap, part?: string): string[] => map.screens.filter((s) => (!part || s.part === part) && !map.photos?.[s.route] && !map.redirects?.[s.route]).map((s) => s.route);

/** PLA-I114-7: the screen of the map an address opens (fixed routes first), or null. */
export function screenAt(map: MapaMap, path: string): MapaScreen | null {
  const re = (route: string) =>
    new RegExp(
      `^/${route
        .split("/")
        .filter(Boolean)
        .filter((x) => !/^\(.*\)$/.test(x))
        .map((x) => (/^\[\[?\.\.\..*\]\]?$/.test(x) || x === "*" ? ".+" : /^\[.*\]$/.test(x) || x.startsWith(":") ? "[^/]+" : x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("/")}/?$`,
    );
  const fixed = map.screens.find((s) => !/[[:*]/.test(s.route) && re(s.route).test(path));
  return fixed ?? map.screens.find((s) => re(s.route).test(path)) ?? null;
}

/** PLA-I115-3: what the last pass says of one screen it could not reach an address for, or is still looking for. */
export function screenFotoLine(f: MapaFotos | null | undefined, route: string, language: Language = getLanguage()): string | null {
  if (!f) return null;
  const w = mapaDoorWords(language);
  if (f.state === "taking" && f.searching?.includes(route)) return w.buscando;
  if (f.state === "done" && f.needExample.includes(route)) return f.datosPedidos ? w.sinDatosPedidos : w.sinDatos;
  return null;
}

/** The text Pedir opens with when asked from a screen: the screen named by its name and address. */
export const pedirFromScreen = (route: string, language: Language = getLanguage()): string => mapaDoorWords(language).pedirText(screenName(route, language), route);

/** A list of names cut to n, with «y 3 más». */
export function namesUpTo(names: string[], n: number, language: Language = getLanguage()): string[] {
  return names.length <= n ? names : [...names.slice(0, n), mapaDoorWords(language).andMore(names.length - n)];
}
