// PLA-I92-5 (guided test 7): resuming a project puts the owner's new request first and does not walk old ideas forward.
//   1. after a resume queues stale wakes, a new owner request's wake is admitted first;
//   2. a resume collapses duplicates, delays the rest, drops none (one stale wake per seat and initiative goes first);
//   3. no early skeleton starts for an idea the owner has not touched since the pause, and its wake waits behind.
// The pure rules (settleResume in src/runner/loop/model.ts) first, then the same against a throwaway Postgres database.
// Every outside call is injected: no claude, no usage probe, no git.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { desired, RESUME_GRACE_MS, UNTOUCHED_IDEA_DELAY_MS, type LoopState, type LQuestion, type LRun, type LTask } from "../src/runner/loop/model.js";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";
// PLA-I92-5: set up before the first test() so the database tests register under --test-force-exit.
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { agentRuns, agents, docs, events, planReadings, projects, questions, runnerSettings, tasks } = await import("../src/db/schema.js");
const { loopPass, loopSettled } = await import("../src/runner/loop/act.js");
const { createPoIdea } = await import("../src/api/company-pedidos.js");
const { deliverStage } = await import("../src/mcp/stage-docs.js");
const runner = await import("../src/runner/runner.js");

// ---- the pure rules

const PAUSED = 1_000;
const RESUMED = 5_000;
function base(): LoopState {
  return {
    companyPaused: false,
    projects: [{ id: "p", slug: "p", paused: false, level: 0, resumedAt: RESUMED, pausedAt: PAUSED }],
    agents: [
      { id: "po", slug: "po-p", role: "product-owner", projectId: "p", paused: false },
      { id: "taller", slug: "taller", role: "taller", projectId: "p", paused: false },
      { id: "research", slug: "research", role: "research", projectId: null, paused: false },
    ],
    tasks: [],
    runs: [],
    questions: [],
    ownerMessage: null,
  };
}
const ticket = (key: string, over: Partial<LTask> = {}): LTask => ({
  id: key,
  key,
  projectId: "p",
  kind: "ticket",
  status: "Blocked",
  owner: null,
  workType: "code",
  prueba: false,
  blocked: false,
  leaseLive: false,
  personOwned: false,
  parentHeld: false,
  parentStarted: null,
  statusAt: 100,
  handedBackBy: null,
  heldByEndedRun: null,
  ciRedAt: null,
  reviewAt: null,
  ...over,
});
const idea = (key: string, over: Partial<LTask> = {}): LTask => ({ ...ticket(key), kind: "idea", status: "Open", stage: "research", stageAt: 200, workType: null, ...over });
const answered = (key: string, at: number): LQuestion => ({ id: `q-${key}`, projectId: "p", taskKey: key, askedBy: "po", humanOnly: false, state: "answered", askedAt: at - 10, answeredAt: at });
const run = (over: Partial<LRun>): LRun => ({ id: "r", agentId: "po", projectId: "p", taskKey: null, workKey: "general", status: "queued", trigger: "event", lane: "work", queuedAt: RESUMED, ...over });
// The PO's general «project resumed» run is wanted beside these when it has no other work; it is not under test here.
const work = (s: LoopState) => desired(s).filter((w) => w.rule !== "project-resumed");
const rules = (s: LoopState) => work(s).map((w) => `${w.rule}:${w.agentId}:${w.taskKey ?? "-"}`).sort();

