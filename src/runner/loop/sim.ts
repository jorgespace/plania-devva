// PLA-I3-4: a seeded simulation of the loop beside the wake table. Pure and in memory: no store, no engine, no timers,
// no clock (time is the step number). One seed always plays the same history.
//
// A history: two projects (a PO and a Taller each) and a company Asistente, a handful of tickets (some chained), then
// random steps. Each step is one atomic write: the owner's (move to Ready, answer, accept, send back, CI red, a level,
// a pause or resume, a message), Plania's (the automatic accept, admission), an agent run's (claim, deliver, ask, hand
// back, hand to Taller, fail) or a fault: a lost wake (the write lands, its wake does not), a crash before a write
// commits (nothing of it lands), a crash between a run's ending and the wake that follows it (the end lands, the wake
// does not), a process crash (live runs die with stop reason crash; a restart forgets everything in memory). The wake
// table queues runs as src/runner/events.ts does, from the event of each write; the loop ticks now and then.
//
// mode "on": each tick the loop queues what is missing and ends queued runs nobody wants (what PLA-I3-5 will turn on),
// and the turn invariant is checked right after; at the end the faults stop and the history must converge: no live
// run, nothing missing, every open step someone's turn. mode "shadow": the loop only records differences; each tick
// must leave the world exactly as it found it. mode "off": no loop at all, the wake table alone; the checks still run, so
// a test can show they catch the gaps lost wakes and crashes leave.
import { ST } from "../../state/status.js";
import { checkInvariants, desired, diff, NOT_WANTED_STOP, type Landing, type LAgent, type LoopDiff, type LoopState, type LoopViolation, type LProject, type LQuestion, type LRun, type LTask, ACTIVE_RUN, LIVE_RUN } from "./model.js";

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
};

export type SimWorld = {
  t: number;
  projects: LProject[];
  agents: LAgent[];
  tickets: SimTicket[];
  runs: LRun[];
  questions: LQuestion[];
  landings: Landing[];
  ownerMessage: { projectId: string; at: number } | null;
  nextId: number;
};

const LANDED = new Set<string>([ST.merged, ST.released, ST.done]);
const clone = (w: SimWorld): SimWorld => structuredClone(w);

export function initialWorld(rand: () => number): SimWorld {
  const projects: LProject[] = ["p1", "p2"].map((id) => ({ id, slug: id, paused: false, level: Math.floor(rand() * 3) as 0 | 1 | 2, resumedAt: null }));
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
      tickets.push({ key, projectId: p.id, status: rand() < 0.5 ? ST.ready : ST.backlog, owner, workType, blockers, statusAt: 0, handedBackBy: null, leaseRun: null, ciRedAt: null, need: rand() < 0.5 ? 1 : 2, before: null });
    }
  }
  return { t: 1, projects, agents, tickets, runs: [], questions: [], landings: [], ownerMessage: null, nextId: 1 };
}

const isLive = (r: LRun | undefined): boolean => !!r && (LIVE_RUN as readonly string[]).includes(r.status);
const isActive = (r: LRun): boolean => (ACTIVE_RUN as readonly string[]).includes(r.status);

// The world as the loop reads it (what src/runner/loop/state.ts builds from the store).
export function viewOf(w: SimWorld): LoopState {
  const byKey = new Map(w.tickets.map((t) => [t.key, t]));
  const runById = new Map(w.runs.map((r) => [r.id, r]));
  const tasks: LTask[] = w.tickets.map((t) => {
    const leaseRun = t.leaseRun ? runById.get(t.leaseRun) : undefined;
    const blockerRows = t.blockers.map((k) => byKey.get(k)!);
    const blocked = blockerRows.some((b) => !LANDED.has(b.status));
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
      ciRedAt: t.status === ST.inReview ? t.ciRedAt : null,
      reviewAt: null,
    };
  });
  return { companyPaused: false, projects: w.projects, agents: w.agents, tasks, runs: w.runs, questions: w.questions, ownerMessage: w.ownerMessage };
}

