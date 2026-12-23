// PLA-I108-8: delivering takes seconds. finish records the delivery after its fast checks and asks the verification lane
// for the delivered commit's checks; the lane runs them once per commit on a clean checkout, and everyone else reads
// that one result.
// 1. finish answers in under 15 seconds on a code ticket whose list would take minutes, and the next step starts.
// 2. The list runs once per commit: the QA lane, a redelivery of the same commit and any reader of the commit reuse it;
//    a newer commit of the same branch replaces a queued run; a run a restart cut short starts over.
// 3. A green GitHub run on the commit counts when the workflows run the same commands (and stops a local run).
// 4. A failing check sends the step back to the builder with the failing output, and its session is resumed.
// 5. Nothing lands on a commit that has not passed: the card waits and the merge refuses.
// 6. settings.qa.verify_on_finish true keeps everything as before: the list runs inside finish.
// The git repository is real (a temporary one, in a scratch folder); the commands are fake; throwaway DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const lane = await import("../src/runner/verification-lane.js");
const gate = await import("../src/runner/verification-hold.js");
const store = await import("../src/runner/verification.js");
const qa = await import("../src/runner/qa.js");
const { freshReason } = await import("../src/runner/runner.js");
const { ONE_BRANCH_EVENT } = await import("../src/runner/one-branch.js");

type Json = Record<string, any>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-8-"));
const REPO = path.join(scratch, "projects", "tienda");
const ROOT = path.join(scratch, "worktrees");
const me = { actor: { agent: "taller-tienda", session_id: "s-i108-8", machine: hostname() } };
const LIST = [
  { name: "typecheck", command: "pnpm exec tsc --noEmit" },
  { name: "test", command: "pnpm test" },
];
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let seat = "";
let n = 0;

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }).trim();

// What the fake commands answer, and every command that ran with the folder it ran in.
let onExec: (command: string, cwd: string) => Promise<{ code: number | null; stdout: string; stderr: string }> | { code: number | null; stdout: string; stderr: string } = () => ({ code: 0, stdout: "", stderr: "" });
const ran: { command: string; cwd: string }[] = [];
const exec = async (command: string, opts: { cwd: string }) => (ran.push({ command, cwd: opts.cwd }), onExec(command, opts.cwd));
let workflows: string | null = null;
const deps = (over: Json = {}) =>
  ({
    exec,
    env: { HOME: scratch, PATH: process.env.PATH, PLANIA_PROJECTS_ROOT: path.join(scratch, "projects"), PLANIA_HEAVY_QUEUE: "0" },
    worktreeRoot: ROOT,
    appEnv: () => new Map<string, string>(),
    load: () => 0,
    workflows: () => workflows,
    clone: async () => false,
    heavyQueue: { acquire: async () => () => undefined },
    wait: true,
    ...over,
  }) as never;
const sweep = (minutes = 0, over: Json = {}) => lane.sweepVerifications(db, new Date(Date.now() + minutes * 60_000), deps(over));
// finish never runs a command in these tests unless the test says so: a finish that did would record it here.
const finishDeps = () => ({ exec: exec as never, appEnv: () => new Map<string, string>(), load: () => 0 });

