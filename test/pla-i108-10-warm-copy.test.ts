// PLA-I108-10: one warm copy per initiative.
//   1. the first look of an initiative's second step makes no database and starts no server: the copy the first step
//      looked at is still up, although that step's run ended;
//   2. a look at a copy that is up answers two views in under 20 seconds (measured here with a real Chrome on a tiny
//      local app, when this system has a Chrome; the browser and its sign-in are kept between looks);
//   3. a migration a step adds is applied to the copy's database before the photo;
//   4. the copy stops when the initiative lands, or after its idle limit, and gives back its server and database;
//   5. a look never waits more than a fixed limit behind other heavy work.
// A fake browser and a fake app process stand in for Chrome and the app, except in the measured test; the worktree
// is a real git repository; the database, the stills store and the tool's rules are real.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const STORE = mkdtempSync(path.join(tmpdir(), "plania-i108-10-store-"));
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i108-10-tmp-"));
process.env.PLANIA_CAPTURES_DIR = STORE;
const { makeDb } = await import("../src/db/client.js");
const { createTask, claim } = await import("../src/mcp/writes.js");
const { ToolError } = await import("../src/mcp/queries.js");
const { look, endLooks, liveLooks, resetLooks, setLookDeps, sweepLooks, warmCopyOf, lookSuffix, LOOK_IDLE_MS, LOOK_INI_IDLE_MS, LOOK_SLOT_WAIT_MS } = await import("../src/captures/look.js");
const { migrationsMark, slotWithin } = await import("../src/captures/look-warm.js");
const { ONE_BRANCH_EVENT } = await import("../src/runner/one-branch.js");
const { supported } = await import("../src/lib/system-support.js");
type Browser = import("../src/captures/chrome.js").Browser;
type LookDeps = import("../src/captures/look.js").LookDeps;
type Json = Record<string, any>;

const P = "tienda";
const BR = "plania/tnd-i1";
const runA = { actor: { agent: "taller", session_id: "run-0123456789abcdef", machine: "ci" } };
const runB = { actor: { agent: "taller", session_id: "run-fedcba9876543210", machine: "ci" } };
const SESSION = { login_path: "/entrar", user: "persona@example.com", user_field: "email", password_field: "password", password_command: "set-password {user}" };
const SETTINGS = {
  start_command: "start-app --port {port}",
  port: 4500,
  ready_path: "/",
  pages: [{ key: "inicio", path: "/", label: "Inicio" }],
  database: { env_var: "DATABASE_URL", migrate_command: "migrate-app" },
  session: SESSION,
};

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

// What the fakes saw, in order.
const seen = { spawns: [] as { command: string; cwd: string; env: NodeJS.ProcessEnv }[], kills: [] as string[], drops: [] as string[], copies: [] as string[], log: [] as string[], launches: 0, closes: 0, logins: 0, acquires: 0 };
let migrateOk = true;
let queue: NonNullable<LookDeps["queue"]>;
const children = new Map<number, EventEmitter>();
const passwords = new Map<string, string>();

