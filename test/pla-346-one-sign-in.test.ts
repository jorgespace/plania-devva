// PLA-346: the looks of one copy sign in once.
//   1. two looks of the same copy with the same account sign in once, from any folder of the initiative, and also
//      after the copy's browsers were closed;
//   2. when the kept session no longer works, the look signs in again once and goes on;
//   4. an untracked file the app's server creates in the builder's folder during a look is removed when the look ends;
//      the builder's own untracked file is not (real git);
//   5. a sign-in the app answers 429 is said in plain words, in both languages, and is not tried again.
// (3, the delivery check, is test/pla-346-access.test.ts.)
// A fake browser over a pretend app with its own sessions and a fake app process; the worktrees are real git
// repositories; the database, the stills store and the tool's rules are real.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const STORE = mkdtempSync(path.join(tmpdir(), "plania-346-store-"));
const TMP = mkdtempSync(path.join(tmpdir(), "plania-346-tmp-"));
process.env.PLANIA_CAPTURES_DIR = STORE;
const { makeDb } = await import("../src/db/client.js");
const { createTask, claim } = await import("../src/mcp/writes.js");
const { look, resetLooks, setLookDeps, sweepLooks, LOOK_BROWSER_IDLE_MS } = await import("../src/captures/look.js");
const { appWindow, resetAppWrote } = await import("../src/captures/app-wrote.js");
const { RUN_WORDS } = await import("../src/captures/run.js");
const { machineSignIn, accessDenied } = await import("../src/captures/access.js");
const { say } = await import("../src/words.js");
const { defaultGit } = await import("../src/runner/worktree.js");
const { ONE_BRANCH_EVENT } = await import("../src/runner/one-branch.js");
type Browser = import("../src/captures/chrome.js").Browser;
type SavedCookie = import("../src/captures/chrome.js").SavedCookie;
type LookDeps = import("../src/captures/look.js").LookDeps;
type Json = Record<string, any>;

