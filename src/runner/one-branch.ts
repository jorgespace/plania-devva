// PLA-I99-10 (ADR 0022): an initiative the runner builds is one branch, one worktree and one pull request; a step is a
// run of commits on it. Which initiatives: those whose first step is admitted while the project's
// settings.velocidad.una_rama is on and none of whose steps started in the old shape (a branch, a pull request or a
// claim workspace of its own). The decision is taken once, in admission's write, and its marker is one
// `initiative.one_branch` event on the initiative: every later read asks for it.
//
//   oneBranchOf(db, stepId)      the initiative a step builds on, when it carries the marker
//   decideOneBranch(tx, ...)     admission: puts the step's initiative on one branch when the setting says so
//   placeOf(...)                 where a step works: its own folder and branch, or its initiative's
import type { Q } from "../mcp/tx.js";
import { readerOf, uowOf } from "../store/port.js";
import { gt, ne, type Row } from "../store/types.js";
import { velocidadOf } from "./velocidad.js";
import { branchFor } from "./worktree.js";
import { earlyBranchOfInitiative } from "./stack.js";
import { ST } from "../state/status.js";

export const ONE_BRANCH_EVENT = "initiative.one_branch";
const ACTOR = { agent: "plania", session_id: "runner" };

// The newest event of one kind on a ticket.
const newestOn = async (db: Q, taskId: string, type: string): Promise<Row<"events"> | undefined> => (await readerOf(db).find("events", { taskId, type }, { orderBy: [{ column: "id", desc: true }], limit: 1 }))[0];

export type OneBranch = { initiativeId: string; key: string; branch: string };

/** The initiative a step builds on, when that initiative is on one branch. null: the step works the old way. */
export async function oneBranchOf(db: Q, stepId: string): Promise<OneBranch | null> {
  const r = readerOf(db);
  const parentId = (await r.get("tasks", { id: stepId }))?.parentId;
  if (!parentId) return null;
  const marker = await newestOn(db, parentId, ONE_BRANCH_EVENT);
  const ini = marker && (await r.get("tasks", { id: parentId }));
  if (!ini) return null;
  const branch = ini.branch?.trim() || String((marker.payload as { branch?: string }).branch ?? "").trim();
  return branch ? { initiativeId: ini.id, key: ini.key, branch } : null;
}

/** The facts the decision reads, apart from the store. */
export type OneBranchFacts = {
  setting: boolean;
  // The step's parent is an initiative that is not closed.
  initiative: { key: string; branch: string | null; status: string } | null;
  // The initiative carries the marker already.
  marked: boolean;
  // Its steps as they are: the branch, pull request and claim workspace branch each records.
  steps: { branch: string | null; prUrl: string | null; workspaceBranch: string | null }[];
  // The idea's branch the early skeleton was built on, when there is one.
  early: string | null;
  pattern: string | null;
};

/** Whether a step of an initiative already started in the old shape: one of them records a branch, a pull request or a
 *  workspace branch other than the initiative's own. */
export function startedOldShape(f: Pick<OneBranchFacts, "initiative" | "steps">): boolean {
  const own = f.initiative?.branch?.trim() || null;
  return f.steps.some((s) => !!s.prUrl?.trim() || [s.branch, s.workspaceBranch].some((b) => !!b?.trim() && b.trim() !== own));
}

/** The branch an initiative gets when it is put on one branch: the one set by hand, else the early skeleton's idea
 *  branch, else the project's pattern for its key. null: it stays in the old shape. */
export function oneBranchDecision(f: OneBranchFacts): string | null {
  if (!f.setting || !f.initiative || f.marked) return null;
  if (([ST.done, ST.wontDo] as string[]).includes(f.initiative.status)) return null;
  if (startedOldShape(f)) return null;
  return f.initiative.branch?.trim() || f.early || branchFor(f.initiative.key, f.pattern);
}

/**
 * Admission (inside its write): the step's initiative is put on one branch when the project's
 * setting is on, it has no marker yet and none of its steps started the old way. Writes the initiative's branch, the
 * branch registry row and the marker event. Returns the initiative's place, marked now or before; null for a step that
 * works the old way (a standalone ticket, an old-shape initiative, the setting off).
 */
