// PLA-I3-4: the loop's model. Pure functions over a plain snapshot of the plan:
//   desired(state)        the runs that should exist now, each with the state condition (rule) that wants it
//   diff(desired, runs)   what the loop would start that nothing queued (missing), and what the wake table queued that
//                         the loop would not (extra)
//   checkInvariants(...)  the three rules every state must keep (one writer per workspace, every open step is someone's
//                         turn, nothing lands above its level)
// No database, no clock, no env: src/runner/loop/state.ts builds a LoopState from Postgres, src/runner/loop/sim.ts from an
// in-memory world. docs/loop.md maps every wake rule in src/runner/events.ts to the rule here that replaces it.
// PLA-I83-5: ported from the fork with PR #20's rule changes (PO by capabilities, questions before tickets, a resumed
// project's PO not wanted twice), so shadow measures the loop that will be switched on; loopMode keeps off.
import { ST } from "../../state/status.js";

export type LoopMode = "off" | "shadow" | "on";

// PLANIA_LOOP (PLA-I85-1, fork PLA-I3-5): on (the default: unset, empty, on, or any value it does not know) queues the
// runs the plan wants; shadow only records what it would queue (loop.diff) and starts nothing; off does nothing. With
// the wake table gone, shadow and off start no state-driven wake at all: they are for tests and diagnosis, never a
// default. An unknown value is on, so a typo never silently stops the work.
export function loopMode(env: NodeJS.ProcessEnv = process.env): LoopMode {
  const v = env.PLANIA_LOOP?.trim().toLowerCase();
  return v === "shadow" || v === "off" ? v : "on";
}

// Times are epoch milliseconds, so the model needs no Date and a simulation can count steps.
export type LProject = {
  id: string;
  slug: string;
  paused: boolean;
  // How much may land without the owner's Aceptar: 0 nothing, 1 changes the screen does not show
  // (settings.auto_accept_invisible), 2 every change (settings.auto_accept).
  level: 0 | 1 | 2;
  // The newest time its runs were resumed (a new project's first wake is one), null if never.
  resumedAt: number | null;
  nextFirst?: string | null;
  // PLA-I86-1: settings.crew. "functions": the four functions take the work of the roles they replace; unset or
  // "roles": the ten roles, and no function seat is ever wanted.
  crew?: "roles" | "functions";
  // PLA-258: when its newest active goal was set (created or changed), null without one.
  goalAt?: number | null;
  // PLA-I92-5: when its runs were last paused (project.runs_paused), null if never. With resumedAt after it, the plan's
  // wants older than this are a resume's leftovers (settleResume).
  pausedAt?: number | null;
};

// capabilities: the project slugs a shared agent serves (a company-wide PO named in its capabilities, PLA-I3-5).
// PLA-I86-1: fn, the function a function seat plays (its role is then the function's runs_as); null or unset otherwise.
export type LAgent = { id: string; slug: string; role: string; projectId: string | null; paused: boolean; capabilities?: string[]; fn?: string | null };

export type LTask = {
  id: string;
  key: string;
  projectId: string;
  kind: "ticket" | "idea";
  status: string;
  // The runner agent it is given to (owner_agent), null when unowned or given to a person.
  owner: string | null;
  workType: string | null;
  priority?: string | null;
  // [PRUEBA] in the title: a guided test step nobody wakes on.
  prueba: boolean;
  // workableRule's parts (src/state/workable.ts), read by whoever builds the state.
  blocked: boolean;
  leaseLive: boolean;
  personOwned: boolean;
  parentHeld: boolean;
  // A step of an initiative: true when the initiative started (Active, or built from an idea the owner said
  // «Constrúyelo» to); null for a standalone ticket.
  parentStarted: boolean | null;
  // When it last moved into its status.
  statusAt: number;
  // When its last blocker landed (it became free to work), null when it had none. A Ready ticket's want starts at the
  // later of statusAt and this: a run that found it still blocked does not answer it.
  unblockedAt?: number | null;
  // Ready because a runner run of this agent set it back (it handed it back unsolved, PLA-188); null otherwise.
  handedBackBy: string | null;
  // In progress, held by the lease of a runner run that is no longer live (it ended, or its lease lapsed): that agent.
  heldByEndedRun: string | null;
  // PLA-I99-7: the seat whose runs ended holding this step without moving it, and how many did in a row since the step
  // last changed (src/runner/held-turns.ts). Null or unset: none.
  noProgress?: { agentId: string; turns: number } | null;
  // PLA-I99-10 (ADR 0022): the key of the initiative whose one branch and folder this step works in; unset or null, the
  // step's own folder.
  workspace?: string | null;
  // In review: the newest red CI and the newest review on its PR.
  ciRedAt: number | null;
  reviewAt: number | null;
  // Ideas.
  stage?: string | null;
  // PLA-I111-2: the stages its route goes through (null: the full path). A stage off the route wants nobody.
  route?: string[] | null;
  stageAt?: number | null;
  origin?: string | null;
  promotedTo?: string | null;
  // The owner's «Constrúyelo» on the idea (pedido.construir), when.
  buildAskedAt?: number | null;
  // PLA-I92-5: a ticket's initiative key (its parent), for collapsing a resume's leftovers per initiative.
  parentKey?: string | null;
  // PLA-I92-5: ideas, the newest write the owner made on it (any event whose actor is the owner), null if none.
  ownerTouchedAt?: number | null;
  // PLA-I92-5 (review): when it was made (the same createdAt stage-docs reads); statusAt stands in when absent.
  createdAt?: number;
};

export const ACTIVE_RUN = ["queued", "starting", "running"] as const;
export const LIVE_RUN = ["starting", "running"] as const;
export type LRunStatus = "queued" | "starting" | "running" | "ok" | "fail" | "skipped" | "stopped";

