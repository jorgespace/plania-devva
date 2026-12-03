// PLA-I3-5: the loop takes the wakes. Against a real (throwaway, t_*) store, with the event-to-wake table gone:
//   - every case of docs/loop.md's table (rules 1-19) gets the right run from one loop pass, and nothing else;
//   - a write whose event never reached anything (the rows written straight, no writeTx) still gets its run within one
//     pass; a crashed run comes back on the next pass; the run.wanted domain event is in the queued run's write;
//   - a write through writeTx nudges a pass; with PLANIA_LOOP_WAIT (tests) the run is queued before the write returns,
//     without it (the service, PLA-I3-20) the write returns first and writers share one pending pass;
//   - PLANIA_LOOP shadow and off, and wakes off, queue nothing;
//   - admission starts a run the loop queued;
//   - fencing: a session whose lease was lost and taken over is refused (CLAIM_FENCED); every other writer is not.
// Every outside call is injected: no claude, no usage probe, no git.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, beforeEach, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { loopPass } = await import("../src/runner/loop/act.js");
const { loopMode } = await import("../src/runner/loop/model.js");
const { runSession } = await import("../src/runner/run-session.js");
const writes = await import("../src/mcp/writes.js");
const runner = await import("../src/runner/runner.js");

type Json = Record<string, any>;
let store: TestStore;
let pid: string;
const A: Record<string, string> = {};
const db = () => makeDb().db;
const ON = { PLANIA_LOOP: "on", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv;
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

const AGENTS = [
  ["loop-po", "product-owner"],
  ["loop-taller", "taller"],
  ["loop-research", "research"],
  ["loop-artist", "artist"],
  ["asistente", "asistente"],
] as const;

before(async () => {
  store = await resetTestStore();
  pid = await store.projectId("zigzag");
});

beforeEach(async () => {
  await store.fix(async (uow) => {
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false });
    for (const p of await uow.find("projects")) await uow.update("projects", { id: p.id }, { runsPaused: p.id !== pid });
    for (const t of await uow.find("domainEvents", {})) await uow.delete("domainEvents", { seq: t.seq });
    for (const e of await uow.find("events", { projectId: pid })) await uow.delete("events", { id: e.id });
    for (const q of await uow.find("questions", { projectId: pid })) await uow.delete("questions", { id: q.id });
    await uow.delete("runLocks", {});
    for (const r of await uow.find("agentRuns", {})) await uow.delete("agentRuns", { id: r.id });
    for (const t of await uow.find("tasks", { projectId: pid })) await uow.delete("tasks", { id: t.id });
    // Only this file's runner agents exist, so every want is one of the rules under test.
    for (const a of await uow.find("agents", { adapter: "claude_code" })) await uow.delete("agents", { id: a.id });
    for (const [slug, role] of AGENTS) {
      A[slug] = (await uow.insert("agents", { slug, name: slug, role, kind: "coder", adapter: "claude_code", projectId: role === "asistente" ? null : pid, roleTemplate: role })).id;
    }
  });
});

let seq = 0;
const ticket = (fields: Json = {}) =>
  store.fix(async (uow) => {
    seq += 1;
    return uow.insert("tasks", { projectId: pid, kind: "ticket", key: `ZIG-O${seq}`, title: `Ticket ${seq}`, status: "Ready", workType: "code", statusChangedAt: minutesAgo(1), ...fields } as never);
  });
const idea = (fields: Json = {}) =>
  store.fix(async (uow) => {
    seq += 1;
    return uow.insert("tasks", { projectId: pid, kind: "idea", key: `ZIG-IDEA${seq}`, title: `Idea ${seq}`, status: "Open", stage: "idea", ...fields } as never);
  });
