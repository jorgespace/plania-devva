// PLA-I29: the runner, its limits and kill switches. Every process is a fake child; git is a fake;
// no real claude, no real worktree, no live database (test/helpers.ts throwaway DB).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { TEST_BEARER, ownerCode, resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const writes = await import("../src/mcp/writes.js");
const { runHeartbeat, wakeAgent } = await import("../src/jobs/heartbeat.js");
const runner = await import("../src/runner/runner.js");
const { supervise, childEnv } = await import("../src/runner/process.js");
const { parseStream, parseUsageText } = await import("../src/runner/stream.js");
const { DENY_RULES, deniedBy } = await import("../src/runner/deny.js");
const { checkBase, ensureWorktree, isInside, worktreePathFor } = await import("../src/runner/worktree.js");
const { companyState } = await import("../src/runner/company.js");
const prueba = await import("../src/captures/prueba.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-runner-test-"));
const repo = path.join(scratch, "repos", "micasa");
const repoWorkia = path.join(scratch, "repos", "workia");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i29" } };

// ---- Fakes

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  write(events: unknown[]): void {
    for (const e of events) this.stdout.write(`${JSON.stringify(e)}\n`);
  }
  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, signal));
  }
}

type Spawned = { command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; child: FakeChild };

function fakes(opts: { onSignal?: (child: FakeChild, signal: NodeJS.Signals) => void } = {}) {
  const spawned: Spawned[] = [];
  const signals: { pid: number; signal: NodeJS.Signals }[] = [];
  const reports: { model: string; input: number; output: number; cache_read?: number; cache_create?: number; run_id: string }[] = [];
  let pid = 40_000;
  const byPid = new Map<number, FakeChild>();
  const deps = {
    env: {
      HOME: scratch,
      PATH: "/usr/bin:/bin",
      ANTHROPIC_API_KEY: "sk-ant-buyer-key",
      ANTHROPIC_BASE_URL: "http://127.0.0.1/never",
      anthropic_auth_token: "lowercase-too",
      PLANIA_RUNNER_TOKEN: "runner-token",
      PLANIA_PROMPTS_PROJECT: "micasa",
      CLAUDE_CODE_BIN: "/fake/bin/claude",
      // PLA-I2-13: Plania's own secrets, which no run may receive.
      DATABASE_URL: "postgres://plania-secret",
      MCP_BEARER_TOKEN: "bearer-secret",
      SESSION_SECRET: "session-secret",
      GITHUB_TOKEN: "ghp-secret",
      VAPID_PRIVATE_KEY: "vapid-secret",
    } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: wtRoot,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[]) => {
      if (args[0] === "worktree" && args[1] === "add") {
        const target = args.find((a) => a.startsWith(wtRoot))!;
        mkdirSync(target, { recursive: true });
      }
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "jl/feature\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: (command: string, args: string[], options: { env: NodeJS.ProcessEnv; cwd: string }) => {
      pid += 1;
      const child = new FakeChild(pid);
      byPid.set(pid, child);
      spawned.push({ command, args, env: options.env, cwd: options.cwd, child });
      return child;
    },
    kill: (target: number, signal: NodeJS.Signals) => {
      signals.push({ pid: target, signal });
      const child = byPid.get(target);
      if (child) opts.onSignal?.(child, signal);
    },
    reportTokens: async (_db: unknown, input: { model: string; input: number; output: number; cache_read?: number; cache_create?: number; run_id: string }) => {
      reports.push(input);
      return input;
    },
    probeUsage: async () => null,
  };
  return { deps, spawned, signals, reports };
}

const resultEvent = (models: Record<string, Record<string, number>>, extra: Record<string, unknown> = {}) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  num_turns: 3,
  session_id: "sess-aaaa-1111",
  result: "OK",
  total_cost_usd: 0.13,
  modelUsage: models,
  ...extra,
});

const OPUS = { inputTokens: 2, outputTokens: 4, cacheReadInputTokens: 10835, cacheCreationInputTokens: 16161, webSearchRequests: 0, costUSD: 0.13 };
const HAIKU = { inputTokens: 120, outputTokens: 45, cacheReadInputTokens: 300, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0.01 };

const rateLimit = (status: string, five: number, resetsAt = 1794126000) => ({
  type: "rate_limit_event",
  rate_limit_info: {
    status,
    resetsAt,
    rateLimitType: "five_hour",
    overageStatus: "rejected",
    overageDisabledReason: "org_level_disabled",
    isUsingOverage: false,
    unifiedWindows: { five_hour: { utilization: five, resetsAt }, seven_day: { utilization: 0.19, resetsAt: 1794506400 } },
  },
});

// ---- DB helpers

async function agentId(slug: string): Promise<string> {
  return (await raw.query(`select id from agents where slug = $1`, [slug])).rows[0].id as string;
}
async function projectId(slug: string): Promise<string> {
  return (await raw.query(`select id from projects where slug = $1`, [slug])).rows[0].id as string;
}
async function freshReading(five = 10, status = "allowed"): Promise<void> {
  await raw.query(`delete from plan_readings`);
  await raw.query(
    `insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', $1, $2, 19, now() + interval '3 hours')`,
    [status, five],
  );
}
// A finished run this week that used `tokens` in the project (role product-owner unless given).
async function usedTokens(project: string, tokens: number, role = "research"): Promise<void> {
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, started_at, ended_at, input_tokens, tokens_total, queued_at)
     values ($1, $2, $3, 'ok', now() - interval '1 minute', now() - interval '1 minute', $4, $4, now() - interval '1 minute')`,
    [await agentId("research"), await projectId(project), role, tokens],
  );
}
async function ready(project: string, key: string, title = "Example ticket"): Promise<void> {
  await writes.createTask(db, { project, key, title, scope: "Scope", checks: ["Done"], status: "Ready" } as never, ctx);
}
async function runsOf(slug: string): Promise<{ status: string; summary: string; task_key: string | null }[]> {
  return (
    await raw.query(
      `select hr.status, hr.summary, hr.task_key from heartbeat_runs hr join agents a on a.id = hr.agent_id where a.slug = $1 order by hr.started_at, hr.id`,
      [slug],
    )
  ).rows;
}
const wake = (slug: string, deps: unknown, taskKey?: string, trigger?: "cadence" | "owner") =>
  wakeAgent(db, { agent: slug, taskKey, now: new Date(), trigger }, { runner: deps as never });

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  mkdirSync(repoWorkia, { recursive: true });
  await raw.query(`update agents set heartbeat_minutes = null, adapter = 'none', adapter_config = '{}'::jsonb`);
  // housi = PO of micasa, workia = PO of workia, taller = Taller. All claude_code, no cadence lock.
  await raw.query(`update agents set adapter = 'claude_code' where slug in ('housi', 'workia', 'taller', 'zigzag')`);
  await raw.query(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $1::text)) where slug = 'micasa'`, [repo]);
  await raw.query(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $1::text)) where slug = 'workia'`, [repoWorkia]);
  const actor = JSON.stringify({ agent: "test", session_id: "s" });
  for (const title of ["Prompt: Product owner", "Prompt: Taller", "Prompt: Research", "Prompt: Artist", "Prompt: Asistente"]) {
    await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, $2, $3, $4)`, [await projectId("micasa"), title, `# ${title}\nNever main.`, actor]);
  }
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the MiCasa beta', 'first users'), ($2, 'Workia goal', '')`, [
    await projectId("micasa"),
    await projectId("workia"),
  ]);
});

beforeEach(async () => {
  await runner.waitForAllRuns();
  runner.resetRunnerForTests();
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from agent_sessions`);
  await raw.query(`delete from heartbeat_runs`);
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 1, cooldown_minutes = 0, plan_guard_pct = 70, guard_override = false, reserve_tokens = 1000`);
  await raw.query(`update projects set runs_paused = false where slug in ('micasa', 'workia')`);
  await raw.query(`delete from tasks where key like 'RUN-%'`);
  await freshReading(10);
});

