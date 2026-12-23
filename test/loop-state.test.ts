// PLA-I83-5: loadLoopState on Postgres. Each LoopState field is read from fixture rows written straight (no writeTx, so
// no wake rule runs), and the read makes the same number of queries for 5 tickets as for 60 (no query per ticket).
// Throwaway DB; times are fixed offsets from now so the 14-day windows are exercised both ways.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const { runSession } = await import("../src/runner/run-session.js");
const { DISMISSED_ANSWER } = await import("../src/mcp/questions.js");

type Json = Record<string, any>;
let raw: TestDb;
let closeDb: () => Promise<void>;
let db: ReturnType<typeof makeDb>["db"];
let pid: string;
const A = { taller: "", po: "", asis: "" };
const H = 3_600_000;
const NOW = Date.now();
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * H);
const iso = (hoursAgo: number) => at(hoursAgo).toISOString();

async function agent(slug: string, role: string, template: string | null, extra: Json = {}): Promise<string> {
  const r = await raw.query(
    `insert into agents (slug, name, role, kind, adapter, project_id, role_template, status) values ($1, $1, $2, 'coder', $3, $4, $5, $6) returning id`,
    [slug, role, extra.adapter ?? "claude_code", extra.projectId === undefined ? pid : extra.projectId, template, extra.status ?? "idle"],
  );
  return r.rows[0].id;
}
let keyN = 0;
async function task(fields: Json): Promise<{ id: string; key: string }> {
  const key = fields.key ?? `MIC-S${++keyN}`;
  const cols = { project_id: pid, kind: "ticket", key, title: key, status: "Ready", work_type: "code", ...fields };
  const names = Object.keys(cols);
  const r = await raw.query(`insert into tasks (${names.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning id, key`, Object.values(cols));
  return r.rows[0];
}
const ev = (taskId: string | null, type: string, hoursAgo: number, payload: Json = {}, actor: Json = { agent: "test", session_id: "test" }) =>
  raw.query(`insert into events (project_id, task_id, type, actor, payload, created_at) values ($1, $2, $3, $4, $5, $6)`, [pid, taskId, type, actor, payload, iso(hoursAgo)]);
