// PLA-I3-16 «Pensarlo mejor»: the shape of each run's answer, and the checks the code runs on the judge's. Pure: no
// store, no process. A check that fails ends the use as failed; nothing of it reaches the owner.
//
// The checks on the judge's answer (checkJudge), each with the reason it fails under:
//   too_many_options / no_options   one or two options, never more
//   unknown_draft                   each option comes from a draft that exists (the judge adds no way of its own)
//   no_worst_case                   each option names its worst case
//   no_undo                         each option says how to undo it, or says it cannot be undone
//   pinned_unanswered               every pinned decision the judge was given is answered for
//   pinned_conflict                 no option contradicts a pinned decision
//   bad_pick / why_not_one_sentence the pick is one of the options; the reason is one sentence
//   owner_words                     every text the owner reads keeps the screen's word rules (ownerWordProblems)
import type { Language } from "../../language.js";
import { technicalTerms } from "../../mcp/ask-guard.js";

export const LETTERS = ["A", "B", "C"] as const;
const TEXT_MAX = 700;

export type Draft = { title: string; what: string; worst_case: string; can_undo: boolean; undo: string; risks: string[] };
export type CriticNotes = { notes: { draft: string; wrong: string[] }[] };
export type JudgeOption = { from: string; title: string; what: string; worst_case: string; can_undo: boolean; undo: string };
export type JudgeAnswer = { options: JudgeOption[]; pick: number; why: string; pinned: { decision: string; conflicts_with: number[] }[] };

const str = { type: "string", minLength: 1, maxLength: TEXT_MAX } as const;

export const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "what", "worst_case", "can_undo", "undo", "risks"],
  properties: { title: { type: "string", minLength: 1, maxLength: 120 }, what: str, worst_case: str, can_undo: { type: "boolean" }, undo: str, risks: { type: "array", maxItems: 3, items: str } },
} as const;

export const CRITIC_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["notes"],
  properties: {
    notes: {
      type: "array",
      minItems: 1,
      maxItems: 3,
      items: { type: "object", additionalProperties: false, required: ["draft", "wrong"], properties: { draft: { type: "string", enum: [...LETTERS] }, wrong: { type: "array", minItems: 1, maxItems: 4, items: str } } },
    },
  },
} as const;

export const JUDGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["options", "pick", "why", "pinned"],
  properties: {
    options: {
      type: "array",
      minItems: 1,
      maxItems: 2,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from", "title", "what", "worst_case", "can_undo", "undo"],
        properties: { from: { type: "string", enum: [...LETTERS] }, title: { type: "string", minLength: 1, maxLength: 120 }, what: str, worst_case: str, can_undo: { type: "boolean" }, undo: str },
      },
    },
    pick: { type: "integer", minimum: 0, maximum: 1 },
    why: { type: "string", minLength: 1, maxLength: 300 },
    pinned: { type: "array", items: { type: "object", additionalProperties: false, required: ["decision", "conflicts_with"], properties: { decision: { type: "string" }, conflicts_with: { type: "array", items: { type: "integer" } } } } },
  },
} as const;

const text = (v: unknown, max = TEXT_MAX): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A draft's answer, or the reason it is not one. */
export function parseDraft(raw: unknown): { ok: true; draft: Draft } | { ok: false; reason: string } {
  const o = obj(raw);
  if (!o) return { ok: false, reason: "not_an_object" };
  const title = text(o.title, 120);
  const what = text(o.what);
  const worst = text(o.worst_case);
  const undo = text(o.undo);
  if (!title || !what) return { ok: false, reason: "missing_text" };
  if (!worst) return { ok: false, reason: "no_worst_case" };
  if (typeof o.can_undo !== "boolean" || !undo) return { ok: false, reason: "no_undo" };
  const risks = Array.isArray(o.risks) ? o.risks.map((r) => text(r)).filter((r): r is string => !!r).slice(0, 3) : [];
  return { ok: true, draft: { title, what, worst_case: worst, can_undo: o.can_undo, undo, risks } };
}

export function parseCritic(raw: unknown, drafts: number): { ok: true; notes: CriticNotes } | { ok: false; reason: string } {
  const o = obj(raw);
  if (!o || !Array.isArray(o.notes)) return { ok: false, reason: "not_an_object" };
  const letters = LETTERS.slice(0, drafts) as readonly string[];
  const notes: CriticNotes["notes"] = [];
  for (const n of o.notes) {
    const x = obj(n);
    const draft = typeof x?.draft === "string" ? x.draft : "";
    if (!letters.includes(draft)) return { ok: false, reason: "unknown_draft" };
    const wrong = Array.isArray(x?.wrong) ? x.wrong.map((w) => text(w)).filter((w): w is string => !!w).slice(0, 4) : [];
    if (!wrong.length) return { ok: false, reason: "empty_note" };
    notes.push({ draft, wrong });
  }
  if (letters.some((l) => !notes.some((n) => n.draft === l))) return { ok: false, reason: "draft_without_note" };
  return { ok: true, notes: { notes } };
}

// ---- The owner's words