export type LRun = {
  id: string;
  agentId: string;
  projectId: string;
  taskKey: string | null;
  // task:<key>, general, consulta:<id>, trial:<id> (src/runner/queue.ts workKeyOf).
  workKey: string;
  status: LRunStatus;
  trigger: string;
  lane: string;
  queuedAt: number;
  stopReason?: string | null;
  // PLA-258: skipped because the project had no goal (the runner's «skipped: no goal»).
  noGoal?: boolean;
  // PLA-342: failed before its process started, for a cause on the machine (MACHINE_START_FAILURES).
  machineStart?: boolean;
  // PLA-342: set by markStaleStarts on a machineStart run once a later run of the same agent in the project got past
  // its start: the cause is gone, so this run did not have its turn and the loop queues its step again.
  staleStart?: boolean;
  // PLA-I108-1: set by markStartRetries on a machineStart run while its slot still has start retries left: the run had
  // no turn, and the loop queues the step again after a short wait (retryNotBefore).
  startRetry?: boolean;
};

export type LQuestion = {
  id: string;
  projectId: string;
  taskKey: string;
  // The runner agent that asked, null for anyone else.
  askedBy: string | null;
  humanOnly: boolean;
  state: "open" | "answered" | "dismissed";
  askedAt: number;
  answeredAt: number | null;
};

export type LoopState = {
  companyPaused: boolean;
  projects: LProject[];
  agents: LAgent[];
  tasks: LTask[];
  runs: LRun[];
  questions: LQuestion[];
  // The newest message the owner wrote in the company thread, and the project it was written from.
  ownerMessage: { projectId: string; at: number } | null;
  // PLA-I86-1: which function replaces each role (kit/functions/functions.json, role → function), for projects on the
  // four functions. Unset: no function replaces any role.
  crewMap?: Record<string, string>;
};

export type RuleId =
  | "ready-taller"
  | "ready-owner"
  | "po-scoped-code"
  | "held-by-ended-run"
  | "answer-waiting"
  | "po-question"
  | "pr-feedback"
  | "idea-stage"
  | "build-asked"
  | "project-resumed"
  | "owner-message";

// PLA-I92-5: stale, the want began before the pause its project was resumed from (a resume's leftover); notBefore, when
// such a run may start (a little after the resume, so what the owner asks for right after it goes first); owner, the
// want is the owner's own request (his Pedir or «Constrúyelo»), queued with trigger owner so admission takes it first.
export type Want = { agentId: string; projectId: string; taskKey: string | null; rule: RuleId; since: number; stale?: boolean; notBefore?: number; owner?: boolean };

export const workKeyOfWant = (taskKey: string | null): string => (taskKey ? `task:${taskKey}` : "general");
const slotOf = (agentId: string, projectId: string, workKey: string): string => `${agentId}|${projectId}|${workKey}`;

const TALLER_WORK = new Set(["code", "bug", "debt", "ops"]);
const TALLER_CODE = new Set(["code", "bug", "debt"]);
const STAGE_OWNER: Record<string, string | null> = { idea: "product-owner", research: "research", design: "artist", planning: "product-owner", ready: null };
// A run that ended this way did not do its work: the process died or never came up (admission.ts, sweepOrphans).
// PLA-301: plan_unreachable, the process ran but its connection to the plan server never came up (runner.ts finishRun):
// it never read or claimed the step, so it had no turn either.
export const PLAN_UNREACHABLE = "plan_unreachable";
export const CRASH_STOPS = new Set(["start_lost", "worker_lost", "orphaned", "crash", PLAN_UNREACHABLE]);
// A queued run the loop itself ended because nothing wanted it (PLA-I3-5's loop in on; the simulation's today) had no turn.
export const NOT_WANTED_STOP = "not_wanted";
// PLA-I99-7: a run that ends holding its step without moving it (no result, no question, no new commit on its branch)
// had a no-progress turn. After this many in a row by one seat on one step, the loop wants no more runs of that seat
// there: the step is the owner's, with one card that quotes what the last run said. Each claim moves the step's
// statusAt, so without this count a seat that kept ending that way was woken again without limit.
export const NO_PROGRESS_TURNS = 2;
/** The seat the loop no longer wakes on this step (it stalled NO_PROGRESS_TURNS times in a row), or null. */
export const stalledBy = (t: Pick<LTask, "noProgress">): string | null => (t.noProgress && t.noProgress.turns >= NO_PROGRESS_TURNS ? t.noProgress.agentId : null);

function index(state: LoopState) {
  const agents = new Map(state.agents.map((a) => [a.id, a]));
  const projects = new Map(state.projects.map((p) => [p.id, p]));
  const runsBySlot = new Map<string, LRun[]>();
  for (const r of state.runs) {
    const k = slotOf(r.agentId, r.projectId, r.workKey);
    runsBySlot.set(k, [...(runsBySlot.get(k) ?? []), r]);
  }
  return { agents, projects, runsBySlot };
}
type Index = ReturnType<typeof index>;

// The runner agent for a role in a project, as serviceAgent (src/runner/events.ts) picks it: the project's team member,
// else a company-level one named after the role, else the first company-level one by slug.
// PLA-I86-1: in a project on the four functions, the seat of the function that replaces the role (seatForRole,
// src/runner/function-seats.ts); on the ten roles a function seat is never picked.
export function serviceAgentOf(state: LoopState, role: string, projectId: string): LAgent | null {
  const fn = functionsOn(state, projectId) ? state.crewMap?.[role] : undefined;
  if (fn) return functionSeatOf(state, fn, projectId);
  const matching = state.agents.filter((a) => !a.fn && a.role === role).sort((a, b) => a.slug.localeCompare(b.slug));
  const team = matching.filter((a) => a.projectId === projectId);
  if (team.length) return team[0]!;
  const shared = matching.filter((a) => !a.projectId);
  return shared.find((a) => a.slug === role) ?? shared[0] ?? null;
}