const P = "tienda";
const BR = "plania/tnd-i1";
const USER = "persona@example.com";
const runA = { actor: { agent: "taller", session_id: "run-346-aaaaaaaaaaaa", machine: "ci" } };
const runB = { actor: { agent: "taller", session_id: "run-346-bbbbbbbbbbbb", machine: "ci" } };
const SETTINGS = {
  start_command: "start-app --port {port}",
  port: 4700,
  ready_path: "/",
  pages: [{ key: "inicio", path: "/", label: "Inicio" }],
  database: { env_var: "DATABASE_URL", migrate_command: "migrate-app" },
  session: { login_path: "/entrar", user: USER, user_field: "email", password_field: "password", password_command: "set-password {user}" },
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

// The pretend app: it keeps its own sessions (a cookie it gave is good until it forgets it) and may throttle sign-ins.
const app = { sessions: new Set<string>(), throttled: false, n: 0 };
const seen = { spawns: [] as string[], log: [] as string[], launches: 0, closes: 0, logins: 0, submits: 0 };
const passwords = new Map<string, string>();
const children = new Map<number, EventEmitter>();
let appWrites: ((cwd: string) => void) | null = null;

const browser = async (): Promise<Browser> => {
  seen.launches += 1;
  let at = "";
  let jar: SavedCookie[] = [];
  let answers: number[] = [];
  let vp = { width: 0, height: 0, scale: 1 };
  const signedIn = () => jar.some((c) => c.name === "sid" && app.sessions.has(c.value));
  return {
    page: {
      async setViewport(v) {
        vp = v;
      },
      async goto(url) {
        at = url;
        if (new URL(url).pathname.startsWith("/cuenta") && !signedIn()) at = new URL("/entrar", url).href;
        return { status: 200, url: at };
      },
      async evaluate<T>(js: string): Promise<T> {
        if (js.includes("__planiaFormReady")) return true as T;
        if (js.includes("requestSubmit")) {
          seen.submits += 1;
          if (app.throttled) {
            answers.push(429);
            return "ok" as T;
          }
          const user = [...passwords.keys()].find((u) => js.includes(JSON.stringify(u)) && js.includes(JSON.stringify(passwords.get(u))));
          if (user) {
            const sid = `s${(app.n += 1)}`;
            app.sessions.add(sid);
            jar = [{ name: "sid", value: sid, domain: "localhost", path: "/", httpOnly: true }];
            seen.logins += 1;
            answers.push(200);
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
      async session() {
        return jar.map((c) => ({ ...c }));
      },
      async restore(cookies) {
        jar = cookies.map((c) => ({ ...c }));
      },
      watch() {
        answers = [];
        return () => answers;
      },
    },
    async close() {
      seen.closes += 1;
    },
  };
};
const exec: NonNullable<LookDeps["exec"]> = async (command, opts) => {
  seen.log.push(`exec ${command}`);
  const set = /^set-password (\S+)$/.exec(command);
  if (set) passwords.set(set[1]!, (opts.stdin ?? "").split("\n")[0]!);
  return { code: 0, stdout: "", stderr: "" };
};
const fetchOk = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
const deps = (): LookDeps => ({
  spawn: (_command, opts) => {
    seen.spawns.push(opts.cwd);
    appWrites?.(opts.cwd);
    const child = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter };
    child.pid = 46_000 + children.size;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    children.set(child.pid, child);
    return child as never;
  },
  kill: (pid, signal) => void children.get(pid)?.emit("exit", null, signal),
  copyDatabase: async (_db, input) => ({ ok: true, env: { DATABASE_URL: `postgres://localhost:5432/app${input.suffix}` }, name: `app${input.suffix}`, drop: async () => undefined }),
  pickPort: async () => 4700 + seen.spawns.length + 1,
  fetch: fetchOk,
  exec,
  captureDeps: { launch: browser, fetch: fetchOk, exec, loginWaitMs: 600, formWaitMs: 50 },
  queue: { acquire: async () => () => undefined },
  footprints: false,
  hooks: false,
  pollMs: 5,
  startTimeoutMs: 2_000,
  tmp: TMP,
});

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const made: string[] = [];
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

function worktree(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "plania-346-wt-"));
  made.push(dir);
  writeFileSync(path.join(dir, "package.json"), "{}\n");
  mkdirSync(path.join(dir, "node_modules"));
  writeFileSync(path.join(dir, ".gitignore"), "node_modules\n.cache\n");
  git(dir, "init", "-q", "-b", BR);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}
async function initiative(title: string): Promise<string> {
  const i = (await createTask(db, { project: P, kind: "initiative", title, scope: "s" } as never, runA as never)) as Json;
  await raw.query("update tasks set branch = $2, status = 'Active' where key = $1", [i.key, BR]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"t","session_id":"s"}'::jsonb, $3::jsonb from tasks where key = $1`, [i.key, ONE_BRANCH_EVENT, JSON.stringify({ branch: BR })]);
  return i.key;
}
async function claimed(ctx: typeof runA, parent: string, dir: string): Promise<string> {
  const t = (await createTask(db, { project: P, title: "Paso", scope: "s", checks: ["c"], parent_key: parent } as never, ctx as never)) as Json;
  await claim(db, { project: P, key: t.key, workspace: { worktree_path: dir, branch: BR } } as never, ctx as never);
  return t.key;
}
const reset = () => {
  seen.spawns.length = seen.log.length = 0;
  seen.launches = seen.closes = seen.logins = seen.submits = 0;
};
const passwordSets = () => seen.log.filter((l) => l.startsWith("exec set-password")).length;
const VIEWS = [{ path: "/cuenta", session: true }, { path: "/cuenta/pedidos", session: true }, { path: "/" }];

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda', 'Tienda', 'TND', true, $1::jsonb)`, [JSON.stringify({ capture: SETTINGS, local: { repo_path: path.join(TMP, "no-repo") } })]);
});
beforeEach(() => {
  resetLooks();
  resetAppWrote();
  reset();
  app.sessions.clear();
  app.throttled = false;
  appWrites = null;
  passwords.clear();
  setLookDeps(deps());
});
after(async () => {
  resetLooks();
  await closeDb?.();
  await raw?.end();
  for (const d of [STORE, TMP, ...made]) rmSync(d, { recursive: true, force: true });
});

