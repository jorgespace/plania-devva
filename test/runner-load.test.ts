// PLA-I60-6: the runner at scale. Skipped unless PLANIA_LOAD=1 (it takes a minute or two):
//   PLANIA_LOAD=1 node --import tsx --test --test-concurrency=1 test/runner-load.test.ts
// 40 projects × 6 agents, 1 200 queued runs (300 of them duplicate wakes for the same work), ceiling 200, project
// caps 1-8, seat caps 1-3. Four admitters run at once on their own connections, each as its own worker id (that is
// how several processes are simulated), while fake runs finish after 50-400 ms. Midway one worker "restarts" (its
// memory of live runs is dropped) and another stops renewing its leases (its live runs are reaped as worker lost).
// checkRunnerInvariants runs every 100 ms and must never find anything. At the end every non-duplicate run ended
// exactly once, and the admission and write-lock timings are printed for the ticket's evidence.
// PLA-I98-10: every random choice (a fake run's length and exit, the admitters' and note writers' pauses) comes from
// PLANIA_LOAD_SEED (else the clock), printed at start and again on a failure: PLANIA_LOAD_SEED=<n> replays the schedule.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";
import { admitPause, nextChild, notePause, seedFor, streamOf } from "./seeded-random.js";

const ON = process.env.PLANIA_LOAD === "1";
// PLA-I98-10: one seed for the whole run; the fake children draw in spawn order from a stream of their own.
const SEED = ON ? seedFor("PLANIA_LOAD_SEED") : 0;
const children = streamOf(SEED, "children");
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
// PLA-I60-8: one remote-mode worker (over the HTTP routes) hosts REMOTE_PROJECTS of the projects.
process.env.PLANIA_REMOTE_MCP_URL = "https://plania.lan.example:8443/mcp";
process.env.PLANIA_RUNNER_TOKEN = "t";
process.env.PLANIA_PROMPTS_PROJECT = "load00";
process.env.CLAUDE_CODE_BIN = "/fake/claude";
const SCALE = Number(process.env.PLANIA_LOAD_SCALE ?? 1);
const PROJECTS = Math.max(2, Math.round(40 * SCALE));
const AGENTS = 6;
const RUNS = Math.round(1200 * SCALE);
const DUPES = Math.round(300 * SCALE);
const REMOTE_PROJECTS = Math.max(1, Math.round(8 * SCALE));

const { makeDb } = await import("../src/db/client.js");
const runner = await import("../src/runner/runner.js");
const queue = await import("../src/runner/queue.js");
const { checkRunnerInvariants } = await import("../src/runner/invariants.js");
const { writeLockStats, resetWriteLockStats } = await import("../src/mcp/tx.js");
const { agents } = await import("../src/db/schema.js");
const { inArray } = await import("drizzle-orm");
const { app } = await import("../src/app.js");
const remote = await import("../src/runner/remote.js");
const { RemoteWorker } = await import("../src/runner/remote-worker.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
const scratch = mkdtempSync(path.join(tmpdir(), "plania-load-"));
// The remote worker's finishes keep a copy of each stream in the run log folder: here, under the scratch folder.
process.env.HOME = scratch;

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
    const { ms, code } = nextChild(children);
    setTimeout(() => {
      const result = { type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "s", result: "OK", modelUsage: { "claude-opus-5-5": { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } };
      this.stdout.write(`${JSON.stringify(result)}\n`);
      this.stdout.end();
      setImmediate(() => this.emit("exit", code, null));
    }, ms);
  }
}
let pid = 200_000;
const depsFor = (worker: string) => ({
  env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "t", PLANIA_PROMPTS_PROJECT: "load00", CLAUDE_CODE_BIN: "/fake/claude", PLANIA_EVENT_WAKES: "1", PLANIA_WORKER_ID: worker, PLANIA_WORKER_MAX_RUNS: "120" } as NodeJS.ProcessEnv,
  logDir: path.join(scratch, "logs"),
  tmpDir: path.join(scratch, "tmp"),
  worktreeRoot: path.join(scratch, "worktrees"),
  graceMs: 10,
  liveFlushMs: 60_000,
  footprints: false,
  git: async () => ({ code: 0, stdout: "", stderr: "" }),
  spawn: () => new FakeChild(++pid),
  kill: () => undefined,
  reportTokens: async () => undefined,
  probeUsage: async () => null,
  machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
});

before(async () => {
  if (!ON) return;
  raw = await resetTestDb();
  ({ db } = makeDb());
  await raw.query(`update runner_settings set max_concurrent = 200, cooldown_minutes = 0, max_starts_per_minute = 600, est_pct_per_run = 0`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, now() + interval '3 hours')`);
  const actor = JSON.stringify({ agent: "test", session_id: "s" });
  for (let p = 0; p < PROJECTS; p++) {
    const slug = `load${String(p).padStart(2, "0")}`;
    const repo = path.join(scratch, "repos", slug);
    mkdirSync(repo, { recursive: true });
    const runnerSettings = { max_concurrent: 1 + (p % 8), max_per_agent: 1 + (p % 3), consulta_slots: 1 };
    const pid2 = (
      await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ($1, $1, $2, false, $3) returning id`, [slug, `L${String(p).padStart(2, "0")}`, JSON.stringify({ local: { repo_path: repo }, runner: runnerSettings })])
    ).rows[0].id;
    if (p === 0) await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', $2)`, [pid2, actor]);
    for (let a = 0; a < AGENTS; a++) {
      await raw.query(
        `insert into agents (slug, name, role, kind, adapter, adapter_config, role_template, project_id) values ($1, $1, 'taller', 'bot', 'claude_code', '{"command_env":"CLAUDE_CODE_BIN"}', 'taller', $2)`,
        [`taller-${slug}-${a}`, pid2],
      );
    }
  }
});

