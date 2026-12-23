// PLA-350: a Ready step nobody woke, and an early skeleton that did not start, are tried again with nobody touching
// anything.
//   #1  a Ready step of a running initiative with no run ever queued for it: after the watchdog's two minutes the
//       watchdog queues it itself, once, and the run starts;
//   #2  the early skeleton's run fails at its start for a cause on the machine: it is queued again after seconds, then
//       a minute, as a step's start is, and starts when the cause is gone; not once the idea is an initiative;
//   #3  the tries run out: the open idea says why in plain Spanish (the words are tested), and stops saying it once a
//       skeleton run starts.
// Every process is a fake child and git is a fake. Throwaway database.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";
import { setLanguageForTests as setLanguage } from "../ui/src/lib/i18n.js";

useTestEnv();
// Loaded by URL, as the other tests that read the screen's pure logic: the server's type-check does not follow it.
const { aheadFailedLine } = (await import(new URL("../ui/src/lib/ficha-llegando.ts", import.meta.url).href)) as { aheadFailedLine: (d: Record<string, unknown>) => string | null };
const { HISTORIA_HIDDEN } = (await import(new URL("../ui/src/lib/historia.ts", import.meta.url).href)) as { HISTORIA_HIDDEN: ReadonlySet<string> };
const { makeDb } = await import("../src/db/client.js");
const { eq } = await import("drizzle-orm");
const { agents, tasks } = await import("../src/db/schema.js");
const writes = await import("../src/mcp/writes.js");
const runner = await import("../src/runner/runner.js");
const { enqueueWake } = await import("../src/runner/events.js");
const { loopPass, loopSettled } = await import("../src/runner/loop/act.js");
const { MACHINE_START_BACKOFF_MS, MACHINE_START_RETRIES } = await import("../src/runner/loop/model.js");
const { EARLY_REASON } = await import("../src/mcp/stage-docs.js");
const { EARLY_EVENT } = await import("../src/runner/stack.js");
const { SKELETON_RETRY_EVENT, START_FAILED_EVENT } = await import("../src/runner/start-retry.js");
const { NOBODY_GRACE_MS, sweepTurns, resetTurnWatchForTests } = await import("../src/jobs/turns.js");
const { skeletonFailedOf } = await import("../src/api/idea-llegando.js");
const { worktreePathFor } = await import("../src/runner/worktree.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-350-"));
const repo = path.join(scratch, "repos", "tienda");
const wtRoot = path.join(scratch, "worktrees");
const ctx = { actor: { agent: "test-agent", session_id: "s-350" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;
const project = () => ({ id: pid, slug: "tienda" });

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
// The fake git refuses `worktree add` while broken is on, as a full disk does.
const state = { broken: false };
const spawned: { cwd: string; child: FakeChild }[] = [];
let n = 81_000;
const deps = {
  env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "tienda", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv,
  logDir: path.join(scratch, "logs"),
  tmpDir: path.join(scratch, "tmp"),
  worktreeRoot: wtRoot,
  graceMs: 10,
  liveFlushMs: 0,
  footprints: false,
  git: async (args: string[]) => {
    if (args[0] === "worktree" && args[1] === "add") {
      if (state.broken) return { code: 128, stdout: "", stderr: "fatal: could not create work tree dir: No space left on device" };
      mkdirSync(args.find((a) => a.startsWith(wtRoot))!, { recursive: true });
    }
    if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  },
  verifyExec: async () => ({ code: 0, stdout: "", stderr: "" }),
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
const taskOf = async (key: string) => (await sqlDb().select().from(tasks).where(eq(tasks.key, key)))[0]!;
const runsOf = async (key: string) => (await raw.query(`select id::text, status, summary, reason, not_before from agent_runs where task_key = $1 order by queued_at, id`, [key])).rows as Json[];
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const drain = (at = new Date()) => runner.drainQueue(db, at, deps as never);
const later = (ms = 90_000) => new Date(Date.now() + ms);
const settle = async () => {
  spawned.forEach((s) => s.child.exit(0));
  await runner.waitForAllRuns();
  await loopSettled();
};
/** An open idea at Lista (the loop wants nothing of it) whose plan (version 1) got an early skeleton on its own branch, and the skeleton's run in the queue. */
async function ideaWithSkeleton(key: string): Promise<{ key: string; branch: string }> {
  const branch = `plania/${key.toLowerCase()}`;
  await raw.query(`insert into tasks (project_id, kind, key, title, status, stage) values ($1, 'idea', $2, 'Lista de deseos', 'Open', 'ready')`, [pid, key]);
  for (const [type, payload] of [["stage.delivered", { stage: "planning", doc_version: 1 }], [EARLY_EVENT, { doc_version: 1, branch }]] as const)
    await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"t"}', $3::jsonb from tasks where key = $1`, [key, type, JSON.stringify(payload)]);
  const queued = await enqueueWake(db, { agent: await agentOf("taller-tienda"), project: project(), taskKey: key, reason: EARLY_REASON(key, branch), trigger: "event" });
  assert.equal(queued.kind, "queued", JSON.stringify(queued));
  return { key, branch };
}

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
beforeEach(async () => {
  await settle();
  runner.resetRunnerForTests();
  resetTurnWatchForTests();
  state.broken = false;
  spawned.length = 0;
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and project_id = $1`, [pid]);
  for (const t of ["agent_runs", "agent_sessions", "heartbeat_runs", "run_locks", "questions"]) await raw.query(`delete from ${t}`);
});
after(async () => {
  await settle();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-350 #1: a Ready step of a running initiative that no run was ever queued for is queued by the watchdog after two minutes, once", async () => {
  const ini = ((await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Carrito", scope: "PRD", summary: "s", next_action: "na" } as never, ctx)) as Json).key as string;
  await raw.query(`update tasks set status = 'Active' where key = $1`, [ini]);
  const step = ((await writes.createTask(db, { project: "tienda", title: "Paso uno", scope: "s", checks: ["c"], status: "Ready", parent_key: ini, phase: 1, work_type: "code" } as never, ctx)) as Json).key as string;
  await loopSettled();
  // The case seen live: Ready for ten minutes, and nothing in the queue for it.
  await raw.query(`delete from agent_runs`);
  await raw.query(`update tasks set status_changed_at = now() - interval '10 minutes' where key = $1`, [step]);

  const t0 = Date.now();
  let s = await sweepTurns(db, new Date(t0), ON);
  assert.equal(s.nobody, 1, "seen as nobody's");
  await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS - 1_000), ON);
  assert.deepEqual(await runsOf(step), [], "not before the wait is over");
  s = await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 1_000), ON);
  assert.deepEqual([s.healed, s.cards], [1, 0]);
  const runs = await runsOf(step);
  assert.deepEqual(runs.map((r) => [r.status, r.reason]), [["queued", "ticket ready"]], "the loop's own run, by the loop's own write");
  const [healed] = await eventsOf(step, "turn.healed");
  assert.deepEqual({ reason: healed?.reason, heal: healed?.heal, woke: healed?.woke, run_id: healed?.run_id, agent: healed?.agent, rule: healed?.rule }, { reason: "not_woken", heal: "wake", woke: true, run_id: runs[0]!.id, agent: "taller-tienda", rule: "ready-taller" });
  assert.deepEqual((await eventsOf(step, "wake.queued")).filter((e) => e.run_id === runs[0]!.id).map((e) => [e.from_event, e.source]), [["loop", "watchdog"]]);
  // The watchdog first, then a pass of the loop: still one run.
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.deepEqual(pass.queued.filter((q) => q.taskKey === step), []);
  assert.equal((await runsOf(step)).length, 1, "the loop added no second run");
  // The next passes add nothing: its run waits in the queue, then starts.
  s = await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 61_000), ON);
  assert.equal((await runsOf(step)).length, 1);
  assert.equal(s.cards, 0);
  await drain();
  assert.equal(spawned.length, 1, JSON.stringify(await runsOf(step)));
  assert.equal(spawned[0]!.cwd, worktreePathFor(wtRoot, "tienda", ini), "in its initiative's folder");
  assert.equal((await raw.query(`select count(*)::int as n from questions`)).rows[0].n, 0, "nothing was asked of the owner");
});

// A Ready code step the product owner holds and already ran on before it became Ready: the turn names the product
// owner, the loop hands it to the builder. Whoever asks first, the step has one queued run, the builder's.
async function poScopedStep(title: string): Promise<string> {
  const step = ((await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, ctx)) as Json).key as string;
  await loopSettled();
  await raw.query(`delete from agent_runs`);
  await raw.query(`update tasks set status_changed_at = now() - interval '1 minute', owner_agent = (select id from agents where slug = 'po-tienda') where key = $1`, [step]);
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, task_key, work_key, trigger, queued_at, started_at, ended_at)
     select id, project_id, 'product-owner', 'ok', $1, 'task:' || $1, 'event', now() - interval '10 minutes', now() - interval '10 minutes', now() - interval '9 minutes' from agents where slug = 'po-tienda'`,
    [step],
  );
  return step;
}
const queuedOn = async (key: string) => (await raw.query(`select a.slug from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1 and r.status = 'queued' order by r.queued_at`, [key])).rows.map((r) => r.slug as string);

test("PLA-350: one queued run per Ready step, the watchdog first and then the loop", async () => {
  const step = await poScopedStep("Paso del PO, vigía primero");
  const t0 = Date.now();
  await sweepTurns(db, new Date(t0), ON);
  await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 1_000), ON);
  assert.deepEqual(await queuedOn(step), ["taller-tienda"], "the watchdog queued the run the loop wants, for the loop's seat");
  const [healed] = await eventsOf(step, "turn.healed");
  assert.deepEqual([healed?.heal, healed?.woke, healed?.agent, healed?.rule], ["wake", true, "taller-tienda", "po-scoped-code"]);
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.deepEqual(pass.queued.filter((q) => q.taskKey === step), []);
  assert.deepEqual(await queuedOn(step), ["taller-tienda"], "one run, not two");
});