describe("PLA-346 #1: the looks of one copy sign in once", () => {
  test("three steps in three folders look at the initiative's copy in turn: one sign-in, one password command", async () => {
    const ini = await initiative("Mi cuenta");
    const folders = [worktree(), worktree(), worktree()];
    const one = await claimed(runA, ini, folders[0]!);
    const two = await claimed(runB, ini, folders[1]!);
    const first = await look(db, { project: P, key: one, views: VIEWS }, runA);
    assert.equal(first.ok, 6, JSON.stringify(first.stills.map((s) => s.error)));
    assert.equal(seen.logins, 1);
    // The other folder: the copy's server starts again there (new browsers too), and the account is still signed in.
    const second = await look(db, { project: P, key: two, views: VIEWS }, runB);
    assert.equal(second.started, true);
    assert.equal(second.ok, 6, JSON.stringify(second.stills.map((s) => s.error)));
    // And back, and once more in the same folder.
    assert.equal((await look(db, { project: P, key: one, views: VIEWS }, runA)).ok, 6);
    assert.equal((await look(db, { project: P, key: one, views: VIEWS }, runA)).ok, 6);
    assert.deepEqual(seen.spawns, [folders[0], folders[1], folders[0]]);
    assert.equal(seen.logins, 1, "one sign-in for four looks");
    assert.equal(seen.submits, 1, "the login form was sent once");
    assert.equal(passwordSets(), 1, "the password command ran once");
  });

  test("browsers closed for being idle get the kept session back", async () => {
    const ini = await initiative("Pedidos");
    const wt = worktree();
    const key = await claimed(runA, ini, wt);
    assert.equal((await look(db, { project: P, key, views: VIEWS }, runA)).ok, 6);
    await sweepLooks(db, Date.now() + LOOK_BROWSER_IDLE_MS + 1_000);
    assert.equal(seen.closes, 2, "the idle browsers closed");
    reset();
    assert.equal((await look(db, { project: P, key, views: VIEWS }, runA)).ok, 6);
    assert.equal(seen.launches, 2, "new browsers");
    assert.equal(seen.logins + seen.submits + passwordSets(), 0, "and no new sign-in");
  });

  test("a copy that is not an initiative's starts signed out when its server starts again", async () => {
    const wt = worktree();
    const t = (await createTask(db, { project: P, title: "Suelto", scope: "s", checks: ["c"] } as never, runA as never)) as Json;
    await claim(db, { project: P, key: t.key, workspace: { worktree_path: wt, branch: BR } } as never, runA as never);
    assert.equal((await look(db, { project: P, key: t.key, views: VIEWS }, runA)).ok, 6);
    for (const c of children.values()) c.emit("exit", 1, null);
    assert.equal((await look(db, { project: P, key: t.key, views: VIEWS }, runA)).ok, 6);
    assert.equal(seen.logins, 2, "a new copy (a new database) is a new sign-in");
  });
});

describe("PLA-346 #2: a kept session that no longer works", () => {
  test("the look signs in again once, takes the views it was refused, and the next look signs in no more", async () => {
    const ini = await initiative("Sesión vencida");
    const wt = worktree();
    const key = await claimed(runA, ini, wt);
    assert.equal((await look(db, { project: P, key, views: VIEWS }, runA)).ok, 6);
    app.sessions.clear(); // the app forgot every session
    reset();
    const r = await look(db, { project: P, key, views: VIEWS }, runA);
    assert.equal(r.ok, 6, JSON.stringify(r.stills.map((s) => s.error)));
    assert.equal(r.failed, 0, "no failed still is left from the refused try");
    assert.equal(r.stills.length, 6);
    assert.equal(seen.logins, 1, "one sign-in for two refused views in two sizes");
    assert.equal(passwordSets(), 1);
    reset();
    assert.equal((await look(db, { project: P, key, views: VIEWS }, runA)).ok, 6);
    assert.equal(seen.logins, 0);
  });
});