test("PLA-I92-5 #2: a resume collapses duplicates, delays the rest, drops none: per seat and initiative the newest goes first", () => {
  const s = base();
  // Three answers before the pause on two steps of I1 and one of I2, and one after the resume on a third step of I1.
  s.tasks = [ticket("A-1", { parentKey: "I1" }), ticket("A-2", { parentKey: "I1" }), ticket("B-1", { parentKey: "I2" }), ticket("A-3", { parentKey: "I1" })];
  s.questions = [answered("A-1", 300), answered("A-2", 400), answered("B-1", 350), answered("A-3", RESUMED + 10)];
  const wants = work(s);
  const at = (k: string) => wants.find((w) => w.taskKey === k)!.notBefore;
  assert.deepEqual(wants.map((w) => `${w.taskKey}:${w.stale ? "stale" : "new"}`).sort(), ["A-1:stale", "A-2:stale", "A-3:new", "B-1:stale"], "no answer is dropped");
  assert.equal(at("A-2"), RESUMED + RESUME_GRACE_MS, "the newest of I1 goes first");
  assert.equal(at("A-1"), RESUMED + 2 * RESUME_GRACE_MS, "the older one of I1 waits behind it");
  assert.equal(at("B-1"), RESUMED + RESUME_GRACE_MS, "I2 has its own turn");
  assert.equal(at("A-3"), undefined, "what happened after the resume does not wait");

  // A run of the PO on A-2 since the resume answers A-2 only; A-1's answer is still wanted, behind it.
  s.questions = s.questions.filter((q) => q.taskKey !== "A-3");
  s.runs = [run({ id: "r1", taskKey: "A-2", workKey: "task:A-2", status: "ok", queuedAt: RESUMED + 1 })];
  assert.deepEqual(rules(s), ["answer-waiting:po:A-1", "answer-waiting:po:B-1"]);
  assert.equal(work(s).find((w) => w.taskKey === "A-1")!.notBefore, RESUMED + 2 * RESUME_GRACE_MS);
  // A run from before the resume answers only its own question (A-2); the group keeps the next one.
  s.runs = [run({ id: "r1", taskKey: "A-2", workKey: "task:A-2", status: "ok", queuedAt: RESUMED - 1 })];
  assert.deepEqual(rules(s), ["answer-waiting:po:A-1", "answer-waiting:po:B-1"]);
  // One still queued on A-1 stays met; nothing on another ticket is dropped beside it.
  s.runs = [run({ id: "r1", taskKey: "A-1", workKey: "task:A-1", status: "queued", queuedAt: RESUMED + 1 })];
  assert.deepEqual(rules(s), ["answer-waiting:po:A-1", "answer-waiting:po:A-2", "answer-waiting:po:B-1"]);
});

test("PLA-I92-5 #2: without a pause (or still paused) nothing is collapsed; Ready work is delayed, never dropped", () => {
  const s = base();
  s.tasks = [ticket("A-1", { parentKey: "I1" }), ticket("A-2", { parentKey: "I1" })];
  s.questions = [answered("A-1", 300), answered("A-2", 400)];
  s.projects[0]!.pausedAt = null;
  assert.deepEqual(rules(s), ["answer-waiting:po:A-1", "answer-waiting:po:A-2"]);
  assert.ok(work(s).every((w) => !w.stale));
  // Paused again after the resume: nothing is wanted at all, as before.
  s.projects[0]!.pausedAt = RESUMED + 100;
  s.projects[0]!.paused = true;
  assert.deepEqual(rules(s), []);
  // Two Ready steps of one initiative from before the pause: both still wanted (a Ready step must stay someone's turn).
  const t = base();
  t.questions = [];
  t.tasks = [ticket("A-1", { status: "Ready", parentKey: "I1" }), ticket("A-2", { status: "Ready", parentKey: "I1" })];
  const w = work(t);
  assert.deepEqual(w.map((x) => `${x.rule}:${x.taskKey}:${x.stale}`).sort(), ["ready-taller:A-1:true", "ready-taller:A-2:true"]);
});

test("PLA-I92-5 #1 (rule): the owner's own request is wanted as his; a stale one from before the pause is not", () => {
  const s = base();
  s.tasks = [
    idea("NEW", { stage: "idea", origin: "owner", owner: "po", statusAt: RESUMED + 60_000, stageAt: RESUMED + 60_000 }),
    ticket("ORD", { status: "Ready", origin: "owner", owner: "po", workType: "ops", statusAt: RESUMED + 60_000 }),
    idea("OLD", { stage: "planning", owner: "po", statusAt: 50, stageAt: 300, buildAskedAt: 400 }),
  ];
  const by = new Map(desired(s).map((w) => [w.taskKey, w]));
  assert.equal(by.get("NEW")!.owner, true);
  assert.equal(by.get("ORD")!.owner, true);
  assert.equal(by.get("OLD")!.rule, "build-asked");
  assert.equal(by.get("OLD")!.owner, undefined, "an old «Constrúyelo» waits with the rest of the resume");
  assert.equal(by.get("OLD")!.stale, true);
});

