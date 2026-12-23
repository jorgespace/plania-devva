import type { Db } from "../db/client.js";
import { IDEA_STATUSES, INITIATIVE_STATUSES, PRIORITIES, TICKET_STATUSES, type Actor, type Task, type Workspace } from "../db/schema.js";
import type { Project } from "../db/schema.js";
import { readerOf, uowOf } from "../store/port.js";
import type { NewRow } from "../store/types.js";
import {
  ToolError,
  claimShape,
  findProject,
  findTask,
  heldBy,
  prRowOf,
  requireTask,
  writeReply,
  type WriteWarning,
} from "./queries.js";
import { stackedOn } from "../runner/stack.js";
import { branchRoles } from "../camino/roles.js";
import { startBranchOf } from "../runner/start-branch.js";
import { defaultInitiativeBase, initiativeBaseAllowed, initiativeBases } from "../runner/worktree.js";
import { linkPlanSteps, planDefaults } from "./plan-step.js";
import { defineWords, say } from "../words.js";
import { parseBlockers, promoteUnblocked, replaceBlockers, resolveTaskBlockers, unsatisfiedBlockers, type BlockerInput } from "./blockers.js";
import { LEGACY_APPROVAL_HINT, delegationEnabled, parseDelegationEvidence } from "./delegate.js";
import { assertBranchName, assertTicketBranch, registerIntegrationBranch } from "./branches.js";
import { assertChecksClosed, replaceChecks, tickDerived, type CheckInput } from "./checks.js";
import { hasDoc } from "./docs.js";
import { liveTaskFootprint, sameMachine } from "./footprint-read.js";
import { isRunSession } from "../runner/run-session.js";
import { assertReviewEvidence } from "./evidence.js";
import { syncOwnerLines, withdrawParsedBlocker, writtenByRun, type ParsedField } from "./owner-lines.js";
import { readOldSpellings } from "../owner.js";
import { resolveInitiativeGoal } from "./goals.js";
import { assertForwardStage, assertStageMove, assertStageOwner } from "./ideas.js";
import { addAlias, assignKey } from "./keys.js";
import { GATED_STATUSES, SEVERITIES, TERMINAL, WORK_TYPES, actionForMove, assertTransition } from "./lifecycle.js";
import { markHeadlineStale } from "./project.js";
import { requireAgentId, agentRefOf } from "./team.js";
import { SYSTEM_ACTOR, iso, leaseNow, writeTx, type Ctx, type Emit, type Q } from "./tx.js";
import { withdrawQuestionsOfClosedTask } from "./questions.js";
import { dropIdeasOfDropped } from "./idea-cascade.js";
import { orderSteps, ordersOfStep } from "./order-steps.js";
import { CLOSED, LANDED, ST } from "../state/status.js";
import type { GithubDeps, MergeRead } from "../jobs/github.js";

// Write side. Every write runs in writeTx and records what it changed as events.
// Each write has an *InTx body (so batch can run several in one transaction) and a thin wrapper.
// Writes return the compact reply from writeReply: {key, status, version, changed}, plus the full
// task when the caller asked for verbose.

// Children created while the parent is in flight were found along the way.
const IN_FLIGHT_PARENT = ["Active", "Shipping"];

function statusesFor(kind: string): readonly string[] {
  if (kind === "initiative") return INITIATIVE_STATUSES;
  if (kind === "idea") return IDEA_STATUSES;
  return TICKET_STATUSES;
}

function checkStatus(kind: string, status: string): void {
  if (!statusesFor(kind).includes(status)) throw new ToolError("INVALID_STATUS");
}

function checkWorkType(workType: string): void {
  if (!(WORK_TYPES as readonly string[]).includes(workType)) throw new ToolError("INVALID_WORK_TYPE");
}

function checkPriority(priority: string): void {
  if (!(PRIORITIES as readonly string[]).includes(priority)) throw new ToolError("INVALID_PRIORITY");
}

async function resolveParent(db: Q, projectId: string, parentKey: string): Promise<Task> {
  const parent = await requireTask(db, projectId, parentKey);
  if (parent.kind !== "initiative") throw new ToolError("PARENT_MUST_BE_INITIATIVE");
  return parent;
}

// Optimistic concurrency. The caller read version v; anything else means someone wrote in between.
function checkVersion(current: number, expected: number | undefined, required: boolean): void {
  if (expected === undefined) {
    if (required) throw new ToolError("VERSION_REQUIRED");
    return;
  }
  if (expected !== current) throw new ToolError("STALE_VERSION", { current_version: current });
}

type TaskInsert = NewRow<"tasks">;
type TaskPatch = Partial<TaskInsert>;

// Conditional update on the version read: no row back means the version moved since it was read.
async function updateTask(tx: Q, t: Task, patch: TaskPatch, bump: boolean): Promise<Task> {
  const uow = uowOf(tx);
  const moved = patch.status !== undefined && patch.status !== t.status;
  const [u] = await uow.update(
    "tasks",
    { id: t.id, version: t.version },
    {
      ...patch,
      ...(moved ? { statusChangedAt: uow.now } : {}),
      ...(bump ? { version: t.version + 1 } : {}),
      updatedAt: uow.now,
    },
  );
  if (!u) throw new ToolError("STALE_VERSION", { current_version: (await findTaskById(tx, t.id)).version });
  return u;
}

async function findTaskById(tx: Q, id: string): Promise<Task> {
  return (await readerOf(tx).get("tasks", { id }))!;
}

// Fields that end a lease. Clearing them is part of any move out of In progress.
const NO_LEASE = { owner: null, claimedAt: null, leaseUntil: null } as const;

// While another session holds a live lease, only its owner (or the owner on screen) changes the task.
async function checkOwner(tx: Q, t: Task, ctx: Ctx): Promise<void> {
  const owner = await heldBy(tx, t, leaseNow(ctx));
  if (owner && owner.session_id !== ctx.actor.session_id && !ctx.human) {
    throw new ToolError("NOT_OWNER", { owner, lease_until: iso(t.leaseUntil) });
  }
}

// PLA-I2-10: the fields only the screen puts on a note (set_task from an agent never carries them).
function screenNoteFields(input: { owner_changes?: string; note_kind?: string; note_words?: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.owner_changes?.trim()) out.owner_changes = input.owner_changes.trim();
  if (input.note_kind?.trim()) out.kind = input.note_kind.trim();
  if (input.note_words !== undefined) out.words = input.note_words.trim();
  return out;
}

async function addNote(emit: Emit, t: Task, note: string | undefined, extra: Record<string, unknown> = {}): Promise<void> {
  if (note?.trim()) await emit("note", t, { text: note, ...extra });
}

// A field that belongs to the other kind (priority on an initiative, next_action on a ticket...).
function rejectFields(kind: string, input: Record<string, unknown>, fields: string[]): void {
  for (const field of fields) {
    if (input[field] !== undefined) throw new ToolError("FIELD_NOT_ALLOWED", { field, kind });
  }
}

const TICKET_ONLY = ["parent_key", "wait_for", "priority", "origin", "work_type", "phase", "severity", "found_in", "introduced_by", "regression", "cost_note"];
const IDEA_ONLY = ["stage", "promoted_to"];
// A ticket is born Backlog or Ready; anything else is reached through the state machine.
const CREATE_STATUSES = ["Backlog", "Ready"];
const INITIATIVE_ONLY = ["base_branch", "next_action", "in_progress_note", "integration_branch", "share_branch", "share_reason", "state_note", "goal_id"];

// v2 dropped the markdown body; a caller still sending it would lose notes silently, so it is an error.
function rejectBody(input: { body?: unknown }): void {
  if (input.body !== undefined) throw new ToolError("BODY_REMOVED");
}

function checkPhase(phase: number | null | undefined): void {
  if (phase !== undefined && phase !== null && (!Number.isInteger(phase) || phase < 0 || phase > 999)) {
    throw new ToolError("INVALID_PHASE");
  }
}

