// PLA-I108-4: a photo that does not come out never sends the step back, unless the failure is the code's.
//   1. a pass that fails on a selector that is not there, or on a page the account may not open, leaves a note on the
//      delivery and the step stays In review;
//   2. a view can ask for a second test account by its role (as: "admin"); the copy seeds it and opens the view as it;
//   3. at finish, a signed-in view the test account could not open at the builder's last look is refused in plain words;
//   4. a failure of the code (the view's route is not there) still sends the step back, once.
// Fake copies, a fake browser over a pretend app and fake commands; the database, the stills store and the rules are real.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i108-4-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
process.env.PLANIA_PROJECTS_ROOT = TMP;
const REPO = path.join(TMP, "repo");
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const prueba = await import("../src/captures/prueba.js");
const store = await import("../src/captures/store.js");
const { runCapture } = await import("../src/captures/run.js");
const { parseCaptureSettings, accountOf } = await import("../src/captures/settings.js");
const { parseMuestra } = await import("../src/captures/muestra.js");
const { accessDenied, viewAccessIssue } = await import("../src/captures/access.js");
type Browser = import("../src/captures/chrome.js").Browser;
type Exec = import("../src/captures/run.js").Exec;
type Json = Record<string, any>;

const ctx = { actor: { agent: "taller", session_id: "s-i108-4", machine: "ci" } };
const SESSION = {
  login_path: "/entrar",
  user: "persona@example.com",
  user_field: "email",
  password_field: "password",
  password_command: "set-password {user}",
  accounts: [{ as: "admin", user: "admin@example.com", seed_command: "seed-account {user} --role {as}" }],
};
const CAPTURE = {
  start_command: "start-app --port {port}",
  port: 3000,
  ready_path: "/",
  pages: [{ key: "inicio", path: "/", label: "Inicio" }],
  session: SESSION,
};
const MUESTRA = {
  frase: "La administración ve los pedidos del día.",
  vistas: [
    { key: "pedidos", label: "Pedidos del día", path: "/admin/pedidos", as: "admin" },
    { key: "cuenta", label: "Mi cuenta", path: "/cuenta", session: true },
  ],
  pasos: ["uno", "dos", "tres"],
};

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(REPO, { recursive: true });
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda', 'Tienda', 'TND', true, $1::jsonb)`, [JSON.stringify({ capture: CAPTURE, local: { repo_path: REPO } })]);
});
after(async () => {
  prueba.stopAll();
  await closeDb?.();
  await raw?.end();
  rmSync(TMP, { recursive: true, force: true });
});

async function delivery(title: string, muestra: Json = MUESTRA): Promise<{ key: string; id: string }> {
  const t = (await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["ok"] } as never, ctx as never)) as Json;
  await raw.query(`update tasks set muestra = $1::jsonb, branch = $2, status = 'In review' where key = $3`, [JSON.stringify(muestra), `plania/${t.key.toLowerCase()}`, t.key]);
  return { key: t.key, id: (await raw.query(`select id from tasks where key = $1`, [t.key])).rows[0].id };
}
const taskRow = async (key: string) => (await raw.query(`select * from tasks where key = $1`, [key])).rows[0];

