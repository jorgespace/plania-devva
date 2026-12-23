// PLA-I99-10 (ADR 0022): the runner builds an initiative's steps on its one branch. Every process is a fake child and
// git is a fake; no real claude, no real worktree (test/helpers.ts throwaway DB).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
const { oneBranchDecision, startedOldShape, placeOf, ONE_BRANCH_EVENT } = await import("../src/runner/one-branch.js");
const { promoteChained } = await import("../src/mcp/blockers.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i99-one-branch-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i99-10" } };

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  done = false;
  exit(code: number): void {
    if (this.done) return;
    this.done = true;
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "sess-1", result: "OK", total_cost_usd: 0, modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, null));
  }
}

type Spawned = { args: string[]; cwd: string; child: FakeChild };

// The fake git keeps which branch each worktree folder was made on, and every command it was given.
function fakes() {
  const spawned: Spawned[] = [];
  const calls: string[][] = [];
  const heads = new Map<string, string>();
  let pid = 50_000;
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

const wake = (slug: string, deps: unknown, taskKey: string) => wakeAgent(db, { agent: slug, taskKey, now: new Date() }, { runner: deps as never });
const adds = (calls: string[][]) => calls.filter((a) => a[0] === "worktree" && a[1] === "add");
const promptOf = (s: Spawned) => s.args[s.args.indexOf("-p") + 1] ?? s.args.join(" ");
async function projectId(slug: string): Promise<string> {
  return (await raw.query(`select id from projects where slug = $1`, [slug])).rows[0].id as string;
}
async function initiative(key: string, steps: number): Promise<void> {
  await writes.createTask(db, { project: "micasa", key, kind: "initiative", title: `Iniciativa ${key}`, scope: "s" } as never, ctx);
  await raw.query(`update tasks set status = 'Active', base_branch = null where key = $1`, [key]);
  for (let i = 1; i <= steps; i++) {
    await writes.createTask(db, { project: "micasa", key: `${key}-${i}`, parent_key: key, phase: i, title: `Paso ${i}`, scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  }
}
async function endAll(f: ReturnType<typeof fakes>): Promise<void> {
  for (const s of f.spawned) s.child.exit(0);
  await runner.waitForAllRuns();
}
const setting = (on: boolean) => raw.query(`update projects set settings = settings || jsonb_build_object('velocidad', jsonb_build_object('una_rama', $1::boolean)) where slug = 'micasa'`, [on]);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  await raw.query(`update agents set heartbeat_minutes = null, adapter = 'none', adapter_config = '{}'::jsonb`);
  await raw.query(`update agents set adapter = 'claude_code' where slug in ('taller')`);
  await raw.query(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $1::text), 'github', jsonb_build_object('repo', 'acme/tienda')) where slug = 'micasa'`, [repo]); // PLA-I99-12: one branch needs a repository on GitHub
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the beta', 'first users')`, [await projectId("micasa")]);
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', '{"agent":"test","session_id":"s"}')`, [await projectId("micasa")]);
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
  await setting(true);
});

