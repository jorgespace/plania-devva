// PLA-I3-4: a seeded simulation of the loop. Pure and in memory: no store, no engine, no timers, no clock (time is the
// step number, STEP_MS apart). One seed always plays the same history.
//
// PLA-I98-9: the simulation plays production's decisions, not copies of them. What a loop pass queues is planPass
// (model.ts, the same function loopPass in act.ts runs), and admission is admission.ts's pure core (admissionOrder,
// ceilingFull, capHold, countersFrom, bump, lockKeysOf) plus preflight's verdict (agentHold in hold.ts), the pieces
// runner.ts admit runs. Its own admission (oldest first, one writer per workspace) and its model of the wake table
// that PLA-I85-1 removed are gone: they ignored the owner trigger and not_before, which is how the PLA-I92-5 resume bug
// (a resume's leftovers admitted ahead of the owner's new request) got past it.
//
// A history: two projects (a PO and a Taller each) and a company Asistente, a handful of tickets (some chained), then
// random steps. Each step is one atomic write: the owner's (move to Ready, a request, answer, accept, send back, CI red,
// a level, a pause or resume, a message), Plania's (the automatic accept, admission), an agent run's (claim, deliver,
// ask, hand back, hand to Taller, fail) or a fault: a lost nudge (the write lands, the loop pass it asks for does not),
// a crash before a write commits (nothing of it lands), a crash between a run's ending and the pass that follows it
// (the end lands, the pass does not), a process crash (live runs die with stop reason crash; a restart forgets
// everything in memory). As in production, a pass runs after a write that nudges, after a run ends, at admission and on
// the timer (a tick).
// PLA-I99-7: one more fault, «a run claims and ends without moving»: a Taller run ends ok and leaves its step held, with
// nothing done. The loop takes the hold off and wakes the seat again, and that run's claim moves the step's status time
// (as the release and the claim do in production), so nothing but the count of no-progress turns stops the next wake.
// After NO_PROGRESS_TURNS in a row the step is the owner's; a third such turn is the violation no_progress_bounded.
//
// mode "on": the loop queues what is missing, and the turn invariant is checked after each timer pass; at the end the
// faults stop and the history must converge: no live run, nothing missing, every open step someone's turn. Admission is
// checked against PLA-I92-5's rule: a resume's leftover waits RESUME_GRACE_MS, and never starts ahead of the owner's
// own request in its project (owner_first). mode "shadow": the loop only records differences; each pass must leave the
// world exactly as it found it. mode "off": no loop at all (PLANIA_LOOP=off: nothing state-driven wakes); the checks
// still run, so a test can show they catch the gaps.
import { ST } from "../../state/status.js";
import { admissionOrder, bump, capHold, ceilingFull, countersFrom, lockKeysOf, type LiveRow } from "../admission.js";
import { agentHold, SKETCH_SLOTS } from "../hold.js";
import { placeDecision } from "../parallel-steps.js";
import type { RunnerRole } from "../limits.js";
import { checkInvariants, crashedOut, desired, diff, planPass, NO_PROGRESS_TURNS, RESUME_GRACE_MS, stalledBy, type Landing, type LAgent, type LoopDiff, type LoopState, type LoopViolation, type LProject, type LQuestion, type LRun, type LTask, LIVE_RUN } from "./model.js";

// mulberry32: a small seeded generator, enough for a simulation.
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// PLA-I98-9: one step is this long, so production's times (RESUME_GRACE_MS, CRASH_BACKOFF_MS) mean what they mean there.
export const STEP_MS = 15_000;
// The company's «a la vez» in the simulation (runner_settings.max_concurrent); the projects keep their default lanes.
export const SIM_MAX_CONCURRENT = 3;

type SimTicket = {
  key: string;
  projectId: string;
  status: string;
  owner: string | null;
  workType: string;
  blockers: string[];
  statusAt: number;
  handedBackBy: string | null;
  // The run whose session holds the lease, if any.
  leaseRun: string | null;
  ciRedAt: number | null;
  // The level a landing of it needs: 1 the screen does not change, 2 it does.
  need: 1 | 2;
  // The status it goes back to once its open question is answered.
  before: string | null;
  // PLA-I98-9: owner, a request the owner made on screen (Pedir).
  origin: "owner" | null;
  // PLA-I99-7: the seat whose runs ended holding it without moving it, and how many in a row since it last changed.
  noProgress: { agentId: string; turns: number } | null;
  // PLA-I99-10 (ADR 0022): the initiative on one branch it is a step of; its runs share that initiative's folder and branch.
  initiative?: string | null;
  // PLA-I99-12 (ADR 0022): a step of such an initiative is accepted without landing: who accepted it, and the project's
  // level then. It lands with its initiative's one pull request, once every step of it is accepted.
  accepted?: { by: "owner" | "auto"; levelAt: 0 | 1 | 2 } | null;
  // PLA-I108-12 (ADR 0024): where its builder works, decided at admission (src/runner/parallel-steps.ts): a folder of its
  // own beside its siblings, or the initiative's; pending until it delivers.
  place?: "own" | "ini" | null;
  placePending?: boolean;
};