const functionsOn = (state: LoopState, projectId: string): boolean => state.projects.find((p) => p.id === projectId)?.crew === "functions";
const functionSeatOf = (state: LoopState, fn: string, projectId: string): LAgent | null => state.agents.find((a) => a.fn === fn && a.projectId === projectId) ?? null;

// PLA-I86-1: who takes work wanted of `agent` in a project. On the four functions: a function seat as it is, the seat of
// the function that replaces a role's seat, and Asistente (the company's, which no function replaces) except for a
// planner's question, which goes to the owner. On the ten roles: any seat but a function seat.
export function crewAgentOf(state: LoopState, agent: LAgent | null | undefined, projectId: string, rule?: RuleId): LAgent | null {
  if (!agent) return null;
  if (!functionsOn(state, projectId)) return agent.fn ? null : agent;
  if (agent.fn) return agent;
  const fn = state.crewMap?.[agent.role];
  if (fn) return functionSeatOf(state, fn, projectId);
  return rule === "po-question" ? null : agent;
}

function poOf(state: LoopState, project: LProject): LAgent | null {
  if (project.crew === "functions") return serviceAgentOf(state, "product-owner", project.id);
  const pos = state.agents.filter((a) => !a.fn && a.role === "product-owner");
  return pos.find((a) => a.projectId === project.id) ?? pos.find((a) => !a.projectId && (a.slug === `po-${project.slug}` || !!a.capabilities?.includes(project.slug))) ?? null;
}

function asistenteOf(state: LoopState): LAgent | null {
  const rows = state.agents.filter((a) => !a.fn && a.role === "asistente").sort((a, b) => a.slug.localeCompare(b.slug));
  return rows.find((a) => a.slug === "asistente") ?? rows[0] ?? null;
}

// PLA-342: start failures whose cause is on the machine, not in the step or the project's setup: the folder could not
// be made or read, the branch was held elsewhere, the start branch could not be fetched. Reasons as failReason reads
// them (src/runner/start-failures.ts).
export const MACHINE_START_FAILURES: ReadonlySet<string> = new Set(["worktree add", "branch in another folder", "worktree unreadable", "fetch origin/sandbox", "read copy checkout"]);
// A step is queued again by itself after such a failure at most this many times; then it is the owner's.
export const STALE_START_RETRIES = 2;

/** PLA-342: marks the machine start failures that a later started run proves stale. Two steps failed at start for the
 *  same cause on the machine; the owner retried one, it ran, and the other stayed parked until he retried it too. A
 *  later run of the same agent in the same project that got past its start (running, or ended ok) shows the cause is
 *  gone. A slot with more than STALE_START_RETRIES such failures is left alone: its own problem, the owner's card. */
export function markStaleStarts(runs: LRun[]): void {
  const started = new Map<string, number>();
  for (const r of runs) {
    if (r.status !== "running" && r.status !== "ok") continue;
    const k = `${r.agentId}|${r.projectId}`;
    started.set(k, Math.max(started.get(k) ?? -1, r.queuedAt));
  }
  const bySlot = new Map<string, LRun[]>();
  for (const r of runs) {
    if (r.status !== "fail" || !r.machineStart) continue;
    const k = `${r.agentId}|${r.projectId}|${r.workKey}`;
    bySlot.set(k, [...(bySlot.get(k) ?? []), r]);
  }
  for (const failed of bySlot.values()) {
    // PLA-I108-1: each round is now one start and its own retries (MACHINE_START_RETRIES), so the cap counts rounds.
    if (failed.length > STALE_START_RETRIES * (MACHINE_START_RETRIES + 1)) continue;
    for (const r of failed) if ((started.get(`${r.agentId}|${r.projectId}`) ?? -1) > r.queuedAt) r.staleStart = true;
  }
}

// PLA-I108-1: a start that fails for a cause on the machine is tried again by itself. Measured: every step of an
// approved initiative failed at `git worktree add`, each failure counted as the step's turn, and nothing started for 58
// minutes. Such a failure is no turn had while its slot has retries left: the loop queues the step again after
// MACHINE_START_BACKOFF_MS (seconds, then a minute). After MACHINE_START_RETRIES retries in a row the newest failure is
// the step's turn: the owner's card («No pudo arrancar», with its retry). A run the owner asked for (his retry) starts
// a new round.
export const MACHINE_START_RETRIES = 3;
export const MACHINE_START_BACKOFF_MS: readonly number[] = [5_000, 20_000, 60_000];

/** The newest machine start failures in a row of one slot's runs (any order in, newest first out): the round still
 *  being retried. Active runs at the head are skipped (the retry already queued); a stale failure (PLA-342), any other
 *  ended run, or the failure of a run the owner asked for (counted) ends the round. */
export function startFailureRound<R extends Pick<LRun, "status" | "queuedAt" | "trigger" | "machineStart" | "staleStart">>(slotRuns: readonly R[]): R[] {
  const out: R[] = [];
  for (const r of [...slotRuns].sort((a, b) => b.queuedAt - a.queuedAt)) {
    if ((ACTIVE_RUN as readonly string[]).includes(r.status) && out.length === 0) continue;
    if (r.status !== "fail" || !r.machineStart || r.staleStart) break;
    out.push(r);
    if (r.trigger === "owner") break;
  }
  return out;
}

