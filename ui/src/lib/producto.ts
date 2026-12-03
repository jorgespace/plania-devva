// PLA-I3-18: Producto, the map of the owner's product, as pure data (docs/screen.md "Producto"). GET
// /api/screen/producto sends the facts (src/screen/producto.ts derives them from scenario results; nobody types a part's
// colour, count or name); these builders turn them into what the page shows, every word from lib/producto-words.ts.
//   tile     one per part: its plain name, one colour, «38 de 40» and the date of its last clip
//   detail   opening a part lists only its red and amber behaviours and what changed this week; green ones are a count
//   search   the owner's own words over part names and behaviour texts, accents and case aside
// Never a ticket key, branch name or file path in an output: every text passes through mapLine.
// test/producto-words.test.ts feeds the builders data full of keys and branches. No "@/" imports.
import { getLanguage, words, type Language } from "./i18n.js";
import { FALLBACK_LOCALES } from "./locale.js";
import { ownerLine } from "./pantalla.js";
import { PRODUCTO_WORDS, type MapChangeWord, type MapColorWord, type MapReasonWord } from "./producto-words.js";
import { appUrl, type CopiasRead } from "./cuarto.js";

const W = (language: Language = getLanguage()) => words(PRODUCTO_WORDS, language);

// A file path: a token with a slash and a file's extension, or one that starts at a folder of a repo (src/, ui/…).
const PATH = /(^|[\s(])(?:\.{0,2}\/)?(?:(?:src|ui|test|tests|docs|scripts|app|lib|pages|components|kit|config|deploy)\/[\w./-]*|[\w.-]+(?:\/[\w.-]+)+\.[a-z0-9]{1,5})(?=[\s).,;:]|$)/gi;
/** A line as the owner reads it on the map: ownerLine (no ticket key, no branch) and no file path either. */
export const mapLine = (s: string | null | undefined): string => ownerLine((s ?? "").replace(PATH, "$1").replace(/\(\s*\)/g, "").replace(/\s+\)/g, ")"));

// ---- the facts the server sends

export type MapColor = MapColorWord;
export type MapReason = MapReasonWord;
export type MapChange = MapChangeWord;
export type MapBehaviourFacts = { id: string; text: string; color: MapColor; reason: MapReason };
export type MapChangeFacts = { behaviour_id: string; text: string; kind: MapChange; at: string };
/**
 * One part. kind "part" is an initiative (or a ticket with none) whose approved behaviours have results; "goal" is one
 * of the project's goals, over the behaviours of the initiatives linked to it; "marca" is the project's brand record.
 * color, green, total and last_clip_at are derived by the server from results and clips only.
 */
export type PartFacts = {
  id: string;
  kind: "part" | "goal" | "marca";
  name: string;
  color: MapColor;
  green: number;
  total: number;
  last_clip_at: string | null;
  behaviours: MapBehaviourFacts[];
  changes: MapChangeFacts[];
  // PLA-I3-19: of the part's simulated users with a walk, how many reached their goal in their latest one; null with
  // none. A count only: it never proves a behaviour and never changes color.
  people?: { reached: number; total: number } | null;
};
export type MapProjectFacts = { slug: string; title: string; parts: PartFacts[] };
export type MapRead = { now: string; projects: MapProjectFacts[] };

// ---- the rules both sides share

const RANK: Record<MapColor, number> = { rojo: 0, ambar: 1, verde: 2 };
/** The worst colour of a list: red over amber over green; amber when there is nothing (nothing proves it works). */
export const worstColor = (colors: MapColor[]): MapColor => (colors.length ? colors.reduce((a, b) => (RANK[b] < RANK[a] ? b : a)) : "ambar");
export const toneOf = (c: MapColor): "ok" | "warn" | "bad" => (c === "verde" ? "ok" : c === "rojo" ? "bad" : "warn");

/** Text folded for search: accents, case and runs of spaces aside. */
export const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** The texts of a part the query matches (its name first), or null when it does not match. Every word must appear. */
export function matchPart(p: PartFacts, query: string, language?: Language): string[] | null {
  const q = fold(query);
  if (!q) return [];
  const terms = q.split(" ");
  const name = partName(p, language);
  const texts = [name, ...p.behaviours.map((b) => mapLine(b.text))];
  const all = fold(texts.join(" \n "));
  if (!terms.every((t) => all.includes(t))) return null;
  return p.behaviours.map((b) => mapLine(b.text)).filter((t) => terms.some((x) => fold(t).includes(x)));
}

// ---- words

const day = (iso: string, language: Language, timeZone?: string) =>
  new Intl.DateTimeFormat(FALLBACK_LOCALES[language], { day: "numeric", month: "short", timeZone }).format(new Date(iso)).replace(".", "");

export const partName = (p: Pick<PartFacts, "kind" | "name">, language?: Language): string => (p.kind === "marca" ? W(language).marcaName : mapLine(p.name));

