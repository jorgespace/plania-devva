// PLA-I108-6: what «Al final» means (docs/asking.md, ADR 0014 as amended). Measured on one initiative: seven owner
// actions (build order, four accepts, the module review, publish). The owner's decision: no new control; a kind of work
// he put at «Al final» is approved step by step by the project's product owner, and he looks once, at the end.
//
//   stepAsking      (src/api/auto-accept.ts) the level that holds for one step, read from the step's own files (its
//                   commits on the initiative's one branch), so one risky file holds the step that touched it only
//   stepChecks      «are this step's checks green»: green, running (wait, never approve), failed or missing
//   predictAsks     when the plan is delivered: will this one need the owner before the end, and at which step
//   acceptHoldsOf   every time the automatic accept stopped on a step, why (event accept.held, written by
//                   holdOnStep in src/api/auto-accept.ts), for the step's page
// Beside it: src/asking/assumed.ts («Lo que asumí»), src/asking/po-duties.ts (the product owner's other two duties:
// the team's questions that are not human-only, and a step that failed twice), and in src/api/module-review.ts the
// owner's one card (finalFotos, finalCards).
//
// The approval itself is the automatic accept's own path (src/api/auto-accept.ts), made in the product owner's name
// (step.accepted / pr.merged with by "po") on a rule a machine can read: the step's checks are green on its last commit,
// every Done-when point is checked, and nothing in it is the owner's (a fixed kind, an open human-only question). No
// agent run is spent on a step that is plainly green; the product owner's run is spent where judgement is needed.
import type { Project, ProjectSettings, Task } from "../db/schema.js";
import type { Decision } from "../api/company-decisions.js";
import type { Q } from "../mcp/tx.js";
import { velocidadOf } from "../runner/velocidad.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import type { Row } from "../store/types.js";
import { classify } from "./kinds.js";
import { ROUTE_MISMATCH } from "../mcp/ideas.js";
import { anyAtEnd, storedLevel, type AskLevel, type AskingSettings, type FixedKind, type WorkKind } from "./levels.js";

type WithAsking = { asking?: AskingSettings } | null | undefined;

/** Who accepted a step without the owner: the product owner under «Al final». */
export const BY_PO = "po" as const;

export const AT_END_EV = {
  // On the step: the automatic accept stopped on it, and why (once per reason and delivery).
  held: "accept.held",
  // On the step: one of its open questions went to the product owner (payload question_id).
  question: "at_end.question_to_po",
  // On the step: it failed twice and went to the product owner (once per step; the second time it is the owner's).
  rescue: "at_end.step_to_po",
  // PLA-362: on the step: a question that went to the product owner came back to the owner (payload question_id, why).
  back: "at_end.question_back",
} as const;

export { anyAtEnd };

/** A step's kind from what is known without reading its files (work type, and what finish read from the diff). */
export const baseKindOf = (t: Pick<Task, "workType" | "cambio">): WorkKind => classify({ workType: t.workType, cambio: t.cambio, title: "", files: null }).base;

/** The level stored for a step's base kind: a cheap first answer, before any git read. */
export const quickLevel = (settings: WithAsking, t: Pick<Task, "workType" | "cambio">): AskLevel => storedLevel(settings, baseKindOf(t));

// ---- «are this step's checks green»

export type ChecksState = "green" | "running" | "failed" | "missing";

/** What the verification lane says about the step's delivered commit (commitChecks in
 *  src/runner/verification-hold.ts). unasked: the lane is not asked for this delivery. */
export type LaneChecks = "pass" | "running" | "failed" | "missing" | "unasked";

/**
 * The one read of a step's checks the product owner's approval stands on. Built on what the delivery card already
 * reads (the newest result) and on the result of the step's delivered commit. Both reads are handed in, so this module
 * stays a leaf.
 *   lane              PLA-I108 (join): the verification of the step's delivered commit (PLA-I108-8). It decides where
 *                     the lane is asked: queued or running waits, a failure or a run the machine could not make never
 *                     approves, no result where the delivery has a list never approves, a pass is the pass on the last
 *                     commit.
 *   passOnLastCommit  where the lane is not asked (no list, or the project keeps its checks inside finish): a pass on
 *                     record on the step's last commit (passOnHead in src/api/company-decisions.ts), as before.
 *   running   a check run is queued or under way (the lane's, the owner's or the team's run on the latest commit, CI
 *             pending): wait, never approve, and never call it a failure. oneBranch (PLA-348): a step of an
 *             initiative on one branch whose own commit the lane passed does not wait for the pull request's CI
 *   failed    the commit's checks or the newest result fail
 *   missing   no result, or no pass on the last commit, and nothing on its way
 *   green     a pass on the last commit, nothing failing, nothing running
 */
