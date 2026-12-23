// PLA-I104: what keeps coming back becomes a check («Revisiones»). Checks as data (migration 0099), the owner's read
// routes, and (later phases) the PO's proposal, the run in finish, «No sirve» and turning off by itself.
// Throwaway DB, fake values, no real claude.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { TEST_BEARER, resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");

type Json = Record<string, any>;
let raw: TestDb;
let _db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let otherPid: string;
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
};

before(async () => {
  raw = await resetTestDb();
  ({ db: _db, close: closeDb } = makeDb());
  pid = (await raw.query(`insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id`)).rows[0].id;
  otherPid = (await raw.query(`insert into projects (slug, title, key_prefix) values ('libreta', 'Libreta', 'LIB') returning id`)).rows[0].id;
});
after(async () => {
  await closeDb();
  await raw.end();
});

test("I104-1 #1: a check starts proposed", async () => {
  const id = (await raw.query(`insert into review_checks (project_id, name, what, runs_on, message) values ($1, 'Una revisión', 'x', 'photo', 'y') returning id, state`, [pid])).rows[0];
  assert.equal(id.state, "proposed");
  await raw.query(`delete from review_checks where id = $1`, [id.id]);
});

test("I104-1 #2: the read route returns an empty list for a project with no checks and refuses another project's", async () => {
  const empty = await call("GET", "/api/company/projects/tienda/revisiones");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json.checks, []);

  const theirs = (await raw.query(`insert into review_checks (project_id, name, what, runs_on, message, state) values ($1, 'Fechas con zona', 'Que las fechas lleven zona horaria', 'plania_step', 'Pon la zona', 'active') returning id`, [otherPid])).rows[0].id;
  // Still empty for tienda: libreta's check is libreta's.
  assert.deepEqual((await call("GET", "/api/company/projects/tienda/revisiones")).json.checks, []);
  const listed = await call("GET", "/api/company/projects/libreta/revisiones");
  assert.equal(listed.json.checks.length, 1);
  assert.equal(listed.json.checks[0].name, "Fechas con zona");
  assert.deepEqual(listed.json.checks[0].counts, { caught: 0, passed: 0, not_useful: 0, caught_month: 0 });

  const cross = await call("GET", `/api/company/projects/tienda/revisiones/${theirs}`);
  assert.equal(cross.status, 404);
  assert.equal(cross.json.error, "REVIEW_CHECK_NOT_FOUND");
  assert.equal((await call("GET", `/api/company/projects/libreta/revisiones/${theirs}`)).status, 200);
  assert.equal((await call("GET", "/api/company/projects/nadie/revisiones")).json.error, "PROJECT_NOT_FOUND");
  // An agent's Bearer never reaches the owner's routes.
  assert.equal((await call("GET", "/api/company/projects/libreta/revisiones", undefined, { Authorization: `Bearer ${TEST_BEARER}` })).status, 403);
  await raw.query(`delete from review_checks where id = $1`, [theirs]);
});

// ---- PLA-I104-2: QA returns count as lesson repeats

const lessonsMod = await import("../src/runner/lessons.js");
const watch = await import("../src/runner/lesson-watch.js");
const { feedbackEvents } = await import("../src/db/schema.js");
const { eq } = await import("drizzle-orm");

