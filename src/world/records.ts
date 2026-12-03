// PLA-I3-8 (El mundo): behaviours, hidden scenarios and their results, and the rules around them (docs/world.md).
//
//   behaviour  the owner's own words for what a change must do («Cuando yo… veo…»). The owner's screen adds one
//              approved, or approves one an agent recorded (proposed). An agent never approves.
//   scenario   written by a verifier run from one approved behaviour, before any worker starts: steps (intent, plain
//              lines) and one fixed executable check. Hidden: steps and check leave the server only to a verifier run
//              and to the owner's screen. Every other caller sees that a behaviour has scenarios and how they stand.
//   result     one run of a scenario's check on the change's old version (the commit it branched from) or new one (the
//              head of its branch), recorded by a verifier run with scenario.passed / scenario.failed in the same write.
//   proof      a scenario whose latest old result failed and latest new result passed. One that passes on the old
//              version proves nothing (the behaviour was already true) and never counts. A ticket with approved
//              behaviours reaches In review only when each one has a proven scenario (assertScenarioProof).
//
// Who the caller is comes from the server, never from what the caller says: callerOf reads the run token behind the
// MCP connection (src/auth/run-tokens.ts). Only a live run on this project of the verifier function, or of role qa when
// it plays no function (the QA lane's seat, the verifier of docs/sealed-runs.md), is a verifier, and never the run
// that holds the ticket's claim (PLA-I3-12, docs/functions.md). The owner is the screen's cookie (human). Everyone else, agent tokens,
// other runs and connections with no token alike, is a worker for what they may read.
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import type { Actor, AgentRun, BehaviourRow, Project, ScenarioResultRow, ScenarioRow, ScenarioVersion, Task, WalkRepairRow, WalkRow, WalkStepData } from "../db/schema.js";
import { stepLine } from "../../ui/src/lib/walk.js";
import { countingResults, supersededIds, walkOfScenario } from "./walk-rules.js";
import { ToolError } from "../mcp/errors.js";
import { findProject, requireTask } from "../mcp/queries.js";
import { writeTx, type Ctx, type Q } from "../mcp/tx.js";
import { emitDomainEvent } from "../store/domain-events.js";
import { readerOf, uowOf } from "../store/port.js";
import { worldOn } from "./settings.js";
import { runSession } from "../runner/run-session.js";

export const BEHAVIOUR_TEXT_MAX = 500;
export const SCENARIO_STEPS_MAX = 20;
export const SCENARIO_STEP_MAX = 300;
export const SCENARIO_CHECK_MAX = 1000;
export const RESULT_NOTE_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- Who is calling

export type Caller = { kind: "owner" } | { kind: "verifier"; runId: string; projectId: string; taskKey: string | null } | { kind: "worker" };

/** The caller as the server knows it: the screen's cookie, a verifier run's own token, or anyone else. */
export async function callerOf(db: Q, input: { human?: boolean; identity?: Pick<Identity, "runId"> | null }): Promise<Caller> {
  if (input.human) return { kind: "owner" };
  const runId = input.identity?.runId;
  if (!runId || !UUID.test(runId)) return { kind: "worker" };
  const run = await readerOf(db).get("agentRuns", { id: runId });
  if (!run || !["starting", "running"].includes(run.status) || !judgesAsVerifier(run) || run.trigger === "trial" || run.lane !== "work") return { kind: "worker" };
  // PLA-I3-19: a simulated user's walk (work key simuser:<id>, src/runner/queue.ts) runs on the verifier's seat but never
  // judges: its result never counts as proof of a behaviour.
  if (run.workKey.startsWith("simuser:")) return { kind: "worker" };
  return { kind: "verifier", runId: run.id, projectId: run.projectId, taskKey: run.taskKey };
}

/** PLA-I3-12: whether a run may judge as the verifier: a run of the verifier function, or a run of role qa that plays no
 *  function (the ten roles' QA seat). A run of any other function (a worker above all) never does, whatever its role. */
