// PLA-I98-7: fast-check properties on the loop's pure functions. The example tests pin the cases someone thought of;
// these throw generated plans, machines and runs at the same functions and check what must hold whatever the input:
//   desired      one want per slot, nothing while the company is off, a held or handed-back step never wanted, a want
//                never already answered, the same wants whatever order the runs come in
//   diff         a want met by an active run is never missing, diff(wants, runs made from those wants) is empty, only a
//                queued event run can be extra
//   machineRoom  never holds more than the capacity, never drops what is live, the first run is never held, more free
//                memory never holds fewer
//   holdOf       null exactly when no switch, rest, goal, plan or slot rule holds; the agent's hold before capacity's
//   limitOf      only a stopped or skipped run has one; plan and restart only for a skip
//   turnsFor     a question never gets more than 40 or its base; a larger step or a Haiku build never fewer than base
// Seeded: PLANIA_FC_SEED=<n> replays a run (the seed in use is printed at start, and fast-check prints seed and path on
// a failure). PLANIA_FC_RUNS scales the number of cases (default 200 per property, a couple of seconds in all).
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { CRASH_STOPS, NOT_WANTED_STOP, desired, diff, isWorkable, readySince, workKeyOfWant, type LAgent, type LProject, type LQuestion, type LRun, type LRunStatus, type LTask, type LoopState, type Want } from "../src/runner/loop/model.js";
import { machineRoom, type MachineFacts, type MemoryPressure } from "../src/runner/admission.js";
import { holdOf, type AgentFacts, type CapacityFacts } from "../src/runner/hold.js";
import { limitOf } from "../src/runner/failed.js";
import { turnsFor } from "../src/runner/motor.js";
import { RUNNER_ROLES, type PlanState, type PlanView } from "../src/runner/limits.js";
import { ST } from "../src/state/status.js";

const envSeed = process.env.PLANIA_FC_SEED?.trim();
const SEED = envSeed && Number.isInteger(Number(envSeed)) ? Number(envSeed) : (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) | 0;
const RUNS = Math.max(1, Number(process.env.PLANIA_FC_RUNS) || 200);
fc.configureGlobal({ seed: SEED, numRuns: RUNS });
console.log(`[PLA-I98-7] fast-check seed ${SEED} (replay with PLANIA_FC_SEED=${SEED}), ${RUNS} runs per property`);

// ---- Arbitraries: small plans, so slots, times and keys collide often (that is where the rules meet).

const ROLES = ["taller", "product-owner", "research", "artist", "asistente", "qa"] as const;
// kit/functions/functions.json, role → function, as the runner loads it.
const CREW_MAP: Record<string, string> = { "product-owner": "planner", research: "planner", artist: "planner", copy: "planner", marketing: "planner", data: "planner", taller: "worker", qa: "verifier", seguridad: "verifier" };
const FN_RUNS_AS: Record<string, string> = { planner: "product-owner", worker: "taller", verifier: "qa", tender: "product-owner" };
const TICKET_STATUSES = [ST.backlog, ST.ready, ST.ready, ST.ready, ST.inProgress, ST.blocked, ST.needsOwner, ST.inReview, ST.done];
const STAGES = ["idea", "research", "design", "planning", "ready", null] as const;
const RUN_STATUSES: LRunStatus[] = ["queued", "starting", "running", "ok", "fail", "skipped", "stopped"];
const STOPS = [null, null, ...CRASH_STOPS, NOT_WANTED_STOP, "turn_limit", "owner"];
const time = fc.integer({ min: 0, max: 60 }).map((n) => n * 10);
const optTime = fc.option(time, { nil: null });
// True about one time in four: a paused project, a held step, a test step are the exception in a real plan.
const rarely = fc.boolean().chain((b) => (b ? fc.boolean() : fc.constant(false)));
// About one time in eight: the switches and the holds, so most generated plans have work to want.
const seldom = fc.integer({ min: 0, max: 7 }).map((n) => n === 0);
const pick = <T>(xs: readonly T[], n: number): T => xs[n % xs.length]!;