export async function decideOneBranch(tx: Q, stepId: string, pattern: string | null): Promise<OneBranch | null> {
  const had = await oneBranchOf(tx, stepId);
  if (had) return had;
  const uow = uowOf(tx);
  const step = await uow.get("tasks", { id: stepId });
  if (!step?.parentId || step.kind !== "ticket") return null;
  const ini = await uow.get("tasks", { id: step.parentId });
  if (!ini || ini.kind !== "initiative") return null;
  const p = await uow.get("projects", { id: step.projectId });
  const setting = velocidadOf(p?.settings).una_rama;
  if (!setting) return null;
  // PLA-I99-12: one branch means one pull request, and it lands through GitHub. A project with no repository there (or
  // with no code at all) has nothing that could land it: its initiatives keep the old shape, where Aceptar closes a step.
  if (!p?.settings?.github?.repo || p.settings.local?.no_code) return null;
  const steps = await uow.find("tasks", { parentId: ini.id, kind: "ticket" });
  // PLA-I108-1: the skeleton's branch is the initiative's whichever step is admitted first, not only for step 1.
  const early = (await earlyBranchOfInitiative(tx, { projectId: step.projectId, key: ini.key }))?.branch ?? null;
  const branch = oneBranchDecision({
    setting,
    initiative: { key: ini.key, branch: ini.branch, status: ini.status },
    marked: false,
    steps: steps.map((s) => ({ branch: s.branch, prUrl: s.prUrl, workspaceBranch: s.workspace?.branch ?? null })),
    early,
    pattern,
  });
  if (!branch) return null;
  // Another live initiative owning the name keeps it: this one stays in the old shape rather than share a branch.
  const row = await uow.get("branches", { projectId: step.projectId, name: branch });
  const holder = row?.ownerTaskId && row.ownerTaskId !== ini.id ? await uow.get("tasks", { id: row.ownerTaskId }) : undefined;
  if (holder && holder.kind === "initiative" && holder.status !== ST.done && holder.status !== ST.wontDo) return null;
  if (ini.branch !== branch) {
    await uow.update("tasks", { id: ini.id }, { branch, version: ini.version + 1, updatedAt: uow.now });
    await uow.insert("events", { projectId: step.projectId, taskId: ini.id, taskKey: ini.key, type: "task.updated", actor: ACTOR, payload: { changes: { branch: [ini.branch, branch] }, via: "runner.one_branch" } });
  }
  if (row) await uow.update("branches", { projectId: step.projectId, name: branch }, { ownerTaskId: ini.id, updatedAt: uow.now });
  else await uow.insert("branches", { projectId: step.projectId, name: branch, ownerTaskId: ini.id });
  await uow.insert("events", { projectId: step.projectId, taskId: ini.id, taskKey: ini.key, type: ONE_BRANCH_EVENT, actor: ACTOR, payload: { branch, from: early ?? null, step_id: stepId } });
  return { initiativeId: ini.id, key: ini.key, branch };
}

/** Where a step works: its initiative's folder key and branch when the initiative is on one branch, else its own. */
export function placeOf(step: { key: string; branch: string | null }, one: OneBranch | null, pattern: string | null): { folderKey: string; branch: string; from: string | null } {
  if (one) return { folderKey: one.key, branch: one.branch, from: one.branch };
  return { folderKey: step.key, branch: step.branch?.trim() || branchFor(step.key, pattern), from: null };
}

// PLA-I99-11 (ADR 0022): what a step of an initiative on one branch delivers and how it is accepted.
//   step.commits {from, to, branch}: written by finish. to: the commit its result names; from: where the step started,
//     the newest `to` any step of the initiative recorded before it (null: the branch's own start, off the start branch).
//   step.accepted {commit, by}: written by Aceptar and the automatic accept, which merge nothing.
export const STEP_COMMITS_EVENT = "step.commits";
export const STEP_ACCEPTED_EVENT = "step.accepted";

export type StepRange = { from: string | null; to: string; branch: string };

/** One commit, whether a delivery named it by its short or its whole sha. */
const shaEq = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** A step's newest recorded commit range, or null. PLA-377: a commit delivered twice, short and then whole, used to
 *  record an empty range (short..whole) over the real one; the real one, which ends at that same commit, is read. */
export async function stepRangeOf(db: Q, stepId: string): Promise<StepRange | null> {
  const rows = await readerOf(db).find("events", { taskId: stepId, type: STEP_COMMITS_EVENT }, { orderBy: [{ column: "id", desc: true }] });
  const ranges = rows.map((e) => e.payload as Partial<StepRange>);
  const newest = ranges[0];
  if (!newest?.to) return null;
  const empty = (r: Partial<StepRange>) => !!r.from && !!r.to && shaEq(r.from, r.to);
  const p = (empty(newest) && ranges.find((r) => r.to && shaEq(r.to, newest.to!) && !empty(r))) || newest;
  return { from: p.from ?? null, to: p.to!, branch: p.branch ?? "" };
}