// ---- The wake table, as src/runner/events.ts queues (simplified to the rules these writes reach)

type WakeEvent =
  | { type: "ready"; key: string; byRunOf?: string }
  | { type: "landed"; key: string }
  | { type: "answered"; questionId: string }
  | { type: "asked"; questionId: string }
  | { type: "ci_failed"; key: string }
  | { type: "resumed"; projectId: string }
  | { type: "message"; projectId: string }
  | { type: "run_ended"; runId: string };

function queue(w: SimWorld, agentId: string | null, projectId: string, taskKey: string | null, trigger: string): void {
  if (!agentId) return;
  const agent = w.agents.find((a) => a.id === agentId)!;
  const project = w.projects.find((p) => p.id === projectId)!;
  if (project.paused && agent.role !== "asistente") return;
  const workKey = taskKey ? `task:${taskKey}` : "general";
  // insertRun: one active run per (agent, project, work key); a second wake coalesces.
  if (w.runs.some((r) => r.agentId === agentId && r.projectId === projectId && r.workKey === workKey && isActive(r))) return;
  w.runs.push({ id: `r${w.nextId++}`, agentId, projectId, taskKey, workKey, status: "queued", trigger, lane: "work", queuedAt: w.t });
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
  t.status === ST.ready && t.blockers.every((k) => LANDED.has(w.tickets.find((x) => x.key === k)!.status)) && !isLive(w.runs.find((r) => r.id === t.leaseRun));

function wakeTable(w: SimWorld, e: WakeEvent): void {
  if (e.type === "ready") {
    const t = w.tickets.find((x) => x.key === e.key)!;
    const worker = workerOfTicket(w, t);
    // PLA-188: a run that set its own ticket back to Ready wakes nobody.
    if (worker && worker !== e.byRunOf) queue(w, worker, t.projectId, t.key, "event");
  } else if (e.type === "landed") {
    // PLA-15: the first Ready ticket this landing freed, if it is Taller's.
    const t = w.tickets.find((x) => x.key === e.key)!;
    const freed = w.tickets.filter((x) => x.projectId === t.projectId && x.blockers.includes(t.key) && workableT(w, x) && workerOfTicket(w, x) === tallerOf(x.projectId));
    if (freed[0]) queue(w, tallerOf(t.projectId), t.projectId, freed[0].key, "event");
  } else if (e.type === "answered") {
    const q = w.questions.find((x) => x.id === e.questionId)!;
    queue(w, q.askedBy, q.projectId, q.taskKey, "event");
  } else if (e.type === "asked") {
    const q = w.questions.find((x) => x.id === e.questionId)!;
    if (q.askedBy === poOf(q.projectId) && !q.humanOnly) queue(w, "asistente", q.projectId, q.taskKey, "event");
  } else if (e.type === "ci_failed") {
    const t = w.tickets.find((x) => x.key === e.key)!;
    queue(w, tallerOf(t.projectId), t.projectId, t.key, "event");
  } else if (e.type === "resumed") {
    queue(w, poOf(e.projectId), e.projectId, null, "event");
  } else if (e.type === "message") {
    queue(w, "asistente", e.projectId, null, "event");
  } else if (e.type === "run_ended") {
    // wakePoIfWaiting / wakeTallerIfWaiting: the oldest workable ticket of that agent, other than the one it just ran.
    const run = w.runs.find((r) => r.id === e.runId)!;
    if (run.status !== "ok") return;
    const agent = w.agents.find((a) => a.id === run.agentId)!;
    if (agent.role !== "taller" && agent.role !== "product-owner") return;
    const next = w.tickets.find((t) => t.projectId === run.projectId && t.key !== run.taskKey && t.owner === agent.id && workableT(w, t));
    if (next) queue(w, workerOfTicket(w, next), next.projectId, next.key, "event");
  }
}

// ---- Writes. Each returns the wake events it emits, or null when it found nothing to do.

type Write = (w: SimWorld, rand: () => number) => WakeEvent[] | null;
const pick = <T>(rand: () => number, xs: readonly T[]): T | undefined => (xs.length ? xs[Math.floor(rand() * xs.length)] : undefined);

function setStatus(w: SimWorld, t: SimTicket, status: string): void {
  t.status = status;
  t.statusAt = w.t;
}

const ownerWrites: Write[] = [
  // Move a Backlog ticket to Ready.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.backlog));
    if (!t) return null;
    setStatus(w, t, ST.ready);
    t.handedBackBy = null;
    return [{ type: "ready", key: t.key }];
  },
  // Answer an open question: the ticket goes back to where it was.
  (w, rand) => {
    const q = pick(rand, w.questions.filter((x) => x.state === "open"));
    if (!q) return null;
    q.state = "answered";
    q.answeredAt = w.t;
    const t = w.tickets.find((x) => x.key === q.taskKey)!;
    if (t.status === ST.needsOwner) {
      setStatus(w, t, t.before ?? ST.ready);
      t.handedBackBy = null;
    }
    return [{ type: "answered", questionId: q.id }];
  },
  // Accept a delivery: it lands, by the owner.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inReview));
    if (!t) return null;
    const p = w.projects.find((x) => x.id === t.projectId)!;
    setStatus(w, t, ST.merged);
    w.landings.push({ key: t.key, by: "owner", need: t.need, levelAt: p.level });
    return [{ type: "landed", key: t.key }];
  },
  // Send a delivery back.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inReview));
    if (!t) return null;
    setStatus(w, t, ST.ready);
    t.handedBackBy = null;
    t.ciRedAt = null;
    return [{ type: "ready", key: t.key }];
  },
  // CI goes red on a delivery.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.inReview));
    if (!t) return null;
    t.ciRedAt = w.t;
    return [{ type: "ci_failed", key: t.key }];
  },
  // Park a ticket an agent handed back.
  (w, rand) => {
    const t = pick(rand, w.tickets.filter((x) => x.status === ST.ready && x.handedBackBy));
    if (!t) return null;
    setStatus(w, t, ST.backlog);
    t.handedBackBy = null;
    return [];
  },
  // Change a project's level.
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    p.level = Math.floor(rand() * 3) as 0 | 1 | 2;
    return [];
  },
  // Pause or resume a project's runs.
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    p.paused = !p.paused;
    if (p.paused) return [];
    p.resumedAt = w.t;
    return [{ type: "resumed", projectId: p.id }];
  },
  // A message to the company thread.
  (w, rand) => {
    const p = pick(rand, w.projects)!;
    w.ownerMessage = { projectId: p.id, at: w.t };
    return [{ type: "message", projectId: p.id }];
  },
];