const rawProject = fc.record({
  paused: rarely,
  level: fc.constantFrom(0, 1, 2) as fc.Arbitrary<0 | 1 | 2>,
  resumedAt: optTime,
  pausedAt: optTime,
  goalAt: optTime,
  functions: rarely,
});
const rawAgent = fc.record({
  role: fc.constantFrom(...ROLES),
  project: fc.option(fc.nat(), { nil: null }),
  paused: fc.boolean(),
  slugIsRole: fc.boolean(),
  serves: fc.option(fc.nat(), { nil: null }),
  fn: fc.option(fc.constantFrom("planner", "worker", "verifier"), { nil: null, freq: 4 }),
});
const rawTask = fc.record({
  idea: rarely,
  project: fc.nat(),
  status: fc.nat(),
  owner: fc.option(fc.nat(), { nil: null }),
  workType: fc.constantFrom("code", "bug", "debt", "ops", "docs", "research", null),
  prueba: rarely,
  blocked: seldom,
  leaseLive: seldom,
  personOwned: seldom,
  parentHeld: seldom,
  parentStarted: fc.constantFrom(true, false, null),
  statusAt: time,
  unblockedAt: optTime,
  handedBackBy: fc.option(fc.nat(), { nil: null, freq: 4 }),
  heldByEndedRun: fc.option(fc.nat(), { nil: null, freq: 3 }),
  ciRedAt: optTime,
  reviewAt: optTime,
  stage: fc.constantFrom(...STAGES),
  stageAt: optTime,
  ownerOrigin: fc.boolean(),
  promoted: rarely,
  buildAskedAt: fc.option(time, { nil: null, freq: 3 }),
  parent: fc.option(fc.nat(), { nil: null }),
  ownerTouchedAt: optTime,
  createdAt: time,
});
const rawRun = fc.record({
  agent: fc.nat(),
  project: fc.nat(),
  task: fc.option(fc.nat(), { nil: null }),
  status: fc.constantFrom(...RUN_STATUSES),
  trigger: fc.constantFrom("event", "event", "owner", "cadence"),
  lane: fc.constantFrom("work", "work", "consulta"),
  queuedAt: time,
  stopReason: fc.constantFrom(...STOPS),
  noGoal: rarely,
});
const rawQuestion = fc.record({
  task: fc.nat(),
  askedBy: fc.option(fc.nat(), { nil: null }),
  humanOnly: fc.boolean(),
  state: fc.constantFrom("open", "answered", "dismissed") as fc.Arbitrary<LQuestion["state"]>,
  askedAt: time,
  answeredAt: optTime,
});