async function seatWithLesson(): Promise<{ seat: string; qa: string; lesson: string; key: string }> {
  await raw.query(`delete from lesson_repeats; delete from lessons; delete from feedback_events; delete from agent_runs; delete from events; delete from tasks; delete from agents where project_id = '${pid}'`);
  const seat = (await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('taller-tienda', 'Taller', 'taller', 'bot', '{engineering}', $1, 'taller', 'claude_code') returning id`, [pid])).rows[0].id;
  const qa = (await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('qa-tienda', 'QA', 'qa', 'bot', '{engineering}', $1, 'qa', 'claude_code') returning id`, [pid])).rows[0].id;
  const key = "TND-07";
  await raw.query(`insert into tasks (project_id, key, kind, title, status) values ($1, $2, 'ticket', 'Envío gratis', 'In review')`, [pid, key]);
  const lesson = (await raw.query(`insert into lessons (project_id, agent_id, scope, role, text, state, proposed_by, approved_at) values ($1, $2, 'agent', 'taller', 'Los precios llevan dos decimales y el signo $.', 'active', 'reflector', now()) returning id`, [pid, seat])).rows[0].id;
  // The seat's run did the step; QA's own run came after and is never the corrected seat.
  await raw.query(`insert into agent_runs (agent_id, project_id, task_key, role, status, queued_at, started_at, ended_at) values ($1, $2, $3, 'taller', 'ok', now() - interval '2 hours', now() - interval '2 hours', now() - interval '100 minutes')`, [seat, pid, key]);
  await raw.query(`insert into agent_runs (agent_id, project_id, task_key, role, status, queued_at, started_at, ended_at) values ($1, $2, $3, 'qa', 'ok', now() - interval '1 hour', now() - interval '1 hour', now() - interval '50 minutes')`, [qa, pid, key]);
  return { seat, qa, lesson, key };
}
const qaReturned = (key: string, notes: string | null) =>
  raw.query(`insert into events (project_id, task_key, type, actor, payload) values ($1, $2, 'qa.returned', $3, $4)`, [pid, key, JSON.stringify({ agent: "plania", session_id: "qa" }), JSON.stringify({ lane_id: "x", attempt: 1, ...(notes ? { notes } : {}) })]);

test("I104-2 #1: a QA send-back is captured once as a qa correction for the seat that did the step", async () => {
  const { seat, key } = await seatWithLesson();
  await qaReturned(key, "- El resumen muestra 99.9, sin el signo ni dos decimales.");
  assert.equal(await lessonsMod.captureFeedback(_db, new Date()), 1);
  // A second read finds nothing new.
  assert.equal(await lessonsMod.captureFeedback(_db, new Date()), 0);
  const rows = (await raw.query(`select kind, words, agent_id, status, task_key from feedback_events`)).rows;
  assert.equal(rows.length, 1);
  assert.deepEqual({ kind: rows[0].kind, agent: rows[0].agent_id, status: rows[0].status, key: rows[0].task_key }, { kind: "qa", agent: seat, status: "queued", key });
  assert.match(rows[0].words, /99\.9/);
  // A send-back written before this change carries no findings: read once, nothing to learn.
  await qaReturned(key, null);
  assert.equal(await lessonsMod.captureFeedback(_db, new Date()), 0);
  assert.equal((await raw.query(`select count(*)::int as n from feedback_events where status = 'skipped'`)).rows[0].n, 1);
  // The reflector is told these are QA's findings, not the owner's words.
  const prompt = lessonsMod.reflectPrompt({ seat: "Taller", role: "taller", delivery: { key, title: "Envío gratis" }, words: "x", kind: "qa", lessons: [] });
  assert.match(prompt, /QA sent the delivery back/);
  assert.doesNotMatch(prompt, /The owner /);
});

test("I104-2 #2: a qa correction never activates or creates a lesson without the owner", async () => {
  const { lesson, key } = await seatWithLesson();
  await qaReturned(key, "- El resumen muestra 99.9.");
  await lessonsMod.captureFeedback(_db, new Date());
  const [fb] = await sqlDb().select().from(feedbackEvents).where(eq(feedbackEvents.kind, "qa"));
  // Whatever the reflector answers, a QA send-back proposes no lesson.
  assert.equal(await lessonsMod.applyVerdict(_db, fb!, { verdict: "new", lesson: "Siempre usa formatoPrecio en el resumen.", why: "x" }), null);
  assert.equal((await raw.query(`select count(*)::int as n from lessons`)).rows[0].n, 1);
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active");
  // «repeats» on an active lesson is only a suggestion: it does not count, and the lesson is not flagged.
  await raw.query(`update feedback_events set status = 'queued'`);
  const out = await lessonsMod.reflectQueued(_db, async (i) => {
    assert.equal(i.kind, "qa");
    return { verdict: "repeats", lesson_id: lesson, why: "same rule" };
  });
  assert.deepEqual(out, { done: 1, failed: 0 });
  let view = (await watch.repeatsOf(_db, [lesson])).get(lesson)!;
  assert.equal(view.confirmed, 0);
  assert.equal(view.flagged, false);
  assert.equal(view.suggested.length, 1);
  assert.equal(view.suggested[0]!.source, "qa");
  // An agent cannot confirm it; the owner can, and only then it counts, marked as QA's.
  await assert.rejects(watch.confirmRepeat(_db, view.suggested[0]!.id, true, { owner: false }), (e: Error & { code?: string }) => e.code === "LESSON_OWNER_ONLY");
  await watch.markRepeat(_db, lesson, { owner: true }, { task_key: key, words: "Otra vez el precio sin decimales." });
  await watch.confirmRepeat(_db, view.suggested[0]!.id, true, { owner: true });
  view = (await watch.repeatsOf(_db, [lesson])).get(lesson)!;
  assert.equal(view.confirmed, 2);
  assert.equal(view.flagged, true);
  assert.deepEqual(view.past.map((r) => r.source).sort(), ["owner", "qa"]);
  // The page's read names the delivery by its title and the agent's history tells QA's repeat apart.
  const read = await call("GET", "/api/company/projects/tienda/team/taller-tienda/lessons");
  assert.equal(read.status, 200);
  const past = read.json.lessons[0].repeats.past as { source: string; task_title: string | null }[];
  assert.equal(past.find((r) => r.source === "qa")!.task_title, "Envío gratis");
  assert.ok((read.json.history as { kind: string }[]).some((h) => h.kind === "lesson_repeat_qa"));
});

