// PLA-I108-1: a start that fails for a cause on the machine is tried again by itself.
//   #1  one step: `git worktree add` fails, the failure leaves an event, the loop queues the step again with a wait of
//       seconds, and the retry starts once git works (the model's own rule first, then the real runner and loop);
//   #2  every step fails at its start: all of them start again with nobody touching anything;
//   #3  the tries run out: the step's turn is «failed» with its plain words (the card and its retry the screen already
//       has), and the watchdog queues it again after two minutes with nothing running, once per window (#4);
//   #5  the early skeleton's branch is the initiative's whichever step is admitted first.
// Every process is a fake child and git is a fake; no real claude, no real worktree (test/helpers.ts throwaway DB).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, inTx } from "./helpers.js";

useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const writes = await import("../src/mcp/writes.js");
const runner = await import("../src/runner/runner.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");
const { findProject } = await import("../src/mcp/queries.js");
const { projectEtapas } = await import("../src/api/etapa.js");
const { sweepTurns, resetTurnWatchForTests } = await import("../src/jobs/turns.js");
const { resetStartWatchForTests, START_RETRIED_EVENT, IDLE_GRACE_MS, START_RETRY_WINDOW_MS, idleGroup } = await import("../src/jobs/turns-starts.js");
const { START_FAILED_EVENT } = await import("../src/runner/start-retry.js");
const { loopSettled } = await import("../src/runner/loop/act.js");
const { decideOneBranch, ONE_BRANCH_EVENT } = await import("../src/runner/one-branch.js");
const { earlyBaseOf, earlyBranchOfInitiative, EARLY_EVENT } = await import("../src/runner/stack.js");
const { MACHINE_START_BACKOFF_MS, MACHINE_START_RETRIES, markStaleStarts, markStartRetries, planPass, startFailureRound, turnOf } = await import("../src/runner/loop/model.js");
const arranque = await import("../ui/src/lib/arranque.js");
type LoopState = import("../src/runner/loop/model.js").LoopState;
type LRun = import("../src/runner/loop/model.js").LRun;
type LTask = import("../src/runner/loop/model.js").LTask;

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-1-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i108-1" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  done = false;
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  exit(code: number): void {
    if (this.done) return;
    this.done = true;
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "sess-1", result: "OK", total_cost_usd: 0, modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, null));
  }
}
type Spawned = { args: string[]; cwd: string; child: FakeChild };
// Every fake child made in this file: a test that fails midway leaves none running for the next one to wait on.
const everyChild: FakeChild[] = [];
const endLeftovers = () => everyChild.forEach((c) => c.exit(0));

// The fake git refuses `worktree add` while broken is on, as a full disk or a held folder does.
function fakes() {
  const spawned: Spawned[] = [];
  const calls: string[][] = [];
  const heads = new Map<string, string>();
  const state = { broken: false };
  let pid = 60_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: wtRoot,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[], cwd: string) => {
      calls.push(args);
      if (args[0] === "worktree" && args[1] === "add") {
        if (state.broken) return { code: 128, stdout: "", stderr: "fatal: could not create work tree dir: No space left on device" };
        const target = args.find((a) => a.startsWith(wtRoot))!;
        mkdirSync(target, { recursive: true });
        const b = args.indexOf("-b");
        heads.set(target, b >= 0 ? args[b + 1]! : args[args.length - 1]!);
      }
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: `${heads.get(cwd) ?? "jl/other"}\n`, stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: (_command: string, args: string[], options: { cwd: string }) => {
      pid += 1;
      const child = new FakeChild(pid);
      everyChild.push(child);
      spawned.push({ args, cwd: options.cwd, child });
      return child;
    },
    kill: () => undefined,
    reportTokens: async (_db: unknown, input: unknown) => input,
    probeUsage: async () => null,
  };
  return { deps, spawned, calls, state };
}
type Fakes = ReturnType<typeof fakes>;