/** A builder's folder: a worktree of the project's repository on its own branch, with one commit of its own. */
function workspace(branch: string, file = "src/a.ts"): { dir: string; head: string } {
  const dir = path.join(scratch, "ws", `w${n++}`);
  mkdirSync(path.dirname(dir), { recursive: true });
  git(REPO, "worktree", "add", "-q", "-b", branch, dir, "main");
  return { dir, head: commit(dir, file) };
}
function commit(dir: string, file: string): string {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), `export const v = ${n++};\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `change ${file}`);
  return git(dir, "rev-parse", "HEAD");
}
async function ticket(title: string, extra: Json = {}): Promise<{ key: string; id: string }> {
  const t = (await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code", ...extra } as never, me as never)) as Json;
  return { key: t.key, id: (await raw.query(`select id from tasks where key = $1`, [t.key])).rows[0].id };
}
async function started(title: string): Promise<{ key: string; id: string; dir: string; head: string; branch: string }> {
  const t = await ticket(title);
  const branch = `plania/${t.key.toLowerCase()}`;
  const ws = workspace(branch);
  await surface.start(db, { project: "tienda", key: t.key, workspace: { worktree_path: ws.dir, branch } } as never, me as never);
  return { ...t, ...ws, branch };
}
const finishInput = (key: string, head: string, branch: string) => ({ project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1], commit: head }, pr_url: `https://github.com/o/tienda/pull/${700 + n++}`, branch });
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const rows = async () => (await raw.query(`select commit, scope, status, source, task_key, replaced_by, tries, hold from verifications order by created_at`)).rows as Json[];
const setQa = (qaSettings: Json) => raw.query(`update projects set settings = jsonb_set(settings, '{qa}', $2::jsonb) where id = $1`, [pid, JSON.stringify(qaSettings)]);
const openPr = (taskId: string, url: string, head: string, ci: string | null) =>
  raw.query(`insert into pull_requests (project_id, repo, number, url, task_id, state, head_sha, head_branch, base_branch, ci_state) values ($1, 'o/tienda', $2, $3, $4, 'open', $5, 'b', 'main', $6)`, [pid, Number(url.split("/").pop()), url, taskId, head, ci]);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(REPO, { recursive: true });
  git(REPO, "init", "-q", "-b", "main");
  writeFileSync(path.join(REPO, "README.md"), "tienda\n");
  git(REPO, "add", "-A");
  git(REPO, "commit", "-q", "-m", "first");
  pid = (await raw.query(`insert into projects (slug, title, key_prefix, settings) values ('tienda', 'Tienda', 'TND', $1) returning id`, [JSON.stringify({ qa: { verify: LIST }, local: { repo_path: REPO }, release: { from: "main" } })])).rows[0].id;
  seat = (await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('taller-tienda', 'Taller', 'taller', 'bot', '{engineering}', $1, 'taller', 'claude_code') returning id`, [pid])).rows[0].id;
});
beforeEach(async () => {
  ran.length = 0;
  workflows = null;
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  await lane.waitForVerifications();
  await raw.query(`delete from verifications`);
  await setQa({ verify: LIST });
});
after(async () => {
  await lane.waitForVerifications();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-I108-8 #1: finish answers in seconds on a code ticket, runs none of the list in the builder's turn, and the next step starts", async () => {
  // An initiative on one branch with two steps: the second waits in Backlog for the first.
  const ini = (await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Carrito", scope: "PRD", summary: "s", next_action: "na" } as never, me as never)) as Json;
  await raw.query(`update tasks set status = 'Active', branch = 'plania/carrito' where key = $1`, [ini.key]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"runner"}', '{"branch":"plania/carrito"}' from tasks where key = $1`, [ini.key, ONE_BRANCH_EVENT]);
  const one = await ticket("Paso uno", { parent_key: ini.key, phase: 1 });
  const two = await ticket("Paso dos", { parent_key: ini.key, phase: 2, status: "Backlog" });
  const ws = workspace("plania/carrito");
  await surface.start(db, { project: "tienda", key: one.key, workspace: { worktree_path: ws.dir, branch: "plania/carrito" } } as never, me as never);
  // The list would take ten minutes: a command that ran inside finish would hold it far past the limit.
  onExec = () => new Promise((r) => setTimeout(() => r({ code: 0, stdout: "", stderr: "" }), 600_000).unref());
  const t0 = Date.now();
  const out = (await surface.finish(db, finishInput(one.key, ws.head, "plania/carrito") as never, me as never, finishDeps())) as Json;
  const took = Date.now() - t0;
  assert.ok(took < 15_000, `finish took ${took} ms`);
  assert.deepEqual(ran, [], "no check ran inside finish");
  assert.equal(out.status, "In review");
  assert.equal(out.verification.state, "queued");
  assert.equal(out.verification.commit, ws.head);
  assert.equal(out.verified, undefined);
  assert.equal(await statusOf(one.key), "In review");
  assert.equal(await statusOf(two.key), "Ready", "the next step is free to start while the checks run");
  assert.deepEqual((await rows()).map((r) => [r.commit, r.scope, r.status, r.task_key]), [[ws.head, "step", "queued", one.key]]);
  assert.equal((await eventsOf(one.key, "verification.queued")).length, 1);
});