export const judgesAsVerifier = (run: Pick<AgentRun, "role"> & { function?: string | null }): boolean =>
  run.function ? run.function === "verifier" : run.role === "qa";

/** PLA-I3-12: why a run may not judge this ticket's change, or null when it may: not a verifier (not_verifier), or the
 *  run whose session holds the ticket's claim, the one building it (built_by_this_run). */
export function judgeRefusal(run: Pick<AgentRun, "id" | "role"> & { function?: string | null }, t: Pick<Task, "owner">): "not_verifier" | "built_by_this_run" | null {
  if (!judgesAsVerifier(run)) return "not_verifier";
  const holder = (t.owner as { session_id?: unknown } | null)?.session_id;
  return holder && holder === runSession(run.id) ? "built_by_this_run" : null;
}

/** A verifier on this project (and on this ticket, when its run has one), or VERIFIER_ONLY. */
export function verifierFor(caller: Caller, p: Project, t: Task): Extract<Caller, { kind: "verifier" }> {
  if (caller.kind !== "verifier" || caller.projectId !== p.id || (caller.taskKey !== null && caller.taskKey !== t.key)) {
    throw new ToolError("VERIFIER_ONLY", { key: t.key, hint: "hidden scenarios are written and judged by the QA lane's own run; build to the behaviours instead (list_behaviours)" });
  }
  // PLA-I3-12: never the run that holds the ticket (the one building it), for every verifier write, as for a clip.
  const holder = (t.owner as { session_id?: unknown } | null)?.session_id;
  if (holder && holder === runSession(caller.runId)) {
    throw new ToolError("VERIFIER_ONLY", { key: t.key, reason: "built_by_this_run", hint: "the run that works the change never judges it; a verifier that never saw the build does" });
  }
  return caller;
}

const requireWorld = (p: Project) => {
  if (!worldOn(p.settings)) throw new ToolError("WORLD_OFF", { project: p.slug });
};

// ---- Reading the state of a ticket's behaviours

// PLA-I3-9: needs_review (a walk a verifier could not replay, «sin revisar») and superseded (replaced by the owner's
// walk) never count as passing or as proof.
export type ScenarioProof = "proven" | "passes_on_old" | "failing" | "unproven" | "needs_review" | "superseded";
export type BehaviourStatus = "waiting_owner" | "waiting_scenarios" | "unproven" | "failing" | "not_proof" | "proven" | "needs_review" | "retired";

const latest = (rows: ScenarioResultRow[], version: ScenarioVersion): ScenarioResultRow | undefined =>
  rows.filter((r) => r.version === version).sort((a, b) => b.at.getTime() - a.at.getTime())[0];

/** A scenario's standing from its results: proof only when its latest old result failed and latest new one passed. */
export function proofOf(results: ScenarioResultRow[]): ScenarioProof {
  const old = latest(results, "old");
  const now = latest(results, "new");
  if (old?.passed) return "passes_on_old";
  if (now && !now.passed) return "failing";
  if (old && !old.passed && now?.passed) return "proven";
  return "unproven";
}

export function statusOf(b: BehaviourRow, proofs: ScenarioProof[]): BehaviourStatus {
  if (b.state === "retired") return "retired";
  if (b.state === "proposed") return "waiting_owner";
  const live = proofs.filter((x) => x !== "superseded"); // PLA-I3-9: replaced scenarios are history only
  if (!live.length) return "waiting_scenarios";
  if (live.includes("failing")) return "failing";
  if (live.includes("proven")) return "proven";
  if (live.includes("needs_review")) return "needs_review";
  if (live.every((x) => x === "passes_on_old")) return "not_proof";
  return "unproven";
}

