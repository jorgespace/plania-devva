// PLA-I3-4: the loop's pure rules: desired (each state condition that replaces a wake rule), diff and the invariants.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInvariants, desired, diff, loopMode, markStaleStarts, NO_PROGRESS_TURNS, planPass, stalledBy, turnOf, type LoopState, type LRun, type LTask } from "../src/runner/loop/model.js";

function base(): LoopState {
  return {
    companyPaused: false,
    projects: [{ id: "p", slug: "p", paused: false, level: 0, resumedAt: null }],
    agents: [
      { id: "po", slug: "po-p", role: "product-owner", projectId: "p", paused: false },
      { id: "taller", slug: "taller", role: "taller", projectId: "p", paused: false },
      { id: "research", slug: "research", role: "research", projectId: null, paused: false },
      { id: "asis", slug: "asistente", role: "asistente", projectId: null, paused: false },
    ],
    tasks: [],
    runs: [],
    questions: [],
    ownerMessage: null,
  };
}
const ticket = (over: Partial<LTask> = {}): LTask => ({
  id: over.key ?? "T-1",
  key: "T-1",
  projectId: "p",
  kind: "ticket",
  status: "Ready",
  owner: null,
  workType: "code",
  prueba: false,
  blocked: false,
  leaseLive: false,
  personOwned: false,
  parentHeld: false,
  parentStarted: null,
  statusAt: 100,
  handedBackBy: null,
  heldByEndedRun: null,
  ciRedAt: null,
  reviewAt: null,
  ...over,
});
const run = (over: Partial<LRun> = {}): LRun => ({ id: "r1", agentId: "taller", projectId: "p", taskKey: "T-1", workKey: "task:T-1", status: "queued", trigger: "event", lane: "work", queuedAt: 150, ...over });
const rules = (s: LoopState) => desired(s).map((w) => `${w.rule}:${w.agentId}:${w.taskKey ?? "-"}`);

// PLA-I85-1: on is the default now (the wake table is gone); an unknown value is on, so a typo never stops the work.
test("PLANIA_LOOP: on unless shadow or off", () => {
  assert.equal(loopMode({}), "on");
  assert.equal(loopMode({ PLANIA_LOOP: "off" }), "off");
  assert.equal(loopMode({ PLANIA_LOOP: "nonsense" }), "on");
  assert.equal(loopMode({ PLANIA_LOOP: " Shadow " }), "shadow");
  assert.equal(loopMode({ PLANIA_LOOP: "on" }), "on");
});

test("PLA-342: a machine start failure is no turn had once a later run of the agent in the project started", () => {
  const failed = (over: Partial<LRun> = {}) => run({ id: "f1", status: "fail", machineStart: true, ...over });
  const other = (over: Partial<LRun> = {}) => run({ id: "o1", taskKey: "T-2", workKey: "task:T-2", queuedAt: 300, ...over });
  const queued = (st: LoopState) => planPass(st, 1000).runs.map((r) => r.want.taskKey);
  const stateOf = (runs: LRun[]) => {
    const s = base();
    s.tasks = [ticket()];
    markStaleStarts(runs);
    s.runs = runs;
    return s;
  };
  // Alone, the failure is the step's card: the owner's, nothing queued.
  let s = stateOf([failed()]);
  assert.deepEqual(rules(s), []);
  assert.deepEqual(queued(s), []);
  assert.deepEqual(turnOf(s, s.tasks[0]!), { turn: "owner", why: "failed" });
  // A sibling step's run started after it (running, or ended ok): the cause is gone, the step is queued again.
  for (const status of ["running", "ok"] as const) {
    s = stateOf([failed(), other({ status })]);
    assert.equal(s.runs[0]!.staleStart, true, status);
    assert.deepEqual(rules(s), ["ready-taller:taller:T-1"], status);
    assert.deepEqual(queued(s), ["T-1"], status);
    assert.notDeepEqual(turnOf(s, s.tasks[0]!), { turn: "owner", why: "failed" }, status);
  }
  // Not proof: a run that started before the failure, one only queued or starting, another agent's, another project's.
  for (const o of [other({ status: "ok", queuedAt: 100 }), other({ status: "queued" }), other({ status: "starting" }), other({ status: "fail" }), other({ status: "ok", agentId: "qa" }), other({ status: "ok", projectId: "p2" })]) {
    s = stateOf([failed(), o]);
    assert.equal(s.runs[0]!.staleStart, undefined, JSON.stringify(o));
    assert.deepEqual(queued(s), [], JSON.stringify(o));
  }
  // A failure that is not a machine cause stays the owner's whatever started since.
  s = stateOf([failed({ machineStart: false }), other({ status: "ok" })]);
  assert.deepEqual(queued(s), []);
  // The retry failed the same way after the sibling started: the owner's again.
  s = stateOf([failed(), other({ status: "ok" }), failed({ id: "f2", queuedAt: 400 })]);
  assert.deepEqual([s.runs[0]!.staleStart, s.runs[2]!.staleStart], [true, undefined]);
  assert.deepEqual(queued(s), []);
  // PLA-I108-1: each of the two rounds this rule gives is itself retried a few times in seconds (markStartRetries), so
  // the rule stops after that many failures in all: past them the step is left alone even when something starts later.
  const spent = Array.from({ length: 9 }, (_, i) => failed({ id: `f${i}`, queuedAt: 400 + i }));
  s = stateOf([...spent, other({ status: "ok", queuedAt: 600 })]);
  assert.deepEqual(s.runs.map((r) => r.staleStart), Array.from({ length: 10 }, () => undefined));
  assert.deepEqual(queued(s), []);
});

