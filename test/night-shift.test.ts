// PLA-I3-14 (El turno de noche, docs/night-shift.md). Against a throwaway (t_*) store, with fake git, a fake Claude
// process behind the runner's spawn seam (the runner's own fake engine), the clock injected and no network:
//   - check 1: a mission works, verifies with a run that never saw the build, restarts after a failed verification with
//     a NEW worker run that does not resume the earlier session and is told only the behaviours still failing, and
//     stops when every behaviour passes or when its budget (attempts, plan) ends;
//   - check 2: night work stops at the week's share and at the window's limit (and by day): nothing new starts, and a
//     running mission stops at its next boundary;
//   - check 3: a failed mission lands nothing and raises exactly one card, however many times the failed path runs;
//   - check 4: no night path publishes: walking every one of them (scheduler, start, each step, delivery, failure and
//     its card, every stop, the owner's routes) leaves no release, deploy, merge or accept, and the night code imports
//     nothing that publishes or lands.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
// The loop's own passes stay off: this file reads what the loop wants (desired) and queues nothing behind the night's back.
process.env.PLANIA_LOOP = "off";
process.env.PLANIA_PROMPTS_PROJECT = "noche";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-night-"));
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { runSession } = await import("../src/runner/run-session.js");
const { insertRun } = await import("../src/runner/queue.js");
const runner = await import("../src/runner/runner.js");
const night = await import("../src/runner/night/index.js");
const missions = await import("../src/runner/night/missions.js");
const plan = await import("../src/runner/night/plan.js");
const { hourAt, parseNightSettings, isNight } = await import("../src/runner/night/settings.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const { desired } = await import("../src/runner/loop/model.js");
const noche = await import("../ui/src/lib/turno-noche.js");

type Json = Record<string, any>;
const ACTOR = { agent: "test", session_id: "night-test" };
const BEHAVIOUR = "Cuando yo pago con tarjeta, veo el recibo con mi nombre";
const STEPS = ["Abrir el carrito con dos cosas", "Pagar con la tarjeta de prueba"];
const CHECK = "node check-recibo-secreto.js";
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const T0 = new Date();
const H = hourAt(T0);
// Night hours around now, and day hours that leave now out.
const NIGHT_HOURS = { from_hour: H, to_hour: (H + 2) % 24 };
const DAY_HOURS = { from_hour: (H + 3) % 24, to_hour: (H + 5) % 24 };

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let pid2 = "";
let otherRun = "";
const PUBLISH = /^(release\.|deploy\.|pr\.merged$|change\.accepted$)/;

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown) => {
  const res = await app.request(url, { method, headers: owner(), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json().catch(() => null)) as Json };
};
const setRun = (id: string, fields: Json) => store.fix((uow) => uow.update("agentRuns", { id }, fields as never));
const mission = async (key: string) => (await store.find("nightMissions", { taskKey: key }))[0]!;
const run = async (id: string) => (await store.get("agentRuns", { id }))!;
const slugOf = async (agentId: string) => (await store.get("agents", { id: agentId }))!.slug;
const task = async (projectId: string, key: string) => (await store.get("tasks", { projectId, key }))!;
let clock = 0;
const later = () => new Date(Date.now() + ++clock * 1000);
const tick = (at = new Date()) => night.nightTick(db, at);

async function setNight(slug: string, value: Json | null) {
  const p = (await store.get("projects", { slug }))!;
  await setProject(db, { project: slug, version: p.version, settings: { night: value } } as never, webCtx);
}

