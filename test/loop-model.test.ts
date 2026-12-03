// PLA-I3-4: the loop's pure rules: desired (each state condition that replaces a wake rule), diff and the invariants.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInvariants, desired, diff, loopMode, type LoopState, type LRun, type LTask } from "../src/runner/loop/model.js";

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

// PLA-I3-5: on is the default now (the wake table is gone); an unknown value is on, so a typo never stops the work.
test("PLANIA_LOOP: on unless shadow or off", () => {
  assert.equal(loopMode({}), "on");
  assert.equal(loopMode({ PLANIA_LOOP: "off" }), "off");
  assert.equal(loopMode({ PLANIA_LOOP: "nonsense" }), "on");
  assert.equal(loopMode({ PLANIA_LOOP: " Shadow " }), "shadow");
  assert.equal(loopMode({ PLANIA_LOOP: "on" }), "on");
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