type Loaded = { behaviours: BehaviourRow[]; scenarios: ScenarioRow[]; results: ScenarioResultRow[]; walks: WalkRow[]; repairs: WalkRepairRow[] };
async function loadFor(db: Q, taskId: string): Promise<Loaded> {
  const r = readerOf(db);
  const behaviours = await r.find("behaviours", { taskId }, { orderBy: [{ column: "createdAt" }] });
  const scenarios = await r.find("scenarios", { taskId }, { orderBy: [{ column: "createdAt" }] });
  const results = await r.find("scenarioResults", { taskId });
  // PLA-I3-9: saved walks decide which scenarios are superseded or «sin revisar»; repairs are shown to the owner.
  const walks = await r.find("walks", { taskId, state: "saved" });
  const repairs = walks.length ? await r.find("walkRepairs", { taskId }, { orderBy: [{ column: "at" }] }) : [];
  return { behaviours, scenarios, results, walks, repairs };
}

/** PLA-I3-9: one scenario's standing, with the owner's walks applied (src/world/walk-rules.ts). */
function proofWithWalks(l: Loaded, s: ScenarioRow, superseded: Set<string>): ScenarioProof {
  if (superseded.has(s.id)) return "superseded";
  const w = walkOfScenario(l.walks, s.id);
  if (w?.review === "needs_review") return "needs_review";
  return proofOf(countingResults(l.results.filter((x) => x.scenarioId === s.id), w));
}

export type BehaviourView = {
  id: string;
  text: string;
  state: BehaviourRow["state"];
  status: BehaviourStatus;
  scenarios: number;
  // Only for a verifier run and the owner's screen.
  hidden?: { id: string; steps: string[]; check: string; proof: ScenarioProof; superseded?: boolean; walk?: WalkView; results: { version: ScenarioVersion; commit: string; passed: boolean; note: string | null; at: string }[] }[];
};

// PLA-I3-9: a walk-made scenario's walk, for the verifier (to replay it) and the owner (with every repair).
export type WalkView = {
  id: string;
  steps: WalkStepData[];
  lines: string[];
  review: WalkRow["review"];
  review_step: number | null;
  stripped: number;
  repairs: { step: number; before: WalkStepData; after: WalkStepData; before_line: string; after_line: string; note: string | null; by: Actor; run_id: string | null; at: string }[];
};

const walkView = (w: WalkRow, repairs: WalkRepairRow[]): WalkView => ({
  id: w.id,
  steps: w.steps,
  lines: w.steps.map((x) => stepLine(x)),
  review: w.review,
  review_step: w.reviewStep,
  stripped: w.stripped,
  repairs: repairs
    .filter((r) => r.walkId === w.id)
    .map((r) => ({ step: r.step, before: r.before, after: r.after, before_line: stepLine(r.before), after_line: stepLine(r.after), note: r.note, by: r.actor, run_id: r.runId, at: r.at.toISOString() })),
});

function views(l: Loaded, withHidden: boolean): BehaviourView[] {
  const superseded = supersededIds(l.walks);
  return l.behaviours.map((b) => {
    const mine = l.scenarios.filter((s) => s.behaviourId === b.id);
    const proofs = mine.map((s) => proofWithWalks(l, s, superseded));
    const v: BehaviourView = { id: b.id, text: b.text, state: b.state, status: statusOf(b, proofs), scenarios: mine.filter((s) => !superseded.has(s.id)).length };
    if (withHidden) {
      v.hidden = mine.map((s, i) => ({
        id: s.id,
        steps: s.steps,
        check: s.check,
        proof: proofs[i]!,
        ...(superseded.has(s.id) ? { superseded: true } : {}),
        ...(walkOfScenario(l.walks, s.id) ? { walk: walkView(walkOfScenario(l.walks, s.id)!, l.repairs) } : {}),
        results: l.results
          .filter((x) => x.scenarioId === s.id)
          .sort((a, b2) => a.at.getTime() - b2.at.getTime())
          .map((x) => ({ version: x.version, commit: x.commit, passed: x.passed, note: x.note, at: x.at.toISOString() })),
      }));
    }
    return v;
  });
}