export type CreateInput = {
  project: string;
  key?: string;
  title: string;
  body?: string;
  scope?: string;
  checks?: string[];
  phase?: number;
  kind?: "ticket" | "initiative" | "idea";
  summary?: string;
  parent_key?: string | null;
  priority?: string;
  origin?: "chartered" | "discovered" | "owner";
  blocked_by?: BlockerInput[];
  status?: string;
  work_type?: string;
  base_branch?: string;
  next_action?: string;
  integration_branch?: string;
  share_branch?: boolean;
  share_reason?: string;
  areas?: string[];
  severity?: string;
  found_in?: string;
  introduced_by?: string;
  regression?: boolean;
  cost_note?: string;
  state_note?: string;
  due_on?: string | null;
  owner_agent?: string | null;
  goal_id?: string | null;
  /** PLA-I2-10: the screen only (ctx.human): the words the owner typed for an order, kept as a field (tasks.owner_words). */
  owner_words?: string;
};

// 2.8: a due date is a calendar date, YYYY-MM-DD; null clears it.
export function checkDueOn(v: string | null | undefined): string | null | undefined {
  if (v === undefined || v === null) return v;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) throw new ToolError("INVALID_FILTER", { field: "due_on", hint: "YYYY-MM-DD" });
  return v;
}

// A scope is the spec; status lines belong in state_note (R-16). Only a warning.
const STATUS_HEADING = /^#{1,3}\s*(estado|status)\b/im;

// Bug tickets carry a severity; debt tickets a cost note; neither field fits the other types.
function checkTyped(input: { work_type?: string; severity?: string; found_in?: string; introduced_by?: string; regression?: boolean; cost_note?: string }, workType: string) {
  const bugOnly = ["severity", "found_in", "introduced_by", "regression"] as const;
  if (workType === "bug") {
    if (!input.severity || !(SEVERITIES as readonly string[]).includes(input.severity)) throw new ToolError("INVALID_SEVERITY", { allowed: SEVERITIES });
  } else {
    for (const f of bugOnly) if (input[f] !== undefined) throw new ToolError("INVALID_SEVERITY", { field: f, hint: "bugs only" });
  }
  if (workType !== "debt" && input.cost_note !== undefined) throw new ToolError("INVALID_SEVERITY", { field: "cost_note", hint: "debt only" });
}

const normalizeAreas = (areas: string[] | undefined) => (areas ? [...new Set(areas.map((a) => a.trim()).filter(Boolean))] : undefined);

// The ticket template. Hard rules: a scope, and for code and ops at least one Done when check.
// Conventions only warn: a child without phase may be a phase that forgot to say so (bucket
// initiatives like "post-QA" have children without phases). Keys are the server's (keys.ts).
const NEEDS_CHECKS = ["code", "ops"];

function templateWarnings(input: CreateInput, kind: string): string[] {
  const missing: string[] = [];
  const warnings: string[] = [];
  if (kind === "initiative") {
    if (!input.scope?.trim()) warnings.push("no scope: an initiative's scope holds its PRD and phased plan");
    return warnings;
  }
  if (kind === "idea") return warnings;
  const workType = input.work_type ?? "code";
  // 2.12: the owner's request is a sentence; the agent that takes it writes the scope and the checks.
  if (input.origin === "owner") return warnings;
  if (!input.scope?.trim()) missing.push("scope");
  if (NEEDS_CHECKS.includes(workType) && !input.checks?.some((c) => c.trim())) missing.push("checks");
  if (missing.length) throw new ToolError("TEMPLATE_INVALID", { missing, work_type: workType });
  if (input.parent_key && input.phase === undefined) warnings.push("no phase: pass phase if this ticket is a phase of its initiative");
  return warnings;
}

// PLA-I89-2: an initiative's base, checked against the rule the runner and open_pr apply (worktree.ts), so a base
// its steps could never start from is refused at the write, naming the branch that works. None given: the default.
async function initiativeBaseFor(tx: Q, p: Project, base: string | undefined): Promise<string> {
  const start = startBranchOf(p.settings);
  const roles = await branchRoles(tx, p);
  if (base === undefined) return defaultInitiativeBase(start, roles);
  const b = base.trim();
  if (!b || !initiativeBaseAllowed(b, start, roles)) throw new ToolError("BASE_NOT_ALLOWED", { base, allowed: initiativeBases(start, roles) });
  return b;
}

// One create for both kinds. Initiatives start in Planning; tickets in Backlog unless told Ready.
// The key is assigned here unless the caller passed one (keys.ts).
export async function createTaskInTx(tx: Q, emit: Emit, p: Project, input: CreateInput, ctx: Ctx) {
  rejectBody(input);
  checkPhase(input.phase);
  if (input.origin === "owner" && !ctx.human) throw new ToolError("RESERVED_ACTOR", { field: "origin" });
  const blockedBy = parseBlockers(input.blocked_by ?? []);
  const kind = input.kind ?? "ticket";
  const warnings: WriteWarning[] = templateWarnings(input, kind);
  const status = input.status ?? (kind === "initiative" ? "Planning" : kind === "idea" ? "Open" : "Backlog");
  checkStatus(kind, status);
  if (kind === "initiative") {
    rejectFields(kind, input, [...TICKET_ONLY, ...IDEA_ONLY]);
    if (status !== "Planning") throw new ToolError("INVALID_STATUS");
  } else if (kind === "idea") {
    rejectFields(kind, input, [...TICKET_ONLY, ...INITIATIVE_ONLY]);
    if (status !== "Open") throw new ToolError("INVALID_STATUS");
  } else {
    rejectFields(kind, input, [...INITIATIVE_ONLY, ...IDEA_ONLY]);
    checkPriority(input.priority ?? "P2");
    checkWorkType(input.work_type ?? "code");
    checkTyped(input, input.work_type ?? "code");
    // create_task has no note, so it cannot satisfy "Blocked requires a note".
    if (status === "Blocked") throw new ToolError("BLOCKED_REQUIRES_NOTE");
    if (!CREATE_STATUSES.includes(status)) throw new ToolError("INVALID_STATUS");
  }
  const integrationBranch = input.integration_branch?.trim();
  if (integrationBranch) assertBranchName(p, integrationBranch);
  if (input.scope && STATUS_HEADING.test(input.scope)) warnings.push("scope has a status section: keep scope as the spec and put where things stand in state_note");

  if (input.key !== undefined && (await findTask(tx, p.id, input.key))) throw new ToolError("KEY_EXISTS");
  const parent = kind === "idea" || !input.parent_key ? undefined : await resolveParent(tx, p.id, input.parent_key);
  const assigned = await assignKey(tx, p, kind, parent, input.key);
  warnings.push(...assigned.warnings);
  // PLA-I73-5: a step of a plan that names its dependencies and files gets them when the PO filed none.
  let planAreas: string[] | null = null;
  let planSeVe: boolean | null = null;
  let planCambio: string | null = null;
  if (kind === "ticket" && parent && input.phase) {
    const d = await planDefaults(tx, p.id, parent, input.phase);
    if (d && !input.blocked_by?.length) {
      blockedBy.keys.push(...d.blockers.filter((k) => !blockedBy.keys.includes(k)));
      if (!input.areas?.length && d.areas.length) planAreas = d.areas;
    }
    // PLA-I109-2: the plan's mark of whether the owner sees a change on a screen.
    if (typeof d?.se_ve === "boolean") planSeVe = d.se_ve;
    // PLA-I111-3: the plan's kind of change, so the prediction and the accept read it before finish reads the diff.
    if (d?.cambio) planCambio = d.cambio;
  }
  const blockerIds = await resolveTaskBlockers(tx, p.id, blockedBy.keys, assigned.key);
  const common = {
    dueOn: checkDueOn(input.due_on) ?? null,
    projectId: p.id,
    kind,
    key: assigned.key,
    title: input.title,
    summary: input.summary ?? "",
    scope: input.scope ?? "",
    status,
    areas: normalizeAreas(input.areas) ?? planAreas ?? [],
    ownerAgent: input.owner_agent ? await requireAgentId(tx, input.owner_agent) : null,
    ownerWords: ctx.human && input.owner_words?.trim() ? input.owner_words.trim() : null,
  };
  const goalId = kind === "initiative" && input.goal_id !== undefined ? await resolveInitiativeGoal(tx, p.id, input.goal_id) : null;
  const uow = uowOf(tx);
  const values: TaskInsert =
    kind === "initiative"
      ? {
          ...common,
          // PLA-213, PLA-I89-2: without a base, an initiative starts on the project's start branch (a trunk project's
          // published branch), never a branch its steps would be refused («base not allowed»).
          baseBranch: await initiativeBaseFor(tx, p, input.base_branch),
          nextAction: input.next_action ?? "",
          branch: integrationBranch ?? null,
          stateNote: input.state_note ?? "",
          stateNoteAt: input.state_note ? uow.now : null,
          goalId,
        }
      : kind === "idea"
        ? { ...common, stage: "idea" }
        : {
          ...common,
          parentId: parent?.id ?? null,
          priority: input.priority ?? "P2",
          workType: input.work_type ?? "code",
          phase: input.phase ?? null,
          origin: input.origin ?? (parent && IN_FLIGHT_PARENT.includes(parent.status) ? "discovered" : "chartered"),
          severity: input.severity ?? null,
          foundIn: input.found_in ?? null,
          introducedBy: input.introduced_by ?? null,
          regression: input.regression ?? null,
          costNote: input.cost_note ?? null,
          seVe: planSeVe,
          ...(planCambio ? { cambio: planCambio } : {}),
        };
  // A key is unique within its project.
  if (await uow.get("tasks", { projectId: p.id, key: assigned.key })) throw new ToolError("KEY_EXISTS");
  const t = await uow.insert("tasks", values);
  await replaceBlockers(tx, t.id, blockerIds, blockedBy.typed);
  warnings.push(...(await syncOwnerLines(tx, emit, t, parsedTexts(t), { fromRun: writtenByRun(ctx) })));
  await replaceChecks(tx, t.id, (input.checks ?? []).map((text) => ({ text })));
  if (integrationBranch) await registerIntegrationBranch(tx, emit, p, t, integrationBranch, input);
  await emit("task.created", t, { kind, status, parent_key: parent?.key ?? null, key_assigned: assigned.assigned });
  // PLA-I82-5: a step filed after the ones that depend on it links them now (and itself, when the PO gave no links).
  if (kind === "ticket" && parent && input.phase && !input.blocked_by?.length) await linkPlanSteps(tx, emit, p.id, parent);
  return writeReply(tx, t, ctx, ["created"], { kind, parent_key: parent?.key ?? null }, warnings);
}

