// PLA-I86-3 (fork PLA-I3-13) «Tres borradores», on a throwaway database: a sketch round started by the owner's route, its three runs live at
// once while ordinary work stays at the project's limit (check 1), what a sketch run's environment, MCP config, rules
// and arguments hold (check 2), keeping one and discarding the others, and «Qué va a pasar» instead of a sketch for
// risky kinds and work with no screen (check 3), with the dry run on a copy and the twin seam. Every process is a fake
// child, git and the dry run's shell are fakes: no real claude, git, psql or worktree.
// PLA-I86-3 (00-macbook M2, M5): a sketch run is sealed as a worker, and on a small machine the sketches of a round
// run one after another.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { and, eq, inArray, type SQL } from "drizzle-orm";
import { TEST_BEARER, resetTestDb, useOwnerCode, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const runner = await import("../src/runner/runner.js");
const { insertRun } = await import("../src/runner/queue.js");
const { setTestDbDeps } = await import("../src/runner/test-db.js");
const { SKETCH_DENY_RULES, deniedBy } = await import("../src/runner/deny.js");
const { SKETCH_MODEL, resolveMotor } = await import("../src/runner/motor.js");
const { SKETCH_SLOTS } = await import("../src/runner/hold.js");
const { sketchEnvProblem, sketchPathFor } = await import("../src/runner/sketch-run.js");
const { setSketchRouteDeps } = await import("../src/api/sketches.js");
const { laneOf, startSketchRound, keepSketch, discardRound } = await import("../src/sketches/round.js");
const { dataDryRun, parseCounts } = await import("../src/sketches/dry-run.js");
const { testConnection, NO_TWINS } = await import("../src/sketches/twins.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { FIXED_KINDS } = await import("../src/asking/levels.js");
const schema = await import("../src/db/schema.js");

type Json = Record<string, any>;
type Db = ReturnType<typeof makeDb>["db"];
type NewRow<_T extends string> = Record<string, any>;

// A small stand-in for the fork's store: rows by table name and a match object (an array matches any of its values).
const TABLES: Record<string, any> = {
  tasks: schema.tasks,
  agents: schema.agents,
  agentRuns: schema.agentRuns,
  projects: schema.projects,
  sketchRounds: schema.sketchRounds,
  sketches: schema.sketches,
  pullRequests: schema.pullRequests,
  docs: schema.docs,
  goals: schema.goals,
  runnerSettings: schema.runnerSettings,
  planReadings: schema.planReadings,
};
const whereOf = (t: any, m: Json): SQL | undefined => {
  const conds = Object.entries(m).map(([k, v]) => (Array.isArray(v) ? inArray(t[k], v) : eq(t[k], v)));
  return conds.length ? and(...conds) : undefined;
};
function storeOf(db: Db) {
  const find = async (name: string, m: Json): Promise<any[]> => sqlDb().select().from(TABLES[name]).where(whereOf(TABLES[name], m));
  const get = async (name: string, m: Json): Promise<any> => (await find(name, m))[0] ?? null;
  const uow = {
    get,
    now: new Date(),
    insert: async (name: string, v: Json) => sqlDb().insert(TABLES[name]).values(v as never),
    update: async (name: string, m: Json, v: Json) => sqlDb().update(TABLES[name]).set(v as never).where(whereOf(TABLES[name], m)),
    delete: async (name: string, m: Json) => sqlDb().delete(TABLES[name]).where(whereOf(TABLES[name], m)),
  };
  return {
    find,
    get,
    fix: async (fn: (u: typeof uow) => Promise<unknown>) => {
      uow.now = new Date();
      await fn(uow);
    },
    projectId: async (slug: string): Promise<string> => (await get("projects", { slug })).id,
  };
}
let raw: TestDb;
let store: ReturnType<typeof storeOf>;
let db: Db;
let closeDb: () => Promise<void>;
let pid: string;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-sketches-test-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const APP_KEY = "sk_live_app_key_0123456789";
const APP_TEST_DB = "postgres://localhost:5432/micasa_test";

// ---- Fakes

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  finish(text = "Built the screen."): void {
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 2, session_id: "sess-sketch", result: text, modelUsage: { "claude-haiku-4-5": { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", 0, null));
  }
}
type Spawned = { args: string[]; env: NodeJS.ProcessEnv; cwd: string; child: FakeChild; mcp: Json; settings: Json };
const gitCalls: string[][] = [];

function fakes() {
  const spawned: Spawned[] = [];
  const byPid = new Map<number, FakeChild>();
  let n = 50_000;
  const deps = {
    env: {
      HOME: scratch,
      PATH: "/usr/bin:/bin",
      // PLA-I86-3 (M2): a sketch is sealed, and a sealed run needs the subscription sign-in (no API key).
      PLANIA_RUNNER_TOKEN: "runner-token",
      PLANIA_PROMPTS_PROJECT: "micasa",
      PLANIA_LOOP: "off",
      PLANIA_WORKER_MAX_RUNS: "20",
      CLAUDE_CODE_BIN: "/fake/bin/claude",
      DATABASE_URL: "postgres://plania-secret",
      MCP_BEARER_TOKEN: "bearer-secret",
      GITHUB_TOKEN: "ghp-secret",
      // A variable the project names for its runs (settings.runner.env), and a test variable on the server.
      APP_SECRET: "app-secret-value-123456",
      TEST_DATABASE_URL: APP_TEST_DB,
    } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: wtRoot,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    // A machine with room for every run (the reading itself is off in tests); the sequence test passes less.
    machine: () => ({ freeMb: 100_000, freeDiskGb: 500 }) as { freeMb: number; freeDiskGb: number; runMb?: number },
    serverRoot: path.join(scratch, "plania-checkout"),
    git: async (args: string[], cwd: string) => {
      gitCalls.push([...args, `@${cwd}`]);
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(wtRoot))!, { recursive: true });
      if (args[0] === "worktree" && args[1] === "remove") rmSync(args[args.length - 1]!, { recursive: true, force: true });
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "plania/run-a\n", stderr: "" };
      if (args[0] === "diff" && args[1] === "--stat" && cwd.includes("_borrador-")) return { code: 0, stdout: " src/Favoritas.tsx | 40 ++++", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: (_command: string, args: string[], options: { env: NodeJS.ProcessEnv; cwd: string }) => {
      n += 1;
      const child = new FakeChild(n);
      byPid.set(n, child);
      // The run's folder is removed when it ends: read its MCP config and settings now.
      const mcp = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1]!, "utf8"));
      const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1]!, "utf8"));
      spawned.push({ args, env: options.env, cwd: options.cwd, child, mcp, settings });
      return child;
    },
    kill: (target: number) => {
      const child = byPid.get(target);
      if (child && !child.stdout.writableEnded) {
        child.stdout.end();
        setImmediate(() => child.emit("exit", null, "SIGTERM"));
      }
    },
    reportTokens: async (_db: unknown, input: unknown) => input,
    probeUsage: async () => null,
  };
  return { deps, spawned };
}