after(async () => {
  await runner.waitForAllRuns();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("I99-10: the decision reads the setting, the marker and whether a step started the old way", () => {
  const base = { setting: true, initiative: { key: "MIC-I1", branch: null, status: "Active" }, marked: false, steps: [{ branch: null, prUrl: null, workspaceBranch: null }], early: null, pattern: "plania/<clave>" };
  assert.equal(oneBranchDecision(base), "plania/mic-i1");
  assert.equal(oneBranchDecision({ ...base, setting: false }), null);
  assert.equal(oneBranchDecision({ ...base, marked: true }), null);
  assert.equal(oneBranchDecision({ ...base, early: "plania/mic-idea3" }), "plania/mic-idea3", "the early skeleton's idea branch becomes the initiative's");
  assert.equal(oneBranchDecision({ ...base, initiative: { ...base.initiative, branch: "feat/by-hand" } }), "feat/by-hand", "an integration branch set by hand is kept");
  for (const s of [{ branch: "plania/mic-i1-1", prUrl: null, workspaceBranch: null }, { branch: null, prUrl: "https://github.com/o/r/pull/3", workspaceBranch: null }, { branch: null, prUrl: null, workspaceBranch: "jl/x" }]) {
    assert.equal(startedOldShape({ initiative: base.initiative, steps: [s] }), true, JSON.stringify(s));
    assert.equal(oneBranchDecision({ ...base, steps: [s] }), null);
  }
  // A step on the initiative's own branch (a claim defaults to it) is not the old shape.
  assert.equal(startedOldShape({ initiative: { ...base.initiative, branch: "feat/by-hand" }, steps: [{ branch: "feat/by-hand", prUrl: null, workspaceBranch: "feat/by-hand" }] }), false);
  assert.deepEqual(placeOf({ key: "MIC-I1-2", branch: null }, { initiativeId: "x", key: "MIC-I1", branch: "plania/mic-i1" }, null), { folderKey: "MIC-I1", branch: "plania/mic-i1", from: "plania/mic-i1" });
  assert.deepEqual(placeOf({ key: "MIC-9", branch: null }, null, "plania/<clave>"), { folderKey: "MIC-9", branch: "plania/mic-9", from: null });
});

test("I99-10 #1: two steps of one initiative run one after the other in the same worktree and branch", async () => {
  await initiative("MIC-I991", 2);
  const f = fakes();
  const one = await wake("taller", f.deps, "MIC-I991-1");
  assert.equal(one.run?.status, "running", JSON.stringify(one));
  const folder = path.join(wtRoot, "micasa", "MIC-I991");
  assert.equal(f.spawned[0]!.cwd, folder);
  assert.deepEqual(adds(f.calls).map((a) => a.slice(-3)), [["-b", "plania/mic-i991", "origin/plania/mic-i991"]]);
  const ini = (await raw.query(`select id, branch from tasks where key = 'MIC-I991'`)).rows[0];
  assert.equal(ini.branch, "plania/mic-i991");
  const marks = (await raw.query(`select payload from events where task_id = $1 and type = $2`, [ini.id, ONE_BRANCH_EVENT])).rows;
  assert.equal(marks.length, 1);
  assert.equal(marks[0].payload.branch, "plania/mic-i991");
  assert.equal((await raw.query(`select owner_task_id from branches where name = 'plania/mic-i991'`)).rows[0]?.owner_task_id, ini.id);
  assert.match(promptOf(f.spawned[0]!), /initiative MIC-I991's, which is built on one branch: plania\/mic-i991/);
  await endAll(f);

  const two = await wake("taller", f.deps, "MIC-I991-2");
  assert.equal(two.run?.status, "running", JSON.stringify(two));
  assert.equal(f.spawned[1]!.cwd, folder, "the second step runs in the first one's folder");
  assert.equal(adds(f.calls).length, 1, "no second worktree: the folder and its caches are kept");
  assert.match(promptOf(f.spawned[1]!), /on branch plania\/mic-i991/);
  assert.equal((await raw.query(`select count(*)::int as n from events where task_id = $1 and type = $2`, [ini.id, ONE_BRANCH_EVENT])).rows[0].n, 1, "decided once");
  await endAll(f);
});

test("I99-10 #2: admission holds a second step of the same initiative while one is live, and runs another initiative's beside it", async () => {
  await initiative("MIC-I992", 2);
  await initiative("MIC-I993", 1);
  const f = fakes();
  try {
  const first = await wake("taller", f.deps, "MIC-I992-1");
  assert.equal(first.run?.status, "running");
  const second = await wake("taller", f.deps, "MIC-I992-2");
  assert.equal(f.spawned.length, 1, `the same initiative's second step waits: ${JSON.stringify(second)}`);
  const held = (await raw.query(`select status, held_code from agent_runs where task_key = 'MIC-I992-2'`)).rows[0];
  assert.equal(held.status, "queued");
  assert.equal(held.held_code, "lock");
  const other = await wake("taller", f.deps, "MIC-I993-1");
  assert.equal(other.run?.status, "running", `another initiative runs beside it: ${JSON.stringify(other)}`);
  assert.equal(f.spawned[1]!.cwd, path.join(wtRoot, "micasa", "MIC-I993"));
  f.spawned[0]!.child.exit(0);
  f.spawned[1]!.child.exit(0);
  await runner.waitForAllRuns();
  await runner.drainQueue(db, new Date(), f.deps as never);
  const started = f.spawned.find((s) => promptOf(s).includes("MIC-I992-2"));
  assert.ok(started, "once the first step ended, the second starts");
  assert.equal(started!.cwd, path.join(wtRoot, "micasa", "MIC-I992"));
  } finally {
    await endAll(f);
  }
});

test("I99-10 #3: an initiative started before the change keeps a branch per step", async () => {
  await setting(false);
  await initiative("MIC-I994", 2);
  const f = fakes();
  await wake("taller", f.deps, "MIC-I994-1");
  await endAll(f);
  // Step 1 delivered in the old shape: its own branch is recorded.
  await raw.query(`update tasks set branch = 'plania/mic-i994-1' where key = 'MIC-I994-1'`);
  await setting(true);
  await wake("taller", f.deps, "MIC-I994-2");
  await endAll(f);
  assert.deepEqual(f.spawned.map((s) => path.basename(s.cwd)), ["MIC-I994-1", "MIC-I994-2"]);
  assert.deepEqual(adds(f.calls).map((a) => a[a.indexOf("-b") + 1]), ["plania/mic-i994-1", "plania/mic-i994-2"]);
  const ini = (await raw.query(`select id, branch from tasks where key = 'MIC-I994'`)).rows[0];
  assert.equal(ini.branch, null);
  assert.equal((await raw.query(`select count(*)::int as n from events where task_id = $1 and type = $2`, [ini.id, ONE_BRANCH_EVENT])).rows[0].n, 0);
});

test("I99-10 #4: a standalone ticket still gets its own branch and worktree", async () => {
  await writes.createTask(db, { project: "micasa", key: "MIC-995", title: "Suelto", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  const f = fakes();
  const r = await wake("taller", f.deps, "MIC-995");
  assert.equal(r.run?.status, "running");
  assert.equal(f.spawned[0]!.cwd, path.join(wtRoot, "micasa", "MIC-995"));
  assert.equal(adds(f.calls)[0]![adds(f.calls)[0]!.indexOf("-b") + 1], "plania/mic-995");
  assert.doesNotMatch(promptOf(f.spawned[0]!), /built on one branch/);
  await endAll(f);
});

test("I99-10: a step waiting on a delivered sibling of an initiative on one branch goes Ready, whatever apilar says", async () => {
  await raw.query(`update projects set settings = settings || jsonb_build_object('velocidad', jsonb_build_object('una_rama', true, 'apilar', false)) where slug = 'micasa'`);
  await initiative("MIC-I996", 1);
  await writes.createTask(db, { project: "micasa", key: "MIC-I996-2", parent_key: "MIC-I996", phase: 2, title: "Paso 2", scope: "s", checks: ["c"], status: "Backlog", blocked_by: ["MIC-I996-1"] } as never, ctx);
  await writes.createTask(db, { project: "micasa", key: "MIC-I996-3", parent_key: "MIC-I996", phase: 3, title: "Paso 3", scope: "s", checks: ["c"], status: "Backlog" } as never, ctx);
  const pid = await projectId("micasa");
  const promote = () => inTx((tx) => promoteChained(tx as never, async () => undefined, pid));
  await raw.query(`update tasks set status = 'In review', status_changed_at = now() where key = 'MIC-I996-1'`);
  assert.deepEqual(await promote(), [], "without the marker a delivered step does not count when apilar is off");
  const ini = (await raw.query(`select id from tasks where key = 'MIC-I996'`)).rows[0].id;
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, 'MIC-I996', $3, '{"agent":"plania","session_id":"runner"}', '{"branch":"plania/mic-i996"}')`, [pid, ini, ONE_BRANCH_EVENT]);
  assert.deepEqual((await promote()).sort(), ["MIC-I996-2"], "the linked step goes Ready on its delivered sibling");
  await raw.query(`update tasks set status = 'In review', status_changed_at = now() where key = 'MIC-I996-2'`);
  assert.deepEqual(await promote(), ["MIC-I996-3"], "a phase-chained step goes Ready once the lower phases are delivered");
  assert.ok(existsSync(scratch));
});