async function run(agentId: string, status: string, hoursAgo: number, extra: Json = {}): Promise<string> {
  const r = await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, work_key, role, status, trigger, reason, queued_at, stop_reason)
     values ($1, $2, $3, $4, 'taller', $5, 'event', 'test', $6, $7) returning id`,
    [agentId, pid, extra.taskKey ?? null, extra.workKey ?? `w-${Math.random()}`, status, iso(hoursAgo), extra.stopReason ?? null],
  );
  return r.rows[0].id;
}

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  pid = (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id;
  A.taller = await agent("taller-mic", "taller", "taller");
  A.po = await agent("po-micasa", "product-owner", "product-owner");
  A.asis = await agent("asistente", "chief-of-staff", null, { projectId: null });
  await agent("viejo", "taller", "taller", { status: "retired" });
  await agent("humano", "taller", null, { adapter: "none" });
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

const load = () => loadLoopState(db, new Date());
const byKey = (s: Awaited<ReturnType<typeof load>>, key: string) => s.tasks.find((t) => t.key === key)!;

test("I83-5 state: projects, resumedAt, runner seats, runs in the window, the company switch", async () => {
  await raw.query(`update runner_settings set company_paused = true where id = 1`);
  await raw.query(`update projects set runs_paused = false, settings = '{"auto_accept_invisible": true, "next_first": "MIC-1"}' where id = $1`, [pid]);
  await ev(null, "project.runs_resumed", 30);
  await ev(null, "project.runs_resumed", 5);
  const live = await run(A.taller, "queued", 24 * 30); // active: in, however old
  const recent = await run(A.taller, "ok", 24 * 3);
  await run(A.taller, "ok", 24 * 20); // ended, outside the 14 days
  const s = await load();
  const p = s.projects.find((x) => x.id === pid)!;
  assert.equal(s.companyPaused, (await raw.query(`select company_paused from runner_settings where id = 1`)).rows[0]?.company_paused ?? false);
  assert.equal(p.paused, false);
  assert.equal(p.level, 1);
  assert.equal(p.nextFirst, "MIC-1");
  assert.equal(p.resumedAt, at(5).getTime());
  assert.deepEqual(s.agents.map((a) => `${a.slug}:${a.role}`).sort(), ["asistente:asistente", "po-micasa:product-owner", "taller-mic:taller"]);
  assert.deepEqual(s.runs.map((r) => r.id).sort(), [live, recent].sort());
  await raw.query(`update runner_settings set company_paused = false where id = 1`);
  await raw.query(`delete from agent_runs`);
});

test("PLA-342 state: a machine start failure is marked, and stale once a later run of the agent in the project started", async () => {
  const failed = async (summary: string, hoursAgo: number, workKey: string) => {
    const id = await run(A.taller, "fail", hoursAgo, { taskKey: workKey.slice(5), workKey });
    await raw.query(`update agent_runs set summary = $2, ended_at = queued_at where id = $1`, [id, summary]);
    return id;
  };
  const folder = await failed("fail: worktree add", 3, "task:MIC-70");
  const held = await failed("fail: branch in another folder", 3, "task:MIC-71");
  const setup = await failed("fail: base not allowed (branch main)", 3, "task:MIC-72");
  let s = await load();
  const of = (id: string) => s.runs.find((r) => r.id === id)!;
  assert.deepEqual([folder, held, setup].map((id) => [!!of(id).machineStart, !!of(id).staleStart]), [[true, false], [true, false], [false, false]]);
  // Another step's run of the same agent started after them.
  await run(A.taller, "running", 1, { taskKey: "MIC-73", workKey: "task:MIC-73" });
  s = await load();
  assert.deepEqual([folder, held, setup].map((id) => !!of(id).staleStart), [true, true, false]);
  await raw.query(`delete from agent_runs`);
});

test("I83-5 state: a Ready ticket's blocker hold time, and the workable parts", async () => {
  const b = await task({ key: "MIC-B1", status: "Merged", status_changed_at: iso(1) });
  // The blocker's newest run of holding moves began when it went to In review (10 h ago), not when it merged.
  await ev(b.id, "task.status", 20, { from: "Ready", to: "In progress" });
  await ev(b.id, "task.status", 10, { from: "In progress", to: "In review" });
  await ev(b.id, "task.status", 1, { from: "In review", to: "Merged" });
  const t = await task({ key: "MIC-T1", status_changed_at: iso(30) });
  await raw.query(`insert into task_blockers (task_id, blocker_id) values ($1, $2)`, [t.id, b.id]);
  const open = await task({ key: "MIC-B2", status: "In progress" });
  const blocked = await task({ key: "MIC-T2" });
  await raw.query(`insert into task_blockers (task_id, blocker_id) values ($1, $2)`, [blocked.id, open.id]);
  await task({ key: "MIC-T3", lease_until: new Date(NOW + H).toISOString(), owner: { agent: "x", session_id: "x" } });
  const s = await load();
  assert.equal(byKey(s, "MIC-T1").unblockedAt, at(10).getTime());
  assert.equal(byKey(s, "MIC-T1").blocked, false);
  assert.equal(byKey(s, "MIC-T1").statusAt, at(30).getTime());
  assert.equal(byKey(s, "MIC-T2").blocked, true);
  assert.equal(byKey(s, "MIC-T3").leaseLive, true);
  assert.equal(byKey(s, "MIC-T1").leaseLive, false);
  assert.equal(s.tasks.find((x) => x.key === "MIC-B1"), undefined, "a Merged ticket is not an open step");
});

test("I83-5 state: hand-back by a runner run; a status release beside the move is ignored; a later claim is not a hand-back", async () => {
  const r = await run(A.taller, "ok", 2, { taskKey: "MIC-H1" });
  const by = { agent: "taller", session_id: runSession(r) };
  const h1 = await task({ key: "MIC-H1" });
  await ev(h1.id, "task.status", 1.5, { from: "In progress", to: "Ready" }, by);
  await ev(h1.id, "claim.released", 1.4, { reason: "status", to: "Ready" }, by);
  const h2 = await task({ key: "MIC-H2" });
  await ev(h2.id, "task.status", 1.5, { from: "In progress", to: "Ready" }, by);
  await ev(h2.id, "claim.acquired", 1, { from: "Ready" }, { agent: "otro", session_id: "otro" });
  const h3 = await task({ key: "MIC-H3" });
  await ev(h3.id, "task.status", 1.5, { from: "In progress", to: "Ready" }, { agent: "owner", session_id: "web" });
  const s = await load();
  assert.equal(byKey(s, "MIC-H1").handedBackBy, A.taller);
  assert.equal(byKey(s, "MIC-H2").handedBackBy, null);
  assert.equal(byKey(s, "MIC-H3").handedBackBy, null);
});

test("I83-5 state: held by an ended run (not a failed one); CI and review on In review; parents started or not", async () => {
  const ended = await run(A.taller, "ok", 3);
  const failed = await run(A.taller, "fail", 3);
  await task({ key: "MIC-P1", status: "In progress", owner: { agent: "taller", session_id: runSession(ended) }, lease_until: iso(-1) });
  await task({ key: "MIC-P2", status: "In progress", owner: { agent: "taller", session_id: runSession(failed) }, lease_until: iso(-1) });
  const rv = await task({ key: "MIC-R1", status: "In review" });
  await ev(rv.id, "pr.ci_failed", 6);
  await ev(rv.id, "pr.ci_failed", 4);
  await ev(rv.id, "pr.reviewed", 2);
  const active = await task({ key: "MIC-I1", kind: "initiative", status: "Active", work_type: null });
  const built = await task({ key: "MIC-I2", kind: "initiative", status: "Planning", work_type: null });
  const plain = await task({ key: "MIC-I3", kind: "initiative", status: "Planning", work_type: null });
  const idea = await task({ key: "MIC-IDEA9", kind: "idea", status: "Done", work_type: null, promoted_to: "MIC-I2" });
  await ev(idea.id, "pedido.construir", 8);
  await task({ key: "MIC-C1", parent_id: active.id });
  await task({ key: "MIC-C2", parent_id: built.id });
  await task({ key: "MIC-C3", parent_id: plain.id });
  const s = await load();
  assert.equal(byKey(s, "MIC-P1").heldByEndedRun, A.taller);
  assert.equal(byKey(s, "MIC-P2").heldByEndedRun, null);
  assert.equal(byKey(s, "MIC-R1").ciRedAt, at(4).getTime());
  assert.equal(byKey(s, "MIC-R1").reviewAt, at(2).getTime());
  assert.deepEqual(["MIC-C1", "MIC-C2", "MIC-C3"].map((k) => byKey(s, k).parentStarted), [true, true, false]);
  assert.equal(byKey(s, "MIC-T1").parentStarted, null);
});

test("I83-5 state: ideas' stage and «Constrúyelo» times; questions open, answered and dismissed; the owner's company message", async () => {
  const idea = await task({ key: "MIC-IDEA1", kind: "idea", status: "Open", work_type: null, stage: "design", origin: "owner", owner_agent: A.po });
  await ev(idea.id, "task.updated", 9, { changes: { stage: ["research", "design"] } });
  await ev(idea.id, "task.updated", 3, { changes: { title: ["a", "b"] } });
  await ev(idea.id, "pedido.construir", 2);
  const quiet = await task({ key: "MIC-IDEA2", kind: "idea", status: "Open", work_type: null, stage: "idea", created_at: iso(12) });
  const qt = await task({ key: "MIC-Q1" });
  const ask = (answer: string | null, answeredHoursAgo: number | null, askedBy: Json) =>
    raw.query(`insert into questions (project_id, task_id, question, asked_by, asked_at, answer, answered_at) values ($1, $2, '¿?', $3, $4, $5, $6)`, [
      pid,
      qt.id,
      askedBy,
      iso(30),
      answer,
      answeredHoursAgo == null ? null : iso(answeredHoursAgo),
    ]);
  await ask(null, null, { agent: "po-micasa", session_id: "po" });
  await ask("Sí", 5, { agent: "po-micasa", session_id: "po" });
  await ask(DISMISSED_ANSWER, 4, { agent: "alguien", session_id: "x" });
  await ask("Viejo", 24 * 20, { agent: "po-micasa", session_id: "po" });
  await ev(null, "thread.message", 3, { thread_kind: "company", author: "owner" });
  await ev(null, "thread.message", 1, { thread_kind: "project", author: "owner" });
  await ev(null, "thread.message", 0.5, { thread_kind: "company", author: "asistente" });
  const s = await load();
  const i1 = byKey(s, "MIC-IDEA1");
  assert.equal(i1.stageAt, at(9).getTime());
  assert.equal(i1.buildAskedAt, at(2).getTime());
  assert.equal(i1.owner, A.po);
  assert.equal(byKey(s, "MIC-IDEA2").stageAt, at(12).getTime());
  assert.equal(byKey(s, "MIC-IDEA2").buildAskedAt, null);
  assert.equal(quiet.key, "MIC-IDEA2");
  assert.deepEqual(s.questions.map((q) => `${q.state}:${q.askedBy ?? "-"}`).sort(), ["answered:" + A.po, "dismissed:-", "open:" + A.po].sort());
  assert.deepEqual(s.ownerMessage, { projectId: pid, at: at(3).getTime() });
});
