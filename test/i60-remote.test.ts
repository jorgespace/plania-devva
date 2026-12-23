// PLA-I60-8 (T8): a runner worker on another machine. Throwaway DB, fake values only. The worker talks to the real
// routes (app.request stands in for the network) with its own token; its child is a fake claude that prints a result.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_LOOP = "off";
process.env.PLANIA_RUNNER_TOKEN = "t";
process.env.PLANIA_PROMPTS_PROJECT = "rem";
process.env.CLAUDE_CODE_BIN = "/fake/claude";
process.env.PLANIA_REMOTE_MCP_URL = "https://plania.lan.example:8443/mcp";

const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const runner = await import("../src/runner/runner.js");
const queue = await import("../src/runner/queue.js");
const remote = await import("../src/runner/remote.js");
const { RemoteWorker } = await import("../src/runner/remote-worker.js");
const { checkRunnerInvariants } = await import("../src/runner/invariants.js");
const { agents } = await import("../src/db/schema.js");
const { eq } = await import("drizzle-orm");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
const scratch = mkdtempSync(path.join(tmpdir(), "plania-remote-"));
const remoteRoot = path.join(scratch, "remote-root");
// The server keeps a copy of each remote run's stream in its run log folder: here, under the scratch folder.
process.env.HOME = scratch;