test("PLA-I92-5 #3 (rule): an old idea the owner has not touched since the pause waits behind the owner's work, never dropped", () => {
  const s = base();
  s.tasks = [idea("OLD", { statusAt: 50, stageAt: 300 })];
  assert.deepEqual(rules(s), ["idea-stage:research:OLD"], "untouched since the pause: still wanted");
  assert.equal(work(s)[0]!.notBefore, RESUMED + UNTOUCHED_IDEA_DELAY_MS, "it waits behind the owner's work");
  // PLA-I92-5 (review): its creation time decides, as in stage-docs, not when its status last moved.
  s.tasks = [idea("OLD", { createdAt: 50, statusAt: PAUSED + 10, stageAt: 300 })];
  assert.equal(work(s)[0]!.notBefore, RESUMED + UNTOUCHED_IDEA_DELAY_MS);
  s.tasks = [idea("OLD", { statusAt: 50, stageAt: 300, ownerTouchedAt: RESUMED + 5 })];
  assert.deepEqual(rules(s), ["idea-stage:research:OLD"], "the owner looked at it after the pause: it goes on");
  assert.equal(work(s)[0]!.notBefore, RESUMED + RESUME_GRACE_MS);
  s.tasks = [idea("NEW", { statusAt: PAUSED + 10, stageAt: PAUSED + 10 })];
  assert.deepEqual(rules(s), ["idea-stage:research:NEW"], "an idea made after the pause is not old");
});

// ---- against Postgres


type Json = Record<string, any>;
let raw: TestDb;
let pid: string;
let dbi: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const db = () => dbi;
const A: Record<string, string> = {};
const ON = { PLANIA_LOOP: "on", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv;
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const AGENTS = [
  ["i925-po", "product-owner"],
  ["i925-taller", "taller"],
  ["i925-research", "research"],
] as const;

before(async () => {
  raw = await resetTestDb();
  ({ db: dbi, close: closeDb } = makeDb());
  pid = (await raw.query(`select id from projects where slug = 'zigzag'`)).rows[0].id;
});
after(async () => {
  await runner.waitForAllRuns();
  await loopSettled();
  await closeDb?.();
  await raw?.end();
});

beforeEach(async () => {
  await loopSettled();
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (id <> $1)`, [pid]);
  await raw.query(`delete from domain_events`);
  await raw.query(`delete from events where project_id = $1`, [pid]);
  await raw.query(`delete from questions where project_id = $1`, [pid]);
  await raw.query(`delete from run_locks`);
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from tasks where project_id = $1`, [pid]);
  await raw.query(`delete from agents where slug in ($1, $2, $3)`, AGENTS.map((a) => a[0]));
  await raw.query(`update agents set adapter = 'none' where adapter = 'claude_code'`);
  for (const [slug, role] of AGENTS) {
    const [a] = await sqlDb()
      .insert(agents)
      .values({ slug, name: slug, role, kind: "coder", adapter: "claude_code", projectId: pid, roleTemplate: role } as never)
      .returning();
    A[slug] = a!.id;
  }
  // Paused an hour ago, resumed a minute ago.
  await event("project.runs_paused", { createdAt: minutesAgo(60) });
  await event("project.runs_resumed", { createdAt: minutesAgo(1) });
});

let seq = 0;
type Task = typeof tasks.$inferSelect;
const task = async (fields: Json): Promise<Task> => {
  seq += 1;
  const [t] = await sqlDb()
    .insert(tasks)
    .values({ projectId: pid, kind: "ticket", key: `ZIG-R${seq}`, title: `Paso ${seq}`, status: "Blocked", workType: "code", statusChangedAt: minutesAgo(120), createdAt: minutesAgo(120), ...fields } as never)
    .returning();
  return t!;
};
const event = (type: string, fields: Json = {}) =>
  sqlDb()
    .insert(events)
    .values({ projectId: pid, taskId: null, taskKey: null, type, actor: { agent: "test", session_id: "i92-5" }, payload: {}, ...fields } as never);