describe("PLA-I108-4 #2: a view asks for an account with another role", () => {
  test("the settings take named accounts, and a page or a view may only name one that exists", () => {
    assert.ok(parseCaptureSettings(CAPTURE).ok);
    const bad = parseCaptureSettings({ ...CAPTURE, pages: [{ key: "panel", path: "/admin", label: "Panel", as: "jefa" }] });
    assert.equal(bad.ok, false);
    assert.equal((bad as Json).field, "settings.capture.pages.0.as");
    assert.equal(parseCaptureSettings({ ...CAPTURE, session: { ...SESSION, accounts: [{ as: "admin", user: "real.person@gmail.com" }] } }).ok, false, "only test addresses");
    assert.ok(parseMuestra(MUESTRA).ok);
    assert.deepEqual(accountOf(CAPTURE as never, "admin"), { as: "admin", user: "admin@example.com", password_command: "set-password {user}", seed_command: "seed-account {user} --role {as}" });
    assert.equal(accountOf(CAPTURE as never, "jefa"), null);
    assert.equal(accountOf(CAPTURE as never)!.user, "persona@example.com");
  });

  test("the copy seeds that account, signs in as it and opens the view; the other views keep the project's own test user", async () => {
    const { key } = await delivery("Pedidos del día");
    const BASE = "http://localhost:3999";
    const execs: string[] = [];
    const passwords = new Map<string, string>();
    const exec: Exec = async (command, opts) => {
      execs.push(command);
      const set = /^set-password (\S+)$/.exec(command);
      if (set) passwords.set(set[1]!, opts.stdin!.split("\n")[0]!);
      return { code: 0, stdout: "", stderr: "" };
    };
    // A pretend app: /admin/** answers 403 to anyone but the admin; /cuenta wants any signed-in account.
    const shots: string[] = [];
    let launches = 0;
    const launch = async (): Promise<Browser> => {
      launches += 1;
      let at = `${BASE}/`;
      let who: string | null = null;
      let vp = { width: 0, height: 0, scale: 1 };
      return {
        page: {
          async setViewport(v) {
            vp = v;
          },
          async goto(url) {
            const u = new URL(url);
            at = url;
            if (u.pathname.startsWith("/admin") && who !== "admin@example.com") return { status: who ? 403 : 401, url };
            if (u.pathname === "/cuenta" && !who) at = `${BASE}/entrar`;
            return { status: 200, url: at };
          },
          async evaluate<T>(js: string): Promise<T> {
            if (js.includes("__planiaFormReady")) return true as T;
            if (js.includes("requestSubmit")) {
              const user = [...passwords.keys()].find((u) => js.includes(JSON.stringify(u)) && js.includes(JSON.stringify(passwords.get(u))));
              if (user) {
                who = user;
                at = `${BASE}/inicio`;
              }
              return "ok" as T;
            }
            if (js === "location.pathname") return new URL(at).pathname as T;
            if (js === "location.href") return at as T;
            return null as T;
          },
          async screenshot() {
            shots.push(`${new URL(at).pathname} as ${who} @${vp.width}`);
            return png(vp.width * vp.scale, 900 * vp.scale);
          },
        },
        async close() {},
      };
    };
    const fetchOk = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
    assert.ok(parseMuestra(MUESTRA).ok);
    // A view as look and the builder's photos take it: whole page, signed in, as the account it names.
    const views = (MUESTRA as { vistas: { key: string; label: string; path: string; session?: boolean; as?: string }[] }).vistas.map((v) => ({ key: v.key, label: v.label, path: v.path, full_page: true, ...(v.session || v.as ? { session: true } : {}), ...(v.as ? { as: v.as } : {}) }));
    assert.deepEqual(views.map((v) => [v.key, v.session, v.as]), [["pedidos", true, "admin"], ["cuenta", true, undefined]]);
    const sum = await runCapture(db, { project: "tienda", checkout: TMP, base_url: BASE, commit: "c0ffee1234567890c0ffee1234567890c0ffee12", branch: "plania/x", task_key: key, views, side: "mira", actor: ctx.actor }, { launch, exec, fetch: fetchOk, loginWaitMs: 600, formWaitMs: 50 });
    assert.equal(sum.failed, 0, JSON.stringify(sum.stills));
    assert.equal(sum.ok, 4);
    assert.deepEqual(execs, ["set-password persona@example.com", "seed-account admin@example.com --role admin", "set-password admin@example.com"], "the account is seeded on the copy before its sign-in");
    assert.deepEqual(shots, ["/cuenta as persona@example.com @1440", "/cuenta as persona@example.com @390", "/admin/pedidos as admin@example.com @1440", "/admin/pedidos as admin@example.com @390"]);
    assert.equal(launches, 2, "each account has a browser of its own");

    // Without the role, the same view is refused to the plain test user: a permission failure, not the code's.
    const plain = [{ ...views[0]!, as: undefined }];
    const denied = await runCapture(db, { project: "tienda", checkout: TMP, base_url: BASE, commit: "c0ffee1234567890c0ffee1234567890c0ffee12", branch: "plania/x", task_key: key, views: plain as never, side: "mira", viewports: ["desktop"], actor: ctx.actor }, { launch, exec, fetch: fetchOk, loginWaitMs: 600, formWaitMs: 50 });
    assert.equal(denied.ok, 0);
    assert.match(denied.stills[0]!.error!, /respondió 403/);
    assert.equal(accessDenied(denied.stills[0]!.error), true);
  });
});