export async function createTask(db: Db, input: CreateInput, ctx: Ctx) {
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, (tx, emit) => createTaskInTx(tx, emit, p, input, ctx));
}

// 2.10: the free-text fields an "Owner:" line is parsed from, as they stand on the row. Every write
// resyncs them all, so one write of any kind turns an old line into a blocker.
function parsedTexts(t: Task, note?: string): Partial<Record<ParsedField, string | null>> {
  return {
    summary: t.summary,
    ...(t.kind === "initiative" ? { next_action: t.nextAction, in_progress_note: t.inProgressNote, state_note: t.stateNote } : {}),
    blocked_note: t.blockedNote,
    ...(note?.trim() ? { note } : {}),
  };
}

// Field names as agents see them, for task.updated payloads.
const FIELD_NAMES: Partial<Record<keyof Task, string>> = {
  priority: "priority",
  workType: "work_type",
  parentId: "parent_key",
  branch: "branch",
  prUrl: "pr_url",
  summary: "summary",
  title: "title",
  scope: "scope",
  phase: "phase",
  baseBranch: "base_branch",
  nextAction: "next_action",
  inProgressNote: "in_progress_note",
  stateNote: "state_note",
  areas: "areas",
  severity: "severity",
  foundIn: "found_in",
  introducedBy: "introduced_by",
  regression: "regression",
  costNote: "cost_note",
  dueOn: "due_on",
  stage: "stage",
  promotedTo: "promoted_to",
  goalId: "goal_id",
};

// Merged and Released by hand (R-12): only with proof. Merged needs a ci pass naming the merge
// commit (the PR's merge_sha once the poller saw it merged); Released needs the release target
// environment to contain that commit. 2.11 (PLA-02): GitHub's merge_commit_sha of an open PR is a
// throwaway test merge, so it only counts once the PR is merged; without it, a ci pass on any commit
// other than the PR's head (which is the branch, not the merge) is the merge commit's proof.
async function assertMergeEvidence(tx: Q, p: Project, t: Task, to: string): Promise<void> {
  const pr = await prRowOf(tx, t);
  const r = readerOf(tx);
  const passes = await r.find("results", { taskId: t.id, kind: "ci", verdict: "pass" });
  const commits = passes.flatMap((x) => (x.commit !== null ? [x.commit] : []));
  const mergeSha = pr?.mergedAt ? (pr.mergeSha ?? null) : null;
  const same = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
  const cited = mergeSha ? commits.find((c) => same(mergeSha, c)) : commits.find((c) => !pr?.headSha || !same(pr.headSha, c));
  if (!cited) {
    throw new ToolError("EVIDENCE_REQUIRED", {
      work_type: t.workType,
      hint: mergeSha
        ? `a ci pass result with commit ${mergeSha.slice(0, 7)} (the PR's merge commit)`
        : `a ci pass result that names the merge commit on ${pr?.baseBranch ?? "the base branch"}${pr?.headSha ? ` (not the PR head ${pr.headSha.slice(0, 7)})` : ""}`,
      accepts: ["ci pass with commit"],
    });
  }
  if (to === "Released") {
    const env = p.settings.release_target ?? "prod";
    const state = await r.get("envStates", { projectId: p.id, env });
    // A commit the environment is known to contain, when either sha is a prefix of the other. The SQL this
    // replaced had "... and sha like cited% or cited like sha%" without brackets, so AND bound first and
    // the second test matched a commit of any project and environment. Kept as it was.
    const known = (await r.find("envCommits")).some((c) => (c.projectId === p.id && c.env === env && c.sha.startsWith(cited)) || cited.startsWith(c.sha));
    const deployed = state?.commit && (state.commit.startsWith(cited) || cited.startsWith(state.commit));
    if (!known && !deployed) throw new ToolError("EVIDENCE_REQUIRED", { hint: `${env} does not contain ${cited.slice(0, 7)} yet (set_env commits, or the deploy poller)`, env });
  }
}

export type SetTaskInput = {
  project: string;
  key: string;
  status?: string;
  priority?: string;
  parent_key?: string | null;
  blocked_by?: BlockerInput[];
  branch?: string;
  pr_url?: string;
  summary?: string;
  body?: string;
  scope?: string;
  checks?: CheckInput[];
  phase?: number | null;
  base_branch?: string;
  next_action?: string;
  in_progress_note?: string;
  work_type?: string;
  note?: string;
  version?: number;
  /** Ignored for one release. Old clients still send it. */
  approval_id?: string;
  /** Required when the status move is Won't do or a reopen. */
  reason?: string;
  delegated_by_owner?: { message_id?: string; quote?: string };
  withdraw_blocker?: string;
  integration_branch?: string;
  share_branch?: boolean;
  share_reason?: string;
  areas?: string[];
  severity?: string;
  found_in?: string;
  introduced_by?: string;
  regression?: boolean;
  cost_note?: string;
  state_note?: string;
  due_on?: string | null;
  no_pr_reason?: string;
  /** PLA-I2-10: the screen only (ctx.human): the owner's request for changes, kept as a field on the note event
   * (payload.owner_changes) so the runner finds it without reading the note's words. */
  owner_changes?: string;
  /** PLA-I2-10: the screen only (ctx.human): what kind of note the screen writes (screen, dropped, answer, build) and
   * the owner's own words in it, as fields on the note event, so the trail never reads the note's sentence back. */
  note_kind?: string;
  note_words?: string;
  /** PLA-I80-3: the screen only (its PATCH route): a new name. Agents keep the title they were given. */
  title?: string;
  /** PLA-I80-3: the screen only: the tasks this one waits for, replacing only those; env, time, metric and human
   *  blockers stay as they are (blocked_by replaces the whole list). */
  wait_for?: string[];
  stage?: string;
  promoted_to?: string | null;
  owner_agent?: string | null;
  goal_id?: string | null;
};

