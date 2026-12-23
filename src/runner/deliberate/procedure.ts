// PLA-I3-16 «Pensarlo mejor»: the procedure, in code. The order, what each run may see, and that each run happens once
// are decided here, never by a prompt (docs/deliberate.md).
//
//   1. Two or three drafts. Every draft's prompt is built before any draft starts, from the same facts and one side
//      each (kit/deliberate/sides.json), so no draft's prompt can hold another's answer. Each is a new run through the
//      ThinkEngine (engine.ts: a clean context, no tools, no session).
//   2. One critic, a new run that saw none of them being written: it gets the step, the facts and the finished drafts as
//      A, B, C, without the side each looked from or anything of how it was written, and says what is wrong with each.
//   3. One judge, a new run: the facts with the pinned decisions by id, the drafts, the critic's notes and the written
//      rubric (kit/deliberate/rubric.md). The code then runs the checks of shape.ts on its answer.
//
// No debate rounds: the steps run once each, in that order, and every run is counted against runsFor(drafts), at most
// RUNS_PER_USE; a run past it, or a second run with the same label, throws before it starts. A run that fails is not
// retried: the use fails.
import type { Language } from "../../language.js";
import { ownerLanguage } from "../owner-language.js";
import { DRAFTS_MAX, DRAFTS_MIN, RUNS_PER_USE, runsFor } from "./caps.js";
import type { ThinkCall, ThinkEngine } from "./engine.js";
import { rubricOf, systemOf, type Side, type Step } from "./kit.js";
import { CRITIC_SCHEMA, DRAFT_SCHEMA, JUDGE_SCHEMA, LETTERS, checkJudge, parseCritic, parseDraft, type CriticNotes, type Draft, type JudgeAnswer } from "./shape.js";

/** What every run may read: the step, the question, the facts, the owner's pinned decisions. */
export type Facts = { step: { title: string; scope: string | null }; question: string; facts: string[]; pinned: { id: string; line: string }[] };

/** One run, as kept for audit: exactly what it was given and what it answered. */
export type RunRecord = {
  seq: number;
  step: Step;
  label: string;
  side: string | null;
  systemVersion: string;
  prompt: string;
  output: unknown;
  tokens: number | null;
  ok: boolean;
  error: string | null;
};

export type Outcome =
  | { ok: true; drafts: { side: string; draft: Draft }[]; critic: CriticNotes; judge: JudgeAnswer; pinnedIds: Record<string, string>; runs: RunRecord[] }
  | { ok: false; reason: string; detail: string | null; runs: RunRecord[] };

export class DebateRefused extends Error {}

const pinnedLabel = (i: number) => `D${i + 1}`;