// PLA-I98-9: a run as the store keeps it (notBefore, startedAt), plus what the simulation's judge reads: ownerAsk, it
// was queued for the owner's own request; leftoverOf, it was queued for a resume's leftover, the time of that resume.
export type SimRun = LRun & { notBefore: number | null; startedAt: number | null; ownerAsk: boolean; leftoverOf: number | null };

export type SimWorld = {
  t: number;
  projects: LProject[];
  agents: LAgent[];
  tickets: SimTicket[];
  runs: SimRun[];
  questions: LQuestion[];
  landings: Landing[];
  ownerMessage: { projectId: string; at: number } | null;
  nextId: number;
  // runner.rr: the project admission took last.
  lastProject: string;
  // PLA-I99-7: how many runs ended holding their step without moving it.
  noProgressTurns: number;
  // PLA-I99-7: the loop does not see the count of no-progress turns (runHistory's countless option): what the loop did
  // before the rule, kept so a test can show the simulation catches a seat woken a third time.
  countless: boolean;
  // PLA-I99-10: admission locks each step's own folder and branch even on an initiative on one branch (runHistory's
  // stepLocks option): what admission did before the rule, kept so a test can show the one-writer check catches it.
  stepLocks?: boolean;
  // PLA-I99-12: the initiative's one pull request lands as soon as every step is delivered, whoever accepted what
  // (runHistory's landUnaccepted option): a landing without the accepts, kept so a test can show the level check
  // catches it.
  landUnaccepted?: boolean;
  // PLA-I108-12 (ADR 0024): every step of an initiative takes the initiative's folder, as before the rule (runHistory's
  // serialSteps option). Unset: steps that do not depend on each other are built at once, each in its own folder.
  serialSteps?: boolean;
};

// PLA-I99-8: the simulated machine's heavy slots. Fixed, so a history never depends on the memory of the machine
// that plays it (on an 8 GB machine admission's default is one lane, and the seeds played another history).
const SIM_HEAVY_SLOTS = 4;

const LANDED = new Set<string>([ST.merged, ST.released, ST.done]);
const clone = (w: SimWorld): SimWorld => structuredClone(w);
const nowOf = (w: SimWorld): number => w.t * STEP_MS;

export function initialWorld(rand: () => number): SimWorld {
  const projects: LProject[] = ["p1", "p2"].map((id) => ({ id, slug: id, paused: false, level: Math.floor(rand() * 3) as 0 | 1 | 2, resumedAt: null, pausedAt: null }));
  const agents: LAgent[] = [
    ...projects.flatMap((p) => [
      { id: `po-${p.id}`, slug: `po-${p.id}`, role: "product-owner", projectId: p.id, paused: false },
      { id: `taller-${p.id}`, slug: `taller-${p.id}`, role: "taller", projectId: p.id, paused: false },
    ]),
    { id: "asistente", slug: "asistente", role: "asistente", projectId: null, paused: false },
  ];
  const tickets: SimTicket[] = [];
  for (const p of projects) {
    const n = 3 + Math.floor(rand() * 5);
    for (let i = 1; i <= n; i++) {
      const key = `${p.id.toUpperCase()}-${i}`;
      const kind = rand();
      // 40% Taller's own, 40% unowned code, 20% the PO's (code or docs).
      const owner = kind < 0.4 ? `taller-${p.id}` : kind < 0.8 ? null : `po-${p.id}`;
      const workType = owner === `po-${p.id}` && rand() < 0.5 ? "docs" : "code";
      const blockers = i > 1 && rand() < 0.35 ? [`${p.id.toUpperCase()}-${1 + Math.floor(rand() * (i - 1))}`] : [];
      // PLA-I99-10: the first three tickets of p1 are the steps of one initiative on one branch (no draw, so every seed
      // keeps the history it had).
      const initiative = p.id === "p1" && i <= 3 ? "P1-I1" : null;
      tickets.push({ key, projectId: p.id, status: rand() < 0.5 ? ST.ready : ST.backlog, owner, workType, blockers, statusAt: 0, handedBackBy: null, leaseRun: null, ciRedAt: null, need: rand() < 0.5 ? 1 : 2, before: null, origin: null, noProgress: null, initiative });
    }
  }
  return { t: 1, projects, agents, tickets, runs: [], questions: [], landings: [], ownerMessage: null, nextId: 1, lastProject: "", noProgressTurns: 0, countless: false };
}