const event = (type: string, fields: Json = {}) => store.fix((uow) => uow.insert("events", { projectId: pid, taskId: null, taskKey: null, type, actor: { agent: "test", session_id: "loop-on" }, payload: {}, ...fields } as never));
const endedRun = (slug: string, key: string | null, fields: Json = {}) =>
  store.fix((uow) =>
    uow.insert("agentRuns", { agentId: A[slug]!, projectId: pid, taskKey: key, workKey: key ? `task:${key}` : "general", role: AGENTS.find((x) => x[0] === slug)![1], status: "ok", trigger: "event", queuedAt: minutesAgo(10), startedAt: minutesAgo(10), endedAt: minutesAgo(9), ...fields } as never),
  );
// One pass; the runs it queued as agent:key:rule.
const pass = async (env = ON) => (await loopPass(db(), new Date(), { env, source: "test" })).queued.map((q) => `${q.agent}:${q.taskKey ?? "-"}:${q.rule}`).sort();
const queuedRuns = async () => {
  const slug = new Map(Object.entries(A).map(([s, id]) => [id, s]));
  return (await store.find("agentRuns", { status: "queued" })).map((r) => `${slug.get(r.agentId)}:${r.taskKey ?? "-"}`).sort();
};

// ---- docs/loop.md, rule by rule

test("rule 1 ready-taller: an unowned code ticket in Ready gets Taller; [PRUEBA] and a plan not started get nobody", async () => {
  const t = await ticket();
  await ticket({ title: "[PRUEBA] guided step" });
  const ini = await store.fix((uow) => uow.insert("tasks", { projectId: pid, kind: "initiative", key: "ZIG-I9", title: "Plan", status: "Planning" } as never));
  await ticket({ parentId: ini.id });
  assert.deepEqual(await pass(), [`loop-taller:${t.key}:ready-taller`]);
  assert.deepEqual(await queuedRuns(), [`loop-taller:${t.key}`]);
});

test("rule 2 ready-owner: a Ready ticket a PO owns gets that PO", async () => {
  const t = await ticket({ ownerAgent: A["loop-po"], workType: "docs" });
  assert.deepEqual(await pass(), [`loop-po:${t.key}:ready-owner`]);
});

test("rule 3 po-scoped-code: a code ticket the PO already ran on goes to Taller, handed over in the same write", async () => {
  const t = await ticket({ ownerAgent: A["loop-po"], statusChangedAt: minutesAgo(1) });
  await endedRun("loop-po", t.key);
  assert.deepEqual(await pass(), [`loop-taller:${t.key}:po-scoped-code`]);
  assert.equal((await store.get("tasks", { id: t.id }))!.ownerAgent, A["loop-taller"]);
  const assigned = await store.find("events", { taskId: t.id, type: "task.assigned" });
  assert.equal(assigned.length, 1);
  assert.equal((assigned[0]!.payload as Json).to_agent, "loop-taller");
});

test("rule 4 answer-waiting: an answered question wakes whoever asked it; a dismissed one wakes nobody", async () => {
  const t = await ticket({ status: "Blocked" });
  const d = await ticket({ status: "Blocked" });
  await store.fix(async (uow) => {
    await uow.insert("questions", { projectId: pid, taskId: t.id, question: "¿A o B?", askedBy: { agent: "loop-taller", session_id: "x" }, askedAt: minutesAgo(5), answer: "A", answeredAt: minutesAgo(1) });
    await uow.insert("questions", { projectId: pid, taskId: d.id, question: "¿C?", askedBy: { agent: "loop-taller", session_id: "x" }, askedAt: minutesAgo(5), answer: "(descartada por el dueño)", answeredAt: minutesAgo(1) });
  });
  const { DISMISSED_ANSWER } = await import("../src/mcp/questions.js");
  await store.fix((uow) => uow.update("questions", { taskId: d.id }, { answer: DISMISSED_ANSWER }));
  assert.deepEqual(await pass(), [`loop-taller:${t.key}:answer-waiting`]);
});