test("a Ready ticket nothing holds wants its worker; held, blocked, handed back, paused or unstarted ones do not", () => {
  const s = base();
  s.tasks = [ticket()];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
  for (const over of [{ blocked: true }, { leaseLive: true }, { personOwned: true }, { parentHeld: true }, { prueba: true }, { parentStarted: false }, { handedBackBy: "taller" }, { workType: "docs" }, { status: "Backlog" }]) {
    s.tasks = [ticket(over)];
    assert.deepEqual(rules(s), [], JSON.stringify(over));
  }
  s.tasks = [ticket({ parentStarted: true })];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
  s.tasks = [ticket()];
  s.projects[0]!.paused = true;
  assert.deepEqual(rules(s), []);
  s.projects[0]!.paused = false;
  s.companyPaused = true;
  assert.deepEqual(rules(s), []);
});

test("a run that had its turn answers the want; a crashed one or one from before does not", () => {
  const s = base();
  s.tasks = [ticket()];
  s.runs = [run({ status: "ok", queuedAt: 150 })];
  assert.deepEqual(rules(s), []);
  s.runs = [run({ status: "ok", queuedAt: 50 })];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
  s.runs = [run({ status: "fail", stopReason: "crash" })];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
  s.runs = [run({ status: "skipped", stopReason: "not_wanted" })];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
  // A blocker that landed after the run frees it again (PLA-15).
  s.tasks = [ticket({ unblockedAt: 200 })];
  s.runs = [run({ status: "ok", queuedAt: 150 })];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
});

test("the PO's Ready ticket wants the PO, and Taller once the PO scoped it as code (PLA-211)", () => {
  const s = base();
  s.tasks = [ticket({ owner: "po", workType: "docs" })];
  assert.deepEqual(rules(s), ["ready-owner:po:T-1"]);
  s.tasks = [ticket({ owner: "po", workType: "code" })];
  s.runs = [run({ agentId: "po", status: "ok", queuedAt: 50 })];
  assert.deepEqual(rules(s), ["po-scoped-code:taller:T-1"]);
});