// Plania lands a delivery without the owner only where the project's level allows what it needs.
const autoAccept: Write = (w, rand) => {
  const t = pick(
    rand,
    w.tickets.filter((x) => x.status === ST.inReview && x.need <= w.projects.find((p) => p.id === x.projectId)!.level),
  );
  if (!t) return null;
  const p = w.projects.find((x) => x.id === t.projectId)!;
  setStatus(w, t, ST.merged);
  w.landings.push({ key: t.key, by: "auto", need: t.need, levelAt: p.level });
  return [{ type: "landed", key: t.key }];
};

// Admission: start queued runs, oldest first, one live writer per workspace, paused projects start nothing.
function admit(w: SimWorld): void {
  for (const r of w.runs.filter((x) => x.status === "queued").sort((a, b) => a.queuedAt - b.queuedAt)) {
    const agent = w.agents.find((a) => a.id === r.agentId)!;
    if (w.projects.find((p) => p.id === r.projectId)!.paused && agent.role !== "asistente") continue;
    const ws = r.taskKey ? `task:${r.taskKey}` : `scratch:${r.agentId}`;
    const busy = w.runs.some((o) => o !== r && o.projectId === r.projectId && isLive(o) && (o.taskKey ? `task:${o.taskKey}` : `scratch:${o.agentId}`) === ws);
    if (!busy) r.status = "running";
  }
}