/** list_behaviours: a ticket's behaviours and how each stands. Steps and checks only for a verifier and the owner. */
export async function listBehaviours(db: Db, input: { project: string; key: string }, caller: Caller) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  const t = await requireTask(db, p.id, input.key);
  const hidden = caller.kind === "owner" || (caller.kind === "verifier" && caller.projectId === p.id && (caller.taskKey === null || caller.taskKey === t.key));
  return { key: t.key, behaviours: views(await loadFor(db, t.id), hidden), hidden_shown: hidden };
}

/** Approved behaviours with no scenario yet: the verifier's turn before any worker's. False when the world is off. */
export async function scenariosPending(db: Q, project: Pick<Project, "settings">, taskId: string): Promise<boolean> {
  if (!worldOn(project.settings)) return false;
  const r = readerOf(db);
  const approved = await r.find("behaviours", { taskId, state: "approved" });
  if (!approved.length) return false;
  const written = new Set((await r.find("scenarios", { taskId })).map((s) => s.behaviourId));
  return approved.some((b) => !written.has(b.id));
}

/** In review needs a proven scenario for every approved behaviour (world on only). Names behaviours, never steps. */
export async function assertScenarioProof(tx: Q, p: Pick<Project, "settings">, t: Pick<Task, "id" | "key">): Promise<void> {
  if (!worldOn(p.settings)) return;
  const v = views(await loadFor(tx, t.id), false).filter((b) => b.state === "approved");
  const open = v.filter((b) => b.status !== "proven");
  if (open.length) {
    throw new ToolError("SCENARIO_NOT_PROOF", {
      key: t.key,
      behaviours: open.map((b) => ({ id: b.id, text: b.text, status: b.status })),
      hint: "each approved behaviour needs a hidden scenario that failed on the old version and passed on the new; the QA lane records them. Make the failing behaviours true as the owner describes them",
    });
  }
}

// ---- Writing

const cleanText = (s: string, max: number, field: string): string => {
  const t = s.trim();
  if (!t || t.length > max) throw new ToolError("INVALID_FILTER", { field, hint: `1 to ${max} characters` });
  return t;
};

/** An agent records the owner's own words: proposed until the owner approves it on the screen. */
export async function proposeBehaviour(db: Db, input: { project: string; key: string; text: string }, ctx: Ctx) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  const text = cleanText(input.text, BEHAVIOUR_TEXT_MAX, "text");
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const b = await uowOf(tx).insert("behaviours", { projectId: p.id, taskId: t.id, text, state: ctx.human ? "approved" : "proposed", recordedBy: ctx.actor, ...(ctx.human ? { approvedAt: uowOf(tx).now } : {}) });
    await emit("behaviour.recorded", { id: t.id, key: t.key }, { behaviour_id: b.id, state: b.state });
    return { key: t.key, behaviour: { id: b.id, text: b.text, state: b.state } };
  });
}

/** The owner's screen: approve (or retire) a behaviour. Never reachable from MCP. */
export async function decideBehaviour(db: Db, input: { project: string; key: string; id: string; state: "approved" | "retired" }, ctx: Ctx) {
  if (!ctx.human) throw new ToolError("VERIFIER_ONLY", { hint: "only the owner's screen approves a behaviour" });
  const p = await findProject(db, input.project);
  requireWorld(p);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const b = UUID.test(input.id) ? await uowOf(tx).get("behaviours", { id: input.id, taskId: t.id }) : undefined;
    if (!b) throw new ToolError("BEHAVIOUR_NOT_FOUND", { id: input.id });
    const [row] = await uowOf(tx).update("behaviours", { id: b.id }, { state: input.state, updatedAt: uowOf(tx).now, ...(input.state === "approved" ? { approvedAt: uowOf(tx).now } : {}) });
    await emit(input.state === "approved" ? "behaviour.approved" : "behaviour.retired", { id: t.id, key: t.key }, { behaviour_id: b.id });
    return { key: t.key, behaviour: { id: row!.id, text: row!.text, state: row!.state } };
  });
}