// A step waits until the step it names landed. PLA-I99-11 (ADR 0022): a sibling on the same initiative's one branch
// counts once it is delivered, since accepting it merges nothing (src/mcp/blockers.ts).
const blockerMet = (t: SimTicket, b: SimTicket): boolean => LANDED.has(b.status) || (!!t.initiative && b.initiative === t.initiative && b.status === ST.inReview);

const isLive = (r: LRun | undefined): boolean => !!r && (LIVE_RUN as readonly string[]).includes(r.status);

// The world as the loop reads it (what src/runner/loop/state.ts builds from the store).
export function viewOf(w: SimWorld): LoopState {
  const byKey = new Map(w.tickets.map((t) => [t.key, t]));
  const runById = new Map(w.runs.map((r) => [r.id, r]));
  const tasks: LTask[] = w.tickets.map((t) => {
    const leaseRun = t.leaseRun ? runById.get(t.leaseRun) : undefined;
    const blockerRows = t.blockers.map((k) => byKey.get(k)!);
    const blocked = blockerRows.some((b) => !blockerMet(t, b));
    return {
      id: t.key,
      key: t.key,
      projectId: t.projectId,
      kind: "ticket",
      status: t.status,
      owner: t.owner,
      workType: t.workType,
      prueba: false,
      blocked,
      leaseLive: isLive(leaseRun),
      personOwned: false,
      parentHeld: false,
      parentStarted: null,
      statusAt: t.statusAt,
      unblockedAt: blockerRows.length && !blocked ? Math.max(...blockerRows.map((b) => b.statusAt)) : null,
      handedBackBy: t.status === ST.ready ? t.handedBackBy : null,
      heldByEndedRun: t.status === ST.inProgress && leaseRun && !isLive(leaseRun) ? leaseRun.agentId : null,
      noProgress: w.countless ? null : t.noProgress,
      // PLA-I108-12: a step built in a folder of its own is that folder's one writer.
      workspace: t.place === "own" ? null : (t.initiative ?? null),
      ciRedAt: t.status === ST.inReview ? t.ciRedAt : null,
      reviewAt: null,
      origin: t.origin,
    };
  });
  return { companyPaused: false, projects: w.projects, agents: w.agents, tasks, runs: w.runs, questions: w.questions, ownerMessage: w.ownerMessage };
}

const tallerOf = (projectId: string) => `taller-${projectId}`;
const poOf = (projectId: string) => `po-${projectId}`;
function workerOfTicket(w: SimWorld, t: SimTicket): string | null {
  if (t.owner === poOf(t.projectId)) {
    const poRan = w.runs.some((r) => r.agentId === t.owner && r.taskKey === t.key && (r.status === "running" || r.status === "ok"));
    return t.workType === "code" && poRan ? tallerOf(t.projectId) : t.owner;
  }
  return t.owner ?? tallerOf(t.projectId);
}
const workableT = (w: SimWorld, t: SimTicket): boolean =>
  t.status === ST.ready && t.blockers.every((k) => blockerMet(t, w.tickets.find((x) => x.key === k)!)) && !isLive(w.runs.find((r) => r.id === t.leaseRun));

// ---- Writes. Each returns whether it nudges the loop (an event in LOOP_NUDGE_TYPES), or null when it found nothing to do.

type Write = (w: SimWorld, rand: () => number) => boolean | null;
const pick = <T>(rand: () => number, xs: readonly T[]): T | undefined => (xs.length ? xs[Math.floor(rand() * xs.length)] : undefined);

// PLA-I99-7: the statuses a stalled step moves between without changing (a claim, the loop's release, the card).
const WORKING = new Set<string>([ST.ready, ST.inProgress, ST.needsOwner]);
function setStatus(w: SimWorld, t: SimTicket, status: string): void {
  t.status = status;
  t.statusAt = nowOf(w);
  // The step changed (delivered, parked, landed): its count of no-progress turns starts again.
  if (!WORKING.has(status)) t.noProgress = null;
  // PLA-I99-12: an accept holds for the delivery it was given on.
  if (status !== ST.inReview) t.accepted = null;
  // PLA-I108-12: delivered, so the place it worked in holds nothing pending of its own.
  else t.placePending = false;
}

// PLA-I99-12 (ADR 0022): the landing of an initiative on one branch (src/api/landing.ts landingDecision). Its one pull
// request lands when every step is accepted (or landed already), and each step lands as it was accepted: by the owner,
// or by Plania at the level the project had then. Nobody else lands anything.
function landInitiative(w: SimWorld, initiative: string): void {
  const steps = w.tickets.filter((x) => x.initiative === initiative);
  const waiting = steps.filter((x) => x.status === ST.inReview);
  if (!waiting.length || !steps.every((x) => LANDED.has(x.status) || x.status === ST.inReview)) return;
  if (!w.landUnaccepted && !waiting.every((x) => x.accepted)) return;
  for (const t of waiting) {
    const p = w.projects.find((x) => x.id === t.projectId)!;
    w.landings.push({ key: t.key, by: t.accepted?.by ?? "auto", need: t.need, levelAt: t.accepted?.levelAt ?? p.level });
    setStatus(w, t, ST.merged);
  }
}