// ---- Helpers

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { text };
  }
  return { status: res.status, json };
};
async function idea(key: string, title: string, extra: Partial<NewRow<"tasks">> = {}): Promise<void> {
  await store.fix(async (uow) => {
    if (await uow.get("tasks", { projectId: pid, key })) return;
    await uow.insert("tasks", { projectId: pid, kind: "idea", key, title, status: "Open", ownerWords: title, ...extra });
  });
}
async function ticket(key: string): Promise<void> {
  await store.fix((uow) => uow.insert("tasks", { projectId: pid, kind: "ticket", key, title: `Ticket ${key}`, status: "Ready", workType: "code" }));
}
const taller = async () => (await store.get("agents", { slug: "taller" }))!;
const runsOf = async () => store.find("agentRuns", { projectId: pid });

before(async () => {
  setTestDbDeps({ exec: async () => ({ code: 0, stdout: "", stderr: "" }), pgPath: async () => "/usr/bin" }); // PLA-363: no real Postgres
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  store = storeOf(db);
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  // The app's env file, as Plania keeps it in the owner's checkout: a key and a test database.
  writeFileSync(path.join(repo, ".env.local"), `API_KEY=${APP_KEY}\nTEST_DATABASE_URL=${APP_TEST_DB}\n`);
  pid = await store.projectId("micasa");
  await store.fix(async (uow) => {
    await uow.update("agents", {}, { heartbeatMinutes: null, adapter: "none", adapterConfig: {} });
    await uow.update("agents", { slug: ["housi", "taller"] }, { adapter: "claude_code" });
    // Taller is on micasa's team, so the project's own limit holds its work.
    await uow.update("agents", { slug: "taller" }, { projectId: pid, roleTemplate: "taller" });
    await uow.update("projects", { slug: "micasa" }, { runsPaused: true, settings: { local: { repo_path: repo }, runner: { max_concurrent: 1, max_per_agent: 1, env: ["APP_SECRET"] } } as never });
    const actor = { agent: "test", session_id: "s" };
    for (const title of ["Prompt: Product owner", "Prompt: Taller"]) await uow.insert("docs", { projectId: pid, title, markdown: `# ${title}\nNever main.`, actor });
    await uow.insert("goals", { projectId: pid, title: "Ship the MiCasa beta", why: "first users" });
    if (!(await uow.get("runnerSettings", { id: 1 }))) await uow.insert("runnerSettings", { id: 1 });
    // The machine's ceiling is above the project's limit: the project's own number is what holds ordinary work.
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false, maxConcurrent: 6, cooldownMinutes: 0, planGuardPct: 70, guardOverride: false, maxStartsPerMinute: 20 });
  });
});

