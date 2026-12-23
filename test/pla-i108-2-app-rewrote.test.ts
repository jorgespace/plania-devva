// PLA-I108-2: the builder's folder stays clean after Plania runs the app in it. A look starts the product's dev server
// inside the builder's worktree; a framework that rewrites a tracked file when it starts (AGENTS.md) left the delivery
// dirty, and the QA lane ran the whole check list again. Here the "app" is a fake process that rewrites a tracked file
// the moment it starts; git, the worktree and the files are real.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const SCRATCH = mkdtempSync(path.join(tmpdir(), "plania-i108-2-"));
process.env.PLANIA_CAPTURES_DIR = path.join(SCRATCH, "store");
process.env.PLANIA_PROJECTS_ROOT = SCRATCH;
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { look, resetLooks, setLookDeps } = await import("../src/captures/look.js");
const { appWindow, settleTree, resetAppWrote } = await import("../src/captures/app-wrote.js");
const { finishVerifyAt } = await import("../src/runner/qa.js");
const { defaultGit } = await import("../src/runner/worktree.js");
type Browser = import("../src/captures/chrome.js").Browser;
type LookDeps = import("../src/captures/look.js").LookDeps;

type Json = Record<string, any>;
const me = { actor: { agent: "taller", session_id: "run-i108-2-0123456789", machine: hostname() } };
const AGENTS = "# Agents\n\nThe repo's own notes.\n";
const REWRITTEN = "# Agents\n\n<!-- written by the framework at start -->\n";
const VERIFY = [{ name: "types", command: "tsc" }, { name: "test", command: "run-tests" }];

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let n = 0;
let rewriteOnStart = true;
const children = new Map<number, EventEmitter>();

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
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
        return png(vp.width * vp.scale, 900 * vp.scale);
      },
    },
    async close() {},
  };
};
const ok200 = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
const deps = (): LookDeps => ({
  // The app's own server: it rewrites a tracked file of the folder it starts in, as Next.js does with AGENTS.md.
  spawn: (_command, opts) => {
    if (rewriteOnStart) writeFileSync(path.join(opts.cwd, "AGENTS.md"), REWRITTEN);
    const child = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter };
    child.pid = 50_000 + children.size;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    children.set(child.pid, child);
    return child as never;
  },
  kill: (pid, signal) => void children.get(pid)?.emit("exit", null, signal),
  pickPort: async () => 4321,
  fetch: ok200,
  captureDeps: { launch: browser, fetch: ok200 },
  queue: { acquire: async () => () => undefined },
  footprints: false,
  hooks: false,
  pollMs: 5,
  startTimeoutMs: 2_000,
  tmp: path.join(SCRATCH, "tmp"),
});

/** A real git worktree with a tracked AGENTS.md and a page, and a claimed ticket that works in it. */
async function step(title: string): Promise<{ wt: string; key: string; id: string; head: string; git: (...a: string[]) => string }> {
  const wt = path.join(SCRATCH, `wt-${n++}`);
  mkdirSync(path.join(wt, "node_modules"), { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: wt, encoding: "utf8" }).trim();
  writeFileSync(path.join(wt, ".gitignore"), "node_modules\n");
  writeFileSync(path.join(wt, "AGENTS.md"), AGENTS);
  writeFileSync(path.join(wt, "page.tsx"), "export default 1\n");
  git("init", "-q", "-b", `plania/tnd-${n}`);
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "first");
  const key = ((await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me as never)) as Json).key as string;
  await surface.start(db, { project: "tienda", key, workspace: { worktree_path: wt, branch: `plania/tnd-${n}` } } as never, me as never);
  const id = (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
  return { wt, key, id, head: git("rev-parse", "HEAD"), git };
}
const finishInput = (key: string, head: string) => ({ project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1], commit: head }, pr_url: `https://github.com/o/tienda/pull/${900 + n++}` });
const localOf = async (key: string) => (await raw.query(`select payload from events where task_key = $1 and type = 'verify.local' order by id`, [key])).rows.map((r) => r.payload as Json);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  // PLA-I108 (join): the list runs in the builder's folder only where the project keeps its checks inside finish
  // (PLA-I108-8 moved it out of the turn by default, to a checkout of its own that the app's rewrite cannot dirty), so
  // that is the project these checks are about.
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda', 'Tienda', 'TND', true, $1::jsonb)`, [
    JSON.stringify({ capture: { start_command: "start-app --port {port}", port: 4300, ready_path: "/", pages: [{ key: "inicio", path: "/", label: "Inicio" }] }, qa: { verify: VERIFY, verify_on_finish: true } }),
  ]);
});
beforeEach(() => {
  resetLooks();
  resetAppWrote();
  setLookDeps(deps());
  rewriteOnStart = true;
});
after(async () => {
  resetLooks();
  await closeDb?.();
  await raw?.end();
  rmSync(SCRATCH, { recursive: true, force: true });
});

test("PLA-I108-2 #1: after a look, a tracked file the app's server rewrote is put back, named on the result, and the delivery is not dirty (real git)", async () => {
  const s = await step("Cabecera nueva");
  const r = await look(db, { project: "tienda", key: s.key, views: [{ path: "/" }], viewports: ["desktop"] }, me as never, deps());
  assert.equal(r.started, true);
  assert.equal(r.ok, 1);
  assert.equal(r.dirty, false, "the app's own rewrite is not the builder's change");
  assert.deepEqual(r.app_rewrote, ["AGENTS.md"]);
  assert.equal(readFileSync(path.join(s.wt, "AGENTS.md"), "utf8"), AGENTS, "the file is back as committed");
  assert.equal(s.git("status", "--porcelain"), "", "git sees a clean folder");
  const { rows } = await raw.query(`select dirty from capture_stills where task_id = $1 and side = 'mira'`, [s.id]);
  assert.deepEqual(rows.map((x: Json) => x.dirty), [false]);

  // The server writes the same content again later, outside any look (a recompile): the clean test puts it back too.
  writeFileSync(path.join(s.wt, "AGENTS.md"), REWRITTEN);
  const tree = await settleTree(defaultGit, s.wt);
  assert.deepEqual(tree, { clean: true, dirty: [], restored: ["AGENTS.md"] });
  assert.equal(s.git("status", "--porcelain"), "");
});

