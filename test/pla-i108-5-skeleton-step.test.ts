// PLA-I108-5: the skeleton that was built early is delivered as step 1.
//   #1  step 1's run is told the skeleton is built and at which commit (the prompt text, pure and through the runner),
//       and the skeleton's own run leaves that commit when it ends;
//   #2  the checks that passed on the skeleton's commit are not run again by step 1's finish on that same commit (a real
//       git folder, the real finish), and are run when a commit was added since;
//   #3  a plan that changed after the skeleton: no word of it in the prompt, and finish runs the whole list.
// Every process is a fake child; git is a fake in the runner tests and real (a throwaway folder) in the finish tests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const runner = await import("../src/runner/runner.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");
const { enqueueWake } = await import("../src/runner/events.js");
const { loopSettled } = await import("../src/runner/loop/act.js");
const { EARLY_EVENT } = await import("../src/runner/stack.js");
const { EARLY_REASON } = await import("../src/mcp/stage-docs.js");
const { SKELETON_BUILT_EVENT, checkSkeleton, recordSkeletonBuilt, skeletonChecksAt, skeletonForStep, skeletonIdeaOf, skeletonLine } = await import("../src/runner/skeleton-step.js");

type Db = ReturnType<typeof makeDb>["db"];
type Json = Record<string, any>;
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
let pid = "";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-5-"));
const repo = path.join(scratch, "repos", "micasa");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-i108-5" } };
const me = { actor: { agent: "taller", session_id: "s-i108-5-taller", machine: hostname() } };
const VERIFY = [{ name: "types", command: "tsc" }, { name: "test", command: "pnpm test" }];
const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  done = false;
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  exit(code: number): void {
    if (this.done) return;
    this.done = true;
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "sess-1", result: "OK", total_cost_usd: 0, modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, null));
  }
}
type Spawned = { args: string[]; cwd: string; child: FakeChild };
const everyChild: FakeChild[] = [];
const endLeftovers = () => everyChild.forEach((c) => c.exit(0));
// head: what `git rev-parse HEAD` answers in any folder (none by default, as the other runner tests' fake).
function fakes(opts: { head?: string } = {}) {
  const spawned: Spawned[] = [];
  const ran: string[] = [];
  const heads = new Map<string, string>();
  let n = 61_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: wtRoot,
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[], cwd: string) => {
      if (args[0] === "worktree" && args[1] === "add") {
        const target = args.find((a) => a.startsWith(wtRoot))!;
        mkdirSync(target, { recursive: true });
        const b = args.indexOf("-b");
        heads.set(target, b >= 0 ? args[b + 1]! : args[args.length - 1]!);
      }
      if (args[0] === "rev-parse" && args[1] === "HEAD") return { code: 0, stdout: opts.head ? `${opts.head}\n` : "", stderr: "" };
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: `${heads.get(cwd) ?? "jl/other"}\n`, stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    verifyExec: async (command: string) => {
      ran.push(command);
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: (_command: string, args: string[], options: { cwd: string }) => {
      n += 1;
      const child = new FakeChild(n);
      everyChild.push(child);
      spawned.push({ args, cwd: options.cwd, child });
      return child;
    },
    kill: () => undefined,
    reportTokens: async (_db: unknown, input: unknown) => input,
    probeUsage: async () => null,
  };
  return { deps, spawned, ran };
}
const promptOf = (s: Spawned) => s.args[s.args.indexOf("-p") + 1] ?? s.args.join(" ");
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const ideaEvent = async (idea: string, type: string, payload: Json) =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, $4, '{"agent":"plania","session_id":"t"}', $5)`, [pid, await idOf(idea), idea, type, JSON.stringify(payload)]);

/** An initiative promoted from an idea whose plan (version 1) got an early skeleton on the idea's branch; two steps. */
async function skeletonInitiative(n: number): Promise<{ ini: string; idea: string; branch: string; steps: string[] }> {
  const ini = `MIC-I${n}`;
  const idea = `MIC-IDEA${n}`;
  const branch = `plania/mic-idea${n}`;
  await writes.createTask(db, { project: "micasa", key: ini, kind: "initiative", title: `Iniciativa ${ini}`, scope: "s" } as never, ctx);
  await raw.query(`update tasks set status = 'Active', base_branch = null where key = $1`, [ini]);
  await raw.query(`insert into tasks (project_id, kind, key, title, status, stage, promoted_to) values ($1, 'idea', $2, 'Idea', 'Open', 'ready', $3)`, [pid, idea, ini]);
  await ideaEvent(idea, "stage.delivered", { stage: "planning", doc_version: 1 });
  await ideaEvent(idea, EARLY_EVENT, { doc_version: 1, branch });
  const steps: string[] = [];
  for (let i = 1; i <= 2; i++) {
    await writes.createTask(db, { project: "micasa", key: `${ini}-${i}`, parent_key: ini, phase: i, title: `Paso ${i}`, scope: "s", checks: ["c"], status: i === 1 ? "Ready" : "Backlog", work_type: "code" } as never, ctx);
    steps.push(`${ini}-${i}`);
  }
  await loopSettled();
  return { ini, idea, branch, steps };
}
const project = async () => (await raw.query(`select id, slug, settings from projects where slug = 'micasa'`)).rows[0] as { id: string; slug: string; settings: Json };

async function clearRuns(): Promise<void> {
  for (const t of ["agent_runs", "agent_sessions", "heartbeat_runs", "run_locks"]) await raw.query(`delete from ${t}`);
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  await raw.query(`update agents set heartbeat_minutes = null, adapter = 'none', adapter_config = '{}'::jsonb`);
  await raw.query(`update agents set adapter = 'claude_code' where slug in ('taller')`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
  pid = (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id;
  await raw.query(`update projects set settings = $2::jsonb where id = $1`, [pid, JSON.stringify({ local: { repo_path: repo }, github: { repo: "acme/tienda" }, qa: { verify: VERIFY } })]);
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the beta', 'first users')`, [pid]);
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Taller', '{"agent":"test","session_id":"s"}')`, [pid]);
});
beforeEach(async () => {
  endLeftovers();
  await runner.waitForAllRuns();
  await loopSettled();
  runner.resetRunnerForTests();
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and project_id = $1`, [pid]);
  await clearRuns();
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 3, cooldown_minutes = 0, plan_guard_pct = 70, guard_override = false, reserve_tokens = 1000`);
  await raw.query(`delete from plan_readings`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, 19, now() + interval '3 hours')`);
});
after(async () => {
  endLeftovers();
  await runner.waitForAllRuns();
  await loopSettled();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- #1

test("PLA-I108-5 #1: the prompt text: step 1 is told the skeleton is built, at which commit, and to go straight to the delivery", () => {
  const base = { agent: "Taller", role: "taller", project: { slug: "tienda", title: "Tienda" }, goal: null, task: { key: "TND-I1-1", title: "Esqueleto" }, workspace: { path: "/w/TND-I1", branch: "plania/tnd-idea1" }, sessionId: "run-1" };
  const sk = { idea: "TND-IDEA1", branch: "plania/tnd-idea1", commit: COMMIT, checked: true };
  const told = runner.userPrompt({ ...base, skeleton: sk });
  assert.match(told, /This step is the skeleton, and it is already built: an earlier run built it for TND-IDEA1 before the build order, on plania\/tnd-idea1, and it ends at commit a1b2c3d4e5, which this workspace holds/);
  assert.match(told, /Do not build it again and do not start over\./);
  assert.match(told, /change only what an item still lacks/);
  assert.match(told, /go straight to the delivery: evidence for each item \(add_result, with that commit when you changed nothing\), open_pr, finish/);
  assert.match(told, /Plania already ran the project's checks on a1b2c3d4e5: while you add no commit, finish does not run them again/);
  // Checks that did not pass (or never ran) on it: no promise about finish.
  assert.doesNotMatch(runner.userPrompt({ ...base, skeleton: { ...sk, checked: false } }), /does not run them again/);
  assert.equal(skeletonLine(sk), told.split("\n").find((l) => l.startsWith("This step is the skeleton")));
  // No skeleton behind the step, or a delivery the owner sent back: the line is not there.
  assert.doesNotMatch(runner.userPrompt(base), /already built/);
  assert.doesNotMatch(runner.userPrompt({ ...base, skeleton: sk, changes: "otro color" }), /already built/);
});

test("PLA-I108-5 #1: the skeleton's run leaves its last commit and runs the checks once; step 1's run then reads both in its prompt", async () => {
  const s = await skeletonInitiative(861);
  assert.equal(await skeletonForStep(db, await idOf(s.steps[0]!)), null, "nothing recorded yet: the skeleton's run has not ended");
  // The skeleton's own run, on the idea, with the reason Plania gives it.
  assert.equal(skeletonIdeaOf(EARLY_REASON(s.idea, s.branch)), s.idea);
  const f = fakes({ head: COMMIT });
  const [taller] = (await raw.query(`select * from agents where slug = 'taller'`)).rows;
  const { agents } = await import("../src/db/schema.js");
  const { eq } = await import("drizzle-orm");
  const [agent] = await sqlDb().select().from(agents).where(eq(agents.id, taller.id));
  const queued = await enqueueWake(db, { agent: agent!, project: { id: pid, slug: "micasa" }, taskKey: s.idea, reason: EARLY_REASON(s.idea, s.branch), trigger: "event" });
  assert.equal(queued.kind, "queued", JSON.stringify(queued));
  await runner.drainQueue(db, new Date(), f.deps as never);
  assert.equal(f.spawned.length, 1, `the skeleton's run started: ${JSON.stringify((await raw.query("select status, summary from agent_runs")).rows)}`);
  assert.doesNotMatch(promptOf(f.spawned[0]!), /already built/);
  f.spawned[0]!.child.exit(0);
  await runner.waitForAllRuns();
  await loopSettled();
  const [built] = await eventsOf(s.idea, SKELETON_BUILT_EVENT);
  assert.deepEqual({ commit: built?.commit, branch: built?.branch, doc_version: built?.doc_version, clean: built?.clean }, { commit: COMMIT, branch: s.branch, doc_version: 1, clean: true });
  assert.deepEqual(f.ran, ["tsc", "pnpm test"], "the project's checks ran once on the skeleton's commit");
  const [local] = await eventsOf(s.idea, "verify.local");
  assert.deepEqual({ head: local?.head, clean: local?.clean, commands: local?.commands }, { head: COMMIT, clean: true, commands: ["tsc", "pnpm test"] });
  // Step 1 knows; step 2 is not the skeleton.
  assert.deepEqual(await skeletonForStep(db, await idOf(s.steps[0]!)), { idea: s.idea, ideaId: await idOf(s.idea), branch: s.branch, commit: COMMIT, checked: true });
  assert.equal(await skeletonForStep(db, await idOf(s.steps[1]!)), null);
  // Step 1's run, through the runner.
  await clearRuns();
  const g = fakes();
  const woke = await wakeAgent(db, { agent: "taller", taskKey: s.steps[0]!, now: new Date() }, { runner: g.deps as never });
  try {
    assert.equal(woke.run?.status, "running", JSON.stringify(woke));
    const prompt = promptOf(g.spawned[0]!);
    assert.match(prompt, new RegExp(`already built: an earlier run built it for ${s.idea} before the build order, on ${s.branch.replace("/", "\\/")}, and it ends at commit ${COMMIT.slice(0, 10)}`));
    assert.match(prompt, /finish does not run them again/);
  } finally {
    for (const x of g.spawned) x.child.exit(0);
    await runner.waitForAllRuns();
    await loopSettled();
  }
});