export async function stepChecks(d: Pick<Decision, "evidence" | "verify" | "checks">, passOnLastCommit: () => Promise<boolean>, lane?: () => Promise<LaneChecks>, o: { oneBranch?: boolean } = {}): Promise<ChecksState> {
  const l = lane ? await lane() : "unasked";
  // PLA-348: on an initiative's one branch the pull request's checks run on the branch's newest commit, which is
  // rarely this step's: every sibling that joins starts them again. Measured: steps whose own commit had passed in the
  // lane waited 4 to 7 minutes each for them. Once the lane passed the step's own commit they are not this step's wait
  // (the initiative's landing still waits for the pull request's checks, src/api/landing.ts).
  const ciRuns = d.checks?.ci === "pending" && !(o.oneBranch && l === "pass");
  if (l === "running" || d.verify || ciRuns) return "running";
  if (l === "failed" || d.checks?.ci === "failure") return "failed";
  if (l === "missing" || !d.evidence) return "missing";
  if (d.evidence.verdict === "fail" || (d.evidence.fail ?? 0) > 0) return "failed";
  if (d.evidence.verdict !== "pass") return "missing";
  return l === "pass" || (await passOnLastCommit()) ? "green" : "missing";
}

/** The step's open human-only question, if any: it is the owner's, whatever the level. */
export async function ownerQuestionOf(db: Q, taskId: string): Promise<{ id: string; question: string } | null> {
  const q = await readerOf(db).get("questions", { taskId, answeredAt: null, humanOnly: true });
  return q ? { id: q.id, question: q.question } : null;
}

// ---- PLA-I111-5: whether a finished initiative needs the owner's look at all, pure

/** A step the owner would look at: anything but no_se_ve (a screen, a behaviour, or a step finish could not read), or
 *  a step whose idea's route turned out wrong (route.mismatch, PLA-I111-6). An initiative of only internal steps that
 *  went in on green checks gets no module review and no photo pass. The four fixed kinds never reach this: a step of
 *  one of them is never accepted without the owner (auto-accept.ts). */
export const ownerLooks = (steps: readonly { cambio?: string | null; mismatch?: boolean }[]): boolean => steps.some((s) => s.cambio !== "no_se_ve" || !!s.mismatch);

/** The steps of these ids that carry a route.mismatch event (PLA-I111-6). */
export async function mismatchedOf(db: Q, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await readerOf(db).find("events", { type: ROUTE_MISMATCH, taskId: [...ids] });
  return new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x));
}

// ---- The prediction, pure

export type PlanStepFacts = { title: string; workType: string | null; cambio?: string | null; scope?: string | null; files: string[] | null };
// PLA-I111-3: mira, on a «siempre» step: true when the owner will be asked to look at photos of a screen, false when
// he accepts a behaviour he checks without a screen. A step that shows nothing (no_se_ve) never asks: it lands on green.
export type PrevisionPaso = { title: string; n: number; motivo: "fijo" | "siempre"; kinds: FixedKind[]; mira?: boolean };
/** al_final: nothing reaches the owner before the end (po: the product owner approves the steps; otherwise they go in
 *  under the project's own switches). pasos: these steps will ask, and why. */
export type Prevision = { kind: "al_final"; po: boolean } | { kind: "pasos"; pasos: PrevisionPaso[]; resto: number };

/**
 * When the plan is delivered: whether the initiative will need the owner before its end. A prediction: it reads the
 * plan's words and the files each step says it touches; the step's real files decide when it is delivered.
 *   - a step that names a fixed kind (by its files, or by its words when it names none) will ask;
 *   - a step of a kind at «Siempre» asks only where the project reviews every step and no switch accepts for him;
 *     a step whose plan says no_se_ve never asks, and only a screen step asks him to look at photos (PLA-I111-3).
 */
export function predictAsks(settings: (WithAsking & Pick<ProjectSettings, "auto_accept" | "velocidad">) | null | undefined, steps: PlanStepFacts[]): Prevision | null {
  if (!steps.length) return null;
  const perStep = velocidadOf(settings ?? {}).revision !== "por_modulo" && !settings?.auto_accept;
  const pasos: PrevisionPaso[] = [];
  let po = false;
  steps.forEach((s, i) => {
    const c = classify({ workType: s.workType, cambio: s.cambio ?? null, title: s.title, scope: s.scope ?? null, files: s.files?.length ? s.files : null });
    if (c.fixed.length) return void pasos.push({ title: s.title, n: i + 1, motivo: "fijo", kinds: c.fixed });
    const level = storedLevel(settings, c.base);
    if (level === "at_end") po = true;
    // PLA-I111-3: as the automatic accept does (auto-accept.ts), a step that shows nothing lands on green checks.
    else if (perStep && c.base !== "internal") pasos.push({ title: s.title, n: i + 1, motivo: "siempre", kinds: [], mira: c.base === "screen" });
  });
  return pasos.length ? { kind: "pasos", pasos, resto: steps.length - pasos.length } : { kind: "al_final", po };
}

