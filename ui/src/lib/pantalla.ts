// PLA-I86-11 (fork PLA-I3-17): the owner's new screen as pure data (docs/screen.md). GET /api/screen sends the facts (header, cards); these
// builders turn them into what the page shows, every word from lib/pantalla-words.ts. The server imports the shared
// rules too (the delete code, the stop lines, the nav), so both sides say and check the same thing.
// Never a ticket key, branch name or command in an output: titles pass through ownerLine, and the builders never read
// the branch fields a fact carries. test/screen-words.test.ts feeds them data full of keys and branches.
// No "@/" imports: node tests read this file directly.
import { getLanguage, words, type Language } from "./i18n.js";
import { FALLBACK_LOCALES } from "./locale.js";
import { PANTALLA_WORDS, type FixedKindWord } from "./pantalla-words.js";
import { sketchTitle, whatHappensSections, type RoundRead, type WhatHappensRead } from "./borradores.js";
const W = (language: Language = getLanguage()) => words(PANTALLA_WORDS, language);

// ---- the nav

/** The paths of the screen. The home stays Inicio (the logo); Te toca has a page of its own. */
// PLA-373: pedir is kept only so its old address redirects (App.tsx); the page is gone.
export const SCREEN_PATHS = { teToca: "/te-toca", pedir: "/pedir", compania: "/ceo" } as const;

/**
 * The header's nav: Proyectos, then Te toca (PLA-372: the projects first, Compañía named Proyectos; PLA-373: no Pedir page since
 * Proyectos has its own Pedir, and no switch: this is the only screen).
 */
export function screenNav(language?: Language): { to: string; label: string; place: "teToca" | "compania" }[] {
  const w = W(language);
  return (["compania", "teToca"] as const).map((place) => ({ to: SCREEN_PATHS[place], label: w.nav[place], place }));
}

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
  // A «Pensarlo mejor» use (PLA-I86-5, its question as «what»), stopped.
  | { kind: "thinking"; what: string; project: string };
export type StopResult = { paused: true; stopped: StoppedItem[]; already: boolean };

/** What «Parar todo» stopped, one plain sentence each: who was working on what, never a key or a branch. */
export function stopLines(r: Pick<StopResult, "stopped">, language?: Language): string[] {
  const w = W(language);
  const people = r.stopped.filter((x): x is Extract<StoppedItem, { kind: "run" | "queued" }> => x.kind === "run" || x.kind === "queued");
  const thinking = r.stopped.filter((x): x is Extract<StoppedItem, { kind: "thinking" }> => x.kind === "thinking");
  const counted = people.length + thinking.length;
  if (counted === 0) return [w.stopNothing];
  const lines = [w.stopDone(counted)];
  for (const x of people) {
    const who = ownerLine(x.who) || w.someone;
    const what = ownerLine(x.what);
    const project = ownerLine(x.project);
    if (x.kind === "run") lines.push(what ? w.stopRun(who, what, project) : w.stopRunNoTask(who, project));
    else lines.push(what ? w.stopQueued(who, what, project) : w.stopQueuedNoTask(who, project));
  }
  for (const f of thinking) lines.push(w.stopThinking(ownerLine(f.what), ownerLine(f.project)));
  return lines;
}

// ---- Te toca: the facts the server sends

export type UndoFacts = { data_changes: number; service: string | null; manual_rollback: boolean; env: string | null };
// PLA-270, PLA-271: the delivery's test counts, the same record Compañía's card reads (null when none were counted).
export type TestCounts = { pass: number | null; fail: number | null };
export type CardFacts =
  | { kind: "antes"; id: string; project: string; project_title: string; key: string; title: string; what_happens: WhatHappensRead | null; round: RoundRead }
  | { kind: "listo"; id: string; project: string; project_title: string; key: string; title: string; actions: string[]; preview_url: string | null; branch?: string | null; tests?: TestCounts | null }
  | { kind: "siempre"; id: string; project: string; project_title: string; key: string; title: string; fixed: FixedKindWord[]; actions: string[]; branch?: string | null; tests?: TestCounts | null }
  | { kind: "publicar"; id: string; project: string; project_title: string; steps: number; undo: UndoFacts; from?: string; into?: string; env_name?: string }
  | { kind: "deshacer"; id: string; project: string; project_title: string; at: string; undo: UndoFacts }
  | { kind: "pregunta"; id: string; project: string; project_title: string; key: string; question: string; options: { n: number; label: string }[] }
  // PLA-I87-22: a plan the PO proposed for a request that waits for «Empezar» (it was only counted, so never seen).
  | { kind: "plan"; id: string; project: string; project_title: string; key: string; title: string; understood: string; steps: { title: string; done_when: string }[]; cost: string };

export type Place = "antes" | "listo" | "siempre";
export const placeOf = (c: CardFacts): Place => (c.kind === "antes" || c.kind === "plan" ? "antes" : c.kind === "listo" ? "listo" : "siempre");

export type PlanView = { title: string; project: string; lead: string; understood: string | null; steps: { title: string; doneWhen: string }[]; cost: string | null; start: string; no: string };