// ---- #2 and #3: the real finish, in a real git folder.

let wsN = 0;
function workspace(): { dir: string; head: string; commit: () => string } {
  const dir = path.join(scratch, `ws-${wsN++}`);
  mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  const commit = () => {
    git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "c");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  return { dir, head: commit(), commit };
}
const realGit = async (args: string[], cwd: string) => {
  try {
    return { code: 0, stdout: execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "" };
  } catch (e) {
    return { code: 1, stdout: "", stderr: String(e) };
  }
};
let prN = 0;
const finishInput = (key: string, branch: string) => ({ project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: `https://github.com/acme/tienda/pull/${700 + prN++}`, branch });
/** The skeleton's run ended in this folder: its commit recorded and the checks run once (counted in ran). */
async function skeletonBuiltIn(s: { idea: string }, dir: string): Promise<string[]> {
  const ran: string[] = [];
  const p = await project();
  const end = await recordSkeletonBuilt(db, { project: p, ideaKey: s.idea, cwd: dir, runId: "run-skeleton" }, { git: realGit });
  assert.ok(end, "the skeleton's end was recorded");
  const ok = await checkSkeleton(db, { project: p as never, cwd: dir }, end!, { git: realGit, exec: async (command) => (ran.push(command), { code: 0, stdout: "", stderr: "" }) });
  assert.equal(ok, true);
  return ran;
}
async function finishStep(key: string, dir: string, branch: string): Promise<{ out: Json; ran: string[] }> {
  const ran: string[] = [];
  await surface.start(db, { project: "micasa", key, workspace: { worktree_path: dir, branch } } as never, me as never);
  const out = (await surface.finish(db, finishInput(key, branch) as never, me as never, { exec: async (command: string) => (ran.push(command), { code: 0, stdout: "", stderr: "" }), appEnv: () => new Map(), load: () => 0 })) as Json;
  return { out, ran };
}