/** A coherent LoopState: every id a run, task or question names exists, keys are unique, function seats have a function. */
const loopState: fc.Arbitrary<LoopState> = fc
  .record({
    companyPaused: seldom,
    projects: fc.array(rawProject, { minLength: 1, maxLength: 3 }),
    agents: fc.array(rawAgent, { minLength: 1, maxLength: 8 }),
    tasks: fc.array(rawTask, { maxLength: 12 }),
    runs: fc.array(rawRun, { maxLength: 16 }),
    questions: fc.array(rawQuestion, { maxLength: 5 }),
    ownerMessage: fc.option(fc.record({ project: fc.nat(), at: time }), { nil: null }),
  })
  .map((r): LoopState => {
    const projects: LProject[] = r.projects.map((p, i) => ({
      id: `p${i}`,
      slug: `proj${i}`,
      paused: p.paused,
      level: p.level,
      resumedAt: p.resumedAt,
      pausedAt: p.pausedAt,
      goalAt: p.goalAt,
      crew: p.functions ? "functions" : "roles",
    }));
    const pid = (n: number) => pick(projects, n).id;
    const agents: LAgent[] = r.agents.map((a, i) => {
      const projectId = a.fn ? pid(a.project ?? i) : a.project == null ? null : pid(a.project);
      const role = a.fn ? FN_RUNS_AS[a.fn]! : a.role;
      return {
        id: `a${i}`,
        slug: a.slugIsRole && !a.fn ? role : `${role}-${i}`,
        role,
        projectId,
        paused: a.paused,
        ...(a.serves != null ? { capabilities: [pick(projects, a.serves).slug] } : {}),
        fn: a.fn,
      };
    });
    const aid = (n: number) => pick(agents, n).id;
    const tasks: LTask[] = r.tasks.map((t, i) => {
      const kind = t.idea ? "idea" : "ticket";
      return {
        id: `t${i}`,
        key: `K-${i}`,
        projectId: pid(t.project),
        kind,
        status: kind === "idea" ? (t.status % 3 === 0 ? ST.done : ST.open) : pick(TICKET_STATUSES, t.status),
        owner: t.owner == null ? null : aid(t.owner),
        workType: t.workType,
        prueba: t.prueba,
        blocked: t.blocked,
        leaseLive: t.leaseLive,
        personOwned: t.personOwned,
        parentHeld: t.parentHeld,
        parentStarted: t.parentStarted,
        statusAt: t.statusAt,
        unblockedAt: t.unblockedAt,
        handedBackBy: t.handedBackBy == null ? null : aid(t.handedBackBy),
        heldByEndedRun: t.heldByEndedRun == null ? null : aid(t.heldByEndedRun),
        ciRedAt: t.ciRedAt,
        reviewAt: t.reviewAt,
        stage: kind === "idea" ? t.stage : null,
        stageAt: t.stageAt,
        origin: t.ownerOrigin ? "owner" : "agent",
        promotedTo: t.promoted ? `I-${i}` : null,
        buildAskedAt: t.buildAskedAt,
        parentKey: t.parent == null ? null : `I-${t.parent % 3}`,
        ownerTouchedAt: t.ownerTouchedAt,
        createdAt: t.createdAt,
      };
    });
    const runs: LRun[] = r.runs.map((x, i) => {
      // A run on a task runs in that task's project, as insertRun records it.
      const task = x.task == null || !tasks.length ? null : pick(tasks, x.task);
      const ended = !["queued", "starting", "running"].includes(x.status);
      return {
        id: `r${i}`,
        agentId: aid(x.agent),
        projectId: task ? task.projectId : pid(x.project),
        taskKey: task?.key ?? null,
        workKey: workKeyOfWant(task?.key ?? null),
        status: x.status,
        trigger: x.trigger,
        lane: x.lane,
        queuedAt: x.queuedAt,
        stopReason: ended ? x.stopReason : null,
        noGoal: x.status === "skipped" && x.noGoal,
      };
    });
    const questions: LQuestion[] = tasks.length
      ? r.questions.map((q, i) => {
          const t = pick(tasks, q.task);
          return {
            id: `q${i}`,
            projectId: t.projectId,
            taskKey: t.key,
            askedBy: q.askedBy == null ? null : aid(q.askedBy),
            humanOnly: q.humanOnly,
            state: q.state,
            askedAt: q.askedAt,
            answeredAt: q.state === "answered" ? (q.answeredAt ?? q.askedAt) : null,
          };
        })
      : [];
    return {
      companyPaused: r.companyPaused,
      projects,
      agents,
      tasks,
      runs,
      questions,
      ownerMessage: r.ownerMessage ? { projectId: pid(r.ownerMessage.project), at: r.ownerMessage.at } : null,
      crewMap: CREW_MAP,
    };
  });

const slot = (agentId: string, projectId: string, workKey: string) => `${agentId}|${projectId}|${workKey}`;
const wantSlot = (w: Want) => slot(w.agentId, w.projectId, workKeyOfWant(w.taskKey));
const ACTIVE = new Set(["queued", "starting", "running"]);
// model.ts's hadItsTurn, written again from its comment so the property does not read the code it checks.
const hadItsTurn = (r: LRun) => r.stopReason !== NOT_WANTED_STOP && (r.status === "ok" || r.status === "skipped" || ((r.status === "fail" || r.status === "stopped") && !CRASH_STOPS.has(r.stopReason ?? "")));
const sorted = (ws: Want[]) => [...ws].sort((a, b) => wantSlot(a).localeCompare(wantSlot(b)));

// ---- desired

test("I98-7 desired: at most one want per (agent, project, work key), each for an agent and project that exist", () => {
  fc.assert(
    fc.property(loopState, (s) => {
      const ws = desired(s);
      const slots = ws.map(wantSlot);
      assert.equal(new Set(slots).size, slots.length);
      for (const w of ws) {
        assert.ok(s.agents.some((a) => a.id === w.agentId), `agent ${w.agentId}`);
        assert.ok(s.projects.some((p) => p.id === w.projectId), `project ${w.projectId}`);
      }
    }),
  );
});

test("I98-7 desired: the company switch off wants nothing; a paused project wants only Asistente", () => {
  fc.assert(
    fc.property(loopState, (s) => {
      assert.deepEqual(desired({ ...s, companyPaused: true }), []);
      const roleOf = new Map(s.agents.map((a) => [a.id, a.role]));
      const paused = new Set(s.projects.filter((p) => p.paused).map((p) => p.id));
      for (const w of desired(s)) if (paused.has(w.projectId)) assert.equal(roleOf.get(w.agentId), "asistente", `${w.rule} on paused ${w.projectId}`);
    }),
  );
});