beforeEach(async () => {
  await runner.waitForAllRuns();
  runner.resetRunnerForTests();
  gitCalls.length = 0;
  await store.fix(async (uow) => {
    await uow.delete("planReadings", {});
    const now = Date.now();
    await uow.insert("planReadings", { at: new Date(now), source: "stream", status: "allowed", fiveHourPct: 5, sevenDayPct: 10, fiveHourResetsAt: new Date(now + 3 * 3_600_000) });
  });
});

after(async () => {
  await runner.waitForAllRuns();
  setSketchRouteDeps({});
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- Check 1 and check 2

test("check 1 + 2: three sketch runs are live at once while ordinary work stays at the project's limit, and no sketch gets a key, the real data or Plania", async () => {
  const f = fakes();
  setSketchRouteDeps({ git: f.deps.git, env: f.deps.env, root: wtRoot, footprints: false });
  await idea("MIC-IDEA1", "Una lista de casas favoritas");
  await idea("MIC-IDEA2", "Un mapa con las casas cerca");
  await ticket("MIC-RUN-A");
  await ticket("MIC-RUN-B");

  // An agent's token never starts a round: the routes are the owner's cookie only.
  const refused = await http("POST", "/api/projects/micasa/ideas/MIC-IDEA1/sketches", {}, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" });
  assert.equal(refused.status, 401);
  assert.equal((await store.find("sketchRounds", { projectId: pid })).length, 0);
  // A paused project gets no round; the owner resumes it first.
  assert.equal((await http("POST", "/api/projects/micasa/ideas/MIC-IDEA1/sketches", {})).json.error, "PROJECT_PAUSED");
  await store.fix((uow) => uow.update("projects", { id: pid }, { runsPaused: false }));

  const started = await http("POST", "/api/projects/micasa/ideas/MIC-IDEA1/sketches", {});
  assert.equal(started.status, 200, JSON.stringify(started.json));
  assert.equal(started.json.lane, "sketch");
  assert.equal(started.json.round.sketches.length, 3);
  assert.deepEqual(started.json.round.sketches.map((s: Json) => s.branch), ["borrador/mic-idea1-1", "borrador/mic-idea1-2", "borrador/mic-idea1-3"]);
  assert.deepEqual(started.json.round.sketches.map((s: Json) => s.angle), ["a", "b", "c"], "each sketch takes a different direction");
  // A second round on the same idea waits for the owner to close the first.
  assert.equal((await http("POST", "/api/projects/micasa/ideas/MIC-IDEA1/sketches", {})).json.error, "ROUND_OPEN");
  const second = await startSketchRound(db, "micasa", "MIC-IDEA2", { count: 1 }, webCtx);
  assert.equal("lane" in second && second.lane, "sketch");

  // Ordinary work for the same seat: two Ready tickets.
  const t = await taller();
  for (const key of ["MIC-RUN-A", "MIC-RUN-B"]) await insertRun(db, { agent: t, project: { id: pid }, role: "taller", taskKey: key, trigger: "owner", summary: "queued" });

  const out = await runner.admit(db, new Date(), f.deps as never);
  const runs = await runsOf();
  const live = (lane: string) => runs.filter((r) => r.lane === lane && (r.status === "running" || r.status === "starting"));
  assert.equal(live("sketch").length, SKETCH_SLOTS, "three sketches live at once");
  assert.equal(live("work").length, 1, "ordinary work stays at the project's limit of 1");
  const heldSketch = runs.find((r) => r.lane === "sketch" && r.status === "queued");
  assert.ok(heldSketch, "the fourth sketch waits");
  assert.equal(heldSketch!.heldCode, "project_cap");
  assert.deepEqual(heldSketch!.heldDetail, { running: 3, cap: 3, lane: "sketch" });
  const heldWork = runs.find((r) => r.lane === "work" && r.status === "queued");
  assert.equal(heldWork?.heldCode, "project_cap", "the second ticket waits for the project's limit, not for the sketches");
  assert.equal(out.started, 4);
  // Every sketch run row is marked: lane sketch, work key sketch:<id>, its own branch and copy, no ticket.
  for (const r of live("sketch")) {
    assert.match(r.workKey, /^sketch:[0-9a-f-]{36}$/);
    assert.equal(r.taskKey, null);
    assert.match(r.branch ?? "", /^borrador\//);
    assert.equal(r.cwd, sketchPathFor(wtRoot, "micasa", r.workKey.slice("sketch:".length)));
    assert.equal(r.requestedModel, SKETCH_MODEL, "a sketch runs on the cheaper model");
  }

  // Check 2, on what the process was started with.
  const sketchProcs = f.spawned.filter((s) => s.cwd.includes("_borrador-"));
  const workProc = f.spawned.find((s) => !s.cwd.includes("_borrador-"))!;
  assert.equal(sketchProcs.length, 3);
  for (const s of sketchProcs) {
    // Its MCP config reaches no server at all: no Plania, no connection.
    assert.deepEqual(s.mcp, { mcpServers: {} });
    // Its environment: nothing of Plania's, the project's or the app's.
    for (const k of ["PLANIA_RUNNER_TOKEN", "DATABASE_URL", "MCP_BEARER_TOKEN", "GITHUB_TOKEN", "APP_SECRET", "TEST_DATABASE_URL", "MCP_TOOL_TIMEOUT"]) assert.equal(s.env[k], undefined, k);
    const values = Object.values(s.env).join("\n");
    for (const secret of [APP_KEY, APP_TEST_DB, "app-secret-value-123456", "runner-token", "postgres://plania-secret"]) assert.equal(values.includes(secret), false, secret);
    // Its arguments: the cheaper model, the strict MCP config, no Plania tool offered.
    assert.equal(s.args[s.args.indexOf("--model") + 1], SKETCH_MODEL);
    assert.ok(s.args.includes("--strict-mcp-config"));
    assert.equal(s.args.includes("--allowedTools"), false);
    const prompt = s.args[s.args.indexOf("-p") + 1]!;
    assert.match(prompt, /«Borrador»/);
    assert.match(prompt, /Plania is not reachable/);
    // Its rules: nothing that lands, reads keys or touches data.
    const deny: string[] = s.settings.permissions.deny;
    for (const rule of SKETCH_DENY_RULES) assert.ok(deny.includes(rule), rule);
    for (const [tool, cmd] of [
      ["mcp__plania__open_pr", null],
      ["mcp__plania__finish", null],
      ["Bash", "git push origin borrador/mic-idea1-1"],
      ["Bash", "git commit -m x"],
      ["Bash", "gh pr create --title x"],
      ["Bash", "cat ../micasa/.env.local"],
      ["Bash", "printenv"],
      ["Bash", "psql postgres://localhost/micasa"],
      ["Bash", "pnpm db:migrate"],
    ] as const) assert.notEqual(deniedBy(tool, cmd, deny), null, `${tool} ${cmd}`);
    assert.ok(deny.includes("Read(**/.env*)"));
    assert.ok(deny.some((r) => r.startsWith("Read(//") && r.endsWith("micasa/**)")), "its file tools stay off the owner's checkout");
    // PLA-I86-3 (M2): sealed as a worker: Claude Code's sandbox on, no way around it, Plania's own checkout unreadable.
    // Without El motor that wall is the Mac's own.
    if (process.platform === "darwin") {
      assert.equal(s.settings.sandbox?.enabled, true);
      assert.equal(s.settings.sandbox.allowUnsandboxedCommands, false);
      assert.ok(s.settings.sandbox.filesystem.denyRead.includes(path.join(scratch, "plania-checkout")), "Plania's checkout is walled off");
    }
    // Its copy is a fresh checkout: no env file in it.
    assert.deepEqual(readdirSync(s.cwd).filter((f) => f.startsWith(".env")), []);
  }
  // The ordinary run, for contrast, gets its run token, the project's variable and the app's test database.
  assert.match(workProc.env.PLANIA_RUNNER_TOKEN ?? "", /^pla_/);
  assert.equal(workProc.env.APP_SECRET, "app-secret-value-123456");
  // PLA-363: on the database of its own initiative.
  assert.match(workProc.env.TEST_DATABASE_URL ?? "", /^postgres:\/\/localhost:5432\/micasa_test_[0-9a-f]{8}$/);
  assert.ok(workProc.mcp.mcpServers.plania);

  // The server's own check behind it: a sketch never starts with any of them.
  const project = (await store.get("projects", { id: pid }))!;
  const app = new Map([["API_KEY", APP_KEY]]);
  assert.equal(sketchEnvProblem({ PATH: "/bin", ANTHROPIC_API_KEY: "x" }, project, app), null);
  assert.match(sketchEnvProblem({ APP_SECRET: "v" }, project, app) ?? "", /APP_SECRET/);
  assert.match(sketchEnvProblem({ TEST_DATABASE_URL: "v" }, project, app) ?? "", /TEST_DATABASE_URL/);
  assert.match(sketchEnvProblem({ PLANIA_RUNNER_TOKEN: "v" }, project, app) ?? "", /PLANIA_RUNNER_TOKEN/);
  assert.match(sketchEnvProblem({ SOMETHING: APP_KEY }, project, app) ?? "", /app's env file/);
  assert.equal(resolveMotor({ sketch: true, qaModel: "opus", seat: { model: "opus", effort: null }, company: { model: "sonnet", effort: null } }).model, SKETCH_MODEL);

  // The sketches end: each keeps its answer and what it built; none is delivered.
  for (const s of sketchProcs) s.child.finish("A list of favourite houses with a heart button.");
  workProc.child.finish();
  await runner.waitForAllRuns();
  const round = (await store.find("sketchRounds", { taskKey: "MIC-IDEA1" }))[0]!;
  const done = await store.find("sketches", { roundId: round.id });
  assert.deepEqual(done.map((s) => s.status).sort(), ["done", "done", "done"]);
  assert.ok(done.every((s) => s.output?.includes("favourite houses") && s.diff?.includes("Favoritas.tsx")));
  assert.equal(gitCalls.some((c) => c[0] === "push"), false, "nothing was pushed");
  assert.equal((await store.find("pullRequests", {})).length, 0, "no PR");
});

test("keeping one sketch discards the others, and the planner is asked for the idea's plan with the pins; a live sketch is stopped when its round is discarded", async () => {
  const f = fakes();
  setSketchRouteDeps({ git: f.deps.git, env: f.deps.env, root: wtRoot, footprints: false });
  const round = (await store.find("sketchRounds", { taskKey: "MIC-IDEA1" }))[0]!;
  const all = (await store.find("sketches", { roundId: round.id })).sort((a, b) => a.n - b.n);
  const [kept, ...others] = all;
  for (const s of all) assert.ok(s.worktreePath && existsSync(s.worktreePath));

  // Only a finished sketch of an open round can be kept; a bad body is refused.
  assert.equal((await http("POST", `/api/projects/micasa/sketches/${round.id}/keep`, { sketch: "nope", pins: [] })).json.error, "NO_SKETCH");
  assert.equal((await http("POST", `/api/projects/micasa/sketches/${round.id}/keep`, { pins: [] })).status, 400);

  const res = await http("POST", `/api/projects/micasa/sketches/${round.id}/keep`, { sketch: kept!.id, pins: "El corazón es muy chico\n\nFalta el precio" });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.round.status, "kept");
  assert.deepEqual(res.json.round.pins, ["El corazón es muy chico", "Falta el precio"]);
  const after = await store.find("sketches", { roundId: round.id });
  assert.equal(after.find((s) => s.id === kept!.id)!.status, "kept");
  for (const o of others) {
    assert.equal(after.find((s) => s.id === o.id)!.status, "discarded");
    assert.equal(existsSync(o.worktreePath!), false, "a discarded sketch's copy is removed");
    assert.ok(gitCalls.some((c) => c[0] === "branch" && c[1] === "-D" && c[2] === o.branch), `branch ${o.branch} deleted`);
  }
  assert.ok(existsSync(kept!.worktreePath!), "the kept sketch's copy stays");
  // The planner (the product owner on the ten roles) is queued on the idea with the kept sketch and the pins.
  const keptRound = (await store.get("sketchRounds", { id: round.id }))!;
  const plannerRun = (await store.get("agentRuns", { id: keptRound.plannerRunId! }))!;
  assert.equal(plannerRun.taskKey, "MIC-IDEA1");
  assert.equal(plannerRun.role, "product-owner");
  assert.equal(plannerRun.lane, "work");
  // PLA-I93-5: the planner proposes the idea's plan (propose), no longer behaviours.
  assert.match(plannerRun.reason ?? "", /propose this idea's plan with propose/);
  assert.doesNotMatch(plannerRun.reason ?? "", /behaviour/);
  assert.equal(plannerRun.summary, "queued: plan for MIC-IDEA1");
  assert.match(plannerRun.reason ?? "", /El corazón es muy chico/);
  assert.match(plannerRun.reason ?? "", /borrador\/mic-idea1-1/);
  // The idea's stage is not touched by this lane.
  assert.equal((await store.get("tasks", { projectId: pid, key: "MIC-IDEA1" }))!.stage, null);
  assert.equal((await http("POST", `/api/projects/micasa/sketches/${round.id}/keep`, { sketch: kept!.id })).json.error, "ROUND_CLOSED");

  // The second idea's sketch: started now, discarded while it runs.
  await store.fix((uow) => uow.update("agentRuns", { projectId: pid, status: ["queued"] }, { status: "skipped", endedAt: uow.now }));
  const r2 = (await store.find("sketchRounds", { taskKey: "MIC-IDEA2" }))[0]!;
  const [s2] = await store.find("sketches", { roundId: r2.id });
  await store.fix((uow) => uow.update("agentRuns", { id: s2!.runId! }, { status: "queued", heldCode: null, endedAt: null }));
  await runner.admit(db, new Date(), f.deps as never);
  assert.equal((await store.get("sketches", { id: s2!.id }))!.status, "running");
  const gone = await discardRound(db, "micasa", r2.id, webCtx, { git: f.deps.git, env: f.deps.env, root: wtRoot, footprints: false });
  assert.ok("round" in gone && gone.round.status === "discarded");
  assert.equal((await store.get("sketches", { id: s2!.id }))!.status, "discarded");
  assert.equal((await store.get("agentRuns", { id: s2!.runId! }))!.status, "stopped");
  assert.equal(existsSync(sketchPathFor(wtRoot, "micasa", s2!.id)), false);
  // Done with the kept one too: the kept round's copy goes.
  const finished = await keepSketch(db, "micasa", round.id, { sketch: kept!.id, pins: [] }, webCtx);
  assert.equal("error" in finished && finished.error, "ROUND_CLOSED");
  await discardRound(db, "micasa", round.id, webCtx, { git: f.deps.git, env: f.deps.env, root: wtRoot, footprints: false });
  assert.equal(existsSync(kept!.worktreePath!), false);
});

// ---- Check 3

test("check 3: risky kinds and work with no screen get «Qué va a pasar» and no sketch", async () => {
  const before = (await store.find("sketchRounds", { projectId: pid })).length;
  const runsBefore = (await runsOf()).length;
  const cases: [string, string, Partial<NewRow<"tasks">>, Json, string, string][] = [
    ["MIC-PAY", "Cobrar con tarjeta a los clientes", {}, {}, "payments", "risky"],
    ["MIC-DEL", "Borrar los clientes inactivos", {}, {}, "deleting_data", "risky"],
    ["MIC-AUTH", "Iniciar sesión con Google", {}, {}, "sign_in", "risky"],
    ["MIC-REL", "Publicar la versión nueva", {}, {}, "releases", "risky"],
    ["MIC-INT", "Ordenar el código de las fichas", { cambio: "no_se_ve" }, {}, "internal", "no_screen"],
    ["MIC-BEH", "Recalcular el precio cada noche", { cambio: "se_comporta" }, {}, "behaviour", "no_screen"],
    ["MIC-NOS", "Avisar por WhatsApp cuando entra una visita", {}, { screen: false }, "behaviour", "no_screen"],
  ];
  for (const [key, title, extra, body, kind, why] of cases) {
    await idea(key, title, extra);
    const res = await http("POST", `/api/projects/micasa/ideas/${key}/sketches`, body);
    assert.equal(res.status, 200, `${key}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.lane, "what_happens", key);
    assert.equal(res.json.why, why, key);
    assert.equal(res.json.kind, kind, key);
    const r = res.json.record;
    for (const field of ["changes", "worst_case", "undo"]) assert.ok(typeof r[field] === "string" && r[field].length > 20, `${key}.${field}`);
    assert.match(r.changes, new RegExp(title.split(" ")[0]!));
    // The owner reads it through its own route.
    const read = await http("GET", `/api/projects/micasa/ideas/${key}/what-happens`);
    assert.equal(read.json.record.id, r.id);
  }
  // Every fixed kind was covered, and no sketch or run came of any of them.
  assert.deepEqual([...FIXED_KINDS].sort(), ["deleting_data", "payments", "releases", "sign_in"]);
  assert.equal((await store.find("sketchRounds", { projectId: pid })).length, before);
  assert.equal((await runsOf()).length, runsBefore);
  // Data work carries a dry run (this project has no copy settings, so it says so); a service, its test connection.
  const del = (await http("GET", "/api/projects/micasa/ideas/MIC-DEL/what-happens")).json.record;
  assert.equal(del.dry_run.status, "no_copy");
  assert.match(del.worst_case, /datos guardados/);
  const nos = (await http("GET", "/api/projects/micasa/ideas/MIC-NOS/what-happens")).json.record;
  assert.equal(nos.dry_run, null);
  assert.deepEqual({ service: nos.service_check.service, twin: nos.service_check.twin, ok: nos.service_check.ok }, { service: "WhatsApp", twin: false, ok: null });
  assert.match(nos.service_check.note, /todavía no tiene gemelo/);
  // A screen the owner asks to sketch can never turn a risky kind into one.
  assert.equal(laneOf({ workType: "code", cambio: null, title: "Pantalla de pagos con tarjeta", scope: "", ownerWords: null, areas: [] }, true).lane, "what_happens");
  assert.equal(laneOf({ workType: "code", cambio: null, title: "Una lista de casas", scope: "", ownerWords: null, areas: ["src/auth/login.tsx"] }).lane, "what_happens");
  assert.equal(laneOf({ workType: "code", cambio: null, title: "Una lista de casas", scope: "", ownerWords: null, areas: [] }).lane, "sketch");
  // Only ideas get sketches.
  await ticket("MIC-T1");
  assert.equal((await http("POST", "/api/projects/micasa/ideas/MIC-T1/sketches", {})).json.error, "NOT_AN_IDEA");
});

test("the dry run counts rows on a copy before and after the change's migrations, and never writes to the app's database", async () => {
  const app = path.join(scratch, "repos", "datos");
  const wt = path.join(scratch, "worktrees", "datos", "DAT-1");
  mkdirSync(app, { recursive: true });
  mkdirSync(wt, { recursive: true });
  const BASE = "postgres://owner@localhost:5432/datosapp";
  writeFileSync(path.join(app, ".env.local"), `DATABASE_URL=${BASE}\n`);
  const project = { ...(await store.get("projects", { id: pid }))!, slug: "micasa", settings: { local: { repo_path: app }, capture: { database: { env_var: "DATABASE_URL", migrate_command: "pnpm db:migrate" } } } } as never;
  const calls: { cmd: string; cwd: string; env: NodeJS.ProcessEnv }[] = [];
  let counted = 0;
  const exec = async (cmd: string, o: { cwd: string; env?: NodeJS.ProcessEnv }) => {
    calls.push({ cmd, cwd: o.cwd, env: o.env ?? {} });
    if (cmd.includes("query_to_xml")) {
      counted += 1;
      return { code: 0, stdout: counted === 1 ? "public.clients|120\npublic.visits|40\n" : "public.clients|95\npublic.visits|40\n", stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  const out = await dataDryRun(db, project, wt, { exec, pgPath: async () => "/usr/bin", footprints: false });
  assert.equal(out.status, "done", JSON.stringify(out));
  assert.equal(out.database, "datosapp_ensayo");
  assert.deepEqual(out.tables, [
    { table: "public.clients", before: 120, after: 95 },
    { table: "public.visits", before: 40, after: 40 },
  ]);
  assert.equal(out.changed, 1);
  assert.match(out.note, /1 tabla cambia/);
  // The migrations ran in the change's worktree against the copy, never the app's own database.
  const migrate = calls.find((c) => c.cmd === "pnpm db:migrate")!;
  assert.equal(migrate.cwd, wt);
  assert.equal(migrate.env.DATABASE_URL, "postgres://owner@localhost:5432/datosapp_ensayo");
  // The counts read the copy; the app's database is only read by pg_dump; the copy is dropped at the end.
  for (const c of calls.filter((c) => c.cmd.includes("query_to_xml"))) assert.ok(c.cmd.startsWith('psql "$PLANIA_COPY_URL"'));
  for (const c of calls) assert.equal(c.cmd.includes(BASE), false, "no URL on a command line");
  assert.match(calls.at(-1)!.cmd, /drop database if exists datosapp_ensayo/);
  assert.equal(calls.some((c) => /drop database if exists datosapp\b(?!_)/.test(c.cmd)), false);
  // No change yet, a remote database, or a failed migration: said plainly, nothing touched.
  assert.equal((await dataDryRun(db, project, null, { exec, footprints: false })).status, "no_change");
  writeFileSync(path.join(app, ".env.local"), "DATABASE_URL=postgres://owner@db.example.com:5432/datosapp\n");
  assert.equal((await dataDryRun(db, project, wt, { exec, footprints: false })).status, "not_local");
  writeFileSync(path.join(app, ".env.local"), `DATABASE_URL=${BASE}\n`);
  const failing = async (cmd: string, o: { cwd: string; env?: NodeJS.ProcessEnv }) => (cmd === "pnpm db:migrate" ? { code: 1, stdout: "", stderr: "boom" } : exec(cmd, o));
  const bad = await dataDryRun(db, project, wt, { exec: failing, pgPath: async () => "", footprints: false });
  assert.equal(bad.status, "failed");
  assert.match(bad.note, /no se tocaron/);
  assert.deepEqual([...parseCounts("a.b|3\nnoise\nc.d|x\n")], [["a.b", 3]]);
});

test("the twin seam: no service has a twin yet, and a directory step 11 sets is used for the test connection", async () => {
  const project = (await store.get("projects", { id: pid }))!;
  const none = await testConnection(project, "Stripe", NO_TWINS);
  assert.deepEqual({ twin: none.twin, ok: none.ok }, { twin: false, ok: null });
  const tried: string[] = [];
  const dir = { twinOf: async (_p: unknown, s: string) => ({ service: s, url: "http://127.0.0.1:9/twin" }), tryConnection: async (t: { url: string }) => (tried.push(t.url), { ok: true, detail: "ok" }) };
  const yes = await testConnection(project, "Stripe", dir);
  assert.deepEqual({ twin: yes.twin, ok: yes.ok }, { twin: true, ok: true });
  assert.deepEqual(tried, ["http://127.0.0.1:9/twin"]);
});

// ---- On the MacBook (00-macbook M5)

test("on a machine short of memory the sketches of a round run one after another, and the next starts when one ends", async () => {
  const f = fakes();
  // Room for one run over the floor (1500 MB by default), not for two.
  f.deps.machine = () => ({ freeMb: 1_800, freeDiskGb: 500, runMb: 400 });
  setSketchRouteDeps({ git: f.deps.git, env: f.deps.env, root: wtRoot, footprints: false });
  await store.fix((uow) => uow.update("agentRuns", { projectId: pid, status: ["queued"] }, { status: "skipped", endedAt: uow.now }));
  await idea("MIC-IDEA3", "Una vista de calendario de visitas");
  const started = await http("POST", "/api/projects/micasa/ideas/MIC-IDEA3/sketches", {});
  assert.equal(started.json.lane, "sketch", JSON.stringify(started.json));
  const ids = started.json.round.sketches.map((s: Json) => s.id) as string[];
  assert.equal(ids.length, 3);

  await runner.admit(db, new Date(), f.deps as never);
  const rows = async () => (await store.find("sketches", { roundId: started.json.round.id })) as { id: string; status: string; runId: string | null }[];
  const live = async () => (await rows()).filter((s) => s.status === "running");
  assert.equal((await live()).length, 1, "one sketch at a time");
  const waiting = (await store.find("agentRuns", { projectId: pid, lane: "sketch", status: "queued" })) as { heldCode: string | null; heldDetail: Json | null }[];
  assert.equal(waiting.length, 2);
  for (const w of waiting) {
    assert.equal(w.heldCode, "machine");
    assert.equal(w.heldDetail?.lane, "sketch");
    assert.equal(w.heldDetail?.running, 1);
  }
  assert.equal(f.spawned.length, 1);

  // The first ends; the next one starts on the next pass.
  f.spawned[0]!.child.finish("Calendar sketch.");
  await runner.waitForAllRuns();
  await runner.admit(db, new Date(), f.deps as never);
  assert.equal((await rows()).filter((s) => s.status === "done").length, 1);
  assert.equal((await live()).length, 1);
  assert.equal(f.spawned.length, 2);
  f.spawned[1]!.child.finish("Calendar sketch two.");
  await runner.waitForAllRuns();
  await runner.admit(db, new Date(), f.deps as never);
  f.spawned[2]!.child.finish("Calendar sketch three.");
  await runner.waitForAllRuns();
  assert.deepEqual((await rows()).map((s) => s.status).sort(), ["done", "done", "done"]);
  await discardRound(db, "micasa", started.json.round.id, webCtx, { git: f.deps.git, env: f.deps.env, root: wtRoot, footprints: false });
});

// ---- The foreign keys

test("deleting an idea removes its rounds, sketches and records", async () => {
  const count = async (table: string, key: string) => Number((await raw.query(`select count(*)::int as n from ${table} where project_id = $1 and task_key = $2`, [pid, key])).rows[0].n);
  assert.ok((await count("sketch_rounds", "MIC-IDEA1")) > 0);
  assert.ok((await count("sketches", "MIC-IDEA1")) > 0);
  assert.ok((await count("what_happens", "MIC-PAY")) > 0);
  // A run row can name the lane; another lane is still refused.
  await assert.rejects(raw.query(`update agent_runs set lane = 'other' where project_id = $1`, [pid]), /agent_runs_lane_check/);
  await raw.query(`delete from tasks where project_id = $1 and key in ('MIC-IDEA1', 'MIC-PAY')`, [pid]);
  assert.equal(await count("sketch_rounds", "MIC-IDEA1"), 0);
  assert.equal(await count("sketches", "MIC-IDEA1"), 0);
  assert.equal(await count("what_happens", "MIC-PAY"), 0);
});
