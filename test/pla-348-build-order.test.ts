// PLA-348: the build order's run does not wait for the early skeleton's run.
// The product owner's run on an idea and the idea's early skeleton both took the idea's folder, branch and key, so the
// first waited for the whole of the second. While the skeleton is being built the product owner's run starts in its own
// scratch folder and takes that folder alone; with no skeleton running it starts where it always did.
// Every process is a fake child and git is a fake. Throwaway database.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { eq } = await import("drizzle-orm");
const { agents } = await import("../src/db/schema.js");
const runner = await import("../src/runner/runner.js");
const { enqueueWake } = await import("../src/runner/events.js");
const { loopSettled } = await import("../src/runner/loop/act.js");
const { EARLY_REASON } = await import("../src/mcp/stage-docs.js");
const { EARLY_EVENT } = await import("../src/runner/stack.js");
const { SKELETON_BUILT_EVENT } = await import("../src/runner/skeleton-step.js");
const { scratchPathFor, worktreePathFor } = await import("../src/runner/worktree.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-348-"));
const repo = path.join(scratch, "repos", "tienda");
const wtRoot = path.join(scratch, "worktrees");
const HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  done = false;
  constructor(public pid: number) {
    super();
  }
  exit(code: number): void {
    if (this.done) return;
    this.done = true;
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: `sess-${this.pid}`, result: "OK", total_cost_usd: 0, modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", code, null));
  }
}
const spawned: { cwd: string; child: FakeChild }[] = [];
const checks = { ran: [] as string[], gate: Promise.resolve() as Promise<void> };
let n = 71_000;
const deps = {
  env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "tienda", CLAUDE_CODE_BIN: "/fake/bin/claude" } as NodeJS.ProcessEnv,
  logDir: path.join(scratch, "logs"),
  tmpDir: path.join(scratch, "tmp"),
  worktreeRoot: wtRoot,
  graceMs: 10,
  liveFlushMs: 0,
  footprints: false,
  git: async (args: string[]) => {
    if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(wtRoot))!, { recursive: true });
    if (args[0] === "rev-parse" && args[1] === "HEAD") return { code: 0, stdout: `${HEAD}\n`, stderr: "" };
    if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  },
  // The project's checks: they wait at the gate while a test holds it, as commands that take minutes.
  verifyExec: async (command: string) => {
    checks.ran.push(command);
    await checks.gate;
    return { code: 0, stdout: "", stderr: "" };
  },
  spawn: (_command: string, _args: string[], options: { cwd: string }) => {
    const child = new FakeChild(++n);
    spawned.push({ cwd: options.cwd, child });
    return child;
  },
  kill: () => undefined,
  reportTokens: async (_db: unknown, input: unknown) => input,
  probeUsage: async () => null,
};
const agentOf = async (slug: string) => (await sqlDb().select().from(agents).where(eq(agents.slug, slug)))[0]!;
const runsOf = async () => (await raw.query(`select r.id, a.slug, r.status, r.summary, r.held_code from agent_runs r join agents a on a.id = r.agent_id order by r.queued_at`)).rows as Json[];
const locksOf = async (runId: string) => (await raw.query(`select lock_key from run_locks where run_id = $1 order by lock_key`, [runId])).rows.map((r) => r.lock_key as string);
async function idea(key: string): Promise<string> {
  await raw.query(`insert into tasks (project_id, kind, key, title, status, stage) values ($1, 'idea', $2, 'Una idea', 'Open', 'planning')`, [pid, key]);
  return key;
}
const ideaEvent = (key: string, type: string, payload: Json) =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"t"}', $3::jsonb from tasks where key = $1`, [key, type, JSON.stringify(payload)]);
const settle = async () => {
  await runner.waitForAllRuns();
  await loopSettled();
};

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(repo, { recursive: true });
  pid = (await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda', 'Tienda', 'TND', false, $1::jsonb) returning id`, [JSON.stringify({ local: { repo_path: repo }, github: { repo: "acme/tienda" } })])).rows[0].id;
  await raw.query(
    `insert into agents (slug, name, role, kind, adapter, project_id, role_template) values
       ('po-tienda', 'PO', 'product-owner', 'bot', 'claude_code', $1, 'product-owner'),
       ('taller-tienda', 'Taller', 'taller', 'bot', 'claude_code', $1, 'taller')`,
    [pid],
  );
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Ship the beta', 'first users')`, [pid]);
  for (const title of ["Prompt: Taller", "Prompt: Product owner"]) await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, $2, '# Role', '{"agent":"test","session_id":"s"}')`, [pid, title]);
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 3, cooldown_minutes = 0, plan_guard_pct = 70, guard_override = false, reserve_tokens = 1000`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, 19, now() + interval '3 hours')`);
});
after(async () => {
  spawned.forEach((s) => s.child.exit(0));
  await settle();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-348: the product owner's run on an idea starts while the idea's early skeleton is being built, in its own folder, holding that folder alone", async () => {
  const key = await idea("TND-IDEA1");
  const branch = "plania/tnd-idea1";
  const project = { id: pid, slug: "tienda" };
  const ideaFolder = worktreePathFor(wtRoot, "tienda", key);
  const poFolder = scratchPathFor(wtRoot, "tienda", "po-tienda");

  await ideaEvent(key, "stage.delivered", { stage: "planning", doc_version: 1 });
  await ideaEvent(key, EARLY_EVENT, { doc_version: 1, branch });

  // The early skeleton's run starts in the idea's folder.
  const skeleton = await enqueueWake(db, { agent: await agentOf("taller-tienda"), project, taskKey: key, reason: EARLY_REASON(key, branch), trigger: "event" });
  assert.equal(skeleton.kind, "queued", JSON.stringify(skeleton));
  await runner.drainQueue(db, new Date(), deps as never);
  assert.equal(spawned.length, 1, JSON.stringify(await runsOf()));
  assert.equal(spawned[0]!.cwd, ideaFolder);

  // The build order arrives: the product owner's run on the same idea.
  const order = await enqueueWake(db, { agent: await agentOf("po-tienda"), project, taskKey: key, reason: "the owner said to build it", trigger: "event" });
  assert.equal(order.kind, "queued", JSON.stringify(order));
  await runner.drainQueue(db, new Date(), deps as never);
  assert.equal(spawned.length, 2, `it did not wait for the skeleton: ${JSON.stringify(await runsOf())}`);
  assert.equal(spawned[1]!.cwd, poFolder, "it works in its own folder, not in the one being built");
  const runs = await runsOf();
  assert.deepEqual(runs.map((r) => [r.slug, r.status]), [["taller-tienda", "running"], ["po-tienda", "running"]]);
  assert.deepEqual(await locksOf(runs[1]!.id), [`cwd:${poFolder}`], "it holds neither the idea's key nor its branch");
  assert.ok((await locksOf(runs[0]!.id)).some((k) => k.startsWith("branch:")), "the skeleton still holds the branch: step 1 waits for it");

  // The skeleton ends with the product owner's run still going: where it ended is on record.
  spawned[0]!.child.exit(0);
  for (let i = 0; i < 200 && (await runsOf())[0]!.status === "running"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1 and type = $2`, [key, SKELETON_BUILT_EVENT])).rows[0].n, 1);
  spawned[1]!.child.exit(0);
  await settle();
});