// 2.13: a code ticket closes on a PR. Done, Merged or Released without one is refused at write
// time (the audit's TASK_MISSING_PR_URL, moved up front) unless the agent says why there is none;
// the reason goes to the log as task.no_pr and the audit stops flagging the ticket.
const NEEDS_PR = ["Done", "Merged", "Released"];

function assertPrUrl(t: Task, to: string, prUrl: string | null, input: SetTaskInput): void {
  if (t.kind !== "ticket" || !NEEDS_PR.includes(to) || to === t.status) return;
  // PLA-I87-4: Done is held to the stored type (see assertTransition's call).
  if (((to === ST.done ? t.workType : (input.work_type ?? t.workType)) ?? "code") !== "code" || prUrl?.trim() || input.no_pr_reason?.trim()) return;
  throw new ToolError("TASK_MISSING_PR_URL", { key: t.key, to, hint: "pass pr_url (the PR that shipped it), or no_pr_reason when the work had none" });
}

// promoted_to names an initiative or a standalone ticket. A phase, another idea, or the idea itself does not count.
async function promotedTarget(tx: Q, projectId: string, idea: Task, key: string): Promise<string> {
  const target = await requireTask(tx, projectId, key);
  const standalone = target.kind === "ticket" && !target.parentId;
  if (target.id === idea.id || (target.kind !== "initiative" && !standalone)) {
    throw new ToolError("PROMOTED_TO_INVALID", { key: target.key, kind: target.kind });
  }
  return target.key;
}

// An initiative closes only once every ticket of it is Done or Won't do (The owner included).
async function assertChildrenClosed(tx: Q, t: Task): Promise<void> {
  const children = await readerOf(tx).find("tasks", { parentId: t.id }, { orderBy: [{ column: "key" }] });
  const open = children.filter((c) => c.status !== "Done" && c.status !== "Won't do");
  if (open.length) throw new ToolError("INITIATIVE_CHILDREN_OPEN", { open: open.map((c) => c.key) });
}

// PLA-I73-2: the note on a step stacked on one that went back to Taller.
export const STACK_WORDS = defineWords({
  es: { sentBack: (key: string) => `El paso de abajo (${key}) volvió a Taller. Cuando lo entregue de nuevo, actualiza esta rama encima de la suya antes de entregar.` },
  en: { sentBack: (key: string) => `The step under this one (${key}) went back to Taller. Once it is delivered again, rebase this branch onto its branch before delivering.` },
});

// PLA-270 (guided test): one change, one card. An owner's request split into steps went In review with the PO's
// closing line and became a delivery card of its own, with no photos and no PR; accepting it closed the request and left
// the step's card (the one with the photos) waiting for a second Aceptar. The request's Aceptar now stays hidden while a
// step is open (src/runner/threads.ts actionsFor), and the request closes by itself here once every step landed: the
// step's one Aceptar closes both.
export const ORDER_LANDED_WORDS = defineWords({
  es: { landed: () => "Sus pasos ya entraron: el pedido queda hecho." },
  en: { landed: () => "Its steps are in: the request is done." },
});

/** Closes an owner's request In review when it has steps and every one landed (Won't do aside). Server's move. */
export async function closeOrderIfLanded(tx: Q, emit: Emit, p: Project, order: Task): Promise<boolean> {
  // Review fix: a request with a PR of its own is the owner's to accept like any delivery; only a request with nothing to
  // merge closes through its steps.
  if (order.kind !== "ticket" || order.origin !== "owner" || order.status !== ST.inReview || order.prUrl) return false;
  const steps = (await orderSteps(tx, order)).filter((s) => s.status !== ST.wontDo);
  if (!steps.length || !steps.every((s) => (LANDED as readonly string[]).includes(s.status))) return false;
  // The row as it is now: the version goes up from it.
  const uow = uowOf(tx);
  const cur = await uow.get("tasks", { id: order.id, status: ST.inReview });
  if (!cur) return false;
  const [u] = await uow.update(
    "tasks",
    { id: cur.id, version: cur.version },
    { status: ST.done, resolvedAt: cur.resolvedAt ?? uow.now, blockedNote: null, ...NO_LEASE, statusChangedAt: uow.now, version: cur.version + 1, updatedAt: uow.now },
  );
  if (!u) return false;
  await emit("task.status", u, { from: ST.inReview, to: ST.done, closed_by: steps.map((s) => s.key) }, SYSTEM_ACTOR);
  await emit("note", u, { text: say(ORDER_LANDED_WORDS).landed() }, SYSTEM_ACTOR);
  await markHeadlineStale(tx, p.id);
  return true;
}

/** A step that just closed: the requests it belongs to close too when it was their last open step. */
async function closeLandedOrders(tx: Q, emit: Emit, p: Project, step: Task): Promise<void> {
  if (step.kind !== "ticket" || step.origin === "owner" || !(CLOSED as readonly string[]).includes(step.status)) return;
  for (const order of await ordersOfStep(tx, step)) await closeOrderIfLanded(tx, emit, p, order);
}