after(async () => {
  rmSync(scratch, { recursive: true, force: true });
  await raw?.end();
});

test("I60-6: hundreds of runs, four admitters, a restart and a lost worker: every rule holds", { skip: !ON, timeout: 600_000 }, async () => {
  try {
    await loadRun();
  } catch (error) {
    console.error(`[runner-load] failed with PLANIA_LOAD_SEED=${SEED}: replay with PLANIA_LOAD=1 PLANIA_LOAD_SEED=${SEED}`);
    throw error;
  }
});

async function loadRun(): Promise<void> {
  const all = await sqlDb().select().from(agents).where(inArray(agents.role, ["taller"]));
  const projectRows = (await raw.query(`select id, slug from projects where slug like 'load%'`)).rows as { id: string; slug: string }[];
  const byId = new Map(projectRows.map((p) => [p.id, p.slug]));
  // Tickets and queued runs. A duplicate is a second wake for a work item already queued.
  const expected = new Set<string>();
  let coalesced = 0;
  for (let i = 0; i < RUNS; i++) {
    const agent = all[i % all.length]!;
    const slug = byId.get(agent.projectId!)!;
    const key = `${slug.toUpperCase()}-${i}`;
    await raw.query(`insert into tasks (project_id, key, kind, title, status, scope, version) values ($1, $2, 'ticket', $3, 'Ready', 's', 1)`, [agent.projectId, key, `Trabajo ${i}`]);
    const out = await queue.insertRun(db, { agent, project: { id: agent.projectId! }, role: "taller", taskKey: key, trigger: "event", reason: "load", summary: "queued: event load" });
    assert.equal(out.kind, "queued");
    expected.add(out.run.id);
    if (i < DUPES) {
      const dup = await queue.insertRun(db, { agent, project: { id: agent.projectId! }, role: "taller", taskKey: key, trigger: "event", reason: "load again", summary: "queued: event load" });
      assert.equal(dup.kind, "coalesced");
      coalesced += 1;
    }
  }
  assert.equal(coalesced, DUPES);
  resetWriteLockStats();

  const violations: string[] = [];
  const admitMs: number[] = [];
  const waitMs: number[] = [];
  let stop = false;
  const checker = (async () => {
    while (!stop) {
      for (const v of await checkRunnerInvariants(db)) violations.push(`${v.code} ${v.detail}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
  // PLA-I60-8 (T8): a worker on "another machine": no database, only the routes, with its own token.
  const hosted = projectRows.filter((p) => Number(p.slug.slice(4)) < REMOTE_PROJECTS).map((p) => p.slug);
  const { token } = await remote.issueWorkerToken(db, { id: "r1:remote", machine: "r1.example", projects: hosted, capacity: 40 });
  const remoteRoot = path.join(scratch, "remote");
  const remoteWorker = new RemoteWorker({
    server: "http://plania.test",
    token,
    id: "r1:remote",
    capacity: 40,
    repos: Object.fromEntries(hosted.map((s) => [s, path.join(scratch, "repos", s)])),
    root: remoteRoot,
    home: scratch,
    logDir: path.join(scratch, "remote-logs"),
    tmpDir: path.join(scratch, "remote-tmp"),
    env: { PATH: "/usr/bin:/bin", HOME: scratch },
    fetch: (async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      const res = await app.request(new URL(url).pathname, init);
      return { status: res.status, json: () => res.json() };
    }) as never,
    git: async (args: string[], cwd: string) => {
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(remoteRoot)) ?? cwd, { recursive: true });
      if (args[0] === "rev-parse" && args.includes("--abbrev-ref")) return { code: 0, stdout: "plania/x\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: () => new FakeChild(++pid),
    kill: () => undefined,
    command: () => "/fake/claude",
    machine: async () => ({ freeMb: 99_999, freeDiskGb: 999 }),
    // PLANIA_LOAD_DEBUG=1 prints what the remote worker logs (refused admits, finish retries).
    log: (line: string) => (process.env.PLANIA_LOAD_DEBUG ? console.error(`[r1] ${line}`) : undefined),
  });
  const remoteLoop = (async () => {
    let beat = 0;
    while (!stop) {
      await remoteWorker.admitOnce().catch((e: unknown) => violations.push(`remote admit: ${String(e)}`));
      if (Date.now() - beat > 500) {
        beat = Date.now();
        await remoteWorker.heartbeat().catch((e: unknown) => violations.push(`remote heartbeat: ${String(e)}`));
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    await remoteWorker.waitForAll();
  })();
  const workers = ["w1:main", "w2:main", "w3:main", "w4:main"];
  const lost = "w4:main";
  let w4Alive = true;
  const remaining = async () => Number((await raw.query(`select count(*) from agent_runs where status in ('queued', 'starting', 'running')`)).rows[0].count);
  const loops = workers.map(async (w) => {
    const deps = depsFor(w);
    const pause = admitPause(SEED, w);
    while (!stop) {
      if (w === lost && !w4Alive) break;
      const r = await runner.admit(db, new Date(), deps as never).catch((e: unknown) => {
        violations.push(`admit ${w}: ${String(e)}`);
        return null;
      });
      if (r?.txMs != null) admitMs.push(r.txMs);
      if (r?.waitMs != null) waitMs.push(r.waitMs);
      await new Promise((r) => setTimeout(r, pause()));
    }
  });
  // MCP traffic: 50 agents each writing a note every ~250 ms (about 20 times what hundreds of real agents send), so
  // the global write lock's wait and hold are measured under load (spec 6.12, the gate for T7).
  const { writeTx } = await import("../src/mcp/tx.js");
  const notes = Array.from({ length: 50 }, async (_, i) => {
    const p = projectRows[i % projectRows.length]!;
    const pause = notePause(SEED, i);
    while (!stop) {
      await writeTx(db, p, { actor: { agent: `load-${i}`, session_id: `load-${i}` }, tool: "load.note" }, async (_tx, emit) => {
        await emit("note", null, { text: `nota ${i}` });
      }).catch((e: unknown) => violations.push(`write ${i}: ${String(e)}`));
      await new Promise((r) => setTimeout(r, pause()));
    }
  });
  // Chaos: a restart (live memory dropped; the fake children still finish), then a worker that stops renewing.
  setTimeout(() => runner.resetRunnerForTests(), 1500);
  setTimeout(() => {
    w4Alive = false;
    void raw.query(`update agent_runs set lease_until = now() - interval '5 minutes' where worker_id = $1 and status = 'running'`, [lost]);
  }, 3000);
  const deadline = Date.now() + 540_000;
  let shown = Date.now();
  while ((await remaining()) > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    if (process.env.PLANIA_LOAD_DEBUG && Date.now() - shown > 15_000) {
      shown = Date.now();
      console.error(`[load] ${JSON.stringify((await raw.query(`select status, coalesce(worker_id, '-') as w, coalesce(held_code, '-') as h, count(*)::int as n from agent_runs where status in ('queued','starting','running') group by 1, 2, 3`)).rows)} remote live ${remoteWorker.live.size} pending ${remoteWorker.pending.size} admissions ${admitMs.length} violations ${violations.length} ${violations.slice(0, 2).join(" | ").slice(0, 600)}`);
    }
  }
  await runner.waitForAllRuns();
  await new Promise((r) => setTimeout(r, 500));
  stop = true;
  await Promise.all([...loops, checker, ...notes, remoteLoop]);

  assert.deepEqual(violations, []);
  assert.equal(await remaining(), 0, "every run ended");
  const ended = (await raw.query(`select id, status from agent_runs`)).rows as { id: string; status: string }[];
  for (const r of ended) assert.ok(expected.has(r.id), "no run beyond the ones queued");
  assert.equal(ended.length, expected.size, "exactly one row per work item");
  assert.ok(ended.every((r) => ["ok", "fail", "stopped", "skipped"].includes(r.status)));
  const hb = Number((await raw.query(`select count(*) from heartbeat_runs`)).rows[0].count);
  assert.equal(hb, ended.length, "each run finished (or was ended) exactly once");
  assert.equal(Number((await raw.query(`select count(*) from run_locks`)).rows[0].count), 0, "no lock left behind");
  const sorted = [...admitMs].sort((a, b) => a - b);
  const p95 = Math.round(sorted[Math.floor(sorted.length * 0.95)]!);
  const p50 = Math.round(sorted[Math.floor(sorted.length * 0.5)]!);
  const waits = [...waitMs].sort((a, b) => a - b);
  const wait95 = Math.round(waits[Math.floor(waits.length * 0.95)] ?? 0);
  const lock = writeLockStats();
  // The remote worker ran only runs of the projects it hosts, and ran some.
  const byRemote = (await raw.query(`select p.slug from agent_runs r join projects p on p.id = r.project_id where r.worker_id = 'r1:remote'`)).rows.map((r) => r.slug as string);
  assert.ok(byRemote.length > 0, "the remote worker ran runs");
  assert.ok(byRemote.every((s) => hosted.includes(s)), "only its own projects");
  const lostRuns = ended.filter((r) => r.status === "fail").length;
  console.log(JSON.stringify({ seed: SEED, remote_runs: byRemote.length, runs_total: ended.length, coalesced, admission_p50_ms: p50, admission_p95_ms: p95, admit_lock_wait_p95_ms: wait95, admissions: admitMs.length, writelock: lock, failed_or_lost: lostRuns, violations: violations.length }));
}
