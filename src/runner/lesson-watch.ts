// PLA-I67-5: watch and clean what an agent learned.
//   Repeats. The owner marks a lesson's correction as having come back (counts at once); a reflector «repeats lesson X»
//   verdict is only a suggestion until the owner confirms it (decision on PLA-I67-5: the trial over real corrections
//   was not run). REPEAT_FLAG confirmed repeats flag the lesson: rewrite it, merge it into a skill, or retire it.
//   Merge. The lesson becomes one line of a skill under «Lessons from the owner» (a new skill version through
//   editSkill; a factory skill gets the owner's copy), or a skill of its own; the lesson is retired.
//   Budget. The text a run always carries (role prompt, «tu manera», the skill list, lessons, reference notes) has a
//   cap of ALWAYS_ON_WORDS words. Lessons fill what is left, newest confirmed first; when the active lessons want more
//   room than that, the page proposes consolidating them into a skill.
//   PLA-I82-26 (guided test 4, owner's call 2026-12-01): a role prompt near the cap left lessons no room at all (the
//   PO's prompt is ~1,240 words; a build seat carried 1.4 of its 4 approved lessons on average), so an approved
//   lesson silently stopped reaching runs. Lessons now always keep LESSON_FLOOR_WORDS of room, even past the cap.
//   Expiry. An active lesson not carried, confirmed or kept in EXPIRY_DAYS is proposed for retirement; nothing is
//   removed without the owner.
//   History. One list per agent of what changed, when and by whom, read from the rows that already record it.
import { carriedReferences } from "../references/store.js";
import { MAX_CARRIED_REFERENCES } from "./references.js";
import type { Db } from "../db/client.js";
import type { Agent, Lesson } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { lte } from "../store/types.js";
import { roleOf, writeVia, type RunnerRole } from "./limits.js";
import { rolePrompt } from "./prompts.js";
import { createSkill, editSkill, inScope, seatOf, skillCard, type ResolvedSkill } from "./skills.js";
import type { Decider } from "./lessons.js";

export const REPEAT_FLAG = 2;
export const EXPIRY_DAYS = 90;
export const ALWAYS_ON_WORDS = 1500;
export const MERGED_HEADING = "## Lessons from the owner";

export const wordsIn = (text: string | null | undefined): number => (text ? text.split(/\s+/).filter(Boolean).length : 0);
// A skill's line in the run prompt is its slug and description (kitLines).
export const skillLineWords = (s: Pick<ResolvedSkill, "slug" | "when">): number => 2 + wordsIn(s.when.slice(0, 240));
export const lessonLineWords = (l: { text: string; applies_when: string | null }): number => 1 + wordsIn(l.text) + (l.applies_when ? 1 + wordsIn(l.applies_when) : 0);

// ---- Repeats

const owned = async (db: Db | Q, id: string): Promise<Lesson> => {
  const l = await readerOf(db).get("lessons", { id });
  if (!l) throw new ToolError("LESSON_NOT_FOUND", { lesson: id });
  return l;
};

export async function markRepeat(db: Db, lessonId: string, by: Decider, input: { task_key?: string | null; words?: string | null } = {}, now: Date = new Date()): Promise<void> {
  if (!by.owner) throw new ToolError("LESSON_OWNER_ONLY", { lesson: lessonId });
  const l = await owned(db, lessonId);
  if (l.state !== "active") throw new ToolError("LESSON_STATE", { lesson: lessonId, state: l.state, action: "repeat" });
  await writeVia(db, (uow) => uow.insert("lessonRepeats", { lessonId, taskKey: input.task_key?.trim() || null, words: input.words?.trim().slice(0, 600) || null, by: "owner", confirmed: true, createdAt: now }), l.projectId ?? undefined);
}

// The reflector's «repeats lesson X»: a suggestion only.
// lesson_repeats_feedback_unique is partial (not kept by the store): one suggestion per correction, asked in the write.
export async function suggestRepeat(db: Db | Q, lessonId: string, fb: { id: string; taskKey: string | null; words: string }): Promise<void> {
  await writeVia(db, async (uow) => {
    if (!(await uow.get("lessonRepeats", { feedbackId: fb.id }))) await uow.insert("lessonRepeats", { lessonId, feedbackId: fb.id, taskKey: fb.taskKey, words: fb.words.slice(0, 600), by: "reflector", confirmed: false });
  });
}

