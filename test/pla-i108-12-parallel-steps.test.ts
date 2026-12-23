// PLA-I108-12 (ADR 0024): the steps of an initiative on one branch that do not depend on each other are built at the
// same time. Admission's side: every process is a fake child and git is a fake (the join onto the initiative's branch
// is tested in a real git repository in pla-i108-12-integration.test.ts). Throwaway DB.
//   #1  two steps with no dependency between them run at the same time, each in a folder and on a branch of its own;
//   #4  a step that waits on another stays behind it, and the last step, with nobody beside it, builds in the
//       initiative's folder;
//   #5  never more builders than the lanes the machine allows; with one lane everything is as before the rule;
//   #7  a project turns it off (settings.velocidad.pasos_a_la_vez).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, inTx } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const writes = await import("../src/mcp/writes.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");
const runner = await import("../src/runner/runner.js");
const { ONE_BRANCH_EVENT, STEP_COMMITS_EVENT } = await import("../src/runner/one-branch.js");
const { placeDecision, dependent, STEP_PLACE_EVENT, stepBranchOf, stepFolderOf } = await import("../src/runner/parallel-steps.js");
const { builderRoom } = await import("../src/runner/admission.js");
const { velocidadOf, checkVelocidad } = await import("../src/runner/velocidad.js");
const { promoteChained } = await import("../src/mcp/blockers.js");
const { runHistory } = await import("../src/runner/loop/sim.js");

type Db = ReturnType<typeof makeDb>["db"];
type Json = Record<string, any>;
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-12-adm-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i108-12" } };
const heavyBefore = process.env.PLANIA_HEAVY_SLOTS;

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
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: `sess-${this.pid}`, result: "OK", total_cost_usd: 0, modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, null));
  }
}
type Spawned = { args: string[]; cwd: string; child: FakeChild };

function fakes() {
  const spawned: Spawned[] = [];
  const calls: string[][] = [];
  const heads = new Map<string, string>();
  let pid = 60_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: wtRoot,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[], cwd: string) => {
      calls.push(args);
      if (args[0] === "worktree" && args[1] === "add") {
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
      spawned.push({ args, cwd: options.cwd, child });
      return child;
    },
    kill: () => undefined,
    reportTokens: async (_db: unknown, input: unknown) => input,
    probeUsage: async () => null,
  };
  return { deps, spawned, calls };
}

const wake = (deps: unknown, taskKey: string) => wakeAgent(db, { agent: "taller", taskKey, now: new Date() }, { runner: deps as never });
const adds = (calls: string[][]) => calls.filter((a) => a[0] === "worktree" && a[1] === "add");
const promptOf = (s: Spawned) => s.args[s.args.indexOf("-p") + 1] ?? s.args.join(" ");
const projectId = async () => (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id as string;
const runOf = async (key: string) => (await raw.query(`select status, held_code, held_detail, worktree_path from agent_runs where task_key = $1 order by queued_at desc limit 1`, [key])).rows[0] as Json | undefined;
const placesOf = async (key: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, STEP_PLACE_EVENT])).rows.map((r) => r.payload as Json);
/** Waits until the step's newest run is over (other runs may still be live, so not waitForAllRuns). */
async function runEnded(key: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (!["starting", "running"].includes((await runOf(key))?.status)) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`${key}: its run never ended`);
}
const folderOf = (...parts: string[]) => path.join(wtRoot, "micasa", ...parts);

/** An initiative on one branch whose step 1 (the skeleton) is delivered and whose pull request is open; steps 2..n are
 *  Ready and wait on what `waits` says (default: the skeleton only). */