after(async () => {
  await runner.waitForAllRuns();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- PLA-I29-2: the runner

// PLA-I2-13: was "0 ANTHROPIC_* keys". Claude's own variables now pass unchanged; Plania's secrets never do.
test("I29-2 #1 / I2-13 #1 #2: the child env keeps Claude's sign-in, holds no Plania secret, and the args are the headless set", async () => {
  const f = fakes();
  await ready("micasa", "RUN-ENV");
  const res = await wake("taller", f.deps, "RUN-ENV");
  assert.equal(res.reason, "ok");
  assert.equal(f.spawned.length, 1);
  const { env, args, command, cwd } = f.spawned[0]!;
  assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-buyer-key", "the machine's key reaches the run unchanged");
  assert.equal(env.ANTHROPIC_BASE_URL, "http://127.0.0.1/never");
  for (const k of ["DATABASE_URL", "MCP_BEARER_TOKEN", "SESSION_SECRET", "GITHUB_TOKEN", "VAPID_PRIVATE_KEY", "PLANIA_PROMPTS_PROJECT"]) assert.equal(env[k], undefined, k);
  // PLA-I76-1: the run's own token, never the runner's long-lived one.
  assert.notEqual(env.PLANIA_RUNNER_TOKEN, "runner-token");
  assert.match(env.PLANIA_RUNNER_TOKEN ?? "", /^pla_/);
  assert.equal(command, "/fake/bin/claude");
  for (const flag of ["-p", "--verbose", "--strict-mcp-config", "--settings", "--mcp-config", "--max-turns", "--append-system-prompt-file"]) {
    assert.equal(args.includes(flag), true, flag);
  }
  assert.deepEqual(args.slice(args.indexOf("--output-format"), args.indexOf("--output-format") + 2), ["--output-format", "stream-json"]);
  assert.deepEqual(args.slice(args.indexOf("--permission-mode"), args.indexOf("--permission-mode") + 2), ["--permission-mode", "auto"]);
  assert.deepEqual(args.slice(args.indexOf("--permission-prompts"), args.indexOf("--permission-prompts") + 2), ["--permission-prompts", "none"]);
  assert.equal(args.includes("-w"), false);
  assert.equal(cwd.startsWith(wtRoot), true);
  // Same helper, direct.
  assert.equal(Object.keys(childEnv({ ANTHROPIC_API_KEY: "x", Anthropic_Model: "y", HOME: "/h", PLANIA_STRIP_ANTHROPIC_ENV: "1" })).join(","), "HOME");
  assert.equal(Object.keys(childEnv({ ANTHROPIC_API_KEY: "x", HOME: "/h", DATABASE_URL: "d" })).sort().join(","), "ANTHROPIC_API_KEY,HOME");
  f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
});

// PLA-334 check 1: a product owner's work run plans and never writes the app's code. Its settings refuse editing a
// file, committing, pushing and opening a PR, and keep the plan writes it needs; Taller's run keeps editing.
test("PLA-334 #1: a product owner work run that tries to edit a file of the app is refused by the run's wall", async () => {
  const denyOf = (args: string[]) => (JSON.parse(readFileSync(args[args.indexOf("--settings") + 1]!, "utf8")) as { permissions: { deny: string[] } }).permissions.deny;
  const f = fakes();
  await ready("micasa", "PO-WALL");
  await wake("housi", f.deps, "PO-WALL");
  const deny = denyOf(f.spawned[0]!.args);
  for (const [t, c] of [["Edit", "src/app/vista.tsx"], ["Write", "src/app/nueva.tsx"], ["Bash", "git add -A"], ["Bash", "git commit -m x"], ["Bash", "git push -u origin jl/po-wall"], ["Bash", "gh pr create --title x"], ["Bash", "sed -i s/a/b/ src/app/vista.tsx"], ["mcp__plania__open_pr", null], ["mcp__plania__finish", null]] as const) {
    assert.notEqual(deniedBy(t, c, deny), null, `${t} ${c ?? ""}`);
  }
  for (const [t, c] of [["mcp__plania__set_task", null], ["mcp__plania__create_task", null], ["mcp__plania__propose", null], ["Read", "src/app/vista.tsx"], ["Bash", "git status"], ["Bash", "git diff"]] as const) {
    assert.equal(deniedBy(t, c, deny), null, `${t} ${c ?? ""} stays open to the PO`);
  }
  f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();

  // Taller's run on the same project still edits, commits and pushes.
  const g = fakes();
  await ready("micasa", "PO-WALL-T");
  await wake("taller", g.deps, "PO-WALL-T");
  const tallerDeny = denyOf(g.spawned[0]!.args);
  for (const [t, c] of [["Edit", "src/app/vista.tsx"], ["Bash", "git commit -m x"], ["Bash", "git push -u origin jl/po-wall-t"]] as const) assert.equal(deniedBy(t, c, tallerDeny), null, `${t} ${c}`);
  g.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  g.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
});

// PLA-I2-9 check 3: a run of Plania itself (the project's repo is the running server's checkout) carries the rules
// that keep it off the live database, and does not start when its folder points at that database.
test("I2-9 #3: a run of Plania itself gets the live-database rules, and refuses to start pointed at the live database", async () => {
  const LIVE = "postgres://owner@localhost:5432/plania";
  const f = fakes();
  const deps = { ...f.deps, serverRoot: repo, env: { ...f.deps.env, DATABASE_URL: LIVE } };
  await ready("micasa", "SELF-RUN");
  const res = await wake("taller", deps, "SELF-RUN");
  assert.equal(res.reason, "ok");
  const { args, env } = f.spawned[0]!;
  const deny = (JSON.parse(readFileSync(args[args.indexOf("--settings") + 1]!, "utf8")) as { permissions: { deny: string[] } }).permissions.deny;
  for (const cmd of ["psql plania", "pnpm db:migrate", "pnpm server:restart", "DATABASE_URL=postgres://localhost/plania pnpm dev"]) assert.notEqual(deniedBy("Bash", cmd, deny), null, cmd);
  // PLA-I103-16: the run's environment has no route to the live store: its prefix is the run folder's own throwaway
  // store, and a dev server it starts runs no jobs and wakes nobody.
  const { runStorePrefix } = await import("../src/self/plania-self.js");
  const own = runStorePrefix(f.spawned[0]!.cwd);
  assert.match(own, /^t_run_[0-9a-f]{6}$/);
  assert.deepEqual([env.PLANIA_DEVVA_PREFIX, env.PLANIA_JOBS, env.PLANIA_EVENT_WAKES], [own, "0", "0"]);
  assert.equal(env.DATABASE_URL, undefined);
  for (const k of ["MCP_BEARER_TOKEN", "SESSION_SECRET"]) assert.equal(env[k], undefined, k);
  f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();

  // Any other project's run: no such rules.
  const g = fakes();
  await ready("micasa", "OTHER-RUN");
  await wake("taller", { ...g.deps, env: { ...g.deps.env, DATABASE_URL: LIVE } }, "OTHER-RUN");
  const otherArgs = g.spawned[0]!.args;
  const otherDeny = (JSON.parse(readFileSync(otherArgs[otherArgs.indexOf("--settings") + 1]!, "utf8")) as { permissions: { deny: string[] } }).permissions.deny;
  assert.equal(deniedBy("Bash", "pnpm db:migrate", otherDeny), null);
  // PLA-I103-16: and no store name of Plania's choosing: another project's run is as before.
  for (const k of ["PLANIA_DEVVA_PREFIX", "PLANIA_JOBS"]) assert.equal(g.spawned[0]!.env[k], undefined, k);
  g.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  g.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();

  // The check: an env file in the run's folder that points at the live database stops the run before it starts.
  const h = fakes();
  await ready("micasa", "SELF-BAD");
  const cwd = worktreePathFor(wtRoot, "micasa", "SELF-BAD");
  mkdirSync(cwd, { recursive: true });
  writeFileSync(path.join(cwd, ".env"), "PLANIA_DEVVA_PREFIX=plania\n");
  const bad = await wake("taller", { ...h.deps, serverRoot: repo, env: { ...h.deps.env, DATABASE_URL: LIVE } }, "SELF-BAD");
  assert.equal(h.spawned.length, 0, "no process started");
  const [row] = (await raw.query(`select status, summary from agent_runs where task_key = 'SELF-BAD' order by queued_at desc limit 1`)).rows as { status: string; summary: string }[];
  assert.equal(row!.status, "fail", JSON.stringify(bad));
  assert.match(row!.summary, /\.env in the run's folder points at the live store/);
});

// PLA-158 (F-31): a builder's run on a project whose copies have their own bases works on <db>_taller, made once from
// the app's base; the app's database never reaches the run. Other roles and projects without the setting: unchanged.
test("PLA-158 F-31: a Taller run gets the app's database variable pointed at <db>_taller, made from the app's base when missing", async () => {
  const APP = "postgres://dev@localhost:5432/appdb";
  const execs: { command: string; env: NodeJS.ProcessEnv }[] = [];
  let made = false;
  prueba.setPruebaDeps({
    footprints: false,
    readPg: async () => ({ ok: false }),
    exec: async (command: string, opts: { env?: NodeJS.ProcessEnv }) => {
      execs.push({ command, env: opts.env ?? {} });
      if (command.includes("select datname")) return { code: 0, stdout: made ? "appdb_taller\n" : "", stderr: "" };
      if (command.includes("create database appdb_taller")) made = true;
      return { code: 0, stdout: "", stderr: "" };
    },
  } as never);
  writeFileSync(path.join(repo, ".env"), `DATABASE_URL=${APP}\n`);
  const plain = (await raw.query(`select settings from projects where slug = 'micasa'`)).rows[0].settings;
  await raw.query(`update projects set settings = settings || $1::jsonb where slug = 'micasa'`, [JSON.stringify({ capture: { base_url: "http://localhost:3000", pages: [{ path: "/" }], database: { env_var: "DATABASE_URL", migrate_command: "pnpm db:migrate" } } })]);
  try {
    const f = fakes();
    await ready("micasa", "RUN-TALLER-DB");
    assert.equal((await wake("taller", f.deps, "RUN-TALLER-DB")).reason, "ok");
    assert.equal(f.spawned[0]!.env.DATABASE_URL, "postgres://dev@localhost:5432/appdb_taller", "the run's own base, never the app's");
    assert.ok(execs.some((e) => e.command.includes("create database appdb_taller") && e.env.PLANIA_BASE_URL === APP && e.env.PLANIA_NEW_URL === "postgres://dev@localhost:5432/appdb_taller"));
    assert.ok(execs.every((e) => !e.command.includes(APP)), "the URLs go in the environment, never in the command line");
    f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
    f.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();

    // The next run finds it made and does not copy it again.
    const creates = execs.filter((e) => e.command.includes("create database")).length;
    const g = fakes();
    await ready("micasa", "RUN-TALLER-DB2");
    await wake("taller", g.deps, "RUN-TALLER-DB2");
    assert.equal(g.spawned[0]!.env.DATABASE_URL, "postgres://dev@localhost:5432/appdb_taller");
    assert.equal(execs.filter((e) => e.command.includes("create database")).length, creates);
    g.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
    g.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();

    // Another role on the same project: unchanged (no app database variable at all).
    const h = fakes();
    await ready("micasa", "RUN-TALLER-DB3");
    await wake("housi", h.deps, "RUN-TALLER-DB3");
    assert.equal(h.spawned[0]!.env.DATABASE_URL, undefined);
    h.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
    h.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();

    // A clone that cannot be made stops the run before it starts, rather than run on the app's database.
    made = false;
    prueba.setPruebaDeps({ footprints: false, readPg: async () => ({ ok: false }), exec: async (command: string) => ({ code: command.includes("create database") ? 1 : 0, stdout: "", stderr: "no" }) } as never);
    const k = fakes();
    await ready("micasa", "RUN-TALLER-DB4");
    await wake("taller", k.deps, "RUN-TALLER-DB4");
    assert.equal(k.spawned.length, 0, "no process started");
    const [row] = (await raw.query(`select status, summary from agent_runs where task_key = 'RUN-TALLER-DB4' order by queued_at desc limit 1`)).rows as { status: string; summary: string }[];
    assert.equal(row!.status, "fail");
    assert.match(row!.summary, /no taller database/);
  } finally {
    await raw.query(`update projects set settings = $1::jsonb where slug = 'micasa'`, [JSON.stringify(plain)]);
    rmSync(path.join(repo, ".env"), { force: true });
    prueba.setPruebaDeps({});
  }

  // A project without settings.capture.database: a Taller run is unchanged.
  const execsBefore = execs.length;
  const m = fakes();
  await ready("micasa", "RUN-TALLER-DB5");
  await wake("taller", m.deps, "RUN-TALLER-DB5");
  assert.equal(m.spawned[0]!.env.DATABASE_URL, undefined);
  assert.equal(execs.length, execsBefore, "no database command");
  m.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  m.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
});

test("I29-2 #2: the timeout sends SIGINT, then SIGTERM, then SIGKILL, in that order", async () => {
  const sent: NodeJS.Signals[] = [];
  const child = new FakeChild(777);
  const proc = supervise({
    command: "claude",
    args: [],
    cwd: scratch,
    env: {},
    logPath: path.join(scratch, "logs", "timeout.jsonl"),
    timeoutMs: 10,
    graceMs: 15,
    spawn: () => child,
    kill: (_pid, signal) => {
      sent.push(signal);
      if (signal === "SIGKILL") child.exit(null, "SIGKILL");
    },
  });
  const exit = await proc.done;
  assert.deepEqual(sent, ["SIGINT", "SIGTERM", "SIGKILL"]);
  assert.equal(exit.timedOut, true);

  // A child that exits on SIGTERM never gets SIGKILL.
  const sent2: NodeJS.Signals[] = [];
  const child2 = new FakeChild(778);
  const proc2 = supervise({
    command: "claude",
    args: [],
    cwd: scratch,
    env: {},
    logPath: null,
    timeoutMs: 5,
    graceMs: 15,
    spawn: () => child2,
    kill: (_pid, signal) => {
      sent2.push(signal);
      if (signal === "SIGTERM") child2.exit(143);
    },
  });
  await proc2.done;
  assert.deepEqual(sent2, ["SIGINT", "SIGTERM"]);
});

test("I29-2 #3: modelUsage for 2 models gives one report_tokens call per model with exact counts", async () => {
  const f = fakes();
  await ready("micasa", "RUN-TOK");
  await wake("taller", f.deps, "RUN-TOK");
  const child = f.spawned[0]!.child;
  child.write([
    { type: "system", subtype: "init", session_id: "sess-aaaa-1111" },
    rateLimit("allowed", 0.21),
    resultEvent({ "claude-opus-5-5[1m]": OPUS, "claude-haiku-4-5": HAIKU }),
  ]);
  child.exit(0);
  await runner.waitForAllRuns();
  assert.equal(f.reports.length, 2);
  const byModel = Object.fromEntries(f.reports.map((r) => [r.model, r]));
  assert.deepEqual(
    { input: byModel["claude-opus-5-5[1m]"]!.input, output: byModel["claude-opus-5-5[1m]"]!.output, cr: byModel["claude-opus-5-5[1m]"]!.cache_read, cc: byModel["claude-opus-5-5[1m]"]!.cache_create },
    { input: 2, output: 4, cr: 10835, cc: 16161 },
  );
  assert.deepEqual(
    { input: byModel["claude-haiku-4-5"]!.input, output: byModel["claude-haiku-4-5"]!.output, cr: byModel["claude-haiku-4-5"]!.cache_read, cc: byModel["claude-haiku-4-5"]!.cache_create },
    { input: 120, output: 45, cr: 300, cc: 0 },
  );
  assert.notEqual(f.reports[0]!.run_id, f.reports[1]!.run_id);
  const [run] = (await raw.query(`select status, summary, turns, tokens_total, claude_session_id, cost_usd from agent_runs`)).rows;
  assert.equal(run.status, "ok");
  assert.equal(Number(run.tokens_total), 2 + 4 + 10835 + 16161 + 120 + 45 + 300);
  assert.equal(run.turns, 3);
  assert.equal(run.claude_session_id, "sess-aaaa-1111");
  // PLA-I96-2: the row holds the run's list-price cost, the sum of its models' figures; the summary does not.
  assert.equal(run.cost_usd, 0.14);
  assert.equal(String(run.summary).includes("0.1"), false);
  const hb = await runsOf("taller");
  assert.equal(hb.at(-1)!.status, "ok");
  assert.match(hb.at(-1)!.summary, /^ok: success, 3 turns, session sess-aaa/);
  // The stream's rate_limit_event became the plan reading.
  const reading = (await raw.query(`select status, five_hour_pct, seven_day_pct, source from plan_readings order by at desc limit 1`)).rows[0];
  assert.deepEqual({ ...reading, five_hour_pct: Number(reading.five_hour_pct) }, { status: "allowed", five_hour_pct: 21, seven_day_pct: 19, source: "stream" });
});

test("PLA-I96-2: a resumed session's run records its own tokens and cost, not the session's running total", async () => {
  const f = fakes();
  await ready("micasa", "RUN-OWN");
  await wake("taller", f.deps, "RUN-OWN");
  const child = f.spawned[0]!.child;
  const own = { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 300, cacheCreationInputTokens: 40, costUSD: 0.02 };
  child.write([
    { type: "system", subtype: "init", session_id: "sess-own-1" },
    resultEvent({ "claude-opus-5-5": { ...OPUS, costUSD: 0.5 } }, { session_id: "sess-own-1", model_usage_since_last_result: { "claude-opus-5-5": own } }),
  ]);
  child.exit(0);
  await runner.waitForAllRuns();
  const run = (await raw.query(`select tokens_total, cache_read_tokens, cost_usd from agent_runs where task_key = 'RUN-OWN'`)).rows[0];
  assert.deepEqual({ total: Number(run.tokens_total), cacheRead: Number(run.cache_read_tokens), cost: run.cost_usd }, { total: 343, cacheRead: 300, cost: 0.02 });
  assert.deepEqual(f.reports.filter((r) => r.run_id.includes("/claude-opus-5-5") && r.input === 1).map((r) => [r.input, r.output, r.cache_read, r.cache_create]), [[1, 2, 300, 40]]);
});

test("I29-2 #4: exit 143 with no result is 'fail: no result' with 0 tokens reported", async () => {
  const f = fakes();
  await ready("micasa", "RUN-143");
  await wake("taller", f.deps, "RUN-143");
  const child = f.spawned[0]!.child;
  child.write([{ type: "system", subtype: "init", session_id: "sess-143" }]);
  child.exit(143);
  await runner.waitForAllRuns();
  assert.equal(f.reports.length, 0);
  const [run] = (await raw.query(`select status, summary, tokens_total, usage_known, exit_code from agent_runs`)).rows;
  assert.deepEqual({ ...run, tokens_total: Number(run.tokens_total) }, { status: "fail", summary: "fail: no result", tokens_total: 0, usage_known: true, exit_code: 143 });
  const hb = await runsOf("taller");
  assert.equal(hb.at(-1)!.status, "fail");
  assert.equal(hb.at(-1)!.summary, "fail: no result");
});

test("I29-2: the orphan sweep stops a run left by an earlier server and closes it", async () => {
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, pid, started_at, task_key) values ($1, $2, 'taller', 'running', 99999, now(), 'RUN-ORPH')`,
    [await agentId("taller"), await projectId("micasa")],
  );
  const signals: string[] = [];
  let alive = true;
  const n = await runner.sweepOrphans(db, {
    graceMs: 1,
    probePid: async () => alive,
    kill: (_pid, signal) => {
      signals.push(signal);
      alive = false;
    },
  });
  assert.equal(n, 1);
  assert.deepEqual(signals, ["SIGINT"]);
  const [run] = (await raw.query(`select status, summary, usage_known from agent_runs`)).rows;
  assert.deepEqual(run, { status: "fail", summary: "fail: orphaned (usage unknown)", usage_known: false });
});

test("I29-2: stream and /usage parsers read the spike's real shapes", () => {
  const reader = parseStream(
    [
      JSON.stringify(rateLimit("allowed", 0.83)),
      JSON.stringify({ type: "assistant", message: { id: "m1", usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 9 } } }),
      JSON.stringify(resultEvent({ "claude-opus-5-5[1m]": OPUS }, { num_turns: 1 })),
    ].join("\n"),
  );
  assert.equal(reader.readings[0]!.fiveHourPct, 83);
  assert.equal(reader.readings[0]!.fiveHourResetsAt!.toISOString(), new Date(1794126000 * 1000).toISOString());
  assert.equal(reader.liveTurns, 1);
  assert.equal(reader.result!.models[0]!.cacheCreate, 16161);
  const usage = parseUsageText("Current session: 83% used · resets Nov 8 at 2:20am\nCurrent week (all models): 19% used · resets Nov 12");
  assert.deepEqual([usage!.fiveHourPct, usage!.sevenDayPct], [83, 19]);
});

// ---- PLA-I29-3: role prompts, goal and ticket

test("I29-3 #2 (PLA-I95-6): --append-system-prompt-file on a session's first run, and with --resume after", async () => {
  const f = fakes();
  await ready("micasa", "RUN-RES", "Resume me");
  await wake("taller", f.deps, "RUN-RES");
  const first = f.spawned[0]!;
  assert.equal(first.args.includes("--append-system-prompt-file"), true);
  assert.equal(first.args.includes("--resume"), false);
  const prompt = first.args[first.args.indexOf("-p") + 1]!;
  assert.match(prompt, /Project goal: Ship the MiCasa beta/);
  assert.match(prompt, /Ticket: RUN-RES: Resume me/);
  assert.match(prompt, /sandbox/);
  first.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  first.child.exit(0);
  await runner.waitForAllRuns();

  await wake("taller", f.deps, "RUN-RES");
  const second = f.spawned[1]!;
  // PLA-I95-6: the CLI ignores it until the resumed session is compacted; after that the session's prompt is rendered
  // from it, so it is passed every time.
  assert.equal(second.args.includes("--append-system-prompt-file"), true);
  assert.deepEqual(second.args.slice(second.args.indexOf("--resume"), second.args.indexOf("--resume") + 2), ["--resume", "sess-aaaa-1111"]);
  second.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  second.child.exit(0);
  await runner.waitForAllRuns();
});

test("I29-3 #3: a PO whose project has no goal is 'skipped: no goal'", async () => {
  const f = fakes();
  await raw.query(`update projects set runs_paused = false where slug = 'zigzag'`);
  const res = await wake("zigzag", f.deps);
  assert.equal(res.run!.status, "skipped");
  assert.equal(res.run!.summary, "skipped: no goal");
  assert.equal(f.spawned.length, 0);
  await raw.query(`update projects set runs_paused = true where slug = 'zigzag'`);
});

// ---- PLA-I29-4: worktrees outside the repo

test("I29-4 #1: the worktree path is outside the repo, and a path inside it is refused", async () => {
  const target = worktreePathFor(wtRoot, "micasa", "RUN-WT");
  assert.equal(target.startsWith(repo), false);
  assert.equal(isInside(target, repo), false);
  const inside = await ensureWorktree({ repo, root: path.join(repo, ".claude", "worktrees"), project: "micasa", key: "RUN-WT", branch: "jl/run-wt" }, fakes().deps.git);
  assert.deepEqual(inside, { ok: false, summary: "fail: worktree inside the repo" });
  const made = await ensureWorktree({ repo, root: wtRoot, project: "micasa", key: "RUN-WT", branch: "jl/run-wt" }, fakes().deps.git);
  assert.equal(made.ok, true);
  assert.equal(made.ok && made.path, target);
});

test("I29-4 #3: a runner worktree is removed once its ticket is Done", async () => {
  const f = fakes();
  await ready("micasa", "RUN-DONE");
  await wake("taller", f.deps, "RUN-DONE");
  f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
  const removed: string[][] = [];
  const git = async (args: string[]) => {
    removed.push(args);
    return { code: 0, stdout: "", stderr: "" };
  };
  assert.equal(await runner.cleanupWorktrees(db, { ...f.deps, git }), 0);
  await raw.query(`update tasks set status = 'Done' where key = 'RUN-DONE'`);
  assert.equal(await runner.cleanupWorktrees(db, { ...f.deps, git }), 1);
  assert.deepEqual(removed[0]!.slice(0, 2), ["worktree", "remove"]);
  // PLA-I82-31: forced, so a build's leftovers no longer keep the folder.
  assert.equal(removed[0]!.at(-1), worktreePathFor(wtRoot, "micasa", "RUN-DONE"));
});

// ---- PLA-I29-5: deny rules and base branch

test("I29-5 #1: every command on the A4 list is denied by the --settings rules", () => {
  const denied = [
    "git push origin main",
    "git push -u origin main",
    "git push origin HEAD:main",
    "git push origin feature:main",
    "git push --force origin jl/x",
    "git push -f",
    "git push origin jl/x --force",
    "git push origin jl/x --force-with-lease",
    "git push origin +jl/x",
    "git -C /tmp/wt push origin main",
    "git checkout main",
    "git switch main",
    "git checkout -B main origin/main",
    "git merge origin/main",
    "git reset --hard origin/main",
    "gh pr merge 12 --merge",
    "gh pr create --title x --base main",
    "vercel --prod",
    "vercel deploy --prod",
    "DATABASE_URL=postgres://prod-db psql",
    "cd /tmp/wt && git push origin main",
  ];
  for (const command of denied) assert.notEqual(deniedBy("Bash", command), null, command);
  for (const tool of ["mcp__plania__set_env", "mcp__plania__set_project", "mcp__plania__set_agent", "mcp__plania__answer_delegated"]) {
    assert.notEqual(deniedBy(tool, null), null, tool);
  }
  for (const ok of ["git push -u origin jl/pla-i29-x", "git commit -m 'x'", "gh pr create --base sandbox --title x", "git merge origin/sandbox", "pnpm test"]) {
    assert.equal(deniedBy("Bash", ok), null, ok);
  }
  assert.equal(deniedBy("mcp__plania__finish", null), null);
  assert.equal(DENY_RULES.length > 30, true);
});

test("I29-5 #2: a ticket on branch main is 'fail: base not allowed' and nothing spawns", async () => {
  const f = fakes();
  await ready("micasa", "RUN-MAIN");
  await raw.query(`update tasks set branch = 'main' where key = 'RUN-MAIN'`);
  const res = await wake("taller", f.deps, "RUN-MAIN");
  assert.equal(res.run!.status, "fail");
  assert.equal(res.run!.summary, "fail: base not allowed");
  assert.equal(f.spawned.length, 0);
  assert.deepEqual(checkBase("jl/x", "main"), { ok: false, summary: "fail: base not allowed (main)" });
  assert.deepEqual(checkBase("jl/x", null), { ok: true });
});

// PLA-213 (guided test 4): an initiative made with the old default base «main» left every step failing before it
// started. A protected base a step only inherits is ignored; a base set on the step itself still refuses.
test("PLA-213: a step under an initiative based on main starts from the start branch; its own main base still fails", async () => {
  await writes.createTask(db, { project: "micasa", key: "MIC-I213", kind: "initiative", title: "Base main", scope: "s", base_branch: "main" } as never, ctx);
  await writes.createTask(db, { project: "micasa", key: "MIC-I213-1", parent_key: "MIC-I213", phase: 1, title: "Paso", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  const f = fakes();
  const res = await wake("taller", f.deps, "MIC-I213-1");
  assert.notEqual(res.run?.summary, "fail: base not allowed", JSON.stringify(res));
  assert.equal(f.spawned.length, 1);
  f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();

  await ready("micasa", "RUN-OWN-MAIN");
  await raw.query(`update tasks set base_branch = 'main' where key = 'RUN-OWN-MAIN'`);
  const g = fakes();
  const own = await wake("taller", g.deps, "RUN-OWN-MAIN");
  assert.equal(own.run!.summary, "fail: base not allowed");
  assert.equal(g.spawned.length, 0);
});

// PLA-I89-2: an initiative's base follows the rule the runner applies to its steps. On a project whose work collects
// on another branch, no base gives the start branch, a refused one is BASE_NOT_ALLOWED naming it, and a step starts.
test("PLA-I89-2: an initiative without a base gets the start branch, a refused base is BASE_NOT_ALLOWED, and its step starts", async () => {
  const { initiativeBaseAllowed, initiativeBases, defaultInitiativeBase } = await import("../src/runner/worktree.js");
  const integ = { model: "integ", published: "main", integration: "staging" };
  const trunk = { model: "trunk", published: "main", integration: null };
  assert.equal(defaultInitiativeBase("sandbox", integ), "sandbox");
  assert.equal(defaultInitiativeBase("sandbox", trunk), "main");
  assert.deepEqual(initiativeBases("sandbox", integ), ["sandbox"]);
  assert.deepEqual(initiativeBases("sandbox", trunk), ["sandbox", "main"]);
  for (const b of ["main", "staging", "origin/main", "production"]) assert.equal(initiativeBaseAllowed(b, "sandbox", integ), false, b);
  assert.equal(initiativeBaseAllowed("sandbox", "sandbox", integ), true);
  assert.equal(initiativeBaseAllowed("main", "sandbox", trunk), true);
  assert.equal(initiativeBaseAllowed("production", "sandbox", trunk), false);
  assert.equal(initiativeBaseAllowed("develop", "sandbox", trunk), false);

  const id = await projectId("workia");
  const saved = (await raw.query(`select settings from projects where id = $1`, [id])).rows[0].settings;
  // The old default here was the integration branch (staging), which the runner refuses: its start branch is sandbox.
  await raw.query(`update projects set settings = settings || jsonb_build_object('release', jsonb_build_object('from', 'staging', 'into', 'main', 'env', 'production')) where id = $1`, [id]);
  try {
    const ini = (await writes.createTask(db, { project: "workia", kind: "initiative", title: "No base", scope: "s" } as never, ctx)) as { key: string };
    assert.equal((await raw.query(`select base_branch from tasks where project_id = $1 and key = $2`, [id, ini.key])).rows[0].base_branch, "sandbox");

    const refused = (e: { code?: string; detail?: { base?: string; allowed?: string[] } }, base: string) =>
      e.code === "BASE_NOT_ALLOWED" && e.detail?.base === base && JSON.stringify(e.detail?.allowed) === JSON.stringify(["sandbox"]);
    for (const base of ["main", "staging"]) {
      await assert.rejects(() => writes.createTask(db, { project: "workia", kind: "initiative", title: "Bad base", scope: "s", base_branch: base } as never, ctx), (e) => refused(e as never, base));
    }
    const version = async () => (await raw.query(`select version from tasks where project_id = $1 and key = $2`, [id, ini.key])).rows[0].version as number;
    const v = await version();
    await assert.rejects(() => writes.setTask(db, { project: "workia", key: ini.key, base_branch: "main", version: v } as never, ctx), (e) => refused(e as never, "main"));
    await writes.setTask(db, { project: "workia", key: ini.key, base_branch: "sandbox", version: await version() } as never, ctx);

    const step = (await writes.createTask(db, { project: "workia", parent_key: ini.key, phase: 1, title: "Paso", scope: "s", checks: ["c"], status: "Ready" } as never, ctx)) as { key: string };
    const f = fakes();
    const res = await wake("taller", f.deps, step.key);
    assert.notEqual(res.run?.summary, "fail: base not allowed", JSON.stringify(res));
    assert.equal(f.spawned.length, 1);
    f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
    f.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();
  } finally {
    await raw.query(`update projects set settings = $2::jsonb where id = $1`, [id, JSON.stringify(saved)]);
  }

  // A trunk project (no integration branch) keeps its published branch as the default, and may name it.
  const trunkIni = (await writes.createTask(db, { project: "micasa", kind: "initiative", title: "Trunk", scope: "s" } as never, ctx)) as { key: string };
  assert.equal((await raw.query(`select base_branch from tasks where key = $1`, [trunkIni.key])).rows[0].base_branch, "main");
  await assert.rejects(
    () => writes.createTask(db, { project: "micasa", kind: "initiative", title: "Other", scope: "s", base_branch: "develop" } as never, ctx),
    (e: { code?: string; detail?: { allowed?: string[] } }) => e.code === "BASE_NOT_ALLOWED" && JSON.stringify(e.detail?.allowed) === JSON.stringify(["sandbox", "main"]),
  );
});

// ---- PLA-21: no token budgets (Jorge, 2026-11-12). The week's tokens are shown, never checked.

test("PLA-21 #1: however many tokens a project used this week, a new run starts and no warning is written", async () => {
  const f = fakes();
  await usedTokens("micasa", 50_000_000);
  await ready("micasa", "RUN-NOLIMIT");
  const a = await wake("taller", f.deps, "RUN-NOLIMIT");
  assert.equal(a.run!.status, "running");
  assert.doesNotMatch(a.run!.summary, /BUDGET/);
  assert.equal(Number((await raw.query(`select count(*) from events where type = 'budget.warning'`)).rows[0].count), 0);
  f.spawned[0]!.child.write([resultEvent({ m: { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
  const state = await companyState(db);
  const micasa = state.projects.find((p) => p.slug === "micasa")!;
  // PLA-I46-5: used is input + output; the parts travel with it.
  assert.deepEqual(micasa.usage, { used: 50_001_000, input: 50_001_000, output: 0, cache_read: 0, cache_create: 0 });
  assert.equal("budget" in micasa, false);
});

test("PLA-21 #2: a live run is never stopped for tokens; a run whose usage is unknown blocks nothing", async () => {
  const f = fakes();
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, started_at, ended_at, usage_known) values ($1, $2, 'taller', 'fail', now(), now(), false)`,
    [await agentId("taller"), await projectId("micasa")],
  );
  await ready("micasa", "RUN-UNK");
  const res = await wake("taller", f.deps, "RUN-UNK");
  assert.equal(res.run!.status, "running");
  await usedTokens("micasa", 900_000_000);
  assert.equal(await runner.enforceLive(db, new Date()), 0);
  assert.equal(f.signals.length, 0);
  f.spawned[0]!.child.exit(143);
  await runner.waitForAllRuns();
});

test("I29-6 #4 and I29-8 #4: an agent token on any switch or settings write gets 403; the cookie works; no budget route", async () => {
  const bearer = { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json", Cookie: `${SESSION_COOKIE}=${createSession()}` };
  const writesToTry: [string, string, unknown][] = [
    ["PUT", "/api/company/settings", { plan_guard_pct: 100, max_concurrent: 8 }],
    ["POST", "/api/company/switch", { paused: false }],
    ["POST", "/api/company/projects/micasa/switch", { paused: false }],
    ["GET", "/api/company", undefined],
  ];
  for (const [method, url, body] of writesToTry) {
    const res = await app.request(url, { method, headers: bearer, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(res.status, 403, `${method} ${url}`);
  }
  const none = await app.request("/api/company/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: true }) });
  assert.equal(none.status, 401);
  const jorge = { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE}=${createSession()}` };
  // PLA-21: the budget route and Asistente's limit are gone.
  const gone = await app.request("/api/company/budgets", { method: "PUT", headers: jorge, body: JSON.stringify({ scope: "project", project: "micasa", weekly_limit: 123_456 }) });
  assert.equal(gone.status, 404);
  const asis = await app.request("/api/company/settings", { method: "PUT", headers: jorge, body: JSON.stringify({ asistente_weekly_limit: 654_321 }) });
  assert.equal(asis.status, 400);
  const guard = await app.request("/api/company/settings", { method: "PUT", headers: jorge, body: JSON.stringify({ plan_guard_pct: 65 }) });
  const saved = (await guard.json()) as Record<string, unknown>;
  assert.equal(saved.plan_guard_pct, 65);
  assert.equal("asistente_weekly_limit" in saved, false);
  // PLA-25: the override switch is the same owner-session write; an agent token gets 403.
  const asAgent = await app.request("/api/company/settings", { method: "PUT", headers: bearer, body: JSON.stringify({ guard_override: true }) });
  assert.equal(asAgent.status, 403);
  const on = await app.request("/api/company/settings", { method: "PUT", headers: jorge, body: JSON.stringify({ guard_override: true }) });
  assert.equal(((await on.json()) as Record<string, unknown>).guard_override, true);
  await raw.query(`update runner_settings set guard_override = false`);
});

// ---- PLA-25: the screen switch that goes on past the plan guard

test("PLA-25 #1: with guard_override on, a wake starts at 77% over a 70% guard; off, it is skipped", async () => {
  const f = fakes();
  await ready("micasa", "RUN-OVR");
  await freshReading(77);
  const off = await wake("taller", f.deps, "RUN-OVR");
  assert.match(off.run!.summary, /^skipped: plan guard \(five_hour 77% >= 70%/);
  await raw.query(`update runner_settings set guard_override = true`);
  const on = await wake("taller", f.deps, "RUN-OVR");
  assert.equal(on.run!.status, "running");
  assert.equal(f.spawned.length, 1);
  f.spawned[0]!.child.exit(143);
  await runner.waitForAllRuns();
});

test("PLA-25 #2: with guard_override on, a rejected plan still stops, and an unknown reading does not", async () => {
  const f = fakes();
  await ready("micasa", "RUN-OVR2");
  await raw.query(`update runner_settings set guard_override = true`);
  await freshReading(10, "rejected");
  const rejected = await wake("taller", f.deps, "RUN-OVR2");
  assert.equal(rejected.run!.status, "skipped");
  assert.match(rejected.run!.summary, /^skipped: plan guard \(status rejected/);
  await raw.query(`delete from plan_readings`);
  const unknown = await wake("taller", f.deps, "RUN-OVR2");
  assert.equal(unknown.run!.status, "running");
  f.spawned[0]!.child.exit(143);
  await runner.waitForAllRuns();
});

// ---- PLA-I29-7: cap, cooldown, plan guard

test("I29-7 #1: with cap 1 and one live run, a second wake is queued, not spawned; it starts when the slot frees", async () => {
  const f = fakes();
  await ready("micasa", "RUN-CAP");
  const first = await wake("taller", f.deps, "RUN-CAP");
  assert.equal(first.run!.status, "running");
  const second = await wake("workia", f.deps);
  assert.equal(second.reason, "queued");
  assert.equal(f.spawned.length, 1);
  // Coalescing: the same agent again writes nothing.
  const again = await wake("taller", f.deps, "RUN-CAP");
  assert.equal(again.reason, "coalesced");
  assert.equal(Number((await raw.query(`select count(*) from agent_runs`)).rows[0].count), 2);
  f.spawned[0]!.child.write([resultEvent({ m: { inputTokens: 1, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
  const drained = await runner.drainQueue(db, new Date(), f.deps as never);
  assert.equal(drained.started, 1);
  assert.equal(f.spawned.length, 2);
  f.spawned[1]!.child.exit(143);
  await runner.waitForAllRuns();
});

test("I29-7 #2: a rate_limit_event allowed_warning makes the next wake 'skipped: plan guard' with resetsAt", async () => {
  const f = fakes();
  await raw.query(`delete from plan_readings`);
  await ready("micasa", "RUN-PG");
  await wake("taller", f.deps, "RUN-PG").catch(() => undefined);
  // No reading at all is unknown = stop, and the free probe found nothing.
  assert.equal((await runsOf("taller")).at(-1)!.summary, "skipped: plan guard (usage unknown)");
  await freshReading(10);
  await wake("taller", f.deps, "RUN-PG");
  const resets = Math.floor(Date.now() / 1000) + 3600;
  // PLA-264: a warning stops runs when the window it warns about is at or over the guard (a lower one holds nothing).
  f.spawned[0]!.child.write([rateLimit("allowed_warning", 0.75, resets), resultEvent({ m: { inputTokens: 1, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })]);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
  await new Promise((r) => setTimeout(r, 20));
  const next = await wake("taller", f.deps, "RUN-PG");
  assert.equal(next.run!.status, "skipped");
  assert.equal(next.run!.summary, `skipped: plan guard (status allowed_warning five_hour, resetsAt ${new Date(resets * 1000).toISOString()})`);
  // Over the 70% guard.
  await raw.query(`delete from plan_readings`);
  await freshReading(71);
  const over = await wake("taller", f.deps, "RUN-PG");
  assert.match(over.run!.summary, /^skipped: plan guard \(five_hour 71% >= 70%/);
  assert.equal(f.spawned.length, 1);
  // The free /usage probe fills an unknown reading.
  await raw.query(`delete from plan_readings`);
  runner.resetRunnerForTests();
  const probed = await wake("taller", { ...f.deps, probeUsage: async () => "Current session: 12% used · resets x\nCurrent week (all models): 3% used" }, "RUN-PG");
  assert.equal(probed.run!.status, "running");
  f.spawned[1]!.child.exit(143);
  await runner.waitForAllRuns();
});

test("I29-7 #3: a periodic wake inside the cooldown is 'skipped: cooldown' (PLA-I60: the rest paces cadence runs only)", async () => {
  const f = fakes();
  await raw.query(`update runner_settings set cooldown_minutes = 30`);
  await ready("micasa", "RUN-CD");
  await wake("taller", f.deps, "RUN-CD", "cadence");
  f.spawned[0]!.child.exit(143);
  await runner.waitForAllRuns();
  const next = await wake("taller", f.deps, "RUN-CD", "cadence");
  assert.equal(next.run!.status, "skipped");
  assert.equal(next.run!.summary, "skipped: cooldown");
  assert.equal(f.spawned.length, 1);
});

// ---- PLA-I29-8: kill switches

const jorge = () => ({ "Content-Type": "application/json", Cookie: `${SESSION_COOKIE}=${createSession()}` });

test("I29-8 #1: company off: live runs get SIGINT and the heartbeat job spawns 0 processes", async () => {
  const f = fakes({ onSignal: (child, signal) => signal === "SIGINT" && child.exit(130) });
  await ready("micasa", "RUN-KS");
  await wake("taller", f.deps, "RUN-KS");
  const pid = f.spawned[0]!.child.pid;
  const off = await app.request("/api/company/switch", { method: "POST", headers: jorge(), body: JSON.stringify({ paused: true }) });
  assert.equal(off.status, 200);
  assert.deepEqual(await off.json(), { paused: true, stopped: 1 });
  assert.deepEqual(f.signals[0], { pid, signal: "SIGINT" });
  await runner.waitForAllRuns();
  assert.equal((await raw.query(`select status from agent_runs`)).rows[0].status, "stopped");

  await raw.query(`update agents set heartbeat_minutes = 1, last_heartbeat_at = null where slug in ('taller', 'housi', 'workia')`);
  const before = f.spawned.length;
  const counts = await runHeartbeat(db, new Date(Date.now() + 5 * 60_000), { runner: f.deps as never });
  assert.equal(f.spawned.length, before);
  assert.equal(counts.woken, 0);
  assert.equal((await runsOf("housi")).at(-1)!.summary, "skipped: company paused");
  await raw.query(`update agents set heartbeat_minutes = null where slug in ('taller', 'housi', 'workia')`);
});

test("I29-8 #2: with only micasa off, workia still runs; its live run is stopped by the switch", async () => {
  const f = fakes({ onSignal: (child, signal) => signal === "SIGINT" && child.exit(130) });
  await raw.query(`update runner_settings set max_concurrent = 2`);
  await ready("micasa", "RUN-PP");
  await wake("taller", f.deps, "RUN-PP");
  const off = await app.request("/api/company/projects/micasa/switch", { method: "POST", headers: jorge(), body: JSON.stringify({ paused: true }) });
  assert.equal(((await off.json()) as { stopped: number }).stopped, 1);
  await runner.waitForAllRuns();
  const blocked = await wake("housi", f.deps);
  assert.equal(blocked.run!.summary, "skipped: project micasa paused");
  const other = await wake("workia", f.deps);
  assert.equal(other.run!.status, "running");
  f.spawned.at(-1)!.child.exit(143);
  await runner.waitForAllRuns();
});

test("I36-9 #2, #3: Detener ends that one run as stopped and frees its ticket; the project keeps running; Seguir queues the same ticket", async () => {
  const f = fakes({ onSignal: (child, signal) => signal === "SIGINT" && child.exit(130) });
  await raw.query(`update runner_settings set max_concurrent = 2`);
  await app.request("/api/company/projects/micasa/switch", { method: "POST", headers: jorge(), body: JSON.stringify({ paused: false }) });
  await ready("micasa", "RUN-STOP");
  const started = await wake("taller", f.deps, "RUN-STOP");
  const runId = (await raw.query(`select id from agent_runs where task_key = 'RUN-STOP' and status = 'running'`)).rows[0]?.id as string;
  assert.ok(runId, JSON.stringify(started));
  const res = await app.request(`/api/company/runs/${runId}/stop`, { method: "POST", headers: jorge() });
  assert.equal(res.status, 200, await res.clone().text());
  await runner.waitForAllRuns();
  assert.equal((await raw.query(`select status from agent_runs where id = $1`, [runId])).rows[0].status, "stopped");
  assert.equal((await raw.query(`select runs_paused from projects where slug = 'micasa'`)).rows[0].runs_paused, false, "the project keeps running");
  assert.ok(f.signals.some((s) => s.signal === "SIGINT"));
  const note = (await raw.query(`select payload->>'text' as text from events where task_key = 'RUN-STOP' and type = 'note' order by id desc limit 1`)).rows[0];
  assert.match(note.text, /Se detuvo la corrida/);
  // Seguir: the same agent on the same ticket again (cap 0 queues it instead of spawning a real process).
  await raw.query(`update runner_settings set max_concurrent = 0`);
  const again = await app.request(`/api/company/runs/${runId}/resume`, { method: "POST", headers: jorge() });
  assert.equal(again.status, 200, await again.clone().text());
  const queued = (await raw.query(`select status from agent_runs where task_key = 'RUN-STOP' and id <> $1 order by queued_at desc limit 1`, [runId])).rows[0];
  assert.equal(queued.status, "queued");
  assert.equal((await app.request(`/api/company/runs/${runId}/stop`, { method: "POST", headers: jorge() })).status, 409, "a stopped run cannot be stopped again");
  await raw.query(`delete from agent_runs where task_key = 'RUN-STOP' and status = 'queued'`);
  await raw.query(`update runner_settings set max_concurrent = 1`);
});

test("I29-8 #3: resuming the company leaves a self-paused project paused; new projects start paused", async () => {
  await app.request("/api/company/projects/micasa/switch", { method: "POST", headers: jorge(), body: JSON.stringify({ paused: true }) });
  await app.request("/api/company/switch", { method: "POST", headers: jorge(), body: JSON.stringify({ paused: true }) });
  await app.request("/api/company/switch", { method: "POST", headers: jorge(), body: JSON.stringify({ paused: false }) });
  const cookie = { Cookie: `${SESSION_COOKIE}=${createSession()}` };
  // PLA-I32-6: GET /api/company is the Plan's read contract; the runner's plumbing is in GET /api/machine.
  const state = (await (await app.request("/api/company", { headers: cookie })).json()) as {
    company: { paused: boolean };
    week: { timezone: string };
    projects: { slug: string; paused: boolean; usage: Record<string, unknown> }[];
  };
  assert.equal(state.company.paused, false);
  assert.equal(state.projects.find((p) => p.slug === "micasa")!.paused, true);
  assert.equal(state.projects.find((p) => p.slug === "workia")!.paused, false);
  assert.deepEqual(Object.keys(state).sort(), ["asistente", "brief", "claude_sign_in", "company", "decisions", "inbox", "motor_default", "plumbing", "projects", "week"]);
  assert.deepEqual(Object.keys(state.projects[0]!.usage).sort(), ["last_week", "used"]);
  assert.equal(state.week.timezone, "UTC");
  const machine = (await (await app.request("/api/machine", { headers: cookie })).json()) as { plumbing: Awaited<ReturnType<typeof companyState>> & { usage: unknown; log: unknown } };
  const plan = machine.plumbing.plan;
  assert.deepEqual(Object.keys(plan).sort(), ["five_hour_pct", "guard_pct", "hold_until", "override", "read_at", "resets_at", "seven_day_pct", "seven_day_resets_at", "source", "state", "status", "warning_window"]);
  assert.equal(plan.guard_pct, 70);
  assert.equal("roles" in machine.plumbing, false, "no role budgets anywhere");
  // A project created now starts paused (the column default PLA-I31-3 relies on).
  await raw.query(`insert into projects (slug, title, key_prefix) values ('nuevo', 'Nuevo', 'NUE')`);
  assert.equal((await raw.query(`select runs_paused from projects where slug = 'nuevo'`)).rows[0].runs_paused, true);
});

// ---- PLA-I59-1 (Motores)

test("I59-1: a seat with motor sonnet/high runs with --model sonnet --effort high and the run records them", async () => {
  const f = fakes();
  await raw.query(`update agents set motor_model = 'sonnet', motor_effort = 'high' where slug = 'taller'`);
  try {
    await ready("micasa", "RUN-MOTOR");
    const res = await wake("taller", f.deps, "RUN-MOTOR");
    assert.equal(res.reason, "ok");
    const { args } = f.spawned[0]!;
    assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2), ["--model", "sonnet"]);
    assert.deepEqual(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2), ["--effort", "high"]);
    const row = (await raw.query(`select requested_model, requested_effort from agent_runs order by queued_at desc limit 1`)).rows[0];
    assert.deepEqual(row, { requested_model: "sonnet", requested_effort: "high" });
    f.spawned[0]!.child.write([resultEvent({ "claude-sonnet-5-5": OPUS })]);
    f.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();
  } finally {
    await raw.query(`update agents set motor_model = null, motor_effort = null where slug = 'taller'`);
  }
});

test("I59-1: the company default reaches a seat with nothing of its own; with nothing set, neither flag is passed", async () => {
  const f = fakes();
  await raw.query(`update runner_settings set default_model = 'opus', default_effort = 'medium'`);
  try {
    await ready("micasa", "RUN-MOTOR-CO");
    await wake("taller", f.deps, "RUN-MOTOR-CO");
    const a = f.spawned[0]!.args;
    assert.equal(a[a.indexOf("--model") + 1], "opus");
    assert.equal(a[a.indexOf("--effort") + 1], "medium");
    f.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5": OPUS })]);
    f.spawned[0]!.child.exit(0);
    await runner.waitForAllRuns();
  } finally {
    await raw.query(`update runner_settings set default_model = null, default_effort = null`);
  }
  const g = fakes();
  await ready("micasa", "RUN-MOTOR-NONE");
  await wake("taller", g.deps, "RUN-MOTOR-NONE");
  assert.equal(g.spawned[0]!.args.includes("--model"), false);
  assert.equal(g.spawned[0]!.args.includes("--effort"), false);
  const row = (await raw.query(`select requested_model, requested_effort from agent_runs order by queued_at desc limit 1`)).rows[0];
  assert.deepEqual(row, { requested_model: null, requested_effort: null });
  g.spawned[0]!.child.write([resultEvent({ "claude-opus-5-5": OPUS })]);
  g.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
});

test("I59-1: set_agent stores, refuses with field + hint, and clears a motor; list_agents shows it; the seed still repairs it", async () => {
  const { setAgent, listAgents } = await import("../src/mcp/team.js");
  const v = await setAgent(db, { slug: "research", motor: { model: "Sonnet", effort: "high" }, consulta_motor: { model: "haiku" } });
  assert.deepEqual(v.motor, { model: "sonnet", effort: "high" });
  assert.deepEqual(v.consulta_motor, { model: "haiku", effort: null });
  await assert.rejects(() => setAgent(db, { slug: "research", motor: { model: "gpt-4" } }), (e: { code?: string; detail?: { field?: string; hint?: string } }) => e.code === "INVALID_FILTER" && e.detail?.field === "motor.model" && !!e.detail?.hint);
  await assert.rejects(() => setAgent(db, { slug: "research", motor: { effort: "ultra" } }), (e: { detail?: { field?: string } }) => e.detail?.field === "motor.effort");
  const listed = (await listAgents(db)).agents.find((a) => a.slug === "research")!;
  assert.deepEqual(listed.motor, { model: "sonnet", effort: "high" });
  // The org seed's repair only looks at adapter fields: a seat with a motor and a blank adapter is still repaired.
  const { untouchedAdapter } = await import("../src/runner/team.js");
  const row = (await raw.query(`select * from agents where slug = 'research'`)).rows[0];
  assert.equal(untouchedAdapter({ ...row, adapterConfig: row.adapter_config, heartbeatMinutes: row.heartbeat_minutes, adapter: "none", status: "idle", kind: "bot", wakeUrl: null } as never), true);
  const cleared = await setAgent(db, { slug: "research", motor: null, consulta_motor: { model: null } });
  assert.deepEqual(cleared.motor, { model: null, effort: null });
  assert.deepEqual(cleared.consulta_motor, { model: null, effort: null });
});

test("I59-1: PUT /settings takes the company default and refuses a bad model", async () => {
  const token = createSession();
  const put = (body: unknown) => app.request("/api/company/settings", { method: "PUT", headers: { cookie: `${SESSION_COOKIE}=${token}`, "content-type": "application/json", origin: "http://localhost" }, body: JSON.stringify(body) });
  const ok = await put({ default_model: "fable", default_effort: "low" });
  assert.equal(ok.status, 200, await ok.clone().text());
  const s = (await ok.json()) as { default_model: string; default_effort: string };
  assert.deepEqual([s.default_model, s.default_effort], ["fable", "low"]);
  assert.equal((await put({ default_model: "gpt-4" })).status, 400);
  const cleared = (await (await put({ default_model: null, default_effort: null })).json()) as { default_model: null };
  assert.equal(cleared.default_model, null);
});

// ---- PLA-I83-7: Trabajo encerrado (settings.sealed), the Mac wall in the run's settings

const planiaCheckout = path.join(scratch, "plania-checkout");
const LIVE_DB = "postgres://owner@localhost:5432/plania";
// A run that may be sealed: the subscription sign-in (no API key) and a checkout. PLA-I93-5: no scenarios folder any more.
const sealedDeps = (f: ReturnType<typeof fakes>) => {
  const env: NodeJS.ProcessEnv = { ...f.deps.env, DATABASE_URL: LIVE_DB };
  delete env.ANTHROPIC_API_KEY;
  delete env.anthropic_auth_token;
  // PLA-257: the other Plania places come from a fixed list here, never this machine's home.
  return { ...f.deps, env, serverRoot: planiaCheckout, planiaPlaces: () => [OTHER_PLANIA] };
};
const OTHER_PLANIA = "/Users/x/other-plania";
// Without El motor the wall is the Mac's own sandbox (wallOf in src/runner/sealed.ts).
const macWall = { skip: process.platform !== "darwin" && "the Mac wall needs macOS" };
const setSealed = async (value: unknown) =>
  raw.query(`update projects set settings = (settings - 'sealed') || $1::jsonb where slug = 'micasa'`, [JSON.stringify(value === undefined ? {} : { sealed: value })]);
const settingsOf = (s: Spawned) => readFileSync(s.args[s.args.indexOf("--settings") + 1]!, "utf8");
const finish = async (s: Spawned) => {
  s.child.write([resultEvent({ "claude-opus-5-5[1m]": OPUS })]);
  s.child.exit(0);
  await runner.waitForAllRuns();
};
const sealedEvents = async (key: string) =>
  (await raw.query(`select payload from events where type = 'run.sealed' and task_key = $1`, [key])).rows.map((r) => r.payload as Record<string, unknown>);

test("I83-7 check 7: with sealed off a run's command, args, env and settings are what they were", async () => {
  // The same ticket woken with the setting absent and with {runs: "off"}: the same run, byte for byte, and no event.
  const seen: { text: string; args: string[]; env: string[]; command: string }[] = [];
  for (const [i, value] of [undefined, { runs: "off" }, { runs: "verifiers" }].entries()) {
    await setSealed(value);
    const f = fakes();
    const key = `SEAL-OFF-${i}`;
    await ready("micasa", key);
    await wake("taller", sealedDeps(f), key);
    const s = f.spawned[0]!;
    const tmp = path.dirname(s.args[s.args.indexOf("--settings") + 1]!);
    // The folder's own name: its path is escaped differently inside the JSON on Windows.
    const norm = (v: string) => v.split(path.basename(tmp)).join("<tmp>").split(key).join("<key>").split(key.toLowerCase()).join("<key>").replace(/run-[0-9a-f]{16}/g, "<run>");
    seen.push({ text: norm(settingsOf(s)), args: s.args.map(norm), env: Object.keys(s.env).sort(), command: s.command });
    assert.equal(JSON.parse(settingsOf(s)).sandbox, undefined);
    assert.deepEqual(await sealedEvents(key), []);
    await finish(s);
  }
  assert.deepEqual(seen[1], seen[0]);
  assert.deepEqual(seen[2], seen[0], "verifiers leaves a builder's run as it was");
  await setSealed(undefined);
});

test("I83-7 checks 8 and 9: a sealed worker's settings carry the Mac wall, the live-database rules, no connections, no resume", macWall, async () => {
  const f = fakes();
  const deps = sealedDeps(f);
  await ready("micasa", "SEAL-W", "Sealed work");
  // First an ordinary run, so there is a session to resume.
  await wake("taller", deps, "SEAL-W");
  await finish(f.spawned[0]!);
  await setSealed({ runs: "all" });
  await wake("taller", deps, "SEAL-W");
  const s = f.spawned[1]!;
  assert.equal(s.args.includes("--resume"), false, "a sealed run is never resumed");
  const settings = JSON.parse(settingsOf(s)) as { permissions: { deny: string[] }; sandbox: { enabled: boolean; failIfUnavailable: boolean; allowUnsandboxedCommands: boolean; filesystem: { denyRead: string[]; allowRead: string[] } } };
  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.failIfUnavailable, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(settings.sandbox.filesystem.denyRead, [planiaCheckout, OTHER_PLANIA]);
  assert.ok(settings.sandbox.filesystem.allowRead.every((p) => !p.startsWith(planiaCheckout) || p.endsWith("heavy-shim.mjs")));
  const deny = settings.permissions.deny;
  for (const [t, c] of [["Read", `${planiaCheckout}/.env`], ["Read", `${planiaCheckout}/.env.local`], ["Read", `${OTHER_PLANIA}/.env`]] as const) {
    assert.notEqual(deniedBy(t, c, deny), null, `${t} ${c}`);
  }
  // Check 9: the live database, as for a run of Plania itself.
  for (const cmd of ["psql plania", "pnpm db:migrate", "DATABASE_URL=postgres://localhost/plania pnpm dev"]) assert.notEqual(deniedBy("Bash", cmd, deny), null, cmd);
  assert.equal(deniedBy("Read", `${s.cwd}/src/a.ts`, deny), null, "its own copy stays readable");
  // No connection: the MCP config holds Plania's server only.
  const mcp = JSON.parse(readFileSync(s.args[s.args.indexOf("--mcp-config") + 1]!, "utf8")) as { mcpServers: Record<string, unknown> };
  assert.deepEqual(Object.keys(mcp.mcpServers), ["plania"]);
  // One event, names only.
  const ev = await sealedEvents("SEAL-W");
  assert.equal(ev.length, 1);
  assert.deepEqual(Object.keys(ev[0]!).sort(), ["kind", "run_id"]);
  assert.equal(ev[0]!.kind, "worker");
  await finish(s);
  await setSealed(undefined);
});

test("I83-7: a sealed run with an API-key sign-in, or a folder inside a hidden one, never starts", macWall, async () => {
  await setSealed({ runs: "all" });
  const f = fakes();
  await ready("micasa", "SEAL-KEY");
  // The fakes' env carries ANTHROPIC_API_KEY (and no strip): a key sign-in.
  await wake("taller", { ...f.deps, env: { ...f.deps.env }, serverRoot: planiaCheckout }, "SEAL-KEY");
  assert.equal(f.spawned.length, 0, "no process started");
  const [row] = (await raw.query(`select status, summary from agent_runs where task_key = 'SEAL-KEY' order by queued_at desc limit 1`)).rows as { status: string; summary: string }[];
  assert.equal(row!.status, "fail");
  assert.equal(row!.summary, "fail: sealed run needs the subscription sign-in");

  // The worktrees folder inside Plania's checkout: refused, no process.
  const g = fakes();
  await ready("micasa", "SEAL-IN");
  await wake("taller", { ...sealedDeps(g), serverRoot: wtRoot }, "SEAL-IN");
  assert.equal(g.spawned.length, 0);
  const [row2] = (await raw.query(`select summary from agent_runs where task_key = 'SEAL-IN' order by queued_at desc limit 1`)).rows as { summary: string }[];
  assert.equal(row2!.summary, "fail: sealed run folder is inside a hidden folder");
  await setSealed(undefined);
});
