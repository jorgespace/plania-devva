// PLA-I104: Equipo › Revisiones, the pure part: what a lesson's row offers about its check, what a refusal says, and
// (PLA-I104-5) the stream's numbers. Tested without a browser (test/i104-revisiones-ui.test.ts). No "@/" imports.
import { FALLBACK_LOCALES } from "./locale.js";
import { getLanguage, words, type Language } from "./i18n.js";
import { REVISIONES_WORDS } from "./revisiones-words.js";

export type LessonCheckState = { repeats?: { flagged: boolean }; check?: { id: string; state: string; name: string } | null; check_asked?: boolean };

/** What a lesson's row offers about becoming a check (frame A1): the button only on a flagged lesson with no check
 *  yet; while the PO writes, a line; once there is one, the way to it. */
export function lessonCheckOffer(l: LessonCheckState): { kind: "none" } | { kind: "ask" } | { kind: "asked" } | { kind: "proposal"; id: string } | { kind: "check"; id: string; name: string } {
  if (l.check) return l.check.state === "proposed" ? { kind: "proposal", id: l.check.id } : { kind: "check", id: l.check.id, name: l.check.name };
  if (l.check_asked) return { kind: "asked" };
  return l.repeats?.flagged ? { kind: "ask" } : { kind: "none" };
}

/** A refused decision on a proposal, in words. */
export function checkError(code: string | null, field = "", language: Language = getLanguage()): string | null {
  if (!code) return null;
  const w = words(REVISIONES_WORDS, language);
  const f = w.errors[code];
  return f ? f(field) : w.failed(code);
}

/** A refused «Volverla revisión», in words. */
export function askError(code: string | null, language: Language = getLanguage()): string | null {
  if (!code) return null;
  const w = words(REVISIONES_WORDS, language);
  return w.askErrors[code] ?? w.errors[code]?.("") ?? w.failed(code);
}

/** The two places the owner chooses between; a photo proposal keeps its own. */
export const placesOf = (runsOn: string): string[] => (runsOn === "photo" ? ["photo"] : ["product_test", "plania_step"]);

// ---- PLA-I104-5: the page drawn (frames B1 and B2)

export type StreamCheck = { id: string; name: string; state: string; runs_on: string; counts: { caught_month: number } };
export type Grate = { id: string; name: string; kind: "active" | "off" | "photo"; caught: number };
export const STREAM_MAX = 6;

/** One grate per check that stands in the stream: the ones on and the ones off (a proposal is not there yet, a
 *  retired one is gone). At most STREAM_MAX are drawn; the rest stay in the list. */
export function streamOf(checks: StreamCheck[]): { grates: Grate[]; more: number } {
  const standing = checks.filter((c) => c.state === "active" || c.state === "off");
  const grates = standing.slice(0, STREAM_MAX).map((c) => ({ id: c.id, name: c.name, kind: c.state === "off" ? ("off" as const) : c.runs_on === "photo" ? ("photo" as const) : ("active" as const), caught: c.counts.caught_month }));
  return { grates, more: standing.length - grates.length };
}

/** What a catch is called on the card: the step in its own words, else the first line the check printed. Never a key. */
export function catchTitle(c: { task_title?: string | null; detail: string | null }, language: Language = getLanguage()): string {
  const first = (c.detail ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  return c.task_title?.trim() || first?.slice(0, 120) || words(REVISIONES_WORDS, language).aStep;
}
/** The line the check printed, when the title is the step's. */
export function catchLine(c: { task_title?: string | null; detail: string | null }): string | null {
  if (!c.task_title?.trim()) return null;
  const first = (c.detail ?? "").split("\n").map((l) => l.trim()).find(Boolean);
  return first ? first.slice(0, 160) : null;
}

/** «sirvió», or who said it did not: the owner («lo marcaste tú») or the agent it caught, by its seat's name. */
export function catchVerdict(c: { not_useful: { by: string } | null }, seatName: (role: string) => string, language: Language = getLanguage()): string {
  const w = words(REVISIONES_WORDS, language);
  if (!c.not_useful) return w.useful;
  return w.wasNotUseful(c.not_useful.by === "owner" ? null : seatName(c.not_useful.by));
}

/** The head of a check that is off: by itself or by the owner, with the day. */
export function offHead(c: { off_reason: string | null; off_at?: string | null }, language: Language = getLanguage()): string {
  const w = words(REVISIONES_WORDS, language);
  const t = c.off_at ? new Date(c.off_at) : null;
  const day = t && Number.isFinite(t.getTime()) ? t.toLocaleDateString(FALLBACK_LOCALES[language], { day: "numeric", month: "short" }).replace(".", "") : "";
  const line = (c.off_reason === "noisy" ? w.offSelf : w.offByYou)(day);
  return day ? line : line.replace(/\s·\s$/, "");
}

/** What the owner may do with an off check, in order. With a fix: turn it on with it, edit it. Without: ask for one
 *  (unless the PO is already writing it) and turn it on as it was. Retiring is always last. */
export function offActions(c: { fix: unknown; fix_asked?: boolean }): ("on-fix" | "edit-fix" | "ask-fix" | "on" | "retire")[] {
  return c.fix ? ["on-fix", "edit-fix", "retire"] : [...(c.fix_asked ? [] : (["ask-fix"] as const)), "on", "retire"];
}