// PLA-I108 (join): the skeleton's pass is the commit's verification (src/runner/verification.ts), so the reuse holds in
// both modes of finish.
const setQa = (qa: Json) => raw.query(`update projects set settings = jsonb_set(settings, '{qa}', $2::jsonb) where id = $1`, [pid, JSON.stringify(qa)]);
const verificationRows = async (commit: string) => (await raw.query(`select status, source, scope, task_key, branch from verifications where project_id = $1 and commit = $2`, [pid, commit])).rows as Json[];

test("PLA-I108-5 #2: step 1's finish on the skeleton's own commit does not run the checks again; one more commit and it does (finish runs the list itself)", async () => {
  await setQa({ verify: VERIFY, verify_on_finish: true });
  try {
    const s = await skeletonInitiative(862);
    const ws = workspace();
    assert.deepEqual(await skeletonBuiltIn(s, ws.dir), ["tsc", "pnpm test"], "once, when the skeleton was built");
    assert.deepEqual(await verificationRows(ws.head), [{ status: "pass", source: "lane", scope: "step", task_key: s.idea, branch: s.branch }], "kept as the commit's verification");
    const step1 = await idOf(s.steps[0]!);
    assert.deepEqual(await skeletonChecksAt(db, step1, ws.head, VERIFY), { idea: s.idea, commit: ws.head });
    assert.equal(await skeletonChecksAt(db, await idOf(s.steps[1]!), ws.head, VERIFY), null, "only step 1 is the skeleton");
    assert.equal(await skeletonChecksAt(db, step1, ws.head, [...VERIFY, { name: "lint", command: "pnpm lint" }]), null, "a check the skeleton never ran is not covered");
    const first = await finishStep(s.steps[0]!, ws.dir, s.branch);
    assert.equal(first.out.status, "In review", JSON.stringify(first.out));
    assert.deepEqual(first.ran, [], "no check ran a second time on the same commit");
    assert.match(JSON.stringify(first.out), /verify list not run again: it passed on this clean commit \([0-9a-f]{7}\) when the skeleton was built/);

    // The same story, but step 1 added a commit of its own: the checks run on it.
    const t = await skeletonInitiative(863);
    const ws2 = workspace();
    await skeletonBuiltIn(t, ws2.dir);
    const head2 = ws2.commit();
    assert.equal(await skeletonChecksAt(db, await idOf(t.steps[0]!), head2, VERIFY), null);
    const second = await finishStep(t.steps[0]!, ws2.dir, t.branch);
    assert.equal(second.out.status, "In review", JSON.stringify(second.out));
    assert.deepEqual(second.ran, ["tsc", "pnpm test"]);
  } finally {
    await setQa({ verify: VERIFY });
  }
});