// A ticket key (PLA-I3-16, TND-01-F2, PLA-158), a file name or path, the word sandbox.
const TICKET_KEY = /\b[A-Z][A-Z0-9]{1,9}-(?:[A-Z]{0,3}\d+)(?:-[A-Z]{0,3}\d+)*\b/;
const FILE = /\b[\w-]+\.(?:tsx?|jsx?|mjs|cjs|sql|json|md|py|rb|go|rs|ya?ml|toml|css|html|sh|env|lock)\b|(?:^|\s)\.{0,2}\/?(?:[\w@.-]+\/){2,}[\w@.-]*/i;
const SANDBOX = /\bsandbox\b/i;
// Short words that tell the two languages apart. A text the owner reads has more of his language's than of the other's.
const LANG_WORDS: Record<Language, Set<string>> = {
  es: new Set(["el", "la", "los", "las", "de", "del", "que", "y", "en", "un", "una", "se", "no", "por", "con", "para", "es", "lo", "su", "sus", "al", "si", "pero", "como", "hay", "puede", "sin", "datos"]),
  en: new Set(["the", "a", "an", "of", "and", "to", "in", "is", "it", "that", "this", "with", "for", "on", "be", "can", "will", "would", "are", "not", "if", "or", "by", "from", "data", "you", "your", "they"]),
};

/** What breaks the screen's word rules in a text the owner reads; empty when it reads as plain words in his language. */
export function ownerWordProblems(s: string, language: Language): string[] {
  const out: string[] = [];
  if (!s.trim()) return ["empty"];
  out.push(...technicalTerms(s));
  const key = TICKET_KEY.exec(s);
  if (key) out.push(`a ticket key: ${key[0]}`);
  const file = FILE.exec(s);
  if (file) out.push(`a file name: ${file[0].trim().slice(0, 60)}`);
  if (SANDBOX.test(s)) out.push("the word sandbox");
  const words = s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const other: Language = language === "es" ? "en" : "es";
  const mine = words.filter((w) => LANG_WORDS[language].has(w)).length;
  const theirs = words.filter((w) => LANG_WORDS[other].has(w)).length;
  if (words.length >= 4 && theirs > mine) out.push(`not in the owner's language (${language})`);
  return out;
}

// ---- The judge

export type JudgeCheck = { ok: true; answer: JudgeAnswer } | { ok: false; reason: string; detail?: string };

/** One sentence: no sentence end before its last character (a final period, question or exclamation mark is fine). */
export const oneSentence = (s: string): boolean => !/[.!?…](?=\s+\S)/.test(s.trim());

/** The checks the code runs on the judge's answer (see the top of this file). */
export function checkJudge(raw: unknown, ctx: { drafts: number; pinned: string[]; language: Language }): JudgeCheck {
  const o = obj(raw);
  if (!o || !Array.isArray(o.options)) return { ok: false, reason: "not_an_object" };
  if (o.options.length > 2) return { ok: false, reason: "too_many_options", detail: String(o.options.length) };
  if (o.options.length === 0) return { ok: false, reason: "no_options" };
  const letters = LETTERS.slice(0, ctx.drafts) as readonly string[];
  const options: JudgeOption[] = [];
  for (const [i, raw] of o.options.entries()) {
    const x = obj(raw);
    if (!x) return { ok: false, reason: "not_an_object", detail: `option ${i}` };
    const from = typeof x.from === "string" ? x.from : "";
    if (!letters.includes(from)) return { ok: false, reason: "unknown_draft", detail: `option ${i}: ${from}` };
    const title = text(x.title, 120);
    const what = text(x.what);
    if (!title || !what) return { ok: false, reason: "missing_text", detail: `option ${i}` };
    const worst = text(x.worst_case);
    if (!worst) return { ok: false, reason: "no_worst_case", detail: `option ${i}` };
    const undo = text(x.undo);
    if (typeof x.can_undo !== "boolean" || !undo) return { ok: false, reason: "no_undo", detail: `option ${i}` };
    options.push({ from, title, what, worst_case: worst, can_undo: x.can_undo, undo });
  }
  const pinned: JudgeAnswer["pinned"] = [];
  for (const p of Array.isArray(o.pinned) ? o.pinned : []) {
    const x = obj(p);
    if (!x || typeof x.decision !== "string") continue;
    const conflicts = Array.isArray(x.conflicts_with) ? x.conflicts_with.filter((n): n is number => Number.isInteger(n)) : [];
    pinned.push({ decision: x.decision, conflicts_with: conflicts });
  }
  const missing = ctx.pinned.filter((id) => !pinned.some((p) => p.decision === id));
  if (missing.length) return { ok: false, reason: "pinned_unanswered", detail: missing.join(", ") };
  const conflict = pinned.find((p) => ctx.pinned.includes(p.decision) && p.conflicts_with.some((n) => n >= 0 && n < options.length));
  if (conflict) return { ok: false, reason: "pinned_conflict", detail: conflict.decision };
  const pick = o.pick;
  if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 0 || pick >= options.length) return { ok: false, reason: "bad_pick", detail: String(pick) };
  const why = text(o.why, 300);
  if (!why) return { ok: false, reason: "missing_text", detail: "why" };
  if (!oneSentence(why)) return { ok: false, reason: "why_not_one_sentence" };
  const texts: [string, string][] = [["why", why]];
  for (const [i, op] of options.entries()) texts.push([`option ${i} title`, op.title], [`option ${i} what`, op.what], [`option ${i} worst_case`, op.worst_case], [`option ${i} undo`, op.undo]);
  for (const [where, t] of texts) {
    const problems = ownerWordProblems(t, ctx.language);
    if (problems.length) return { ok: false, reason: "owner_words", detail: `${where}: ${problems.join("; ")}` };
  }
  return { ok: true, answer: { options, pick, why, pinned } };
}
