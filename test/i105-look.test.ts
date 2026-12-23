// PLA-I105-1: the builder's look. A fake browser and a fake app process stand in for Chrome and the app's dev server;
// the database, the stills store and the tool's rules are real.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const STORE = mkdtempSync(path.join(tmpdir(), "plania-look-store-"));
const TMP = mkdtempSync(path.join(tmpdir(), "plania-look-tmp-"));
process.env.PLANIA_CAPTURES_DIR = STORE;
const { makeDb } = await import("../src/db/client.js");
const { createTask, claim } = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject, ToolError } = await import("../src/mcp/queries.js");
const { look, endLooks, liveLooks, resetLooks, setLookDeps, sweepLooks, lookSuffix, LOOK_IDLE_MS } = await import("../src/captures/look.js");
const { parseCaptureSettings, viewportsOf } = await import("../src/captures/settings.js");
type Browser = import("../src/captures/chrome.js").Browser;
type LookDeps = import("../src/captures/look.js").LookDeps;

type Json = Record<string, any>;
const ctx = { actor: { agent: "taller", session_id: "run-0123456789abcdef", machine: "ci" } };
const other = { actor: { agent: "taller", session_id: "run-fedcba9876543210", machine: "ci" } };

function png(width: number, height: number, tag = ""): Buffer {
  const b = Buffer.alloc(33 + tag.length);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b.write(tag, 33, "ascii");
  return b;
}

const SETTINGS = {
  start_command: "start-app --port {port}",
  port: 4100,
  ready_path: "/",
  pages: [{ key: "inicio", path: "/", label: "Inicio" }],
  database: { env_var: "DATABASE_URL", migrate_command: "migrate" },
  viewports: [{ name: "tablet", width: 1180, height: 820 }],
};

// What the fakes saw.
const seen = { spawns: [] as { command: string; cwd: string; env: NodeJS.ProcessEnv }[], kills: [] as string[], drops: 0, copies: [] as string[], shots: [] as string[] };
let version = "v1"; // what the fake app shows; an "edit" changes it
let appUp = true;
let copyOk = true;
let wt: string;
let key: string;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];

const browser = async (): Promise<Browser> => {
  let at = "";
  let vp = { width: 0, height: 0, scale: 1 };
  return {
    page: {
      async setViewport(v) {
        vp = v;
      },
      async goto(url) {
        at = url;
        return { status: 200, url };
      },
      async evaluate<T>(js: string): Promise<T> {
        if (js === "location.pathname") return new URL(at).pathname as T;
        if (js === "location.href") return at as T;
        return null as T;
      },
      async screenshot() {
        const tag = `${new URL(at).pathname}@${vp.width}:${version}`;
        seen.shots.push(tag);
        return png(vp.width * vp.scale, 900 * vp.scale, tag);
      },
    },
    async close() {},
  };
};

const deps = (): LookDeps => ({
  spawn: (command, opts) => {
    seen.spawns.push({ command, cwd: opts.cwd, env: opts.env });
    const child = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter };
    child.pid = 40_000 + seen.spawns.length;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    children.set(child.pid, child);
    if (!appUp) setTimeout(() => (child.stderr.emit("data", "Error: port in use\n"), child.emit("exit", 1, null)), 5);
    return child as never;
  },
  kill: (pid, signal) => {
    seen.kills.push(`${pid}:${signal}`);
    children.get(pid)?.emit("exit", null, signal);
  },
  copyDatabase: async (_db, input) => {
    seen.copies.push(input.suffix);
    if (!copyOk) return { ok: false, error: "the copy database could not be made", tail: ["pg_dump: connection refused"] };
    return { ok: true, env: { DATABASE_URL: `postgres://localhost:5432/app${input.suffix}` }, name: `app${input.suffix}`, drop: async () => void (seen.drops += 1) };
  },
  pickPort: async () => 4123,
  fetch: (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch,
  captureDeps: { launch: browser, fetch: (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch },
  queue: { acquire: async () => () => undefined },
  footprints: false,
  hooks: false,
  pollMs: 5,
  startTimeoutMs: 2_000,
  tmp: TMP,
});
const children = new Map<number, EventEmitter>();
const git = (...args: string[]) => execFileSync("git", args, { cwd: wt, stdio: "pipe" }).toString();

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  wt = mkdtempSync(path.join(tmpdir(), "plania-look-wt-"));
  writeFileSync(path.join(wt, "package.json"), "{}\n");
  execFileSync("mkdir", ["-p", path.join(wt, "node_modules")]);
  writeFileSync(path.join(wt, ".gitignore"), "node_modules\n");
  git("init", "-q", "-b", "plania/zz-1");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "first");
  const p = await findProject(db, "zigzag");
  await setProject(db, { project: "zigzag", version: p.version, settings: { capture: SETTINGS } }, ctx);
  const t = (await createTask(db, { project: "zigzag", title: "Cabecera nueva", scope: "s", checks: ["c"] }, ctx)) as Json;
  key = t.key;
  await claim(db, { project: "zigzag", key, workspace: { worktree_path: wt, branch: "plania/zz-1" } }, ctx);
});