/** PLA-I108-1: marks the machine start failures that are still being retried (startRetry). Call after markStaleStarts. */
export function markStartRetries(runs: LRun[]): void {
  const bySlot = new Map<string, LRun[]>();
  for (const r of runs) {
    const k = `${r.agentId}|${r.projectId}|${r.workKey}`;
    bySlot.set(k, [...(bySlot.get(k) ?? []), r]);
  }
  for (const slot of bySlot.values()) {
    const round = startFailureRound(slot);
    if (round.length === 0 || round.length > MACHINE_START_RETRIES) continue;
    for (const r of round) r.startRetry = true;
    // An earlier round that ran out (before the owner's retry) is behind this one: it is no turn had either, or it
    // would still answer the want this round is retrying.
    const oldest = Math.min(...round.map((r) => r.queuedAt));
    for (const r of slot) if (r.status === "fail" && r.machineStart && r.queuedAt < oldest) r.staleStart = true;
  }
}

// A run that ended having had its turn: ok, skipped, or a fail or stop that was not a crash.
const hadItsTurn = (r: LRun): boolean =>
  !r.staleStart &&
  !r.startRetry &&
  r.stopReason !== NOT_WANTED_STOP && (r.status === "ok" || r.status === "skipped" || ((r.status === "fail" || r.status === "stopped") && !CRASH_STOPS.has(r.stopReason ?? "")));

// The want is already answered: a run of that agent on that work, queued at or after `since`, ended having had its turn.
// A live or queued run does not discharge it: it is the run that meets it.
function discharged(ix: Index, agentId: string, projectId: string, taskKey: string | null, since: number): boolean {
  // PLA-258: a run skipped for want of a goal had no turn once a goal was set after it: the owner's request waits for
  // the goal, then wakes the PO once, without a second «Que empiece ya».
  const goalAt = ix.projects.get(projectId)?.goalAt ?? null;
  return (ix.runsBySlot.get(slotOf(agentId, projectId, workKeyOfWant(taskKey))) ?? []).some((r) => r.queuedAt >= since && hadItsTurn(r) && !(r.noGoal && goalAt != null && goalAt > r.queuedAt));
}

// The same question asked of a plain state (the turn rule reads it without the index).
export function finishedSince(state: LoopState, agentId: string, projectId: string, taskKey: string | null, since: number): boolean {
  const wk = workKeyOfWant(taskKey);
  return state.runs.some((r) => r.agentId === agentId && r.projectId === projectId && r.workKey === wk && r.queuedAt >= since && hadItsTurn(r));
}

// When a Ready ticket became workable.
export const readySince = (t: LTask): number => Math.max(t.statusAt, t.unblockedAt ?? -1);

// Some run of the agent in the project, on any work, queued at or after `since`, that is active or ended.
function ranInProjectSince(state: LoopState, agentId: string, projectId: string, since: number): boolean {
  return state.runs.some((r) => r.agentId === agentId && r.projectId === projectId && r.queuedAt >= since && !(r.status === "fail" && CRASH_STOPS.has(r.stopReason ?? "")));
}

// The PO already worked this ticket (a run of its on the key that is live or ended ok, PLA-211).
function poRanOn(state: LoopState, po: string, projectId: string, key: string): boolean {
  return state.runs.some((r) => r.agentId === po && r.projectId === projectId && r.taskKey === key && (r.status === "running" || r.status === "ok"));
}

// workable (src/state/workable.ts): Ready, no live lease, unblocked, its initiative not On hold, not a person's.
export const isWorkable = (t: LTask): boolean => t.kind === "ticket" && t.status === ST.ready && !t.leaseLive && !t.blocked && !t.parentHeld && !t.personOwned;

// Who works a ticket: its runner owner, else Taller for Taller work. Null when nobody on the runner does.
export function workerOf(state: LoopState, t: LTask): LAgent | null {
  // PLA-I86-1: a ticket a role's seat owns is the replacing function's on the four functions.
  if (t.owner) return crewAgentOf(state, state.agents.find((a) => a.id === t.owner), t.projectId);
  if (t.workType && TALLER_WORK.has(t.workType)) return serviceAgentOf(state, "taller", t.projectId);
  return null;
}

// Who takes a Ready ticket next, and the rule that says so: Taller for its own or unowned Taller work, the PO for its own
// (Taller once the PO has scoped it as code, PLA-211), any other runner owner for its own.
export function readyWorkerOf(state: LoopState, t: LTask): { agent: LAgent; rule: RuleId } | null {
  const worker = workerOf(state, t);
  if (!worker) return null;
  if (worker.role === "taller") return { agent: worker, rule: "ready-taller" };
  if (worker.role === "product-owner" && t.workType && TALLER_CODE.has(t.workType) && poRanOn(state, worker.id, t.projectId, t.key)) {
    const taller = serviceAgentOf(state, "taller", t.projectId);
    return taller ? { agent: taller, rule: "po-scoped-code" } : null;
  }
  return { agent: worker, rule: "ready-owner" };
}