// A fake claude: prints a success result after `ms`, or waits for a signal when ms is null.
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  constructor(readonly pid: number, ms: number | null) {
    super();
    if (ms != null) setTimeout(() => this.end(0, null), ms);
  }
  end(code: number | null, signal: NodeJS.Signals | null) {
    if (this.killed) return;
    this.killed = true;
    const result = { type: "result", subtype: "success", is_error: false, num_turns: 2, session_id: "rs", result: "OK", modelUsage: { "claude-opus-5-5": { inputTokens: 3, outputTokens: 4, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } };
    this.stdout.write(`${JSON.stringify(result)}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, signal));
  }
}
let pid = 300_000;
const children = new Map<number, FakeChild>();
const spawned = new Map<number, string[]>();
const spawnWith = (ms: number | null) => (_cmd: string, args: string[]) => {
  const c = new FakeChild(++pid, ms);
  spawned.set(c.pid, args);
  children.set(c.pid, c);
  return c;
};
const killChild = (p: number, signal: NodeJS.Signals) => children.get(p)?.end(null, signal);

const viaApp = (async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
  const res = await app.request(new URL(url).pathname, init);
  return { status: res.status, json: () => res.json() };
}) as never;

const localDeps = {
  env: { ...process.env, HOME: scratch, PLANIA_WORKER_ID: "here:main", PLANIA_WORKER_MAX_RUNS: "10" } as NodeJS.ProcessEnv,
  logDir: path.join(scratch, "logs"),
  tmpDir: path.join(scratch, "tmp"),
  worktreeRoot: path.join(scratch, "worktrees"),
  graceMs: 10,
  liveFlushMs: 60_000,
  footprints: false,
  git: async () => ({ code: 0, stdout: "", stderr: "" }),
  spawn: spawnWith(30),
  kill: () => undefined,
  reportTokens: async () => undefined,
  probeUsage: async () => null,
  machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
};

const workerWith = (token: string, ms: number | null, id = "mini:main") =>
  new RemoteWorker({
    server: "http://plania.test",
    token,
    id,
    capacity: 3,
    repos: { rem: path.join(scratch, "repos", "rem") },
    root: remoteRoot,
    home: path.join(scratch, "remote-home"),
    logDir: path.join(scratch, "remote-logs"),
    tmpDir: path.join(scratch, "remote-tmp"),
    env: { PATH: "/usr/bin:/bin", HOME: path.join(scratch, "remote-home") },
    fetch: viaApp,
    // The copy: a fake git that answers every command; the folder is made by ensureWorktree's own mkdir.
    git: async (args: string[], cwd: string) => {
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(remoteRoot)) ?? cwd, { recursive: true });
      if (args[0] === "rev-parse" && args.includes("--abbrev-ref")) return { code: 0, stdout: `${args.at(-1) === "HEAD" ? "plania/rem-1" : ""}\n`, stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: spawnWith(ms),
    kill: killChild,
    command: () => "/fake/claude",
    machine: async () => ({ freeMb: 8000, freeDiskGb: 100 }),
    log: () => undefined,
  });

let token = "";
let remId = "";
let locId = "";

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  await raw.query(`update runner_settings set max_concurrent = 20, cooldown_minutes = 0, max_starts_per_minute = 600, est_pct_per_run = 0`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, now() + interval '3 hours')`);
  const actor = JSON.stringify({ agent: "test", session_id: "s" });
  const make = async (slug: string, prefix: string) => {
    const repo = path.join(scratch, "repos", slug);
    mkdirSync(repo, { recursive: true });
    const id = (await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ($1, $1, $2, false, $3) returning id`, [slug, prefix, JSON.stringify({ local: { repo_path: repo }, runner: { max_concurrent: 4, max_per_agent: 4, consulta_slots: 1 } })])).rows[0].id as string;
    await raw.query(`insert into agents (slug, name, role, kind, adapter, adapter_config, role_template, project_id) values ($1, $1, 'taller', 'bot', 'claude_code', '{"command_env":"CLAUDE_CODE_BIN"}', 'taller', $2)`, [`taller-${slug}`, id]);
    return id;
  };
  remId = await make("rem", "REM");
  locId = await make("loc", "LOC");
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', $2)`, [remId, actor]);
  token = (await remote.issueWorkerToken(db, { id: "mini:main", machine: "mini.local", projects: ["rem"], capacity: 3 })).token;
});

beforeEach(async () => {
  await raw.query(`delete from run_locks`);
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from heartbeat_runs`);
  await raw.query(`delete from tasks`);
  await raw.query(`update runner_workers set seen_at = now(), draining = false where id = 'mini:main'`);
  runner.resetRunnerForTests();
});

after(async () => {
  rmSync(scratch, { recursive: true, force: true });
  await raw?.end();
});

const queueRun = async (projectId: string, key: string) => {
  const [agent] = await sqlDb().select().from(agents).where(eq(agents.projectId, projectId)).limit(1);
  await raw.query(`insert into tasks (project_id, key, kind, title, status, scope, version) values ($1, $2, 'ticket', $3, 'Ready', 's', 1)`, [projectId, key, `Trabajo ${key}`]);
  const out = await queue.insertRun(db, { agent: agent!, project: { id: projectId }, role: "taller", taskKey: key, trigger: "event", reason: "remote test", summary: "queued: event" });
  assert.equal(out.kind, "queued");
  return (out as { run: { id: string } }).run.id;
};
const statusOf = async (id: string) => (await raw.query(`select status, worker_id, pid, stop_reason, summary from agent_runs where id = $1`, [id])).rows[0];
const post = (route: string, body: unknown, bearer: string | null = token) =>
  app.request(`/api/runner/${route}`, { method: "POST", headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) });
const admitBody = { worker: "mini:main", capacity: 3, projects: ["rem"], free_mb: 8000, free_disk_gb: 100, root: "/tmp/r", home: "/tmp/h" };

test("I60-8 #1: only the worker's own token opens the routes, and only for its own id", async () => {
  assert.equal((await post("admit", admitBody, null)).status, 401);
  assert.equal((await post("admit", admitBody, "plw_wrong")).status, 401);
  assert.equal((await post("admit", admitBody, process.env.MCP_BEARER_TOKEN!)).status, 401, "an MCP token is not a worker token");
  assert.equal((await post("admit", { ...admitBody, worker: "other:main" })).status, 403);
  assert.equal((await post("admit", { ...admitBody, root: "relative" })).status, 400);
  // The token is kept as a sha256 only.
  const row = (await raw.query(`select token_hash, remote, projects from runner_workers where id = 'mini:main'`)).rows[0];
  assert.equal(row.token_hash, remote.hashWorkerToken(token));
  assert.ok(!JSON.stringify(row).includes(token));
  assert.deepEqual(row.projects, [remId]);
});

test("I60-8 #2: the remote worker admits and finishes runs of its project only; the server's worker leaves those alone", async () => {
  const r1 = await queueRun(remId, "REM-1");
  const r2 = await queueRun(remId, "REM-2");
  const l1 = await queueRun(locId, "LOC-1");
  // The local worker first: it starts the local run and leaves the hosted project's runs queued.
  const local = await runner.admit(db, new Date(), localDeps as never);
  assert.equal(local.started, 1);
  assert.equal((await statusOf(l1)).worker_id, "here:main");
  assert.equal((await statusOf(r1)).status, "queued");
  assert.equal((await statusOf(r2)).status, "queued");

  const w = workerWith(token, 40);
  assert.equal(await w.admitOnce(), 2);
  for (const id of [r1, r2]) {
    const s = await statusOf(id);
    assert.equal(s.worker_id, "mini:main");
    assert.equal(s.status, "running", "the heartbeat after the spawn named the process");
    assert.ok(s.pid >= 300_000);
  }
  assert.deepEqual(await checkRunnerInvariants(db), []);
  // The run's files came over with the worker's own temp folder in place of the server's.
  const entry = w.live.get(r1)!;
  const mcp = JSON.parse(readFileSync(path.join(entry.tmp, "mcp.json"), "utf8"));
  assert.match(JSON.stringify(mcp), /plania\.lan\.example:8443\/mcp/);
  assert.ok(entry.launch.args.some((a) => a.includes(remote.TMP_MARK)), "the package names no server folder");
  const args = spawned.get(entry.proc.pid!)!;
  assert.ok(args.some((a) => a.includes(entry.tmp)), "the spawned args point at the worker's temp folder");
  assert.ok(!args.some((a) => a.includes(remote.TMP_MARK)));
  // No path of the server's own Plania checkout travels: hook scripts read ROOT_MARK, filled with the worker's checkout.
  for (const f of entry.launch.files) if (f.content) assert.ok(!f.content.includes(remote.PLANIA_ROOT + path.sep), f.path);
  assert.ok(entry.launch.cwd.startsWith(remoteRoot), "the copy is under the worker's root");
  assert.equal((entry.launch.env.PLANIA_RUNNER_TOKEN ?? "").length > 10, true, "the run's own token, not the runner's");
  assert.notEqual(entry.launch.env.PLANIA_RUNNER_TOKEN, "t");

  await w.waitForAll();
  await runner.waitForAllRuns();
  for (const id of [r1, r2]) assert.equal((await statusOf(id)).status, "ok");
  assert.equal(Number((await raw.query(`select count(*) from run_locks`)).rows[0].count), 0);
  assert.equal(Number((await raw.query(`select count(*) from heartbeat_runs`)).rows[0].count), 3);
  // A second finish for the same run writes nothing.
  const again = await post("finish", { worker: "mini:main", run_id: r1, exit: { code: 0, signal: null }, log: "" });
  assert.deepEqual(await again.json(), { finished: false });
  assert.equal(Number((await raw.query(`select count(*) from heartbeat_runs`)).rows[0].count), 3);
  assert.deepEqual(await checkRunnerInvariants(db), []);
});

test("I60-8 #3: a stop asked on the server reaches the remote run through the heartbeat", async () => {
  const r = await queueRun(remId, "REM-3");
  const w = workerWith(token, null);
  assert.equal(await w.admitOnce(), 1);
  runner.stopRun(r, "detenido desde Compañía");
  await new Promise((res) => setTimeout(res, 50));
  await w.heartbeat();
  await w.waitForAll();
  const s = await statusOf(r);
  assert.equal(s.status, "stopped", s.summary);
});

test("I60-8 #4: a worker that stops calling is reaped as worker lost; its next heartbeat hears the run is gone", async () => {
  const r = await queueRun(remId, "REM-4");
  const w = workerWith(token, null);
  assert.equal(await w.admitOnce(), 1);
  await raw.query(`update agent_runs set lease_until = now() - interval '5 minutes' where id = $1`, [r]);
  // The hosted project stays the remote worker's while it is fresh; age it so the local admission only reaps.
  await raw.query(`update runner_workers set seen_at = now() - interval '10 minutes' where id = 'mini:main'`);
  await runner.admit(db, new Date(), localDeps as never);
  const s = await statusOf(r);
  assert.equal(s.status, "fail");
  assert.equal(s.stop_reason, "worker_lost");
  await w.heartbeat();
  await w.waitForAll();
  assert.equal((await statusOf(r)).status, "fail", "the late finish writes nothing over the reaped row");
  assert.equal(Number((await raw.query(`select count(*) from run_locks`)).rows[0].count), 0);
});

test("I60-8 #5: a stale remote worker no longer holds its project: the server's worker takes the runs", async () => {
  await raw.query(`update runner_workers set seen_at = now() - interval '10 minutes' where id = 'mini:main'`);
  const r = await queueRun(remId, "REM-5");
  const local = await runner.admit(db, new Date(), localDeps as never);
  assert.equal(local.started, 1);
  assert.equal((await statusOf(r)).worker_id, "here:main");
  await runner.waitForAllRuns();
});

test("I60-8 #6: without the LAN address nothing is admitted; a revoked token stops working", async () => {
  const r = await queueRun(remId, "REM-6");
  const saved = process.env.PLANIA_REMOTE_MCP_URL;
  delete process.env.PLANIA_REMOTE_MCP_URL;
  try {
    const res = await post("admit", admitBody);
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: string }).error, "REMOTE_MCP_URL_MISSING");
    assert.equal((await statusOf(r)).status, "queued");
  } finally {
    process.env.PLANIA_REMOTE_MCP_URL = saved;
  }
  const other = (await remote.issueWorkerToken(db, { id: "spare:main", machine: "spare.local", projects: ["rem"] })).token;
  assert.equal((await post("heartbeat", { worker: "spare:main", live: [] }, other)).status, 200);
  assert.equal(await remote.revokeWorkerToken(db, "spare:main"), true);
  assert.equal((await post("heartbeat", { worker: "spare:main", live: [] }, other)).status, 401);
});

test("I60-8 #7: runs that need this machine (QA, a sketch, a trial) are never sent to a remote worker", () => {
  const p = { slug: "rem", settings: {} };
  const base = { lane: "work", role: "taller", workKey: "task:REM-1", trigger: "event", reason: null } as const;
  assert.equal(remote_portable(base, p), true);
  assert.equal(remote_portable({ ...base, role: "qa" }, p), false);
  assert.equal(remote_portable({ ...base, lane: "sketch" }, p), false);
  assert.equal(remote_portable({ ...base, trigger: "trial", workKey: "trial:x" }, p), false);
  assert.equal(remote_portable({ ...base, reason: "[pregunta] ¿Por qué?" }, p), false);
  assert.equal(remote_portable(base, { slug: "rem", settings: { sealed: { runs: "all" } } as never }), false);
  assert.equal(remote_portable({ ...base, lane: "consulta", workKey: "consulta:x", trigger: "consulta" }, p), true);
});
const { remotePortable: remote_portable } = await import("../src/runner/remote-hosting.js");

test("I60-8 #8: a worker serves only the projects it says it has a copy of, and cannot raise its own capacity", async () => {
  const r = await queueRun(remId, "REM-8");
  const res = await post("admit", { ...admitBody, capacity: 40, projects: [] });
  assert.equal(res.status, 200);
  const row = (await raw.query(`select capacity, serving from runner_workers where id = 'mini:main'`)).rows[0];
  assert.equal(row.capacity, 3, "the capacity set with the token stays");
  assert.deepEqual(row.serving, [], "no copy of rem on the worker: it serves nothing");
  // The token allows rem but the worker has no copy: the server's worker takes the run instead of starving it.
  const local = await runner.admit(db, new Date(), localDeps as never);
  assert.equal(local.started, 1);
  assert.equal((await statusOf(r)).worker_id, "here:main");
  await runner.waitForAllRuns();
  await post("admit", { ...admitBody, projects: ["rem", "nope"] });
  assert.deepEqual((await raw.query(`select serving from runner_workers where id = 'mini:main'`)).rows[0].serving, [remId]);
});

test("I60-8 #9: the lease holds while the copy is made, and a finish the server missed is sent again", async () => {
  const r = await queueRun(remId, "REM-9");
  let finishes = 0;
  let leaseDuringCopy: Date | null = null;
  const base = workerWith(token, 20);
  const w = new RemoteWorker({
    ...(base as unknown as { cfg: ConstructorParameters<typeof RemoteWorker>[0] }).cfg,
    retryMs: 1,
    fetch: (async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      if (url.endsWith("/finish") && ++finishes === 1) throw new Error("network down");
      if (url.endsWith("/finish") && finishes === 2) return { status: 502, json: async () => ({}) };
      return (viaApp as unknown as (u: string, i: typeof init) => Promise<unknown>)(url, init);
    }) as never,
    git: async (args: string[], cwd: string) => {
      if (args[0] === "worktree" && args[1] === "add") {
        mkdirSync(args.find((a) => a.startsWith(remoteRoot)) ?? cwd, { recursive: true });
        // A slow copy: the lease is nearly out, and the heartbeat names the admitted run with no process yet.
        await raw.query(`update agent_runs set lease_until = now() + interval '1 second' where id = $1`, [r]);
        await w.heartbeat();
        leaseDuringCopy = (await raw.query(`select lease_until from agent_runs where id = $1`, [r])).rows[0].lease_until;
      }
      if (args[0] === "rev-parse" && args.includes("--abbrev-ref")) return { code: 0, stdout: `${args.at(-1) === "HEAD" ? "plania/rem-1" : ""}\n`, stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(await w.admitOnce(), 1);
  assert.ok(leaseDuringCopy && (leaseDuringCopy as Date).getTime() > Date.now() + 60_000, "the heartbeat renewed the lease of the run being copied");
  await w.waitForAll();
  assert.equal(finishes, 3, "a network error and a 502, then the server took it");
  assert.equal((await statusOf(r)).status, "ok");
  assert.deepEqual(await checkRunnerInvariants(db), []);
});

// ---- Second review (PR #418): the findings, each pinned.

test("I60-8 #10: heartbeats keep leases, not projects: a worker whose admits fail goes stale and the server takes its runs", async () => {
  await raw.query(`update runner_workers set seen_at = now() - interval '10 minutes' where id = 'mini:main'`);
  assert.equal((await post("heartbeat", { worker: "mini:main", live: [] })).status, 200);
  const saved = process.env.PLANIA_REMOTE_MCP_URL;
  delete process.env.PLANIA_REMOTE_MCP_URL;
  try {
    assert.equal((await post("admit", admitBody)).status, 503);
  } finally {
    process.env.PLANIA_REMOTE_MCP_URL = saved;
  }
  const seen = (await raw.query(`select seen_at < now() - interval '5 minutes' as stale from runner_workers where id = 'mini:main'`)).rows[0];
  assert.equal(seen.stale, true, "neither the heartbeat nor a failed admit marked the worker seen");
  const r = await queueRun(remId, "REM-10");
  assert.equal((await runner.admit(db, new Date(), localDeps as never)).started, 1);
  assert.equal((await statusOf(r)).worker_id, "here:main");
  await runner.waitForAllRuns();
  // A full worker still calls admit (capacity 0): it stays fresh and keeps its projects, and nothing is admitted.
  const r2 = await queueRun(remId, "REM-10b");
  const full = await post("admit", { ...admitBody, capacity: 0 });
  assert.deepEqual(((await full.json()) as { launches: unknown[] }).launches, []);
  assert.equal((await raw.query(`select seen_at > now() - interval '1 minute' as fresh from runner_workers where id = 'mini:main'`)).rows[0].fresh, true);
  assert.equal((await runner.admit(db, new Date(), localDeps as never)).started, 0);
  assert.equal((await statusOf(r2)).status, "queued", "the fresh worker's project waits for it");
});

test("I60-8 #11: the company and project switches stop remote runs through their rows", async () => {
  const r = await queueRun(remId, "REM-11");
  const w = workerWith(token, null);
  assert.equal(await w.admitOnce(), 1);
  await raw.query(`update projects set runs_paused = true where id = $1`, [remId]);
  try {
    await runner.enforceLive(db, new Date());
    assert.equal((await raw.query(`select stop_requested from agent_runs where id = $1`, [r])).rows[0].stop_requested, "project paused");
  } finally {
    await raw.query(`update projects set runs_paused = false where id = $1`, [remId]);
  }
  await w.heartbeat();
  await w.waitForAll();
  assert.equal((await statusOf(r)).status, "stopped");

  const r2 = await queueRun(remId, "REM-11b");
  assert.equal(await w.admitOnce().then(() => 1), 1);
  const stopping = runner.stopProjectRuns(remId, "project rem deleted", 5_000, db);
  await new Promise((res) => setTimeout(res, 100));
  await w.heartbeat();
  const n = await stopping;
  assert.ok(n >= 1);
  await w.waitForAll();
  assert.equal((await statusOf(r2)).status, "stopped", "deleting waits for the remote run's end");
});

test("I60-8 #12: a remote run reaped as worker lost loses its MCP token", async () => {
  const r = await queueRun(remId, "REM-12");
  const w = workerWith(token, null);
  assert.equal(await w.admitOnce(), 1);
  const live = async () => Number((await raw.query(`select count(*) from agent_tokens where name = $1 and revoked_at is null`, [`run:${r}`])).rows[0].count);
  assert.equal(await live(), 1);
  await raw.query(`update agent_runs set lease_until = now() - interval '5 minutes' where id = $1`, [r]);
  await raw.query(`update runner_workers set seen_at = now() - interval '10 minutes' where id = 'mini:main'`);
  await runner.admit(db, new Date(), localDeps as never);
  assert.equal((await statusOf(r)).stop_reason, "worker_lost");
  assert.equal(await live(), 0, "the token went with the row");
  await w.heartbeat();
  await w.waitForAll();
});

test("I60-8 #13: the worker's log path is never stored; the server keeps the stream; the session is the worker's own", async () => {
  const r = await queueRun(remId, "REM-13");
  const w = workerWith(token, 300);
  assert.equal(await w.admitOnce(), 1);
  const workerLog = w.live.get(r)!.logPath;
  assert.equal((await raw.query(`select log_path from agent_runs where id = $1`, [r])).rows[0].log_path, null);
  // A heartbeat naming any path stores nothing.
  await post("heartbeat", { worker: "mini:main", live: [{ run_id: r, pid: 1, log_path: "/dev/zero" }] });
  assert.equal((await raw.query(`select log_path from agent_runs where id = $1`, [r])).rows[0].log_path, null);
  await w.waitForAll();
  const row = (await raw.query(`select status, log_path, cwd from agent_runs where id = $1`, [r])).rows[0];
  assert.equal(row.status, "ok");
  assert.ok(row.log_path && row.log_path !== workerLog && readFileSync(row.log_path, "utf8").includes('"type":"result"'), "a copy of the stream on the server");
  const session = (await raw.query(`select cwd from agent_sessions where cwd like '%REM-13'`)).rows[0];
  assert.equal(session.cwd, `mini:main:${row.cwd}`, "resumed only on the worker that has it");
  assert.equal(runner.sessionPlace(null, "/x"), "/x");
});

test("I60-8 #14: a stop asked while the copy is made means the run never starts; tokens only over https; local ids stay local", async () => {
  const r = await queueRun(remId, "REM-14");
  const base = workerWith(token, 20);
  const before = spawned.size;
  const w = new RemoteWorker({
    ...(base as unknown as { cfg: ConstructorParameters<typeof RemoteWorker>[0] }).cfg,
    git: async (args: string[], cwd: string) => {
      if (args[0] === "worktree" && args[1] === "add") {
        mkdirSync(args.find((a) => a.startsWith(remoteRoot)) ?? cwd, { recursive: true });
        runner.stopRun(r, "detenido desde Compañía");
        await new Promise((res) => setTimeout(res, 50));
        await w.heartbeat();
      }
      if (args[0] === "rev-parse" && args.includes("--abbrev-ref")) return { code: 0, stdout: `${args.at(-1) === "HEAD" ? "plania/rem-1" : ""}\n`, stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(await w.admitOnce(), 0);
  assert.equal(spawned.size, before, "no process");
  assert.equal((await statusOf(r)).status, "stopped");

  assert.equal(remote.secureUrl("https://plania.lan:8443/mcp"), true);
  assert.equal(remote.secureUrl("http://localhost:3738/mcp"), true);
  assert.equal(remote.secureUrl("http://192.168.1.5:3738/mcp"), false);
  const saved = process.env.PLANIA_REMOTE_MCP_URL;
  process.env.PLANIA_REMOTE_MCP_URL = "http://192.168.1.5:3738/mcp";
  try {
    const res = await post("admit", admitBody);
    assert.equal(((await res.json()) as { error: string }).error, "REMOTE_MCP_URL_NOT_HTTPS");
  } finally {
    process.env.PLANIA_REMOTE_MCP_URL = saved;
  }
  await raw.query(`insert into runner_workers (id, machine, capacity) values ('here:main', 'here', 4) on conflict (id) do nothing`);
  await assert.rejects(remote.issueWorkerToken(db, { id: "here:main", machine: "x", projects: ["rem"] }), /worker on this machine/);
});