// A pretend app behind a login: /cuenta wants a signed-in visitor.
const browser = async (): Promise<Browser> => {
  seen.launches += 1;
  let at = "";
  let who: string | null = null;
  let vp = { width: 0, height: 0, scale: 1 };
  return {
    page: {
      async setViewport(v) {
        vp = v;
      },
      async goto(url) {
        at = url;
        if (new URL(url).pathname === "/cuenta" && !who) at = new URL("/entrar", url).href;
        return { status: 200, url: at };
      },
      async evaluate<T>(js: string): Promise<T> {
        if (js.includes("__planiaFormReady")) return true as T;
        if (js.includes("requestSubmit")) {
          const user = [...passwords.keys()].find((u) => js.includes(JSON.stringify(u)) && js.includes(JSON.stringify(passwords.get(u))));
          if (user) {
            who = user;
            seen.logins += 1;
            at = new URL("/inicio", at).href;
          }
          return "ok" as T;
        }
        if (js === "location.pathname") return new URL(at).pathname as T;
        if (js === "location.href") return at as T;
        return null as T;
      },
      async screenshot() {
        seen.log.push(`photo ${new URL(at).pathname}@${vp.width}`);
        return png(vp.width * vp.scale, 900 * vp.scale);
      },
    },
    async close() {
      seen.closes += 1;
    },
  };
};
const exec: NonNullable<LookDeps["exec"]> = async (command, opts) => {
  seen.log.push(`exec ${command} [${opts.env?.PLANIA_COPY_URL ?? opts.env?.DATABASE_URL ?? ""}]`);
  if (command.startsWith("psql ")) seen.log.push(`sql ${opts.stdin ?? ""}`);
  if (command.startsWith("psql ") && /broken/.test(opts.stdin ?? "")) return { code: 3, stdout: "", stderr: 'psql:<stdin>:1: ERROR:  relation "broken" does not exist\n' };
  const set = /^set-password (\S+)$/.exec(command);
  if (set) passwords.set(set[1]!, (opts.stdin ?? "").split("\n")[0]!);
  if (command === "migrate-app" && !migrateOk) return { code: 1, stdout: "", stderr: 'error: column "total" of relation "pedidos" already exists\n' };
  return { code: 0, stdout: "", stderr: "" };
};
const fetchOk = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
const deps = (over: Partial<LookDeps> = {}): LookDeps => ({
  spawn: (command, opts) => {
    seen.spawns.push({ command, cwd: opts.cwd, env: opts.env });
    const child = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter };
    child.pid = 41_000 + seen.spawns.length;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    children.set(child.pid, child);
    return child as never;
  },
  kill: (pid, signal) => {
    seen.kills.push(`${pid}:${signal}`);
    children.get(pid)?.emit("exit", null, signal);
  },
  copyDatabase: async (_db, input) => {
    seen.copies.push(input.suffix);
    return { ok: true, env: { DATABASE_URL: `postgres://localhost:5432/app${input.suffix}` }, name: `app${input.suffix}`, drop: async () => void seen.drops.push(input.suffix) };
  },
  pickPort: async () => 4500 + seen.spawns.length + 1,
  fetch: fetchOk,
  exec,
  captureDeps: { launch: browser, fetch: fetchOk, exec, loginWaitMs: 50, formWaitMs: 50 },
  queue,
  footprints: false,
  hooks: false,
  pollMs: 5,
  startTimeoutMs: 2_000,
  tmp: TMP,
  ...over,
});

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let wt: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

function worktree(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "plania-i108-10-wt-"));
  writeFileSync(path.join(dir, "package.json"), "{}\n");
  mkdirSync(path.join(dir, "node_modules"));
  mkdirSync(path.join(dir, "drizzle", "migrations"), { recursive: true });
  writeFileSync(path.join(dir, "drizzle", "migrations", "0001_start.sql"), "create table pedidos (id int);\n");
  writeFileSync(path.join(dir, ".gitignore"), "node_modules\n");
  git(dir, "init", "-q", "-b", BR);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}
const made: string[] = [];
async function initiative(title: string): Promise<{ key: string; id: string }> {
  const i = (await createTask(db, { project: P, kind: "initiative", title, scope: "s" } as never, runA as never)) as Json;
  await raw.query("update tasks set branch = $2, status = 'Active' where key = $1", [i.key, BR]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"t","session_id":"s"}'::jsonb, $3::jsonb from tasks where key = $1`, [i.key, ONE_BRANCH_EVENT, JSON.stringify({ branch: BR })]);
  return { key: i.key, id: (await raw.query("select id from tasks where key = $1", [i.key])).rows[0].id };
}
/** A ticket claimed by a run in a worktree: a step of the initiative, or a standalone ticket. */
async function claimed(ctx: typeof runA, parent: string | null, dir = wt, project = P): Promise<string> {
  const t = (await createTask(db, { project, title: "Paso", scope: "s", checks: ["c"], ...(parent ? { parent_key: parent } : {}) } as never, ctx as never)) as Json;
  await claim(db, { project, key: t.key, workspace: { worktree_path: dir, branch: BR } } as never, ctx as never);
  return t.key;
}
const reset = () => {
  for (const k of ["spawns", "kills", "drops", "copies", "log"] as const) seen[k].length = 0;
  seen.launches = seen.closes = seen.logins = seen.acquires = 0;
};
async function refusal(p: Promise<unknown>): Promise<Json | null> {
  try {
    await p;
    return null;
  } catch (e) {
    assert.ok(e instanceof ToolError, String(e));
    return { code: e.code, ...(e.detail as Json) };
  }
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  wt = worktree();
  made.push(wt);
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda', 'Tienda', 'TND', true, $1::jsonb)`, [JSON.stringify({ capture: SETTINGS, local: { repo_path: path.join(TMP, "no-repo") } })]);
});
beforeEach(() => {
  resetLooks();
  reset();
  migrateOk = true;
  queue = { acquire: async () => ((seen.acquires += 1), () => undefined) };
  setLookDeps(deps());
});
after(async () => {
  resetLooks();
  await closeDb?.();
  await raw?.end();
  for (const d of [STORE, TMP, ...made]) rmSync(d, { recursive: true, force: true });
});