async function initiative(key: string, n: number, waits: Record<number, number[]> = {}): Promise<void> {
  await writes.createTask(db, { project: "micasa", key, kind: "initiative", title: `Iniciativa ${key}`, scope: "s" } as never, ctx);
  await raw.query(`update tasks set status = 'Active', base_branch = null, branch = $2, pr_url = $3 where key = $1`, [key, `plania/${key.toLowerCase()}`, `https://github.com/acme/tienda/pull/${key.slice(-3)}`]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"runner"}'::jsonb, $3::jsonb from tasks where key = $1`, [key, ONE_BRANCH_EVENT, JSON.stringify({ branch: `plania/${key.toLowerCase()}` })]);
  for (let i = 1; i <= n; i++) {
    const after = i === 1 ? [] : (waits[i] ?? [1]).map((x) => `${key}-${x}`);
    await writes.createTask(db, { project: "micasa", key: `${key}-${i}`, parent_key: key, phase: i, title: `Paso ${i}`, scope: "s", checks: ["c"], status: i === 1 || after.every((k) => k === `${key}-1`) ? "Ready" : "Backlog", blocked_by: after } as never, ctx);
  }
  await delivered(`${key}-1`, "1".repeat(40));
}
async function delivered(key: string, to: string): Promise<void> {
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), owner = null, lease_until = null where key = $1`, [key]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"taller","session_id":"s"}'::jsonb, $3::jsonb from tasks where key = $1`, [key, STEP_COMMITS_EVENT, JSON.stringify({ from: null, to, branch: "b" })]);
}
async function endAll(f: ReturnType<typeof fakes>): Promise<void> {
  for (const s of f.spawned) s.child.exit(0);
  await runner.waitForAllRuns();
}
// Caps set by hand (Motores) by default, so these tests do not depend on this machine's memory; null: none, the lanes
// decide. The builder seat of this fixture is the company's, whose own cap is its max_parallel.
const settings = async (velocidad: Json, runnerCaps: Json | null = { max_concurrent: 3, max_per_agent: 3 }) => {
  await raw.query(`update agents set max_parallel = $1 where slug = 'taller'`, [runnerCaps ? 3 : null]);
  await raw.query(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $1::text), 'github', jsonb_build_object('repo', 'acme/tienda'), 'velocidad', $2::jsonb) || $3::jsonb where slug = 'micasa'`, [repo, JSON.stringify(velocidad), JSON.stringify(runnerCaps ? { runner: runnerCaps } : {})]);
};

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  await raw.query(`update agents set heartbeat_minutes = null, adapter = 'none', adapter_config = '{}'::jsonb`);
  await raw.query(`update agents set adapter = 'claude_code' where slug in ('taller')`);
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the beta', 'first users')`, [await projectId()]);
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', '{"agent":"test","session_id":"s"}')`, [await projectId()]);
});
beforeEach(async () => {
  await runner.waitForAllRuns();
  runner.resetRunnerForTests();
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from agent_sessions`);
  await raw.query(`delete from heartbeat_runs`);
  await raw.query(`delete from run_locks`);
  await raw.query(`update projects set runs_paused = false where slug = 'micasa'`);
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 3, cooldown_minutes = 0, plan_guard_pct = 70, guard_override = false, reserve_tokens = 1000`);
  await raw.query(`delete from plan_readings`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, 19, now() + interval '3 hours')`);
  await settings({});
  delete process.env.PLANIA_HEAVY_SLOTS;
});
after(async () => {
  if (heavyBefore === undefined) delete process.env.PLANIA_HEAVY_SLOTS;
  else process.env.PLANIA_HEAVY_SLOTS = heavyBefore;
  await runner.waitForAllRuns();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

const step = (id: string, status: string, blockers: string[] = [], marker: "own" | "ini" | null = null, pending = false) => ({ id, status, blockers, marker, pending });

test("PLA-I108-12: where a step works, from the facts", () => {
  const base = { setting: true, room: 2, ready: true, self: "b" };
  const sk = step("s", "In review");
  // Two steps that wait on the skeleton only, both Ready: each gets a folder of its own.
  assert.deepEqual(placeDecision({ ...base, steps: [sk, step("a", "Ready", ["s"]), step("b", "Ready", ["s"])] }), { own: true, hold: false, why: "parallel" });
  // #4: the only sibling being built is one it depends on (or that depends on it): the initiative's folder, in order.
  assert.equal(placeDecision({ ...base, steps: [sk, step("a", "In review", ["s"], "ini"), step("b", "Ready", ["a"]), step("c", "Backlog", ["b"])] }).own, false);
  assert.equal(dependent([step("a", "x"), step("b", "x", ["a"]), step("c", "x", ["b"])], "c", "a"), true, "through a chain");
  assert.equal(dependent([step("a", "x", ["s"]), step("b", "x", ["s"]), step("s", "x")], "a", "b"), false, "a shared blocker is not a dependency between them");
  // A sibling that is Ready but still waits on an undelivered step could not start now: nothing to build beside.
  assert.equal(placeDecision({ ...base, steps: [sk, step("a", "Ready", ["x"]), step("x", "Backlog", ["s"]), step("b", "Ready", ["s"])] }).why, "alone");
  // #5: one lane, or #7 the setting off: as before the rule.
  assert.deepEqual(placeDecision({ ...base, room: 1, steps: [sk, step("a", "Ready", ["s"]), step("b", "Ready", ["s"])] }), { own: false, hold: false, why: "one_lane" });
  assert.deepEqual(placeDecision({ ...base, setting: false, steps: [sk, step("a", "Ready", ["s"]), step("b", "Ready", ["s"])] }), { own: false, hold: false, why: "off" });
  // No pull request yet (nothing delivered): the first steps go one at a time, as before.
  assert.equal(placeDecision({ ...base, ready: false, steps: [step("a", "Ready"), step("b", "Ready")] }).why, "no_pull_request");
  // Somebody's unfinished work is in the initiative's folder: no folders of their own are given out.
  assert.equal(placeDecision({ ...base, steps: [sk, step("a", "In progress", ["s"], "ini", true), step("b", "Ready", ["s"])] }).why, "folder_busy");
  assert.equal(placeDecision({ ...base, steps: [sk, step("a", "In progress", ["s"], null), step("b", "Ready", ["s"])] }).why, "folder_busy", "a step started before the rule");
  // A step keeps the place it started in until it delivers; then it is decided again.
  assert.deepEqual(placeDecision({ ...base, setting: false, steps: [sk, step("b", "Ready", ["s"], "own", true)] }), { own: true, hold: false, why: "kept" });
  assert.deepEqual(placeDecision({ ...base, steps: [sk, step("a", "Ready", ["s"]), step("b", "Ready", ["s"], "ini", true)] }), { own: false, hold: false, why: "kept" });
  assert.equal(placeDecision({ ...base, steps: [sk, step("a", "In review", ["s"], "own"), step("b", "Ready", ["s"], "own", false)] }).why, "alone", "delivered and sent back with nobody beside it: the initiative's folder");
  // A step that takes the initiative's folder waits while a sibling's work in a folder of its own is still to be joined.
  assert.deepEqual(placeDecision({ ...base, setting: false, steps: [sk, step("a", "In progress", ["s"], "own", true), step("b", "Ready", ["s"])] }), { own: false, hold: true, why: "off" });
  // With the rule on, the same step gets a folder of its own instead of waiting, even behind the sibling it waits on.
  assert.deepEqual(placeDecision({ ...base, steps: [sk, step("a", "In progress", ["b"], "own", true), step("b", "Ready", ["s"], "ini", false)] }), { own: true, hold: false, why: "parallel" });
});

test("PLA-I108-12 #5: the room for builders is the lanes the machine allows; the setting is on by default and checked", () => {
  const seat = { maxParallel: null, projectId: "p" };
  assert.equal(builderRoom({}, seat, 3, 1), 1, "one heavy slot (8 GB): one lane, whatever carriles says");
  assert.equal(builderRoom({ velocidad: { carriles: 4 } }, seat, 3, 1), 1);
  assert.equal(builderRoom({}, seat, 3, 4), 2, "carriles 2 by default");
  assert.equal(builderRoom({ velocidad: { carriles: 4 } }, seat, 3, 4), 3, "never above the company's ceiling");
  assert.equal(builderRoom({ velocidad: { carriles: 4 } }, { maxParallel: 1, projectId: "p" }, 3, 4), 1, "nor above the seat's own cap");
  assert.equal(builderRoom({ runner: { max_concurrent: 2, max_per_agent: 2 } }, seat, 3, 1), 2, "caps the owner set by hand win, as in admission");
  assert.equal(velocidadOf({}).pasos_a_la_vez, true);
  assert.equal(velocidadOf({ velocidad: { pasos_a_la_vez: false } }).pasos_a_la_vez, false);
  checkVelocidad({ pasos_a_la_vez: false });
  assert.throws(() => checkVelocidad({ pasos_a_la_vez: "no" }));
  assert.equal(stepBranchOf("plania/tnd-i1", "TND-I1-2"), "plania/tnd-i1--tnd-i1-2");
  assert.equal(stepFolderOf("TND-I1", "TND-I1-2"), "TND-I1--TND-I1-2");
});

test("PLA-I108-12 #1: two steps with no dependency between them are built at the same time, each in a folder and on a branch of its own", async () => {
  await initiative("MIC-I201", 3);
  const f = fakes();
  try {
    const two = await wake(f.deps, "MIC-I201-2");
    const three = await wake(f.deps, "MIC-I201-3");
    assert.equal(two.run?.status, "running", JSON.stringify(two));
    assert.equal(three.run?.status, "running", `the second step does not wait for the first: ${JSON.stringify(three)}`);
    assert.equal(f.spawned.length, 2);
    assert.deepEqual(f.spawned.map((s) => s.child.done), [false, false], "both builders are live at once");
    assert.deepEqual(f.spawned.map((s) => s.cwd), [folderOf("MIC-I201--MIC-I201-2"), folderOf("MIC-I201--MIC-I201-3")]);
    assert.deepEqual(adds(f.calls).map((a) => a.slice(-3)), [
      ["-b", "plania/mic-i201--mic-i201-2", "origin/plania/mic-i201"],
      ["-b", "plania/mic-i201--mic-i201-3", "origin/plania/mic-i201"],
    ], "each branch is cut from the initiative's branch");
    assert.deepEqual((await raw.query(`select lock_key from run_locks where lock_key like 'branch:%' order by lock_key`)).rows.map((r) => r.lock_key.split(":").pop()), ["plania/mic-i201--mic-i201-2", "plania/mic-i201--mic-i201-3"]);
    for (const [i, key] of ["MIC-I201-2", "MIC-I201-3"].entries()) {
      assert.deepEqual((await placesOf(key)).map((p) => [p.own, p.branch, p.folder, p.why]), [[true, `plania/mic-i201--${key.toLowerCase()}`, `MIC-I201--${key}`, "parallel"]]);
      const prompt = promptOf(f.spawned[i]!);
      assert.match(prompt, new RegExp(`a folder and a branch of its own: plania/mic-i201--${key.toLowerCase()}`));
      assert.match(prompt, /finish joins your commits onto plania\/mic-i201 itself/);
      assert.match(prompt, /STEP_NOT_INTEGRATED/);
      assert.doesNotMatch(prompt, /in this one folder, with every step of it as commits/);
    }
    await endAll(f);
    // Each had a session of its own; neither became the initiative's shared session (that one lives in its folder).
    assert.equal((await raw.query(`select count(*)::int as n from agent_sessions where work_key = 'session:MIC-I201'`)).rows[0].n, 0);
    assert.equal((await raw.query(`select count(distinct claude_session_id)::int as n from agent_runs where task_key like 'MIC-I201-%'`)).rows[0].n, 2);
  } finally {
    await endAll(f);
  }
});

test("PLA-I108-12 #4: a step that waits on a sibling starts only after it is delivered; the last step, with nobody beside it, builds in the initiative's folder", async () => {
  // 2 and 3 wait on the skeleton; 4 waits on 2.
  await initiative("MIC-I202", 4, { 4: [2] });
  const f = fakes();
  try {
    await wake(f.deps, "MIC-I202-2");
    await wake(f.deps, "MIC-I202-3");
    assert.equal(f.spawned.length, 2);
    // Step 4 stays behind step 2: it is not Ready, and a wake for it starts nothing.
    await inTx(async (tx) => promoteChained(tx as never, (async () => undefined) as never, await projectId()));
    assert.equal((await raw.query(`select status from tasks where key = 'MIC-I202-4'`)).rows[0].status, "Backlog");
    await assert.rejects(() => wake(f.deps, "MIC-I202-4"), /INVALID_FILTER/);
    assert.equal(f.spawned.length, 2, "nothing started for the step that waits");
    // Step 2 is delivered (its join is finish's, tested in real git): step 4 goes Ready by itself and starts, beside
    // step 3, which it does not depend on, in a folder of its own cut from the initiative's branch.
    f.spawned[0]!.child.exit(0);
    await runEnded("MIC-I202-2");
    await delivered("MIC-I202-2", "2".repeat(40));
    const { writeTx } = await import("../src/mcp/tx.js");
    await writeTx(db, { id: await projectId(), slug: "micasa" }, ctx as never, async (tx, emit) => {
      await promoteChained(tx, emit, await projectId());
    });
    assert.equal((await raw.query(`select status from tasks where key = 'MIC-I202-4'`)).rows[0].status, "Ready");
    await wake(f.deps, "MIC-I202-4");
    await runner.drainQueue(db, new Date(), f.deps as never);
    const four = f.spawned.find((s) => s.cwd === folderOf("MIC-I202--MIC-I202-4"));
    assert.ok(four, `step 4 runs in its own folder: ${JSON.stringify(f.spawned.map((s) => s.cwd))}`);
    assert.deepEqual(adds(f.calls).at(-1)!.slice(-3), ["-b", "plania/mic-i202--mic-i202-4", "origin/plania/mic-i202"]);
    // Everything delivered but step 2, sent back: nobody is built beside it, so it works in the initiative's folder, on
    // the initiative's branch, as before the rule.
    await endAll(f);
    await delivered("MIC-I202-3", "3".repeat(40));
    await delivered("MIC-I202-4", "4".repeat(40));
    await raw.query(`update tasks set status = 'Ready' where key = 'MIC-I202-2'`);
    const back = await wake(f.deps, "MIC-I202-2");
    assert.equal(back.run?.status, "running", JSON.stringify(back));
    assert.equal(f.spawned.at(-1)!.cwd, folderOf("MIC-I202"));
    assert.match(promptOf(f.spawned.at(-1)!), /in this one folder, with every step of it as commits/);
    assert.deepEqual((await placesOf("MIC-I202-2")).map((p) => [p.own, p.why]), [[true, "parallel"], [false, "alone"]]);
  } finally {
    await endAll(f);
  }
});

test("PLA-I108-12 #5: with one lane on the machine steps go one at a time in the initiative's folder; with two, a third independent step waits", async () => {
  // No caps set by hand: the lanes are velocidad.carriles, never more than the machine's heavy slots.
  await settings({ carriles: 4 }, null);
  process.env.PLANIA_HEAVY_SLOTS = "1";
  await initiative("MIC-I203", 4);
  const f = fakes();
  try {
    const two = await wake(f.deps, "MIC-I203-2");
    assert.equal(two.run?.status, "running");
    assert.equal(f.spawned[0]!.cwd, folderOf("MIC-I203"), "one lane: the initiative's own folder, no extra worktree");
    await wake(f.deps, "MIC-I203-3");
    assert.equal(f.spawned.length, 1, "one builder at a time");
    assert.equal((await runOf("MIC-I203-3"))?.status, "queued");
    assert.deepEqual((await placesOf("MIC-I203-2")).map((p) => [p.own, p.why]), [[false, "one_lane"]]);
    await endAll(f);
    await raw.query(`delete from agent_runs`);
    await raw.query(`delete from run_locks`);
    await delivered("MIC-I203-2", "2".repeat(40));
  } finally {
    await endAll(f);
  }
  // Two heavy slots: two lanes. Three independent steps are Ready; two are built at once, the third waits for a lane.
  process.env.PLANIA_HEAVY_SLOTS = "2";
  await initiative("MIC-I204", 4);
  const g = fakes();
  try {
    for (const k of ["MIC-I204-2", "MIC-I204-3", "MIC-I204-4"]) await wake(g.deps, k);
    assert.equal(g.spawned.length, 2, "never more builders than the lanes the machine allows");
    assert.deepEqual(g.spawned.map((s) => s.cwd), [folderOf("MIC-I204--MIC-I204-2"), folderOf("MIC-I204--MIC-I204-3")]);
    const third = await runOf("MIC-I204-4");
    assert.equal(third?.status, "queued");
    assert.ok(["project_cap", "agent_cap", "ceiling"].includes(third?.held_code), JSON.stringify(third));
    assert.deepEqual(await placesOf("MIC-I204-4"), [], "a step that was not admitted has no place yet");
  } finally {
    await endAll(g);
  }
});

test("PLA-I108-12 #7: a project turns it off: its steps take turns in the initiative's folder; a step already in its own folder finishes there, and the next one waits for it", async () => {
  await settings({ pasos_a_la_vez: false });
  await initiative("MIC-I205", 3);
  const f = fakes();
  try {
    const two = await wake(f.deps, "MIC-I205-2");
    assert.equal(two.run?.status, "running");
    assert.equal(f.spawned[0]!.cwd, folderOf("MIC-I205"));
    await wake(f.deps, "MIC-I205-3");
    assert.equal(f.spawned.length, 1);
    assert.deepEqual([(await runOf("MIC-I205-3"))?.status, (await runOf("MIC-I205-3"))?.held_code], ["queued", "lock"]);
    assert.deepEqual((await placesOf("MIC-I205-2")).map((p) => [p.own, p.why]), [[false, "off"]]);
  } finally {
    await endAll(f);
  }
  // Turned off while a step is being built in its own folder: that step goes on there; a sibling admitted now takes the
  // initiative's folder and waits until the first one's work is joined.
  await settings({});
  await initiative("MIC-I206", 3);
  const g = fakes();
  try {
    await wake(g.deps, "MIC-I206-2");
    assert.equal(g.spawned[0]!.cwd, folderOf("MIC-I206--MIC-I206-2"));
    await settings({ pasos_a_la_vez: false });
    await wake(g.deps, "MIC-I206-3");
    assert.equal(g.spawned.length, 1);
    const held = await runOf("MIC-I206-3");
    assert.deepEqual([held?.status, held?.held_code], ["queued", "lock"]);
    assert.match(JSON.stringify(held?.held_detail), /plania\/mic-i206--\*/);
    // The first one's run ends without delivering (its work is still in its folder): the sibling keeps waiting, since
    // joining that work later would move the branch under a builder in the initiative's folder. Whatever starts
    // meanwhile is the first step again, in its own folder (kept).
    g.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();
    await runner.drainQueue(db, new Date(), g.deps as never);
    await wake(g.deps, "MIC-I206-2").catch(() => undefined);
    assert.equal(g.spawned.some((s) => s.cwd === folderOf("MIC-I206")), false, JSON.stringify(g.spawned.map((s) => s.cwd)));
    assert.deepEqual([(await runOf("MIC-I206-3"))?.status, (await runOf("MIC-I206-3"))?.held_code], ["queued", "lock"]);
    assert.equal(g.spawned.at(-1)!.cwd, folderOf("MIC-I206--MIC-I206-2"));
    assert.deepEqual((await placesOf("MIC-I206-2")).map((p) => p.own), [true], "one marker: the place was kept, not decided again");
    // It delivers; then the sibling starts, in the initiative's folder.
    for (const s of g.spawned) s.child.exit(0);
    await runner.waitForAllRuns();
    await delivered("MIC-I206-2", "2".repeat(40));
    await runner.drainQueue(db, new Date(), g.deps as never);
    assert.equal(g.spawned.at(-1)!.cwd, folderOf("MIC-I206"));
    assert.match(promptOf(g.spawned.at(-1)!), /MIC-I206-3/);
  } finally {
    await endAll(g);
  }
});

test("PLA-I108-12: in the loop's simulation steps of one initiative are built side by side and no builder is ever in the initiative's folder while a step is built in its own", () => {
  let side = 0;
  let serial = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const r = runHistory(seed);
    assert.deepEqual(r.violations, [], `seed ${seed}: ${JSON.stringify(r.violations.slice(0, 3))}`);
    assert.equal(r.converged, true, `seed ${seed}`);
    side += r.counts.sideBySide;
    const off = runHistory(seed, { serialSteps: true });
    assert.deepEqual(off.violations, [], `seed ${seed} (off)`);
    serial += off.counts.sideBySide;
  }
  assert.ok(side > 0, "no two steps of the initiative were ever built at once");
  assert.equal(serial, 0, "with the rule off, never two at once");
});
