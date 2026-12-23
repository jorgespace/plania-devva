// PLA-I108, the join of its lanes: a small initiative is built in one builder session (PLA-I108-11) and a step whose
// checks fail after finish comes back to its builder "resuming its session" (PLA-I108-8). Together:
//   1  the verification lane sends step 1 back; its next run resumes the session, which is the initiative's shared one;
//   2  when a later step went on in the meantime and left the initiative's session under another id, the returned step
//      resumes that one (the builder comes back knowing what it built since), unless it is not healthy;
//   3  while another step's run is on the session, the returned step's run starts a fresh one and is told why.
// Every process is a fake child and git is a fake; the lane's commands are a fake exec. Throwaway database.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const writes = await import("../src/mcp/writes.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");
const runner = await import("../src/runner/runner.js");
const { loopSettled } = await import("../src/runner/loop/act.js");
const { oneSessionFor, sessionKeyOf, sessionOnReturn, SESSION_MAX_CONTEXT } = await import("../src/runner/one-session.js");
const { requestVerification } = await import("../src/runner/verification.js");
const lane = await import("../src/runner/verification-lane.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
let pid = "";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-join-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i108-join" } };
const LIST = [{ name: "test", command: "pnpm test" }];
const sha = (c: string) => c.repeat(40);

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  done = false;
  constructor(pid: number, readonly session: string) {
    super();
    this.pid = pid;
  }
  exit(code: number): void {
    if (this.done) return;
    this.done = true;
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: this.session, result: "OK", total_cost_usd: 0, modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, null));
  }
}
type Spawned = { args: string[]; cwd: string; child: FakeChild };
const everyChild: FakeChild[] = [];

/** sessions: the Claude session id each spawned run reports when it ends, in order (the last one repeats). */
function fakes(sessions: string[] = ["sess-1"]) {
  const spawned: Spawned[] = [];
  const heads = new Map<string, string>();
  let n = 71_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: wtRoot,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[], cwd: string) => {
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
      n += 1;
      const child = new FakeChild(n, sessions[Math.min(spawned.length, sessions.length - 1)]!);
      everyChild.push(child);
      spawned.push({ args, cwd: options.cwd, child });
      return child;
    },
    kill: () => undefined,
    reportTokens: async (_db: unknown, input: unknown) => input,
    probeUsage: async () => null,
  };
  return { deps, spawned };
}
const wake = (deps: unknown, taskKey: string) => wakeAgent(db, { agent: "taller", taskKey, now: new Date() }, { runner: deps as never });
const promptOf = (s: Spawned) => s.args[s.args.indexOf("-p") + 1] ?? s.args.join(" ");
const resumeOf = (s: Spawned): string | null => (s.args.includes("--resume") ? s.args[s.args.indexOf("--resume") + 1]! : null);
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const sessionOf = async (workKey: string) => (await raw.query(`select claude_session_id from agent_sessions where work_key = $1`, [workKey])).rows[0]?.claude_session_id as string | undefined;
async function endRun(s: Spawned): Promise<void> {
  s.child.exit(0);
  await runner.waitForAllRuns();
  await loopSettled();
}