const ownerWrites: Write[] = [
  // Move a Backlog ticket to Ready.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.backlog));
    if (!t) return null;
    setStatus(w, t, ST.ready);
    t.handedBackBy = null;
    return true;
  },
  // PLA-I98-9: a request (Pedir): a new step for the project's PO, the owner's own. The loop queues it as his (trigger
  // owner), as the screen's own wake does (src/api/company-pedidos.ts).
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    const key = `${p.id.toUpperCase()}-R${w.nextId++}`;
    w.tickets.push({ key, projectId: p.id, status: ST.ready, owner: poOf(p.id), workType: rand() < 0.5 ? "docs" : "code", blockers: [], statusAt: nowOf(w), handedBackBy: null, leaseRun: null, ciRedAt: null, need: rand() < 0.5 ? 1 : 2, before: null, origin: "owner", noProgress: null });
    return true;
  },
  // Answer an open question: the ticket goes back to where it was.
  (w, rand) => {
    const q = pick(rand, w.questions.filter((x) => x.state === "open"));
    if (!q) return null;
    q.state = "answered";
    q.answeredAt = nowOf(w);
    const t = w.tickets.find((x) => x.key === q.taskKey)!;
    if (t.status === ST.needsOwner) {
      setStatus(w, t, t.before ?? ST.ready);
      t.handedBackBy = null;
    }
    // PLA-I99-7: an answer changes the step.
    t.noProgress = null;
    return true;
  },
  // Accept a delivery: it lands, by the owner.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inReview));
    if (!t) return null;
    const p = w.projects.find((x) => x.id === t.projectId)!;
    // PLA-I99-12: a step of an initiative on one branch is accepted and waits for its initiative.
    if (t.initiative) {
      t.accepted = { by: "owner", levelAt: p.level };
      landInitiative(w, t.initiative);
      return true;
    }
    setStatus(w, t, ST.merged);
    w.landings.push({ key: t.key, by: "owner", need: t.need, levelAt: p.level });
    return true;
  },
  // Send a delivery back.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inReview));
    if (!t) return null;
    setStatus(w, t, ST.ready);
    t.handedBackBy = null;
    t.ciRedAt = null;
    return true;
  },
  // CI goes red on a delivery.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inReview));
    if (!t) return null;
    t.ciRedAt = nowOf(w);
    return true;
  },
  // Park a ticket an agent handed back.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.ready && x.handedBackBy));
    if (!t) return null;
    setStatus(w, t, ST.backlog);
    t.handedBackBy = null;
    return true;
  },
  // Change a project's level (a setting: it nudges nothing).
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    p.level = Math.floor(rand() * 3) as 0 | 1 | 2;
    return false;
  },
  // Pause or resume a project's runs. A pause stops its live runs but Asistente's (setProjectPaused, stopLive).
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    p.paused = !p.paused;
    if (p.paused) {
      p.pausedAt = nowOf(w);
      for (const r of w.runs) if (r.projectId === p.id && isLive(r) && w.agents.find((a) => a.id === r.agentId)!.role !== "asistente") Object.assign(r, { status: "stopped", stopReason: "paused" });
      return false;
    }
    p.resumedAt = nowOf(w);
    return true;
  },
  // A message to the company thread.
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    w.ownerMessage = { projectId: p.id, at: nowOf(w) };
    return true;
  },
  // PLA-I99-7: the owner answers the card of a step its seat stalled on: it goes back to Ready, the count starts again
  // and the seat is woken once more.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inProgress && stalledBy(x)));
    if (!t) return null;
    t.leaseRun = null;
    setStatus(w, t, ST.ready);
    t.handedBackBy = null;
    t.noProgress = null;
    return true;
  },
];

// Plania lands a delivery without the owner only where the project's level allows what it needs.
const autoAccept: Write = (w, rand) => {
  const t = pick(
    rand,
    w.tickets.filter((x) => x.status === ST.inReview && !x.accepted && x.need <= w.projects.find((p) => p.id === x.projectId)!.level),
  );
  if (!t) return null;
  const p = w.projects.find((x) => x.id === t.projectId)!;
  if (t.initiative) {
    t.accepted = { by: "auto", levelAt: p.level };
    landInitiative(w, t.initiative);
    return true;
  }
  setStatus(w, t, ST.merged);
  w.landings.push({ key: t.key, by: "auto", need: t.need, levelAt: p.level });
  return true;
};

