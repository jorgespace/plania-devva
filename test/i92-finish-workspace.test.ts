// PLA-I92-1: finish never accepts a delivery whose checks did not run because the workspace vanished. In a real run the
// worktree disappeared mid-run: «test» failed twice with `spawn /bin/sh ENOENT`, and six seconds later the same finish
// was accepted with only a warning. Now:
//   1. a registered workspace that is gone refuses finish with WORKSPACE_MISSING (never a warning);
//   2. the worktree sweep (cleanupWorktrees) never removes a folder something still works in (run lock, live run,
//      an open ticket's workspace or the open ticket the folder is named after);
//   3. a step that fails because its folder vanished reads as «la carpeta de trabajo ya no existe».
// PLA-I92-2: ensureWorktree prunes a stale (prunable) registration at its path before adding it again.
// PLA-I92-12: finish's verify.local carries the commit and the commands it ran, for the QA lane's reuse.
// Fake git for the sweep and ensureWorktree, fake verify commands, folders in a temp dir, the test database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { verifyPlan, runVerifyList, MISSING_CWD_TEXT } = await import("../src/runner/verify.js");
const { cleanupWorktrees, folderInUse } = await import("../src/runner/runner.js");
const { ensureWorktree, prunableAt } = await import("../src/runner/worktree.js");

type Json = Record<string, any>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i92-1-"));
const root = path.join(scratch, "worktrees");
const repo = path.join(scratch, "repo");
mkdirSync(repo, { recursive: true });
const me = { actor: { agent: "taller", session_id: "s-i92", machine: hostname() } };
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let n = 0;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id;
  await raw.query(`update projects set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [pid, JSON.stringify({ local: { repo_path: repo }, qa: { verify: [{ name: "types", command: "tsc" }, { name: "test", command: "pnpm test" }], verify_on_finish: true } })]);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

/** A git workspace with one commit (no package.json: the list is the owner's two checks). */
function workspace(): { dir: string; head: string } {
  const dir = path.join(scratch, `ws-${n++}`);
  mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "c");
  return { dir, head: git("rev-parse", "HEAD") };
}
async function startTicket(title: string, dir: string): Promise<string> {
  const key = ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me as never)) as Json).key as string;
  await surface.start(db, { project: "micasa", key, workspace: { worktree_path: dir, branch: `jl/${key.toLowerCase()}` } } as never, me as never);
  return key;
}
const finishInput = (key: string) => ({ project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: `https://github.com/o/micasa/pull/${900 + n++}`, branch: `jl/${key.toLowerCase()}` });
const status = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);

test("PLA-I92-1 #1: finish on a ticket whose registered workspace folder is gone is refused with WORKSPACE_MISSING, never accepted with a warning", async () => {
  const { dir } = workspace();
  const key = await startTicket("Paso cuya carpeta desapareció", dir);
  rmSync(dir, { recursive: true, force: true });
  let ran = 0;
  const exec = async () => (ran++, { code: 0, stdout: "", stderr: "" });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(surface.finish(db, finishInput(key) as never, me as never, { exec, appEnv: () => new Map(), load: () => 0 }), (e: { code: string; detail: Json }) => {
      assert.equal(e.code, "WORKSPACE_MISSING");
      assert.equal(e.detail.path, dir);
      assert.equal(e.detail.branch, `jl/${key.toLowerCase()}`);
      assert.match(e.detail.hint, /git worktree add/);
      return true;
    });
  }
  assert.equal(ran, 0, "no check ran");
  assert.equal(await status(key), "In progress", "a refused finish writes nothing");
  assert.deepEqual(await eventsOf(key, "verify.local"), []);

  // The pure rule: on this machine and gone is a refusal; on another machine stays a warning.
  const verify = [{ name: "t", command: "t" }];
  const t = { kind: "ticket", workType: "code", workspace: { worktree_path: "/gone" }, owner: { session_id: "s" } };
  assert.deepEqual(verifyPlan({ settings: { qa: { verify } } } as never, t as never, "s", () => false), { run: false, missing: "/gone" });
  assert.deepEqual(verifyPlan({ settings: { qa: { verify } } } as never, { ...t, workspace: { worktree_path: "/gone", machine: hostname() } } as never, "s", () => false), { run: false, missing: "/gone" });
  assert.equal((verifyPlan({ settings: { qa: { verify } } } as never, { ...t, workspace: { worktree_path: "/gone", machine: "otra-mac" } } as never, "s", () => false) as Json).warning, "checks not run at finish: the workspace is on otra-mac");
});

