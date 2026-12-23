// PLA-363: each initiative builds and is reviewed on its own test database. Two initiatives of one project get two
// names, in the builder's run and in the final review, also when the check's command sets the URL itself; the same
// initiative always gets the same one; a remote URL, the app's own database and a project that opted out are left
// alone; the database is a footprint that goes with the last folder. Fake Claude, git and Postgres; the last test uses
// the machine's real Postgres, on plania_test_* names only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import pg from "pg";
import { ADMIN_URL, PG_USER, resetTestDb, useTestEnv, type TestDb } from "./helpers.js";
import { needs } from "./platform.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const runner = await import("../src/runner/runner.js");
const writes = await import("../src/mcp/writes.js");
const { sweepCloses } = await import("../src/runner/close.js");
const { worktreePathFor } = await import("../src/runner/worktree.js");
const { qaSettingsSchema } = await import("../src/runner/qa-settings.js");
const { classifyTool } = await import("../src/runner/activity.js");
const { dropIdleTestDbs, ownTestUrl, ownTestValues, prepareTestDbs, setTestDbDeps, testDbName } = await import("../src/runner/test-db.js");

type Json = Record<string, any>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-363-"));
const ROOT = path.join(scratch, "worktrees");
const REPO = path.join(scratch, "repo");
const ACT = { actor: { agent: "test", session_id: "s-363" } } as never;
const SHARED = "postgresql://yo:clave@localhost:5432/filmia_verify?schema=public"; // a made-up login: gitleaks:allow
const TEST_DB = `plania_test_${createHash("sha1").update(import.meta.dirname).digest("hex").slice(0, 6)}`;
const APP = `DATABASE_URL=postgresql://localhost:5432/filmia\nTEST_DATABASE_URL=${SHARED}\n`;
const VERIFY = [{ name: "test", command: "export TEST_DATABASE_URL=postgresql://localhost:5432/filmia_verify; npm run test:db", when: "close" }];
const HEAD = "c1c2c3c4c5c6c7c8c9c0d1d2d3d4d5d6d7d8d9d0";
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];

// A Postgres that only knows names.
let databases = new Set<string>();
let answers = true;
const fakePg = async (command: string) => {
  if (!answers) return { code: 2, stdout: "", stderr: "connection refused" };
  if (command.includes("pg_database")) return { code: 0, stdout: [...databases].filter((d) => command.includes(`'${d}'`)).join("\n"), stderr: "" };
  const made = /create database (\w+)/.exec(command)?.[1];
  if (made) databases.add(made);
  const dropped = /drop database if exists (\w+)/.exec(command)?.[1];
  if (dropped) databases.delete(dropped);
  return { code: 0, stdout: "", stderr: "" };
};
const nameOf = (url: string) => new URL(url).pathname.slice(1);
const project = async () => (await runnerProject()) as never;
const runnerProject = async () => {
  const { projectOf } = await import("../src/maquinas/machines.js");
  return projectOf(db, "micasa");
};
const live = async () => (await raw.query(`select locator, teardown from footprints where kind = 'database' and released_at is null order by locator`)).rows as { locator: string; teardown: string }[];