// ---- Admission: runner.ts admit's decisions, through admission.ts's pure core.

export type SimViolation = { rule: LoopViolation["rule"] | "owner_first" | "no_progress_bounded"; detail: string };

// A run's lock keys as admit takes them: its ticket's worktree, branch and key, or the agent's scratch folder.
// PLA-I99-10: a step of an initiative on one branch takes the initiative's folder and branch (runner.ts placeOf).
// PLA-I108-12: a step admitted to a folder of its own takes that folder's keys (place: what this admission decided).
const lockKeysOfRun = (w: SimWorld, r: SimRun, place?: "own" | "ini" | null): string[] => {
  const slug = w.agents.find((a) => a.id === r.agentId)!.slug;
  const t = w.tickets.find((x) => x.key === r.taskKey);
  const ini = w.stepLocks || (place ?? t?.place) === "own" ? null : (t?.initiative ?? null);
  const folder = ini ?? r.taskKey;
  return lockKeysOf({ projectId: r.projectId, taskKey: r.taskKey, branch: folder ? `plania/${folder}` : null, cwd: folder ? `wt/${r.projectId}/${folder}` : `scratch/${r.projectId}/${slug}` });
};

// One admission pass. It returns what PLA-I92-5's rule finds wrong in it: a resume's leftover started inside the grace
// after its resume, or ahead of the owner's own request in its project.
function admit(w: SimWorld): SimViolation[] {
  const now = nowOf(w);
  const at = new Date(now);
  const out: SimViolation[] = [];
  const agentOf = (id: string) => w.agents.find((a) => a.id === id)!;
  const live = w.runs.filter(isLive);
  const rows: LiveRow[] = live.map((r) => ({ project_id: r.projectId, lane: r.lane, agent_id: r.agentId, worker_id: "sim", started_at: r.startedAt != null ? new Date(r.startedAt) : null, plan_weight: 0, team: agentOf(r.agentId).projectId != null }));
  const c = countersFrom(rows, at, 0);
  const locks = new Set(live.flatMap((r) => lockKeysOfRun(w, r)));
  const ordered = admissionOrder(
    w.runs.filter((r) => r.status === "queued"),
    (r) => ({ projectId: r.projectId, project: r.projectId, lane: r.lane, trigger: r.trigger, priority: null, queuedAt: r.queuedAt, notBefore: r.notBefore }),
    now,
    w.lastProject,
  );
  let workStopped = false;
  let lastAdmitted: string | null = null;
  for (const [n, run] of ordered.entries()) {
    if (workStopped && run.lane === "work") continue;
    if (ceilingFull(run.lane, c, SIM_MAX_CONCURRENT)) {
      workStopped = true;
      continue;
    }
    const agent = agentOf(run.agentId);
    if (capHold({ projectId: run.projectId, lane: run.lane, role: agent.role }, { id: agent.id, projectId: agent.projectId, maxParallel: null }, undefined, c, SKETCH_SLOTS, SIM_HEAVY_SLOTS)) continue;
    // preflight's verdict: a paused project's run ends skipped (Asistente's goes on).
    const project = w.projects.find((p) => p.id === run.projectId)!;
    const hold = agentHold({ companyPaused: false, projectPaused: project.paused, role: agent.role as RunnerRole, cooldownMinutes: 0, lastEndedAt: null, hasGoal: true, now: at });
    if (hold?.code === "paused") {
      run.status = "skipped";
      continue;
    }
    // PLA-I108-12 (ADR 0024): where a builder's step of an initiative works, by production's own rule (placeDecision).
    const st = run.taskKey ? w.tickets.find((x) => x.key === run.taskKey) : undefined;
    let place: "own" | "ini" | null = null;
    if (st?.initiative && !w.stepLocks && agent.role === "taller" && run.lane === "work") {
      const sibs = w.tickets.filter((x) => x.projectId === st.projectId && x.initiative === st.initiative);
      const d = placeDecision({
        setting: !w.serialSteps,
        room: SIM_MAX_CONCURRENT,
        ready: true,
        self: st.key,
        steps: sibs.map((x) => ({ id: x.key, status: x.status, blockers: x.blockers.filter((k) => sibs.some((y) => y.key === k)), marker: x.place ?? null, pending: !!x.placePending })),
      });
      const ownLive = w.runs.some((r) => isLive(r) && r.id !== run.id && sibs.some((x) => x.key === r.taskKey && x.place === "own"));
      if (d.hold || (!d.own && ownLive)) continue;
      place = d.own ? "own" : "ini";
    }
    const keys = lockKeysOfRun(w, run, place);
    if (keys.some((k) => locks.has(k))) continue;
    for (const k of keys) locks.add(k);
    if (st && place && (st.place !== place || !st.placePending)) Object.assign(st, { place, placePending: true });
    if (run.leftoverOf != null) {
      if (now < run.leftoverOf + RESUME_GRACE_MS) out.push({ rule: "owner_first", detail: `${run.agentId} ${run.taskKey ?? "general"}: a resume's leftover started ${now - run.leftoverOf} ms after the resume` });
      const ahead = ordered.slice(n + 1).find((o) => o.ownerAsk && o.projectId === run.projectId && o.status === "queued");
      if (ahead) out.push({ rule: "owner_first", detail: `${run.agentId} ${run.taskKey ?? "general"}: a resume's leftover started ahead of the owner's request ${ahead.taskKey}` });
    }
    run.status = "running";
    run.startedAt = now;
    bump(c, { projectId: run.projectId, lane: run.lane, agentId: agent.id, team: agent.projectId != null, weight: 0 }, "sim", at);
    lastAdmitted = run.projectId;
  }
  if (lastAdmitted) w.lastProject = lastAdmitted;
  return out;
}