// PLA-I82-26 (guided test 4): the owner approved «toma la captura en una pantalla que exista» after El Probador sent a
// delivery back for a sample page that answered 404; a later run of the same seat made the same sample and got the
// same refusal, and nothing said a lesson was broken. When El Probador sends a delivery back, the seat's active
// lessons born on a ticket that El Probador had refused for the same mistake (same page and status, or the same
// words) are reported: a repeat suggestion the owner confirms on the lesson's page (like the reflector's), and the
// lessons' words for the note that goes back to the seat.
export function mistakeSignature(error: string): string {
  // A page and its HTTP status, whatever verb the install's language puts between them («/x respondió 404»).
  const page = /(\/[^\s\u00ab\u00bb"',;]*)\s+\S+\s+([1-5]\d{2})\b/.exec(error);
  if (page) return `${page[2]} ${page[1]!.replace(/\/[0-9a-f-]{8,}(?=\/|$)/gi, "/:id")}`;
  return error
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, ":id")
    .replace(/\d+/g, "n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export async function lessonsBrokenBy(db: Db, p: { id: string }, seat: string | null, t: { key: string }, error: string): Promise<{ id: string; text: string }[]> {
  if (!seat) return [];
  const sign = mistakeSignature(error);
  const r = readerOf(db);
  const active = await r.find("lessons", { agentId: seat, state: "active" });
  const out: { id: string; text: string }[] = [];
  for (const l of active) {
    if (!l.taskKey) continue;
    const before = (await r.find("events", { projectId: p.id, taskKey: l.taskKey, type: "probador.returned", createdAt: lte(l.createdAt) })).map((e) => ({
      error: typeof e.payload?.error === "string" ? e.payload.error : null,
    }));
    if (!before.some((x) => x.error && mistakeSignature(x.error) === sign)) continue;
    await writeVia(db, (uow) => uow.insert("lessonRepeats", { lessonId: l.id, taskKey: t.key, words: `El Probador: ${error}`.slice(0, 600), by: "reflector", confirmed: false }));
    out.push({ id: l.id, text: l.text });
  }
  return out;
}

export async function confirmRepeat(db: Db, repeatId: string, yes: boolean, by: Decider, now: Date = new Date()): Promise<void> {
  if (!by.owner) throw new ToolError("LESSON_OWNER_ONLY", { repeat: repeatId });
  const r = await readerOf(db).get("lessonRepeats", { id: repeatId });
  if (!r) throw new ToolError("LESSON_NOT_FOUND", { repeat: repeatId });
  await writeVia(db, (uow) => uow.update("lessonRepeats", { id: repeatId }, yes ? { confirmed: true } : { dismissedAt: now }));
}

export type RepeatView = { confirmed: number; flagged: boolean; suggested: { id: string; task_key: string | null; words: string | null }[]; last: { task_key: string | null; words: string | null; at: string } | null };

export async function repeatsOf(db: Db | Q, ids: string[]): Promise<Map<string, RepeatView>> {
  const out = new Map<string, RepeatView>();
  if (ids.length === 0) return out;
  const rows = await readerOf(db).find("lessonRepeats", { lessonId: ids, dismissedAt: null }, { orderBy: [{ column: "createdAt", desc: true }] });
  for (const id of ids) {
    const mine = rows.filter((r) => r.lessonId === id);
    const confirmed = mine.filter((r) => r.confirmed);
    out.set(id, {
      confirmed: confirmed.length,
      flagged: confirmed.length >= REPEAT_FLAG,
      suggested: mine.filter((r) => !r.confirmed).map((r) => ({ id: r.id, task_key: r.taskKey, words: r.words })),
      last: confirmed[0] ? { task_key: confirmed[0].taskKey, words: confirmed[0].words, at: confirmed[0].createdAt.toISOString() } : null,
    });
  }
  return out;
}

// ---- Merge into a skill

// skill: an existing skill's slug (owner or factory); null makes a new skill of the lesson alone.
export async function mergeLesson(db: Db, project: string, agent: string, lessonId: string, skill: string | null, by: Decider, env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): Promise<string> {
  if (!by.owner) throw new ToolError("LESSON_OWNER_ONLY", { lesson: lessonId });
  const l = await owned(db, lessonId);
  if (l.state !== "active") throw new ToolError("LESSON_STATE", { lesson: lessonId, state: l.state, action: "merge" });
  let slug: string;
  if (skill) {
    const card = await skillCard(db, project, agent, skill, env);
    const line = `- ${l.text}${l.appliesWhen ? ` (${l.appliesWhen})` : ""}`;
    const body = card.body.includes(MERGED_HEADING) ? `${card.body.trimEnd()}\n${line}` : `${card.body.trimEnd()}\n\n${MERGED_HEADING}\n\n${line}`;
    await editSkill(db, project, agent, skill, { body }, env);
    slug = skill;
  } else {
    const name = l.text.length > 60 ? `${l.text.slice(0, 59).trimEnd()}…` : l.text;
    slug = await createSkill(db, project, agent, { name, description: l.appliesWhen || l.text, body: l.text }, env);
  }
  await writeVia(db, (uow) => uow.update("lessons", { id: lessonId }, { state: "retired", mergedInto: slug, decidedAt: now, updatedAt: now }), l.projectId ?? undefined);
  return slug;
}

// ---- Expiry

export async function lastCarried(db: Db | Q, ids: string[]): Promise<Map<string, Date>> {
  if (ids.length === 0) return new Map();
  // The newest run_knowledge row of each lesson.
  const out = new Map<string, Date>();
  for (const k of await readerOf(db).find("runKnowledge", { kind: "lesson", item: ids })) {
    const at = out.get(k.item);
    if (!at || k.createdAt.getTime() > at.getTime()) out.set(k.item, k.createdAt);
  }
  return out;
}

export function retirementDue(l: Pick<Lesson, "state" | "approvedAt" | "lastConfirmedAt" | "keptAt" | "createdAt">, carried: Date | undefined, now: Date): boolean {
  if (l.state !== "active") return false;
  const times = [l.approvedAt, l.lastConfirmedAt, l.keptAt, carried, l.createdAt].filter((d): d is Date => !!d).map((d) => d.getTime());
  return now.getTime() - Math.max(...times) > EXPIRY_DAYS * 86_400_000;
}

export async function keepLesson(db: Db, id: string, by: Decider, now: Date = new Date()): Promise<void> {
  if (!by.owner) throw new ToolError("LESSON_OWNER_ONLY", { lesson: id });
  const l = await owned(db, id);
  if (l.state !== "active") throw new ToolError("LESSON_STATE", { lesson: id, state: l.state, action: "keep" });
  await writeVia(db, (uow) => uow.update("lessons", { id }, { keptAt: now, updatedAt: now }), l.projectId ?? undefined);
}

// ---- Budget

export type Budget = { budget: number; role: number; manner: number; skills: number; references: number; lessons: number; lessons_wanted: number; used: number; room_for_lessons: number; over: boolean };

// The words a run of this agent always carries, apart from its lessons. Role prompt from the same place the runner reads it.
export async function fixedWords(db: Db, a: Agent, skillsCarried: Pick<ResolvedSkill, "slug" | "when">[], env: NodeJS.ProcessEnv = process.env): Promise<{ role: number; manner: number; skills: number; references: number }> {
  const role = roleOf(a);
  const prompt = role ? await rolePrompt(db, role as RunnerRole, env).catch(() => null) : null;
  // PLA-I67-4: each reference the run carries adds its manifest line (title and the owner's note, plus the path).
  const refs = a.projectId ? await carriedReferences(db, a.projectId, a.id, MAX_CARRIED_REFERENCES).catch(() => []) : [];
  return { role: wordsIn(prompt?.markdown), manner: wordsIn(a.manner), skills: skillsCarried.reduce((n, s) => n + skillLineWords(s), 0), references: refs.reduce((n, r) => n + wordsIn(`${r.title} ${r.note}`) + 4, 0) };
}

export const LESSON_FLOOR_WORDS = 300;
export const lessonRoomOf = (fixed: { role: number; manner: number; skills: number; references: number }, budget = ALWAYS_ON_WORDS): number =>
  Math.max(LESSON_FLOOR_WORDS, budget - fixed.role - fixed.manner - fixed.skills - fixed.references);

export function budgetOf(fixed: { role: number; manner: number; skills: number; references: number }, carriedLessons: { text: string; applies_when: string | null }[], wantedLessons: { text: string; applies_when: string | null }[], budget = ALWAYS_ON_WORDS): Budget {
  const lessonsUsed = carriedLessons.reduce((n, l) => n + lessonLineWords(l), 0);
  const wanted = wantedLessons.reduce((n, l) => n + lessonLineWords(l), 0);
  const used = fixed.role + fixed.manner + fixed.skills + fixed.references + lessonsUsed;
  return { budget, ...fixed, lessons: lessonsUsed, lessons_wanted: wanted, used, room_for_lessons: lessonRoomOf(fixed, budget), over: wanted + fixed.role + fixed.manner + fixed.skills + fixed.references > budget };
}

// ---- History

export type HistoryItem = { at: string; kind: "skill_new" | "skill_version" | "skill_deleted" | "lesson_proposed" | "lesson_taught" | "lesson_approved" | "lesson_retired" | "lesson_merged" | "lesson_rejected" | "lesson_once" | "lesson_repeat" | "manner"; what: string; n?: number; by: "owner" | "plania" | "factory" };

export async function historyOf(db: Db, project: string, agent: string, limit = 12): Promise<HistoryItem[]> {
  const a = await seatOf(db, project, agent);
  const out: HistoryItem[] = [];
  const r = readerOf(db);
  const mine = (await r.find("skills")).filter((s) => inScope(s, a));
  if (mine.length) {
    const vs = await r.find("skillVersions", { skillId: mine.map((s) => s.id) }, { orderBy: [{ column: "createdAt", desc: true }], limit: 40 });
    for (const v of vs) {
      if (v.author === "factory") continue;
      out.push({ at: v.createdAt.toISOString(), kind: v.n === 1 ? "skill_new" : "skill_version", what: v.name, n: v.n, by: "owner" });
    }
    for (const s of mine.filter((x) => x.archivedAt)) {
      const v = vs.find((x) => x.skillId === s.id);
      out.push({ at: s.archivedAt!.toISOString(), kind: "skill_deleted", what: v?.name ?? s.slug, by: "owner" });
    }
  }
  const ls = await r.find("lessons", { agentId: a.id }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 40 });
  for (const l of ls) {
    out.push({ at: l.createdAt.toISOString(), kind: l.proposedBy === "owner" ? "lesson_taught" : "lesson_proposed", what: l.text, by: l.proposedBy === "owner" ? "owner" : "plania" });
    if (l.decidedAt && l.proposedBy !== "owner") {
      const kind = l.mergedInto ? "lesson_merged" : ({ active: "lesson_approved", retired: "lesson_retired", rejected: "lesson_rejected", "one-off": "lesson_once", expired: null, proposed: null } as const)[l.state];
      if (kind) out.push({ at: l.decidedAt.toISOString(), kind, what: l.mergedInto ? `${l.text} → ${l.mergedInto}` : l.text, by: "owner" });
    } else if (l.decidedAt && (l.state === "retired" || l.mergedInto) && l.proposedBy === "owner") {
      out.push({ at: l.decidedAt.toISOString(), kind: l.mergedInto ? "lesson_merged" : "lesson_retired", what: l.mergedInto ? `${l.text} → ${l.mergedInto}` : l.text, by: "owner" });
    }
  }
  if (ls.length) {
    const reps = await r.find("lessonRepeats", { lessonId: ls.map((l) => l.id), confirmed: true }, { limit: 40 });
    for (const x of reps) out.push({ at: x.createdAt.toISOString(), kind: "lesson_repeat", what: ls.find((l) => l.id === x.lessonId)?.text ?? "", by: x.by === "owner" ? "owner" : "plania" });
  }
  if (a.mannerUpdatedAt) out.push({ at: a.mannerUpdatedAt.toISOString(), kind: "manner", what: "", by: "owner" });
  return out.sort((x, y) => y.at.localeCompare(x.at)).slice(0, limit);
}