// One step of a live run. Returns the wake events of its write and whether the run ended (its follow-up wake is a write
// of its own, as finishRun's wakePoIfWaiting is).
function act(w: SimWorld, run: LRun, rand: () => number, faults: boolean): { events: WakeEvent[]; ended: boolean } {
  const end = (status: "ok" | "fail" = "ok") => {
    run.status = status;
    return true;
  };
  const agent = w.agents.find((a) => a.id === run.agentId)!;
  const t = run.taskKey ? w.tickets.find((x) => x.key === run.taskKey) : undefined;
  if (faults && rand() < 0.04) {
    // The run fails (not a crash): it had its turn, and whatever it held stays held.
    return { events: [], ended: end("fail") };
  }
  if (!t) return { events: [], ended: end() };
  const holdsIt = t.leaseRun === run.id || (t.status === ST.inProgress && !isLive(w.runs.find((r) => r.id === t.leaseRun)));
  if (agent.role === "taller") {
    if (t.status === ST.ready && workableT(w, t) && workerOfTicket(w, t) === agent.id) {
      setStatus(w, t, ST.inProgress);
      t.leaseRun = run.id;
      t.handedBackBy = null;
      return { events: [], ended: false };
    }
    if (t.status === ST.inProgress && holdsIt) {
      t.leaseRun = null;
      const roll = rand();
      if (roll < 0.7) {
        setStatus(w, t, ST.inReview);
        t.ciRedAt = null;
      } else if (roll < 0.85) {
        const q: LQuestion = { id: `q${w.nextId++}`, projectId: t.projectId, taskKey: t.key, askedBy: agent.id, humanOnly: rand() < 0.5, state: "open", askedAt: w.t, answeredAt: null };
        w.questions.push(q);
        t.before = ST.ready;
        setStatus(w, t, ST.needsOwner);
        end();
        return { events: [{ type: "asked", questionId: q.id }], ended: true };
      } else {
        setStatus(w, t, ST.ready);
        t.handedBackBy = agent.id;
        end();
        return { events: [{ type: "ready", key: t.key, byRunOf: agent.id }], ended: true };
      }
      return { events: [], ended: end() };
    }
    if (t.status === ST.inReview && t.ciRedAt != null) {
      t.ciRedAt = null;
      return { events: [], ended: end() };
    }
    return { events: [], ended: end() };
  }
  if (agent.role === "product-owner" && t.status === ST.ready && t.owner === agent.id && workableT(w, t)) {
    const roll = rand();
    if (roll < 0.5) {
      // PLA-211: scoped as code, given to Taller.
      t.owner = tallerOf(t.projectId);
      t.workType = "code";
      end();
      return { events: [], ended: true };
    }
    if (roll < 0.75) {
      const q: LQuestion = { id: `q${w.nextId++}`, projectId: t.projectId, taskKey: t.key, askedBy: agent.id, humanOnly: rand() < 0.3, state: "open", askedAt: w.t, answeredAt: null };
      w.questions.push(q);
      t.before = ST.ready;
      setStatus(w, t, ST.needsOwner);
      end();
      return { events: [{ type: "asked", questionId: q.id }], ended: true };
    }
    setStatus(w, t, ST.backlog);
    return { events: [], ended: end() };
  }
  return { events: [], ended: end() };
}

// ---- The loop

export type Tick = { differences: LoopDiff[]; queued: number; dropped: number };

// One pass of the loop. In shadow it only reads; on, it queues what is missing and drops queued runs nobody wants.
export function loopTick(w: SimWorld, mode: "shadow" | "on"): Tick {
  const differences = diff(desired(viewOf(w)), w.runs);
  if (mode === "shadow") return { differences, queued: 0, dropped: 0 };
  let queued = 0;
  let dropped = 0;
  for (const d of differences) {
    if (d.kind === "missing") {
      queue(w, d.want.agentId, d.want.projectId, d.want.taskKey, "loop");
      queued++;
    } else {
      const run = w.runs.find((r) => r.id === d.run.id)!;
      run.status = "skipped";
      run.stopReason = NOT_WANTED_STOP;
      dropped++;
    }
  }
  return { differences, queued, dropped };
}