// The runs that should exist. One want per (agent, project, work key), as insertRun allows one active run per slot; the
// first rule that wants a slot names it.
export function desired(state: LoopState): Want[] {
  const ix = index(state);
  const out = new Map<string, Want>();
  const want = (wanted: LAgent | null | undefined, projectId: string, taskKey: string | null, rule: RuleId, since: number) => {
    // PLA-I86-1: on the four functions no seat of the ten roles is wanted; on the ten roles no function seat is.
    const agent = crewAgentOf(state, wanted, projectId, rule);
    if (!agent) return;
    const project = ix.projects.get(projectId);
    if (!project) return;
    // A switch that is off wants nothing: the company's for every role, a project's for all but Asistente.
    if (state.companyPaused || (project.paused && agent.role !== "asistente")) return;
    if (discharged(ix, agent.id, projectId, taskKey, since)) return;
    const k = slotOf(agent.id, projectId, workKeyOfWant(taskKey));
    if (!out.has(k)) out.set(k, { agentId: agent.id, projectId, taskKey, rule, since });
  };

  // PLA-I3-5: answers and questions first, so on a slot several rules want (an idea at its stage that also has an
  // answer waiting) the run says what changed last.
  for (const q of state.questions) {
    const asker = q.askedBy ? ix.agents.get(q.askedBy) : undefined;
    if (q.state === "answered" && q.answeredAt != null) want(asker, q.projectId, q.taskKey, "answer-waiting", q.answeredAt);
    if (q.state === "open" && !q.humanOnly && asker?.role === "product-owner") want(asistenteOf(state), q.projectId, q.taskKey, "po-question", q.askedAt);
  }

  for (const t of state.tasks) {
    if (t.kind === "ticket") {
      // A Ready ticket that nothing holds wants its worker, unless its plan has not started or its worker handed it back.
      // PLA-I99-7: a seat that stalled on this step is not woken on it again until the step changes.
      const stalled = stalledBy(t);
      if (isWorkable(t) && !t.prueba && t.parentStarted !== false) {
        const w = readyWorkerOf(state, t);
        if (w && w.agent.id !== t.handedBackBy && w.agent.id !== stalled) want(w.agent, t.projectId, t.key, w.rule, readySince(t));
      }
      // In progress and held by a runner run that is gone: the agent that held it picks it up again.
      if (t.status === ST.inProgress && t.heldByEndedRun && t.heldByEndedRun !== stalled) want(ix.agents.get(t.heldByEndedRun), t.projectId, t.key, "held-by-ended-run", t.statusAt);
      // In review with a red CI or a review newer than Taller's last finished run on it.
      if (t.status === ST.inReview) {
        const since = Math.max(t.ciRedAt ?? -1, t.reviewAt ?? -1);
        if (since >= 0) want(serviceAgentOf(state, "taller", t.projectId), t.projectId, t.key, "pr-feedback", since);
      }
    } else if (t.kind === "idea" && t.status === ST.open && !t.promotedTo) {
      // PLA-I111-2: an idea whose route leaves its stage out never wants that stage's owner (Artist on a skipped Design).
      const offRoute = !!t.route?.length && !!t.stage && !["idea", "planning", "ready"].includes(t.stage) && !t.route.includes(t.stage);
      const role = offRoute ? null : (STAGE_OWNER[t.stage ?? ""] ?? null);
      const owner = t.owner ? ix.agents.get(t.owner) : undefined;
      // The owner's «Constrúyelo» waits for the PO that owns the idea until the idea is promoted. PLA-I88-2: an order
      // given before Lista is wanted again once the idea reaches Lista: a PO run in an earlier stage answered it by
      // finishing that stage and stopping, and Lista has no stage owner to wake anyone.
      if (t.buildAskedAt != null && owner?.role === "product-owner") {
        const since = t.stage === "ready" && t.stageAt != null ? Math.max(t.buildAskedAt, t.stageAt) : t.buildAskedAt;
        want(owner, t.projectId, t.key, "build-asked", since);
      }
      if (role) {
        // Stage idea is the PO's only for an owner's idea it owns (PLA-I54-1); every other stage wants its owner.
        if (t.stage === "idea" && !(t.origin === "owner" && owner?.role === "product-owner")) continue;
        const agent = role === "product-owner" && owner?.role === "product-owner" ? owner : serviceAgentOf(state, role, t.projectId);
        want(agent, t.projectId, t.key, "idea-stage", t.stageAt ?? t.statusAt);
      }
    }
  }

  // PLA-I92-5: what a resume left over is collapsed and waits; the owner's own requests go first.
  settleResume(state, ix, out);

  for (const p of state.projects) {
    if (p.resumedAt == null) continue;
    const po = poOf(state, p);
    // PLA-I3-5: a PO already wanted on work in the project gets that run instead of a second, general one (the old
    // table woke it once on resume); any run of it there answers this rule.
    const busy = [...out.values()].some((w) => w.agentId === po?.id && w.projectId === p.id);
    if (po && !busy && !ranInProjectSince(state, po.id, p.id, p.resumedAt)) want(po, p.id, null, "project-resumed", p.resumedAt);
  }
  if (state.ownerMessage) want(asistenteOf(state), state.ownerMessage.projectId, null, "owner-message", state.ownerMessage.at);
  return [...out.values()];
}

// ---- PLA-I92-5: a resume does not bury the owner's new request, nor walk old ideas forward.
// Guided test 7: «Reanudar» queued nine wakes at once (eight PO «question answered» on old initiatives and Research on an
// old idea); the owner's request a minute later waited 26 minutes behind them, and the old idea went on to a 26-minute
// early skeleton. Now, on a project resumed after a pause:
//   - a want older than the pause is stale: it waits RESUME_GRACE_MS after the resume and is queued as plain work
//     (trigger event), so the owner's request (trigger owner) is admitted before it;
//   - stale notices (an answer waiting, a PO's question, an idea's stage, an old «Constrúyelo») go one per seat per
//     initiative at a time: the newest first, the others a RESUME_GRACE_MS step each behind it. PLA-I92-5 (review): none
//     is dropped unless a run on that very ticket had its turn since the resume (an answer on another ticket was lost);
//   - an old idea the owner has not touched since the pause waits UNTOUCHED_IDEA_DELAY_MS, behind the owner's work, and
//     gets no early skeleton (src/mcp/stage-docs.ts).
// Ticket work (a Ready step, a red CI, a hold an ended run left) is only delayed, never dropped: a Ready step must stay
// someone's turn (src/state/turn.ts would call it nobody's).
export const RESUME_GRACE_MS = 2 * 60_000;
// PLA-I92-5 (review): an old idea the owner has not touched since the pause waits this long after the resume, behind the
// owner's own requests and the other leftovers, instead of being dropped.
export const UNTOUCHED_IDEA_DELAY_MS = 30 * 60_000;
const NOTICE_RULES = new Set<RuleId>(["answer-waiting", "po-question", "idea-stage", "build-asked"]);