test("PLA-I108-8 #2: the list runs once per commit, on a clean checkout of the delivered commit; QA, a redelivery and any reader reuse the result", async () => {
  const t = await started("Resumen del pedido");
  // The builder's folder moves on after delivering (uncommitted edits): the lane must not see them.
  const input = finishInput(t.key, t.head, t.branch);
  await surface.finish(db, input as never, me as never, finishDeps());
  writeFileSync(path.join(t.dir, "src", "a.ts"), "half written\n");
  const s = await sweep();
  assert.equal(s.started, 1);
  const folder = path.join(ROOT, "tienda", lane.VERIFICATION_FOLDER);
  assert.deepEqual(ran, LIST.map((v) => ({ command: v.command, cwd: folder })), "the whole list, in the lane's own folder");
  assert.equal(git(folder, "rev-parse", "HEAD"), t.head, "the folder stands on exactly the delivered commit");
  assert.equal(git(folder, "status", "--porcelain"), "", "and is clean");
  const read = await store.verificationOf(db, pid, t.head);
  assert.equal(read.state, "pass");
  assert.equal(read.source, "lane");
  assert.deepEqual(read.checks.map((c) => [c.name, c.ok]), [["typecheck", true], ["test", true]]);
  const local = await eventsOf(t.key, "verify.local");
  assert.equal(local.length, 1);
  assert.equal(local[0]!.head, t.head);
  assert.deepEqual(local[0]!.commands, LIST.map((v) => v.command));
  // A short commit reads the same result; a pass of another list does not answer a longer one.
  assert.equal((await store.verificationOf(db, pid, t.head.slice(0, 10))).state, "pass");
  assert.equal((await store.verificationOf(db, pid, t.head, { commands: [...LIST.map((v) => v.command), "pnpm e2e"] })).state, "none");
  // The QA lane's reuse reads it (for this ticket and for another one standing on the same commit).
  assert.ok(await qa.finishVerifyAt(db, t.id, t.head, LIST));
  const other = await ticket("Otro paso en el mismo commit");
  assert.ok(await qa.finishVerifyAt(db, other.id, t.head, LIST), "keyed by commit, not by ticket");
  assert.equal(await qa.finishVerifyAt(db, t.id, t.head, [...LIST, { name: "e2e", command: "pnpm e2e" }]), null);
  // With no QA seat the sweep records the reuse on the step and opens no lane: the list is not run a second time.
  await openPr(t.id, input.pr_url, t.head, null);
  await qa.sweepQa(db, new Date(), { exec: exec as never, env: { HOME: scratch, PLANIA_PROJECTS_ROOT: path.join(scratch, "projects") }, worktreeRoot: ROOT } as never);
  await qa.waitForQa();
  assert.equal(ran.length, LIST.length, "QA ran nothing");
  assert.equal((await eventsOf(t.key, "verify.reused")).length, 1);
  assert.equal(Number((await raw.query(`select count(*)::int as n from qa_lanes where task_key = $1`, [t.key])).rows[0].n), 0);
  // A redelivery of the same commit (only its sample changed): finish is told it passed already, and nothing runs.
  await raw.query(`update tasks set status = 'Ready' where key = $1`, [t.key]);
  await surface.start(db, { project: "tienda", key: t.key, workspace: { worktree_path: t.dir, branch: t.branch } } as never, me as never);
  const again = (await surface.finish(db, { ...input, result: { ...input.result, check_ns: [] } } as never, me as never, finishDeps())) as Json;
  assert.equal(again.verification.state, "pass");
  assert.equal((await sweep()).started, 0);
  assert.equal(ran.length, LIST.length, "still one run of the list for this commit");
  assert.equal((await rows()).length, 1);
});

test("PLA-348: a commit that passes tells the accept at once, and the end of the list's commands kicks the queue (nobody waits for the next tick)", async () => {
  const { setQueueKick } = await import("../src/runner/queue.js");
  let told = 0;
  let kicks = 0;
  lane.setAfterVerificationPass(() => {
    told += 1;
  });
  setQueueKick(() => {
    kicks += 1;
  });
  try {
    const t = await started("Paso que avisa");
    await surface.finish(db, finishInput(t.key, t.head, t.branch) as never, me as never, finishDeps());
    assert.equal(told, 0, "nothing passed yet");
    await sweep();
    assert.equal((await store.verificationOf(db, pid, t.head)).state, "pass");
    assert.equal(told, 1, "the pass was announced once");
    assert.ok(kicks >= 1, "the queue was looked at when the commands ended");
    // A failing list announces no pass, and still frees the machine for the queue.
    const bad = await started("Paso que falla");
    onExec = (command) => ({ code: command === "pnpm test" ? 1 : 0, stdout: "", stderr: "1 failing" });
    await surface.finish(db, finishInput(bad.key, bad.head, bad.branch) as never, me as never, finishDeps());
    const before = kicks;
    await sweep();
    assert.equal((await store.verificationOf(db, pid, bad.head)).state, "fail");
    assert.equal(told, 1);
    assert.ok(kicks > before);
  } finally {
    lane.setAfterVerificationPass(null);
    setQueueKick(() => {});
  }
});