test("PLA-350: one queued run per Ready step, the loop first and then the watchdog", async () => {
  const step = await poScopedStep("Paso del PO, ciclo primero");
  const t0 = Date.now();
  await sweepTurns(db, new Date(t0), ON);
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.deepEqual(pass.queued.filter((q) => q.taskKey === step).map((q) => [q.agent, q.rule]), [["taller-tienda", "po-scoped-code"]]);
  const s = await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 1_000), ON);
  assert.deepEqual([s.healed, s.cards], [0, 0]);
  assert.deepEqual(await queuedOn(step), ["taller-tienda"], "the watchdog added nothing");
  assert.deepEqual(await eventsOf(step, "turn.healed"), []);
});

test("PLA-350: a run another path queued for another seat: the loop's want for the Ready step waits, and the watchdog adds nothing", async () => {
  const step = await poScopedStep("Paso con otra corrida en cola");
  const { agents: agentsT } = await import("../src/db/schema.js");
  const po = (await sqlDb().select().from(agentsT).where(eq(agentsT.slug, "po-tienda")))[0]!;
  const other = await enqueueWake(db, { agent: po, project: project(), taskKey: step, reason: "queued by another path", trigger: "event" });
  assert.equal(other.kind, "queued", JSON.stringify(other));
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.deepEqual(pass.queued.filter((q) => q.taskKey === step), [], "no second queued run for the step");
  const t0 = Date.now();
  await sweepTurns(db, new Date(t0), ON);
  await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 1_000), ON);
  assert.deepEqual(await queuedOn(step), ["po-tienda"]);
});