export type ScenarioInput = { project: string; key: string; behaviour_id: string; steps: string[]; check: string };

/** A verifier writes one hidden scenario from an approved behaviour. */
export async function writeScenario(db: Db, input: ScenarioInput, caller: Caller, ctx: Ctx) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  const steps = (input.steps ?? []).map((s, i) => cleanText(String(s), SCENARIO_STEP_MAX, `steps.${i}`));
  if (!steps.length || steps.length > SCENARIO_STEPS_MAX) throw new ToolError("INVALID_FILTER", { field: "steps", hint: `1 to ${SCENARIO_STEPS_MAX} lines of intent` });
  const check = cleanText(input.check, SCENARIO_CHECK_MAX, "check");
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const v = verifierFor(caller, p, t);
    const b = UUID.test(input.behaviour_id) ? await uowOf(tx).get("behaviours", { id: input.behaviour_id, taskId: t.id }) : undefined;
    if (!b) throw new ToolError("BEHAVIOUR_NOT_FOUND", { id: input.behaviour_id });
    if (b.state !== "approved") throw new ToolError("BEHAVIOUR_NOT_APPROVED", { id: b.id, state: b.state });
    const s = await uowOf(tx).insert("scenarios", { projectId: p.id, taskId: t.id, behaviourId: b.id, steps, check, runId: v.runId });
    // The log names the behaviour and the scenario's id; never its steps or check.
    await emit("scenario.written", { id: t.id, key: t.key }, { behaviour_id: b.id, scenario_id: s.id });
    return { key: t.key, scenario: { id: s.id, behaviour_id: b.id } };
  });
}

export type ResultInput = { project: string; scenario_id: string; version: ScenarioVersion; commit: string; passed: boolean; note?: string };
/** The change's two versions, read outside the write (git); null when they cannot be read. */
export type VersionsOf = (p: Project, t: Task) => Promise<{ old: string; new: string } | null>;

const sameCommit = (a: string, b: string) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

/** A verifier records one run of a scenario's check against the old or the new version of the change. */
export async function recordScenarioResult(db: Db, input: ResultInput, caller: Caller, ctx: Ctx, versionsOf: VersionsOf) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  if (!(["old", "new"] as const).includes(input.version)) throw new ToolError("INVALID_FILTER", { field: "version", allowed: ["old", "new"] });
  const commit = String(input.commit ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new ToolError("INVALID_FILTER", { field: "commit", hint: "7 to 40 hex characters" });
  const note = input.note?.trim() ? input.note.trim().slice(0, RESULT_NOTE_MAX) : null;
  const s = UUID.test(input.scenario_id) ? await readerOf(db).get("scenarios", { id: input.scenario_id, projectId: p.id }) : undefined;
  if (!s) throw new ToolError("SCENARIO_NOT_FOUND", { id: input.scenario_id });
  const t0 = await readerOf(db).get("tasks", { id: s.taskId });
  if (!t0) throw new ToolError("SCENARIO_NOT_FOUND", { id: input.scenario_id });
  verifierFor(caller, p, t0);
  // The old version is the commit the change branched from (merge base of its branch and the start branch); the new
  // one the head of its branch. A result names the commit it ran on, and it must be that version's.
  const versions = await versionsOf(p, t0);
  if (!versions) throw new ToolError("WORLD_UNAVAILABLE", { reason: "versions_unknown", hint: "the ticket's branch or the start branch could not be read on this machine" });
  const expected = input.version === "old" ? versions.old : versions.new;
  if (!sameCommit(commit, expected)) throw new ToolError("SCENARIO_WRONG_VERSION", { version: input.version, expected });
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, t0.key);
    const v = verifierFor(caller, p, t);
    const uow = uowOf(tx);
    const row = await uow.insert("scenarioResults", { projectId: p.id, taskId: t.id, scenarioId: s.id, version: input.version, commit: expected, passed: input.passed, note, runId: v.runId });
    // PLA-I3-8: the domain event goes in the same write as the result. Its payload names ids only, never steps.
    await emitDomainEvent(uow, { type: input.passed ? "scenario.passed" : "scenario.failed", projectId: p.id, taskKey: t.key, runId: v.runId, payload: { scenario_id: s.id, behaviour_id: s.behaviourId, version: input.version, commit: expected } });
    await emit("scenario.result", { id: t.id, key: t.key }, { behaviour_id: s.behaviourId, scenario_id: s.id, version: input.version, passed: input.passed });
    const all = await uow.find("scenarioResults", { scenarioId: s.id });
    const proof = proofOf(all);
    return {
      key: t.key,
      result: { id: row.id, scenario_id: s.id, version: row.version, commit: row.commit, passed: row.passed },
      proof,
      ...(proof === "passes_on_old" ? { rejected: "passes_on_old", hint: "this scenario passes on the version before the change: it proves nothing. Write a scenario that fails there" } : {}),
    };
  });
}