// An answer the owner gave before the pause, to a question the PO asked.
const answeredBeforePause = (t: Task) =>
  sqlDb()
    .insert(questions)
    .values({ projectId: pid, taskId: t.id, question: "¿A o B?", askedBy: { agent: "i925-po", session_id: "x" }, askedAt: minutesAgo(100), answer: "A", answeredAt: minutesAgo(90) } as never);
const queued = async () => {
  const slug = new Map(Object.entries(A).map(([s, id]) => [id, s]));
  return (await sqlDb().select().from(agentRuns).where(eq(agentRuns.status, "queued"))).map((r) => ({ who: `${slug.get(r.agentId)}:${r.taskKey ?? "-"}`, trigger: r.trigger, notBefore: r.notBefore }));
};

test("PLA-I92-5 #2: the loop queues every stale wake on resume, one per seat and initiative first, the rest behind", async () => {
  const i1 = await task({ kind: "initiative", key: "ZIG-I71", title: "Vieja 1", status: "Active" });
  const i2 = await task({ kind: "initiative", key: "ZIG-I72", title: "Vieja 2", status: "Active" });
  for (const parent of [i1, i1, i1, i2, i2]) await answeredBeforePause(await task({ parentId: parent.id }));
  // An old idea at Research the owner has not looked at since the pause.
  await task({ kind: "idea", key: "ZIG-IDEA70", title: "Idea vieja", status: "Open", stage: "research" });
  const out = await loopPass(db(), new Date(), { env: ON, source: "test" });
  // Five answers on two initiatives, none dropped, and the old idea's stage (the PO already has work there, so no
  // general «project resumed» run).
  assert.deepEqual(out.queued.map((q) => q.rule).sort(), ["answer-waiting", "answer-waiting", "answer-waiting", "answer-waiting", "answer-waiting", "idea-stage"], JSON.stringify(out.queued));
  const runs = await queued();
  assert.equal(runs.length, 6, JSON.stringify(runs));
  for (const r of runs) {
    assert.equal(r.trigger, "event");
    assert.ok(r.notBefore && r.notBefore.getTime() > Date.now(), "a resume's leftover waits a little");
  }
  const waits = runs.filter((r) => r.who.startsWith("i925-po")).map((r) => r.notBefore!.getTime()).sort((a, b) => a - b);
  assert.ok(waits[2]! > waits[1]!, "two go first (one per initiative), the rest wait behind them");
  const old = runs.find((r) => r.who.startsWith("i925-research"))!;
  assert.ok(old.notBefore!.getTime() > waits[waits.length - 1]!, "the old idea waits behind everything else");
  // A second pass queues nothing more.
  assert.deepEqual((await loopPass(db(), new Date(), { env: ON, source: "test" })).queued, []);
});