test("PLA-348: with no skeleton being built, the product owner's run on an idea starts in the idea's folder as before", async () => {
  const key = await idea("TND-IDEA2");
  const before = spawned.length;
  const order = await enqueueWake(db, { agent: await agentOf("po-tienda"), project: { id: pid, slug: "tienda" }, taskKey: key, reason: "the owner said to build it", trigger: "event" });
  assert.equal(order.kind, "queued", JSON.stringify(order));
  await runner.drainQueue(db, new Date(), deps as never);
  assert.equal(spawned.length, before + 1, JSON.stringify(await runsOf()));
  assert.equal(spawned[before]!.cwd, worktreePathFor(wtRoot, "tienda", key));
  const run = (await runsOf()).at(-1)!;
  assert.ok((await locksOf(run.id)).includes(`cwd:${worktreePathFor(wtRoot, "tienda", key)}`));
  spawned[before]!.child.exit(0);
  await settle();
});

test("PLA-348: while the skeleton's checks run in its folder, step 1 waits for them and the build order's run does not", async () => {
  // The project has checks now: they run on the skeleton's commit once its run ends.
  await raw.query(`update projects set settings = settings || '{"qa":{"verify":[{"name":"types","command":"tsc"}]}}'::jsonb where id = $1`, [pid]);
  const key = await idea("TND-IDEA3");
  const branch = "plania/tnd-idea3";
  const project = { id: pid, slug: "tienda" };
  const ideaFolder = worktreePathFor(wtRoot, "tienda", key);
  await ideaEvent(key, "stage.delivered", { stage: "planning", doc_version: 1 });
  await ideaEvent(key, EARLY_EVENT, { doc_version: 1, branch });
  let open!: () => void;
  checks.gate = new Promise<void>((r) => (open = r));
  checks.ran.length = 0;
  const first = spawned.length;
  try {
    const skeleton = await enqueueWake(db, { agent: await agentOf("taller-tienda"), project, taskKey: key, reason: EARLY_REASON(key, branch), trigger: "event" });
    assert.equal(skeleton.kind, "queued", JSON.stringify(skeleton));
    await runner.drainQueue(db, new Date(), deps as never);
    assert.equal(spawned.length, first + 1);
    // The skeleton's run ends; its checks start in its folder and do not end yet.
    spawned[first]!.child.exit(0);
    for (let i = 0; i < 300 && checks.ran.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(checks.ran, ["tsc"], "the checks are running");
    assert.deepEqual(await locksOf(skeleton.kind === "queued" ? skeleton.runId : ""), [], "the run itself let go of everything");

    // The owner says to build it: the product owner's run starts at once, in its own folder.
    const order = await enqueueWake(db, { agent: await agentOf("po-tienda"), project, taskKey: key, reason: "the owner said to build it", trigger: "event" });
    assert.equal(order.kind, "queued", JSON.stringify(order));
    await runner.drainQueue(db, new Date(), deps as never);
    assert.equal(spawned.length, first + 2, `the build order did not wait for the checks: ${JSON.stringify(await runsOf())}`);
    assert.equal(spawned[first + 1]!.cwd, scratchPathFor(wtRoot, "tienda", "po-tienda"));

    // A builder's run that needs the skeleton's folder and branch (step 1 does) waits for the checks.
    const step = await enqueueWake(db, { agent: await agentOf("taller-tienda"), project, taskKey: key, reason: "build on the skeleton", trigger: "event" });
    assert.equal(step.kind, "queued", JSON.stringify(step));
    await runner.drainQueue(db, new Date(), deps as never);
    assert.equal(spawned.length, first + 2, "nothing started in the folder being checked");
    const held = (await raw.query(`select status, held_code, held_detail from agent_runs where id = $1`, [step.kind === "queued" ? step.runId : ""])).rows[0] as Json;
    assert.deepEqual([held.status, held.held_code, held.held_detail?.skeleton_checks], ["queued", "lock", true]);
    assert.ok((held.held_detail.keys as string[]).includes(`cwd:${ideaFolder}`), JSON.stringify(held.held_detail));
    assert.equal(await runner.folderIdle(db, ideaFolder), false, "and nobody moves the folder away meanwhile");

    // The checks end: the pass is kept for the skeleton's commit, and the waiting run starts.
    open();
    for (let i = 0; i < 300 && (await raw.query(`select 1 from events where task_key = $1 and type = 'verify.local'`, [key])).rows.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal((await raw.query(`select status from verifications where commit = $1`, [HEAD])).rows[0]?.status, "pass");
    for (let i = 0; i < 300 && !(await runner.folderIdle(db, ideaFolder)); i++) await new Promise((r) => setTimeout(r, 10));
    await runner.drainQueue(db, new Date(), deps as never);
    assert.equal(spawned.length, first + 3, JSON.stringify(await runsOf()));
    assert.equal(spawned[first + 2]!.cwd, ideaFolder);
  } finally {
    open();
    checks.gate = Promise.resolve();
    spawned.forEach((x) => x.child.exit(0));
    await settle();
  }
});