test("rule 5 pr-feedback: a red CI or a review on a ticket In review gets Taller", async () => {
  const red = await ticket({ status: "In review" });
  const reviewed = await ticket({ status: "In review" });
  await ticket({ status: "In review" });
  await event("pr.ci_failed", { taskId: red.id, taskKey: red.key });
  await event("pr.reviewed", { taskId: reviewed.id, taskKey: reviewed.key });
  assert.deepEqual(await pass(), [`loop-taller:${red.key}:pr-feedback`, `loop-taller:${reviewed.key}:pr-feedback`].sort());
  const reasons = (await store.find("agentRuns", { status: "queued" })).map((r) => `${r.taskKey}:${r.reason}`).sort();
  assert.deepEqual(reasons, [`${red.key}:ci red`, `${reviewed.key}:pr review`].sort());
});

test("rule 6 idea-stage: research, design and planning wake their owners; stage idea only for an owner's idea its PO owns", async () => {
  const r = await idea({ stage: "research" });
  const d = await idea({ stage: "design" });
  const p = await idea({ stage: "planning", ownerAgent: A["loop-po"] });
  const own = await idea({ stage: "idea", origin: "owner", ownerAgent: A["loop-po"] });
  await idea({ stage: "idea" });
  assert.deepEqual(await pass(), [`loop-research:${r.key}:idea-stage`, `loop-artist:${d.key}:idea-stage`, `loop-po:${p.key}:idea-stage`, `loop-po:${own.key}:idea-stage`].sort());
});

test("rule 7 project-resumed: a project's runs resumed wake its PO once; 7b the Artist that owns a Ready request there", async () => {
  await event("project.runs_resumed");
  const req = await ticket({ ownerAgent: A["loop-artist"], origin: "owner", workType: "design" });
  assert.deepEqual(await pass(), [`loop-artist:${req.key}:ready-owner`, "loop-po:-:project-resumed"].sort());
  // Once: the PO's run since answers it.
  await store.fix(async (uow) => {
    for (const x of await uow.find("agentRuns", { status: "queued" })) await uow.update("agentRuns", { id: x.id }, { status: "ok", startedAt: uow.now, endedAt: uow.now });
  });
  assert.deepEqual(await pass(), []);
});

test("rule 8 po-question: a PO's open question, not human-only, wakes Asistente on that ticket; a human-only one does not", async () => {
  const t = await ticket({ status: "Needs owner" });
  const h = await ticket({ status: "Needs owner" });
  await store.fix(async (uow) => {
    await uow.insert("questions", { projectId: pid, taskId: t.id, question: "¿Plazo?", askedBy: { agent: "loop-po", session_id: "y" }, askedAt: minutesAgo(1) });
    await uow.insert("questions", { projectId: pid, taskId: h.id, question: "¿Pagar?", askedBy: { agent: "loop-po", session_id: "y" }, askedAt: minutesAgo(1), humanOnly: true });
  });
  assert.deepEqual(await pass(), [`asistente:${t.key}:po-question`]);
});

test("rule 9 owner-message: the owner's message in the company thread wakes Asistente; a project thread's does not", async () => {
  await event("thread.message", { payload: { thread_kind: "company", author: "owner" } });
  await event("thread.message", { payload: { thread_kind: "project", author: "owner" } });
  assert.deepEqual(await pass(), ["asistente:-:owner-message"]);
});

test("rule 10 (and 1): a landing frees every ticket it blocked, not only the first", async () => {
  const landed = await ticket({ status: "Merged", statusChangedAt: minutesAgo(1) });
  const a = await ticket({ statusChangedAt: minutesAgo(30) });
  const b = await ticket({ statusChangedAt: minutesAgo(30) });
  await store.fix(async (uow) => {
    await uow.insert("taskBlockers", { taskId: a.id, blockerId: landed.id });
    await uow.insert("taskBlockers", { taskId: b.id, blockerId: landed.id });
  });
  // Taller ran on both while they were still blocked: that run does not answer the want the landing started.
  await endedRun("loop-taller", a.key, { queuedAt: minutesAgo(20) });
  assert.deepEqual(await pass(), [`loop-taller:${a.key}:ready-taller`, `loop-taller:${b.key}:ready-taller`].sort());
});