test("PLA-I108-8 #2: a newer commit of the same branch replaces a queued run, and the older commit reads the newer one's result", async () => {
  const ws = workspace("plania/varios");
  const a = ws.head;
  const b = commit(ws.dir, "src/b.ts");
  const t = await ticket("Dos entregas seguidas");
  await store.requestVerification(db, { projectId: pid, commit: a, scope: "step", items: LIST, task: t, branch: "plania/varios", rangeFrom: "base0" });
  await store.requestVerification(db, { projectId: pid, commit: b, scope: "step", items: LIST, task: t, branch: "plania/varios", rangeFrom: a });
  assert.deepEqual((await rows()).map((r) => [r.commit, r.status, r.replaced_by]), [[a, "replaced", b], [b, "queued", null]]);
  assert.equal((await raw.query(`select range_from from verifications where commit = $1`, [b])).rows[0].range_from, "base0", "the newer run covers the replaced one's files too");
  assert.equal((await store.verificationOf(db, pid, a)).state, "queued");
  assert.equal(await store.verificationPending(db, pid, a), true);
  await sweep();
  assert.deepEqual(ran.map((r) => r.command), LIST.map((v) => v.command), "one run, of the newest commit");
  assert.equal(git(path.join(ROOT, "tienda", lane.VERIFICATION_FOLDER), "rev-parse", "HEAD"), b);
  const read = await store.verificationOf(db, pid, a);
  assert.equal(read.state, "pass");
  assert.equal(read.commit, b);
});

test("PLA-I108-8: a run a server restart cut short starts over at the next sweep, and the machine's failures retry quietly before they are an error", async () => {
  const ws = workspace("plania/reinicio");
  const t = await ticket("Entrega cortada por un reinicio");
  await store.requestVerification(db, { projectId: pid, commit: ws.head, scope: "step", items: LIST, task: t, branch: "plania/reinicio" });
  // The server stopped mid-run: the row says running and nobody in this process holds it.
  await raw.query(`update verifications set status = 'running', started_at = now()`);
  const s = await sweep();
  assert.equal(s.requeued, 1);
  assert.equal(s.started, 1);
  assert.equal((await store.verificationOf(db, pid, ws.head)).state, "pass");
  // A commit the machine cannot check out: tried again 2, 10 and 30 minutes later, then an error with its reason.
  const ghost = "f".repeat(40);
  await store.requestVerification(db, { projectId: pid, commit: ghost, scope: "step", items: LIST, task: t, branch: "plania/no-existe" });
  await sweep();
  assert.deepEqual((await rows()).filter((r) => r.commit === ghost).map((r) => [r.status, r.tries]), [["queued", 1]]);
  assert.equal((await sweep(1)).started, 0, "not before its wait is over");
  await sweep(3);
  await sweep(20);
  await sweep(60);
  const [end] = (await rows()).filter((r) => r.commit === ghost);
  assert.equal(end!.status, "error");
  assert.match(end!.hold, /copia limpia/);
  assert.equal((await eventsOf(t.key, "verification.error")).length, 1);
  assert.equal(await statusOf(t.key), "Ready", "a machine failure never sends a step anywhere");
  const cardGate = await gate.verificationGate(db, { id: pid }, { id: t.id, parentId: null, status: "In review" }, ghost);
  assert.equal(cardGate.pending, false);
  assert.match(cardGate.hold ?? "", /no pudieron correr/);
});

