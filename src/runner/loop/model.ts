// PLA-I3-4: the loop's model. Pure functions over a plain snapshot of the plan:
//   desired(state)        the runs that should exist now, each with the state condition (rule) that wants it
//   diff(desired, runs)   what the loop would start that nothing queued (missing), and what the wake table queued that
//                         the loop would not (extra)
//   checkInvariants(...)  the three rules every state must keep (one writer per workspace, every open step is someone's
//                         turn, nothing lands above its level)
// No store, no clock, no env: src/runner/loop/state.ts builds a LoopState from the store, src/runner/loop/sim.ts from an
// in-memory world. docs/loop.md maps every wake rule in src/runner/events.ts to the rule here that replaces it.
import { ST } from "../../state/status.js";

export type LoopMode = "off" | "shadow" | "on";

// PLANIA_LOOP (PLA-I3-5): on (the default: unset, empty, on, or any value it does not know) queues the runs the plan
// wants; shadow only records what it would queue (loop.diff) and starts nothing; off does nothing. With the wake table
// gone, shadow and off start no wake at all: they are for tests and diagnosis, never a default. An unknown value is
// on, so a typo never silently stops the work.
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
  // PLA-I3-12: settings.crew. "functions": the four functions take the work of the roles they replace; unset or
  // "roles": the ten roles, and no function seat is ever wanted.
  crew?: "roles" | "functions";
};

// capabilities: the project slugs a shared agent serves (a company-wide PO named in its capabilities, PLA-I3-5).
// PLA-I3-12: fn, the function a function seat plays (its role is then the function's runs_as); null or unset otherwise.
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
  // In review: the newest red CI and the newest review on its PR.
  ciRedAt: number | null;
  reviewAt: number | null;
  // Ideas.
  stage?: string | null;
  stageAt?: number | null;
  origin?: string | null;
  promotedTo?: string | null;
  // The owner's «Constrúyelo» on the idea (pedido.construir), when.
  buildAskedAt?: number | null;
  // PLA-I3-8: the world is on and an approved behaviour has no hidden scenario yet: the verifier's turn before any worker.
  scenariosPending?: boolean;
  // PLA-I3-14: a night mission is working or verifying it: the mission queues its runs (src/runner/night/missions.ts).
  inMission?: boolean;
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
  // PLA-I3-12: which function replaces each role (kit/functions/functions.json, role → function), for projects on the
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
  | "owner-message"
  // PLA-I3-8: a workable ticket with approved behaviours and no hidden scenario wants the verifier, not its worker.
  | "scenarios-first";

export type Want = { agentId: string; projectId: string; taskKey: string | null; rule: RuleId; since: number };

export const workKeyOfWant = (taskKey: string | null): string => (taskKey ? `task:${taskKey}` : "general");
const slotOf = (agentId: string, projectId: string, workKey: string): string => `${agentId}|${projectId}|${workKey}`;

const TALLER_WORK = new Set(["code", "bug", "debt", "ops"]);
const TALLER_CODE = new Set(["code", "bug", "debt"]);
const STAGE_OWNER: Record<string, string | null> = { idea: "product-owner", research: "research", design: "artist", planning: "product-owner", ready: null };
// A run that ended this way did not do its work: the process died or never came up (admission.ts, sweepOrphans).
export const CRASH_STOPS = new Set(["start_lost", "worker_lost", "orphaned", "crash"]);
// A queued run the loop ended because nothing wanted it (the simulation's loop in on) had no turn. PLA-I3-5: the real
// loop ends no run; it only queues what is missing.
export const NOT_WANTED_STOP = "not_wanted";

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
// PLA-I3-12: in a project on the four functions, the seat of the function that replaces the role; on the ten roles a
// function seat is never picked.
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

// PLA-I3-12: who takes work wanted of `agent` in a project. On the four functions: a function seat as it is, the seat of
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

// A run that ended having had its turn: ok, skipped, or a fail or stop that was not a crash.
const hadItsTurn = (r: LRun): boolean =>
  r.stopReason !== NOT_WANTED_STOP && (r.status === "ok" || r.status === "skipped" || ((r.status === "fail" || r.status === "stopped") && !CRASH_STOPS.has(r.stopReason ?? "")));

