// PLA-I3-17: the owner's new screen as pure data (docs/screen.md). GET /api/screen sends the facts (header, cards); these
// builders turn them into what the page shows, every word from lib/pantalla-words.ts. The server imports the shared
// rules too (the delete code, the stop lines, the nav), so both sides say and check the same thing.
// Never a ticket key, branch name or command in an output: titles pass through ownerLine, and the builders never read
// the branch fields a fact carries. test/screen-words.test.ts feeds them data full of keys and branches.
// No "@/" imports: node tests read this file directly.
import { getLanguage, words, type Language } from "./i18n.js";
import { FALLBACK_LOCALES } from "./locale.js";
import { PANTALLA_WORDS, type FixedKindWord } from "./pantalla-words.js";
import { PENSARLO_WORDS, type PensarloOption } from "./pensarlo.js";
import { sketchTitle, whatHappensSections, type RoundRead, type WhatHappensRead } from "./borradores.js";

const W = (language: Language = getLanguage()) => words(PANTALLA_WORDS, language);

// ---- the setting and the nav

export type Screen = "compania" | "nueva";
export const isNewScreen = (s: Screen | null | undefined): boolean => s === "nueva";

/** The paths of the new screen. Te toca is the home. Producto's page is step 18's (see ProductoPlace). */
export const SCREEN_PATHS = { teToca: "/", pedir: "/pedir", producto: "/producto", compania: "/ceo" } as const;

/**
 * The nav for a setting: null with Compañía (the shell keeps its own nav, untouched), else the three places and
 * Compañía one click away.
 */
export function screenNav(screen: Screen | null | undefined, language?: Language): { to: string; label: string; place: "teToca" | "pedir" | "producto" | "compania" }[] | null {
  if (!isNewScreen(screen)) return null;
  const w = W(language);
  return (["teToca", "pedir", "producto", "compania"] as const).map((place) => ({ to: SCREEN_PATHS[place], label: w.nav[place], place }));
}

/** What the index route renders: the old Inicio with Compañía, Te toca with the new screen. */
export const homeOf = (screen: Screen | null | undefined): "inicio" | "teToca" => (isNewScreen(screen) ? "teToca" : "inicio");

// ---- the owner's words, clean

const KEY = /\(?\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+(?:-\d+)*\b\)?/g;
// A branch-looking token: a slash between lowercase parts, with a digit, hyphen or a known prefix.
const BRANCH = /(?:^|\s)\(?((?:jl|feat|feature|fix|hotfix|chore|plania|borrador|release|bugfix)\/[\w./-]+|[a-z0-9._-]*[-\d][a-z0-9._-]*\/[a-z0-9._/-]+)\)?(?=\s|$|[.,;:])/g;