test("I98-7 desired: a held, blocked, leased, person's, test or not-started step is never wanted as Ready work, nor by the agent that handed it back", () => {
  const READY_RULES = new Set(["ready-taller", "ready-owner", "po-scoped-code"]);
  fc.assert(
    fc.property(loopState, (s) => {
      for (const w of desired(s)) {
        if (!READY_RULES.has(w.rule)) continue;
        const t = s.tasks.find((x) => x.projectId === w.projectId && x.key === w.taskKey);
        assert.ok(t, `want ${w.rule} on ${w.taskKey} names a task`);
        assert.ok(isWorkable(t), `${t.key} is not workable (${t.status}, blocked ${t.blocked}, lease ${t.leaseLive}, held ${t.parentHeld}, person ${t.personOwned})`);
        assert.equal(t.prueba, false);
        assert.notEqual(t.parentStarted, false);
        assert.notEqual(w.agentId, t.handedBackBy);
        assert.equal(w.since, readySince(t));
      }
    }),
  );
});

test("I98-7 desired: a want is never one a finished run already answered", () => {
  fc.assert(
    fc.property(loopState, (s) => {
      for (const w of desired(s)) {
        const goalAt = s.projects.find((p) => p.id === w.projectId)?.goalAt ?? null;
        const answered = s.runs.find(
          (r) => slot(r.agentId, r.projectId, r.workKey) === wantSlot(w) && r.queuedAt >= w.since && hadItsTurn(r) && !(r.noGoal && goalAt != null && goalAt > r.queuedAt),
        );
        assert.equal(answered, undefined, `${w.rule} on ${wantSlot(w)} since ${w.since} answered by ${answered?.id}`);
      }
    }),
  );
});

test("I98-7 desired: the same wants whatever order the runs are read in", () => {
  fc.assert(
    fc.property(
      loopState.chain((s) => fc.tuple(fc.constant(s), fc.shuffledSubarray(s.runs, { minLength: s.runs.length, maxLength: s.runs.length }))),
      ([s, shuffled]) => {
        assert.deepEqual(sorted(desired({ ...s, runs: shuffled })), sorted(desired(s)));
      },
    ),
  );
});

// ---- diff

// The runs that meet a set of wants: one queued run per want, as the loop's pass inserts them.
const runsFor = (ws: readonly Want[], status: LRunStatus = "queued"): LRun[] =>
  ws.map((w, i) => ({ id: `met${i}`, agentId: w.agentId, projectId: w.projectId, taskKey: w.taskKey, workKey: workKeyOfWant(w.taskKey), status, trigger: "event", lane: "work", queuedAt: w.since }));

test("I98-7 diff: wants against the runs made from those same wants differ in nothing", () => {
  fc.assert(
    fc.property(loopState, fc.constantFrom<LRunStatus>("queued", "starting", "running"), (s, status) => {
      const ws = desired(s);
      assert.deepEqual(diff(ws, runsFor(ws, status)), []);
    }),
  );
});

test("I98-7 diff: missing is exactly the wants no active run meets; extra only queued event runs nothing wants", () => {
  fc.assert(
    fc.property(loopState, (s) => {
      const ws = desired(s);
      const d = diff(ws, s.runs);
      const active = new Set(s.runs.filter((r) => ACTIVE.has(r.status)).map((r) => slot(r.agentId, r.projectId, r.workKey)));
      const wanted = new Set(ws.map(wantSlot));
      const missing = d.filter((x) => x.kind === "missing").map((x) => x.want);
      assert.deepEqual(missing, ws.filter((w) => !active.has(wantSlot(w))));
      for (const x of d) {
        if (x.kind !== "extra") continue;
        assert.equal(x.run.status, "queued");
        assert.equal(x.run.trigger, "event");
        assert.ok(!wanted.has(slot(x.run.agentId, x.run.projectId, x.run.workKey)));
      }
      // Nothing wanted and nothing running: every queued event run is extra, and nothing else.
      assert.equal(diff([], s.runs).length, s.runs.filter((r) => r.status === "queued" && r.trigger === "event").length);
      // No runs at all: every want is missing, once.
      assert.equal(diff(ws, []).length, ws.length);
    }),
  );
});