const adds = (calls: string[][]) => calls.filter((a) => a[0] === "worktree" && a[1] === "add");
const projectId = async (slug: string) => (await raw.query(`select id from projects where slug = $1`, [slug])).rows[0].id as string;
const ticket = async (key: string) => {
  await writes.createTask(db, { project: "micasa", key, title: `Paso ${key}`, scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  await loopSettled();
};
const runsOf = async (key: string) => (await raw.query(`select id, status, summary, trigger, not_before, queued_at from agent_runs where task_key = $1 order by queued_at, id`, [key])).rows as { id: string; status: string; summary: string; trigger: string; not_before: Date | null; queued_at: Date }[];
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Record<string, any>);
const drain = (f: Fakes, at = new Date()) => runner.drainQueue(db, at, f.deps as never);
// Past any wait a retry may carry.
const later = (ms = 90_000) => new Date(Date.now() + ms);
async function endAll(f: Fakes): Promise<void> {
  for (const s of f.spawned) s.child.exit(0);
  await runner.waitForAllRuns();
  await loopSettled();
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  await raw.query(`update agents set heartbeat_minutes = null, adapter = 'none', adapter_config = '{}'::jsonb`);
  await raw.query(`update agents set adapter = 'claude_code' where slug in ('taller')`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
  await raw.query(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $1::text), 'github', jsonb_build_object('repo', 'acme/tienda')) where slug = 'micasa'`, [repo]);
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the beta', 'first users')`, [await projectId("micasa")]);
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', '{"agent":"test","session_id":"s"}')`, [await projectId("micasa")]);
});

beforeEach(async () => {
  endLeftovers();
  await runner.waitForAllRuns();
  await loopSettled();
  runner.resetRunnerForTests();
  resetTurnWatchForTests();
  resetStartWatchForTests();
  // Earlier tests' steps are closed, so the loop wants nothing of them.
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and project_id = $1`, [await projectId("micasa")]);
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from agent_sessions`);
  await raw.query(`delete from heartbeat_runs`);
  await raw.query(`delete from run_locks`);
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 3, cooldown_minutes = 0, plan_guard_pct = 70, guard_override = false, reserve_tokens = 1000`);
  await raw.query(`delete from plan_readings`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, 19, now() + interval '3 hours')`);
});