export async function setTaskInTx(tx: Q, emit: Emit, p: Project, raw: SetTaskInput, ctx: Ctx) {
  // PLA-I2-14: the old field and status spellings still read, with an OLD_SPELLING warning.
  const { input, warnings: oldSpellings } = readOldSpellings(raw);
  rejectBody(input);
  checkPhase(input.phase);
  const blockedBy = input.blocked_by !== undefined ? parseBlockers(input.blocked_by) : undefined;
  const {
    project: _p,
    key: _k,
    note: _n,
    version: _v,
    approval_id: legacyApproval,
    reason: _reason,
    delegated_by_owner: _evidence,
    withdraw_blocker: _w,
    no_pr_reason: _r,
    // PLA-I2-10: fields on the note, not on the task: a note alone stays an append.
    owner_changes: _oc,
    note_kind: _nk,
    note_words: _nw,
    ...fields
  } = input;
  const legacyHint = typeof legacyApproval === "string" && legacyApproval.trim() ? LEGACY_APPROVAL_HINT : undefined;
  // A note alone is an append and needs no version; any field change does. Withdrawing a blocker
  // parsed from your own note is the same kind of append-side write (checked against its author).
  const noteOnly = Object.values(fields).every((v) => v === undefined);
  const t = await requireTask(tx, p.id, input.key);
  rejectFields(t.kind, input, t.kind === "initiative" ? [...TICKET_ONLY, ...IDEA_ONLY] : t.kind === "idea" ? [...TICKET_ONLY, ...INITIATIVE_ONLY] : [...INITIATIVE_ONLY, ...IDEA_ONLY]);
  // The pollers write what GitHub and the deploys say: no version to carry, no lease to respect.
  checkVersion(t.version, input.version, !noteOnly && !ctx.system);
  const needed = input.status !== undefined && input.status !== t.status ? actionForMove(t.status, input.status) : null;
  // Evidence is the authorization, so a bot that does not hold the lease may still make this one move.
  let delegated: { messageId: string; quote: string } | undefined;
  if (needed && !ctx.human && !ctx.system && input.delegated_by_owner) {
    if (!(await delegationEnabled(tx))) throw new ToolError("DELEGATION_OFF");
    delegated = parseDelegationEvidence(input.delegated_by_owner);
  }
  if (!noteOnly && !ctx.system && !delegated) await checkOwner(tx, t, ctx);
  const patch: TaskPatch = {};
  let logged = false;
  const changes: Record<string, [unknown, unknown]> = {};

  if (input.status !== undefined) {
    checkStatus(t.kind, input.status);
    logged = assertTransition(t.kind, t.status, input.status, {
      human: ctx.human,
      via: ctx.system ? "system" : "set_task",
      // PLA-I87-4: Done reads the type the ticket has, not one sent in the same call (a code step relabelled ops in its
      // own Done call would close with no PR and no merge).
      workType: input.status === ST.done ? t.workType : (input.work_type ?? t.workType),
      reason: input.reason,
      delegated: !!delegated,
    });
    // PLA-I87-4: an ops or research step closed straight from Backlog, Ready or In progress carries the same proof In review
    // would have asked for (a fitting pass; for research any result or a doc).
    // The evidence must be newer than the step's last move into the status it is in (a pass from before a reopen does not
    // count; for research a result, not a doc that may predate the work), and its blockers must hold, as claim asks.
    const workType = t.workType ?? "code";
    if (input.status === ST.done && t.kind === "ticket" && (workType === "ops" || workType === "research") && ([ST.backlog, ST.ready, ST.inProgress] as string[]).includes(t.status) && !ctx.human && !ctx.system) {
      const blockers = await unsatisfiedBlockers(tx, t);
      if (blockers.length) throw new ToolError("STEP_BLOCKED", { blocked_by: blockers });
      await assertReviewEvidence(tx, { ...t, claimedAt: t.claimedAt ?? t.statusChangedAt ?? t.createdAt }, async () => false);
    }
    if (input.status === "In review" && t.kind === "ticket" && t.status !== "In review" && !ctx.human && !ctx.system) {
      await assertReviewEvidence(tx, t, hasDoc);
    }
    // The pollers move on what GitHub and the deploys say (reality wins); the audit flags open checks.
    if ((GATED_STATUSES as readonly string[]).includes(input.status) && input.status !== t.status && !ctx.system) await assertChecksClosed(tx, t);
    if (!ctx.human && !ctx.system) assertPrUrl(t, input.status, input.pr_url ?? t.prUrl, input);
    if ((input.status === "Merged" || input.status === "Released") && input.status !== t.status && !ctx.human && !ctx.system) await assertMergeEvidence(tx, p, t, input.status);
    if (t.kind === "initiative" && (TERMINAL as readonly string[]).includes(input.status) && input.status !== t.status) {
      await assertChildrenClosed(tx, t);
    }
    if (input.status === "Blocked") {
      if (!input.note?.trim()) throw new ToolError("BLOCKED_REQUIRES_NOTE");
      patch.blockedNote = input.note;
    } else {
      // The note only means something while the task is Blocked.
      patch.blockedNote = null;
    }
    // Re-marking Done keeps the first timestamp.
    patch.resolvedAt = input.status === "Done" ? (t.resolvedAt ?? uowOf(tx).now) : null;
    patch.status = input.status;
    if (t.owner && input.status !== t.status) Object.assign(patch, NO_LEASE);
  }

  if (input.stage !== undefined) {
    if (t.kind !== "idea") throw new ToolError("FIELD_NOT_ALLOWED", { field: "stage", kind: t.kind });
    if (t.status === "Done" || t.status === "Won't do") throw new ToolError("IDEA_CLOSED", { status: t.status });
    // PLA-I111-2: the move follows the idea's route; a step back to a stage it left out puts that stage back on it.
    const step = assertStageMove(t.stage, input.stage, input.note, t.route);
    if (step !== "same" && !ctx.human && !ctx.system) {
      // Loaded here: the runner's modules import this one.
      const [{ agentOfCtx }, { roleOf }] = await Promise.all([import("../runner/events.js"), import("../runner/limits.js")]);
      const agent = await agentOfCtx(tx, ctx);
      assertStageOwner(agent ? roleOf(agent) : null, t.stage);
    }
    if (step === "forward") await assertForwardStage(tx, t.id, t.stage ?? "", input.stage);
    // PLA-149: a run older than the owner's last words on the idea does not move it on; deliver_stage woke it again.
    if (step === "forward" && !ctx.human && !ctx.system) {
      const { ownerNewerThanRun } = await import("./stage-docs.js");
      const late = await ownerNewerThanRun(tx, ctx, t.id);
      if (late) throw new ToolError("IDEA_OWNER_NEWER", { stage: t.stage, since: late.since, words: late.words, hint: "the owner wrote after your run started: read his words, deliver the stage again from the next run, then move it" });
    }
    if (step !== "same") patch.stage = input.stage;
    if (step === "add") {
      const { routeWith, keptOf, ROUTE_ADDED } = await import("./ideas.js");
      patch.route = routeWith([...keptOf(t.route), input.stage as "research" | "design"]);
      await emit(ROUTE_ADDED, { id: t.id, key: t.key }, { stage: input.stage, why: input.note?.trim() ?? null });
    }
  }
  if (input.promoted_to !== undefined) {
    if (t.kind !== "idea") throw new ToolError("FIELD_NOT_ALLOWED", { field: "promoted_to", kind: t.kind });
    if (t.status === "Done" || t.status === "Won't do") throw new ToolError("IDEA_CLOSED", { status: t.status });
    // PLA-I54-4: the owner's request (Darle forma) passes the valve only on his «Constrúyelo» (event pedido.construir).
    if (input.promoted_to !== null && t.origin === "owner" && !t.promotedTo) {
      const order = await readerOf(tx).get("events", { taskId: t.id, type: "pedido.construir" });
      if (!order) throw new ToolError("PEDIDO_SIN_ORDEN", { hint: "The owner has not said «Constrúyelo» on this request; it stays in its stop" });
    }
    patch.promotedTo = input.promoted_to === null ? null : await promotedTarget(tx, p.id, t, input.promoted_to);
  }

  if (input.priority !== undefined) {
    checkPriority(input.priority);
    patch.priority = input.priority;
  }
  if (input.work_type !== undefined) {
    checkWorkType(input.work_type);
    patch.workType = input.work_type;
  }
  if (t.kind === "ticket") {
    const workType = input.work_type ?? t.workType ?? "code";
    const typed = { severity: input.severity, found_in: input.found_in, introduced_by: input.introduced_by, regression: input.regression, cost_note: input.cost_note };
    if (Object.values(typed).some((v) => v !== undefined) || (input.work_type !== undefined && input.work_type !== t.workType)) {
      checkTyped({ ...typed, severity: input.severity ?? (workType === "bug" ? (t.severity ?? undefined) : undefined) }, workType);
    }
    if (input.severity !== undefined) patch.severity = input.severity;
    if (input.found_in !== undefined) patch.foundIn = input.found_in;
    if (input.introduced_by !== undefined) patch.introducedBy = input.introduced_by;
    if (input.regression !== undefined) patch.regression = input.regression;
    if (input.cost_note !== undefined) patch.costNote = input.cost_note;
  }
  const areas = normalizeAreas(input.areas);
  if (areas !== undefined) patch.areas = areas;
  if (input.due_on !== undefined) patch.dueOn = checkDueOn(input.due_on);
  if (input.owner_agent !== undefined) {
    const nextId = input.owner_agent ? await requireAgentId(tx, input.owner_agent) : null;
    if (nextId !== t.ownerAgent) {
      patch.ownerAgent = nextId;
      const before = await agentRefOf(tx, t.ownerAgent);
      const after = nextId ? await agentRefOf(tx, nextId) : null;
      changes.owner_agent = [before?.slug ?? null, after?.slug ?? null];
    }
  }
  if (input.goal_id !== undefined) patch.goalId = await resolveInitiativeGoal(tx, p.id, input.goal_id);
  // An initiative's integration branch is its `branch`; registering it enforces the naming rule and ownership.
  const integrationBranch = t.kind === "initiative" ? (input.integration_branch ?? input.branch)?.trim() : undefined;
  if (integrationBranch !== undefined) {
    await registerIntegrationBranch(tx, emit, p, t, integrationBranch, input);
    patch.branch = integrationBranch;
  }
  if (t.kind === "ticket" && input.branch !== undefined && input.branch.trim()) await assertTicketBranch(tx, p, t, input.branch.trim());

  // Moving under another initiative (or out to standalone) gives the ticket a key under its new
  // parent; the old key stays as an alias so every reference keeps resolving.
  let parentKeys: [string | null, string | null] | undefined;
  let rekey: [string, string] | undefined;
  if (input.parent_key !== undefined) {
    const old = t.parentId ? await readerOf(tx).get("tasks", { id: t.parentId }) : undefined;
    const newParent = input.parent_key === null ? undefined : await resolveParent(tx, p.id, input.parent_key);
    const newParentId = newParent?.id ?? null;
    if (newParentId !== t.parentId) {
      patch.parentId = newParentId;
      parentKeys = [old?.key ?? null, newParent?.key ?? null];
      const assigned = await assignKey(tx, p, "ticket", newParent, undefined);
      patch.key = assigned.key;
      rekey = [t.key, assigned.key];
    }
  }

  const blockerIds = blockedBy ? await resolveTaskBlockers(tx, p.id, blockedBy.keys, t.key) : undefined;
  // PLA-I80-3: the waits the screen sets (tasks only), resolved before anything is written.
  const waitIds = input.wait_for !== undefined ? await resolveTaskBlockers(tx, p.id, [...new Set(input.wait_for)], t.key) : undefined;

  if (input.branch !== undefined && t.kind === "ticket") patch.branch = input.branch;
  if (input.pr_url !== undefined) patch.prUrl = input.pr_url;
  if (input.summary !== undefined) patch.summary = input.summary;
  if (input.title !== undefined && input.title.trim()) patch.title = input.title.trim();
  if (input.scope !== undefined) patch.scope = input.scope;
  if (input.phase !== undefined) patch.phase = input.phase;
  if (input.base_branch !== undefined) patch.baseBranch = await initiativeBaseFor(tx, p, input.base_branch);
  if (input.next_action !== undefined) patch.nextAction = input.next_action;
  if (input.in_progress_note !== undefined) patch.inProgressNote = input.in_progress_note;
  if (input.state_note !== undefined) {
    patch.stateNote = input.state_note;
    patch.stateNoteAt = input.state_note.trim() ? uowOf(tx).now : null;
  }
  const warnings: WriteWarning[] = [...oldSpellings];
  if (input.scope && STATUS_HEADING.test(input.scope)) warnings.push("scope has a status section: keep scope as the spec and put where things stand in state_note");

  for (const [field, name] of Object.entries(FIELD_NAMES) as [keyof Task, string][]) {
    const before = t[field];
    const after = patch[field as keyof TaskPatch];
    if (!(field in patch)) continue;
    if (Array.isArray(before) && Array.isArray(after) ? JSON.stringify(before) === JSON.stringify(after) : after === before) continue;
    changes[name] = field === "parentId" ? parentKeys! : [before, after];
  }

  const u = await updateTask(tx, t, patch, !noteOnly);
  if (rekey) await addAlias(tx, p.id, t.id, rekey[0]);
  // PLA-I82-5: the idea now names its initiative, so the plan is reachable: link the steps the PO already filed.
  if (typeof patch.promotedTo === "string" && patch.promotedTo !== t.promotedTo) {
    const target = await requireTask(tx, p.id, patch.promotedTo);
    if (target.kind === "initiative") await linkPlanSteps(tx, emit, p.id, target);
  }
  if (blockedBy && blockerIds) {
    await replaceBlockers(tx, t.id, blockerIds, blockedBy.typed);
    changes.blocked_by = [null, [...blockedBy.keys.sort(), ...blockedBy.typed]];
  }
  if (waitIds && input.wait_for) {
    const uow = uowOf(tx);
    await uow.delete("taskBlockers", { taskId: t.id });
    for (const blockerId of new Set(waitIds)) await uow.insert("taskBlockers", { taskId: t.id, blockerId });
    changes.blocked_by = [null, [...new Set(input.wait_for)].sort()];
  }
  if (input.checks !== undefined) {
    const changed = await replaceChecks(tx, t.id, input.checks);
    if (changed) changes.checks = changed;
  }
  if (input.withdraw_blocker) await withdrawParsedBlocker(tx, emit, u, input.withdraw_blocker, ctx);
  // A parsed line never moves the task (only blocked_note's lines hold a Blocked ticket, like any blocker).
  const parsed = await syncOwnerLines(tx, emit, u, parsedTexts(u, input.status !== "Blocked" ? input.note : undefined), { fromRun: writtenByRun(ctx), changed: new Set(Object.keys(input)) });
  warnings.push(...parsed);

  const changedNames: string[] = [];
  if (patch.status !== undefined && patch.status !== t.status) {
    changedNames.push("status");
    await emit("task.status", u, { from: t.status, to: patch.status, ...(patch.blockedNote ? { note: patch.blockedNote } : {}) });
    if (logged) {
      await emit("task.delegated_move", u, {
        from: t.status,
        to: patch.status,
        action: actionForMove(t.status, input.status!),
        reason: input.reason?.trim(),
        ...(delegated ? { message_id: delegated.messageId, quote: delegated.quote } : {}),
      });
    }
    // PLA-I88-20: a closed task asks nothing more; its open questions close with it.
    if ((TERMINAL as readonly string[]).includes(u.status)) await withdrawQuestionsOfClosedTask(tx, emit, u);
    // PLA-I88-21: an idea that became this task is dropped with it.
    if (patch.status === ST.wontDo && t.kind !== "idea") {
      const ideas = await dropIdeasOfDropped(tx, emit, p, u);
      if (ideas.length) changedNames.push("ideas_dropped");
    }
    if (t.owner) {
      changedNames.push("claim");
      await emit("claim.released", u, { owner: t.owner, reason: "status" });
    }
    // Closing with something still running on the machine is allowed (agents own Done), but each item is named
    // with its teardown so the closer, or the owner on the screen, can clean up.
    if (patch.status === "Done" || patch.status === "Won't do") {
      for (const f of await liveTaskFootprint(tx, t.id)) warnings.push({ code: "FOOTPRINT_LIVE", kind: f.kind, locator: f.locator, teardown: f.teardown });
    }
    // The headline talks about where things stand; an initiative moving or a ticket closing dates it.
    if (t.kind === "initiative" || patch.status === "Done") await markHeadlineStale(tx, p.id);
    if (input.no_pr_reason?.trim() && NEEDS_PR.includes(u.status) && !u.prUrl) {
      changedNames.push("no_pr");
      await emit("task.no_pr", u, { reason: input.no_pr_reason.trim(), to: u.status });
    }
    // An initiative check derived from this ticket ticks itself when the ticket is Done.
    if (patch.status === "Done" && t.kind === "ticket") await tickDerived(tx, emit, u, ctx.actor);
    // A ticket reaching In review or later may be what a Blocked ticket waited for.
    await promoteUnblocked(tx, emit, p.id);
    // PLA-270: a step that landed may be the last one its owner's request waited for.
    await closeLandedOrders(tx, emit, p, u);
    // PLA-I73-2: a step sent back from review may have steps stacked on it: they are told, so their next run
    // rebases onto its new commits before delivering.
    if (t.status === "In review" && patch.status === "Ready") {
      for (const d of await stackedOn(tx, t.id)) await emit("note", d as never, { text: say(STACK_WORDS).sentBack(u.key) });
    }
  }
  if (rekey) {
    changedNames.push("key");
    await emit("task.rekeyed", u, { from: rekey[0], to: rekey[1], reason: "moved" });
  }
  if (Object.keys(changes).length) {
    changedNames.push(...Object.keys(changes));
    await emit("task.updated", u, { changes });
  }
  if (input.status !== "Blocked" && input.note?.trim()) {
    changedNames.push("note");
    // PLA-316: Plania's own notes may carry a kind too (merge_conflict), so a run can find them; never owner_changes.
    await addNote(emit, u, input.note, ctx.human ? screenNoteFields(input) : ctx.system && input.note_kind?.trim() ? { kind: input.note_kind.trim() } : {});
  }
  // Blocked with blockers that already hold goes straight back to Ready.
  if (parsed.length || input.withdraw_blocker) changedNames.push("blocked_by");
  if (patch.status === "Blocked") await promoteUnblocked(tx, emit, p.id);
  return writeReply(tx, u, ctx, changedNames, { ...(rekey ? { previous_key: rekey[0] } : {}), ...(legacyHint ? { hint: legacyHint } : {}) }, warnings);
}