// ---- machineRoom

const machine: fc.Arbitrary<MachineFacts> = fc.record(
  {
    freeMb: fc.oneof({ weight: 9, arbitrary: fc.integer({ min: 0, max: 64_000 }) }, { weight: 1, arbitrary: fc.constant(Number.POSITIVE_INFINITY) }),
    freeDiskGb: fc.integer({ min: 0, max: 500 }),
    runMb: fc.integer({ min: 0, max: 4_000 }),
    swapUsedMb: fc.integer({ min: 0, max: 8_000 }),
    swapTotalMb: fc.integer({ min: 0, max: 8_000 }),
    pressure: fc.constantFrom<MemoryPressure>("normal", "warn", "critical"),
  },
  { requiredKeys: ["freeMb", "freeDiskGb"] },
);
const room = fc.record({
  f: machine,
  live: fc.integer({ min: 0, max: 80 }),
  capacity: fc.integer({ min: 1, max: 64 }),
  minFreeMb: fc.integer({ min: 0, max: 8_000 }),
  minFreeDiskGb: fc.integer({ min: 0, max: 50 }),
  maxSwapPct: fc.integer({ min: 1, max: 100 }),
});

test("I98-7 machineRoom: never holds more than its capacity, never fewer than what is live, the first run always", () => {
  fc.assert(
    fc.property(room, ({ f, live, capacity, minFreeMb, minFreeDiskGb, maxSwapPct }) => {
      const m = machineRoom(f, live, capacity, minFreeMb, minFreeDiskGb, maxSwapPct);
      assert.ok(m.holds <= capacity, `holds ${m.holds} > capacity ${capacity}`);
      assert.ok(m.holds >= Math.min(live, capacity), `holds ${m.holds} drops live ${live}`);
      if (live === 0) assert.ok(m.holds >= 1, "the first run is never held");
      if (m.short) assert.ok(m.holds <= Math.max(live, 1), `short ${m.short} yet holds ${m.holds} with ${live} live`);
      if (f.freeDiskGb < minFreeDiskGb) assert.equal(m.short, "disk");
      assert.ok(Number.isInteger(m.holds));
    }),
  );
});

test("I98-7 machineRoom: more free memory never holds fewer runs", () => {
  fc.assert(
    fc.property(room, fc.integer({ min: 0, max: 32_000 }), ({ f, live, capacity, minFreeMb, minFreeDiskGb, maxSwapPct }, more) => {
      const a = machineRoom(f, live, capacity, minFreeMb, minFreeDiskGb, maxSwapPct);
      const b = machineRoom({ ...f, freeMb: f.freeMb + more }, live, capacity, minFreeMb, minFreeDiskGb, maxSwapPct);
      assert.ok(b.holds >= a.holds, `${f.freeMb} MB holds ${a.holds}, ${f.freeMb + more} MB holds ${b.holds}`);
    }),
  );
});

// ---- holdOf

const NOW = 1_000_000_000;
const planView = (state: PlanState, resets: number | null, holdUntil: number | null): PlanView => ({
  five_hour_pct: 10,
  seven_day_pct: 10,
  resets_at: resets == null ? null : new Date(resets).toISOString(),
  seven_day_resets_at: null,
  guard_pct: 90,
  status: null,
  state,
  read_at: null,
  source: null,
  override: false,
  warning_window: null,
  hold_until: holdUntil == null ? null : new Date(holdUntil).toISOString(),
});
const offset = fc.option(fc.integer({ min: -600, max: 600 }).map((m) => NOW + m * 60_000), { nil: null });
const holdInput = fc.record({
  companyPaused: fc.boolean(),
  projectPaused: fc.boolean(),
  role: fc.option(fc.constantFrom(...RUNNER_ROLES), { nil: null }),
  cooldownMinutes: fc.integer({ min: 0, max: 120 }),
  lastEndedAt: offset,
  hasGoal: fc.boolean(),
  plan: fc.constantFrom<PlanState>("ok", "warn", "stopped", "unknown"),
  resets: offset,
  holdUntil: offset,
  running: fc.integer({ min: 0, max: 20 }),
  maxConcurrent: fc.integer({ min: 0, max: 20 }),
});
type HoldInput = typeof holdInput extends fc.Arbitrary<infer T> ? T : never;
const factsOf = (i: HoldInput): [AgentFacts, CapacityFacts] => [
  { companyPaused: i.companyPaused, projectPaused: i.projectPaused, role: i.role, cooldownMinutes: i.cooldownMinutes, lastEndedAt: i.lastEndedAt == null ? null : new Date(i.lastEndedAt), hasGoal: i.hasGoal, now: new Date(NOW) },
  { plan: planView(i.plan, i.resets, i.holdUntil), running: i.running, maxConcurrent: i.maxConcurrent, now: new Date(NOW) },
];