test("rule 11 held-by-ended-run: a ticket held by a run that ended is freed and its agent woken, in one write", async () => {
  const run = await endedRun("loop-taller", null, { taskKey: null, workKey: "general", queuedAt: minutesAgo(10) });
  const t = await ticket({ status: "In progress", statusChangedAt: minutesAgo(5), owner: { agent: "loop-taller", session_id: runSession(run.id) }, claimedAt: minutesAgo(5), leaseUntil: new Date(Date.now() + 20 * 60_000) });
  assert.deepEqual(await pass(), [`loop-taller:${t.key}:held-by-ended-run`]);
  const after = (await store.get("tasks", { id: t.id }))!;
  assert.equal(after.status, "Ready");
  assert.equal(after.owner, null);
  assert.equal((await store.find("events", { taskId: t.id, type: "claim.released" })).length, 1);
  // The queued run meets the want: a second pass changes nothing.
  assert.deepEqual(await pass(), []);
});

test("rule 11 (lease side) and 12: a lease that expired is wanted again; a ticket a run handed back is nobody's", async () => {
  const run = await endedRun("loop-taller", null, { taskKey: null, workKey: "general" });
  const back = await ticket();
  await event("task.status", { taskId: back.id, taskKey: back.key, actor: { agent: "loop-taller", session_id: runSession(run.id) }, payload: { from: "In progress", to: "Ready" } });
  const expired = await ticket();
  await event("task.status", { taskId: expired.id, taskKey: expired.key, actor: { agent: "loop-taller", session_id: runSession(run.id) }, payload: { from: "In progress", to: "Ready" } });
  await event("claim.acquired", { taskId: expired.id, taskKey: expired.key, actor: { agent: "loop-taller", session_id: "run-0000000000000000" }, payload: { from: "Ready" } });
  await event("claim.expired", { taskId: expired.id, taskKey: expired.key, actor: { agent: "plania", session_id: "system" }, payload: { from: "In progress", to: "Ready" } });
  assert.deepEqual(await pass(), [`loop-taller:${expired.key}:ready-taller`]);
});

test("rules 13 and 14: a step is wanted once its initiative is Active, or was built from an idea the owner said «Constrúyelo» to", async () => {
  const active = await store.fix((uow) => uow.insert("tasks", { projectId: pid, kind: "initiative", key: "ZIG-I1", title: "Activa", status: "Active" } as never));
  const built = await store.fix((uow) => uow.insert("tasks", { projectId: pid, kind: "initiative", key: "ZIG-I2", title: "Construida", status: "Planning" } as never));
  const held = await store.fix((uow) => uow.insert("tasks", { projectId: pid, kind: "initiative", key: "ZIG-I3", title: "En espera", status: "On hold" } as never));
  const s1 = await ticket({ parentId: active.id });
  const s2 = await ticket({ parentId: built.id });
  await ticket({ parentId: held.id });
  const i = await idea({ stage: "ready", origin: "owner", promotedTo: "ZIG-I2", status: "Open" });
  await event("pedido.construir", { taskId: i.id, taskKey: i.key });
  assert.deepEqual(await pass(), [`loop-taller:${s1.key}:ready-taller`, `loop-taller:${s2.key}:ready-taller`].sort());
});

test("rule 15: a ticket created Ready, unowned Taller work, by anyone, gets Taller", async () => {
  const t = await ticket({ workType: "ops" });
  assert.deepEqual(await pass(), [`loop-taller:${t.key}:ready-taller`]);
});