test("PLA-I108-2 #1: a file the app creates while Plania runs it is left out of git's view, never deleted", async () => {
  const s = await step("Archivo generado");
  await appWindow(defaultGit, s.wt, async () => writeFileSync(path.join(s.wt, "routes.generated.ts"), "export {}\n"));
  assert.equal(s.git("status", "--porcelain"), "");
  assert.equal(readFileSync(path.join(s.wt, "routes.generated.ts"), "utf8"), "export {}\n");
  assert.equal(s.git("status", "--porcelain", "--", ".git"), "", "nothing was written to the repo's own tree");
});

test("PLA-I108-2 #2: the builder's own uncommitted edit still counts as dirty, in the look and in finish", async () => {
  const s = await step("Con un cambio sin guardar");
  writeFileSync(path.join(s.wt, "page.tsx"), "export default 2\n");
  const r = await look(db, { project: "tienda", key: s.key, views: [{ path: "/" }], viewports: ["desktop"] }, me as never, deps());
  assert.equal(r.dirty, true);
  assert.match(r.note, /uncommitted/);
  assert.deepEqual(r.app_rewrote, ["AGENTS.md"], "the app's rewrite is still put back");
  assert.equal(readFileSync(path.join(s.wt, "page.tsx"), "utf8"), "export default 2\n", "the builder's edit is untouched");
  assert.equal(s.git("status", "--porcelain"), "M page.tsx");

  // The builder's own edit of the very file the app rewrites (different content) is the builder's: dirty, kept.
  s.git("checkout", "--", "page.tsx");
  writeFileSync(path.join(s.wt, "AGENTS.md"), `${AGENTS}\nA note the builder added.\n`);
  const tree = await settleTree(defaultGit, s.wt);
  assert.equal(tree.clean, false);
  assert.deepEqual(tree.dirty, ["AGENTS.md"]);
  assert.match(readFileSync(path.join(s.wt, "AGENTS.md"), "utf8"), /the builder added/);

  // A file already edited when Plania's window opens is never put back, even if the app writes over it.
  await appWindow(defaultGit, s.wt, async () => writeFileSync(path.join(s.wt, "AGENTS.md"), REWRITTEN));
  assert.equal(s.git("status", "--porcelain"), "M AGENTS.md");

  s.git("checkout", "--", "AGENTS.md");
  writeFileSync(path.join(s.wt, "page.tsx"), "export default 3\n");
  const out = (await surface.finish(db, finishInput(s.key, s.head) as never, me as never, { exec: async () => ({ code: 0, stdout: "", stderr: "" }), appEnv: () => new Map(), load: () => 0 })) as Json;
  assert.equal(out.status, "In review");
  const [local] = await localOf(s.key);
  assert.equal(local!.clean, false, "checks that ran on uncommitted edits do not prove the commit");
  assert.equal(await finishVerifyAt(db, s.id, s.head, VERIFY), null, "so the QA lane runs the list itself");
});

test("PLA-I108-2 #3: a delivery whose only change was the app's rewrite reuses its checks: the list is not run again", async () => {
  const s = await step("Entrega limpia");
  await look(db, { project: "tienda", key: s.key, views: [{ path: "/" }], viewports: ["desktop"] }, me as never, deps());
  // The dev server is still up and rewrites the file once more before the builder delivers.
  writeFileSync(path.join(s.wt, "AGENTS.md"), REWRITTEN);
  const ran: string[] = [];
  // The project's build rewrites it too, while the list runs.
  const exec = async (command: string, o: { cwd: string }) => {
    ran.push(command);
    if (command === "run-tests") writeFileSync(path.join(o.cwd, "AGENTS.md"), REWRITTEN);
    return { code: 0, stdout: "", stderr: "" };
  };
  const out = (await surface.finish(db, finishInput(s.key, s.head) as never, me as never, { exec, appEnv: () => new Map(), load: () => 0 } as never)) as Json;
  assert.equal(out.status, "In review");
  assert.deepEqual(ran, ["tsc", "run-tests"]);
  const [local] = await localOf(s.key);
  assert.equal(local!.clean, true, "the app's rewrite did not make the delivery dirty");
  assert.equal(local!.head, s.head);
  assert.equal(s.git("status", "--porcelain"), "", "and what the build rewrote during the list is put back");
  // The QA lane's question: did finish pass this whole list on this clean commit? Yes: it reuses it.
  assert.ok(await finishVerifyAt(db, s.id, s.head, VERIFY), "the lane reuses finish's checks");
  // A redelivery of the same commit does not run the list again either.
  await raw.query(`update tasks set status = 'In progress' where id = $1`, [s.id]);
  const v = (await raw.query(`select version from tasks where id = $1`, [s.id])).rows[0].version as number;
  const again = (await surface.finish(db, { ...finishInput(s.key, s.head), version: v } as never, me as never, { exec, appEnv: () => new Map(), load: () => 0 } as never)) as Json;
  assert.equal(again.status, "In review");
  assert.deepEqual(ran, ["tsc", "run-tests"], "no check ran a second time");
});