// A code ticket, Ready, with one approved behaviour and its hidden scenario. Returns the scenario's id.
async function ticket(projectId: string, slug: string, key: string, title: string, extra: Json = {}): Promise<string> {
  await writes.createTask(db, { project: slug, key, title, scope: "s", checks: ["c"], workType: "code", status: "Ready", ...extra } as never, webCtx);
  return store.fix(async (uow) => {
    const t = (await uow.get("tasks", { projectId, key }))!;
    await uow.update("tasks", { id: t.id }, { branch: `plania/${key.toLowerCase()}`, statusChangedAt: new Date(Date.now() - 60_000) } as never);
    const b = await uow.insert("behaviours", { projectId, taskId: t.id, text: BEHAVIOUR, state: "approved", recordedBy: ACTOR, approvedAt: new Date() } as never);
    const s = await uow.insert("scenarios", { projectId, taskId: t.id, behaviourId: b.id, steps: STEPS, check: CHECK } as never);
    return s.id;
  });
}
// What a verifier run records: the scenario on the old version (fails) and on the new one.
async function verdict(projectId: string, key: string, scenarioId: string, passedOnNew: boolean, runId: string) {
  const t = await task(projectId, key);
  await store.fix(async (uow) => {
    await uow.insert("scenarioResults", { projectId, taskId: t.id, scenarioId, version: "old", commit: OLD, passed: false, note: "secret-note", runId, at: later() } as never);
    await uow.insert("scenarioResults", { projectId, taskId: t.id, scenarioId, version: "new", commit: NEW, passed: passedOnNew, note: "secret-note", runId, at: later() } as never);
  });
}

