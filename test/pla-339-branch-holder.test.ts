// PLA-339: a step whose branch another folder has checked out. The early skeleton is built in the idea's folder on the
// idea's branch; an initiative on one branch takes that branch in its own folder, and `git worktree add` refuses a
// branch that is checked out elsewhere, so every step of it failed to start. Real git on throwaway repos, no network:
//   1. a live, idle folder of the project that holds the branch is moved to the step's place, with what is in it;
//   2. a holder that vanished from disk is pruned and the step's folder is made;
//   3. a busy holder, one with no idle check, and one outside the project's folders are left alone and said so;
//   4. the new failure has its words; folderIdle reads run locks and live runs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";
import { needs } from "./platform.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { branchHolderOf, ensureWorktree } = await import("../src/runner/worktree.js");
const { folderIdle } = await import("../src/runner/runner.js");
const { START_FAILURES } = await import("../src/runner/start-failures.js");
const arranque = await import("../ui/src/lib/arranque.js");

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pla-339-")));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const hasGit = needs({ tools: ["git"] });

// A repo with a remote that has `sandbox`, and the idea's branch pushed with the skeleton's commit, as the early
// skeleton leaves it: built in <root>/app/APP-IDEA1 on plania/app-idea1.
function scene(name: string): { repo: string; root: string; idea: string } {
  const dir = path.join(tmp, name);
  const origin = path.join(dir, "origin.git");
  const repo = path.join(dir, "repo");
  const root = path.join(dir, "wt");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, repo], { stdio: "ignore" });
  sh(repo, "config", "user.email", "t@example.com");
  sh(repo, "config", "user.name", "t");
  sh(repo, "commit", "-q", "--allow-empty", "-m", "start");
  sh(repo, "push", "-q", "origin", "HEAD:main", "HEAD:sandbox");
  return { repo, root, idea: path.join(root, "app", "APP-IDEA1") };
}
async function skeleton(s: { repo: string; root: string; idea: string }): Promise<void> {
  const made = await ensureWorktree({ repo: s.repo, root: s.root, project: "app", key: "APP-IDEA1", branch: "plania/app-idea1", base: "sandbox" });
  assert.deepEqual(made, { ok: true, path: s.idea, branch: "plania/app-idea1", created: true });
  writeFileSync(path.join(s.idea, "skeleton.txt"), "the skeleton\n");
  sh(s.idea, "add", "skeleton.txt");
  sh(s.idea, "commit", "-q", "-m", "skeleton");
  sh(s.idea, "push", "-q", "origin", "plania/app-idea1");
  writeFileSync(path.join(s.idea, "left-behind.txt"), "not committed\n");
}
const step = (s: { repo: string; root: string }, more: { idle?: (f: string) => Promise<boolean> } = {}) =>
  ensureWorktree({ repo: s.repo, root: s.root, project: "app", key: "APP-I1", branch: "plania/app-idea1", base: "sandbox", from: "plania/app-idea1", ...more });

after(() => rmSync(tmp, { recursive: true, force: true }));

test("PLA-339 #1: the idea's idle folder that holds the branch becomes the initiative's folder", { skip: hasGit }, async () => {
  const s = scene("move");
  await skeleton(s);
  const asked: string[] = [];
  const idea = realpathSync.native(s.idea);
  const made = await step(s, { idle: async (f) => (asked.push(path.resolve(f)), true) });
  const target = path.join(s.root, "app", "APP-I1");
  assert.deepEqual(made, { ok: true, path: target, branch: "plania/app-idea1", created: false, moved: true });
  assert.deepEqual(asked, [idea], "the holder's folder is the one asked about");
  assert.equal(existsSync(s.idea), false);
  assert.equal(sh(target, "rev-parse", "--abbrev-ref", "HEAD"), "plania/app-idea1");
  assert.equal(readFileSync(path.join(target, "skeleton.txt"), "utf8"), "the skeleton\n");
  assert.equal(readFileSync(path.join(target, "left-behind.txt"), "utf8"), "not committed\n", "what was in the folder moves with it");
  // The next step of the initiative finds the folder in place.
  assert.deepEqual(await step(s), { ok: true, path: target, branch: "plania/app-idea1", created: false });
});