describe("PLA-I108-10 #1: the copy is the initiative's, and outlives a step's run", () => {
  test("the second step's first look makes no database and starts no server", async () => {
    const i = await initiative("Pedidos");
    const one = await claimed(runA, i.key);
    const first = await look(db, { project: P, key: one, views: [{ path: "/" }] }, runA);
    assert.equal(first.started, true);
    assert.equal(first.ok, 2);
    assert.deepEqual(seen.copies, [lookSuffix(`ini:${i.key}`)], "the database is named after the initiative, not the run");
    assert.equal(seen.spawns.length, 1);
    assert.equal(seen.spawns[0]!.cwd, wt);
    assert.deepEqual(liveLooks().map((l) => [l.initiative, l.worktree]), [[i.key, wt]]);

    // The first step's run ends: its own things go, the initiative's copy stays.
    assert.equal(await endLooks(db, [runA.actor.session_id]), 0);
    assert.equal(liveLooks().length, 1);
    assert.deepEqual(seen.kills, []);
    assert.deepEqual(seen.drops, []);

    // The second step, another run, the same worktree.
    const two = await claimed(runB, i.key);
    const second = await look(db, { project: P, key: two, views: [{ path: "/" }] }, runB);
    assert.equal(second.started, false, "the copy was already up");
    assert.equal(second.ok, 2);
    assert.equal(second.base_url, first.base_url);
    assert.equal(seen.copies.length, 1, "no second database");
    assert.equal(seen.spawns.length, 1, "no second server");
    assert.equal(seen.acquires, 1, "a look at a copy that is up takes no heavy slot");
  });

  test("each step's photos are its own, taken from the shared copy", async () => {
    const i = await initiative("Pedidos por paso");
    const one = await claimed(runA, i.key);
    await look(db, { project: P, key: one, views: [{ path: "/" }] }, runA);
    await endLooks(db, [runA.actor.session_id]);
    const two = await claimed(runB, i.key);
    await look(db, { project: P, key: two, views: [{ path: "/" }] }, runB);
    const rows = (await raw.query("select t.key, count(*)::int as n from capture_stills s join tasks t on t.id = s.task_id where s.side = 'mira' and t.key = any($1) group by t.key order by t.key", [[one, two]])).rows;
    assert.deepEqual(rows, [{ key: one, n: 2 }, { key: two, n: 2 }].sort((a, b) => a.key.localeCompare(b.key, "en")));
    assert.equal(seen.copies.length, 1);
    assert.equal(seen.spawns.length, 1);
  });

  test("a standalone ticket's copy is still its run's: it goes when the run ends", async () => {
    const key = await claimed(runA, null);
    await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    assert.deepEqual(seen.copies, [lookSuffix(runA.actor.session_id)]);
    assert.equal(liveLooks()[0]!.initiative, null);
    assert.equal(await endLooks(db, [runA.actor.session_id]), 1);
    assert.equal(liveLooks().length, 0);
    assert.equal(seen.drops.length, 1);
  });

  test("another worktree of the same initiative keeps the database and only restarts the server there", async () => {
    const i = await initiative("Pasos en paralelo");
    const one = await claimed(runA, i.key);
    await look(db, { project: P, key: one, views: [{ path: "/" }] }, runA);
    const other = worktree();
    made.push(other);
    const two = await claimed(runB, i.key, other);
    const r = await look(db, { project: P, key: two, views: [{ path: "/" }] }, runB);
    assert.equal(r.started, true);
    assert.equal(seen.copies.length, 1, "the same database");
    assert.deepEqual(seen.drops, []);
    assert.deepEqual(seen.spawns.map((s) => s.cwd), [wt, other]);
    assert.equal(seen.spawns[1]!.env.DATABASE_URL, seen.spawns[0]!.env.DATABASE_URL);
    assert.ok(seen.log.some((l) => l.startsWith("exec migrate-app")), "the other worktree's migrations are applied to it");
    assert.deepEqual(liveLooks().map((l) => l.worktree), [other]);
  });
});