describe("PLA-346 #5: the app answers 429 to the sign-in", () => {
  test("the look says so in plain words, does not try again, and it reads as the machine's failure", async () => {
    const ini = await initiative("Demasiados intentos");
    const wt = worktree();
    const key = await claimed(runA, ini, wt);
    assert.equal((await look(db, { project: P, key, views: VIEWS }, runA)).ok, 6);
    app.sessions.clear();
    app.throttled = true;
    reset();
    const r = await look(db, { project: P, key, views: VIEWS }, runA);
    assert.equal(r.ok, 2, "the view without a session still comes out");
    const errors = r.stills.filter((s) => s.status === "error").map((s) => s.error ?? "");
    assert.equal(errors.length, 4);
    for (const e of errors) {
      assert.match(e, /demasiados intentos de entrar \(429\); espera unos minutos/);
      assert.match(e, /ya había entrado en esta copia: es un fallo de la máquina/);
      assert.equal(machineSignIn(e), true);
      assert.equal(accessDenied(e), true, "never the code's failure");
    }
    assert.equal(seen.submits, 1, "a throttled sign-in is not sent a second time");
    // The app lets in again: the next look signs in once and everything comes out.
    app.throttled = false;
    reset();
    assert.equal((await look(db, { project: P, key, views: VIEWS }, runA)).ok, 6);
    assert.equal(seen.logins, 1);
  });

  test("the words exist in both languages", () => {
    assert.match(say(RUN_WORDS, "es").tooMany(USER), /^No se pudo entrar con persona@example\.com: la app respondió que hubo demasiados intentos de entrar/);
    assert.match(say(RUN_WORDS, "en").tooMany(USER), /^Could not sign in as persona@example\.com: the app answered that there were too many sign-in attempts \(429\); wait a few minutes/);
    for (const lang of ["es", "en"] as const) {
      assert.equal(machineSignIn(say(RUN_WORDS, lang).tooMany(USER)), true);
      assert.equal(machineSignIn(say(RUN_WORDS, lang).signedBefore(say(RUN_WORDS, lang).noLogin(USER, "/entrar"))), true);
      assert.equal(machineSignIn(say(RUN_WORDS, lang).noLogin(USER, "/entrar")), false, "a first sign-in that fails is still the account's");
    }
  });
});

describe("PLA-346 #4: what the app's server leaves in the builder's folder (real git)", () => {
  test("an untracked file the server created during the look is removed; the builder's own and an ignored one stay", async () => {
    const ini = await initiative("Archivo generado");
    const wt = worktree();
    const key = await claimed(runA, ini, wt);
    writeFileSync(path.join(wt, "notas.md"), "del constructor\n"); // untracked before the look: the builder's
    appWrites = (cwd) => {
      writeFileSync(path.join(cwd, "AGENTS.md"), "<!-- written by the framework at start -->\n");
      mkdirSync(path.join(cwd, ".cache"), { recursive: true });
      writeFileSync(path.join(cwd, ".cache", "build.json"), "{}\n");
    };
    const r = await look(db, { project: P, key, views: [{ path: "/" }] }, runA);
    assert.equal(r.ok, 2);
    assert.deepEqual(r.app_rewrote, ["AGENTS.md"]);
    assert.equal(existsSync(path.join(wt, "AGENTS.md")), false, "the generated file is gone");
    assert.equal(readFileSync(path.join(wt, "notas.md"), "utf8"), "del constructor\n");
    assert.equal(existsSync(path.join(wt, ".cache", "build.json")), true, "an ignored file is the app's to keep");
    assert.equal(git(wt, "status", "--porcelain"), "?? notas.md");
    assert.equal(r.dirty, true, "the builder's own file still counts");
    git(wt, "add", "-A");
    git(wt, "commit", "-q", "-m", "step");
    assert.deepEqual(git(wt, "show", "--name-only", "--format=", "HEAD").split("\n"), ["notas.md"], "the generated file could not be committed");
    // Its content was kept inside the git folder, in case the guess was wrong.
    assert.ok(readdirSync(path.join(wt, ".git", "plania-app-wrote")).some((f) => f.endsWith("-AGENTS.md")));
  });

  test("a file the builder already had is never touched, even when the server rewrites it; outside a look's window nothing is removed", async () => {
    const wt = worktree();
    writeFileSync(path.join(wt, "AGENTS.md"), "the builder's own draft\n");
    await appWindow(defaultGit, wt, async () => writeFileSync(path.join(wt, "AGENTS.md"), "<!-- framework -->\n"), undefined, { removeNew: true });
    assert.equal(readFileSync(path.join(wt, "AGENTS.md"), "utf8"), "<!-- framework -->\n", "left as it is: it was there before");
    assert.equal(git(wt, "status", "--porcelain"), "?? AGENTS.md");
    // The check list's window (no removeNew) keeps PLA-I108-2's rule: a new file goes out of git's view, not away.
    await appWindow(defaultGit, wt, async () => writeFileSync(path.join(wt, "routes.generated.ts"), "export {}\n"));
    assert.equal(existsSync(path.join(wt, "routes.generated.ts")), true);
    // A new folder is never removed either.
    await appWindow(defaultGit, wt, async () => (mkdirSync(path.join(wt, "generated")), writeFileSync(path.join(wt, "generated", "a.ts"), "export {}\n")), undefined, { removeNew: true });
    assert.equal(existsSync(path.join(wt, "generated", "a.ts")), true);
  });
});