/** Where the next delivery on an initiative's branch starts: the newest `to` any of its steps recorded. */
export async function branchEndOf(db: Q, initiativeId: string): Promise<string | null> {
  const r = readerOf(db);
  const steps = (await r.find("tasks", { parentId: initiativeId })).map((t) => t.id);
  const [e] = await r.find("events", { taskId: steps, type: STEP_COMMITS_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  return ((e?.payload as { to?: string } | undefined)?.to ?? null) || null;
}

// PLA-I108-12 (ADR 0024): a step built in a folder of its own is joined onto the initiative's branch when it is
// delivered (src/runner/integrate-step.ts), and each join leaves one `step.integrated` event on the step:
//   {own, commit, onto, mode, branch, step_branch}: its own last commit, the commit the branch got (the merge commit, or
//   `own` itself when the branch could simply move forward), and the branch's tip before.
// Its range is then from the tip before its first join since its last delivery to the commit of its last join: the
// first parent's side of the merge, so `from..to` is still exactly this step's commits (and the merge commit), and its
// diff exactly what the step changed, whatever its siblings joined in between.
export const STEP_INTEGRATED_EVENT = "step.integrated";

/** Where the range of a step joined from its own folder starts, when `to` is the commit its newest join made.
 *  undefined: `to` is not a join's commit (a step built in the initiative's folder). */
export async function integratedStartOf(db: Q, stepId: string, to: string): Promise<string | null | undefined> {
  const last = await newestOn(db, stepId, STEP_COMMITS_EVENT);
  const joins = await readerOf(db).find("events", { taskId: stepId, type: STEP_INTEGRATED_EVENT, id: gt(last?.id ?? 0) }, { orderBy: [{ column: "id" }] });
  const newest = joins[joins.length - 1]?.payload as { commit?: string } | undefined;
  if (!newest?.commit || !shaEq(newest.commit, to)) return undefined;
  return ((joins[0]!.payload as { onto?: string | null }).onto ?? null) || null;
}

/** PLA-I109-1: the step's own last commit behind `head`, when `head` is the commit a join made on the initiative's
 *  branch (a merge commit, or its own commit moved forward); null when no join made `head`. A look photo of the step's
 *  own commit is current for that head: the merge adds the siblings' work, not this step's. */
export async function ownCommitOf(db: Q, stepId: string, head: string): Promise<string | null> {
  const joins = await readerOf(db).find("events", { taskId: stepId, type: STEP_INTEGRATED_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 20 });
  for (const j of joins) {
    const p = j.payload as { own?: string; commit?: string } | null;
    if (p?.commit && p.own && shaEq(p.commit, head)) return p.own;
  }
  return null;
}

/** Where a delivery of `to` starts: the tip its join found (a step from its own folder), else the branch's end so far. */
async function rangeStart(db: Q, stepId: string, initiativeId: string, to: string): Promise<string | null> {
  const joined = await integratedStartOf(db, stepId, to);
  return joined !== undefined ? joined : branchEndOf(db, initiativeId);
}

/** The range finish records for a step on one branch delivering `to`: from the branch's end so far (a re-delivery after
 *  a change asked starts on top of any later step's commits). Null when `to` is the commit it already ends at. */
export async function nextStepRange(db: Q, stepId: string, one: { initiativeId: string; branch: string }, to: string): Promise<StepRange | null> {
  const had = await stepRangeOf(db, stepId);
  if (had && shaEq(had.to, to)) return null;
  return { from: await rangeStart(db, stepId, one.initiativeId, to), to, branch: one.branch };
}

// PLA-I99-12 (ADR 0022): what the landing of an initiative's one pull request reads.
// PLA-I111-5: cambio, what finish read the step to be (no_se_ve: nothing to look at).
export type LandStep = { id: string; key: string; title: string; status: string; ownerAgent: string | null; version: number; prUrl: string | null; cambio: string | null; to: string | null; deliveredAt: Date | null; accepted: { commit: string | null; by: string } | null };

/** Whether an initiative carries the one-branch marker. */
export async function isOneBranch(db: Q, initiativeId: string): Promise<boolean> {
  return (await readerOf(db).count("events", { taskId: initiativeId, type: ONE_BRANCH_EVENT })) > 0;
}

/** The steps of an initiative on one branch (Won't do left out), each with its newest range and whether it is accepted
 *  at that range: a step.accepted written after its newest step.commits. A step sent back and delivered again with new
 *  commits is not accepted until it is accepted again. */
export async function landStepsOf(db: Q, initiativeId: string): Promise<LandStep[]> {
  const r = readerOf(db);
  const rows = await r.find("tasks", { parentId: initiativeId, kind: "ticket", status: ne(ST.wontDo) }, { orderBy: [{ column: "phase" }, { column: "key" }] });
  const recorded = await r.find("events", { taskId: rows.map((s) => s.id), type: [STEP_COMMITS_EVENT, STEP_ACCEPTED_EVENT, "task.status"] }, { orderBy: [{ column: "id", desc: true }] });
  const out: LandStep[] = [];
  for (const s of rows) {
    const mine = recorded.filter((e) => e.taskId === s.id);
    const c = mine.find((e) => e.type === STEP_COMMITS_EVENT);
    const a = mine.find((e) => e.type === STEP_ACCEPTED_EVENT);
    const d = mine.find((e) => e.type === "task.status" && e.payload.to === ST.inReview);
    const ap = a?.payload as { commit?: string | null; by?: string } | undefined;
    const current = !!a && Number(a.id) > Number(c?.id ?? 0);
    const times = [c?.createdAt, d?.createdAt].filter((x): x is Date => !!x).map((x) => x.getTime());
    out.push({
      id: s.id,
      key: s.key,
      title: s.title,
      status: s.status,
      ownerAgent: s.ownerAgent,
      version: s.version,
      prUrl: s.prUrl,
      cambio: s.cambio,
      to: ((c?.payload as { to?: string } | undefined)?.to ?? null) || null,
      deliveredAt: times.length ? new Date(Math.max(...times)) : null,
      accepted: current ? { commit: ap?.commit ?? null, by: ap?.by ?? "screen" } : null,
    });
  }
  return out;
}

const LANDED_STEP: readonly string[] = [ST.merged, ST.released, ST.done];
/** Every step is accepted at its last commit (or landed already, as a step with no code does), and at least one waits
 *  on the pull request: the initiative's one pull request may land. */
export const readyToLand = (steps: Pick<LandStep, "status" | "accepted">[]): boolean =>
  steps.length > 0 && steps.every((s) => LANDED_STEP.includes(s.status) || (s.status === ST.inReview && !!s.accepted)) && steps.some((s) => s.status === ST.inReview);

/** The newest delivered step: the one whose range ends the branch (the newest step.commits among its steps). A clash
 *  with the start branch, a red check or a review on the initiative's pull request is this step's to fix. */
export async function newestDeliveredStep(db: Q, initiativeId: string): Promise<{ id: string; key: string; to: string | null } | null> {
  const r = readerOf(db);
  const steps = new Map((await r.find("tasks", { parentId: initiativeId, kind: "ticket", status: ne(ST.wontDo) })).map((t) => [t.id, t.key]));
  const [e] = await r.find("events", { taskId: [...steps.keys()], type: STEP_COMMITS_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  return e?.taskId ? { id: e.taskId, key: steps.get(e.taskId)!, to: ((e.payload as { to?: string }).to ?? null) || null } : null;
}

const sameSha = (a: string, b: string) => a.startsWith(b.slice(0, 7)) || b.startsWith(a.slice(0, 7));

/** Whose a red check or a review on a pull request is. A pull request linked to an initiative on one branch (or to one
 *  of its steps) answers to the newest delivered step when the head is that step's last commit; a head past every
 *  delivery is the work of the step being built now, when there is one. Any other task answers for itself. */
export async function feedbackStepOf(db: Q, task: { id: string; kind: string; parentId: string | null }, headSha: string | null): Promise<string> {
  const initiativeId = task.kind === "initiative" ? ((await isOneBranch(db, task.id)) ? task.id : null) : task.parentId ? ((await oneBranchOf(db, task.id))?.initiativeId ?? null) : null;
  if (!initiativeId) return task.id;
  const newest = await newestDeliveredStep(db, initiativeId);
  if (newest && headSha && newest.to && !sameSha(headSha, newest.to)) {
    const working = await readerOf(db).get("tasks", { parentId: initiativeId, kind: "ticket", status: ST.inProgress });
    if (working) return working.id;
  }
  return newest?.id ?? task.id;
}

/** The range a finish of `to` would record for this step, without writing it: the one it has when `to` is unchanged,
 *  else from the branch's end so far. finish's own checks (the muestra, the secret scan) read this range. */
export async function pendingRange(db: Q, stepId: string, one: { initiativeId: string; branch: string }, to: string): Promise<StepRange> {
  const had = await stepRangeOf(db, stepId);
  if (had && shaEq(had.to, to)) return had;
  return { from: await rangeStart(db, stepId, one.initiativeId, to), to, branch: one.branch };
}