/** PLA-I87-22: the plan card: what the PO understood, its steps with what done means, the cost, Empezar and Así no. */
export function planCard(c: Extract<CardFacts, { kind: "plan" }>, language?: Language): PlanView {
  const w = W(language);
  // ownerLine pulls a «·» onto the word before it (its clean-up after a key is cut out); a plan's own «a · b» keeps its space.
  const line = (x: string) => ownerLine(x).replace(/(\S)·/g, "$1 ·");
  return {
    title: ownerLine(c.title),
    project: ownerLine(c.project_title),
    lead: w.planLead,
    understood: c.understood.trim() ? w.planUnderstood(line(c.understood)) : null,
    steps: c.steps.map((x) => ({ title: line(x.title), doneWhen: w.planDoneWhen(line(x.done_when)) })),
    cost: c.cost.trim() ? line(c.cost) : null,
    start: w.planStart,
    no: w.planNo,
  };
}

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

export type AntesView = {
  title: string;
  project: string;
  whatHappens: { title: string; sections: { title: string; text: string }[] } | null;
  borradores: { title: string; sketches: { id: string; title: string; summary: string; keep: string | null }[] } | null;
};

/** One card for a change that waits on the owner before it starts: an open sketch round, and what happens next. */
export function antesCard(c: Extract<CardFacts, { kind: "antes" }>, language?: Language): AntesView {
  const w = W(language);
  const round = c.round.status === "open" ? c.round : null;
  return {
    title: ownerLine(c.title),
    project: ownerLine(c.project_title),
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
export type ListoView = { title: string; project: string; lead: string; acts: Act[]; previewLabel: string | null; tests: string | null };

/** The accept act this card offers: the decision's own (fusionar for a PR, aceptar otherwise), never both. */
const acceptOf = (actions: string[]): "aceptar" | "fusionar" | null => (actions.includes("fusionar") ? "fusionar" : actions.includes("aceptar") ? "aceptar" : null);

/** PLA-270: «617 pasan · 0 fallan» when the delivery's record counted its tests; null otherwise. */
export function testsLine(t: TestCounts | null | undefined, language?: Language): string | null {
  if (!t || (t.pass == null && t.fail == null)) return null;
  return W(language).tests(t.pass ?? 0, t.fail ?? 0);
}

export function listoCard(c: Extract<CardFacts, { kind: "listo" }>, language?: Language): ListoView {
  const w = W(language);
  const accept = acceptOf(c.actions);
  const acts: Act[] = [...(accept ? [{ action: accept, label: w.accept }] : []), ...(c.actions.includes("cambios") ? [{ action: "cambios" as const, label: w.askChanges }] : [])];
  return { title: ownerLine(c.title), project: ownerLine(c.project_title), lead: w.listoLead, acts, previewLabel: c.preview_url ? w.seeIt : null, tests: testsLine(c.tests, language) };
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

export type SiempreView = { title: string; project: string; why: string[]; acts: Act[]; borrar: { name: string; code: string; ask: string; act: string } | null; tests: string | null };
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
    // PLA-271: Aceptar on a delivery takes it into the test copy; it never publishes, so a delivery is never told it does.
    why: c.fixed.map((k) => (k === "releases" ? w.deliveryReleases : w.fixedWhy[k])),
    acts: deletes || !accept ? changes : [{ action: accept, label: w.accept }, ...changes],
    borrar: deletes && accept ? { name, code: deleteCode(c.id), ask: w.borrarAsk(name, deleteCode(c.id)), act: w.borrar } : null,
    tests: testsLine(c.tests, language),
  };
}

/** Any other question that waits for him: its options, or his own words. */
export function preguntaCard(c: Extract<CardFacts, { kind: "pregunta" }>, language?: Language): { title: string; project: string; options: { n: number; label: string }[]; placeholder: string; send: string } {
  const w = W(language);
  return { title: ownerLine(c.question), project: ownerLine(c.project_title), options: c.options.map((o) => ({ n: o.n, label: ownerLine(o.label) })), placeholder: w.sendBackPlaceholder, send: w.sendBackSave };
}

// ---- a pile's peek row (mockup pass 1: the top card is open, the rest are one line each)

/** The title a closed card shows in its pile, and the short tag at its right. */
export function peekOf(c: CardFacts, language?: Language): { title: string; project: string; tag: string | null } {
  const w = W(language);
  const project = ownerLine(c.project_title);
  switch (c.kind) {
    case "antes": {
      const sketches = c.round.status === "open" ? c.round.sketches.filter((x) => x.status === "done").length : 0;
      return { title: ownerLine(c.title), project, tag: sketches ? w.tagSketches(sketches) : c.what_happens ? w.tagWhatHappens : null };
    }
    case "listo":
      return { title: ownerLine(c.title), project, tag: c.preview_url ? w.tagPreview : null };
    case "siempre":
      return { title: ownerLine(c.title), project, tag: c.fixed.length ? (c.fixed[0] === "releases" ? w.tagDeliveryReleases : w.tagFixed[c.fixed[0]!]) : null };
    case "publicar":
      return { title: w.publicarTitle(project), project, tag: w.tagPublicar };
    case "deshacer":
      return { title: w.deshacerTitle(project), project, tag: w.tagDeshacer };
    case "pregunta":
      return { title: ownerLine(c.question), project, tag: w.tagPregunta };
    case "plan":
      return { title: ownerLine(c.title), project, tag: w.tagPlan(c.steps.length) };
  }
}