// ---- PLA-I104-3: «Volverla revisión» and the PO's proposal

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const proposals = await import("../src/runner/review-proposals.js");

async function flaggedLesson(): Promise<{ lesson: string; key: string }> {
  const { lesson, key } = await seatWithLesson();
  await raw.query(`delete from review_requests; delete from review_checks`);
  await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('po-tienda', 'PO', 'po', 'bot', '{product}', $1, 'product-owner', 'claude_code')`, [pid]);
  return { lesson, key };
}
const flag = async (lesson: string, key: string) => {
  await watch.markRepeat(_db, lesson, { owner: true }, { task_key: key, words: "Otra vez el precio sin decimales en el cupón." });
  await watch.markRepeat(_db, lesson, { owner: true }, { task_key: key, words: "El resumen muestra 99.9." });
};
const mcp = async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(_db).connect(b);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(a);
  const tool = async (who: string, args: Json) => {
    const r = (await client.callTool({ name: "propose_check", arguments: { actor: { agent: who, session_id: `s-${who}` }, project: "tienda", ...args } })) as { content: { text: string }[] };
    return JSON.parse(r.content[0]!.text) as Json;
  };
  return { client, tool };
};
const PROPOSAL = { name: "Ningún precio sin dos decimales", what: "Que todo precio en pantalla pase por el mismo formato: dos decimales y el signo $.", runs_on: "product_test", message: "Hay un precio sin formato.\nUsa formatoPrecio(valor): da $99.90, nunca 99.9.", test_file: "test/precios.test.ts", why: "Corregiste lo mismo dos veces y QA una más." };

test("I104-3 #1: the button shows only on a flagged lesson and queues one PO turn", async () => {
  const { lesson, key } = await flaggedLesson();
  const woke: { agent: string; reason: string }[] = [];
  const wake: Parameters<typeof proposals.askCheck>[4] = { wake: async (_d, i) => (woke.push({ agent: i.agent.slug, reason: i.reason }), { runId: "22222222-2222-4222-8222-222222222222" }) };
  // Not flagged yet: the lesson's read offers nothing and asking is refused.
  let read = (await call("GET", "/api/company/projects/tienda/team/taller-tienda/lessons")).json.lessons[0];
  assert.equal(read.repeats.flagged, false);
  assert.equal(read.check, null);
  await assert.rejects(proposals.askCheck(_db, "tienda", lesson, { owner: true }, wake), (e: Error & { code?: string }) => e.code === "REVIEW_CHECK_STATE");
  await flag(lesson, key);
  // An agent never asks; the owner's press queues the PO once, with the lesson and its corrections.
  await assert.rejects(proposals.askCheck(_db, "tienda", lesson, { owner: false }, wake), (e: Error & { code?: string }) => e.code === "REVIEW_CHECK_OWNER_ONLY");
  const first = await proposals.askCheck(_db, "tienda", lesson, { owner: true }, wake);
  const second = await proposals.askCheck(_db, "tienda", lesson, { owner: true }, wake);
  assert.equal(woke.length, 1);
  assert.equal(woke[0]!.agent, "po-tienda");
  assert.match(woke[0]!.reason, /^\[revision\]/);
  assert.match(woke[0]!.reason, new RegExp(lesson));
  assert.match(woke[0]!.reason, /dos decimales/);
  assert.match(woke[0]!.reason, /El resumen muestra 99\.9/);
  assert.equal(second.request, first.request);
  assert.equal(second.queued, false);
  assert.equal((await raw.query(`select count(*)::int as n from review_requests where state = 'open'`)).rows[0].n, 1);
  read = (await call("GET", "/api/company/projects/tienda/team/taller-tienda/lessons")).json.lessons[0];
  assert.equal(read.repeats.flagged, true);
  assert.equal(read.check_asked, true);
  // Another project's lesson is not this project's to ask about; a Bearer never reaches the route.
  await assert.rejects(proposals.askCheck(_db, "libreta", lesson, { owner: true }, wake), (e: Error & { code?: string }) => e.code === "LESSON_NOT_FOUND");
  assert.equal((await call("POST", "/api/company/projects/tienda/revisiones/ask", { lesson }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 403);
  // A paused project queues nothing, and the request does not hold the button.
  await raw.query(`delete from review_requests`);
  const paused = await call("POST", "/api/company/projects/tienda/revisiones/ask", { lesson });
  assert.deepEqual({ queued: paused.json.queued, request: paused.json.request }, { queued: false, request: null });
  assert.equal((await call("GET", "/api/company/projects/tienda/team/taller-tienda/lessons")).json.lessons[0].check_asked, false);
  // The real queue: one run for the PO, with the request in its reason.
  await raw.query(`update projects set runs_paused = false where id = $1`, [pid]);
  const real = await call("POST", "/api/company/projects/tienda/revisiones/ask", { lesson });
  assert.equal(real.status, 200);
  const runs = (await raw.query(`select r.role, r.summary from agent_runs r join agents a on a.id = r.agent_id where a.slug = 'po-tienda'`)).rows;
  assert.equal(real.json.queued, true, JSON.stringify(real.json));
  assert.equal(runs.length, 1);
  assert.match(runs[0].summary, /\[revision\]/);
  // A second press while that run waits queues nothing more.
  assert.equal((await call("POST", "/api/company/projects/tienda/revisiones/ask", { lesson })).json.queued, false);
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs r join agents a on a.id = r.agent_id where a.slug = 'po-tienda'`)).rows[0].n, 1);
});