test("held by a run that is gone, a red CI, an answer, a PO's question, a stage, a «Constrúyelo», a resume, a message", () => {
  const s = base();
  s.tasks = [ticket({ status: "In progress", heldByEndedRun: "taller" })];
  assert.deepEqual(rules(s), ["held-by-ended-run:taller:T-1"]);
  s.tasks = [ticket({ status: "In review", ciRedAt: 300 })];
  assert.deepEqual(rules(s), ["pr-feedback:taller:T-1"]);
  s.runs = [run({ status: "ok", queuedAt: 301 })];
  assert.deepEqual(rules(s), []);
  s.runs = [];
  s.tasks = [ticket({ status: "Needs owner" })];
  s.questions = [{ id: "q", projectId: "p", taskKey: "T-1", askedBy: "taller", humanOnly: false, state: "answered", askedAt: 100, answeredAt: 200 }];
  assert.deepEqual(rules(s), ["answer-waiting:taller:T-1"]);
  s.questions = [{ id: "q", projectId: "p", taskKey: "T-1", askedBy: "po", humanOnly: false, state: "open", askedAt: 100, answeredAt: null }];
  assert.deepEqual(rules(s), ["po-question:asis:T-1"]);
  s.questions[0]!.humanOnly = true;
  assert.deepEqual(rules(s), []);
  s.questions[0]!.state = "dismissed";
  assert.deepEqual(rules(s), []);
  s.questions = [];
  s.tasks = [ticket({ kind: "idea", key: "I-1", status: "Open", stage: "research", stageAt: 100 })];
  assert.deepEqual(rules(s), ["idea-stage:research:I-1"]);
  s.tasks = [ticket({ kind: "idea", key: "I-1", status: "Open", stage: "idea", origin: "owner", owner: "po", buildAskedAt: 120 })];
  assert.deepEqual(rules(s), ["build-asked:po:I-1"]);
  // PLA-I88-2: ordered in planning, the PO ran (finished the plan, moved it to Lista) and stopped: once the idea is at
  // Lista after that run, the order wants the PO again; a PO run after Lista answers it.
  s.tasks = [ticket({ kind: "idea", key: "I-1", status: "Open", stage: "ready", stageAt: 200, origin: "owner", owner: "po", buildAskedAt: 120 })];
  s.runs = [run({ agentId: "po", taskKey: "I-1", workKey: "task:I-1", status: "ok", queuedAt: 130 })];
  assert.deepEqual(rules(s), ["build-asked:po:I-1"]);
  s.runs = [run({ agentId: "po", taskKey: "I-1", workKey: "task:I-1", status: "ok", queuedAt: 210 })];
  assert.deepEqual(rules(s), []);
  s.tasks[0]!.stage = "planning";
  s.runs = [run({ agentId: "po", taskKey: "I-1", workKey: "task:I-1", status: "ok", queuedAt: 130 })];
  assert.deepEqual(rules(s), ["idea-stage:po:I-1"]);
  s.runs = [];
  s.tasks = [ticket({ kind: "idea", key: "I-1", status: "Open", stage: "idea", origin: "chartered", owner: "po" })];
  assert.deepEqual(rules(s), []);
  s.tasks = [];
  s.projects[0]!.resumedAt = 500;
  assert.deepEqual(rules(s), ["project-resumed:po:-"]);
  s.runs = [run({ agentId: "po", taskKey: "X-9", workKey: "task:X-9", status: "running", queuedAt: 501 })];
  assert.deepEqual(rules(s), []);
  s.runs = [];
  s.projects[0]!.resumedAt = null;
  s.ownerMessage = { projectId: "p", at: 600 };
  assert.deepEqual(rules(s), ["owner-message:asis:-"]);
  // Asistente works for the company: a paused project does not hold it.
  s.projects[0]!.paused = true;
  assert.deepEqual(rules(s), ["owner-message:asis:-"]);
});

test("diff: a want no active run meets is missing; a queued wake nothing wants is extra; other runs are not", () => {
  const s = base();
  s.tasks = [ticket()];
  assert.deepEqual(diff(desired(s), s.runs).map((d) => d.kind), ["missing"]);
  // Met by any active run on its slot, whatever queued it.
  for (const r of [run(), run({ status: "running", trigger: "owner" })]) assert.deepEqual(diff(desired(s), [r]), []);
  s.tasks = [ticket({ status: "Done" })];
  assert.deepEqual(diff(desired(s), [run()]).map((d) => d.kind), ["extra"]);
  // Started runs, and runs the owner or a job queued, are not the wake table's to compare.
  assert.deepEqual(diff(desired(s), [run({ status: "running" }), run({ id: "r2", trigger: "owner" }), run({ id: "r3", trigger: "cadence" })]), []);
});

test("invariants: one writer per workspace, one run per slot, nothing above its level, every open step someone's turn", () => {
  const s = base();
  s.runs = [run({ status: "running" }), run({ id: "r2", agentId: "po", status: "starting" })];
  assert.deepEqual(checkInvariants(s).map((v) => v.rule), ["one_writer"]);
  s.runs = [run(), run({ id: "r2" })];
  assert.deepEqual(checkInvariants(s).map((v) => v.rule), ["one_run_per_slot"]);
  s.runs = [];
  assert.deepEqual(
    checkInvariants(s, [
      { key: "A", by: "owner", need: 2, levelAt: 0 },
      { key: "B", by: "auto", need: 1, levelAt: 1 },
      { key: "C", by: "auto", need: 2, levelAt: 1 },
      { key: "D", by: "agent", need: 1, levelAt: 2 },
    ]).map((v) => v.detail.split(":")[0]),
    ["C", "D"],
  );
  s.tasks = [ticket()];
  assert.deepEqual(checkInvariants(s, [], { turns: true }).map((v) => v.rule), ["open_step_has_turn"]);
  s.runs = [run()];
  assert.deepEqual(checkInvariants(s, [], { turns: true }), []);
  s.runs = [];
  for (const over of [{ status: "In review" }, { status: "Needs owner" }, { blocked: true }, { handedBackBy: "taller" }, { status: "Backlog" }]) {
    s.tasks = [ticket(over)];
    assert.deepEqual(checkInvariants(s, [], { turns: true }), [], JSON.stringify(over));
  }
});

// PLA-I83-5: the rule changes of the fork's PR #20, ported with the model so the shadow week measures that loop.
test("PLA-I83-5: a company-wide PO serves the projects named in its capabilities", () => {
  const s = base();
  s.agents = s.agents.filter((a) => a.id !== "po");
  s.agents.push({ id: "po-shared", slug: "po-empresa", role: "product-owner", projectId: null, paused: false, capabilities: ["otro", "p"] });
  s.projects[0]!.resumedAt = 100;
  assert.deepEqual(rules(s), ["project-resumed:po-shared:-"]);
  s.agents[s.agents.length - 1]!.capabilities = ["otro"];
  assert.deepEqual(rules(s), []);
});