// The want is already answered: a run of that agent on that work, queued at or after `since`, ended having had its turn.
// A live or queued run does not discharge it: it is the run that meets it.
function discharged(ix: Index, agentId: string, projectId: string, taskKey: string | null, since: number): boolean {
  return (ix.runsBySlot.get(slotOf(agentId, projectId, workKeyOfWant(taskKey))) ?? []).some((r) => r.queuedAt >= since && hadItsTurn(r));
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
  // PLA-I3-12: a ticket a role's seat owns is the replacing function's on the four functions.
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
    // PLA-I3-12: on the four functions no seat of the ten roles is wanted; on the ten roles no function seat is.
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
    // PLA-I3-14: a ticket a night mission is working is the mission's: its cycle queues every run it needs.
    if (t.kind === "ticket" && t.inMission) continue;
    if (t.kind === "ticket") {
      // A Ready ticket that nothing holds wants its worker, unless its plan has not started or its worker handed it back.
      if (isWorkable(t) && !t.prueba && t.parentStarted !== false) {
        // PLA-I3-8: the verifier writes the hidden scenarios first; the worker is wanted once they exist.
        if (t.scenariosPending) want(serviceAgentOf(state, "qa", t.projectId), t.projectId, t.key, "scenarios-first", readySince(t));
        else {
          const w = readyWorkerOf(state, t);
          if (w && w.agent.id !== t.handedBackBy) want(w.agent, t.projectId, t.key, w.rule, readySince(t));
        }
      }
      // In progress and held by a runner run that is gone: the agent that held it picks it up again.
      if (t.status === ST.inProgress && t.heldByEndedRun) want(ix.agents.get(t.heldByEndedRun), t.projectId, t.key, "held-by-ended-run", t.statusAt);
      // In review with a red CI or a review newer than Taller's last finished run on it.
      if (t.status === ST.inReview) {
        const since = Math.max(t.ciRedAt ?? -1, t.reviewAt ?? -1);
        if (since >= 0) want(serviceAgentOf(state, "taller", t.projectId), t.projectId, t.key, "pr-feedback", since);
      }
    } else if (t.kind === "idea" && t.status === ST.open && !t.promotedTo) {
      const role = STAGE_OWNER[t.stage ?? ""] ?? null;
      const owner = t.owner ? ix.agents.get(t.owner) : undefined;
      // The owner's «Constrúyelo» waits for the PO that owns the idea until the idea is promoted.
      if (t.buildAskedAt != null && owner?.role === "product-owner") want(owner, t.projectId, t.key, "build-asked", t.buildAskedAt);
      if (role) {
        // Stage idea is the PO's only for an owner's idea it owns (PLA-I54-1); every other stage wants its owner.
        if (t.stage === "idea" && !(t.origin === "owner" && owner?.role === "product-owner")) continue;
        const agent = role === "product-owner" && owner?.role === "product-owner" ? owner : serviceAgentOf(state, role, t.projectId);
        want(agent, t.projectId, t.key, "idea-stage", t.stageAt ?? t.statusAt);
      }
    }
  }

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

// One difference as a stable string (the shadow loop logs a difference once while it lasts).
export function diffKey(d: LoopDiff): string {
  return d.kind === "missing" ? `missing|${d.want.agentId}|${d.want.projectId}|${workKeyOfWant(d.want.taskKey)}` : `extra|${d.run.id}`;
}

// ---- Invariants

export type Turn =
  | { turn: "agent"; agentId: string | null; why: "run" | "lease" }
  | { turn: "owner"; why: "delivery" | "question" | "needs_owner" | "person" | "paused" | "plan_not_started" | "handed_back" | "blocked" | "no_worker" | "failed" }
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
    // Held by a run that is gone: that agent's turn, unless it already had another run on it that ended (a card).
    return finishedSince(state, t.heldByEndedRun, t.projectId, t.key, t.statusAt) ? { turn: "owner", why: "failed" } : null;
  }
  // Ready.
  if (t.blocked || t.parentHeld) return { turn: "waits", on: "step" };
  if (t.leaseLive) return { turn: "agent", agentId: null, why: "lease" };
  if (t.prueba) return { turn: "owner", why: "person" };
  if (t.parentStarted === false) return { turn: "owner", why: "plan_not_started" };
  // PLA-I3-8: the verifier's turn while the hidden scenarios are missing; a verifier run that ended without them is a card.
  if (t.scenariosPending) {
    const v = serviceAgentOf(state, "qa", t.projectId);
    if (!v) return { turn: "owner", why: "no_worker" };
    return finishedSince(state, v.id, t.projectId, t.key, readySince(t)) ? { turn: "owner", why: "failed" } : null;
  }
  const w = readyWorkerOf(state, t);
  if (!w) return { turn: "owner", why: "no_worker" };
  if (t.handedBackBy === w.agent.id) return { turn: "owner", why: "handed_back" };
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
  // At most one writer per workspace: one live work run per ticket's worktree (and per agent's scratch folder).
  const writers = new Map<string, number>();
  const slots = new Map<string, number>();
  for (const r of state.runs) {
    if ((ACTIVE_RUN as readonly string[]).includes(r.status)) slots.set(slotOf(r.agentId, r.projectId, r.workKey), (slots.get(slotOf(r.agentId, r.projectId, r.workKey)) ?? 0) + 1);
    if (!(LIVE_RUN as readonly string[]).includes(r.status) || r.lane !== "work") continue;
    const ws = r.taskKey ? `${r.projectId}|task:${r.taskKey}` : `${r.projectId}|scratch:${r.agentId}`;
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