/** The pause a project was resumed from, or null when it was never paused or is paused now. */
export function resumedPause(p: Pick<LProject, "pausedAt" | "resumedAt" | "paused">): number | null {
  return !p.paused && p.pausedAt != null && p.resumedAt != null && p.pausedAt <= p.resumedAt ? p.pausedAt : null;
}

/** An idea from before the pause that the owner has not written on since (a Visto, a pick, a note, «Constrúyelo»). */
export function ideaUntouchedSince(idea: { createdAt: number; ownerTouchedAt?: number | null }, pausedAt: number): boolean {
  return idea.createdAt < pausedAt && (idea.ownerTouchedAt ?? -1) < pausedAt;
}

/** The initiative a work key belongs to: a ticket's parent, else the key itself (an idea, an initiative), else general. */
function groupOf(state: LoopState, projectId: string, taskKey: string | null): string {
  if (!taskKey) return "general";
  const t = state.tasks.find((x) => x.projectId === projectId && x.key === taskKey);
  return t?.parentKey ?? taskKey;
}

/** The owner's own request: his «Constrúyelo», or the PO's first turn on a request or idea he made on screen. */
function ownerRequest(want: Want, t: LTask | undefined): boolean {
  if (want.rule === "build-asked") return true;
  if (t?.origin !== "owner") return false;
  return want.rule === "ready-owner" || (want.rule === "idea-stage" && t.stage === "idea");
}

function settleResume(state: LoopState, ix: Index, out: Map<string, Want>): void {
  const taskOf = (w: Want) => (w.taskKey ? state.tasks.find((x) => x.projectId === w.projectId && x.key === w.taskKey) : undefined);
  // PLA-I92-5 (review): only a run on the very same slot (seat and task) since the resume answers a stale notice; a run
  // on another ticket of the initiative did not read this one's answer, so dropping it lost the answer for good.
  const ran = new Set<string>();
  // Seats and initiatives that already had a run since their project's resume: the rest of the group waits longer.
  const ranGroup = new Set<string>();
  for (const r of state.runs) {
    const p = ix.projects.get(r.projectId);
    if (!p || resumedPause(p) == null || r.queuedAt < p.resumedAt!) continue;
    if (!(ACTIVE_RUN as readonly string[]).includes(r.status) && !hadItsTurn(r)) continue;
    if (!(ACTIVE_RUN as readonly string[]).includes(r.status)) ran.add(slotOf(r.agentId, r.projectId, r.workKey));
    ranGroup.add(`${r.agentId}|${r.projectId}|${groupOf(state, r.projectId, r.taskKey)}`);
  }
  const active = new Set(state.runs.filter((r) => (ACTIVE_RUN as readonly string[]).includes(r.status)).map((r) => slotOf(r.agentId, r.projectId, r.workKey)));
  // How many stale notices of a seat on one initiative are ahead of the next one (newest first).
  const rank = new Map<string, number>();
  for (const [k, w] of [...out.entries()].sort((a, b) => b[1].since - a[1].since)) {
    const p = ix.projects.get(w.projectId)!;
    const pausedAt = resumedPause(p);
    const t = taskOf(w);
    if (pausedAt == null || w.since >= pausedAt) {
      if (ownerRequest(w, t)) w.owner = true;
      continue;
    }
    w.stale = true;
    w.notBefore = p.resumedAt! + RESUME_GRACE_MS;
    if (!NOTICE_RULES.has(w.rule)) continue;
    // PLA-I92-5 (review): an old idea the owner has not touched since the pause waits behind the owner's work instead of
    // being dropped (the no-early-skeleton rule in src/mcp/stage-docs.ts still holds when it runs). Its creation time,
    // as stage-docs reads it.
    if (w.rule === "idea-stage" && t?.kind === "idea" && ideaUntouchedSince({ createdAt: t.createdAt ?? t.statusAt, ownerTouchedAt: t.ownerTouchedAt }, pausedAt)) {
      w.notBefore = p.resumedAt! + UNTOUCHED_IDEA_DELAY_MS;
      continue;
    }
    // A run already on this very slot meets it: keep it (it is met, nothing new is queued).
    if (active.has(k)) continue;
    // A run on this very slot since the resume had its turn: that notice is answered.
    if (ran.has(k)) {
      out.delete(k);
      continue;
    }
    // The newest of a seat's stale notices on one initiative goes first; the others wait their turn behind it.
    const g = `${w.agentId}|${w.projectId}|${groupOf(state, w.projectId, w.taskKey)}`;
    const ahead = (rank.get(g) ?? 0) + (ranGroup.has(g) && !rank.has(g) ? 1 : 0);
    rank.set(g, ahead + 1);
    w.notBefore = p.resumedAt! + RESUME_GRACE_MS * (1 + ahead);
  }
}

export type LoopDiff =
  // The loop would queue this run and no active run meets it.
  | { kind: "missing"; want: Want }
  // The wake table queued this run (trigger event, still queued) and the loop would not.
  | { kind: "extra"; run: LRun };

// What differs between the runs that should exist and the runs there are. A want is met by any active run on its slot,
// whatever queued it. Only runs the wake table queued and admission has not started yet can be extra: a started run is
// past the decision, and runs the owner or a job asked for (owner, cadence, trial, questions) are not the wake table's.
export function diff(wants: readonly Want[], runs: readonly LRun[]): LoopDiff[] {
  const active = new Set(runs.filter((r) => (ACTIVE_RUN as readonly string[]).includes(r.status)).map((r) => slotOf(r.agentId, r.projectId, r.workKey)));
  const wanted = new Set(wants.map((w) => slotOf(w.agentId, w.projectId, workKeyOfWant(w.taskKey))));
  const out: LoopDiff[] = [];
  for (const w of wants) if (!active.has(slotOf(w.agentId, w.projectId, workKeyOfWant(w.taskKey)))) out.push({ kind: "missing", want: w });
  for (const r of runs) if (r.status === "queued" && r.trigger === "event" && !wanted.has(slotOf(r.agentId, r.projectId, r.workKey))) out.push({ kind: "extra", run: r });
  return out;
}

