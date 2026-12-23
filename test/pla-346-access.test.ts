// PLA-346 #3: finish's access check reads the photos of the delivered commit.
//   - a view with a good photo of the delivered commit (clean folder) is not refused because a later look failed;
//   - a sign-in the machine failed (the app's throttle, or an account that had signed in on the copy before) never
//     reads as «the account cannot open this view»;
//   - a view refused with no good photo of that commit is still refused (PLA-I108-4).
// The database, the stills store and finish's rules are real; the project's checks and git are fakes.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-346-access-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
process.env.PLANIA_PROJECTS_ROOT = TMP;
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const store = await import("../src/captures/store.js");
const { RUN_WORDS } = await import("../src/captures/run.js");
const { parseMuestra } = await import("../src/captures/muestra.js");
const { viewAccessIssue } = await import("../src/captures/access.js");
const { say } = await import("../src/words.js");
type Json = Record<string, any>;

const ctx = { actor: { agent: "taller", session_id: "s-346-access", machine: "ci" } };
const USER = "persona@example.com";
const DELIVERED = "c0ffee1234567890c0ffee1234567890c0ffee12";
const EARLIER = "abcdef1234567890abcdef1234567890abcdef12";
const CAPTURE = {
  start_command: "start-app --port {port}",
  port: 3000,
  ready_path: "/",
  pages: [{ key: "inicio", path: "/", label: "Inicio" }],
  session: { login_path: "/entrar", user: USER, user_field: "email", password_field: "password", password_command: "set-password {user}" },
};
const VIEW = { key: "pedidos", label: "Pedidos del día", path: "/admin/pedidos", session: true };
const MUESTRA = { frase: "La administración ve los pedidos del día.", vistas: [VIEW], pasos: ["uno", "dos", "tres"] };
const NO_LOGIN = say(RUN_WORDS, "es").noLogin(USER, "/entrar");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let project: Json;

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
  mkdirSync(path.join(TMP, "repo"), { recursive: true });
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda', 'Tienda', 'TND', true, $1::jsonb)`, [JSON.stringify({ capture: CAPTURE, local: { repo_path: path.join(TMP, "repo") } })]);
  const row = (await raw.query(`select id, settings from projects where slug = 'tienda'`)).rows[0];
  pid = row.id;
  project = { settings: row.settings };
});
after(async () => {
  await closeDb?.();
  await raw?.end();
  rmSync(TMP, { recursive: true, force: true });
});

async function delivery(title: string): Promise<{ key: string; id: string }> {
  const t = (await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["ok"] } as never, ctx as never)) as Json;
  await raw.query(`update tasks set branch = $1, status = 'In progress', owner = $3::jsonb, lease_until = now() + interval '1 hour' where key = $2`, [`plania/${t.key.toLowerCase()}`, t.key, JSON.stringify(ctx.actor)]);
  return { key: t.key, id: (await raw.query(`select id from tasks where key = $1`, [t.key])).rows[0].id };
}
/** One still of a builder's look at the view. */
const looked = (taskId: string, r: { ok: true; commit?: string; dirty?: boolean } | { ok: false; error: string; commit?: string }) =>
  store.recordStill(db, "tienda", {
    projectId: pid,
    taskId,
    runId: crypto.randomUUID(),
    pageKey: VIEW.key,
    pageLabel: VIEW.key,
    path: VIEW.path,
    viewport: "desktop",
    width: 1440,
    height: r.ok ? 900 : null,
    commit: r.commit ?? DELIVERED,
    branch: "plania/x",
    actor: ctx.actor,
    side: "mira",
    dirty: r.ok ? Boolean(r.dirty) : false,
    ...(r.ok ? { ok: true as const, png: png(1440, 900), url: `http://localhost:4000${VIEW.path}` } : { ok: false as const, error: r.error, url: null }),
  });
const muestra = () => {
  const m = parseMuestra(MUESTRA);
  assert.ok(m.ok);
  return m.muestra;
};
/** finish on the delivered commit: the refusal's code, or null when the access check let it through. */
async function finishCode(key: string): Promise<string | null> {
  const deps = { changedFiles: async () => ["src/app/admin/pedidos/page.tsx"], git: async () => ({ code: 1, stdout: "", stderr: "" }), exec: async () => ({ code: 0, stdout: "", stderr: "" }) };
  const input = { project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1], commit: DELIVERED }, pr_url: `https://github.com/o/tienda/pull/${Math.floor(Math.random() * 9000) + 100}`, branch: "plania/x", muestra: MUESTRA };
  try {
    await surface.finish(db, input as never, ctx as never, deps as never);
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

test("PLA-346 #3: a good photo of the delivered commit stands; a later failed look of the view does not refuse the delivery", async () => {
  const { key, id } = await delivery("Pedidos del día");
  await looked(id, { ok: true });
  await looked(id, { ok: false, error: NO_LOGIN });
  assert.equal(await viewAccessIssue(db, project as never, id, muestra(), DELIVERED), null);
  assert.equal(await viewAccessIssue(db, project as never, id, muestra(), DELIVERED.slice(0, 7)), null, "a short commit names the same one");
  assert.equal(await viewAccessIssue(db, project as never, id, muestra()), null, "no commit named: the failed look's own commit");
  assert.notEqual(await finishCode(key), "MUESTRA_ACCESS");
});

test("PLA-346 #3: a good photo of an earlier commit, or one taken over uncommitted changes, does not stand for the delivered one", async () => {
  const { key, id } = await delivery("Pedidos viejos");
  await looked(id, { ok: true, commit: EARLIER });
  await looked(id, { ok: true, dirty: true });
  await looked(id, { ok: false, error: "/admin/pedidos respondió 403" });
  const issue = await viewAccessIssue(db, project as never, id, muestra(), DELIVERED);
  assert.equal(issue?.field, "muestra.vistas.0");
  assert.equal(issue?.user, USER);
  assert.equal(await finishCode(key), "MUESTRA_ACCESS");
});

test("PLA-346 #3: a sign-in the machine failed is never «the account cannot open this view»", async () => {
  for (const lang of ["es", "en"] as const) {
    const w = say(RUN_WORDS, lang);
    for (const error of [w.tooMany(USER), w.signedBefore(w.noLogin(USER, "/entrar")), w.signedBefore(w.noSignIn("timeout"))]) {
      const { id } = await delivery(`Fallo de la máquina ${lang}`);
      await looked(id, { ok: false, error });
      assert.equal(await viewAccessIssue(db, project as never, id, muestra(), DELIVERED), null, error);
    }
  }
  // The same failure on a copy where the account never signed in is still said (PLA-I108-4).
  const { key, id } = await delivery("Nunca entró");
  await looked(id, { ok: false, error: NO_LOGIN });
  assert.equal((await viewAccessIssue(db, project as never, id, muestra(), DELIVERED))?.value, "/admin/pedidos");
  assert.equal(await finishCode(key), "MUESTRA_ACCESS");
  // After a throttled sign-in on a copy that had signed in, finish goes past the access check.
  const two = await delivery("Demasiados intentos");
  await looked(two.id, { ok: false, error: say(RUN_WORDS, "es").signedBefore(say(RUN_WORDS, "es").tooMany(USER)) });
  assert.notEqual(await finishCode(two.key), "MUESTRA_ACCESS");
});