// R-06: hand a claim to another session (or "open" to anyone) with what is done, what is next and the
// branch head. The receiver claims within ten minutes; meanwhile nobody else may. After that, open to all.
export const HANDOFF_HOLD_MIN = 10;

export async function handoff(
  db: Db,
  input: { project: string; key: string; to: string; note: string; head_sha?: string },
  ctx: Ctx,
) {
  if (!input.note.trim()) throw new ToolError("INVALID_QUESTION", { field: "note", hint: "say what is done, what is next and the branch head" });
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const now = ctx.clock?.() ?? uowOf(tx).now; // PLA-I98-8
    const owner = await heldBy(tx, t, now);
    if (owner && owner.session_id !== ctx.actor.session_id && !ctx.human) throw new ToolError("NOT_OWNER", { owner, lease_until: iso(t.leaseUntil) });
    const until = new Date(now.getTime() + HANDOFF_HOLD_MIN * 60_000);
    // What the ticket still has running, so whoever takes it over knows before starting a second server.
    const footprint = await liveTaskFootprint(tx, t.id);
    const record = { to: input.to.trim() || "open", note: input.note.trim(), ...(input.head_sha ? { head_sha: input.head_sha } : {}), from: ctx.actor, at: now.toISOString(), until: until.toISOString(), footprint };
    const to = t.status === "In progress" ? "Ready" : t.status;
    const u = await updateTask(tx, t, { ...NO_LEASE, status: to, handoff: record }, true);
    await emit("claim.handoff", u, { ...record, from_status: t.status });
    return writeReply(tx, u, ctx, ["claim", "handoff", ...(to !== t.status ? ["status"] : [])], { handoff: record, footprint });
  });
}