// ---- A history

export type HistoryResult = {
  seed: number;
  mode: "shadow" | "on" | "off";
  steps: number;
  converged: boolean;
  violations: (LoopViolation & { step: number })[];
  counts: { lostWakes: number; crashes: number; crashesMidWrite: number; crashesBeforeWake: number; loopTicks: number; differences: number; landings: number; shadowChanges: number };
};

export function runHistory(seed: number, opts: { mode?: "shadow" | "on" | "off"; steps?: number } = {}): HistoryResult {
  const mode = opts.mode ?? "on";
  const steps = opts.steps ?? 120;
  const rand = rng(seed);
  const w = initialWorld(rand);
  const res: HistoryResult = { seed, mode, steps, converged: false, violations: [], counts: { lostWakes: 0, crashes: 0, crashesMidWrite: 0, crashesBeforeWake: 0, loopTicks: 0, differences: 0, landings: 0, shadowChanges: 0 } };
  const check = (step: number, turns: boolean) => {
    for (const v of checkInvariants(viewOf(w), w.landings, { turns })) res.violations.push({ ...v, step });
  };
  const crash = () => {
    // The process dies: its live runs end with stop reason crash. Queued runs stay in the store; nothing in memory
    // survives (the loop keeps nothing, the wake table's pending kicks are gone).
    for (const r of w.runs) if (isLive(r)) Object.assign(r, { status: "fail", stopReason: "crash" });
    res.counts.crashes++;
  };
  const tick = () => {
    res.counts.loopTicks++;
    if (mode === "shadow") {
      const before = JSON.stringify(w);
      res.counts.differences += loopTick(w, "shadow").differences.length;
      if (JSON.stringify(w) !== before) res.counts.shadowChanges++;
      return;
    }
    if (mode === "on") res.counts.differences += loopTick(w, "on").differences.length;
    check(w.t, true);
  };
  // A write lands with its wakes, unless the wake is lost.
  const commit = (events: WakeEvent[] | null, lose: boolean) => {
    if (!events) return;
    if (lose) {
      if (events.length) res.counts.lostWakes++;
      return;
    }
    for (const e of events) wakeTable(w, e);
  };

  for (; w.t <= steps; w.t++) {
    const roll = rand();
    const lose = rand() < 0.2;
    if (roll < 0.3) {
      commit(pick(rand, ownerWrites)!(w, rand), lose);
    } else if (roll < 0.36) {
      commit(autoAccept(w, rand), lose);
    } else if (roll < 0.5) {
      admit(w);
    } else if (roll < 0.74) {
      const run = pick(rand, w.runs.filter(isLive));
      if (run) {
        const out = act(w, run, rand, true);
        commit(out.events, lose);
        if (out.ended) {
          // The follow-up wake is a write of its own: a crash between the two loses it.
          if (rand() < 0.08) {
            res.counts.crashesBeforeWake++;
            crash();
          } else if (!lose) wakeTable(w, { type: "run_ended", runId: run.id });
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

  res.counts.landings = w.landings.length;
  if (mode === "shadow") {
    res.converged = true;
    return res;
  }
  // Quiet: no owner, no faults. The loop, admission and the runs only. It must reach a fixed point.
  for (let round = 0; round < 200; round++, w.t++) {
    tick();
    admit(w);
    for (const run of w.runs.filter(isLive)) {
      const out = act(w, run, rand, false);
      for (const e of out.events) wakeTable(w, e);
      if (out.ended) wakeTable(w, { type: "run_ended", runId: run.id });
    }
    check(w.t, false);
    const view = viewOf(w);
    // A paused project's queued runs wait for its resume, as admission leaves them.
    const pausedIds = new Set(w.projects.filter((p) => p.paused).map((p) => p.id));
    if (!w.runs.some((r) => isLive(r) || (r.status === "queued" && !pausedIds.has(r.projectId))) && diff(desired(view), w.runs).length === 0) {
      check(w.t, true);
      res.converged = true;
      break;
    }
  }
  return res;
}