test("PLA-339 #2: a holder that vanished from disk is pruned, and the step's folder is made on the branch", { skip: hasGit }, async () => {
  const s = scene("gone");
  await skeleton(s);
  rmSync(s.idea, { recursive: true, force: true });
  assert.equal(branchHolderOf(sh(s.repo, "worktree", "list", "--porcelain"), "plania/app-idea1")?.prunable, true, "git still lists the folder");
  const made = await step(s);
  const target = path.join(s.root, "app", "APP-I1");
  assert.deepEqual(made, { ok: true, path: target, branch: "plania/app-idea1", created: true });
  assert.equal(readFileSync(path.join(target, "skeleton.txt"), "utf8"), "the skeleton\n");
  assert.doesNotMatch(sh(s.repo, "worktree", "list"), /APP-IDEA1/);
});

test("PLA-339 #3: a busy holder, no idle check, or a folder that is not the project's: left alone and said so", { skip: hasGit }, async () => {
  const s = scene("held");
  await skeleton(s);
  const refused = { ok: false, summary: "fail: branch in another folder" };
  assert.deepEqual(await step(s, { idle: async () => false }), refused, "something works in it");
  assert.deepEqual(await step(s), refused, "nobody to ask");
  assert.equal(existsSync(path.join(s.idea, "left-behind.txt")), true, "the folder is untouched");
  assert.equal(existsSync(path.join(s.root, "app", "APP-I1")), false);

  // The repo's own checkout holds the branch: never moved, whatever idle says.
  const own = scene("own");
  sh(own.repo, "checkout", "-q", "-b", "plania/app-idea1");
  let asked = 0;
  assert.deepEqual(await step(own, { idle: async () => (asked++, true) }), refused);
  assert.equal(asked, 0, "a folder outside the project's is not even asked about");
  assert.equal(sh(own.repo, "rev-parse", "--abbrev-ref", "HEAD"), "plania/app-idea1");
});

test("PLA-339 #4: the holder is read from git's list; the new failure is a start failure with plain words", () => {
  const porcelain = ["worktree /r", "HEAD aaa", "branch refs/heads/main", "", "worktree /w/app/APP-IDEA1", "HEAD bbb", "branch refs/heads/plania/app-idea1", "prunable gitdir file points to non-existent location", "", "worktree /w/app/X", "HEAD ccc", "detached", ""].join("\n");
  assert.deepEqual(branchHolderOf(porcelain, "plania/app-idea1"), { path: "/w/app/APP-IDEA1", prunable: true });
  assert.deepEqual(branchHolderOf(porcelain, "main"), { path: "/r", prunable: false });
  assert.equal(branchHolderOf(porcelain, "plania/app"), null, "a prefix of a branch name is not that branch");
  assert.equal(branchHolderOf("", "main"), null);
  assert.ok((START_FAILURES as readonly string[]).includes("branch in another folder"));
  assert.equal(
    arranque.arranqueLine("fail: branch in another folder"),
    "No pudo arrancar: la rama de este paso está abierta en otra carpeta de la máquina. Cierra lo que esté usando esa rama en la máquina (otra carpeta del repositorio) y vuelve a intentarlo.",
  );
});

// ---- folderIdle: the runner's answer to «does anything work in this folder right now?»
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("PLA-339 #5: a folder is idle unless a run holds its lock or is starting or running in it", async () => {
  const folder = "/w/app/APP-IDEA1";
  const {
    rows: [p],
  } = await raw.query(`select id from projects where slug = 'micasa'`);
  const {
    rows: [a],
  } = await raw.query(`insert into agents (slug, name, role, kind, project_id) values ('po-339', 'PO', 'product-owner', 'bot', $1) returning id`, [p.id]);
  const run = async (status: string) =>
    (await raw.query(`insert into agent_runs (agent_id, project_id, task_key, role, status, cwd, worktree_path) values ($1, $2, 'APP-IDEA1', 'product-owner', $3, $4, $4) returning id`, [a.id, p.id, status, folder])).rows[0].id as string;
  assert.equal(await folderIdle(db, folder), true, "nothing names it");
  const done = await run("ok");
  const waiting = await run("queued");
  assert.equal(await folderIdle(db, folder), true, "an ended run and one still in the queue do not hold it");
  await raw.query(`insert into run_locks (lock_key, run_id) values ($1, $2)`, [`cwd:${folder}`, waiting]);
  assert.equal(await folderIdle(db, folder), false, "a run holds the folder's lock");
  await raw.query(`delete from run_locks`);
  await raw.query(`update agent_runs set status = 'ok' where id = $1`, [waiting]);
  const live = await run("running");
  assert.equal(await folderIdle(db, folder), false, "a run works in it");
  await raw.query(`delete from agent_runs where id = any($1)`, [[done, waiting, live]]);
  assert.equal(await folderIdle(db, folder), true);
});