// One step of a live run. Returns whether its write nudges and whether the run ended (the pass after it is a write of
// its own, as finishRun's nudge is).
function act(w: SimWorld, run: LRun, rand: () => number, faults: boolean): { nudge: boolean; ended: boolean } {
  const end = (status: "ok" | "fail" = "ok") => {
    run.status = status;
    return true;
  };
  const agent = w.agents.find((a) => a.id === run.agentId)!;
  const t = run.taskKey ? w.tickets.find((x) => x.key === run.taskKey) : undefined;
  if (faults && rand() < 0.04) {
    // The run fails (not a crash): it had its turn, and whatever it held stays held.
    return { nudge: false, ended: end("fail") };
  }
  if (!t) return { nudge: false, ended: end() };
  const holdsIt = t.leaseRun === run.id || (t.status === ST.inProgress && !isLive(w.runs.find((r) => r.id === t.leaseRun)));
  if (agent.role === "taller") {
    if (t.status === ST.ready && workableT(w, t) && workerOfTicket(w, t) === agent.id) {
      setStatus(w, t, ST.inProgress);
      t.leaseRun = run.id;
      t.handedBackBy = null;
      return { nudge: true, ended: false };
    }
    if (t.status === ST.inProgress && holdsIt) {
      // PLA-I99-7: a hold a dead run left is taken as in production: the loop's release and this run's claim, which
      // moves the step's status time.
      if (t.leaseRun !== run.id) {
        t.leaseRun = run.id;
        t.statusAt = nowOf(w);
        return { nudge: true, ended: false };
      }
      // PLA-I99-7, the fault «a run claims and ends without moving»: it ends ok, its step stays held, nothing was done.
      if (faults && rand() < 0.25) {
        t.noProgress = { agentId: agent.id, turns: t.noProgress?.agentId === agent.id ? t.noProgress.turns + 1 : 1 };
        w.noProgressTurns++;
        return { nudge: false, ended: end() };
      }
      t.leaseRun = null;
      const roll = rand();
      if (roll < 0.7) {
        setStatus(w, t, ST.inReview);
        // PLA-I99-12: a delivery alone lands nothing (no step is accepted yet); landUnaccepted is the broken rule.
        if (t.initiative) landInitiative(w, t.initiative);
        t.ciRedAt = null;
      } else if (roll < 0.85) {
        const q: LQuestion = { id: `q${w.nextId++}`, projectId: t.projectId, taskKey: t.key, askedBy: agent.id, humanOnly: rand() < 0.5, state: "open", askedAt: nowOf(w), answeredAt: null };
        w.questions.push(q);
        t.before = ST.ready;
        setStatus(w, t, ST.needsOwner);
        end();
        return { nudge: true, ended: true };
      } else {
        setStatus(w, t, ST.ready);
        t.handedBackBy = agent.id;
        end();
        return { nudge: true, ended: true };
      }
      return { nudge: true, ended: end() };
    }
    if (t.status === ST.inReview && t.ciRedAt != null) {
      t.ciRedAt = null;
      return { nudge: false, ended: end() };
    }
    return { nudge: false, ended: end() };
  }
  if (agent.role === "product-owner" && t.status === ST.ready && t.owner === agent.id && workableT(w, t)) {
    const roll = rand();
    if (roll < 0.5) {
      // PLA-211: scoped as code, given to Taller.
      t.owner = tallerOf(t.projectId);
      t.workType = "code";
      end();
      return { nudge: true, ended: true };
    }
    if (roll < 0.75) {
      const q: LQuestion = { id: `q${w.nextId++}`, projectId: t.projectId, taskKey: t.key, askedBy: agent.id, humanOnly: rand() < 0.3, state: "open", askedAt: nowOf(w), answeredAt: null };
      w.questions.push(q);
      t.before = ST.ready;
      setStatus(w, t, ST.needsOwner);
      end();
      return { nudge: true, ended: true };
    }
    setStatus(w, t, ST.backlog);
    return { nudge: true, ended: end() };
  }
  return { nudge: false, ended: end() };
}