test("PLA-I108-5 #2 (join): with the checks outside the builder's turn, step 1's delivery of the skeleton's commit is answered pass and queues nothing; one more commit is queued", async () => {
  const s = await skeletonInitiative(865);
  const ws = workspace();
  assert.deepEqual(await skeletonBuiltIn(s, ws.dir), ["tsc", "pnpm test"]);
  assert.equal((await skeletonForStep(db, await idOf(s.steps[0]!)))?.checked, true);
  const first = await finishStep(s.steps[0]!, ws.dir, s.branch);
  assert.equal(first.out.status, "In review", JSON.stringify(first.out));
  assert.deepEqual(first.ran, [], "finish runs no list in this mode");
  assert.equal(first.out.verification?.state, "pass", JSON.stringify(first.out.verification));
  assert.deepEqual((await verificationRows(ws.head)).map((r) => r.status), ["pass"], "the skeleton's own row, not a second one");
  assert.equal((await eventsOf(s.steps[0]!, "verification.queued")).length, 0);

  const t = await skeletonInitiative(866);
  const ws2 = workspace();
  await skeletonBuiltIn(t, ws2.dir);
  const head2 = ws2.commit();
  const second = await finishStep(t.steps[0]!, ws2.dir, t.branch);
  assert.equal(second.out.verification?.state, "queued", JSON.stringify(second.out.verification));
  assert.deepEqual((await verificationRows(head2)).map((r) => r.status), ["queued"]);
  await raw.query(`delete from verifications where project_id = $1`, [pid]);
});