test("PLA-350: a test ticket, which the loop wants no run on, is never queued by the watchdog", async () => {
  const step = ((await writes.createTask(db, { project: "tienda", title: "[PRUEBA] Paso de prueba", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, ctx)) as Json).key as string;
  await loopSettled();
  await raw.query(`delete from agent_runs`);
  await raw.query(`update tasks set status_changed_at = now() - interval '10 minutes' where key = $1`, [step]);
  const t0 = Date.now();
  await sweepTurns(db, new Date(t0), ON);
  await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 1_000), ON);
  assert.deepEqual(await runsOf(step), []);
});

test("PLA-350 #1: a Ready step that had its run since it became Ready is not queued by the watchdog (its card is the owner's, as before)", async () => {
  const ini = ((await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Cuenta", scope: "PRD", summary: "s", next_action: "na" } as never, ctx)) as Json).key as string;
  await raw.query(`update tasks set status = 'Active' where key = $1`, [ini]);
  const step = ((await writes.createTask(db, { project: "tienda", title: "Paso dos", scope: "s", checks: ["c"], status: "Ready", parent_key: ini, phase: 1, work_type: "code" } as never, ctx)) as Json).key as string;
  await loopSettled();
  await raw.query(`update tasks set status_changed_at = now() - interval '30 minutes' where key = $1`, [step]);
  // Its two runs crashed since: the loop gave up on it.
  await raw.query(`delete from agent_runs`);
  for (const ago of [20, 10])
    await raw.query(
      `insert into agent_runs (agent_id, project_id, role, status, summary, task_key, work_key, trigger, queued_at, started_at, ended_at, stop_reason)
       select id, project_id, 'taller', 'fail', 'fail: crash', $1, 'task:' || $1, 'event', now() - make_interval(mins => $2), now() - make_interval(mins => $2), now() - make_interval(mins => $2 - 1), 'crash' from agents where slug = 'taller-tienda'`,
      [step, ago],
    );
  const before = (await runsOf(step)).length;
  assert.equal(before, 2);
  const t0 = Date.now();
  await sweepTurns(db, new Date(t0), ON);
  await sweepTurns(db, new Date(t0 + NOBODY_GRACE_MS + 1_000), ON);
  assert.equal((await runsOf(step)).length, before, "no run queued by the watchdog");
  assert.ok((await eventsOf(step, "turn.healed")).every((e) => e.woke === false));
});

test("PLA-350 #2: the early skeleton's run that fails at its start is queued again after seconds, and starts when the cause is gone", async () => {
  const idea = await ideaWithSkeleton("TND-IDEA1");
  state.broken = true;
  const before = Date.now();
  await drain();
  let runs = await runsOf(idea.key);
  assert.deepEqual(runs.map((r) => [r.status, r.summary?.replace(/^queued.*/, "queued")]), [["fail", "fail: worktree add"], ["queued", "queued"]], "the failure and its retry");
  assert.equal(runs[1]!.reason, EARLY_REASON(idea.key, idea.branch), "the same order, word for word");
  const wait = new Date(runs[1]!.not_before).getTime() - before;
  assert.ok(wait >= MACHINE_START_BACKOFF_MS[0]! - 1_000 && wait <= MACHINE_START_BACKOFF_MS[0]! + 10_000, `the first wait, ${wait} ms`);
  assert.deepEqual((await eventsOf(idea.key, START_FAILED_EVENT)).map((e) => [e.attempt, e.retry, e.retry_in_ms]), [[1, true, MACHINE_START_BACKOFF_MS[0]]]);
  assert.deepEqual((await eventsOf(idea.key, SKELETON_RETRY_EVENT)).map((e) => [e.run_id, e.attempt]), [[runs[1]!.id, 1]]);
  assert.equal(await skeletonFailedOf(db, await taskOf(idea.key)), null, "nothing to tell the owner while it is being tried");
  // Not before its wait.
  await drain();
  assert.equal((await runsOf(idea.key)).length, 2);
  assert.equal(spawned.length, 0);
  // The cause is gone: the retry starts the skeleton, in the idea's folder.
  state.broken = false;
  await drain(later());
  runs = await runsOf(idea.key);
  assert.deepEqual(runs.map((r) => r.status), ["fail", "running"]);
  assert.equal(spawned[0]!.cwd, worktreePathFor(wtRoot, "tienda", idea.key));
});

test("PLA-350 #2 #3: the tries run out: nothing more is queued, and the idea says why in plain Spanish until a skeleton run starts", async () => {
  setLanguage("es");
  const idea = await ideaWithSkeleton("TND-IDEA2");
  state.broken = true;
  await drain();
  for (let i = 0; i < MACHINE_START_RETRIES; i++) await drain(later());
  assert.deepEqual((await runsOf(idea.key)).map((r) => r.status), ["fail", "fail", "fail", "fail"], "one start and three retries, as a step's");
  assert.deepEqual((await eventsOf(idea.key, START_FAILED_EVENT)).map((e) => [e.attempt, e.retry]), [[1, true], [2, true], [3, true], [4, false]]);
  assert.equal((await eventsOf(idea.key, SKELETON_RETRY_EVENT)).length, MACHINE_START_RETRIES);
  await drain(later());
  assert.equal((await runsOf(idea.key)).length, 4, "no fifth run by itself");

  // What the idea's read carries, and the words the screen draws from it.
  const t = await taskOf(idea.key);
  const failed = await skeletonFailedOf(db, t);
  assert.deepEqual({ summary: failed?.summary, tries: failed?.tries }, { summary: "fail: worktree add", tries: 4 });
  const line = aheadFailedLine({ skeleton_failed: failed, status: "Open", promoted_to: null });
  assert.equal(line, "No se pudo adelantar el primer paso: no pudo crear la carpeta de trabajo. Plania lo intentó 4 veces y ya no lo intenta más. No se pierde nada: el equipo lo construye cuando digas «Constrúyelo».");
  // Plain words for the owner: no key, no branch, none of the machine's words.
  assert.doesNotMatch(line!, /TND-|plania\/|worktree|sandbox|gate|fail:|esqueleto/i);
  // A failure with no words of its own still says something plain; one try says no count.
  assert.equal(aheadFailedLine({ skeleton_failed: { summary: "fail: something new", tries: 1, at: "" }, status: "Open", promoted_to: null }), "No se pudo adelantar el primer paso: algo falló mientras preparaba el trabajo. No se pierde nada: el equipo lo construye cuando digas «Constrúyelo».");
  // Nothing on an idea that is already being built, or closed.
  assert.equal(aheadFailedLine({ skeleton_failed: failed, status: "Open", promoted_to: "TND-I1" }), null);
  assert.equal(aheadFailedLine({ skeleton_failed: null, status: "Open", promoted_to: null }), null);
  assert.equal(await skeletonFailedOf(db, { ...t, promotedTo: "TND-I1" }), null);
  // The screen draws it on the idea's sheet, and the machine's own retry event stays out of the history.
  const src = readFileSync(path.resolve(import.meta.dirname, "../ui/src/components/corriente/ficha-mesa-llegando.tsx"), "utf8");
  assert.match(src, /aheadFailedLine\(props\.d\)/);
  assert.ok(HISTORIA_HIDDEN.has(SKELETON_RETRY_EVENT));

  // A skeleton run that starts later (the cause gone) takes the line away.
  state.broken = false;
  const again = await enqueueWake(db, { agent: await agentOf("taller-tienda"), project: project(), taskKey: idea.key, reason: EARLY_REASON(idea.key, idea.branch), trigger: "owner" });
  assert.equal(again.kind, "queued");
  await drain();
  assert.equal(spawned.length, 1);
  assert.equal(await skeletonFailedOf(db, t), null);
});

test("PLA-350 #2: once the idea is an initiative its skeleton is step 1's: a failed start of the early run is not queued again", async () => {
  const idea = await ideaWithSkeleton("TND-IDEA3");
  await raw.query(`update tasks set promoted_to = 'TND-I9' where key = $1`, [idea.key]);
  state.broken = true;
  await drain();
  assert.deepEqual((await runsOf(idea.key)).map((r) => r.status), ["fail"]);
  assert.deepEqual(await eventsOf(idea.key, SKELETON_RETRY_EVENT), []);
});