// ---- The loop

export type Tick = { differences: LoopDiff[]; queued: number };

// One pass of the loop. In shadow it only reads; on, it queues what planPass says (loopPass in act.ts), each through
// enqueueWake's rules: nothing on a paused project but Asistente's, one active run per slot.
export function loopTick(w: SimWorld, mode: "shadow" | "on"): Tick {
  const view = viewOf(w);
  const differences = diff(desired(view), w.runs);
  if (mode === "shadow") return { differences, queued: 0 };
  const now = nowOf(w);
  let queued = 0;
  for (const { want, trigger } of planPass(view, now).runs) {
    const agent = w.agents.find((a) => a.id === want.agentId)!;
    const project = w.projects.find((p) => p.id === want.projectId)!;
    if (project.paused && agent.role !== "asistente") continue;
    const workKey = want.taskKey ? `task:${want.taskKey}` : "general";
    if (w.runs.some((r) => r.agentId === want.agentId && r.projectId === want.projectId && r.workKey === workKey && (r.status === "queued" || isLive(r)))) continue;
    w.runs.push({
      id: `r${w.nextId++}`,
      agentId: want.agentId,
      projectId: want.projectId,
      taskKey: want.taskKey,
      workKey,
      status: "queued",
      trigger,
      lane: "work",
      queuedAt: now,
      notBefore: want.notBefore != null && want.notBefore > now ? want.notBefore : null,
      startedAt: null,
      ownerAsk: !!want.owner,
      leftoverOf: want.stale ? project.resumedAt : null,
    });
    queued++;
  }
  return { differences, queued };
}

// ---- A history

export type HistoryResult = {
  seed: number;
  mode: "shadow" | "on" | "off";
  steps: number;
  converged: boolean;
  violations: (SimViolation & { step: number })[];
  counts: { sideBySide: number; lostWakes: number; crashes: number; crashesMidWrite: number; crashesBeforeWake: number; loopTicks: number; differences: number; landings: number; shadowChanges: number; leftovers: number; ownerAsks: number; noProgressTurns: number; stalledSteps: number };
};