// ---- the photo pass: fake copies (the harness of i52-pares), a capture that fails the después side as told
const project = async () => (await raw.query(`select * from projects where slug = 'tienda'`)).rows[0];


describe("PLA-I108-4 #3: finish says so when the test account could not open a signed-in view", () => {
  const look = async (taskId: string, pid: string, v: { key: string; path: string }, r: { ok: true } | { ok: false; error: string; url?: string }) =>
    store.recordStill(db, "tienda", {
      projectId: pid,
      taskId,
      runId: crypto.randomUUID(),
      pageKey: v.key,
      pageLabel: v.key,
      path: v.path,
      viewport: "desktop",
      width: 1440,
      height: r.ok ? 900 : null,
      commit: "c0ffee1234567890c0ffee1234567890c0ffee12",
      branch: "plania/x",
      actor: ctx.actor,
      side: "mira",
      dirty: false,
      ...(r.ok ? { ok: true as const, png: png(1440, 900), url: `http://localhost:4000${v.path}` } : { ok: false as const, error: r.error, url: r.url ?? null }),
    });

  test("the view is named with the account, the reason and what to do; once the look comes out, nothing is said", async () => {
    const p = await project();
    const plain = { ...MUESTRA, vistas: [{ key: "pedidos", label: "Pedidos del día", path: "/admin/pedidos", session: true }] };
    const m = parseMuestra(plain);
    assert.ok(m.ok);
    const { key, id } = await delivery("Pedidos sin papel", plain);
    assert.equal(await viewAccessIssue(db, p, id, m.muestra), null, "nobody looked yet: nothing to say here");
    await look(id, p.id, plain.vistas[0]!, { ok: false, error: "/admin/pedidos respondió 403" });
    const issue = await viewAccessIssue(db, p, id, m.muestra);
    assert.equal(issue?.field, "muestra.vistas.0");
    assert.equal(issue?.user, "persona@example.com");
    assert.deepEqual(issue?.roles, ["admin"]);
    assert.match(issue!.hint, /could not open \/admin\/pedidos/);
    assert.match(issue!.hint, /give the view as: one of "admin"/);

    // finish refuses with it, before the photo pass and before the project's checks run.
    await raw.query(`update tasks set status = 'In progress', muestra = null, owner = $2::jsonb, lease_until = now() + interval '1 hour' where key = $1`, [key, JSON.stringify(ctx.actor)]);
    let ran = 0;
    const deps = { changedFiles: async () => ["src/app/admin/pedidos/page.tsx"], git: async () => ({ code: 1, stdout: "", stderr: "" }), exec: async () => (ran++, { code: 0, stdout: "", stderr: "" }) };
    const input = { project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: "https://github.com/o/tienda/pull/7", branch: "plania/x", muestra: plain };
    await assert.rejects(surface.finish(db, input as never, ctx as never, deps as never), (e: { code: string; detail: Json }) => {
      assert.equal(e.code, "MUESTRA_ACCESS");
      assert.equal(e.detail.value, "/admin/pedidos");
      return true;
    });
    assert.equal(ran, 0);
    assert.equal((await taskRow(key)).status, "In progress");
    // A role that names no account is refused as well.
    await assert.rejects(surface.finish(db, { ...input, muestra: { ...plain, vistas: [{ ...plain.vistas[0], as: "jefa" }] } } as never, ctx as never, deps as never), (e: { code: string; detail: Json }) => e.code === "MUESTRA_INVALID" && e.detail.field === "muestra.vistas.0.as");

    // The builder gives the view its role and looks again: the newest look came out, so nothing is said.
    await look(id, p.id, plain.vistas[0]!, { ok: true });
    assert.equal(await viewAccessIssue(db, p, id, m.muestra), null);
  });
});