test("PLA-I92-1 #3: a check that fails with `spawn /bin/sh ENOENT` because the folder vanished mid-list reads as a missing folder, and finish refuses", async () => {
  const { dir } = workspace();
  const key = await startTicket("Paso cuya carpeta se borra durante las pruebas", dir);
  const ran: string[] = [];
  // types passes; while «test» runs the folder is removed under it, and the shell cannot start there.
  const exec = async (command: string) => {
    ran.push(command);
    if (command !== "pnpm test") return { code: 0, stdout: "", stderr: "" };
    rmSync(dir, { recursive: true, force: true });
    return { code: null, stdout: "", stderr: "spawn /bin/sh ENOENT" };
  };
  await assert.rejects(surface.finish(db, finishInput(key) as never, me as never, { exec, appEnv: () => new Map(), load: () => 0 }), (e: { code: string; detail: Json }) => {
    assert.equal(e.code, "WORKSPACE_MISSING", "not VERIFY_FAILED: the check itself never ran");
    return true;
  });
  assert.deepEqual(ran, ["tsc", "pnpm test"]);
  const [failed] = await eventsOf(key, "verify.failed");
  assert.equal(failed!.missing_cwd, true);
  assert.equal(failed!.tail, MISSING_CWD_TEXT);
  assert.equal(MISSING_CWD_TEXT, "la carpeta de trabajo ya no existe");
  assert.doesNotMatch(failed!.tail, /ENOENT/);
  // Six seconds later, the same finish: still refused (it used to be accepted with a warning).
  await assert.rejects(surface.finish(db, finishInput(key) as never, me as never, { exec, appEnv: () => new Map(), load: () => 0 }), /WORKSPACE_MISSING/);
  assert.equal(await status(key), "In progress");

  // runVerifyList on its own: the shell's ENOENT in a folder that is gone is a missing folder, not the check's tail.
  const out = await runVerifyList("/no/such/folder", [{ name: "test", command: "pnpm test" }], async () => ({ code: null, stdout: "", stderr: "spawn /bin/sh ENOENT" }), { load: () => 0 });
  assert.deepEqual(out.map((o) => [o.ok, o.missing_cwd, o.tail, o.exit_code]), [[false, true, MISSING_CWD_TEXT, null]]);
  // In a folder that is there, the same failure stays the check's own.
  const here = await runVerifyList(scratch, [{ name: "test", command: "pnpm test" }], async () => ({ code: 1, stdout: "", stderr: "✖ falla" }), { load: () => 0 });
  assert.deepEqual(here.map((o) => [o.ok, o.missing_cwd]), [[false, undefined]]);
});

test("PLA-I92-12: a passing finish records the commit and the commands of its full run (verify.local)", async () => {
  const { dir, head } = workspace();
  const key = await startTicket("Paso que pasa sus comprobaciones", dir);
  const out = (await surface.finish(db, finishInput(key) as never, me as never, { exec: async () => ({ code: 0, stdout: "", stderr: "" }), appEnv: () => new Map(), load: () => 0 })) as Json;
  assert.equal(out.status, "In review");
  const [local] = await eventsOf(key, "verify.local");
  assert.equal(local!.head, head);
  assert.deepEqual(local!.commands, ["tsc", "pnpm test"]);
  assert.equal(local!.clean, true, "nothing uncommitted: the run proves the commit");
});

test("PLA-I92-12 (review): a finish on a worktree with uncommitted edits records clean false", async () => {
  const { dir, head } = workspace();
  writeFileSync(path.join(dir, "edit.ts"), "export const x = 1;\n");
  const key = await startTicket("Paso con cambios sin commit", dir);
  const out = (await surface.finish(db, finishInput(key) as never, me as never, { exec: async () => ({ code: 0, stdout: "", stderr: "" }), appEnv: () => new Map(), load: () => 0 })) as Json;
  assert.equal(out.status, "In review");
  const [local] = await eventsOf(key, "verify.local");
  assert.equal(local!.head, head);
  assert.equal(local!.clean, false);
});

// ---- The sweep that removes merged tickets' worktrees