export async function setTask(db: Db, input: SetTaskInput, ctx: Ctx) {
  const p = await findProject(db, input.project);
  const merge = await followMergeFirst(db, p, input, ctx);
  if (merge?.read.state === "merged" && input.version === merge.version) input = { ...input, version: merge.after };
  try {
    return await writeTx(db, p, ctx, (tx, emit) => setTaskInTx(tx, emit, p, input, ctx));
  } catch (e) {
    // The refusal says what GitHub said, so the agent knows whether to wait for the merge or for GitHub.
    if (merge && merge.read.state !== "merged" && e instanceof ToolError && (e.code === "INVALID_TRANSITION" || e.code === "EVIDENCE_REQUIRED")) {
      throw new ToolError(e.code, { ...e.detail, github: merge.read.state === "unreadable" ? `GitHub could not be read: ${merge.read.why}` : merge.read.state === "no_pr" ? "no PR found for this step" : `PR #${merge.read.number} is not merged` });
    }
    throw e;
  }
}

// PLA-I87-3: an agent's Merged or Done on an In review code step whose PR is already merged on GitHub (the poller not
// there yet) used to need a hand-written ci result naming the merge commit, then Merged, then Done. Now the server asks
// GitHub first, as the poller would, before taking the write lock: a merged PR is recorded and the step moves to Merged
// as the poller's own write; then the agent's move goes on. Not merged, or GitHub unreadable: nothing moves and the
// usual rule answers. Only from In review: a step still In progress may be the caller's own run, which the merge-wins
// path would stop. The reader is the jobs' (startJobs sets it); tests set their own; without one nothing is asked.
let mergeReader: GithubDeps | null = null;
export function setMergeReader(deps: GithubDeps | null): void {
  mergeReader = deps;
}
const CODE_LIKE = ["code", "bug", "debt"];
export async function followMergeFirst(db: Db, p: Project, input: SetTaskInput, ctx: Ctx): Promise<{ read: MergeRead; version: number; after: number } | null> {
  if (!mergeReader || ctx.human || ctx.system || (input.status !== ST.merged && input.status !== ST.done)) return null;
  const t = await findTask(db, p.id, input.key);
  if (!t || t.kind !== "ticket" || t.status !== ST.inReview || !CODE_LIKE.includes(t.workType ?? "code")) return null;
  const { followMerge } = await import("../jobs/github.js");
  const read = await followMerge(db, p, t.key, mergeReader).catch((e: unknown): MergeRead => ({ state: "unreadable", why: e instanceof Error ? e.message : String(e) }));
  const after = read.state === "merged" ? ((await findTask(db, p.id, t.key))?.version ?? t.version) : t.version;
  return { read, version: t.version, after };
}

// CI reports where a ticket's code is: pr_url and branch. Trusted and commutative with agent edits,
// so it needs no version and no lease; it bumps the version so readers notice.
export async function setTaskLinks(
  db: Db,
  input: { project: string; key: string; pr_url?: string; branch?: string },
  ctx: Ctx,
) {
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const patch: TaskPatch = {};
    const changes: Record<string, [unknown, unknown]> = {};
    if (input.pr_url !== undefined && input.pr_url !== t.prUrl) {
      patch.prUrl = input.pr_url;
      changes.pr_url = [t.prUrl, input.pr_url];
    }
    if (input.branch !== undefined && input.branch !== t.branch) {
      patch.branch = input.branch;
      changes.branch = [t.branch, input.branch];
    }
    if (!Object.keys(changes).length) return writeReply(tx, t, ctx, []);
    const u = await updateTask(tx, t, patch, true);
    await emit("task.updated", u, { changes });
    return writeReply(tx, u, ctx, Object.keys(changes));
  });
}

const CLAIMABLE_FROM = ["Backlog", "Ready", "In progress", "In review", "Blocked"];

