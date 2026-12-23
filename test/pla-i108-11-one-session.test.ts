// PLA-I108-11: a small initiative is built in one builder session.
//   #1  small initiative: step 2's run resumes the session that built step 1 (same Claude session, no fresh start) and
//       is told so;
//   #2  each step is still its own run on its own ticket, told to deliver its own commits, evidence and Done when;
//   #3  a session near its context limit, or whose last run hit its turn limit (ended as fail): the next step starts a
//       fresh session;
//   #4  a large initiative (more steps than the threshold, or a large step, or the setting off) behaves as before.
// Every process is a fake child and git is a fake; no real claude, no real worktree (test/helpers.ts throwaway DB).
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
const { oneSessionFor, sessionKeyOf, continuesLine, SESSION_MAX_CONTEXT } = await import("../src/runner/one-session.js");
const { velocidadOf, smallInitiative, checkVelocidad } = await import("../src/runner/velocidad.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-11-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i108-11" } };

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
const setting = (velocidad: Record<string, unknown>) => raw.query(`update projects set settings = settings || jsonb_build_object('velocidad', $1::jsonb) where slug = 'micasa'`, [JSON.stringify(velocidad)]);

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
  await setting({});
});

after(async () => {
  await runner.waitForAllRuns();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

const resumeOf = (s: Spawned): string | null => (s.args.includes("--resume") ? s.args[s.args.indexOf("--resume") + 1]! : null);
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const settingsNow = async () => (await raw.query(`select settings from projects where slug = 'micasa'`)).rows[0].settings;
/** Step 1 of the initiative runs and ends; returns the fakes so step 2 can be started on them. */
async function stepOneDone(key: string): Promise<ReturnType<typeof fakes>> {
  const f = fakes();
  const one = await wake("taller", f.deps, `${key}-1`);
  assert.equal(one.run?.status, "running", JSON.stringify(one));
  assert.equal(resumeOf(f.spawned[0]!), null, "step 1 starts the session");
  assert.doesNotMatch(promptOf(f.spawned[0]!), /in this same session/);
  await endAll(f);
  return f;
}

test("PLA-I108-11: the threshold lives in velocidad: small is few steps and none of them large", () => {
  const v = velocidadOf({});
  assert.deepEqual({ una_sesion: v.una_sesion, una_sesion_pasos: v.una_sesion_pasos }, { una_sesion: true, una_sesion_pasos: 3 });
  assert.equal(smallInitiative(v, { steps: 2, large: false }), true);
  assert.equal(smallInitiative(v, { steps: 3, large: false }), true);
  assert.equal(smallInitiative(v, { steps: 4, large: false }), false, "more steps than the threshold");
  assert.equal(smallInitiative(v, { steps: 2, large: true }), false, "a large step");
  assert.equal(smallInitiative(v, { steps: 0, large: false }), false);
  assert.equal(smallInitiative(velocidadOf({ velocidad: { una_sesion: false } }), { steps: 2, large: false }), false);
  assert.equal(smallInitiative(velocidadOf({ velocidad: { una_sesion_pasos: 5 } }), { steps: 5, large: false }), true);
  checkVelocidad({ una_sesion: false, una_sesion_pasos: 4 });
  assert.throws(() => checkVelocidad({ una_sesion: "si" }), /INVALID_FILTER/);
  assert.throws(() => checkVelocidad({ una_sesion_pasos: 0 }), /INVALID_FILTER/);
  assert.throws(() => checkVelocidad({ una_sesion_pasos: 7 }), /INVALID_FILTER/);
});

test("PLA-I108-11 #1 #2: small initiative: step 2's run goes on in the session that built step 1, as its own step", async () => {
  await initiative("MIC-I871", 2);
  const f = await stepOneDone("MIC-I871");
  // The initiative's session is the one step 1 used.
  const shared = (await raw.query(`select claude_session_id, cwd from agent_sessions where work_key = $1`, [sessionKeyOf("MIC-I871")])).rows;
  assert.deepEqual(shared, [{ claude_session_id: "sess-1", cwd: path.join(wtRoot, "micasa", "MIC-I871") }]);
  assert.deepEqual(await oneSessionFor(db, await idOf("MIC-I871-2"), await settingsNow()), { initiative: { id: await idOf("MIC-I871"), key: "MIC-I871" }, workKey: "session:MIC-I871", steps: 2 });

  const two = await wake("taller", f.deps, "MIC-I871-2");
  try {
    assert.equal(two.run?.status, "running", JSON.stringify(two));
    const second = f.spawned[1]!;
    assert.equal(resumeOf(second), "sess-1", "the same session, resumed: no fresh start");
    assert.equal(second.cwd, f.spawned[0]!.cwd);
    const prompt = promptOf(second);
    assert.match(prompt, /You built MIC-I871-1 "Paso 1" in this same session: initiative MIC-I871 is small, so it is built in one session/);
    assert.match(prompt, /Do not read the project, the plan or the code again\./);
    assert.equal(prompt.split("\n").filter((l) => l.startsWith("You built")).join(), continuesLine({ after: { key: "MIC-I871-1", title: "Paso 1" }, initiative: "MIC-I871", task: "MIC-I871-2" }));
    // #2: its own ticket, its own run, its own delivery.
    assert.match(prompt, /Ticket: MIC-I871-2: Paso 2/);
    assert.match(prompt, /deliver it as its own step, with its own commits, its own evidence \(add_result\) and its own Done when items, then finish\. One step per run: stop when MIC-I871-2 is In review\./);
    const rows = (await raw.query(`select task_key, work_key, resumed, claude_session_id from agent_runs order by queued_at, id`)).rows;
    assert.deepEqual(rows, [
      { task_key: "MIC-I871-1", work_key: "task:MIC-I871-1", resumed: false, claude_session_id: "sess-1" },
      { task_key: "MIC-I871-2", work_key: "task:MIC-I871-2", resumed: true, claude_session_id: "sess-1" },
    ]);
  } finally {
    await endAll(f);
  }
});

test("PLA-I108-11 #3: near the context limit, or after a run that hit its turn limit, a fresh run continues with the next step", async () => {
  // The session's last turn carried more than the limit.
  await initiative("MIC-I872", 2);
  const f = await stepOneDone("MIC-I872");
  await raw.query(`update agent_runs set context_tokens = $1 where task_key = 'MIC-I872-1'`, [SESSION_MAX_CONTEXT + 1]);
  const two = await wake("taller", f.deps, "MIC-I872-2");
  try {
    assert.equal(two.run?.status, "running", JSON.stringify(two));
    assert.equal(resumeOf(f.spawned[1]!), null, "a fresh session");
    assert.doesNotMatch(promptOf(f.spawned[1]!), /in this same session/);
    assert.match(promptOf(f.spawned[1]!), /Ticket: MIC-I872-2: Paso 2/, "and it goes on with the next step");
  } finally {
    await endAll(f);
  }
  // Just under the limit it goes on.
  await raw.query(`delete from agent_runs where task_key = 'MIC-I872-2'`);
  await raw.query(`delete from agent_sessions where work_key = 'task:MIC-I872-2'`);
  await raw.query(`update agent_runs set context_tokens = $1 where task_key = 'MIC-I872-1'`, [SESSION_MAX_CONTEXT - 1]);
  const g = fakes();
  const again = await wake("taller", g.deps, "MIC-I872-2");
  try {
    assert.equal(again.run?.status, "running", JSON.stringify(again));
    assert.equal(resumeOf(g.spawned[0]!), "sess-1");
  } finally {
    await endAll(g);
  }

  // The session's last run ended at its turn limit (a failed run): the next step starts clean.
  await initiative("MIC-I873", 2);
  const h = await stepOneDone("MIC-I873");
  await raw.query(`update agent_runs set status = 'fail', summary = 'fail: error_max_turns (60 turns)' where task_key = 'MIC-I873-1'`);
  const next = await wake("taller", h.deps, "MIC-I873-2");
  try {
    assert.equal(next.run?.status, "running", JSON.stringify(next));
    assert.equal(resumeOf(h.spawned[1]!), null);
    assert.doesNotMatch(promptOf(h.spawned[1]!), /in this same session/);
  } finally {
    await endAll(h);
  }
});

test("PLA-I108-11 #4: a large initiative behaves as before: every step starts its own session", async () => {
  // More steps than the threshold.
  await initiative("MIC-I874", 4);
  assert.equal(await oneSessionFor(db, await idOf("MIC-I874-2"), await settingsNow()), null);
  const f = await stepOneDone("MIC-I874");
  assert.equal((await raw.query(`select count(*)::int as n from agent_sessions where work_key like 'session:%'`)).rows[0].n, 0, "no shared session is kept");
  const two = await wake("taller", f.deps, "MIC-I874-2");
  try {
    assert.equal(two.run?.status, "running", JSON.stringify(two));
    assert.equal(resumeOf(f.spawned[1]!), null);
    assert.doesNotMatch(promptOf(f.spawned[1]!), /in this same session/);
    assert.equal((await raw.query(`select resumed from agent_runs where task_key = 'MIC-I874-2'`)).rows[0].resumed, false);
  } finally {
    await endAll(f);
  }
  // A step's own session is still resumed by that step's next run, as before.
  await raw.query(`delete from agent_runs where task_key = 'MIC-I874-2' and status in ('starting', 'running')`);
  const g = fakes();
  const same = await wake("taller", g.deps, "MIC-I874-2");
  try {
    assert.equal(resumeOf(g.spawned[0]!), "sess-1", JSON.stringify(same));
  } finally {
    await endAll(g);
  }

  // The setting off: a two-step initiative is not shared either.
  await setting({ una_sesion: false });
  await initiative("MIC-I875", 2);
  const h = await stepOneDone("MIC-I875");
  const off = await wake("taller", h.deps, "MIC-I875-2");
  try {
    assert.equal(off.run?.status, "running", JSON.stringify(off));
    assert.equal(resumeOf(h.spawned[1]!), null);
  } finally {
    await endAll(h);
  }
});