test("PLA-I92-5 #1: after a resume queues stale wakes, the owner's new request is admitted first", async () => {
  await raw.query(`insert into goals (project_id, title) values ($1, 'Una meta')`, [pid]);
  const i1 = await task({ kind: "initiative", key: "ZIG-I73", title: "Vieja", status: "Active" });
  for (let n = 0; n < 3; n++) await answeredBeforePause(await task({ parentId: (await task({ kind: "initiative", key: `ZIG-I8${n}`, title: "x", status: "Active" })).id }));
  await answeredBeforePause(await task({ parentId: i1.id }));
  await loopPass(db(), new Date(), { env: ON, source: "test" });
  const before = (await queued()).filter((r) => r.trigger === "event");
  assert.ok(before.length >= 3, JSON.stringify(before));

  // A minute later the owner asks for something new.
  const [po] = await sqlDb().select().from(agents).where(eq(agents.id, A["i925-po"]!));
  const made = await createPoIdea(db(), "zigzag", po!, "Quiero un botón para compartir");
  assert.equal(made.wake, "queued");
  const mine = (await queued()).find((r) => r.who === `i925-po:${made.key}`);
  assert.equal(mine?.trigger, "owner");

  // Admission after the short wait: the PO takes one run at a time, and it is the owner's.
  const scratch = mkdtempSync(path.join(tmpdir(), "plania-i92-5-"));
  const repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await sqlDb()
    .update(projects)
    .set({ settings: sql`${projects.settings} || ${JSON.stringify({ local: { repo_path: repo } })}::jsonb` } as never)
    .where(eq(projects.id, pid));
  await sqlDb().update(runnerSettings).set({ maxConcurrent: 10, cooldownMinutes: 0, maxStartsPerMinute: 100 } as never);
  await raw.query(`delete from docs where project_id = $1 and title = 'Prompt: Product owner'`, [pid]);
  await sqlDb()
    .insert(docs)
    .values({ projectId: pid, title: "Prompt: Product owner", markdown: "# Prompt: Product owner", actor: { agent: "test", session_id: "s" } } as never);
  await raw.query(`delete from plan_readings`);
  const later = new Date(Date.now() + RESUME_GRACE_MS + 60_000);
  await sqlDb()
    .insert(planReadings)
    .values({ at: later, source: "stream", status: "allowed", fiveHourPct: 10, fiveHourResetsAt: new Date(Date.now() + 3 * 3_600_000) } as never);
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const deps = {
    env: { ...ON, HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "zigzag", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_WORKER_ID: "test:main", PLANIA_WORKER_MAX_RUNS: "50" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "worktrees"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async () => ({ code: 0, stdout: "", stderr: "" }),
    spawn: () => {
      const c = Object.assign(new EventEmitter(), { pid: 91_001, stdout: new PassThrough(), stderr: new PassThrough() });
      setImmediate(() => {
        c.stdout.end();
        c.emit("exit", 0, null);
      });
      return c;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
  };
  const out = await runner.admit(db(), later, deps as never);
  await runner.waitForAllRuns();
  const started = await sqlDb().select().from(agentRuns).where(sql`${agentRuns.startedAt} is not null and ${agentRuns.agentId} = ${A["i925-po"]!}::uuid`);
  assert.deepEqual(started.map((r) => r.taskKey), [made.key], JSON.stringify([...out.outcomes]));
  const held = [...out.outcomes.values()].filter((o) => o.kind === "held");
  assert.ok(held.length >= 3, "the resume's leftovers wait behind it");
});

test("PLA-I92-5 #3: no early skeleton for an old idea the owner has not touched since the pause; one he touched gets it", async () => {
  const ctx = { actor: { agent: "i925-po", session_id: "i92-5", machine: "test" } } as never;
  const planData = {
    steps: [
      { title: "El esqueleto del catálogo", done_when: "Las tablas del catálogo existen y las pantallas vacías abren sin error", try_it: "Abre el panel y la ruta del catálogo y mira las pantallas vacías", se_ve: false, esqueleto: true, effort: "high" },
      { title: "La novia hojea el catálogo", done_when: "La novia ve la revista con fotos grandes desde el enlace de su cita", try_it: "Abre el enlace de una cita de prueba y recorre la revista", se_ve: false, depends_on: [0], files: ["src/app/catalogo/**"] },
    ],
    risks: ["Las fotos pueden pesar"],
  };
  const old = await task({ kind: "idea", key: "ZIG-IDEA80", title: "Vieja", status: "Open", stage: "planning" });
  const r1 = (await deliverStage(db(), { project: "zigzag", key: old.key, stage: "planning", data: planData } as never, ctx)) as Json;
  assert.equal(r1.early_skeleton, undefined, JSON.stringify(r1));
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs where task_key = $1`, [old.key])).rows[0].n, 0);

  // The owner opened it after the resume (Visto): the next delivery starts the skeleton.
  await event("pedido.visto", { taskId: old.id, taskKey: old.key, actor: { agent: "owner", session_id: "web", machine: "screen" } });
  const r2 = (await deliverStage(db(), { project: "zigzag", key: old.key, stage: "planning", data: planData } as never, ctx)) as Json;
  assert.ok(r2.early_skeleton, JSON.stringify(r2));

  // An idea made after the pause is not old.
  const fresh = await task({ kind: "idea", key: "ZIG-IDEA81", title: "Nueva", status: "Open", stage: "planning", createdAt: minutesAgo(5) });
  const r3 = (await deliverStage(db(), { project: "zigzag", key: fresh.key, stage: "planning", data: planData } as never, ctx)) as Json;
  assert.ok(r3.early_skeleton, JSON.stringify(r3));
});