test("PLA-I83-5: an answer waiting wins the slot over the idea's stage, because questions are read first", () => {
  const s = base();
  const idea = ticket({ id: "I-1", key: "I-1", kind: "idea", status: "Open", workType: null, stage: "planning", stageAt: 100, owner: "po", origin: "owner" });
  s.tasks = [idea];
  assert.deepEqual(desired(s).map((w) => w.rule), ["idea-stage"]);
  s.questions = [{ id: "q", projectId: "p", taskKey: "I-1", askedBy: "po", humanOnly: true, state: "answered", askedAt: 90, answeredAt: 120 }];
  assert.deepEqual(desired(s).map((w) => `${w.rule}:${w.since}`), ["answer-waiting:120"]);
});

test("PLA-I83-5: a resumed project's PO already wanted on work there is not wanted a second time", () => {
  const s = base();
  s.projects[0]!.resumedAt = 100;
  assert.deepEqual(rules(s), ["project-resumed:po:-"]);
  // An owner's idea at stage idea wants the same PO: that run answers the resume too.
  s.tasks = [ticket({ id: "I-2", key: "I-2", kind: "idea", status: "Open", workType: null, stage: "idea", stageAt: 110, owner: "po", origin: "owner" })];
  assert.deepEqual(rules(s), ["idea-stage:po:I-2"]);
});

// PLA-I99-7: each claim moves a step's status time, so a run that ended holding it never answered the want that follows
// (it was queued before the claim). Only the count of no-progress turns stops the next wake.
test("PLA-I99-7: after two no-progress turns in a row by one seat the loop wants no run of it there, and the step is the owner's", () => {
  assert.equal(NO_PROGRESS_TURNS, 2);
  const s = base();
  // The run that just ended was queued before it claimed the step (statusAt 100): it does not discharge the want.
  s.runs = [run({ status: "ok", queuedAt: 90 })];
  const held = (turns: number, agentId = "taller") => ticket({ status: "In progress", heldByEndedRun: "taller", noProgress: turns ? { agentId, turns } : null });

  s.tasks = [held(0)];
  assert.deepEqual(rules(s), ["held-by-ended-run:taller:T-1"]);
  s.tasks = [held(1)];
  assert.equal(stalledBy(s.tasks[0]!), null);
  assert.deepEqual(rules(s), ["held-by-ended-run:taller:T-1"], "one no-progress turn: woken once more");
  assert.equal(turnOf(s, s.tasks[0]!), null, "an agent's turn with no run yet: the pass queues it");

  s.tasks = [held(2)];
  assert.equal(stalledBy(s.tasks[0]!), "taller");
  assert.deepEqual(rules(s), [], "two in a row: no third run");
  assert.deepEqual(planPass(s, 1_000).runs, []);
  assert.deepEqual(turnOf(s, s.tasks[0]!), { turn: "owner", why: "no_progress" });
  assert.deepEqual(checkInvariants(s, [], { turns: true }), [], "it is the owner's turn, not nobody's");
  s.tasks = [held(5)];
  assert.deepEqual(rules(s), []);

  // Another seat's stall does not stop this one.
  s.tasks = [held(2, "po")];
  assert.deepEqual(rules(s), ["held-by-ended-run:taller:T-1"]);

  // Its hold lapsed and the reaper set it Ready: still not woken, still the owner's.
  s.tasks = [ticket({ statusAt: 200, noProgress: { agentId: "taller", turns: 2 } })];
  assert.deepEqual(rules(s), []);
  assert.deepEqual(turnOf(s, s.tasks[0]!), { turn: "owner", why: "no_progress" });
  // The step changed (the count is gone): Ready again wakes its worker once.
  s.tasks = [ticket({ statusAt: 200, noProgress: null })];
  assert.deepEqual(rules(s), ["ready-taller:taller:T-1"]);
  // A PO that stalled on a code ticket it already ran on: Taller takes it (po-scoped-code), as before.
  s.runs = [run({ id: "r2", agentId: "po", status: "ok", queuedAt: 90 })];
  s.tasks = [ticket({ owner: "po", statusAt: 200, noProgress: { agentId: "po", turns: 2 } })];
  assert.deepEqual(rules(s), ["po-scoped-code:taller:T-1"]);
  s.tasks = [ticket({ owner: "po", workType: "ops", statusAt: 200, noProgress: { agentId: "po", turns: 2 } })];
  assert.deepEqual(rules(s), [], "its own kind of work: the owner's card");
});