/** A title or sentence as the owner reads it: ticket keys and branch names taken out, spaces mended. */
export function ownerLine(s: string | null | undefined): string {
  return (s ?? "")
    .replace(KEY, "")
    .replace(BRANCH, " ")
    .replace(/\s+([.,;:·])/g, "$1")
    .replace(/^[\s:·—–-]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// ---- the header

export type PlanFacts = { five_hour_pct: number | null; seven_day_pct: number | null; resets_at: string | null; state: "ok" | "warn" | "stopped" | "unknown" };
export type NobodyFacts = { project: string; title: string; who: string | null };
export type WatchFacts = { checked_at: string | null; nobody: NobodyFacts[] };
export type StoppedFacts = { paused: boolean; since: string | null };

const clock = (iso: string, language: Language, timeZone?: string) =>
  new Intl.DateTimeFormat(FALLBACK_LOCALES[language], { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));

/** «45 s», «3 min», «2 h». */
export function spanText(ms: number, language?: Language): string {
  const w = W(language);
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return w.seconds(s);
  if (s < 3600) return w.minutes(Math.floor(s / 60));
  return w.hours(Math.floor(s / 3600));
}

/** «Ventana: 42% usado · semana: 18%», and when the window comes back if it is at its limit. */
export function planLine(p: PlanFacts | null | undefined, language: Language = getLanguage(), timeZone?: string): { text: string; tone: "ok" | "warn" | "stop" | "idle" } {
  const w = W(language);
  if (!p) return { text: `${w.planWindowUnknown} · ${w.planWeekUnknown}`, tone: "idle" };
  const win = p.five_hour_pct == null ? w.planWindowUnknown : w.planWindow(Math.round(p.five_hour_pct));
  const week = p.seven_day_pct == null ? w.planWeekUnknown : w.planWeek(Math.round(p.seven_day_pct));
  const parts = [win, week];
  if (p.state === "stopped") {
    parts.push(w.planStopped);
    if (p.resets_at) parts.push(w.planResets(clock(p.resets_at, language, timeZone)));
  }
  return { text: parts.join(" · "), tone: p.state === "stopped" ? "stop" : p.state === "warn" ? "warn" : p.state === "unknown" ? "idle" : "ok" };
}

/**
 * «Nada atascado · revisado hace 40 s», from the turn watchdog's last pass. When some steps are nobody's, how many
 * and for whom instead: «2 cosas quietas · revisado hace 40 s» with «1 espera a Taller · 1 sin nadie que la mueva».
 */
export function watchLine(f: WatchFacts | null | undefined, nowMs: number, language?: Language): { text: string; detail: string | null; stuck: boolean } {
  const w = W(language);
  if (!f?.checked_at) return { text: w.calmUnknown, detail: null, stuck: false };
  const span = spanText(nowMs - new Date(f.checked_at).getTime(), language);
  if (!f.nobody.length) return { text: w.calm(span), detail: null, stuck: false };
  const by = new Map<string | null, number>();
  for (const n of f.nobody) by.set(n.who ? ownerLine(n.who) || null : null, (by.get(n.who ? ownerLine(n.who) || null : null) ?? 0) + 1);
  const parts = [...by.entries()].filter(([who]) => who !== null).map(([who, n]) => w.stuckFor(n, who!));
  const none = by.get(null);
  if (none) parts.push(w.stuckNobody(none));
  return { text: w.stuck(f.nobody.length, span), detail: parts.join(" · "), stuck: true };
}

/** The line under the header while everything is stopped (null when it is not). */
export function stoppedLine(s: StoppedFacts | null | undefined, language: Language = getLanguage(), timeZone?: string): string | null {
  if (!s?.paused) return null;
  const w = W(language);
  return s.since ? w.stoppedSince(clock(s.since, language, timeZone)) : w.stoppedNoClock;
}

// ---- «Parar todo»'s answer

export type StoppedItem =
  | { kind: "run" | "queued"; who: string | null; what: string | null; project: string }
  | { kind: "container"; name: string }
  | { kind: "mission"; what: string; project: string }
  | { kind: "finishing"; what: string; project: string };
export type StopResult = { paused: true; stopped: StoppedItem[]; already: boolean };

/** What «Parar todo» stopped, one plain sentence each: who was working on what, never a key or a branch. */
export function stopLines(r: Pick<StopResult, "stopped">, language?: Language): string[] {
  const w = W(language);
  const people = r.stopped.filter((x): x is Extract<StoppedItem, { kind: "run" | "queued" }> => x.kind === "run" || x.kind === "queued");
  const containers = r.stopped.filter((x) => x.kind === "container").length;
  const finishing = r.stopped.filter((x): x is Extract<StoppedItem, { kind: "finishing" }> => x.kind === "finishing");
  const missions = r.stopped.filter((x): x is Extract<StoppedItem, { kind: "mission" }> => x.kind === "mission");
  const counted = people.length + containers + missions.length;
  if (counted === 0 && finishing.length === 0) return [w.stopNothing];
  const lines = counted ? [w.stopDone(counted)] : [];
  for (const x of people) {
    const who = ownerLine(x.who) || w.someone;
    const what = ownerLine(x.what);
    const project = ownerLine(x.project);
    if (x.kind === "run") lines.push(what ? w.stopRun(who, what, project) : w.stopRunNoTask(who, project));
    else lines.push(what ? w.stopQueued(who, what, project) : w.stopQueuedNoTask(who, project));
  }
  for (const m of missions) lines.push(w.stopMission(ownerLine(m.what), ownerLine(m.project)));
  if (containers) lines.push(w.stopContainer(containers));
  for (const f of finishing) lines.push(w.stopFinishing(ownerLine(f.what), ownerLine(f.project)));
  return lines;
}

// ---- Te toca: the facts the server sends

export type BehaviourFacts = { id: string; text: string; state: "proposed" | "approved" | "retired" };
export type UndoFacts = { data_changes: number; service: string | null; manual_rollback: boolean; env: string | null };
export type CardFacts =
  | { kind: "antes"; id: string; project: string; project_title: string; key: string; title: string; behaviours: BehaviourFacts[]; more: number; what_happens: WhatHappensRead | null; round: RoundRead | null }
  | { kind: "listo"; id: string; project: string; project_title: string; key: string; title: string; actions: string[]; preview_url: string | null; branch?: string | null }
  | { kind: "siempre"; id: string; project: string; project_title: string; key: string; title: string; fixed: FixedKindWord[]; actions: string[]; branch?: string | null }
  | { kind: "publicar"; id: string; project: string; project_title: string; steps: number; undo: UndoFacts; from?: string; into?: string; env_name?: string }
  | { kind: "deshacer"; id: string; project: string; project_title: string; at: string; undo: UndoFacts }
  | { kind: "pensarlo"; id: string; project: string; project_title: string; key: string; question: string; options: PensarloOption[]; pick: number; why: string }
  | { kind: "pregunta"; id: string; project: string; project_title: string; key: string; question: string; options: { n: number; label: string }[] };

export type Place = "antes" | "listo" | "siempre";
export const placeOf = (c: CardFacts): Place => (c.kind === "antes" ? "antes" : c.kind === "listo" ? "listo" : "siempre");

/** The three kinds of card in their order, each with its title; empty kinds left out. */
export function teTocaGroups(cards: CardFacts[], language?: Language): { place: Place; title: string; cards: CardFacts[] }[] {
  const w = W(language);
  return (["antes", "listo", "siempre"] as const).map((place) => ({ place, title: w.kinds[place], cards: cards.filter((c) => placeOf(c) === place) })).filter((g) => g.cards.length > 0);
}

export function teTocaHead(cards: CardFacts[], language?: Language): string {
  const w = W(language);
  return cards.length ? w.teTocaCount(cards.length) : w.teTocaEmpty;
}

// ---- «Antes de empezar»

/** The most behaviours one card shows: the planner's rule (kit/functions/planner.md), kept by the screen too. */
export const BEHAVIOURS_PER_CARD = 3;

export type AntesControl = { behaviour: string; action: "approve" | "send_back"; label: string };
export type AntesView = {
  title: string;
  project: string;
  lead: string;
  behaviours: { id: string; text: string; state: BehaviourFacts["state"]; status: string | null }[];
  more: string | null;
  controls: AntesControl[];
  whatHappens: { title: string; sections: { title: string; text: string }[] } | null;
  borradores: { title: string; sketches: { id: string; title: string; summary: string; keep: string | null }[] } | null;
};

/**
 * One card of behaviours for a change. At most three are shown (what the server sent beyond that, or more proposed
 * later, is a count); each proposed one gets its own «Sí, así» and «Así no»: there is no control that approves more than
 * one behaviour, on this card or anywhere on the screen.
 */
export function antesCard(c: Extract<CardFacts, { kind: "antes" }>, language?: Language): AntesView {
  const w = W(language);
  const shown = c.behaviours.filter((b) => b.state !== "retired").slice(0, BEHAVIOURS_PER_CARD);
  const extra = Math.max(0, c.behaviours.filter((b) => b.state !== "retired").length - shown.length) + Math.max(0, c.more);
  const controls: AntesControl[] = shown
    .filter((b) => b.state === "proposed")
    .flatMap((b) => [
      { behaviour: b.id, action: "approve" as const, label: w.approve },
      { behaviour: b.id, action: "send_back" as const, label: w.sendBack },
    ]);
  const round = c.round && c.round.status === "open" ? c.round : null;
  return {
    title: ownerLine(c.title),
    project: ownerLine(c.project_title),
    lead: w.antesLead,
    behaviours: shown.map((b) => ({ id: b.id, text: ownerLine(b.text), state: b.state, status: b.state === "approved" ? w.approved : null })),
    more: extra ? w.moreProposed(extra) : null,
    controls,
    whatHappens: c.what_happens ? { title: w.whatHappens, sections: whatHappensSections(c.what_happens, language).map((s) => ({ title: s.title, text: ownerLine(s.text) })) } : null,
    borradores: round
      ? {
          title: w.borradores,
          sketches: round.sketches
            .filter((s) => s.status === "done")
            .map((s) => ({ id: s.id, title: sketchTitle(s, language), summary: ownerLine(s.summary), keep: w.keep })),
        }
      : null,
  };
}

// ---- «Listo para ver»

export type Act = { action: "aceptar" | "fusionar" | "cambios"; label: string };
export type ListoView = { title: string; project: string; lead: string; acts: Act[]; previewLabel: string | null };

/** The accept act this card offers: the decision's own (fusionar for a PR, aceptar otherwise), never both. */
const acceptOf = (actions: string[]): "aceptar" | "fusionar" | null => (actions.includes("fusionar") ? "fusionar" : actions.includes("aceptar") ? "aceptar" : null);

export function listoCard(c: Extract<CardFacts, { kind: "listo" }>, language?: Language): ListoView {
  const w = W(language);
  const accept = acceptOf(c.actions);
  const acts: Act[] = [...(accept ? [{ action: accept, label: w.accept }] : []), ...(c.actions.includes("cambios") ? [{ action: "cambios" as const, label: w.askChanges }] : [])];
  return { title: ownerLine(c.title), project: ownerLine(c.project_title), lead: w.listoLead, acts, previewLabel: c.preview_url ? w.seeIt : null };
}

// ---- «Siempre me pregunta»

/** Whether a release can be undone, and the sentence that says so. Data changes never can; a service only when Plania
 *  knows its way back (one of the services whose rollback restores the last version, or the owner's own command). */
export const SERVICES_WITH_UNDO = ["vercel", "netlify", "render", "cloudflare", "github_releases"] as const;
export function releaseUndo(u: UndoFacts, language?: Language): { canUndo: boolean; line: string } {
  const w = W(language);
  if (u.data_changes > 0) return { canUndo: false, line: w.cannotUndoData };
  if (u.service && (SERVICES_WITH_UNDO as readonly string[]).includes(u.service)) return { canUndo: true, line: w.canUndo };
  if (u.manual_rollback) return { canUndo: true, line: w.canUndoManual };
  return { canUndo: false, line: w.cannotUndoService };
}

export type PublicarView = { title: string; steps: string; dbWarning: string | null; undo: string; canUndo: boolean; act: string };
/** Publicar: the database warning when the release changes data (how many changes ride in it) and whether it can be undone. */
export function publicarCard(c: Extract<CardFacts, { kind: "publicar" }>, language?: Language): PublicarView {
  const w = W(language);
  const u = releaseUndo(c.undo, language);
  return { title: w.publicarTitle(ownerLine(c.project_title)), steps: w.publicarSteps(c.steps), dbWarning: c.undo.data_changes > 0 ? w.dbWarning(c.undo.data_changes) : null, undo: u.line, canUndo: u.canUndo, act: w.publicar };
}

/** Deshacer: a card only while the release can be undone; null otherwise (the button never shows for one that cannot). */
export function deshacerCard(c: Extract<CardFacts, { kind: "deshacer" }>, nowMs: number, language?: Language): { title: string; lead: string; undo: string; act: string } | null {
  const u = releaseUndo(c.undo, language);
  if (!u.canUndo) return null;
  const w = W(language);
  return { title: w.deshacerTitle(ownerLine(c.project_title)), lead: w.deshacerLead(spanText(nowMs - new Date(c.at).getTime(), language)), undo: u.line, act: w.undo };
}

/** A short code the screen shows before a delete: four letters and digits from the card's id, the same on both sides. */
const CODE_CHARS = "ACDEFHJKMNPRTUVWXY34679";
export function deleteCode(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += CODE_CHARS[h % CODE_CHARS.length];
    h = Math.floor(h / CODE_CHARS.length) || Math.imul(h + i + 1, 2654435761) >>> 0;
  }
  return out;
}
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
/** The name typed matches the thing's name (accents, case and spaces aside) and the code is the one shown. */
export const deleteConfirmed = (typed: { name: string; code: string }, name: string, id: string): boolean =>
  fold(typed.name) !== "" && fold(typed.name) === fold(name) && typed.code.trim().toUpperCase() === deleteCode(id);

export type SiempreView = { title: string; project: string; why: string[]; acts: Act[]; borrar: { name: string; code: string; ask: string; act: string } | null };
/**
 * A change of one of the four fixed kinds. Deleting data asks for the name and the code before its Borrar; the others
 * keep Aceptar. Pedir cambios stays on every one.
 */
export function siempreCard(c: Extract<CardFacts, { kind: "siempre" }>, language?: Language): SiempreView {
  const w = W(language);
  const name = ownerLine(c.title);
  const deletes = c.fixed.includes("deleting_data");
  const accept = acceptOf(c.actions);
  const changes = c.actions.includes("cambios") ? [{ action: "cambios" as const, label: w.askChanges }] : [];
  return {
    title: name,
    project: ownerLine(c.project_title),
    why: c.fixed.map((k) => w.fixedWhy[k]),
    acts: deletes || !accept ? changes : [{ action: accept, label: w.accept }, ...changes],
    borrar: deletes && accept ? { name, code: deleteCode(c.id), ask: w.borrarAsk(name, deleteCode(c.id)), act: w.borrar } : null,
  };
}

/** Pensarlo mejor's question: its options (two at most) with their worst case and way back, and the judge's pick. */
export function pensarloCard(c: Extract<CardFacts, { kind: "pensarlo" }>, language?: Language): { title: string; lead: string; question: string; options: { n: number; title: string; lines: string[]; act: string; picked: boolean }[]; pick: string } {
  const w = W(language);
  const p = words(PENSARLO_WORDS, language);
  return {
    title: p.title,
    lead: w.pensarloLead,
    question: ownerLine(c.question),
    options: c.options.slice(0, 2).map((o, i) => ({
      n: i + 1,
      title: p.option(i + 1, ownerLine(o.title)),
      lines: [ownerLine(o.what), p.worst(ownerLine(o.worst_case)), o.can_undo ? p.undo(ownerLine(o.undo)) : p.noUndo(ownerLine(o.undo))],
      act: w.pick(i + 1),
      picked: i === c.pick,
    })),
    pick: p.pick(c.pick + 1, ownerLine(c.why)),
  };
}

/** Any other question that waits for him (a night mission that failed raises one): its options, or his own words. */
export function preguntaCard(c: Extract<CardFacts, { kind: "pregunta" }>, language?: Language): { title: string; project: string; options: { n: number; label: string }[]; placeholder: string; send: string } {
  const w = W(language);
  return { title: ownerLine(c.question), project: ownerLine(c.project_title), options: c.options.map((o) => ({ n: o.n, label: ownerLine(o.label) })), placeholder: w.sendBackPlaceholder, send: w.sendBackSave };
}

// ---- Pedir: pins on a screenshot

export const PINS_MAX = 6;
export const PIN_NOTE_MAX = 140;
export type Pin = { x: number; y: number; note: string };

/** A tap on the picture as a pin: its place in whole percent of the picture, inside it. */
export function pinAt(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  const clamp = (v: number) => Math.min(100, Math.max(0, Math.round(v)));
  return { x: clamp(((clientX - box.left) / Math.max(1, box.width)) * 100), y: clamp(((clientY - box.top) / Math.max(1, box.height)) * 100) };
}

/** The pins as lines that travel in the request's own words, so whoever reads it sees each mark and its note. */
export function pinsText(pins: Pin[], language?: Language): string {
  if (!pins.length) return "";
  const w = W(language);
  return [w.pinsHead, ...pins.slice(0, PINS_MAX).map((p, i) => w.pinLine(i + 1, p.x, p.y, p.note.trim().slice(0, PIN_NOTE_MAX) || w.pinNoNote))].join("\n");
}

/** The request as it is sent: the owner's words, then the pins, within the ask limit (the words are cut, never the pins). */
export function requestWithPins(text: string, pins: Pin[], max: number, language?: Language): string {
  const block = pinsText(pins, language);
  if (!block) return text.slice(0, max);
  const room = Math.max(0, max - block.length - 2);
  return `${text.trim().slice(0, room)}\n\n${block}`;
}