test("rules 16 and 17: after a run ends every waiting ticket of the PO and of Taller is wanted, and an owner's «Constrúyelo»", async () => {
  const ran = await ticket({ ownerAgent: A["loop-po"], workType: "docs" });
  const other = await ticket({ ownerAgent: A["loop-po"], workType: "docs" });
  const tal = await ticket({ ownerAgent: A["loop-taller"] });
  const asked = await idea({ stage: "ready", origin: "owner", ownerAgent: A["loop-po"] });
  await event("pedido.construir", { taskId: asked.id, taskKey: asked.key });
  await endedRun("loop-po", ran.key, { queuedAt: minutesAgo(0.5) });
  const out = (await loopPass(db(), new Date(), { env: ON, source: "run.ended" })).queued.map((q) => `${q.agent}:${q.taskKey}:${q.rule}`).sort();
  assert.deepEqual(out, [`loop-po:${other.key}:ready-owner`, `loop-taller:${tal.key}:ready-taller`, `loop-po:${asked.key}:build-asked`].sort());
  assert.match((await store.find("agentRuns", { taskKey: asked.key }))[0]!.reason!, /Constrúyelo/);
});

test("rule 18: a switch that is off wants nothing; Asistente still answers in a paused project", async () => {
  await ticket();
  await event("thread.message", { payload: { thread_kind: "company", author: "owner" } });
  await store.fix((uow) => uow.update("projects", { id: pid }, { runsPaused: true }));
  assert.deepEqual(await pass(), ["asistente:-:owner-message"]);
  await store.fix(async (uow) => {
    for (const x of await uow.find("agentRuns", {})) await uow.delete("agentRuns", { id: x.id });
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: true });
  });
  assert.deepEqual(await pass(), []);
});

test("rule 19: one active run per slot; a run anyone queued (wake_agent, the screen) meets the want and is never ended", async () => {
  const t = await ticket();
  await store.fix((uow) => uow.insert("agentRuns", { agentId: A["loop-taller"]!, projectId: pid, taskKey: t.key, workKey: `task:${t.key}`, role: "taller", status: "queued", trigger: "owner", reason: "wake_agent" }));
  const extra = await ticket({ status: "Done" });
  await store.fix((uow) => uow.insert("agentRuns", { agentId: A["loop-taller"]!, projectId: pid, taskKey: extra.key, workKey: `task:${extra.key}`, role: "taller", status: "queued", trigger: "event", reason: "changes requested" }));
  assert.deepEqual(await pass(), []);
  assert.deepEqual(await queuedRuns(), [`loop-taller:${extra.key}`, `loop-taller:${t.key}`].sort());
});

// ---- Lost events, crashes, the write, the modes

test("a dropped event loses nothing: rows written with no event at all get their run within one pass", async () => {
  // Written straight into the store: no writeTx, no event, no nudge. The old table would never have queued it.
  const t = await ticket({ statusChangedAt: new Date() });
  assert.deepEqual(await queuedRuns(), []);
  const out = await loopPass(db(), new Date(), { env: ON, source: "timer" });
  assert.deepEqual(out.queued.map((q) => q.taskKey), [t.key]);
  assert.deepEqual(await queuedRuns(), [`loop-taller:${t.key}`]);
  // The run and its run.wanted are one write: same run id, same commit.
  const run = (await store.find("agentRuns", { taskKey: t.key }))[0]!;
  const wanted = await store.find("domainEvents", { type: "run.wanted", runId: run.id });
  assert.equal(wanted.length, 1);
  assert.equal((wanted[0]!.payload as Json).rule, "ready-taller");
  const logged = await store.find("events", { type: "wake.queued", taskKey: t.key });
  assert.equal((logged[0]!.payload as Json).from_event, "loop");
  assert.equal((logged[0]!.payload as Json).run_id, run.id);
});

test("a crashed run answers nothing: its want comes back on the next pass, until it crashed twice", async () => {
  const t = await ticket({ statusChangedAt: minutesAgo(5) });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await pass(), [`loop-taller:${t.key}:ready-taller`]);
    await store.fix(async (uow) => {
      const r = (await uow.find("agentRuns", { taskKey: t.key, status: "queued" }))[0]!;
      await uow.update("agentRuns", { id: r.id }, { status: "fail", stopReason: "start_lost", endedAt: uow.now });
    });
  }
  // Twice: the step is the owner's (its card says the run could not start), not queued every minute.
  assert.deepEqual(await pass(), []);
});