export function runHistory(seed: number, opts: { mode?: "shadow" | "on" | "off"; steps?: number; countless?: boolean; stepLocks?: boolean; landUnaccepted?: boolean; serialSteps?: boolean } = {}): HistoryResult {
  const mode = opts.mode ?? "on";
  const steps = opts.steps ?? 120;
  const rand = rng(seed);
  const w = initialWorld(rand);
  w.countless = !!opts.countless;
  w.stepLocks = !!opts.stepLocks;
  w.landUnaccepted = !!opts.landUnaccepted;
  w.serialSteps = !!opts.serialSteps;
  const res: HistoryResult = { seed, mode, steps, converged: false, violations: [], counts: { sideBySide: 0, lostWakes: 0, crashes: 0, crashesMidWrite: 0, crashesBeforeWake: 0, loopTicks: 0, differences: 0, landings: 0, shadowChanges: 0, leftovers: 0, ownerAsks: 0, noProgressTurns: 0, stalledSteps: 0 } };
  // PLA-I99-7: the steps a seat stalled on at some point (the owner's card).
  const stalledSeen = new Set<string>();
  const check = (step: number, turns: boolean) => {
    const view = viewOf(w);
    // PLA-I99-7: no seat gets a third run in a row that ends holding its step without moving it.
    for (const t of w.tickets) {
      if (!t.noProgress) continue;
      if (t.noProgress.turns >= NO_PROGRESS_TURNS) stalledSeen.add(t.key);
      if (t.noProgress.turns > NO_PROGRESS_TURNS && !res.violations.some((v) => v.rule === "no_progress_bounded" && v.detail.startsWith(`${t.key} `))) res.violations.push({ rule: "no_progress_bounded", detail: `${t.key} had ${t.noProgress.turns} no-progress turns in a row`, step });
    }
    // A slot whose runs crashed CRASH_RETRIES times is left to the owner: the turn watchdog (src/jobs/turns.ts) gives
    // him the step's card at once, since the loop no longer takes care of it (loopTakesCare). That step is his turn.
    const leftToOwner = new Set(desired(view).flatMap((want) => (want.taskKey && crashedOut(view, want) ? [want.taskKey] : [])));
    // PLA-I108-12 (ADR 0024): steps built side by side, and never a builder in the initiative's folder while a sibling's
    // builder is live in a folder of its own (its join would move the branch under it).
    const liveSteps = w.runs.filter((r) => isLive(r) && r.lane === "work").flatMap((r) => w.tickets.filter((t) => t.key === r.taskKey && t.initiative && w.agents.find((a) => a.id === r.agentId)?.role === "taller"));
    for (const ini of new Set(liveSteps.map((t) => t.initiative!))) {
      const mine = liveSteps.filter((t) => t.initiative === ini);
      if (mine.length > 1) res.counts.sideBySide++;
      if (!w.stepLocks && mine.some((t) => t.place === "own") && mine.some((t) => t.place !== "own")) res.violations.push({ rule: "one_writer", detail: `${ini}: a builder in the initiative's folder while a step is built in its own`, step });
    }
    for (const v of checkInvariants(view, w.landings, { turns })) {
      // checkInvariants names the step first: "<key> (<status>) is nobody's" (ticket keys are unique in a history).
      if (v.rule === "open_step_has_turn" && leftToOwner.has(v.detail.split(" ")[0]!)) continue;
      res.violations.push({ ...v, step });
    }
  };
  const crash = () => {
    // The process dies: its live runs end with stop reason crash. Queued runs stay in the store; nothing in memory
    // survives (the loop keeps nothing, a pending nudge is gone).
    for (const r of w.runs) if (isLive(r)) Object.assign(r, { status: "fail", stopReason: "crash" });
    res.counts.crashes++;
  };
  // One loop pass: after a write that nudges, after a run ends, at admission, on the timer.
  const pass = () => {
    if (mode === "off") return;
    if (mode === "shadow") {
      const before = JSON.stringify(w);
      res.counts.differences += loopTick(w, "shadow").differences.length;
      if (JSON.stringify(w) !== before) res.counts.shadowChanges++;
      return;
    }
    res.counts.differences += loopTick(w, "on").differences.length;
  };
  // admit runs a pass first (runner.ts admit), then admits.
  const admission = () => {
    pass();
    for (const v of admit(w)) res.violations.push({ ...v, step: w.t });
  };
  // The timer's pass. The turn rule is checked after it, except in shadow, where nothing state-driven wakes.
  const tick = () => {
    res.counts.loopTicks++;
    pass();
    if (mode !== "shadow") check(w.t, true);
  };
  // A write lands; its nudge starts a pass, unless the nudge is lost.
  const commit = (nudge: boolean | null, lose: boolean) => {
    if (!nudge) return;
    if (lose) {
      res.counts.lostWakes++;
      return;
    }
    pass();
  };

  for (; w.t <= steps; w.t++) {
    const roll = rand();
    const lose = rand() < 0.2;
    if (roll < 0.3) {
      commit(pick(rand, ownerWrites)!(w, rand), lose);
    } else if (roll < 0.36) {
      commit(autoAccept(w, rand), lose);
    } else if (roll < 0.5) {
      admission();
    } else if (roll < 0.74) {
      const run = pick(rand, w.runs.filter(isLive));
      if (run) {
        const out = act(w, run, rand, true);
        commit(out.nudge, lose);
        if (out.ended) {
          // The pass after a run ends is a write of its own: a crash between the two loses it.
          if (rand() < 0.08) {
            res.counts.crashesBeforeWake++;
            crash();
          } else if (!lose) pass();
        }
      }
    } else if (roll < 0.8) {
      // A crash in the middle of a write: the write is worked out and never commits, then the process dies.
      const draft = clone(w);
      pick(rand, ownerWrites)!(draft, rand);
      res.counts.crashesMidWrite++;
      crash();
    } else if (roll < 0.84) {
      crash();
    } else {
      tick();
    }
    check(w.t, false);
    if (w.landings.some((l) => l.by === "agent")) break;
  }

  const tally = () => {
    res.counts.landings = w.landings.length;
    res.counts.leftovers = w.runs.filter((r) => r.leftoverOf != null).length;
    res.counts.ownerAsks = w.runs.filter((r) => r.ownerAsk).length;
    res.counts.noProgressTurns = w.noProgressTurns;
    res.counts.stalledSteps = stalledSeen.size;
  };
  if (mode === "shadow") {
    tally();
    res.converged = true;
    return res;
  }
  // Quiet: no owner, no faults. The loop, admission and the runs only. It must reach a fixed point.
  for (let round = 0; round < 200; round++, w.t++) {
    tick();
    admission();
    for (const run of w.runs.filter(isLive)) {
      const out = act(w, run, rand, false);
      if (out.nudge || out.ended) pass();
    }
    check(w.t, false);
    // A paused project's queued runs end at its next admission (preflight skips them); a run waiting for its
    // not_before is still to come. Nothing is left for a pass to queue: a slot that crashed out is the owner's card.
    if (!w.runs.some((r) => isLive(r) || r.status === "queued") && planPass(viewOf(w), nowOf(w)).runs.length === 0) {
      check(w.t, true);
      res.converged = true;
      break;
    }
  }
  tally();
  return res;
}