function buildFolder(key: string): string {
  const wt = path.join(root, "micasa", key);
  mkdirSync(path.join(wt, "node_modules", "pkg"), { recursive: true });
  writeFileSync(path.join(wt, ".git"), "gitdir: /nowhere\n");
  return wt;
}
async function ticket(title: string, st: string): Promise<string> {
  const key = ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me as never)) as Json).key as string;
  await raw.query(`update tasks set status = $2 where key = $1`, [key, st]);
  return key;
}
async function run(key: string, wt: string, st = "ok"): Promise<string> {
  const taller = (await raw.query(`select id from agents where role_template = 'taller' order by project_id nulls last limit 1`)).rows[0].id;
  return (
    await raw.query(
      `insert into agent_runs (agent_id, project_id, task_key, role, status, work_key, started_at, ended_at, worktree_path, cwd)
       values ($1, $2, $3, 'taller', $4, 'task:' || $3, now(), now(), $5, $5) returning id`,
      [taller, pid, key, st, wt],
    )
  ).rows[0].id as string;
}
const refuse = async (args: string[]) => (args[1] === "remove" ? { code: 128, stdout: "", stderr: "fatal: not a working tree" } : { code: 0, stdout: "", stderr: "" });

test("PLA-I92-1 #2: the worktree sweep never removes a folder a live run or an open ticket holds", async () => {
  // The live ticket's folder, reached through a closed ticket's old run that named it.
  const live = await ticket("Paso en construcción", "In progress");
  const closed = await ticket("Paso cerrado", "Done");
  const liveWt = buildFolder(live);
  await run(closed, liveWt);
  assert.equal(await folderInUse(db, liveWt), true);
  await cleanupWorktrees(db, { git: refuse, worktreeRoot: root } as never);
  assert.equal(existsSync(liveWt), true, "the open ticket's folder stays");

  // A closed ticket's own folder while a run holds its lock (cwd:<path>): it stays until the lock goes.
  const merged = await ticket("Paso fusionado", "Merged");
  const mergedWt = buildFolder(merged);
  await run(merged, mergedWt);
  const holder = await run("OTRA-1", path.join(root, "micasa", "OTRA-1"), "running");
  await raw.query(`insert into run_locks (lock_key, run_id) values ($1, $2)`, [`cwd:${mergedWt}`, holder]);
  await cleanupWorktrees(db, { git: refuse, worktreeRoot: root } as never);
  assert.equal(existsSync(mergedWt), true, "a held folder stays, packs and all");
  // A starting run (a remote place) that names the folder also keeps it.
  await raw.query(`delete from run_locks where run_id = $1`, [holder]);
  const starting = await run(merged, mergedWt, "starting");
  await cleanupWorktrees(db, { git: refuse, worktreeRoot: root } as never);
  assert.equal(existsSync(mergedWt), true, "a starting run keeps it");
  await raw.query(`update agent_runs set status = 'ok' where id = $1`, [starting]);
  await cleanupWorktrees(db, { git: refuse, worktreeRoot: root } as never);
  assert.equal(existsSync(mergedWt), false, "once nothing holds it, it goes");
  assert.equal(existsSync(liveWt), true);
});

test("PLA-I92-2: ensureWorktree prunes a prunable registration at its path before adding the worktree again", async () => {
  const target = path.join(root, "micasa", "MIC-PRUNE");
  const porcelain = [
    `worktree ${repo}`,
    "HEAD abc",
    "branch refs/heads/sandbox",
    "",
    `worktree ${target}`,
    "HEAD def",
    "branch refs/heads/jl/mic-prune",
    "prunable gitdir file points to non-existent location",
    "",
  ].join("\n");
  assert.equal(prunableAt(porcelain, target), true);
  assert.equal(prunableAt(porcelain.replace(/prunable.*\n/, ""), target), false);
  assert.equal(prunableAt(porcelain, path.join(root, "micasa", "OTRO")), false);

  const calls: string[] = [];
  let registered = true;
  const git = async (args: string[], cwd: string) => {
    calls.push(args.join(" "));
    if (args[0] === "worktree" && args[1] === "list") return { code: 0, stdout: registered ? porcelain : "", stderr: "" };
    if (args[0] === "worktree" && args[1] === "prune") return (registered = false), { code: 0, stdout: "", stderr: "" };
    if (args[0] === "worktree" && args[1] === "add") {
      if (registered) return { code: 128, stdout: "", stderr: `fatal: '${target}' is a missing but already registered worktree` };
      mkdirSync(target, { recursive: true });
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "jl/mic-prune\n", stderr: "" };
    if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 0, stdout: "", stderr: "" };
    void cwd;
    return { code: 0, stdout: "", stderr: "" };
  };
  const made = await ensureWorktree({ repo, root, project: "micasa", key: "MIC-PRUNE", branch: "jl/mic-prune" }, git);
  assert.deepEqual(made, { ok: true, path: target, branch: "jl/mic-prune", created: true });
  assert.ok(calls.indexOf("worktree prune") >= 0 && calls.indexOf("worktree prune") < calls.findIndex((c) => c.startsWith("worktree add")), calls.join(" | "));
});