test("a write through writeTx nudges a pass: the run is queued before the write returns", async () => {
  const t = await ticket({ status: "Backlog" });
  await writes.setTask(db(), { project: "zigzag", key: t.key, status: "Ready", version: t.version } as never, { actor: { agent: "test", session_id: "loop-on" } });
  assert.deepEqual(await queuedRuns(), [`loop-taller:${t.key}`]);
});

test("PLA-I3-20: on the service a write does not wait for its pass, and writers share one pending pass", async () => {
  const { loopSettled, nudgeLoop } = await import("../src/runner/loop/act.js");
  // Two nudges before the pass starts are one pass.
  const first = nudgeLoop(db(), ["task.created"], ON);
  assert.equal(nudgeLoop(db(), ["task.status"], ON), first);
  await first;
  // A type the plan's wants do not read, or the loop off, asks for no pass.
  assert.notEqual(nudgeLoop(db(), ["note"], ON), nudgeLoop(db(), ["note"], ON));
  await loopSettled();
  // Without PLANIA_LOOP_WAIT (the service), the write returns once it committed; its pass queues the run after.
  const t = await ticket({ status: "Backlog" });
  delete process.env.PLANIA_LOOP_WAIT;
  try {
    await writes.setTask(db(), { project: "zigzag", key: t.key, status: "Ready", version: t.version } as never, { actor: { agent: "test", session_id: "loop-on" } });
    assert.deepEqual(await queuedRuns(), [], "the write returned before its pass queued anything");
    await loopSettled();
    assert.deepEqual(await queuedRuns(), [`loop-taller:${t.key}`]);
  } finally {
    process.env.PLANIA_LOOP_WAIT = "1";
  }
});

test("PLANIA_LOOP: on by default (and for any unknown value); shadow and off queue nothing; wakes off queue nothing", async () => {
  assert.equal(loopMode({}), "on");
  assert.equal(loopMode({ PLANIA_LOOP: "nonsense" }), "on");
  assert.equal(loopMode({ PLANIA_LOOP: " Shadow " }), "shadow");
  assert.equal(loopMode({ PLANIA_LOOP: "off" }), "off");
  const t = await ticket();
  assert.deepEqual(await pass({ PLANIA_LOOP: "off", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv), []);
  assert.deepEqual(await pass({ PLANIA_LOOP: "shadow", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv), []);
  // Shadow says what it would queue.
  assert.ok((await store.find("events", { type: "loop.diff", projectId: pid })).some((e) => (e.payload as Json).task_key === t.key));
  // Wakes off in the process and in the caller's environment: nothing, as the wake table did.
  delete process.env.PLANIA_EVENT_WAKES;
  try {
    assert.deepEqual(await pass({ PLANIA_LOOP: "on" } as NodeJS.ProcessEnv), []);
  } finally {
    process.env.PLANIA_EVENT_WAKES = "1";
  }
  assert.deepEqual(await queuedRuns(), []);
});

test("admission starts the run the loop queued", async () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "plania-loop-on-"));
  const repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await store.fix(async (uow) => {
    const p = (await uow.get("projects", { id: pid }))!;
    await uow.update("projects", { id: pid }, { settings: { ...p.settings, local: { repo_path: repo } } });
    await uow.update("runnerSettings", { id: 1 }, { maxConcurrent: 10, cooldownMinutes: 0, maxStartsPerMinute: 100 });
    if (!(await uow.get("docs", { projectId: pid, title: "Prompt: Taller" }))) await uow.insert("docs", { projectId: pid, title: "Prompt: Taller", markdown: "# Prompt: Taller", actor: { agent: "test", session_id: "s" } });
    await uow.delete("planReadings", {});
    await uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 10, fiveHourResetsAt: new Date(Date.now() + 3 * 3_600_000) });
  });
  const t = await ticket();
  const spawned: string[] = [];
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
    spawn: (_cmd: string, args: string[]) => {
      spawned.push(args.join(" "));
      const c = Object.assign(new EventEmitter(), { pid: 91_000, stdout: new PassThrough(), stderr: new PassThrough() });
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
  const out = await runner.admit(db(), new Date(), deps as never);
  await runner.waitForAllRuns();
  assert.equal(out.started, 1, JSON.stringify([...out.outcomes]));
  const run = (await store.find("agentRuns", { taskKey: t.key }))[0]!;
  assert.notEqual(run.startedAt, null);
  assert.equal(spawned.length, 1);
});