// ---- What one pass queues (PLA-I98-9: moved here from act.ts, pure, so the loop's simulation in sim.ts queues what
// loopPass queues; act.ts re-exports CRASH_RETRIES, CRASH_BACKOFF_MS and retryNotBefore).

// At most this many runs queued in one pass; the rest are still missing on the next one.
export const MAX_PER_PASS = 50;
// A slot whose runs crashed this many times since its want began is left to the owner (the step's card says the run
// could not start): queuing it again every pass would only crash again.
export const CRASH_RETRIES = 2;

// The slot's runs that crashed (or never reached the plan server) since the want began.
const crashesOf = (state: LoopState, want: Want, stops: ReadonlySet<string> = CRASH_STOPS): number => {
  const wk = workKeyOfWant(want.taskKey);
  return state.runs.filter((r) => r.agentId === want.agentId && r.projectId === want.projectId && r.workKey === wk && r.queuedAt >= want.since && r.status === "fail" && stops.has(r.stopReason ?? "")).length;
};
// The slot's runs crashed CRASH_RETRIES times since the want began.
export const crashedOut = (state: LoopState, want: Want): boolean => crashesOf(state, want) >= CRASH_RETRIES;

// PLA-301: a retry after a run that could not reach the plan server waits CRASH_BACKOFF_MS, doubled for each such
// run before it, so it starts again once the server answers instead of failing the same way at once. Other crashes
// (an orphan left by a restart: the server is back by then) retry at once, as before (PLA-52 canary).
export const CRASH_BACKOFF_MS = 60_000;
const BACKOFF_STOPS: ReadonlySet<string> = new Set([PLAN_UNREACHABLE]);
export function retryNotBefore(state: LoopState, want: Want, now: number): number | undefined {
  // PLA-I108-1: a retry after a machine start failure waits a few seconds, then longer for each one before it.
  const wk = workKeyOfWant(want.taskKey);
  const starts = state.runs.filter((r) => r.startRetry && r.agentId === want.agentId && r.projectId === want.projectId && r.workKey === wk && r.queuedAt >= want.since).length;
  if (starts > 0) return Math.max(want.notBefore ?? 0, now + MACHINE_START_BACKOFF_MS[Math.min(starts, MACHINE_START_BACKOFF_MS.length) - 1]!);
  const n = crashesOf(state, want, BACKOFF_STOPS);
  if (n === 0) return want.notBefore;
  return Math.max(want.notBefore ?? 0, now + CRASH_BACKOFF_MS * 2 ** (n - 1));
}


// One run a pass queues: the want (its notBefore from retryNotBefore) and the trigger it is queued with.
// PLA-I92-5: the owner's own request is queued as his (trigger owner: admission takes it first); a resume's leftover is
// plain work (event) and waits until its notBefore.
export type PlannedRun = { want: Want; trigger: "owner" | "event" };

/** What one loop pass queues: every missing want (at most MAX_PER_PASS), except a slot that crashed out. */
export function planPass(state: LoopState, now: number): { missing: number; runs: PlannedRun[] } {
  const missing = diff(desired(state), state.runs).flatMap((d) => (d.kind === "missing" ? [d.want] : []));
  const runs: PlannedRun[] = [];
  for (const want of missing.slice(0, MAX_PER_PASS)) {
    if (crashedOut(state, want)) continue;
    runs.push({ want: { ...want, notBefore: retryNotBefore(state, want, now) }, trigger: want.owner ? "owner" : "event" });
  }
  return { missing: missing.length, runs };
}

// One difference as a stable string (the shadow loop logs a difference once while it lasts).
export function diffKey(d: LoopDiff): string {
  return d.kind === "missing" ? `missing|${d.want.agentId}|${d.want.projectId}|${workKeyOfWant(d.want.taskKey)}` : `extra|${d.run.id}`;
}

// ---- Invariants

export type Turn =
  | { turn: "agent"; agentId: string | null; why: "run" | "lease" }
  | { turn: "owner"; why: "delivery" | "question" | "needs_owner" | "person" | "paused" | "plan_not_started" | "handed_back" | "blocked" | "no_worker" | "failed" | "no_progress" }
  | { turn: "waits"; on: "step" };

// Tickets in these statuses are open steps: something must happen next. Backlog is the owner's list, not a step yet.
export const OPEN_STEP = [ST.ready, ST.inProgress, ST.blocked, ST.needsOwner, ST.inReview] as const;