async function initiative(key: string): Promise<void> {
  await writes.createTask(db, { project: "micasa", key, kind: "initiative", title: `Iniciativa ${key}`, scope: "s" } as never, ctx);
  await raw.query(`update tasks set status = 'Active', base_branch = null where key = $1`, [key]);
  for (let i = 1; i <= 2; i++) await writes.createTask(db, { project: "micasa", key: `${key}-${i}`, parent_key: key, phase: i, title: `Paso ${i}`, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, ctx);
  await loopSettled();
}

/** Step 1 was delivered at `commit` (In review) and the verification lane ran its list there: `pnpm test` fails, so the
 *  lane sends the step back to its builder. The lane itself is the real one; only its git and its commands are fakes. */
async function laneSendsBack(key: string, commit: string): Promise<void> {
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), owner = null, lease_until = null where key = $1`, [key]);
  const read = await requestVerification(db, { projectId: pid, commit, scope: "step", items: LIST, task: { id: await idOf(key), key }, branch: null });
  assert.equal(read.state, "queued");
  const out = await lane.sweepVerifications(db, new Date(), {
    env: { HOME: scratch },
    worktreeRoot: wtRoot,
    exists: () => true,
    git: async (args: string[]) => (args[0] === "rev-parse" && args[1] === "HEAD" ? { code: 0, stdout: `${commit}\n`, stderr: "" } : { code: 0, stdout: "", stderr: "" }),
    exec: async () => ({ code: 1, stdout: "", stderr: "1 failing: el total no suma" }),
    appEnv: () => new Map<string, string>(),
    load: () => 0,
    workflows: () => null,
    clone: async () => false,
    heavyQueue: { acquire: async () => () => undefined },
    wait: true,
  } as never);
  assert.equal(out.started, 1);
  await lane.waitForVerifications();
  await loopSettled();
  assert.equal(await statusOf(key), "Ready", "the lane sent the step back");
  const [failed] = (await raw.query(`select payload from events where task_key = $1 and type = 'verify.failed' order by id desc limit 1`, [key])).rows;
  assert.deepEqual([failed?.payload.lane, failed?.payload.returned], [true, true]);
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  await raw.query(`update agents set heartbeat_minutes = null, adapter = 'none', adapter_config = '{}'::jsonb`);
  await raw.query(`update agents set adapter = 'claude_code' where slug in ('taller')`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
  pid = (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id;
  await raw.query(`update projects set settings = $2::jsonb where id = $1`, [pid, JSON.stringify({ local: { repo_path: repo }, github: { repo: "acme/tienda" }, qa: { verify: LIST } })]);
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the beta', 'first users')`, [pid]);
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', '{"agent":"test","session_id":"s"}')`, [pid]);
});
beforeEach(async () => {
  everyChild.forEach((c) => c.exit(0));
  await runner.waitForAllRuns();
  await loopSettled();
  runner.resetRunnerForTests();
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and project_id = $1`, [pid]);
  for (const t of ["agent_runs", "agent_sessions", "heartbeat_runs", "run_locks", "verifications"]) await raw.query(`delete from ${t}`);
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 3, cooldown_minutes = 0, plan_guard_pct = 70, guard_override = false, reserve_tokens = 1000`);
  await raw.query(`delete from plan_readings`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, 19, now() + interval '3 hours')`);
});
after(async () => {
  everyChild.forEach((c) => c.exit(0));
  await runner.waitForAllRuns();
  await loopSettled();
  await lane.waitForVerifications();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("join e #1: a step the verification lane sends back resumes its session, which is the initiative's shared one", async () => {
  await initiative("MIC-I881");
  const f = fakes(["sess-1"]);
  const first = await wake(f.deps, "MIC-I881-1");
  assert.equal(first.run?.status, "running", JSON.stringify(first));
  assert.equal(resumeOf(f.spawned[0]!), null, "step 1 starts the session");
  await endRun(f.spawned[0]!);
  assert.deepEqual([await sessionOf("task:MIC-I881-1"), await sessionOf(sessionKeyOf("MIC-I881"))], ["sess-1", "sess-1"], "the step's session is the initiative's");

  await laneSendsBack("MIC-I881-1", sha("a"));
  // Whoever starts its next run (the loop on the Ready step, or this wake): it resumes the session.
  await wake(f.deps, "MIC-I881-1");
  const again = f.spawned.find((s, i) => i > 0 && /Ticket: MIC-I881-1:/.test(promptOf(s)));
  try {
    assert.ok(again, `step 1 runs again: ${JSON.stringify((await raw.query(`select task_key, status, summary from agent_runs order by queued_at`)).rows)}`);
    assert.equal(resumeOf(again!), "sess-1", "resumed, not a fresh session");
    assert.doesNotMatch(promptOf(again!), /This is a fresh session on work that was already started/);
    assert.equal(again!.cwd, f.spawned[0]!.cwd, "in the initiative's one folder");
    const run = (await raw.query(`select resumed, claude_session_id from agent_runs where task_key = 'MIC-I881-1' order by queued_at desc, id desc limit 1`)).rows[0];
    assert.deepEqual(run, { resumed: true, claude_session_id: "sess-1" });
  } finally {
    for (const s of f.spawned) s.child.exit(0);
    await runner.waitForAllRuns();
    await loopSettled();
  }
});

test("join e #2: after a later step went on and left the initiative's session under another id, the returned step resumes that one", async () => {
  await initiative("MIC-I882");
  const f = fakes(["sess-1", "sess-2"]);
  assert.equal((await wake(f.deps, "MIC-I882-1")).run?.status, "running");
  await endRun(f.spawned[0]!);
  // Step 2 goes on in the session while step 1's checks run; its run leaves the session under a new id.
  await raw.query(`update tasks set status = 'In review', owner = null, lease_until = null where key = 'MIC-I882-1'`);
  assert.equal((await wake(f.deps, "MIC-I882-2")).run?.status, "running");
  assert.equal(resumeOf(f.spawned[1]!), "sess-1");
  await endRun(f.spawned[1]!);
  assert.deepEqual([await sessionOf("task:MIC-I882-1"), await sessionOf(sessionKeyOf("MIC-I882"))], ["sess-1", "sess-2"]);

  await laneSendsBack("MIC-I882-1", sha("b"));
  await wake(f.deps, "MIC-I882-1");
  const again = f.spawned.find((s, i) => i > 1 && /Ticket: MIC-I882-1:/.test(promptOf(s)));
  try {
    assert.ok(again, "step 1 runs again");
    assert.equal(resumeOf(again!), "sess-2", "the initiative's session as it is now, with step 2 in it");
    assert.doesNotMatch(promptOf(again!), /This is a fresh session/);
  } finally {
    for (const s of f.spawned) s.child.exit(0);
    await runner.waitForAllRuns();
    await loopSettled();
  }

  // The same question asked of the function: an unhealthy shared session is not taken; the step's own is.
  const [taller] = (await raw.query(`select id from agents where slug = 'taller'`)).rows;
  const one = (await oneSessionFor(db, await idOf("MIC-I882-1"), (await raw.query(`select settings from projects where id = $1`, [pid])).rows[0].settings))!;
  const place = path.join(wtRoot, "micasa", "MIC-I882");
  const ask = () => sessionOnReturn(db, { id: "00000000-0000-0000-0000-000000000000", agentId: taller.id, projectId: pid, taskKey: "MIC-I882-1" }, one, { own: "sess-1", place, model: null, env: {}, now: new Date() });
  await raw.query(`update agent_runs set requested_model = null`);
  assert.deepEqual(await ask(), { resume: "sess-2", fresh: null });
  await raw.query(`update agent_runs set context_tokens = $1 where claude_session_id = 'sess-2'`, [SESSION_MAX_CONTEXT + 1]);
  assert.deepEqual(await ask(), { resume: "sess-1", fresh: null }, "near its context limit: the step's own session");
  await raw.query(`update agent_runs set context_tokens = null, status = 'fail' where claude_session_id = 'sess-2'`);
  assert.deepEqual(await ask(), { resume: "sess-1", fresh: null }, "its last run did not end well");
  await raw.query(`update agent_runs set status = 'ok' where claude_session_id = 'sess-2'`);
  assert.deepEqual(await sessionOnReturn(db, { id: "00000000-0000-0000-0000-000000000000", agentId: taller.id, projectId: pid, taskKey: "MIC-I882-1" }, one, { own: "sess-1", place: "/another/folder", model: null, env: {}, now: new Date() }), { resume: "sess-1", fresh: null }, "a shared session of another folder is not this run's");
});

test("join e #3: while another step's run is on the session, the returned step starts a fresh one and is told why", async () => {
  await initiative("MIC-I883");
  const f = fakes(["sess-1"]);
  assert.equal((await wake(f.deps, "MIC-I883-1")).run?.status, "running");
  await endRun(f.spawned[0]!);
  const [taller] = (await raw.query(`select id from agents where slug = 'taller'`)).rows;
  const one = (await oneSessionFor(db, await idOf("MIC-I883-1"), (await raw.query(`select settings from projects where id = $1`, [pid])).rows[0].settings))!;
  const place = path.join(wtRoot, "micasa", "MIC-I883");
  const me = { id: "00000000-0000-0000-0000-000000000000", agentId: taller.id, projectId: pid, taskKey: "MIC-I883-1" };
  await raw.query(`update agent_runs set requested_model = null`);
  assert.deepEqual(await sessionOnReturn(db, me, one, { own: "sess-1", place, model: null, env: {}, now: new Date() }), { resume: "sess-1", fresh: null });
  // Step 2's run is on the session right now.
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, task_key, work_key, status, trigger, reason, claude_session_id, queued_at, started_at) values ($1, $2, 'taller', 'MIC-I883-2', 'task:MIC-I883-2', 'running', 'event', 'test', 'sess-1', now(), now())`,
    [taller.id, pid],
  );
  assert.deepEqual(await sessionOnReturn(db, me, one, { own: "sess-1", place, model: null, env: {}, now: new Date() }), { resume: null, fresh: "another step of the initiative is using the session" });
  await raw.query(`delete from agent_runs where task_key = 'MIC-I883-2'`);
});