// ---- Fencing

const sess = (s: string) => ({ actor: { agent: "Claude Code", session_id: s } });
const note = (key: string, s: string, text: string) => writes.setTask(db(), { project: "zigzag", key, note: text } as never, sess(s));
const expireLease = (id: string) => store.fix((uow) => uow.update("tasks", { id }, { leaseUntil: new Date(Date.now() - 1000) }));

test("fencing: a session whose lease was lost and taken over is refused with CLAIM_FENCED; the new holder writes", async () => {
  const t = await ticket({ workType: "docs", ownerAgent: null });
  await store.fix((uow) => uow.update("projects", { id: pid }, { runsPaused: true }));
  await writes.claim(db(), { project: "zigzag", key: t.key } as never, sess("fence-a"));
  await note(t.key, "fence-a", "A trabaja");
  assert.equal((await store.get("tasks", { id: t.id }))!.fence, 1);
  await expireLease(t.id);
  await writes.claim(db(), { project: "zigzag", key: t.key } as never, sess("fence-b"));
  assert.equal((await store.get("tasks", { id: t.id }))!.fence, 2);
  const before = await store.count("events", { taskId: t.id });
  await assert.rejects(note(t.key, "fence-a", "A sigue"), (e: Json) => e.code === "CLAIM_FENCED" && e.detail?.fence === 2 && e.detail?.your_fence === 1);
  assert.equal(await store.count("events", { taskId: t.id }), before, "nothing was written");
  await note(t.key, "fence-b", "B trabaja");
  // A session that never held it (a reviewer's note) is not fenced.
  await note(t.key, "fence-c", "C comenta");
});

test("fencing: a lapsed lease nobody took, and a ticket given up by its own session, never refuse the old holder", async () => {
  const t = await ticket({ workType: "docs" });
  await store.fix((uow) => uow.update("projects", { id: pid }, { runsPaused: true }));
  await writes.claim(db(), { project: "zigzag", key: t.key } as never, sess("fence-d"));
  await expireLease(t.id);
  // Nobody took it: D writes as before (the lease is free).
  await note(t.key, "fence-d", "D sigue");
  // D gives it back itself, then E claims: D's later note is not fenced (it did not lose a lease).
  await writes.claim(db(), { project: "zigzag", key: t.key } as never, sess("fence-d"));
  await writes.claim(db(), { project: "zigzag", key: t.key, action: "release" } as never, sess("fence-d"));
  await writes.claim(db(), { project: "zigzag", key: t.key } as never, sess("fence-e"));
  await note(t.key, "fence-d", "D comenta");
  // E hands it off itself, then F claims: E's later note is not fenced either (a handoff is giving it up).
  await writes.handoff(db(), { project: "zigzag", key: t.key, to: "open", note: "hecho: nada; sigue: todo" }, sess("fence-e"));
  await writes.claim(db(), { project: "zigzag", key: t.key } as never, sess("fence-f"));
  await note(t.key, "fence-e", "E comenta");
  // The owner's screen is never fenced.
  await writes.setTask(db(), { project: "zigzag", key: t.key, note: "dueño" } as never, { actor: { agent: "owner", session_id: "web", machine: "screen" }, human: true });
});