async function initiative(title: string): Promise<{ key: string; step: string }> {
  const i = (await writes.createTask(db, { project: "micasa", kind: "initiative", title, scope: "PRD", summary: "s", next_action: "na" } as never, ACT)) as Json;
  await raw.query(`update tasks set status = 'Active' where key = $1`, [i.key]);
  const s = (await writes.createTask(db, { project: "micasa", title: `Paso de ${title}`, scope: "s", checks: ["c"], work_type: "code", status: "Ready", parent_key: i.key, phase: 1 } as never, ACT)) as Json;
  return { key: i.key, step: s.key };
}

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  await seedOrg(db);
  mkdirSync(REPO, { recursive: true });
  writeFileSync(path.join(REPO, ".env.local"), APP);
  await raw.query(`update runner_settings set max_concurrent = 10, cooldown_minutes = 0, max_starts_per_minute = 100, company_paused = false`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, now() + interval '3 hours')`);
  await raw.query(`insert into docs (project_id, title, markdown, actor) select id, 'Prompt: Taller', '# Prompt: Taller', '{"agent":"test","session_id":"s"}' from projects where slug = 'micasa'`);
});
beforeEach(async () => {
  databases = new Set(["filmia", "filmia_verify"]);
  answers = true;
  setTestDbDeps({ exec: fakePg, pgPath: async () => "/usr/bin" });
  await raw.query(`delete from footprints`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
  await raw.query(`update projects set settings = coalesce(settings, '{}'::jsonb) || $1::jsonb where slug = 'micasa'`, [JSON.stringify({ local: { repo_path: REPO }, qa: { verify: VERIFY } })]);
  await raw.query(`update tasks set status = 'Done'`);
});
after(async () => {
  await runner.waitForAllRuns();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-363: only the database name changes, it differs by initiative and it is stable", () => {
  const a = ownTestUrl(SHARED, "filmia", "FIL-I84")!;
  const b = ownTestUrl(SHARED, "filmia", "FIL-I85")!;
  assert.notEqual(a.name, b.name);
  assert.match(a.name, /^filmia_verify_[0-9a-f]{8}$/);
  assert.equal(a.url, SHARED.replace("filmia_verify", a.name), "host, user, port and options stay");
  assert.equal(ownTestUrl(SHARED, "filmia", "FIL-I84")!.name, a.name);
  assert.ok(testDbName("x".repeat(50), "p", "I").length <= 63, "within Postgres's limit");
});

test("PLA-363: a remote host, another engine, the app's own database and an opted-out project stay as they are", () => {
  const p = { slug: "filmia", settings: {} } as never;
  const app = new Map([["DATABASE_URL", "postgresql://127.0.0.1:5432/filmia"], ["TEST_DATABASE_URL", SHARED]]);
  const env = {
    TEST_DATABASE_URL: "postgresql://yo@db.example.com:5432/filmia_verify",
    REDIS_TEST_URL: "redis://localhost:6379/1",
    DATABASE_URL: "postgresql://localhost:5432/filmia",
    TEST_DB_APP: "postgresql://localhost/filmia",
    E2E_TEST_USER: "prueba@example.com",
  };
  const own = ownTestValues(p, "FIL-I84", app);
  assert.deepEqual(own.env(env), env);
  const remote = "export TEST_DATABASE_URL=postgresql://db.example.com/x; DATABASE_URL=postgresql://localhost/otra npm test";
  assert.equal(own.command(remote), remote, "nor a name that is not a test one");
  assert.equal(own.made.size, 0);
  // The app's database listed among the build's keys (Llaves) is still the app's.
  const listed = ownTestValues({ slug: "filmia", settings: { runner: { test_env: ["DATABASE_URL"] } } } as never, "FIL-I84", app);
  assert.equal(listed.env({ DATABASE_URL: app.get("DATABASE_URL")! }).DATABASE_URL, app.get("DATABASE_URL"));
  assert.ok(qaSettingsSchema.safeParse({ own_test_db: false }).success);
  const off = ownTestValues({ slug: "filmia", settings: { qa: { own_test_db: false } } } as never, "FIL-I84", app);
  assert.equal(off.env({ TEST_DATABASE_URL: SHARED }).TEST_DATABASE_URL, SHARED);
  assert.equal(off.command(VERIFY[0]!.command), VERIFY[0]!.command);
});

test("PLA-363: a check run on the initiative's own database still counts as running the tests", () => {
  const listed = "TEST_DATABASE_URL=postgresql://localhost:5432/filmia_verify ./revisar.sh";
  const own = ownTestValues({ slug: "filmia", settings: {} } as never, "FIL-I84", new Map());
  const told = own.command(listed);
  assert.notEqual(told, listed);
  assert.equal(classifyTool("Bash", { command: told }, [listed]), "tests");
  assert.equal(classifyTool("Bash", { command: "./otra.sh" }, [listed]), null);
});

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
}
/** A builder's run on a step: the environment and the prompt its Claude got. */
async function build(step: string): Promise<{ env: Record<string, string>; said: string }> {
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, summary, task_key, work_key, trigger, lane)
     select a.id, p.id, 'taller', 'queued', 'queued: event x', $1, 'task:' || $1, 'event', 'work' from agents a, projects p where a.slug = 'taller-micasa' and p.slug = 'micasa'`,
    [step],
  );
  let seen: { env: Record<string, string>; said: string } | null = null;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_WORKER_ID: "test:main" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: ROOT,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async () => ({ code: 0, stdout: "", stderr: "" }),
    spawn: (_c: string, args: string[], o: { env: Record<string, string> }) => {
      seen = { env: o.env, said: args.join("\n") };
      const c = new FakeChild(71_000);
      setImmediate(() => (c.stdout.end(), c.stderr.end(), c.emit("exit", 0, null)));
      return c;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
  };
  await runner.drainQueue(db, new Date(), deps as never);
  await runner.waitForAllRuns();
  assert.ok(seen, `the run of ${step} started: ${JSON.stringify((await raw.query(`select status, summary from agent_runs where task_key = $1`, [step])).rows)}`);
  return seen;
}
/** The final review of an initiative whose step was delivered: what its check ran with. */
async function review(i: { key: string; step: string }): Promise<{ command: string; url: string }> {
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), branch = $2 where key = $1`, [i.step, `plania/${i.step.toLowerCase()}`]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.status', '{"agent":"taller","session_id":"t"}', '{"from":"In progress","to":"In review"}' from tasks where key = $1`, [i.step]);
  mkdirSync(worktreePathFor(ROOT, "micasa", i.step), { recursive: true });
  const ran: { command: string; url: string }[] = [];
  const git = async (args: string[]) => {
    if (args[0] === "rev-parse") return { code: 0, stdout: args[1] === "--abbrev-ref" ? `plania/${i.step.toLowerCase()}\n` : `${HEAD}\n`, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  await sweepCloses(db, new Date(), {
    exec: async (command: string, o: { env: Record<string, string> }) => (ran.push({ command, url: o.env.TEST_DATABASE_URL ?? "" }), { code: 0, stdout: "", stderr: "" }),
    git,
    env: { HOME: scratch, PATH: "/usr/bin:/bin" },
    appEnv: () => new Map([["DATABASE_URL", "postgresql://localhost:5432/filmia"], ["TEST_DATABASE_URL", SHARED]]),
    load: () => 0,
    worktreeRoot: ROOT,
    probadorBusy: () => false,
    wait: true,
  } as never);
  const mine = ran.filter((r) => r.command.includes("test:db"));
  assert.equal(mine.length, 1, JSON.stringify(ran));
  // Finished, so the next review is only its own initiative's.
  await raw.query(`update tasks set status = 'Done' where key = any($1)`, [[i.key, i.step]]);
  return mine[0]!;
}

test("PLA-363: two initiatives get two databases, each the same one in its build and in its final review", async () => {
  const a = await initiative("Catálogo");
  const b = await initiative("Agenda");
  const names: string[] = [];
  for (const i of [a, b]) {
    const run = await build(i.step);
    const name = nameOf(run.env.TEST_DATABASE_URL!);
    assert.equal(run.env.TEST_DATABASE_URL, SHARED.replace("filmia_verify", name));
    assert.equal(name, testDbName("filmia_verify", "micasa", i.key));
    assert.ok(databases.has(name), "made before the run started");
    const reviewed = await review(i);
    assert.equal(nameOf(reviewed.url), name);
    assert.equal(reviewed.command, `export TEST_DATABASE_URL=postgresql://localhost:5432/${name}; npm run test:db`, "the command's own export would win over the environment");
    names.push(name);
  }
  assert.notEqual(names[0], names[1]);
  assert.ok(databases.has("filmia_verify") && databases.has("filmia"), "the shared one and the app's are left alone");
  const results = (await raw.query(`select command from results where command like '%test:db%'`)).rows;
  assert.ok(results.every((r) => !/_[0-9a-f]{8};/.test(r.command)), "what is recorded is the command the project configured");
});

test("PLA-363: the database is a footprint with its dropdb, and goes when the initiative's last folder does", async () => {
  const i = await initiative("Fichas");
  const p = await project();
  const app = new Map([["TEST_DATABASE_URL", SHARED]]);
  const own = await prepareTestDbs(db, p, i.step, app, { TEST_DATABASE_URL: SHARED });
  const name = nameOf(own.env.TEST_DATABASE_URL!);
  await prepareTestDbs(db, p, i.key, app, { TEST_DATABASE_URL: SHARED });
  assert.deepEqual(await live(), [{ locator: `${name}@127.0.0.1:5432`, teardown: `dropdb --if-exists -h localhost -p 5432 ${name}` }], "once, whoever asks");

  const wt = worktreePathFor(ROOT, "micasa", i.step);
  mkdirSync(wt, { recursive: true });
  await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, role, status, started_at, ended_at, worktree_path)
     select a.id, p.id, $1, 'taller', 'ok', now(), now(), $2 from agents a, projects p where a.slug = 'taller-micasa' and p.slug = 'micasa'`,
    [i.step, wt],
  );
  const git = async () => ({ code: 0, stdout: "", stderr: "" });
  await runner.cleanupWorktrees(db, { git, worktreeRoot: ROOT } as never);
  assert.ok(databases.has(name), "the step is open and its folder is there");
  await raw.query(`update tasks set status = 'Merged' where key = $1`, [i.step]);
  await runner.cleanupWorktrees(db, { git, worktreeRoot: ROOT } as never);
  assert.equal(databases.has(name), false);
  assert.deepEqual(await live(), []);
  assert.ok(databases.has("filmia_verify"));
});

test("PLA-363: when Postgres does not answer the work goes on with the shared URL and nothing is registered", async () => {
  answers = false;
  const i = await initiative("Sin base");
  const own = await prepareTestDbs(db, await project(), i.step, new Map([["TEST_DATABASE_URL", SHARED]]), { TEST_DATABASE_URL: SHARED }, [VERIFY[0]!.command]);
  assert.equal(own.env.TEST_DATABASE_URL, SHARED);
  assert.equal(own.command(VERIFY[0]!.command), VERIFY[0]!.command);
  assert.deepEqual(await live(), []);
});

test("PLA-363: on a real Postgres the copy starts with the shared one's tables, and the drop takes only the copy", { skip: needs({ posix: true, tools: ["psql", "pg_dump"] }) }, async () => {
  setTestDbDeps({});
  const base = `${TEST_DB}_ver`;
  const url = `postgres://${PG_USER}@localhost:5432/${base}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  const has = async (n: string) => ((await admin.query(`select 1 from pg_database where datname = $1`, [n])).rowCount ?? 0) > 0;
  const i = await initiative("De verdad");
  const name = testDbName(base, "micasa", i.key);
  try {
    await admin.query(`drop database if exists ${base} with (force)`);
    await admin.query(`create database ${base}`);
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    await c.query(`create table peliculas (id int); insert into peliculas values (1), (2)`);
    await c.end();
    const app = new Map([["TEST_DATABASE_URL", `${url}?schema=public`]]);
    const own = await prepareTestDbs(db, await project(), i.step, app, { TEST_DATABASE_URL: `${url}?schema=public` });
    assert.equal(nameOf(own.env.TEST_DATABASE_URL!), name);
    const mine = new pg.Client({ connectionString: url.replace(base, name) });
    await mine.connect();
    assert.equal((await mine.query(`select count(*)::int as n from peliculas`)).rows[0].n, 2);
    await mine.query(`drop table peliculas`);
    await mine.end();
    assert.equal(await dropIdleTestDbs(db, { root: ROOT, appEnv: () => app }), 1);
    assert.equal(await has(name), false);
    assert.equal(await has(base), true);
    assert.deepEqual(await live(), []);
  } finally {
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.query(`drop database if exists ${base} with (force)`);
    await admin.end();
  }
});