test("PLA-I108-8 #3: a green GitHub run on the commit counts when the workflows run the same commands, and the local run is skipped or stopped", async () => {
  assert.equal(lane.ciCoversList("jobs:\n  ci:\n    steps:\n      - run: pnpm exec tsc --noEmit\n      - run: pnpm   test\n", [{ name: "install", command: "pnpm install" }, ...LIST]), true, "install aside, every command is there");
  assert.equal(lane.ciCoversList("steps:\n  - run: pnpm test\n", LIST), false, "one command missing: not covered");
  assert.equal(lane.ciCoversList(null, LIST), false);
  workflows = "jobs:\n  ci:\n    steps:\n      - run: pnpm exec tsc --noEmit\n      - run: pnpm test\n";
  // Skipped: GitHub is green on this exact commit before the run starts.
  const t = await started("Entrega con GitHub en verde");
  const input = finishInput(t.key, t.head, t.branch);
  await surface.finish(db, input as never, me as never, finishDeps());
  await openPr(t.id, input.pr_url, t.head, "success");
  const s = await sweep();
  assert.deepEqual([s.github, s.started], [1, 0]);
  assert.equal(ran.length, 0, "nothing ran on this machine");
  const read = await store.verificationOf(db, pid, t.head);
  assert.deepEqual([read.state, read.source], ["pass", "github"]);
  assert.ok(await qa.finishVerifyAt(db, t.id, t.head, LIST), "QA reuses GitHub's result too");
  // GitHub still running on the commit: the local run waits for it a while, then runs.
  const u = await started("Entrega con GitHub corriendo");
  const inputU = finishInput(u.key, u.head, u.branch);
  await surface.finish(db, inputU as never, me as never, finishDeps());
  await openPr(u.id, inputU.pr_url, u.head, "pending");
  assert.deepEqual([(await sweep()).held, ran.length], [1, 0]);
  // Stopped: GitHub turns green while the first command runs; the second never starts.
  onExec = async (command) => {
    if (command === LIST[0]!.command) {
      await raw.query(`update pull_requests set ci_state = 'success' where url = $1`, [inputU.pr_url]);
      await lane.sweepVerifications(db, new Date(), deps({ wait: false }));
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  await sweep(11);
  assert.deepEqual(ran.map((r) => r.command), [LIST[0]!.command]);
  const readU = await store.verificationOf(db, pid, u.head);
  assert.deepEqual([readU.state, readU.source], ["pass", "github"]);
  assert.deepEqual(readU.checks.map((c) => [c.name, !!c.skipped]), [["typecheck", false], ["test", true]]);
  // Green on GitHub, but the workflows do not run the project's list: the list runs here.
  workflows = "steps:\n  - run: npm run lint\n";
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  ran.length = 0;
  const v = await started("Entrega que GitHub no cubre");
  const inputV = finishInput(v.key, v.head, v.branch);
  await surface.finish(db, inputV as never, me as never, finishDeps());
  await openPr(v.id, inputV.pr_url, v.head, "success");
  await sweep();
  assert.deepEqual(ran.map((r) => r.command), LIST.map((x) => x.command));
  assert.equal((await store.verificationOf(db, pid, v.head)).source, "lane");
});

test("PLA-I108-8 #4: a failing check sends the step back to the builder with the failing output, and its session is resumed", async () => {
  const t = await started("Total del carrito");
  await surface.finish(db, finishInput(t.key, t.head, t.branch) as never, me as never, finishDeps());
  // The builder's run ended well a moment ago (its session is warm).
  await raw.query(`insert into agent_runs (agent_id, project_id, task_key, role, status, work_key, started_at, ended_at) values ($1, $2, $3, 'taller', 'ok', $3, now() - interval '5 minutes', now())`, [seat, pid, t.key]);
  onExec = (command) => (command === "pnpm test" ? { code: 1, stdout: "✖ test/carrito.test.ts > suma el total\n  esperaba 30, llegó 20\n", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  await sweep();
  assert.equal(await statusOf(t.key), "Ready", "back to the builder");
  const read = await store.verificationOf(db, pid, t.head);
  assert.equal(read.state, "fail");
  assert.equal(read.failed?.name, "test");
  assert.match(read.failed?.output ?? "", /esperaba 30, llegó 20/);
  const [failed] = await eventsOf(t.key, "verify.failed");
  assert.equal(failed!.lane, true);
  assert.equal(failed!.returned, true);
  assert.equal(failed!.head, t.head);
  assert.match(failed!.tail, /suma el total/);
  // The note the builder reads carries the check, its command and its output.
  const text = String((await eventsOf(t.key, "note")).at(-1)?.text ?? "");
  assert.match(text, /pnpm test/);
  assert.match(text, /esperaba 30, llegó 20/);
  // Its session is resumed: nothing says to start clean (the run did not fail and QA did not send it back).
  const next = { id: "00000000-0000-4000-8000-000000000001", agentId: seat, projectId: pid, workKey: t.key, taskKey: t.key };
  assert.equal(await freshReason(db, next as never, {}, new Date()), null);
  // The card of a step that went back stays hidden; the builder fixes it and the new commit is verified afresh.
  assert.deepEqual(await gate.verificationGate(db, { id: pid }, { id: t.id, parentId: null, status: "Ready" }, t.head), { pending: true, hold: null });
  const fixed = commit(t.dir, "src/a.ts");
  await surface.start(db, { project: "tienda", key: t.key, workspace: { worktree_path: t.dir, branch: t.branch } } as never, me as never);
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  const out = (await surface.finish(db, { ...finishInput(t.key, fixed, t.branch), result: { kind: "unit", verdict: "pass", cite: "ok", commit: fixed } } as never, me as never, finishDeps())) as Json;
  assert.equal(out.verification.state, "queued");
  await sweep();
  assert.equal((await store.verificationOf(db, pid, fixed)).state, "pass");
  assert.equal(await statusOf(t.key), "In review");
});

test("PLA-I108-8 #5: nothing lands on a commit that has not passed: the card waits while the checks run, and the merge refuses", async () => {
  const t = await started("Entrega sin comprobar todavía");
  const input = finishInput(t.key, t.head, t.branch);
  await surface.finish(db, input as never, me as never, finishDeps());
  await openPr(t.id, input.pr_url, t.head, null);
  const task = { id: t.id, projectId: pid, parentId: null, prUrl: input.pr_url, status: "In review" };
  // Queued: no card for the owner (so neither he nor the automatic accept can merge it), and the merge itself refuses.
  assert.deepEqual(await gate.verificationGate(db, { id: pid }, task, t.head), { pending: true, hold: null });
  assert.match((await gate.landingRefusal(db, task)) ?? "", /todavía están corriendo/);
  // Running: the same.
  const seen: { v: Json | null } = { v: null };
  onExec = async (command) => {
    if (command === LIST[0]!.command) seen.v = { gate: await gate.verificationGate(db, { id: pid }, task, t.head), refusal: await gate.landingRefusal(db, task), state: (await store.verificationOf(db, pid, t.head)).state };
    return command === "pnpm test" ? { code: 1, stdout: "✖ falla\n", stderr: "" } : { code: 0, stdout: "", stderr: "" };
  };
  await sweep();
  assert.equal(seen.v?.state, "running");
  assert.equal(seen.v?.gate.pending, true);
  assert.match(seen.v?.refusal, /corriendo/);
  // Failed: refused, by name.
  assert.match((await gate.landingRefusal(db, task)) ?? "", /fallaron en «test»/);
  // Passed (the same commit asked again after the machine was fixed): the card shows and the merge may go on.
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  await store.requestVerification(db, { projectId: pid, commit: t.head, scope: "step", items: LIST, task: t, branch: t.branch });
  await sweep();
  assert.deepEqual(await gate.verificationGate(db, { id: pid }, task, t.head), { pending: false, hold: null });
  assert.equal(await gate.landingRefusal(db, task), null);
});

test("PLA-I108-8 #6: with verify_on_finish true everything is as before: the list runs inside finish, in the builder's folder, and a failure refuses the delivery", async () => {
  await setQa({ verify: LIST, verify_on_finish: true });
  const t = await started("Entrega a la antigua");
  onExec = (command) => (command === "pnpm test" ? { code: 1, stdout: "✖ test/a.test.ts > algo\n", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  await assert.rejects(surface.finish(db, finishInput(t.key, t.head, t.branch) as never, me as never, finishDeps()), (e: { code: string; detail: Json }) => {
    assert.equal(e.code, "VERIFY_FAILED");
    assert.equal(e.detail.failed.name, "test");
    return true;
  });
  assert.deepEqual(ran, LIST.map((v) => ({ command: v.command, cwd: t.dir })), "in the builder's own folder");
  assert.equal(await statusOf(t.key), "In progress");
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  const out = (await surface.finish(db, finishInput(t.key, t.head, t.branch) as never, me as never, finishDeps())) as Json;
  assert.deepEqual(out.verified.map((v: Json) => [v.name, v.ok]), [["typecheck", true], ["test", true]]);
  assert.equal(out.verification, undefined);
  assert.equal(await statusOf(t.key), "In review");
  assert.equal((await eventsOf(t.key, "verify.local")).length, 1);
  assert.deepEqual(await rows(), [], "the lane was asked nothing");
  assert.equal((await sweep()).started, 0);
});