// Two path globs overlap when one's fixed prefix (up to its first wildcard) starts the other's.
export function areasOverlap(a: string, b: string): boolean {
  const prefix = (g: string) => g.split(/[*?[{]/)[0]!.replace(/\/+$/, "");
  const pa = prefix(a);
  const pb = prefix(b);
  return pa.startsWith(pb) || pb.startsWith(pa);
}
export const TTL = { default: 30, min: 5, max: 240 } as const;

function ttlMinutes(ttl: number | undefined): number {
  const m = ttl ?? TTL.default;
  if (!Number.isInteger(m) || m < TTL.min || m > TTL.max) throw new ToolError("INVALID_TTL", { min: TTL.min, max: TTL.max });
  return m;
}

// PLA-I98-8: from is the caller's clock (Ctx.clock), or the write's own (uow.now) without one.
const leaseEnd = (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000);

export type ClaimInput = {
  project: string;
  key: string;
  action?: "claim" | "heartbeat" | "release";
  ttl_minutes?: number;
  workspace?: Workspace;
  release_to?: "Ready" | "Backlog";
  /** PLA-I87-5: take over a live lease the caller's own earlier session holds. */
  take_over?: boolean;
};

// claim: take the ticket (In progress) for ttl minutes; claiming it again from the same session extends it.
// heartbeat: extend your lease. release: give it back (In progress goes to release_to, default Ready).
export async function claimInTx(tx: Q, emit: Emit, p: Project, input: ClaimInput, ctx: Ctx) {
  const action = input.action ?? "claim";
  const minutes = ttlMinutes(input.ttl_minutes);
  const t = await requireTask(tx, p.id, input.key);
  if (t.kind !== "ticket") throw new ToolError("NOT_CLAIMABLE", { reason: t.kind === "idea" ? "ideas are not claimed" : "initiatives are not claimed" });
  const uow = uowOf(tx);
  // PLA-I98-8: lease times against the caller's clock; with none, the write's own.
  const now = ctx.clock?.() ?? uow.now;
  // PLA-198: a lease an ended run left is free to claim (heldBy).
  const owner = await heldBy(tx, t, now);
  const mine = owner?.session_id === ctx.actor.session_id;
  const held = () => new ToolError("CLAIM_HELD", { owner, lease_until: iso(t.leaseUntil), workspace: t.workspace });
  let workspace = input.workspace ? { machine: ctx.actor.machine, ...input.workspace } : undefined;
  const warnings: string[] = [];
  const reply = (u: Task, changed: string[]) => writeReply(tx, u, ctx, changed, { claim: claimShape(u), workspace: u.workspace }, warnings);

  if (action === "release") {
    if (!t.owner) return reply(t, []); // nothing held: releasing again is a no-op
    if (!mine && !ctx.human) throw new ToolError("NOT_OWNER", { owner, lease_until: iso(t.leaseUntil) });
    const to = t.status === "In progress" ? (input.release_to ?? "Ready") : t.status;
    const u = await updateTask(tx, t, { ...NO_LEASE, status: to }, true);
    await emit("claim.released", u, { owner: t.owner, from: t.status, to });
    return reply(u, to !== t.status ? ["claim", "status"] : ["claim"]);
  }

  // PLA-I87-5: the same agent on the same machine, back in a new session (a context reset, a new chat, a restart), takes
  // its own lease over instead of waiting it out; the old session is named in claim.taken_over and fenced off. It asks
  // with take_over: a parallel session of the same agent (another window, a subagent) may still be working, and is not
  // fenced by accident. Without it, CLAIM_HELD says your_earlier_session.
  const yours = !!owner && !mine && action === "claim" && (await sameHolder(tx, t.id, owner, ctx));
  const takenFrom = yours && input.take_over ? owner : null;
  if (owner && !mine && !takenFrom) {
    if (yours) throw new ToolError("CLAIM_HELD", { owner, lease_until: iso(t.leaseUntil), workspace: t.workspace, your_earlier_session: true, hint: "claim again with take_over: true if that session is gone" });
    throw held();
  }

  if (mine) {
    // Heartbeat, or a repeated claim: extend the lease without bumping the version.
    const [u] = await uow.update(
      "tasks",
      { id: t.id },
      { leaseUntil: leaseEnd(now, minutes), lastSeenAt: uow.now, expiringWarnedAt: null, ...(workspace ? { workspace } : {}) },
    );
    if (workspace) await emit("claim.workspace", u!, { workspace });
    return reply(u!, workspace ? ["claim", "workspace"] : ["claim"]);
  }

  if (action === "heartbeat") throw new ToolError("LEASE_EXPIRED", { hint: "claim again" });
  if (!CLAIMABLE_FROM.includes(t.status)) throw new ToolError("NOT_CLAIMABLE", { status: t.status });
  // A handoff holds the ticket for its receiver for a while; the receiver gets the note back.
  const hold = t.handoff && new Date(t.handoff.until) > now ? t.handoff : null;
  if (hold && hold.to !== "open" && hold.to !== ctx.actor.session_id && !ctx.human) {
    throw new ToolError("HANDOFF_HELD", { to: hold.to, until: hold.until, note: hold.note });
  }
  if (t.handoff) warnings.push(`handoff from ${t.handoff.from.agent} (${t.handoff.from.session_id}): ${t.handoff.note}`);
  const blockers = takenFrom ? [] : await unsatisfiedBlockers(tx, t);
  if (blockers.length) throw new ToolError("NOT_CLAIMABLE", { blocked_by: blockers });
  // A phase works on its initiative's integration branch unless told otherwise (R-09).
  const parent = t.parentId ? await uow.get("tasks", { id: t.parentId }) : undefined;
  if (workspace && !workspace.branch && parent?.branch) workspace = { ...workspace, branch: parent.branch };
  if (!workspace && parent?.branch) workspace = { machine: ctx.actor.machine, branch: parent.branch };
  if (workspace?.branch) await assertTicketBranch(tx, p, t, workspace.branch);
  // Other live claims on overlapping code areas are a warning, never a block (R-11).
  if (t.areas.length) {
    const live = (await uow.find("tasks", { projectId: p.id })).filter((o) => o.leaseUntil !== null && o.leaseUntil > now && o.id !== t.id);
    for (const other of live) {
      const overlap = other.areas.filter((a) => t.areas.some((b) => areasOverlap(a, b)));
      if (overlap.length) warnings.push(`${other.key} (${other.owner?.agent ?? "?"}) also works on ${overlap.join(", ")}`);
    }
  }

  const u = await updateTask(
    tx,
    t,
    {
      owner: ctx.actor,
      claimedAt: uow.now,
      leaseUntil: leaseEnd(now, minutes),
      lastSeenAt: uow.now,
      status: "In progress",
      blockedNote: null,
      expiringWarnedAt: null,
      handoff: null,
      // PLA-I83-6 (fork PLA-I3-5): a new holder bumps the fencing counter; writeTx refuses the session that held it before.
      fence: (t.fence ?? 0) + 1,
      ...(workspace ? { workspace } : {}),
    },
    true,
  );
  if (takenFrom) {
    await emit("claim.taken_over", u, { from_session: takenFrom.session_id, from: takenFrom, lease_until_was: iso(t.leaseUntil) });
    warnings.push(`took over the lease of your earlier session ${takenFrom.session_id}`);
  }
  await emit("claim.acquired", u, { from: t.status, ttl_minutes: minutes, lease_until: iso(u.leaseUntil), workspace: u.workspace, fence: u.fence, ...(t.handoff ? { handoff: t.handoff } : {}), ...(takenFrom ? { taken_over_from: takenFrom.session_id } : {}) });
  return writeReply(tx, u, ctx, ["claim", "status"], { claim: claimShape(u), workspace: u.workspace, ...(t.handoff ? { handoff: t.handoff } : {}) }, warnings);
}

// PLA-I87-5: is the live holder this caller in an earlier session? With an agent token: the holder's claim was made with
// the same token. Without one on either side: the same agent name on the same machine. A runner run's session never
// takes over or is taken over (two runs of one role are different workers), and a token never matches a tokenless claim.
async function sameHolder(tx: Q, taskId: string, owner: Actor, ctx: Ctx): Promise<boolean> {
  if (ctx.human || ctx.system || isRunSession(owner.session_id) || isRunSession(ctx.actor.session_id)) return false;
  const claims = await readerOf(tx).find("events", { taskId, type: "claim.acquired" }, { orderBy: [{ column: "id", desc: true }] });
  const claimed = claims.find((e) => e.actor?.session_id === owner.session_id);
  const theirs = claimed?.tokenId ?? null;
  const mine = ctx.tokenId ?? null;
  if (theirs || mine) return !!theirs && theirs === mine;
  return !!owner.agent && owner.agent === ctx.actor.agent && !!owner.machine && !!ctx.actor.machine && sameMachine(owner.machine, ctx.actor.machine);
}

// 2.8: claim {action: heartbeat, key: "*"} extends every lease this session holds in the project in
// one call, so a long session cannot forget a ticket. Emits nothing (the feed stays clean).
export async function heartbeatAll(db: Db, input: ClaimInput, ctx: Ctx) {
  const p = await findProject(db, input.project);
  const minutes = ttlMinutes(input.ttl_minutes);
  return writeTx(db, p, ctx, async (tx) => {
    const uow = uowOf(tx);
    const now = ctx.clock?.() ?? uow.now; // PLA-I98-8
    const mine = (await uow.find("tasks", { projectId: p.id })).filter((t) => t.leaseUntil !== null && t.leaseUntil > now && t.owner?.session_id === ctx.actor.session_id);
    const rows = mine.length ? await uow.update("tasks", { id: mine.map((t) => t.id) }, { leaseUntil: leaseEnd(now, minutes), lastSeenAt: uow.now, expiringWarnedAt: null }) : [];
    return { extended: rows.map((r) => r.key).sort(), lease_until: rows[0] ? iso(rows[0].leaseUntil) : null, changed: rows.length ? ["claim"] : [] };
  });
}

export async function claim(db: Db, input: ClaimInput, ctx: Ctx) {
  if (input.key === "*") {
    if ((input.action ?? "claim") !== "heartbeat") throw new ToolError("NOT_CLAIMABLE", { reason: 'key "*" is only for action heartbeat' });
    return heartbeatAll(db, input, ctx);
  }
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, (tx, emit) => claimInTx(tx, emit, p, input, ctx));
}