test("I98-7 holdOf: nothing holds exactly when no switch, rest, goal, plan or slot rule does; a run never starts past the cap", () => {
  fc.assert(
    fc.property(holdInput, (i) => {
      const h = holdOf(...factsOf(i));
      const resting = i.cooldownMinutes > 0 && i.lastEndedAt != null && NOW < i.lastEndedAt + i.cooldownMinutes * 60_000;
      const free =
        !i.companyPaused &&
        !(i.projectPaused && i.role !== "asistente") &&
        !resting &&
        !(i.role === "product-owner" && !i.hasGoal) &&
        i.plan !== "unknown" &&
        i.plan !== "stopped" &&
        i.running < i.maxConcurrent;
      assert.equal(h === null, free, JSON.stringify(h));
      if (i.running >= i.maxConcurrent) assert.notEqual(h, null, "at the cap a run never starts");
      if (i.companyPaused) assert.deepEqual(h, { code: "paused", scope: "company", startsAt: null });
      // A hold that says when it ends says a time still ahead.
      if (h?.startsAt) assert.ok(h.startsAt.getTime() > NOW, `${h.code} starts at ${h.startsAt.toISOString()}`);
      // The agent's own hold comes first: what capacity says only shows when the agent is free.
      if (h && (h.code === "usage" || h.code === "slot")) assert.ok(!i.companyPaused && !resting && !(i.projectPaused && i.role !== "asistente"));
    }),
  );
});

// ---- limitOf

const reason = fc.oneof(
  fc.constantFrom("company paused", "project mia paused", "project x y paused", "BUDGET_STOPPED: week", "plan guard 91%", "server restarted", "start_lost", "", "worker_lost"),
  fc.string({ maxLength: 20 }),
);

test("I98-7 limitOf: only a stopped or skipped run has a limit; plan and restart only for a skip; stopped reads only its reason", () => {
  fc.assert(
    fc.property(fc.constantFrom("ok", "fail", "stopped", "skipped", "running", "queued"), reason, reason, fc.option(reason, { nil: null }), (status, summary, other, stop) => {
      const l = limitOf(status, summary, stop);
      assert.ok(l === null || ["budget", "switch", "plan", "restart"].includes(l));
      if (status !== "stopped" && status !== "skipped") assert.equal(l, null);
      if (l === "plan" || l === "restart") assert.equal(status, "skipped");
      if (status === "stopped") assert.equal(limitOf(status, other, stop), l);
      if (status === "skipped") {
        assert.equal(limitOf(status, summary, null), l);
        if (!/^(\s|skipped:)/i.test(summary)) assert.equal(limitOf(status, `skipped: ${summary}`, stop), l);
      }
      if (status === "stopped" && stop === "company paused") assert.equal(l, "switch");
    }),
  );
});

// ---- turnsFor

const model = fc.constantFrom(null, "haiku", "claude-haiku-4-5", "HAIKU", "sonnet", "opus", "claude-opus-5-5", "fable");

test("I98-7 turnsFor: a question is capped at 40 and its base; a larger step or a Haiku build never gets fewer turns", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 500 }), model, fc.boolean(), (base, m, large) => {
      const q = turnsFor({ base, consulta: true, model: m, large });
      assert.equal(q, Math.min(base, 40));
      const n = turnsFor({ base, model: m, large });
      assert.ok(Number.isInteger(n));
      assert.ok(n >= base, `${n} < base ${base}`);
      assert.ok(n <= base * 2);
      assert.ok(turnsFor({ base, model: m, large: true }) >= turnsFor({ base, model: m, large: false }));
      assert.ok(turnsFor({ base, model: "haiku", large }) >= turnsFor({ base, model: "opus", large }));
      assert.equal(turnsFor({ base, model: "haiku", large: true }), base * 2);
      assert.equal(turnsFor({ base, model: "opus", large: false }), base);
    }),
  );
});