// ---- What a run's prompt says (src/runner/runner.ts)

/** The world's lines for a run on a ticket: a worker reads which behaviours stand where (never a step); the verifier
 * reads what it has to write. Null when the world is off or the ticket has no behaviours. */
export async function worldBlock(db: Q, input: { project: Pick<Project, "id" | "slug" | "settings">; taskKey: string | null; role: string }): Promise<string | null> {
  if (!input.taskKey || !worldOn(input.project.settings)) return null;
  const t = await readerOf(db).get("tasks", { projectId: input.project.id, key: input.taskKey });
  if (!t) return null;
  const approved = views(await loadFor(db, t.id), false).filter((b) => b.state === "approved");
  if (!approved.length) return null;
  if (input.role === "qa") {
    return [
      "# Hidden scenarios (you are the verifier)",
      `This change's approved behaviours, in the owner's words. For each one with no scenario, write one before the build starts: write_scenario {project: "${input.project.slug}", key: "${t.key}", behaviour_id, steps, check}. Steps are the intent in plain lines; check is one fixed command that exits 0 when the behaviour holds. The builder never sees either.`,
      `open_world gives a preview at the old version (the commit the change branched from) and the new one (its branch head), with a data copy of invented people. Run each check on both and record each run: record_scenario_result {project, scenario_id, version: "old" | "new", commit, passed}. A scenario that passes on the old version proves nothing: write one that fails there.`,
      // PLA-I3-10: the clip the owner watches on the delivery card.
      `Once a behaviour is proven, record its clip for the owner: record_clip {project, key, behaviour_id, old_result_id, new_result_id, frames}. Each frame is the old preview and the new one at the same moment, PNG files you save in the change's video folder; under 30 seconds in all; only the preview with its invented people, never a step or a check.`,
      // PLA-I3-9: walk-made scenarios.
      `A scenario whose check starts with "plania:replay-walk" is the owner's own walk: replay its steps (list_behaviours gives them, by role and visible name) in a browser on both versions and record each replay with record_walk_replay {project, scenario_id, version, commit, outcome: "passed" | "failed" | "target_not_found", step}. A step whose target is gone on the new version is target_not_found, not a failure: the walk shows as needing review. Repair that step with repair_walk_step when the same intent moved (every repair is shown to the owner), never by changing what the behaviour says.`,
      ...approved.map((b) => `- [${b.id}] «${b.text}»: ${b.status}`),
    ].join("\n");
  }
  return [
    "# Behaviours the owner approved",
    "Hidden scenarios, written by the verifier, check these. You cannot read the scenarios: build each behaviour as the owner describes it. list_behaviours says where each stands.",
    ...approved.map((b) => `- «${b.text}»: ${b.status === "failing" ? "a hidden scenario for this behaviour FAILED on your branch" : b.status}`),
  ].join("\n");
}