export type TileView = {
  id: string;
  name: string;
  kind: string | null; // «Meta» or «Marca»; null for a part of the product
  color: MapColor;
  colorWord: string;
  tone: "ok" | "warn" | "bad";
  count: string;
  clip: string;
  open: string;
  matched: string[]; // the behaviours a search found in it, as «Dice: …»
  // PLA-I3-19: «7 de 10 personas lo logran», the simulated users' number; null when no simulated user of the part walked.
  people: string | null;
};

export function tileView(p: PartFacts, language: Language = getLanguage(), timeZone?: string, matched: string[] = []): TileView {
  const w = W(language);
  const name = partName(p, language);
  return {
    id: p.id,
    name,
    kind: p.kind === "goal" ? w.kindGoal : p.kind === "marca" ? w.kindMarca : null,
    color: p.color,
    colorWord: w.color[p.color],
    tone: toneOf(p.color),
    count: p.total ? w.count(p.green, p.total) : w.countNone,
    clip: p.last_clip_at ? w.lastClip(day(p.last_clip_at, language, timeZone)) : w.noClip,
    open: w.open(name),
    matched: matched.map((t) => w.matched(t)),
    people: p.people && p.people.total > 0 ? w.people(p.people.reached, p.people.total) : null,
  };
}

const ORDER: Record<PartFacts["kind"], number> = { part: 0, goal: 1, marca: 2 };
/** Parts of the product first, worst first, then by name; goals; the brand last. */
export const sortParts = (parts: PartFacts[], language?: Language): PartFacts[] =>
  [...parts].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || RANK[a.color] - RANK[b.color] || partName(a, language).localeCompare(partName(b, language)));

export type MapView = { title: string; lead: string; empty: string | null; projects: { slug: string; title: string; tiles: TileView[] }[] };

/** The whole map, or what a search in the owner's words finds in it. */
export function mapView(read: MapRead | null | undefined, query = "", language: Language = getLanguage(), timeZone?: string): MapView {
  const w = W(language);
  const projects = (read?.projects ?? [])
    .map((pr) => ({
      slug: pr.slug,
      title: mapLine(pr.title),
      tiles: sortParts(pr.parts, language)
        .map((p) => ({ p, m: matchPart(p, query, language) }))
        .filter((x) => x.m !== null)
        .map((x) => tileView(x.p, language, timeZone, x.m!)),
    }))
    .filter((pr) => pr.tiles.length > 0);
  const anything = (read?.projects ?? []).some((p) => p.parts.length > 0);
  const empty = !anything ? w.empty : !projects.length ? w.noMatch(mapLine(query)) : null;
  return { title: w.title, lead: w.lead, empty, projects };
}

export type DetailView = {
  name: string;
  kind: string | null;
  colorWord: string;
  tone: "ok" | "warn" | "bad";
  count: string;
  clip: string;
  why: string | null; // a goal with no test, or the brand: why it stays amber
  attentionHead: string;
  attention: { id: string; text: string; why: string; tone: "warn" | "bad" }[];
  attentionEmpty: string | null;
  changesHead: string;
  changes: string[];
  changesEmpty: string | null;
  back: string;
};

/**
 * What opening a part shows: only its red and amber behaviours, in the owner's words with why each stands there, and
 * this week's changes. Green behaviours are the count; the check behind a behaviour is never part of the facts.
 */
export function partDetail(p: PartFacts, language: Language = getLanguage(), timeZone?: string): DetailView {
  const w = W(language);
  const t = tileView(p, language, timeZone);
  const attention = p.behaviours
    .filter((b) => b.color !== "verde")
    .sort((a, b) => RANK[a.color] - RANK[b.color])
    .map((b) => ({ id: b.id, text: mapLine(b.text), why: w.reason[b.reason], tone: b.color === "rojo" ? ("bad" as const) : ("warn" as const) }));
  const why = p.kind === "marca" ? w.marcaWhy : p.kind === "goal" && p.total === 0 ? w.goalEmpty : null;
  const changes = [...p.changes].sort((a, b) => b.at.localeCompare(a.at)).map((c) => w.change[c.kind](mapLine(c.text)));
  return {
    name: t.name,
    kind: t.kind,
    colorWord: t.colorWord,
    tone: t.tone,
    count: t.count,
    clip: t.clip,
    why,
    attentionHead: w.attentionHead,
    attention,
    attentionEmpty: attention.length || why ? null : w.allGood,
    changesHead: w.changesHead,
    changes,
    changesEmpty: changes.length ? null : w.noChanges,
    back: w.back,
  };
}

// ---- «Copia de prueba», opened the way Máquinas opens it

/**
 * The product's test copy (Máquinas' «inicio» copy, the app from the branch where accepted work lands): its own address
 * when it answers, else the Máquinas door where it is turned on. Nothing is started from the map.
 */
export function copiaLink(read: CopiasRead | null | undefined, maquinasHref: string, language?: Language): { label: string; href: string; external: boolean } | { label: string; href: null; external: false } {
  const w = W(language);
  const c = read?.copias.find((x) => x.kind === "inicio");
  const url = c ? appUrl(c) : null;
  if (url) return { label: w.copia, href: url, external: true };
  if (read && !read.configured) return { label: w.copiaNone, href: null, external: false };
  return { label: w.copiaOff, href: maquinasHref, external: false };
}