// Whose turn an open ticket is, counting the runs that exist (not the ones the loop would want), as src/state/turn.ts
// reads it: a run on it, the owner (a card), or another step it waits on. Null: it is an agent's turn and no run of
// that agent exists, the gap a lost wake leaves. Written from the facts, apart from desired(), so the simulation checks
// desired() against it rather than against itself.
export function turnOf(state: LoopState, t: LTask): Turn | null {
  const run = state.runs.find((r) => r.projectId === t.projectId && r.taskKey === t.key && (ACTIVE_RUN as readonly string[]).includes(r.status));
  if (run) return { turn: "agent", agentId: run.agentId, why: "run" };
  const project = state.projects.find((p) => p.id === t.projectId);
  if (state.companyPaused || project?.paused) return { turn: "owner", why: "paused" };
  if (t.status === ST.inReview) {
    // A red CI or a review newer than Taller's last finished run on it is Taller's turn.
    const feedback = Math.max(t.ciRedAt ?? -1, t.reviewAt ?? -1);
    const taller = serviceAgentOf(state, "taller", t.projectId);
    if (feedback >= 0 && taller && !finishedSince(state, taller.id, t.projectId, t.key, feedback)) return null;
    return { turn: "owner", why: "delivery" };
  }
  if (state.questions.some((q) => q.projectId === t.projectId && q.taskKey === t.key && q.state === "open")) return { turn: "owner", why: "question" };
  // An answer its asker has not had a run on since is the asker's turn.
  for (const q of state.questions) {
    if (q.projectId !== t.projectId || q.taskKey !== t.key || q.state !== "answered" || !q.askedBy || q.answeredAt == null) continue;
    if (state.agents.some((a) => a.id === q.askedBy) && !finishedSince(state, q.askedBy, t.projectId, t.key, q.answeredAt)) return null;
  }
  if (t.status === ST.needsOwner) return { turn: "owner", why: "needs_owner" };
  if (t.status === ST.blocked) return { turn: "owner", why: "blocked" };
  if (t.personOwned) return { turn: "owner", why: "person" };
  if (t.status === ST.inProgress) {
    if (!t.heldByEndedRun) return t.leaseLive ? { turn: "agent", agentId: null, why: "lease" } : { turn: "owner", why: "failed" };
    // PLA-I99-7: its seat ended holding it without moving it, twice in a row: the owner's card.
    if (stalledBy(t) === t.heldByEndedRun) return { turn: "owner", why: "no_progress" };
    // Held by a run that is gone: that agent's turn, unless it already had another run on it that ended (a card).
    return finishedSince(state, t.heldByEndedRun, t.projectId, t.key, t.statusAt) ? { turn: "owner", why: "failed" } : null;
  }
  // Ready.
  if (t.blocked || t.parentHeld) return { turn: "waits", on: "step" };
  if (t.leaseLive) return { turn: "agent", agentId: null, why: "lease" };
  if (t.prueba) return { turn: "owner", why: "person" };
  if (t.parentStarted === false) return { turn: "owner", why: "plan_not_started" };
  const w = readyWorkerOf(state, t);
  if (!w) return { turn: "owner", why: "no_worker" };
  if (t.handedBackBy === w.agent.id) return { turn: "owner", why: "handed_back" };
  // PLA-I99-7: its hold lapsed after its worker stalled on it; still the owner's until the step changes.
  if (stalledBy(t) === w.agent.id) return { turn: "owner", why: "no_progress" };
  // Its worker already had a run on it since it became workable, and it is still Ready: that run's card.
  if (finishedSince(state, w.agent.id, t.projectId, t.key, readySince(t))) return { turn: "owner", why: "failed" };
  return null;
}

// A landing, as the store would record it: who landed it, the level the change needed, the project's level then.
export type Landing = { key: string; by: "owner" | "auto" | "agent"; need: 1 | 2; levelAt: 0 | 1 | 2 };

export type LoopViolation = { rule: "one_writer" | "one_run_per_slot" | "open_step_has_turn" | "level"; detail: string };

// Every state keeps these. turns: check the turn rule too (a caller checks it once the loop has acted, since between a
// lost wake and the next pass a step may be nobody's for a moment: that gap is what the loop exists to close).
export function checkInvariants(state: LoopState, landings: readonly Landing[] = [], opts: { turns?: boolean } = {}): LoopViolation[] {
  const out: LoopViolation[] = [];
  // At most one writer per workspace: one live work run per ticket's worktree (and per agent's scratch folder). PLA-I99-10:
  // the steps of an initiative on one branch share one worktree, the initiative's. PLA-I108-12 (ADR 0024): a step built
  // beside its siblings has a worktree of its own (its workspace is unset, like a standalone ticket's), so it is counted
  // per step; the initiative's folder still holds one writer at most.
  const folderOf = new Map(state.tasks.filter((t) => t.workspace).map((t) => [`${t.projectId}|${t.key}`, t.workspace!]));
  const writers = new Map<string, number>();
  const slots = new Map<string, number>();
  for (const r of state.runs) {
    if ((ACTIVE_RUN as readonly string[]).includes(r.status)) slots.set(slotOf(r.agentId, r.projectId, r.workKey), (slots.get(slotOf(r.agentId, r.projectId, r.workKey)) ?? 0) + 1);
    if (!(LIVE_RUN as readonly string[]).includes(r.status) || r.lane !== "work") continue;
    const ini = r.taskKey ? folderOf.get(`${r.projectId}|${r.taskKey}`) : undefined;
    const ws = ini ? `${r.projectId}|initiative:${ini}` : r.taskKey ? `${r.projectId}|task:${r.taskKey}` : `${r.projectId}|scratch:${r.agentId}`;
    writers.set(ws, (writers.get(ws) ?? 0) + 1);
  }
  for (const [ws, n] of writers) if (n > 1) out.push({ rule: "one_writer", detail: `${ws}: ${n} live runs` });
  for (const [slot, n] of slots) if (n > 1) out.push({ rule: "one_run_per_slot", detail: `${slot}: ${n} active runs` });
  // Nothing lands above its level: the owner landed it, or the project's level allowed what it needed. An agent never.
  for (const l of landings) if (l.by === "agent" || (l.by === "auto" && l.need > l.levelAt)) out.push({ rule: "level", detail: `${l.key}: landed by ${l.by}, needed ${l.need}, level ${l.levelAt}` });
  if (opts.turns) {
    for (const t of state.tasks) {
      if (t.kind !== "ticket" || !(OPEN_STEP as readonly string[]).includes(t.status)) continue;
      if (!turnOf(state, t)) out.push({ rule: "open_step_has_turn", detail: `${t.key} (${t.status}) is nobody's` });
    }
  }
  return out;
}