after(async () => {
  endLeftovers();
  await runner.waitForAllRuns();
  await loopSettled();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- The rule, on the loop's model.

function base(): LoopState {
  return {
    companyPaused: false,
    projects: [{ id: "p", slug: "p", paused: false, level: 0, resumedAt: null }],
    agents: [{ id: "taller", slug: "taller", role: "taller", projectId: "p", paused: false }],
    tasks: [],
    runs: [],
    questions: [],
    ownerMessage: null,
  };
}
const lticket = (over: Partial<LTask> = {}): LTask => ({ id: "T-1", key: "T-1", projectId: "p", kind: "ticket", status: "Ready", owner: null, workType: "code", prueba: false, blocked: false, leaseLive: false, personOwned: false, parentHeld: false, parentStarted: null, statusAt: 100, handedBackBy: null, heldByEndedRun: null, ciRedAt: null, reviewAt: null, ...over });
const failed = (n: number, over: Partial<LRun> = {}): LRun => ({ id: `f${n}`, agentId: "taller", projectId: "p", taskKey: "T-1", workKey: "task:T-1", status: "fail", trigger: "event", lane: "work", queuedAt: 150 + n * 10, machineStart: true, ...over });
function stateOf(runs: LRun[]): LoopState {
  const s = base();
  s.tasks = [lticket()];
  markStaleStarts(runs);
  markStartRetries(runs);
  s.runs = runs;
  return s;
}

test("PLA-I108-1 #1 (model): a machine start failure is no turn had; the step is queued again after seconds, then a minute, a few times", () => {
  const NOW = 10_000;
  assert.equal(MACHINE_START_RETRIES, 3);
  assert.deepEqual([...MACHINE_START_BACKOFF_MS], [5_000, 20_000, 60_000], "seconds, then a minute");
  for (let n = 1; n <= MACHINE_START_RETRIES; n++) {
    const s = stateOf(Array.from({ length: n }, (_, i) => failed(i + 1)));
    assert.ok(s.runs.every((r) => r.startRetry), `${n} failure(s): still being retried`);
    const plan = planPass(s, NOW).runs;
    assert.deepEqual(plan.map((r) => [r.want.taskKey, r.want.rule, r.want.notBefore]), [["T-1", "ready-taller", NOW + MACHINE_START_BACKOFF_MS[n - 1]!]], `retry ${n}`);
    assert.equal(turnOf(s, s.tasks[0]!), null, "not the owner's while it is retried");
  }
  // The tries ran out: the newest failure is the step's turn, the owner's card.
  const out = stateOf([failed(1), failed(2), failed(3), failed(4)]);
  assert.ok(out.runs.every((r) => !r.startRetry));
  assert.deepEqual(planPass(out, NOW).runs, []);
  assert.deepEqual(turnOf(out, out.tasks[0]!), { turn: "owner", why: "failed" });
  // The owner's own retry starts a new round.
  const again = stateOf([failed(1), failed(2), failed(3), failed(4), failed(5, { trigger: "owner" })]);
  assert.deepEqual(again.runs.map((r) => !!r.startRetry), [false, false, false, false, true]);
  assert.deepEqual(again.runs.map((r) => !!r.staleStart), [true, true, true, true, false], "the round that ran out no longer answers the want");
  assert.deepEqual(planPass(again, NOW).runs.map((r) => r.want.notBefore), [NOW + 5_000]);
  // A retry already queued meets the want: nothing more is queued behind it.
  const waiting = stateOf([failed(1), { ...failed(2), status: "queued", machineStart: undefined }]);
  assert.deepEqual(planPass(waiting, NOW).runs, []);
  // A failure that is not the machine's stays the step's turn at once.
  const setup = stateOf([failed(1, { machineStart: false })]);
  assert.deepEqual(planPass(setup, NOW).runs, []);
  assert.deepEqual(turnOf(setup, setup.tasks[0]!), { turn: "owner", why: "failed" });
  // The round is the newest failures in a row: an ended run between them starts the count again.
  assert.equal(startFailureRound([failed(1), failed(2), { ...failed(3), status: "ok", machineStart: undefined }, failed(4)]).length, 1);
});

test("PLA-I108-1 #1: the real runner: the failed start leaves an event and a queued retry seconds away, and the retry starts", async () => {
  await ticket("MIC-801");
  const f = fakes();
  f.state.broken = true;
  assert.equal((await runsOf("MIC-801")).map((r) => r.status).join(), "queued", "the loop queued the step's run");
  const t0 = Date.now();
  await drain(f);
  const rows = await runsOf("MIC-801");
  assert.deepEqual(rows.map((r) => [r.status, r.status === "fail" ? r.summary : null]), [["fail", "fail: worktree add"], ["queued", null]], "the failure, then its retry, with nobody asking");
  const wait = rows[1]!.not_before!.getTime() - t0;
  assert.ok(wait >= 4_000 && wait <= 15_000, `the retry waits seconds, not minutes (${wait} ms)`);
  assert.equal(rows[1]!.trigger, "event");
  const ev = await eventsOf("MIC-801", START_FAILED_EVENT);
  assert.equal(ev.length, 1, "the failed start is an event now");
  assert.deepEqual({ run_id: ev[0]!.run_id, reason: ev[0]!.reason, machine: ev[0]!.machine, attempt: ev[0]!.attempt, retry: ev[0]!.retry, retry_in_ms: ev[0]!.retry_in_ms }, { run_id: rows[0]!.id, reason: "worktree add", machine: true, attempt: 1, retry: true, retry_in_ms: 5_000 });
  assert.equal(f.spawned.length, 0);
  // Before its wait ends admission leaves it; once the cause is gone and the wait is over, it starts.
  f.state.broken = false;
  await drain(f);
  assert.equal(f.spawned.length, 0, "not before its not_before");
  await drain(f, later());
  assert.equal(f.spawned.length, 1, "the retry started by itself");
  assert.equal(f.spawned[0]!.cwd, path.join(wtRoot, "micasa", "MIC-801"));
  assert.equal(adds(f.calls).length, 2, "worktree add was tried again");
  await endAll(f);
});

test("PLA-I108-1 #2: every step fails at its start; all of them start again with nobody touching anything", async () => {
  await ticket("MIC-811");
  await ticket("MIC-812");
  const f = fakes();
  f.state.broken = true;
  await drain(f);
  for (const key of ["MIC-811", "MIC-812"]) {
    assert.deepEqual((await runsOf(key)).map((r) => r.status), ["fail", "queued"], `${key}: failed, and queued again by the loop`);
  }
  assert.equal(f.spawned.length, 0, "nothing started");
  // A second round fails too (the cause is still there): still nobody's card, still queued again, with a longer wait.
  await drain(f, later());
  for (const key of ["MIC-811", "MIC-812"]) {
    const rows = await runsOf(key);
    assert.deepEqual(rows.map((r) => r.status), ["fail", "fail", "queued"], key);
    assert.equal((await eventsOf(key, START_FAILED_EVENT)).at(-1)!.retry_in_ms, 20_000);
  }
  const p = await findProject(db, "micasa");
  const turns = (await projectEtapas(db, p, new Date())).byTicket;
  assert.deepEqual(["MIC-811", "MIC-812"].map((k) => turns.get(k)!.turn?.turn), ["agent_queued", "agent_queued"], "the screen shows them waiting to start, not failed");
  // The cause goes away: both start, in their own folders. No owner action, no wake from outside.
  f.state.broken = false;
  await drain(f, later());
  assert.deepEqual(f.spawned.map((s) => path.basename(s.cwd)).sort(), ["MIC-811", "MIC-812"]);
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs where trigger <> 'event'`)).rows[0].n, 0, "every run was the loop's own");
  await endAll(f);
});

test("PLA-I108-1 #3 #4: the tries run out: the step is the owner's with plain words, and the watchdog queues it again after two idle minutes", async () => {
  await ticket("MIC-821");
  const f = fakes();
  f.state.broken = true;
  await drain(f);
  for (let i = 0; i < MACHINE_START_RETRIES; i++) await drain(f, later());
  const rows = await runsOf("MIC-821");
  assert.deepEqual(rows.map((r) => r.status), ["fail", "fail", "fail", "fail"], "one start and three retries, then nothing queued");
  const ev = await eventsOf("MIC-821", START_FAILED_EVENT);
  assert.deepEqual(ev.map((e) => [e.attempt, e.retry]), [[1, true], [2, true], [3, true], [4, false]]);
  await drain(f, later());
  assert.equal((await runsOf("MIC-821")).length, 4, "no fifth run by itself");
  // The step's turn is «failed»: the card the screen already shows under «Te toca», with its retry.
  const p = await findProject(db, "micasa");
  const row = (await projectEtapas(db, p, new Date())).byTicket.get("MIC-821")!;
  assert.equal(row.turn?.turn, "failed");
  assert.equal(row.arranque?.summary, "fail: worktree add");
  assert.equal(arranque.arranqueLine(row.arranque!.summary), "No pudo arrancar: no pudo crear la carpeta de trabajo. Revisa el repositorio en la máquina (espacio en disco, carpetas que ya existen) y vuelve a intentarlo.");
  assert.deepEqual(idleGroup([row]), { failed: [row], queued: false });

  // The watchdog: seen idle, nothing for two minutes, then one retry; none again inside the window.
  const t = Date.now();
  assert.equal((await sweepTurns(db, new Date(t), ON)).retried, undefined, "first seen");
  assert.equal((await sweepTurns(db, new Date(t + IDLE_GRACE_MS - 1_000), ON)).retried, undefined, "not two minutes yet");
  assert.equal((await runsOf("MIC-821")).length, 4);
  const swept = await sweepTurns(db, new Date(t + IDLE_GRACE_MS + 1_000), ON);
  assert.equal(swept.retried, 1, "detected and queued again");
  assert.equal(swept.cards, 0, "no card, no notification");
  const after_ = await runsOf("MIC-821");
  assert.deepEqual(after_.map((r) => r.status), ["fail", "fail", "fail", "fail", "queued"]);
  const retried = await eventsOf("MIC-821", START_RETRIED_EVENT);
  assert.equal(retried.length, 1);
  assert.equal(retried[0]!.run_id, after_[4]!.id);
  assert.equal((await raw.query(`select count(*)::int as n from questions`)).rows[0].n, 0, "nothing was asked of the owner");
  // It fails again: no quick round behind the watchdog's retry, and no second retry inside the window.
  await drain(f, later());
  assert.deepEqual((await runsOf("MIC-821")).map((r) => r.status), ["fail", "fail", "fail", "fail", "fail"]);
  resetStartWatchForTests();
  await sweepTurns(db, new Date(t + 4 * 60_000), ON);
  assert.equal((await sweepTurns(db, new Date(t + 7 * 60_000), ON)).retried, undefined, "once per window");
  // After the window, with the cause gone, the next retry starts the work.
  f.state.broken = false;
  const t2 = t + START_RETRY_WINDOW_MS + 8 * 60_000;
  resetStartWatchForTests();
  await sweepTurns(db, new Date(t2), ON);
  assert.equal((await sweepTurns(db, new Date(t2 + IDLE_GRACE_MS + 1_000), ON)).retried, 1);
  await drain(f, new Date(t2 + IDLE_GRACE_MS + 2_000));
  assert.equal(f.spawned.length, 1, "the work started again");
  await endAll(f);
});

// ---- #5: the skeleton's branch is the initiative's, whichever step starts first.

async function skeletonInitiative(n: number, opts: { planChanged?: boolean } = {}): Promise<{ ini: string; idea: string; branch: string; steps: string[] }> {
  const pid = await projectId("micasa");
  const ini = `MIC-I${n}`;
  const idea = `MIC-IDEA${n}`;
  const branch = `plania/mic-idea${n}`;
  await writes.createTask(db, { project: "micasa", key: ini, kind: "initiative", title: `Iniciativa ${ini}`, scope: "s" } as never, ctx);
  await raw.query(`update tasks set status = 'Active', base_branch = null where key = $1`, [ini]);
  const ideaId = (await raw.query(`insert into tasks (project_id, kind, key, title, status, stage, promoted_to) values ($1, 'idea', $2, 'Idea', 'Open', 'ready', $3) returning id`, [pid, idea, ini])).rows[0].id as string;
  const ev = (type: string, payload: Record<string, unknown>) => raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, $4, '{"agent":"plania","session_id":"t"}', $5)`, [pid, ideaId, idea, type, JSON.stringify(payload)]);
  await ev("stage.delivered", { stage: "planning", doc_version: 1 });
  await ev(EARLY_EVENT, { doc_version: 1, branch });
  if (opts.planChanged) await ev("stage.delivered", { stage: "planning", doc_version: 2 });
  const steps: string[] = [];
  // Backlog, so nothing is queued for them until the test asks.
  for (let i = 1; i <= 2; i++) {
    await writes.createTask(db, { project: "micasa", key: `${ini}-${i}`, parent_key: ini, phase: i, title: `Paso ${i}`, scope: "s", checks: ["c"], status: "Backlog" } as never, ctx);
    steps.push(`${ini}-${i}`);
  }
  await loopSettled();
  return { ini, idea, branch, steps };
}
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;

test("PLA-I108-1 #5: the skeleton's branch becomes the initiative's when step 2 is admitted before step 1", async () => {
  const s = await skeletonInitiative(851);
  const pid = await projectId("micasa");
  // The old read: only a phase-1 step saw the skeleton.
  assert.deepEqual(await earlyBaseOf(db, await idOf(s.steps[0]!)), { idea: s.idea, branch: s.branch });
  assert.equal(await earlyBaseOf(db, await idOf(s.steps[1]!)), null);
  assert.equal((await earlyBranchOfInitiative(db, { projectId: pid, key: s.ini }))?.branch, s.branch);
  // Admission's decision, taken for step 2 first.
  const step2 = await idOf(s.steps[1]!);
  const decided = await inTx((tx) => decideOneBranch(tx as never, step2, "plania/<clave>"));
  assert.equal(decided?.branch, s.branch, "the initiative builds on the branch that holds the skeleton");
  const ini = (await raw.query(`select id, branch from tasks where key = $1`, [s.ini])).rows[0];
  assert.equal(ini.branch, s.branch);
  const marks = (await raw.query(`select payload from events where task_id = $1 and type = $2`, [ini.id, ONE_BRANCH_EVENT])).rows;
  assert.equal(marks.length, 1);
  assert.deepEqual({ branch: marks[0].payload.branch, from: marks[0].payload.from }, { branch: s.branch, from: s.branch });
  // Step 1, admitted after it, finds the same place.
  const step1 = await idOf(s.steps[0]!);
  const again = await inTx((tx) => decideOneBranch(tx as never, step1, "plania/<clave>"));
  assert.equal(again?.branch, s.branch);
});

test("PLA-I108-1 #5: through the runner: step 2 started first works on the skeleton's branch, cut from it", async () => {
  const s = await skeletonInitiative(852);
  await raw.query(`update tasks set status = 'Ready', status_changed_at = now() where key = $1`, [s.steps[1]]);
  const f = fakes();
  const woke = await wakeAgent(db, { agent: "taller", taskKey: s.steps[1]!, now: new Date() }, { runner: f.deps as never });
  try {
    assert.equal(woke.run?.status, "running", JSON.stringify(woke));
    assert.equal(f.spawned[0]!.cwd, path.join(wtRoot, "micasa", s.ini));
    assert.deepEqual(adds(f.calls).map((a) => a.slice(-3)), [["-b", s.branch, `origin/${s.branch}`]], "the folder is cut from the skeleton's branch, not from the start branch");
  } finally {
    await endAll(f);
  }
});

test("PLA-I108-1 #5: a skeleton built for an older plan is not taken, whichever step asks", async () => {
  const s = await skeletonInitiative(853, { planChanged: true });
  const pid = await projectId("micasa");
  assert.equal(await earlyBranchOfInitiative(db, { projectId: pid, key: s.ini }), null);
  const decided = await inTx(async (tx) => decideOneBranch(tx as never, await idOf(s.steps[1]!), "plania/<clave>"));
  assert.equal(decided?.branch, "plania/mic-i853", "the initiative gets its own branch");
});