const UNBUILT: readonly string[] = [ST.backlog, ST.ready, ST.inProgress, ST.blocked, ST.needsOwner, ST.onHold];

/** The prediction for an initiative's steps that are not delivered yet (null once none is left). */
export async function previsionOf(db: Q, p: Pick<Project, "settings">, initiativeId: string): Promise<Prevision | null> {
  const steps = await readerOf(db).find("tasks", { parentId: initiativeId, kind: "ticket" }, { orderBy: [{ column: "phase" }, { column: "key" }] });
  const left = steps.filter((s) => UNBUILT.includes(s.status));
  return predictAsks(p.settings, left.map((s) => ({ title: s.title, workType: s.workType, cambio: s.cambio, scope: s.scope, files: s.areas ?? null })));
}

// ---- Holds of the automatic accept, kept

export type AcceptHold = { at: string; reason: string; waits: boolean };

/** A step's recorded holds, newest first (at most 10). The step's page shows the newest. */
export async function acceptHoldsOf(db: Q, taskId: string): Promise<AcceptHold[]> {
  const rows = await readerOf(db).find("events", { taskId, type: AT_END_EV.held }, { orderBy: [{ column: "id", desc: true }], limit: 10 });
  return rows.map((r) => {
    const x = r.payload as { reason?: unknown; waits?: unknown };
    return { at: r.createdAt.toISOString(), reason: typeof x.reason === "string" ? x.reason : "", waits: x.waits === true };
  });
}

// ---- Questions that went to the product owner (src/asking/po-duties.ts routes them)

/** The open questions that went to the product owner, with when they went: id → routed at. A question that came back to
 *  the owner (PLA-362, AT_END_EV.back) is not the product owner's any more. */
export async function routedToPo(db: Q, taskIds?: readonly string[]): Promise<Map<string, Date>> {
  if (taskIds && !taskIds.length) return new Map();
  const rows = await poQuestions(db);
  const of = taskIds ? new Set(taskIds) : null;
  return new Map(rows.filter((r) => !of || of.has(r.question.taskId)).map((r) => [r.question.id, r.at]));
}

/** Each open question that went to the product owner and did not come back, with when it went and that event's payload. */
export async function poQuestions(db: Q): Promise<{ question: Row<"questions">; at: Date; payload: Record<string, unknown> }[]> {
  const r = readerOf(db);
  const went = await r.find("events", { type: [AT_END_EV.question, AT_END_EV.back] }, { orderBy: [{ column: "id" }] });
  if (!went.length) return [];
  const back = new Set(went.filter((e) => e.type === AT_END_EV.back).map((e) => e.payload.question_id));
  const open = new Map((await r.find("questions", { answeredAt: null })).map((q) => [q.id, q]));
  return went.flatMap((e) => {
    const question = e.type === AT_END_EV.question && !back.has(e.payload.question_id) ? open.get(String(e.payload.question_id)) : undefined;
    return question ? [{ question, at: e.createdAt, payload: e.payload }] : [];
  });
}

/** The ids of the open questions that went to the product owner: the owner's lists leave them out. */
export async function questionsWithPo(db: Q): Promise<Set<string>> {
  return new Set((await routedToPo(db)).keys());
}

/** The keys of the steps (per project slug) whose open questions are all with the product owner. */
export async function stepsWithPo(db: Q): Promise<Set<string>> {
  const routed = await questionsWithPo(db);
  if (!routed.size) return new Set();
  const r = readerOf(db);
  const open = await r.find("questions", { answeredAt: null });
  const taskById = new Map((await r.find("tasks", { id: [...new Set(open.map((q) => q.taskId))] })).map((t) => [t.id, t]));
  const slugOf = new Map((await r.find("projects")).map((p) => [p.id, p.slug]));
  const out = new Set<string>();
  const mine = new Set<string>();
  for (const q of open) {
    const t = taskById.get(q.taskId);
    const slug = t && slugOf.get(t.projectId);
    if (slug) (routed.has(q.id) ? out : mine).add(`${slug}/${t.key}`);
  }
  for (const k of mine) out.delete(k);
  return out;
}