beforeEach(() => {
  setLookDeps(deps());
  appUp = true;
  copyOk = true;
});

after(async () => {
  resetLooks();
  await raw.end();
  for (const d of [STORE, TMP, wt]) rmSync(d, { recursive: true, force: true });
});

describe("settings", () => {
  test("a project's own viewport is kept next to desktop and phone, and a built-in name is refused", () => {
    const ok = parseCaptureSettings(SETTINGS);
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.deepEqual(Object.keys(viewportsOf(SETTINGS)), ["desktop", "phone", "tablet"]);
    assert.deepEqual(viewportsOf(SETTINGS).tablet, { width: 1180, height: 820, mobile: false, scale: 1 });
    assert.equal(parseCaptureSettings({ ...SETTINGS, viewports: [{ name: "phone", width: 400, height: 800 }] }).ok, false);
  });
});

describe("look", () => {
  test("the first call starts the app from the run's own worktree with its copy database and answers one still per view and size", async () => {
    const r = await look(db, { project: "zigzag", key, views: [{ path: "/", label: "Inicio" }, { path: "/juego" }] }, ctx, deps());
    assert.equal(r.started, true);
    assert.equal(r.base_url, "http://localhost:4123");
    assert.equal(seen.spawns.length, 1);
    assert.equal(seen.spawns[0]!.cwd, wt);
    assert.equal(seen.spawns[0]!.command, "start-app --port 4123");
    assert.equal(seen.spawns[0]!.env.DATABASE_URL, `postgres://localhost:5432/app${lookSuffix(ctx.actor.session_id)}`);
    assert.equal(seen.spawns[0]!.env.PORT, "4123");
    assert.deepEqual(seen.copies, [lookSuffix(ctx.actor.session_id)]);
    // two views × desktop, phone and the project's tablet
    assert.equal(r.stills.length, 6);
    assert.equal(r.ok, 6);
    assert.deepEqual([...new Set(r.stills.map((s) => s.viewport))].sort(), ["desktop", "phone", "tablet"]);
    assert.equal(r.stills.find((s) => s.viewport === "tablet")!.width, 1180);
    for (const s of r.stills) {
      assert.match(s.image_url!, /\/api\/projects\/zigzag\/captures\/.+\.png$/);
      assert.ok(s.file && existsSync(s.file), "a local file the run can open");
      assert.ok(s.file!.startsWith(TMP));
    }
    assert.equal(r.dirty, false);
    assert.match(r.commit!, /^[0-9a-f]{40}$/);
    const { rows } = await raw.query("select side, dirty, viewport from capture_stills where side = 'mira'");
    assert.equal(rows.length, 6);
    assert.ok(rows.every((x: Json) => x.dirty === false));
    const ev = await raw.query("select payload from events where type = 'look.taken'");
    assert.equal(ev.rows.length, 1);
    assert.equal(ev.rows[0].payload.ok, 6);
  });

  test("a second call reuses the running copy and shows an edit made after the first, marked dirty", async () => {
    writeFileSync(path.join(wt, "page.tsx"), "export default 2\n");
    version = "v2";
    const r = await look(db, { project: "zigzag", key, views: [{ path: "/" }], viewports: ["desktop"] }, ctx, deps());
    assert.equal(r.started, false);
    assert.equal(seen.spawns.length, 1, "no second app");
    assert.equal(seen.copies.length, 1, "no second database");
    assert.equal(r.stills.length, 1);
    assert.equal(r.dirty, true);
    assert.match(readFileSync(r.stills[0]!.file!).toString("latin1"), /\/@1440:v2$/);
    assert.match(r.note, /uncommitted/);
    const { rows } = await raw.query("select dirty from capture_stills where id = $1", [r.stills[0]!.id]);
    assert.equal(rows[0].dirty, true);
  });

  test("a screenshot the run saved is stored as a still", async () => {
    const file = path.join(wt, "shot.png");
    writeFileSync(file, png(1440, 900, "clicked"));
    const r = await look(db, { project: "zigzag", key, from_file: { path: "shot.png", label: "Última vuelta", page_path: "/juego" } }, ctx, deps());
    assert.equal(r.stills.length, 1);
    assert.equal(r.stills[0]!.view, "ltima-vuelta");
    assert.equal(r.stills[0]!.path, "/juego");
    assert.equal(r.stills[0]!.width, 1440);
    await assert.rejects(look(db, { project: "zigzag", key, from_file: { path: "/etc/hosts" } }, ctx, deps()), (e: unknown) => e instanceof ToolError && e.code === "LOOK_REFUSED" && (e.detail as Json).reason === "bad_file");
    rmSync(file);
  });

  test("only the session that holds the ticket may look, and an unknown size is refused", async () => {
    await assert.rejects(look(db, { project: "zigzag", key, views: [{ path: "/" }] }, other, deps()), (e: unknown) => e instanceof ToolError && e.code === "LOOK_REFUSED" && (e.detail as Json).reason === "not_your_ticket");
    await assert.rejects(look(db, { project: "zigzag", key, views: [{ path: "/" }], viewports: ["tv"] }, ctx, deps()), (e: unknown) => e instanceof ToolError && e.code === "LOOK_REFUSED" && (e.detail as Json).reason === "unknown_viewport");
    await assert.rejects(look(db, { project: "zigzag", key }, ctx, deps()), (e: unknown) => e instanceof ToolError && (e.detail as Json).reason === "no_views");
  });

  test("when the run ends, the copy's process and database are gone", async () => {
    assert.equal(liveLooks().length, 1);
    const n = await endLooks(db, [ctx.actor.session_id]);
    assert.equal(n, 1);
    assert.equal(liveLooks().length, 0);
    assert.deepEqual(seen.kills, ["40001:SIGTERM"]);
    assert.equal(seen.drops, 1);
    assert.equal(existsSync(path.join(TMP, "plania-look")) && liveLooks().length > 0, false);
  });

  test("a copy nobody looked at for the idle time is stopped", async () => {
    await look(db, { project: "zigzag", key, views: [{ path: "/" }], viewports: ["desktop"] }, ctx, deps());
    assert.equal(liveLooks().length, 1);
    assert.equal(await sweepLooks(db, Date.now() + LOOK_IDLE_MS - 60_000), 0);
    assert.equal(await sweepLooks(db, Date.now() + LOOK_IDLE_MS + 60_000), 1);
    assert.equal(liveLooks().length, 0);
    assert.equal(seen.drops, 2);
  });

  test("a start that fails answers LOOK_FAILED with its step, records it, and leaves nothing running", async () => {
    copyOk = false;
    await assert.rejects(look(db, { project: "zigzag", key, views: [{ path: "/" }] }, ctx, deps()), (e: unknown) => {
      assert.ok(e instanceof ToolError);
      assert.equal(e.code, "LOOK_FAILED");
      assert.equal((e.detail as Json).step, "database");
      assert.deepEqual((e.detail as Json).tail, ["pg_dump: connection refused"]);
      return true;
    });
    copyOk = true;
    appUp = false;
    await assert.rejects(look(db, { project: "zigzag", key, views: [{ path: "/" }] }, ctx, { ...deps(), fetch: (async () => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch }), (e: unknown) => {
      assert.ok(e instanceof ToolError);
      assert.equal(e.code, "LOOK_FAILED");
      assert.equal((e.detail as Json).step, "start");
      assert.match(((e.detail as Json).tail as string[]).join("\n"), /port in use/);
      return true;
    });
    assert.equal(liveLooks().length, 0);
    const ev = await raw.query("select payload from events where type = 'look.failed' order by id");
    assert.deepEqual(ev.rows.map((r: Json) => r.payload.step), ["database", "start"]);
    assert.equal(ev.rows[0].payload.session_id, ctx.actor.session_id);
  });

  test("sign_in sets a fresh password on the copy and answers it with the copy's address, once per copy", async () => {
    const p = await findProject(db, "zigzag");
    const session = { login_path: "/login", user: "normal@auditoria.test", user_field: "email", password_field: "password", password_command: "set-password {user}" };
    await setProject(db, { project: "zigzag", version: p.version, settings: { capture: { ...SETTINGS, session } } }, ctx);
    const calls: { command: string; stdin?: string; env?: NodeJS.ProcessEnv }[] = [];
    const exec = async (command: string, opts: { stdin?: string; env?: NodeJS.ProcessEnv }) => (calls.push({ command, stdin: opts.stdin, env: opts.env }), { code: 0, stdout: "", stderr: "" });
    const d = { ...deps(), exec: exec as never, password: () => "pw-de-prueba" };
    const r = await look(db, { project: "zigzag", key, sign_in: true }, ctx, d);
    assert.equal(r.started, true);
    assert.match(r.base_url!, /^http:\/\/localhost:4123$/);
    assert.deepEqual(r.sign_in, { user: "normal@auditoria.test", password: "pw-de-prueba", login_path: "/login", user_field: "email", password_field: "password" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.command, "set-password normal@auditoria.test");
    assert.equal(calls[0]!.stdin, "pw-de-prueba\npw-de-prueba\n");
    assert.match(calls[0]!.env!.DATABASE_URL!, /_mira_/);
    const again = await look(db, { project: "zigzag", key, sign_in: true }, ctx, d);
    assert.equal(again.started, false);
    assert.equal(calls.length, 1, "the password is set once per copy");
    await endLooks(db, [ctx.actor.session_id]);
  });

  test("a project with no capture settings is refused with the reason", async () => {
    const p = await findProject(db, "zigzag");
    await setProject(db, { project: "zigzag", version: p.version, settings: { capture: null } }, ctx);
    await assert.rejects(look(db, { project: "zigzag", key, views: [{ path: "/" }] }, ctx, deps()), (e: unknown) => e instanceof ToolError && e.code === "LOOK_REFUSED" && (e.detail as Json).reason === "no_capture_settings");
  });
});