describe("PLA-I108-10 #2: a look at a copy that is up is quick", () => {
  test("the browser and its sign-in are kept: the second look sets no password, fills no login and opens only the views asked", async () => {
    const i = await initiative("Mi cuenta");
    const key = await claimed(runA, i.key);
    const views = [{ path: "/cuenta", session: true }, { path: "/" }];
    const first = await look(db, { project: P, key, views }, runA);
    assert.equal(first.ok, 4, JSON.stringify(first.stills.map((s) => s.error)));
    assert.equal(seen.launches, 2, "one browser signed out, one signed in");
    assert.equal(seen.logins, 1);
    assert.equal(seen.log.filter((l) => l.startsWith("exec set-password")).length, 1);
    reset();
    const second = await look(db, { project: P, key, views }, runA);
    assert.equal(second.ok, 4);
    assert.equal(seen.launches, 0, "no new browser");
    assert.equal(seen.logins, 0, "no second login");
    assert.deepEqual(seen.log.filter((l) => l.startsWith("exec")), [], "no password command, no migration");
    assert.deepEqual(seen.log, ["photo /@1440", "photo /@390", "photo /cuenta@1440", "photo /cuenta@390"], "only the views asked");
    assert.equal(seen.closes, 0, "the browsers stay open between looks");
    // They close with the copy.
    await raw.query("update tasks set status = 'Done' where key = $1", [i.key]);
    await sweepLooks(db);
    assert.equal(seen.closes, 2);
  });

  test("measured: two views of a copy that is up, with a real Chrome on a tiny local app, in under 20 seconds", { skip: !supported("stills") && "no Chrome on this system" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plania-i108-10-app-"));
    made.push(dir);
    writeFileSync(
      path.join(dir, "server.mjs"),
      `import http from "node:http";\nconst page = (t) => "<!doctype html><html><head><title>" + t + "</title></head><body><h1>" + t + "</h1><p>Tienda</p></body></html>";\nhttp.createServer((q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end(page(q.url === "/pedidos" ? "Pedidos" : "Inicio")); }).listen(Number(process.argv[2]), "127.0.0.1");\n`,
    );
    mkdirSync(path.join(dir, "node_modules"));
    writeFileSync(path.join(dir, ".gitignore"), "node_modules\n");
    git(dir, "init", "-q", "-b", "plania/mrc-1");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('mercado', 'Mercado', 'MRC', true, $1::jsonb) on conflict (slug) do nothing`, [
      JSON.stringify({ capture: { start_command: "node server.mjs {port}", port: 4620, ready_path: "/", pages: [{ key: "inicio", path: "/", label: "Inicio" }] }, local: { repo_path: path.join(TMP, "no-repo") } }),
    ]);
    // The real process, the real browser, the real port: only footprints and the timers are off.
    setLookDeps({ footprints: false, hooks: false, tmp: TMP, queue: { acquire: async () => () => undefined } });
    const key = await claimed(runA, null, dir, "mercado");
    try {
      const t0 = Date.now();
      const cold = await look(db, { project: "mercado", key, views: [{ path: "/" }, { path: "/pedidos" }] }, runA);
      const t1 = Date.now();
      const warm = await look(db, { project: "mercado", key, views: [{ path: "/" }, { path: "/pedidos" }] }, runA);
      const t2 = Date.now();
      console.log(`[measured] look, two views at two sizes: first ${((t1 - t0) / 1000).toFixed(1)} s (starts the app and Chrome), copy already up ${((t2 - t1) / 1000).toFixed(1)} s`);
      assert.equal(cold.started, true);
      assert.equal(cold.ok, 4, JSON.stringify(cold.stills.map((s) => s.error)));
      assert.equal(warm.started, false);
      assert.equal(warm.ok, 4, JSON.stringify(warm.stills.map((s) => s.error)));
      assert.ok(t2 - t1 < 20_000, `a warm look took ${t2 - t1} ms`);
    } finally {
      await endLooks(db, [runA.actor.session_id]);
    }
  });
});

describe("PLA-I108-10 #3: a step's new migration reaches the copy before the photo", () => {
  test("a migration file added since the copy was made is applied, on the copy's own database, then the photo is taken", async () => {
    const dir = worktree();
    made.push(dir);
    const i = await initiative("Total del pedido");
    const one = await claimed(runA, i.key, dir);
    await look(db, { project: P, key: one, views: [{ path: "/" }] }, runA);
    await endLooks(db, [runA.actor.session_id]);
    reset();
    // The second step adds a migration and commits it.
    const two = await claimed(runB, i.key, dir);
    const before = migrationsMark(dir);
    writeFileSync(path.join(dir, "drizzle", "migrations", "0002_total.sql"), "alter table pedidos add column total int;\n");
    assert.notEqual(migrationsMark(dir), before);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "TND-2: total");
    const r = await look(db, { project: P, key: two, views: [{ path: "/" }] }, runB);
    assert.equal(r.started, false);
    assert.equal(r.ok, 2);
    assert.deepEqual(seen.log, [`exec migrate-app [postgres://localhost:5432/app${lookSuffix(`ini:${i.key}`)}]`, "photo /@1440", "photo /@390"], "migrated first, on the copy's database, then photographed");
    assert.equal(seen.copies.length, 0, "the database was not made again");
    assert.equal(seen.spawns.length, 0, "the server was not started again");
    // Nothing new: the next look migrates nothing.
    reset();
    await look(db, { project: P, key: two, views: [{ path: "/" }] }, runB);
    assert.deepEqual(seen.log, ["photo /@1440", "photo /@390"]);
  });

  test("a migration that does not apply is said to the builder as its own to fix; no photo is taken", async () => {
    const dir = worktree();
    made.push(dir);
    const i = await initiative("Migración rota");
    const key = await claimed(runA, i.key, dir);
    await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    reset();
    writeFileSync(path.join(dir, "drizzle", "migrations", "0002_total.sql"), "alter table pedidos add column total int;\n");
    migrateOk = false;
    const out = await refusal(look(db, { project: P, key, views: [{ path: "/" }] }, runA));
    assert.equal(out?.code, "LOOK_REFUSED");
    assert.equal(out?.reason, "migration_failed");
    assert.match(((out?.tail ?? []) as string[]).join("\n"), /already exists/);
    assert.equal(seen.log.filter((l) => l.startsWith("photo")).length, 0);
    assert.equal((await raw.query("select count(*)::int as n from events where task_key = $1 and type = 'look.failed'", [key])).rows[0].n, 0, "not recorded as the machine's failure");
    // Fixed: the next look applies it and photographs.
    migrateOk = true;
    assert.equal((await look(db, { project: P, key, views: [{ path: "/" }] }, runA)).ok, 2);
  });
});

describe("PLA-I109: look loads the muestra's datos into the copy's own database", () => {
  test("loaded once, before the photos, in one transaction; a broken one is the builder's to fix", async () => {
    const dir = worktree();
    made.push(dir);
    const i = await initiative("Citas de hoy");
    const key = await claimed(runA, i.key, dir);
    await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    reset();
    const datos = "insert into citas (id) values ('tnd-9-cita');";
    assert.equal((await look(db, { project: P, key, views: [{ path: "/" }], datos }, runA)).ok, 2);
    const url = `postgres://localhost:5432/app${lookSuffix(`ini:${i.key}`)}`;
    assert.deepEqual(seen.log, [`exec psql "$PLANIA_COPY_URL" -X -q -v ON_ERROR_STOP=1 --single-transaction -f - [${url}]`, `sql ${datos}`, "photo /@1440", "photo /@390"], "the copy's database, never the app's, before the photos");
    reset();
    await look(db, { project: P, key, views: [{ path: "/" }], datos }, runA);
    assert.deepEqual(seen.log, ["photo /@1440", "photo /@390"], "the same datos are not loaded twice");
    reset();
    const out = await refusal(look(db, { project: P, key, views: [{ path: "/" }], datos: "insert into broken values (1);" }, runA));
    assert.equal(out?.code, "LOOK_REFUSED");
    assert.equal(out?.reason, "datos_failed");
    assert.equal(out?.error, 'ERROR:  relation "broken" does not exist');
    assert.equal(seen.log.filter((l) => l.startsWith("photo")).length, 0, "no photo of a state the rows did not make");
  });
});

describe("PLA-I108-10 #4: the copy stops with its initiative, or when nobody uses it", () => {
  test("it stops once the initiative is no longer open, and gives back its server and its database", async () => {
    const i = await initiative("Aterriza");
    const key = await claimed(runA, i.key);
    await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    assert.equal(await sweepLooks(db), 0, "an open initiative used a moment ago keeps its copy");
    await raw.query("update tasks set status = 'Done' where key = $1", [i.key]);
    assert.equal(await sweepLooks(db), 1);
    assert.equal(liveLooks().length, 0);
    assert.deepEqual(seen.kills, ["41001:SIGTERM"]);
    assert.deepEqual(seen.drops, [lookSuffix(`ini:${i.key}`)]);
    assert.equal(seen.closes, 1, "its browser too");
  });

  test("it outlives a run's idle limit but not its own", async () => {
    const i = await initiative("Sin uso");
    const key = await claimed(runA, i.key);
    await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    assert.ok(LOOK_INI_IDLE_MS > LOOK_IDLE_MS);
    assert.equal(await sweepLooks(db, Date.now() + LOOK_IDLE_MS + 60_000), 0, "still warm for the next step");
    assert.equal(liveLooks().length, 1);
    assert.equal(await sweepLooks(db, Date.now() + LOOK_INI_IDLE_MS + 60_000), 1);
    assert.equal(liveLooks().length, 0);
    assert.equal(seen.kills.length, 1);
    assert.equal(seen.drops.length, 1);
  });

  test("the close's «después» can use the copy while it is up in that folder, and not otherwise", async () => {
    const i = await initiative("Cierre con la copia");
    const key = await claimed(runA, i.key);
    const r = await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    const warm = await warmCopyOf(db, P, i.key, wt);
    assert.deepEqual(warm, { base_url: r.base_url, env: { DATABASE_URL: `postgres://localhost:5432/app${lookSuffix(`ini:${i.key}`)}` }, env_file: null });
    assert.equal(await warmCopyOf(db, P, i.key, path.join(TMP, "another-folder")), null);
    assert.equal(await warmCopyOf(db, P, "TND-I999", wt), null);
  });
});

describe("PLA-I108-10 #5: a look never waits without limit behind other heavy work", () => {
  test("no slot within the limit: the look answers in plain words, starts nothing and records no failure", async () => {
    let late = 0;
    let give: ((release: () => void) => void) | null = null;
    // A checks run holds the only slot for as long as the test wants.
    setLookDeps(deps({ queue: { acquire: () => new Promise((res) => (give = res)) }, slotWaitMs: 80 }));
    const key = await claimed(runA, (await initiative("Máquina ocupada")).key);
    const t0 = Date.now();
    const out = await refusal(look(db, { project: P, key, views: [{ path: "/" }] }, runA));
    const waited = Date.now() - t0;
    assert.equal(out?.code, "LOOK_REFUSED");
    assert.equal(out?.reason, "machine_busy");
    assert.match(String(out?.hint), /look again in a few minutes/);
    assert.ok(waited < 3_000, `answered after ${waited} ms`);
    assert.equal(seen.spawns.length, 0);
    assert.equal(seen.copies.length, 0);
    assert.equal((await raw.query("select count(*)::int as n from events where task_key = $1 and type = 'look.failed'", [key])).rows[0].n, 0);
    // The slot arrives after the look gave up: it is given straight back.
    give!(() => void (late += 1));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(late, 1, "a slot that comes late is released, never kept");
    assert.ok(LOOK_SLOT_WAIT_MS <= 120_000, "the real limit is a fixed couple of minutes at most");
  });

  test("slotWithin: a free slot is taken at once; a busy queue is given up on at the limit", async () => {
    let released = 0;
    const free = await slotWithin({ acquire: async () => () => void (released += 1) }, 1_000);
    assert.ok(free);
    free!();
    assert.equal(released, 1);
    const t0 = Date.now();
    assert.equal(await slotWithin({ acquire: () => new Promise(() => undefined) }, 40), null);
    assert.ok(Date.now() - t0 < 1_000);
  });

  test("a copy that is up is photographed with the queue fully busy", async () => {
    const i = await initiative("Copia arriba, máquina ocupada");
    const key = await claimed(runA, i.key);
    await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    setLookDeps(deps({ queue: { acquire: () => new Promise(() => undefined) }, slotWaitMs: 50 }));
    const r = await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    assert.equal(r.started, false);
    assert.equal(r.ok, 2);
  });
});