// ---- The runner with a fake engine: a fake Claude process that ends at once with a session id.
class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  finish(): void {
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "sess-night", result: "OK", modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", 0, null));
  }
}
const ok = { code: 0, stdout: "", stderr: "" };
const gitCalls: string[][] = [];
function runnerDeps() {
  const spawned: { args: string[] }[] = [];
  let n = 70_000 + clock * 10;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1", PLANIA_LOOP: "off", PLANIA_PROMPTS_PROJECT: "noche" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "wt"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    testEnv: () => ({}),
    git: async (args: string[]) => {
      gitCalls.push(args);
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(path.join(scratch, "wt")))!, { recursive: true });
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      return ok;
    },
    spawn: (_command: string, args: string[]) => {
      n += 1;
      const child = new FakeChild(n);
      spawned.push({ args });
      setImmediate(() => child.finish());
      return child;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
  };
  return { deps, spawned };
}
// Admission starts every queued run through the fake engine; each one ends ok at once.
async function admitAll(): Promise<{ args: string[] }[]> {
  const { deps, spawned } = runnerDeps();
  await runner.admit(db, new Date(), deps as never);
  await runner.waitForAllRuns();
  return spawned;
}

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  [pid, pid2] = (await store.fix(async (uow) => {
    if (!(await uow.get("agents", { slug: "ceo" }))) await uow.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    for (const p of await uow.find("projects")) await uow.update("projects", { id: p.id }, { runsPaused: true });
    for (const a of await uow.find("agents", { adapter: "claude_code" })) await uow.update("agents", { id: a.id }, { status: "retired" });
    const ids: string[] = [];
    for (const [slug, title, prefix] of [["noche", "Noche", "NOC"], ["turno", "Turno", "TUR"]] as const) {
      const p = await uow.insert("projects", { slug, title, keyPrefix: prefix, runsPaused: false });
      for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await uow.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}\nNever main.`, actor: ACTOR });
      ids.push(p.id);
    }
    if (!(await uow.get("runnerSettings", { id: 1 }))) await uow.insert("runnerSettings", { id: 1 });
    // The screen's override is on: the night ignores it and reads the window as it is.
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false, cooldownMinutes: 0, maxConcurrent: 4, guardOverride: true });
    await uow.delete("planReadings", {});
    await uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 5, sevenDayPct: 40, fiveHourResetsAt: new Date(Date.now() + 3 * 3_600_000), sevenDayResetsAt: new Date(Date.now() + 3 * 86_400_000) });
    return ids;
  })) as [string, string];
  for (const [id, slug, title] of [[pid, "noche", "Noche"], [pid2, "turno", "Turno"]] as const) {
    const proj = { id, slug, title };
    await ensureTeam(db, proj);
    await ensureMember(db, proj, "qa");
    const repo = path.join(scratch, `repo-${slug}`);
    mkdirSync(repo, { recursive: true });
    await store.fix((uow) => uow.update("projects", { id }, { settings: { world: { on: true }, local: { repo_path: repo } } as never }));
  }
});

after(async () => {
  await runner.waitForAllRuns();
  await closeDb();
  await store.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- The setting

test("settings.night: owner-only, checked, default 0 means no night work", async () => {
  const p = (await store.get("projects", { slug: "noche" }))!;
  await assert.rejects(setProject(db, { project: "noche", version: p.version, settings: { night: { share_pct: 50 } } } as never, { actor: ACTOR }), (e: Json) => e.code === "INVALID_FILTER");
  await assert.rejects(setProject(db, { project: "noche", version: p.version, settings: { night: { share_pct: 101 } } } as never, webCtx), (e: Json) => e.code === "INVALID_FILTER");
  await assert.rejects(setProject(db, { project: "noche", version: p.version, settings: { night: { share: 5 } } } as never, webCtx), (e: Json) => e.code === "INVALID_FILTER");
  assert.deepEqual(parseNightSettings({ share_pct: 10, from_hour: 22 }), { ok: true, settings: { share_pct: 10, from_hour: 22 } });
  assert.equal(isNight({ night: { from_hour: 23, to_hour: 7 } }, new Date(2026, 0, 1, 2), Intl.DateTimeFormat().resolvedOptions().timeZone), true);
  assert.equal(isNight({ night: { from_hour: 23, to_hour: 7 } }, new Date(2026, 0, 1, 12), Intl.DateTimeFormat().resolvedOptions().timeZone), false);
  // Nothing set: a Ready ticket with approved behaviours gets no mission and nothing is queued, at any hour.
  const scenario = await ticket(pid, "noche", "NOC-1", "Cobrar con tarjeta", { priority: "P2" });
  assert.ok(scenario);
  const out = await tick();
  assert.deepEqual(out, { stepped: 0, created: 0, started: null });
  assert.equal(await store.count("nightMissions", {}), 0);
  assert.equal(await store.count("agentRuns", { projectId: pid }), 0);
});

// ---- Check 1

let scenario1 = "";
let scenario2 = "";
test("the scheduler orders by value per plan used: the owner's P1 request goes before a P2 ticket", async () => {
  scenario1 = (await store.find("scenarios", { projectId: pid }))[0]!.id;
  scenario2 = await ticket(pid, "noche", "NOC-2", "Recibo con nombre", { priority: "P1", origin: "owner" });
  await setNight("noche", { share_pct: 100, ...NIGHT_HOURS });
  // Value: priority, the owner's request 1.5 times; plan used: what similar runs cost (none yet: the default).
  assert.equal(plan.valueOf({ priority: "P1", origin: "owner" }), 6);
  assert.equal(plan.valueOf({ priority: "P2", origin: null }), 2);
  assert.ok(plan.valueOf({ priority: "P0", origin: null }) > plan.valueOf({ priority: "P1", origin: "owner" }), "a request never passes the priority above");
  // A sketch round's run (lane sketch, PLA-I3-13) is not work: it never counts as a similar run.
  const sketchRun = await store.fix(async (uow) => {
    const a = (await uow.find("agents", { slug: "po-noche" }))[0]!;
    const r = await uow.insert("agentRuns", { agentId: a.id, projectId: pid, role: "taller", status: "ok", summary: "borrador", taskKey: "NOC-1", queuedAt: new Date(), startedAt: new Date(), endedAt: new Date(), workKey: "sketch:noche-borrador", trigger: "owner", lane: "sketch", inputTokens: 9_000_000, outputTokens: 0 } as never);
    return r.id;
  });
  const est = await plan.attemptEstimate(db, pid, new Date());
  // Gone again: the week's usage (check 2) is measured without it.
  await store.fix((uow) => uow.delete("agentRuns", { id: sketchRun }));
  assert.deepEqual(est, { tokens: 2 * plan.DEFAULT_RUN_TOKENS, worker: plan.DEFAULT_RUN_TOKENS, verifier: plan.DEFAULT_RUN_TOKENS, from: "default" });
  const out = await tick();
  assert.equal(out.created, 2);
  const m2 = await mission("NOC-2");
  const m1 = await mission("NOC-1");
  assert.equal(out.started, m2.id, "the higher value per plan used starts");
  assert.equal(m1.state, "waiting", "one mission at a time");
  assert.equal(m2.state, "working");
});

test("check 1: a worker run, then a verifier run that never saw the build; a failed verification starts a NEW worker run with a clean context, told only what still fails", async () => {
  let m = await mission("NOC-2");
  const w1 = m.attempts[0]!.worker_run!;
  const r1 = await run(w1);
  assert.equal(await slugOf(r1.agentId), "taller-noche");
  assert.ok(night.isMissionRun(r1));
  assert.match(r1.reason!, /attempt 1 of 3/);
  // The loop steps aside: a ticket a mission works is wanted by nobody else.
  const wants = desired(await loadLoopState(db, new Date())).filter((w) => w.taskKey === "NOC-2");
  assert.deepEqual(wants, []);
  // The fake engine runs it; it leaves a resumable session on the ticket's work.
  const first = await admitAll();
  assert.equal(first.length, 1);
  assert.equal(first[0]!.args.includes("--resume"), false);
  const session = (await store.find("agentSessions", { agentId: r1.agentId, projectId: pid, workKey: "task:NOC-2" }))[0]!;
  assert.equal(session.claudeSessionId, "sess-night");
  // It held the ticket as a worker does.
  const t = await task(pid, "NOC-2");
  await store.fix((uow) => uow.update("tasks", { id: t.id }, { status: "In progress", owner: { agent: "taller-noche", session_id: runSession(w1) }, claimedAt: new Date(), leaseUntil: new Date(Date.now() + 3_600_000) } as never));
  await setRun(w1, { inputTokens: 1000, outputTokens: 1000 });

  // Its end: the ticket is given back and the verifier is queued, a different run of the QA seat.
  await tick();
  m = await mission("NOC-2");
  assert.equal(m.state, "verifying");
  assert.equal(m.usedTokens, 2000);
  // The ticket stays as the ended run left it (its lease is free to claim); while the mission works it, neither the loop
  // nor the failed-run sweep takes it.
  assert.equal((await task(pid, "NOC-2")).status, "In progress");
  assert.deepEqual(desired(await loadLoopState(db, new Date())).filter((w) => w.taskKey === "NOC-2"), []);
  const v1 = m.attempts[0]!.verifier_run!;
  assert.notEqual(v1, w1);
  const rv1 = await run(v1);
  assert.equal(await slugOf(rv1.agentId), "qa-noche");
  assert.equal(rv1.role, "qa");
  assert.match(rv1.reason!, /you did not build this change/);
  await admitAll();
  await verdict(pid, "NOC-2", scenario2, false, v1);
  await setRun(v1, { inputTokens: 500, outputTokens: 500 });

  // The verification failed: attempt 2 is a new worker run, told the failing behaviour in the owner's words only.
  await tick();
  m = await mission("NOC-2");
  assert.equal(m.state, "working");
  assert.equal(m.attempts.length, 2);
  assert.equal(m.attempts[0]!.outcome, "failing");
  assert.deepEqual(m.attempts[0]!.failing, [BEHAVIOUR]);
  const w2 = m.attempts[1]!.worker_run!;
  assert.notEqual(w2, w1);
  const r2 = await run(w2);
  assert.equal(r2.agentId, r1.agentId, "the same seat, a new run");
  assert.ok(r2.reason!.includes(BEHAVIOUR));
  for (const hidden of [...STEPS, CHECK, "secret-note", scenario2]) assert.ok(!r2.reason!.includes(hidden), `the worker is never told ${hidden}`);
  // The session from attempt 1 is still there, in the same folder: the run does not resume it.
  const second = await admitAll();
  assert.equal(second.length, 1);
  assert.equal(second[0]!.args.includes("--resume"), false, "a mission attempt never resumes");
  assert.equal((await run(w2)).resumed, false);
  const prompt = second[0]!.args[second[0]!.args.indexOf("-p") + 1] ?? second[0]!.args.join(" ");
  assert.ok(prompt.includes(BEHAVIOUR) || second[0]!.args.join(" ").includes(BEHAVIOUR), "the prompt carries what still fails");
  await setRun(w2, { inputTokens: 1000, outputTokens: 1000 });

  // Attempt 2's verification passes: the mission has passed and stops; one fresh run delivers.
  await tick();
  m = await mission("NOC-2");
  assert.equal(m.state, "verifying");
  const v2 = m.attempts[1]!.verifier_run!;
  assert.ok(![w1, w2, v1].includes(v2));
  await admitAll();
  await verdict(pid, "NOC-2", scenario2, true, v2);
  const passTick = await tick();
  m = await mission("NOC-2");
  assert.equal(m.state, "passed");
  assert.equal(m.endReason, "proven");
  assert.equal(m.attempts.length, 2);
  assert.equal(m.attempts[1]!.outcome, "passed");
  assert.ok(m.deliveryRunId);
  assert.equal(passTick.started, (await mission("NOC-1")).id, "the next mission in the order starts once this one ends");
  const delivery = await run(m.deliveryRunId!);
  assert.ok(night.isMissionRun(delivery));
  assert.match(delivery.reason!, /finish the ticket/);
  const third = await admitAll();
  assert.equal(third.some((s) => s.args.includes("--resume")), false, "the delivery starts clean too");
  // Nothing more: ticks after the pass start nothing for it.
  const before = await store.count("agentRuns", { projectId: pid, taskKey: "NOC-2" });
  await store.fix((uow) => uow.update("tasks", { projectId: pid, key: "NOC-2" }, { status: "In review" } as never));
  await tick();
  assert.equal(await store.count("agentRuns", { projectId: pid, taskKey: "NOC-2" }), before);
  // The control: a run on the same work without the mission's mark resumes the session, as before.
  const plain = await insertRun(db, { agent: { id: r1.agentId }, project: { id: pid }, role: "taller", taskKey: "NOC-2", trigger: "owner", reason: "by hand", summary: "queued: by hand" });
  assert.equal(plain.kind, "queued");
  const control = await admitAll();
  assert.ok(control.some((x) => x.args.includes("--resume")));
  assert.equal(plain.kind === "queued" && (await run(plain.run.id)).resumed, true, "without the mark the same work resumes: the mark is what starts it clean");
});

test("check 1: the budget ends it: attempts run out (failed), and plan used past its cap (failed)", async () => {
  // NOC-1 waited and started when NOC-2 passed (the check above saw it). Its budget: two attempts.
  let m = await mission("NOC-1");
  assert.ok(["working", "verifying"].includes(m.state));
  await store.fix((uow) => uow.update("nightMissions", { id: m.id }, { budgetAttempts: 2 } as never));
  for (let i = 0; i < 12 && (await mission("NOC-1")).state !== "failed"; i++) {
    await admitAll();
    m = await mission("NOC-1");
    const last = m.attempts[m.attempts.length - 1]!;
    if (m.state === "working") await setRun(last.worker_run!, { inputTokens: 1000, outputTokens: 1000 });
    if (m.state === "verifying") await verdict(pid, "NOC-1", scenario1, false, last.verifier_run!);
    await tick();
  }
  m = await mission("NOC-1");
  assert.equal(m.state, "failed");
  assert.equal(m.endReason, "attempts");
  assert.equal(m.attempts.length, 2, "never a third attempt");
  assert.deepEqual(m.attempts.map((a) => a.outcome), ["failing", "failing"]);
  assert.equal(new Set(m.attempts.map((a) => a.worker_run)).size, 2, "each attempt its own worker run");

  // Plan: a cap below what one attempt used.
  const s3 = await ticket(pid, "noche", "NOC-3", "Devolver un cobro", { priority: "P3" });
  await tick();
  m = await mission("NOC-3");
  assert.equal(m.state, "working");
  await store.fix((uow) => uow.update("nightMissions", { id: m.id }, { budgetTokens: 10_000 } as never));
  await admitAll();
  await setRun(m.attempts[0]!.worker_run!, { inputTokens: 15_000, outputTokens: 5000 });
  await tick();
  m = await mission("NOC-3");
  await admitAll();
  await verdict(pid, "NOC-3", s3, false, m.attempts[0]!.verifier_run!);
  await tick();
  m = await mission("NOC-3");
  assert.equal(m.state, "failed");
  assert.equal(m.endReason, "plan");
  assert.equal(m.usedTokens >= 20_000, true);
  assert.equal(m.attempts.length, 1);
});

// ---- Check 3

test("check 3: a failed mission lands nothing, leaves its branch and records, and raises exactly one card in plain words", async () => {
  const m = await mission("NOC-1");
  const t = await task(pid, "NOC-1");
  const cards = await store.find("questions", { taskId: t.id });
  assert.equal(cards.length, 1);
  const card = cards[0]!;
  assert.equal(card.humanOnly, true);
  assert.equal((card.askedBy as Json).session_id, "plania-night");
  assert.equal(m.cardQuestionId, card.id);
  assert.match(card.question, /El turno de noche trabajó «Cobrar con tarjeta» 2 veces/);
  assert.match(card.question, /se acabaron los intentos/);
  assert.ok(card.question.includes(BEHAVIOUR), "what still fails, in his words");
  assert.match(card.question, /No entró nada/);
  for (const banned of ["NOC-1", "plania/", "sandbox", CHECK, ...STEPS]) assert.ok(!card.question.includes(banned), `no ${banned} on the card`);
  assert.equal(t.status, "Needs owner");
  assert.equal(t.branch, "plania/noc-1", "the branch is left as it was");
  assert.equal(t.prUrl ?? null, null);
  assert.equal(await store.count("scenarioResults", { taskId: t.id }), 4, "the records stay");
  // Running the failed path again, and the tick, raise no second card.
  await missions.failMission(db, m, "attempts", [BEHAVIOUR], new Date());
  await missions.failMission(db, (await mission("NOC-1"))!, "plan", [], new Date());
  await tick();
  await tick();
  assert.equal(await store.count("questions", { taskId: t.id }), 1);
  assert.equal((await mission("NOC-1")).endReason, "attempts", "the first reason stays");
  // Nothing of it landed.
  const events = await store.find("events", { taskId: t.id });
  assert.deepEqual(events.filter((e) => PUBLISH.test(e.type)), []);
  assert.equal(await store.count("levelLandings", { taskId: t.id }), 0);
  // The plan-budget failure has its own single card.
  const t3 = await task(pid, "NOC-3");
  assert.equal(await store.count("questions", { taskId: t3.id }), 1);
  assert.match((await store.find("questions", { taskId: t3.id }))[0]!.question, /se acabó la parte del plan/);
});

// ---- Check 2

test("check 2: night work stops at the week's share: nothing new starts and a running mission stops at its next boundary", async () => {
  await setNight("turno", { share_pct: 20, ...NIGHT_HOURS });
  // A big day run elsewhere: night work has used little of the week.
  otherRun = await store.fix(async (uow) => {
    const a = (await uow.find("agents", { slug: "po-noche" }))[0]!;
    const r = await uow.insert("agentRuns", { agentId: a.id, projectId: pid, role: "product-owner", status: "ok", summary: "day", queuedAt: new Date(), startedAt: new Date(), endedAt: new Date(), workKey: "general", trigger: "owner", lane: "work", inputTokens: 50_000_000, outputTokens: 0 } as never);
    return r.id;
  });
  const s = await ticket(pid2, "turno", "TUR-1", "Pagar en cuotas", { priority: "P1" });
  await tick();
  let m = await mission("TUR-1");
  assert.equal(m.state, "working");
  await admitAll();
  await setRun(m.attempts[0]!.worker_run!, { inputTokens: 1_000_000, outputTokens: 0 });
  let b = await plan.nightBudget(db, (await store.get("projects", { id: pid2 }))!, new Date());
  assert.ok(b.used_pct! < 20, `used ${b.used_pct}`);
  assert.equal(b.stop, null);
  await tick();
  m = await mission("TUR-1");
  assert.equal(m.state, "verifying", "under the share the next run starts");
  await admitAll();
  await verdict(pid2, "TUR-1", s, false, m.attempts[0]!.verifier_run!);
  // The day run is gone from the week: night work is now past its share (used = night tokens × 40 points / week tokens).
  await setRun(otherRun, { inputTokens: 0 });
  b = await plan.nightBudget(db, (await store.get("projects", { id: pid2 }))!, new Date());
  assert.ok(b.used_pct! >= 20, `used ${b.used_pct}`);
  assert.equal(b.stop, "share");
  const runsBefore = await store.count("agentRuns", { projectId: pid2 });
  const out = await tick();
  m = await mission("TUR-1");
  assert.equal(m.state, "stopped");
  assert.equal(m.endReason, "share");
  assert.equal(m.attempts[0]!.outcome, "failing");
  assert.equal(out.started, null);
  assert.equal(await store.count("agentRuns", { projectId: pid2 }), runsBefore, "no new run at the share");
  // A waiting mission does not start either.
  await ticket(pid2, "turno", "TUR-2", "Pagar después", { priority: "P0" });
  await tick();
  assert.equal((await mission("TUR-2")).state, "waiting");
  assert.equal(await store.count("agentRuns", { projectId: pid2 }), runsBefore);
});

test("check 2: night work stops at the window's limit (the screen's override does not lift it) and by day", async () => {
  await setRun(otherRun, { inputTokens: 50_000_000 });
  const p2 = (await store.get("projects", { id: pid2 }))!;
  assert.equal((await plan.nightBudget(db, p2, new Date())).stop, null, "the share has room again");
  // The window: the five-hour use at the company's limit (70%).
  await store.fix((uow) => uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 85, sevenDayPct: 40, fiveHourResetsAt: new Date(Date.now() + 3_600_000), sevenDayResetsAt: new Date(Date.now() + 3 * 86_400_000) } as never));
  assert.equal((await store.get("runnerSettings", { id: 1 }))!.guardOverride, true);
  assert.equal((await plan.nightBudget(db, p2, new Date())).stop, "window");
  const runsBefore = await store.count("agentRuns", { projectId: pid2 });
  let out = await tick();
  assert.equal(out.started, null);
  assert.equal(await store.count("agentRuns", { projectId: pid2 }), runsBefore, "nothing starts at the window's limit");
  // The window opens: the best mission starts (TUR-2, P0); at its first boundary the window is full again: it stops.
  await store.fix((uow) => uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 10, sevenDayPct: 40, fiveHourResetsAt: new Date(Date.now() + 3_600_000), sevenDayResetsAt: new Date(Date.now() + 3 * 86_400_000) } as never));
  out = await tick();
  let m = await mission("TUR-2");
  assert.equal(out.started, m.id);
  await admitAll();
  await store.fix((uow) => uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed_warning", fiveHourPct: 60, sevenDayPct: 40, fiveHourResetsAt: new Date(Date.now() + 3_600_000), sevenDayResetsAt: new Date(Date.now() + 3 * 86_400_000) } as never));
  await tick();
  m = await mission("TUR-2");
  assert.equal(m.state, "stopped");
  assert.equal(m.endReason, "window");
  assert.equal(m.attempts[0]!.verifier_run, null, "its verification did not start");
  // Day: the window is open again, but the night is over: nothing starts; the night after, it picks up where it stopped.
  await store.fix((uow) => uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 10, sevenDayPct: 40, fiveHourResetsAt: new Date(Date.now() + 3_600_000), sevenDayResetsAt: new Date(Date.now() + 3 * 86_400_000) } as never));
  await setNight("turno", { share_pct: 20, ...DAY_HOURS });
  const runsDay = await store.count("agentRuns", { projectId: pid2 });
  out = await tick();
  assert.equal(out.started, null);
  assert.equal(await store.count("agentRuns", { projectId: pid2 }), runsDay, "nothing starts by day");
  await setNight("turno", { share_pct: 20, ...NIGHT_HOURS });
  out = await tick();
  m = await mission("TUR-2");
  assert.equal(out.started, m.id);
  assert.equal(m.state, "verifying", "it resumes with the verification it stopped before");
  assert.equal(m.attempts.length, 1);
});

// ---- Check 4

test("check 4: nothing is published by any night path: owner stop, the routes, and every event the night wrote", async () => {
  // The owner's routes: the read, and his stop (cookie only).
  const read = await http("GET", "/api/projects/turno/night");
  assert.equal(read.status, 200);
  assert.equal(read.json.settings.share_pct, 20);
  assert.ok(read.json.missions.length >= 2);
  const tur2 = read.json.missions.find((x: Json) => x.key === "TUR-2");
  assert.equal(tur2.state, "verifying");
  const stopped = await http("POST", `/api/projects/turno/night/missions/${tur2.id}/stop`);
  assert.equal(stopped.status, 200);
  assert.deepEqual([stopped.json.state, stopped.json.end_reason], ["stopped", "owner"]);
  assert.equal((await app.request(`/api/projects/turno/night`)).status, 401, "no cookie, no route");
  await admitAll();
  await tick();
  assert.equal((await mission("TUR-2")).state, "stopped", "the owner's stop is final");
  // The screen's words for what came back.
  const lines = noche.missionLines(read.json.missions.find((x: Json) => x.key === "TUR-1"), "es");
  assert.ok(lines.includes("Se usó la parte del plan de esta semana; sigue cuando haya.") || lines[0] === "Detenido");
  assert.match(noche.shareLine(read.json as never, "es"), /de 20 % del plan de la semana/);

  // Every event of the whole file: no release, deploy, merge or accept, and no task reached Merged or Released.
  const all = await store.find("events", {});
  assert.ok(all.some((e) => e.type === "night.mission"), "the night wrote its own records");
  assert.deepEqual(all.filter((e) => PUBLISH.test(e.type)).map((e) => e.type), []);
  assert.equal(await store.count("levelLandings", {}), 0);
  for (const p of [pid, pid2]) assert.equal((await store.find("tasks", { projectId: p })).filter((t) => ["Merged", "Released", "Done"].includes(t.status)).length, 0);
  // No git command any run or the night issued merges, pushes or tags.
  assert.deepEqual(gitCalls.filter((a) => ["merge", "push", "tag"].includes(a[0]!)), []);
  // Every run the night queued says not to publish, and none is the release lane.
  for (const m of await store.find("nightMissions", {})) {
    for (const id of plan.runsOfMission(m)) {
      const r = await run(id);
      assert.ok(night.isMissionRun(r));
      if (r.role === "taller") assert.match(r.reason!, /Do not merge, release, deploy or publish anything/);
    }
  }
});

test("check 4: the night code imports nothing that publishes, lands or merges, and calls no such thing", () => {
  const files = [...readdirSync(path.join(ROOT, "src/runner/night")).map((f) => path.join("src/runner/night", f)), "src/api/night.ts"];
  const FORBIDDEN = /(release|ship|deploy|publicar|auto-accept|thread-actions|asking\/land|module-review|github|gh-|open-pr)/;
  for (const f of files) {
    const src = readFileSync(path.join(ROOT, f), "utf8");
    for (const [, from] of src.matchAll(/from "([^"]+)"/g)) assert.ok(!FORBIDDEN.test(from!), `${f} imports ${from}`);
    const code = src.replace(/\/\/.*$/gm, "").replace(/`[^`]*`/g, "``").replace(/"[^"\n]*"/g, '""');
    for (const call of ["threadAction(", "sweepLevels(", "sweepAutoAccept(", "shipRelease(", "mergePr(", "landChange(", "spawn(", "execFile("]) assert.ok(!code.includes(call), `${f} calls ${call}`);
  }
});