test("I104-3 #2: the PO's tool stores a proposed check; an agent cannot approve it", async () => {
  const { lesson, key } = await flaggedLesson();
  await flag(lesson, key);
  await proposals.askCheck(_db, "tienda", lesson, { owner: true }, { wake: async () => ({ runId: "22222222-2222-4222-8222-222222222222" }) });
  const { client, tool } = await mcp();
  assert.equal((await tool("taller-tienda", { lesson, ...PROPOSAL })).error, "REVIEW_CHECK_NOT_PO");
  assert.equal((await tool("po-tienda", { lesson: "11111111-1111-4111-8111-111111111111", ...PROPOSAL })).error, "LESSON_NOT_FOUND");
  // What a check never holds or runs.
  assert.deepEqual([(await tool("po-tienda", { lesson, ...PROPOSAL, runs_on: "plania_step" })).error, (await tool("po-tienda", { lesson, ...PROPOSAL, runs_on: "plania_step", command: "rm -rf node_modules" })).error], ["REVIEW_CHECK_INVALID", "REVIEW_CHECK_INVALID"]);
  // A made-up key shape, built here so no scanner reads it as one: the server refuses it before anything is stored.
  assert.match((await tool("po-tienda", { lesson, ...PROPOSAL, message: `Usa la llave ${["sk", "live"].join("-")}_${"a1b2".repeat(6)}` })).error, /^(SECRET_IN_TEXT|REVIEW_CHECK_INVALID)$/);
  const made = await tool("po-tienda", { lesson, ...PROPOSAL });
  assert.equal(made.check.state, "proposed");
  // Proposing again replaces the open proposal: one row, still proposed.
  const again = await tool("po-tienda", { lesson, ...PROPOSAL, name: "Precios con $ y dos decimales" });
  assert.equal(again.check.id, made.check.id);
  const rows = (await raw.query(`select state, name, runs_on, proposed_by, lesson_id, why from review_checks`)).rows;
  assert.deepEqual(rows, [{ state: "proposed", name: "Precios con $ y dos decimales", runs_on: "product_test", proposed_by: "po-tienda", lesson_id: lesson, why: PROPOSAL.why }]);
  assert.equal((await raw.query(`select state from review_requests`)).rows[0].state, "done");
  // The lesson's row and Revisiones both show it; the lesson is still active.
  const read = (await call("GET", "/api/company/projects/tienda/team/taller-tienda/lessons")).json.lessons[0];
  assert.deepEqual({ check: read.check.state, asked: read.check_asked, state: read.state }, { check: "proposed", asked: false, state: "active" });
  // No agent approves: not through the function, not through any MCP tool, not with a Bearer on the screen's route.
  await assert.rejects(proposals.decideCheck(_db, "tienda", made.check.id, "approve", { owner: false }), (e: Error & { code?: string }) => e.code === "REVIEW_CHECK_OWNER_ONLY");
  assert.ok(!(await client.listTools()).tools.some((t) => /check/.test(t.name) && /decide|approve|accept/.test(t.name)));
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/${made.check.id}/decide`, { action: "approve" }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 403);
  assert.equal((await raw.query(`select state from review_checks`)).rows[0].state, "proposed");
});

test("I104-3 #3: approving a product_test check creates one Taller ticket; approving a plania_step check makes it active", async () => {
  const { lesson, key } = await flaggedLesson();
  await flag(lesson, key);
  const { tool } = await mcp();
  const made = await tool("po-tienda", { lesson, ...PROPOSAL });
  const url = `/api/company/projects/tienda/revisiones/${made.check.id}/decide`;
  // «Todavía no» and «Editar» keep it a proposal.
  assert.equal((await call("POST", url, { action: "postpone" })).json.check.postponed, true);
  const edited = await call("POST", url, { action: "edit", name: "Precios con formato" });
  assert.deepEqual({ name: edited.json.check.name, state: edited.json.check.state }, { name: "Precios con formato", state: "proposed" });
  const before = (await raw.query(`select count(*)::int as n from tasks where project_id = $1`, [pid])).rows[0].n;
  const ok = await call("POST", url, { action: "approve" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.check.state, "active");
  const tasks = (await raw.query(`select key, title, status, work_type, scope from tasks where project_id = $1 and key = $2`, [pid, ok.json.check.task_key])).rows;
  assert.equal(tasks.length, 1);
  assert.deepEqual({ status: tasks[0].status, work: tasks[0].work_type }, { status: "Ready", work: "code" });
  assert.match(tasks[0].title, /Precios con formato/);
  assert.match(tasks[0].scope, /test\/precios\.test\.ts/);
  assert.equal((await raw.query(`select count(*)::int as n from tasks where project_id = $1`, [pid])).rows[0].n, before + 1);
  // A second press makes no second ticket.
  assert.equal((await call("POST", url, { action: "approve" })).json.error, "REVIEW_CHECK_STATE");
  assert.equal((await raw.query(`select count(*)::int as n from tasks where project_id = $1`, [pid])).rows[0].n, before + 1);
  // The lesson stays active until the check runs once (PLA-I104-4).
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active");

  // A Plania-side check: approved, it is active at once and makes no ticket. The owner may choose the place.
  await raw.query(`delete from review_checks`);
  const step = await tool("po-tienda", { lesson, ...PROPOSAL, runs_on: "plania_step", command: "! git diff HEAD~1 | grep -E '^\\+.*toFixed\\(1\\)'" });
  const stepUrl = `/api/company/projects/tienda/revisiones/${step.check.id}/decide`;
  const on = await call("POST", stepUrl, { action: "approve" });
  assert.deepEqual({ state: on.json.check.state, task: on.json.check.task_key, runs_on: on.json.check.runs_on }, { state: "active", task: null, runs_on: "plania_step" });
  assert.equal((await raw.query(`select count(*)::int as n from tasks where project_id = $1`, [pid])).rows[0].n, before + 1);
  // «Que siga como lección»: the proposal is put away and the lesson stays.
  await raw.query(`delete from review_checks`);
  const third = await tool("po-tienda", { lesson, ...PROPOSAL });
  const kept = await call("POST", `/api/company/projects/tienda/revisiones/${third.check.id}/decide`, { action: "keep-lesson" });
  assert.equal(kept.json.check.state, "retired");
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active");
});