test("PLA-I108-5 #3: the plan changed after the skeleton: step 1 is told nothing of it and its finish runs every check", async () => {
  const s = await skeletonInitiative(867);
  const ws = workspace();
  await skeletonBuiltIn(s, ws.dir);
  const step1 = await idOf(s.steps[0]!);
  assert.ok(await skeletonForStep(db, step1));
  // A new plan version is delivered: the skeleton on the branch is the old plan's.
  await ideaEvent(s.idea, "stage.delivered", { stage: "planning", doc_version: 2 });
  assert.equal(await skeletonForStep(db, step1), null);
  assert.equal(await skeletonChecksAt(db, step1, ws.head, VERIFY), null);
  const f = fakes();
  const woke = await wakeAgent(db, { agent: "taller", taskKey: s.steps[0]!, now: new Date() }, { runner: f.deps as never });
  try {
    assert.equal(woke.run?.status, "running", JSON.stringify(woke));
    assert.doesNotMatch(promptOf(f.spawned[0]!), /already built|skeleton/);
  } finally {
    for (const x of f.spawned) x.child.exit(0);
    await runner.waitForAllRuns();
    await loopSettled();
  }
  await clearRuns();
  await raw.query(`update tasks set status = 'Ready', owner = null, owner_agent = null where key = $1`, [s.steps[0]]);
  // PLA-I108 (join): a commit's pass is the commit's, whatever plan asked for it, so «built in full» is a commit of the
  // step's own: the list runs on it (here inside finish; outside the turn it would be queued).
  ws.commit();
  await setQa({ verify: VERIFY, verify_on_finish: true });
  try {
    const done = await finishStep(s.steps[0]!, ws.dir, "plania/mic-i867");
    assert.equal(done.out.status, "In review", JSON.stringify(done.out));
    assert.deepEqual(done.ran, ["tsc", "pnpm test"], "built and checked in full");
  } finally {
    await setQa({ verify: VERIFY });
  }
});