function factsBlock(f: Facts, withIds: boolean): string {
  return [
    `The step: ${f.step.title}`,
    f.step.scope?.trim() ? `What the ticket says about it:\n${f.step.scope.trim()}` : "",
    `The question the owner faces: ${f.question}`,
    f.facts.length ? `Facts you may rely on:\n${f.facts.map((x) => `- ${x}`).join("\n")}` : "Facts you may rely on: none beyond the above.",
    f.pinned.length ? `Decisions the owner pinned, which every way must keep:\n${f.pinned.map((d, i) => `- ${withIds ? `${pinnedLabel(i)}: ` : ""}${d.line}`).join("\n")}` : "Decisions the owner pinned: none.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const draftText = (d: Draft) =>
  [`Title: ${d.title}`, `What: ${d.what}`, `Worst case: ${d.worst_case}`, `Can be undone: ${d.can_undo ? "yes" : "no"}`, `Undo: ${d.undo}`, d.risks.length ? `Other risks: ${d.risks.join(" / ")}` : ""].filter(Boolean).join("\n");

const languageLine = (language: Language) => `Write every text the owner reads in plain ${ownerLanguage(language)}.`;

export function draftPrompt(f: Facts, side: Side, language: Language): string {
  return [factsBlock(f, false), `Your side: ${side.title}. ${side.lens}`, languageLine(language)].join("\n\n");
}

export function criticPrompt(f: Facts, drafts: Draft[]): string {
  return [factsBlock(f, false), "The finished drafts:", ...drafts.map((d, i) => `Draft ${LETTERS[i]}\n${draftText(d)}`)].join("\n\n");
}

export function judgePrompt(f: Facts, drafts: Draft[], critic: CriticNotes, rubric: string, language: Language): string {
  return [
    factsBlock(f, true),
    "The drafts:",
    ...drafts.map((d, i) => `Draft ${LETTERS[i]}\n${draftText(d)}`),
    `The critic's notes:\n${critic.notes.map((n) => `Draft ${n.draft}:\n${n.wrong.map((w) => `- ${w}`).join("\n")}`).join("\n")}`,
    `The rubric:\n${rubric}`,
    f.pinned.length ? `Answer for every pinned decision by its id: ${f.pinned.map((_, i) => pinnedLabel(i)).join(", ")}.` : "There are no pinned decisions: answer pinned with an empty list.",
    languageLine(language),
  ].join("\n\n");
}

export async function deliberate(
  input: { facts: Facts; sides: Side[]; language: Language },
  engine: ThinkEngine,
  opts: { env?: NodeJS.ProcessEnv; onRun?: (r: RunRecord) => Promise<void> } = {},
): Promise<Outcome> {
  const { facts, sides, language } = input;
  if (sides.length < DRAFTS_MIN || sides.length > DRAFTS_MAX || runsFor(sides.length) > RUNS_PER_USE) throw new DebateRefused(`sides: ${sides.length}`);
  const cap = runsFor(sides.length);
  const runs: RunRecord[] = [];
  const labels = new Set<string>();
  const env = opts.env ?? process.env;

  // Every run goes through here: counted, once per label, recorded whatever it answers.
  const run = async (call: ThinkCall, side: string | null, systemVersion: string): Promise<{ ok: true; output: unknown } | { ok: false; error: string }> => {
    if (labels.has(call.label) || labels.size >= cap) throw new DebateRefused(`${call.label}: run ${labels.size + 1} of ${cap}`);
    labels.add(call.label);
    const seq = labels.size;
    let rec: RunRecord;
    let out: { ok: true; output: unknown } | { ok: false; error: string };
    try {
      const r = await engine(call);
      rec = { seq, step: call.step, label: call.label, side, systemVersion, prompt: call.prompt, output: r.output, tokens: r.tokens, ok: true, error: null };
      out = { ok: true, output: r.output };
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      rec = { seq, step: call.step, label: call.label, side, systemVersion, prompt: call.prompt, output: null, tokens: null, ok: false, error };
      out = { ok: false, error };
    }
    runs.push(rec);
    await opts.onRun?.(rec);
    return out;
  };
  const fail = (reason: string, detail: string | null): Outcome => ({ ok: false, reason, detail, runs });

  // 1. The drafts: every prompt fixed before the first starts.
  const draftSystem = systemOf("draft", env);
  const calls = sides.map((s, i) => ({ side: s, call: { step: "draft" as const, label: `draft ${LETTERS[i]}`, system: draftSystem.text, prompt: draftPrompt(facts, s, language), schema: DRAFT_SCHEMA } }));
  // PLA-I86-5 (8 GB Mac): one draft after another, never two `claude` of this feature at once; a failed draft ends the
  // use before the next starts. Each is still a clean context: its prompt was fixed above, before the first ran.
  const drafts: { side: string; draft: Draft }[] = [];
  for (const [i, { side, call }] of calls.entries()) {
    const a = await run(call, side.key, draftSystem.version);
    if (!a.ok) return fail("draft_failed", `${calls[i]!.call.label}: ${a.error}`);
    const d = parseDraft(a.output);
    if (!d.ok) return fail("draft_invalid", `${calls[i]!.call.label}: ${d.reason}`);
    drafts.push({ side: calls[i]!.side.key, draft: d.draft });
  }

  // 2. The critic: the finished drafts only.
  const criticSystem = systemOf("critic", env);
  const c = await run({ step: "critic", label: "critic", system: criticSystem.text, prompt: criticPrompt(facts, drafts.map((d) => d.draft)), schema: CRITIC_SCHEMA }, null, criticSystem.version);
  if (!c.ok) return fail("critic_failed", c.error);
  const critic = parseCritic(c.output, drafts.length);
  if (!critic.ok) return fail("critic_invalid", critic.reason);

  // 3. The judge, with the rubric; then the code's checks.
  const judgeSystem = systemOf("judge", env);
  const rubric = rubricOf(env);
  const j = await run(
    { step: "judge", label: "judge", system: judgeSystem.text, prompt: judgePrompt(facts, drafts.map((d) => d.draft), critic.notes, rubric.text, language), schema: JUDGE_SCHEMA },
    null,
    `${judgeSystem.version}+${rubric.version}`,
  );
  if (!j.ok) return fail("judge_failed", j.error);
  const pinnedIds = Object.fromEntries(facts.pinned.map((d, i) => [pinnedLabel(i), d.id]));
  const checked = checkJudge(j.output, { drafts: drafts.length, pinned: Object.keys(pinnedIds), language });
  if (!checked.ok) return fail(checked.reason, checked.detail ?? null);
  return { ok: true, drafts, critic: critic.notes, judge: checked.answer, pinnedIds, runs };
}
