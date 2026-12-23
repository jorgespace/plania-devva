// PLA-I74-5: the board reads each step's turn, so «Taller trabaja» never shows without a live run; the watchdog heals a
// step nobody's for over two minutes once (turn.healed), and raises an owner card when the heal did not take.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import * as React from "react";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
(globalThis as Record<string, unknown>).React = React;
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { projectEtapas } = await import("../src/api/etapa.js");
const { sweepTurns, resetTurnWatchForTests } = await import("../src/jobs/turns.js");
const { runSession } = await import("../src/runner/run-session.js");
const { loopPass } = await import("../src/runner/loop/act.js");
const { answer } = await import("../src/mcp/questions.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { isWorking, tonoOf } = (await import(new URL("../ui/src/lib/cosas.ts", import.meta.url).href)) as Record<string, any>;

const A = { actor: { agent: "test-agent", session_id: "s-turns" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;
const MIN = 60_000;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let taller = "";

const ticket = async (title: string) => ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready" } as never, A)) as { key: string }).key;
const turnOfKey = async (key: string, now = new Date()) => (await projectEtapas(db, await findProject(db, "micasa"), now)).byTicket.get(key)!;
// A Taller run that claimed the step and ended (ok) without freeing it: the PLA-167 hold.
async function heldByEndedRun(key: string, runStatus = "ok"): Promise<string> {
  const id = randomUUID();
  await raw.query(
    // PLA-I85-1: queued before it claimed the step, as a real run is (the loop reads the order).
    `insert into agent_runs (id, agent_id, project_id, role, status, summary, task_key, work_key, trigger, queued_at, started_at, ended_at)
     values ($1, $2, $3, 'taller', $4, 'listo', $5, 'task:' || $5, 'event', now() - interval '6 minutes', now() - interval '5 minutes', ${runStatus === "running" ? "null" : "now() - interval '1 minute'"})`,
    [id, taller, pid, runStatus, key],
  );
  await raw.query(
    `update tasks set status = 'In progress', owner = $2::jsonb, claimed_at = now() - interval '5 minutes', lease_until = now() + interval '25 minutes' where key = $1`,
    [key, JSON.stringify({ agent: "taller-micasa", session_id: runSession(id) })],
  );
  return id;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`update projects set runs_paused = false where slug = 'micasa' returning id`)).rows[0].id;
  taller = (await raw.query(`select id from agents where slug = 'taller-micasa'`)).rows[0].id;
});

beforeEach(async () => {
  resetTurnWatchForTests();
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from questions`);
  await raw.query(`update tasks set status = 'Won''t do', owner = null, claimed_at = null, lease_until = null where project_id = $1 and kind = 'ticket'`, [pid]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("a step an ended run still holds is not worked: no live stage, nobody's turn, and the board does not say it is worked", async () => {
  const key = await ticket("Paso que nadie suelta");
  await heldByEndedRun(key);
  const row = await turnOfKey(key);
  assert.equal(row.etapa.etapa, "sin_dueno");
  assert.equal(row.etapa.live, false);
  assert.equal(row.turn?.turn, "nobody");
  assert.equal(row.turn?.turn === "nobody" && row.turn.why, "held_by_ended_run");
  assert.equal(isWorking(row), false);
  assert.notEqual(tonoOf(row, false), "vivo");
  // Before the turn, a stale etapa.live alone read as worked; with the turn it does not.
  assert.equal(isWorking({ ...row, etapa: { ...row.etapa, live: true } }), false);
});

test("with a live run the same step is the agent's: working, and the board says so", async () => {
  const key = await ticket("Paso en obra");
  await heldByEndedRun(key, "running");
  const row = await turnOfKey(key);
  assert.equal(row.turn?.turn, "agent_working");
  assert.equal(row.etapa.live, true);
  assert.equal(tonoOf(row, false), "vivo");
});

// PLA-I85-1: the watchdog wakes nobody any more: the loop frees the hold and queues the agent (rule held-by-ended-run).
// The watchdog still logs the gap once (turn.healed, heal "loop") and raises one owner card when it lasts.
test("the watchdog waits two minutes, logs the gap once (turn.healed, heal loop), the loop frees and wakes, then one owner card", async () => {
  const key = await ticket("Paso atorado");
  await heldByEndedRun(key);
  const t0 = new Date();

  let s = await sweepTurns(db, t0, ON);
  assert.equal(s.nobody, 1);
  assert.equal(s.healed, 0, "not before two minutes");

  s = await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  assert.equal(s.healed, 1);
  const healed = (await raw.query(`select payload from events where type = 'turn.healed' and task_key = $1`, [key])).rows;
  assert.equal(healed.length, 1);
  assert.equal(healed[0].payload.reason, "held_by_ended_run");
  assert.equal(healed[0].payload.heal, "loop");
  assert.equal(healed[0].payload.released, false);
  assert.equal(healed[0].payload.woke, false);
  assert.equal((await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status, "In progress", "the watchdog releases nothing");
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs where status = 'queued'`)).rows[0].n, 0, "and wakes nobody");
  // One loop pass frees the hold and queues the agent that held it.
  const pass = await loopPass(db, new Date(t0.getTime() + 3 * MIN), { env: ON, source: "test" });
  assert.deepEqual(pass.queued.map((q) => [q.taskKey, q.rule]), [[key, "held-by-ended-run"]]);
  const t = (await raw.query(`select status, owner from tasks where key = $1`, [key])).rows[0];
  assert.deepEqual([t.status, t.owner], ["Ready", null]);
  const queued = (await raw.query(`select status, task_key from agent_runs where status = 'queued'`)).rows;
  assert.deepEqual(queued, [{ status: "queued", task_key: key }]);
  assert.equal((await turnOfKey(key)).turn?.turn, "agent_queued", "a run is queued for it");

  // The woken run never comes (dropped): the step is nobody's again. No second heal inside the window.
  await raw.query(`delete from agent_runs where status = 'queued'`);
  s = await sweepTurns(db, new Date(t0.getTime() + 4 * MIN), ON);
  s = await sweepTurns(db, new Date(t0.getTime() + 7 * MIN), ON);
  assert.equal(s.healed, 0);
  assert.equal(s.cards, 1);
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.healed' and task_key = $1`, [key])).rows[0].n, 1);
  const q = (await raw.query(`select q.question, q.human_only from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows;
  assert.equal(q.length, 1);
  assert.equal(q[0].human_only, true);
  assert.match(q[0].question, /^Nadie mueve «Paso atorado»: estaba listo y nadie lo tomó\. Plania lo intentó y el paso sigue quieto\./);
  assert.doesNotMatch(q[0].question, /MIC-|[A-Z]{2,}-\d/, "no ticket key in the owner's words");
  assert.equal((await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status, "Needs owner");
  assert.equal((await turnOfKey(key)).turn?.turn, "owner");

  s = await sweepTurns(db, new Date(t0.getTime() + 12 * MIN), ON);
  assert.deepEqual([s.healed, s.cards], [0, 0], "the owner's turn now: nothing more");
});

test("PLA-337: a step with an open operator card is stuck on Plania, and its card says so instead of «nobody took it»", async () => {
  const { operatorCard } = await import("../src/mcp/ask-guard.js");
  const key = await ticket("Paso con bloqueo");
  const p = await findProject(db, "micasa");
  assert.ok(await operatorCard(db, p, { key, title: "Paso con bloqueo" }, "¿Me dejas reemplazar ese cambio ya subido?", ["replacing pushed work"]));
  await heldByEndedRun(key);
  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  await loopPass(db, new Date(t0.getTime() + 3 * MIN), { env: ON, source: "test" });
  await raw.query(`delete from agent_runs where status = 'queued'`);
  await sweepTurns(db, new Date(t0.getTime() + 4 * MIN), ON);
  await sweepTurns(db, new Date(t0.getTime() + 7 * MIN), ON);
  const q = (await raw.query(`select q.question from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows;
  assert.equal(q.length, 1);
  assert.match(q[0].question, /^«Paso con bloqueo» está detenido por un problema técnico de Plania, no de tu app/);
  assert.doesNotMatch(q[0].question, /nadie lo tomó|MIC-|[A-Z]{2,}-\d/);
  assert.equal((await raw.query(`select payload from events where type = 'turn.unhealed' and task_key = $1`, [key])).rows[0].payload.technical, true);
});

test("PLA-264: while the plan guard holds every run, a waiting step gets no «Nadie mueve» card and stays Ready", async () => {
  const key = await ticket("Espera al plan");
  await heldByEndedRun(key);
  // A seven-day warning at 80 %, over the 70 % guard: every new run is held until the week's reset.
  await raw.query(
    `insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at, seven_day_resets_at, warning_window, windows_allowed)
     values (now(), 'stream', 'allowed_warning', 5, 80, now() + interval '3 hours', now() + interval '5 days', 'seven_day', true)`,
  );
  try {
    const t0 = new Date();
    await sweepTurns(db, t0, ON);
    let s = await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
    assert.equal(s.healed, 1);
    const healed = (await raw.query(`select payload from events where type = 'turn.healed' and task_key = $1`, [key])).rows;
    assert.equal(healed.length, 1);
    assert.equal(healed[0].payload.reason, "plan_guard");
    assert.ok(healed[0].payload.hold_until, "the time the hold ends");
    s = await sweepTurns(db, new Date(t0.getTime() + 7 * MIN), ON);
    s = await sweepTurns(db, new Date(t0.getTime() + 12 * MIN), ON);
    assert.equal(s.cards, 0);
    assert.equal((await raw.query(`select count(*)::int as n from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows[0].n, 0, "no card blames the team");
    assert.notEqual((await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status, "Needs owner", "the step is not taken away from its run");
  } finally {
    await raw.query(`delete from plan_readings`);
  }
});

test("a step with a live run, a queued run or an owner's question is never healed", async () => {
  const working = await ticket("En obra");
  await heldByEndedRun(working, "running");
  const asked = await ticket("Con pregunta");
  await raw.query(`insert into questions (project_id, task_id, question, asked_by) select project_id, id, '¿Cuál?', '{"agent":"po","session_id":"s"}'::jsonb from tasks where key = $1`, [asked]);
  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  const s = await sweepTurns(db, new Date(t0.getTime() + 5 * MIN), ON);
  assert.equal(s.healed, 0);
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.healed' and task_key in ($1, $2)`, [working, asked])).rows[0].n, 0);
});

test("with wakes off the watchdog does nothing", async () => {
  const key = await ticket("Sin despertar");
  const t0 = new Date();
  await sweepTurns(db, t0, {});
  const s = await sweepTurns(db, new Date(t0.getTime() + 5 * MIN), {});
  assert.deepEqual(s, { projects: 0, items: 0, nobody: 0, healed: 0, cards: 0 });
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.healed' and task_key = $1`, [key])).rows[0].n, 0);
});

// PLA-188: a Taller run claimed the step, could not finish, wrote a warn result and set it back to Ready itself.
async function handedBack(key: string, opts: { cite?: string; citeBy?: string } = {}) {
  const id = randomUUID();
  const session = runSession(id);
  await raw.query(
    `insert into agent_runs (id, agent_id, project_id, role, status, summary, task_key, work_key, trigger, started_at, ended_at)
     values ($1, $2, $3, 'taller', 'ok', 'ok: success, 9 turns', $4, 'task:' || $4, 'event', now() - interval '10 minutes', now() - interval '1 minute')`,
    [id, taller, pid, key],
  );
  await raw.query(`update tasks set status = 'Ready', owner = null, lease_until = null, status_changed_at = now() - interval '2 minutes' where key = $1`, [key]);
  await moveToReady(key, session, "2 minutes");
  if (opts.cite !== undefined)
    await raw.query(
      `insert into results (task_id, kind, verdict, cite, actor, created_at) select id, 'verify', 'warn', $2, jsonb_build_object('agent', 'taller-micasa', 'session_id', $3::text), now() - interval '3 minutes' from tasks where key = $1`,
      [key, opts.cite, opts.citeBy ?? session],
    );
  return session;
}
const moveToReady = (key: string, session: string, ago: string) =>
  raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload, created_at)
     select project_id, id, key, 'task.status', jsonb_build_object('agent', 'x', 'session_id', $2::text), '{"from":"In progress","to":"Ready"}'::jsonb, now() - $3::interval from tasks where key = $1`,
    [key, session, ago],
  );

test("a step a run handed back with a reason is not «nobody took it»: no second wake, and the card quotes the run (PLA-188)", async () => {
  const key = await ticket("Arreglar la construcción");
  await handedBack(key, { cite: "No pude reproducir el fallo: sin acceso al log del build del host (MIC-12)." });
  const row = await turnOfKey(key);
  assert.equal(row.turn?.turn === "nobody" && row.turn.why, "handed_back");
  assert.equal(row.turn?.turn === "nobody" && row.turn.heal.kind, "none");

  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  let s = await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  assert.equal(s.healed, 1);
  const healed = (await raw.query(`select payload from events where type = 'turn.healed' and task_key = $1`, [key])).rows;
  assert.deepEqual([healed[0].payload.reason, healed[0].payload.heal, healed[0].payload.woke], ["handed_back", "none", false]);
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs where status = 'queued'`)).rows[0].n, 0, "the same agent is not woken again");

  s = await sweepTurns(db, new Date(t0.getTime() + 6 * MIN), ON);
  assert.equal(s.cards, 1);
  const q = (await raw.query(`select q.question from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows;
  assert.equal(q.length, 1);
  assert.match(q[0].question, /^.+ tomó «Arreglar la construcción» y lo devolvió sin terminar\. Dijo: «No pude reproducir el fallo: sin acceso al log del build del host»\. /);
  assert.doesNotMatch(q[0].question, /nadie lo tomó|despertó/);
  assert.doesNotMatch(q[0].question, /MIC-|[A-Z]{2,}-\d/, "no ticket key in the owner's words");
});

// PLA-321: the watchdog's question quotes the step's title. A title naming a tool made ask refuse it as technical every
// minute (one operator card got ~4,400 identical notes), and the stuck step never reached the owner.
test("PLA-321: a step whose title names a tool still reaches the owner; a refused question is not asked again every tick", async () => {
  const key = await ticket("Correr npm run format:check en la tienda");
  await handedBack(key, { cite: "No pude terminar." });
  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  const s = await sweepTurns(db, new Date(t0.getTime() + 6 * MIN), ON);
  assert.equal(s.cards, 1, "the owner gets the card");
  const q = (await raw.query(`select q.id, q.question from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows;
  assert.equal(q.length, 1);
  assert.match(q[0].question, /npm run format:check/);
  // The owner answers; the step goes back to Ready and the card's window is over. Each time the same question comes up
  // again it is refused (already answered): asked once, then left alone on the next ticks.
  const answerAll = async () => {
    await raw.query(`update questions set answer = 'Ya', answered_at = now(), answered_by = '{"agent":"owner","session_id":"web","machine":"screen"}'::jsonb where answered_at is null and task_id = (select id from tasks where key = $1)`, [key]);
    await raw.query(`delete from events where type = 'turn.unhealed' and task_key = $1`, [key]);
    await raw.query(`update tasks set status = 'Ready' where key = $1`, [key]);
  };
  await answerAll();
  await sweepTurns(db, new Date(t0.getTime() + 7 * MIN), ON); // the step's reason is new: its own question
  await answerAll();
  for (const m of [10, 11, 12]) await sweepTurns(db, new Date(t0.getTime() + m * MIN), ON);
  const refused = (await raw.query(`select payload from events where type = 'turn.refused' and task_key = $1`, [key])).rows;
  assert.equal(refused.length, 1, "asked once, then not again on the next ticks");
  assert.equal(refused[0].payload.error, "QUESTION_ALREADY_ANSWERED");
  assert.equal((await raw.query(`select count(*)::int as n from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows[0].n, 2, "no new question");
});

// PLA-I99-7: Taller took the step twice in a row and each run ended ok still holding it, nothing done (what finishRun
// records as turn.ended_holding, src/runner/held-turns.ts). said: the last run's closing lines.
async function stalledTwice(key: string, said: string): Promise<void> {
  const id = await heldByEndedRun(key);
  for (const text of ["Primer intento, sin poder subirlo.", said])
    await raw.query(
      `insert into events (project_id, task_id, task_key, type, actor, payload)
       select project_id, id, key, 'turn.ended_holding', '{"agent":"plania","session_id":"system"}'::jsonb, $2::jsonb from tasks where key = $1`,
      [key, JSON.stringify({ agent: "taller-micasa", agent_id: taller, run_id: id, moved: false, said: text })],
    );
}
const questionsOf = async (key: string) =>
  (await raw.query(`select q.id, q.question, q.human_only, q.answered_at from questions q join tasks t on t.id = q.task_id where t.key = $1 order by q.asked_at`, [key])).rows as { id: string; question: string; human_only: boolean; answered_at: Date | null }[];
const count = (text: string, part: string) => text.split(part).length - 1;

test("PLA-I99-7: a step its seat stalled on twice is not woken again; one card at once quotes the last run's closing lines", async () => {
  const key = await ticket("Subir el cambio de precios");
  await stalledTwice(key, "No pude subir el cambio: el permiso fue denegado (MIC-12).");
  const row = await turnOfKey(key);
  assert.deepEqual(row.turn?.turn === "nobody" && [row.turn.why, row.turn.heal.kind, row.turn.agent, row.turn.detail], ["no_progress", "none", "taller-micasa", "No pude subir el cambio: el permiso fue denegado (MIC-12)."]);
  assert.equal(isWorking(row), false);
  // The loop wants no third run: nothing is freed, nothing queued.
  const t0 = new Date();
  assert.deepEqual((await loopPass(db, t0, { env: ON, source: "test" })).queued, []);
  assert.equal((await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status, "In progress");

  let s = await sweepTurns(db, t0, ON);
  assert.deepEqual([s.nobody, s.cards], [1, 0], "not before two minutes");
  // No heal can take (the seat already had its two runs): the card comes with the log line, not two minutes later.
  s = await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  assert.equal(s.cards, 1);
  const healed = (await raw.query(`select payload from events where type = 'turn.healed' and task_key = $1`, [key])).rows;
  assert.deepEqual(healed.map((h) => [h.payload.reason, h.payload.heal, h.payload.woke]), [["no_progress", "none", false]]);
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs where status = 'queued'`)).rows[0].n, 0, "nobody is woken");

  const q = await questionsOf(key);
  assert.equal(q.length, 1);
  assert.equal(q[0]!.human_only, true);
  assert.match(
    q[0]!.question,
    /^.+ tomó «Subir el cambio de precios» dos veces seguidas y terminó sin moverlo\. Lo último que dijo: «No pude subir el cambio: el permiso fue denegado»\. Plania no lo vuelve a despertar hasta que algo cambie\. Dile qué hacer, o muévelo tú\.$/,
  );
  assert.equal(count(q[0]!.question, "Lo último que dijo"), 1, "quoted once");
  assert.equal(count(q[0]!.question, "el permiso fue denegado"), 1, "quoted once");
  assert.doesNotMatch(q[0]!.question, /Primer intento/, "the last run's words, not an earlier one's");
  assert.doesNotMatch(q[0]!.question, /MIC-|[A-Z]{2,}-\d|nadie lo tomó|despertó a/, "no ticket key, and not the «nobody took it» card");
  assert.equal((await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status, "Needs owner");
  assert.equal((await turnOfKey(key)).turn?.turn, "owner");
  for (const m of [4, 5, 12]) {
    s = await sweepTurns(db, new Date(t0.getTime() + m * MIN), ON);
    assert.deepEqual([s.healed, s.cards], [0, 0], "the owner's turn now: one card, nothing more");
  }
});

test("PLA-I99-7: a step that stalls again after the owner answered its card gets a new card, not QUESTION_ALREADY_ANSWERED", async () => {
  const key = await ticket("Publicar la lista de precios");
  await stalledTwice(key, "El permiso fue denegado.");
  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  let q = await questionsOf(key);
  assert.equal(q.length, 1);

  // The owner answers on screen: the step is Ready again, the count starts again and Taller is woken once.
  await answer(db, { project: "micasa", question_id: q[0]!.id, answer: "Continúa." }, webCtx);
  assert.deepEqual((await raw.query(`select status, owner from tasks where key = $1`, [key])).rows[0], { status: "Ready", owner: null });
  let pass = await loopPass(db, new Date(t0.getTime() + 4 * MIN), { env: ON, source: "test" });
  assert.deepEqual(pass.queued.map((x) => [x.taskKey, x.rule]), [[key, "ready-taller"]]);
  await sweepTurns(db, new Date(t0.getTime() + 4 * MIN), ON);

  // The woken run and the one after it end the same way: stalled again, inside the first card's window.
  await raw.query(`delete from agent_runs where status = 'queued'`);
  await stalledTwice(key, "Sigue denegado el permiso.");
  pass = await loopPass(db, new Date(t0.getTime() + 5 * MIN), { env: ON, source: "test" });
  assert.deepEqual(pass.queued, [], "no third run this time either");
  let s = await sweepTurns(db, new Date(t0.getTime() + 5 * MIN), ON);
  assert.equal(s.cards, 0);
  s = await sweepTurns(db, new Date(t0.getTime() + 8 * MIN), ON);
  assert.equal(s.cards, 1, "a new card, though the window of the first is not over");
  q = await questionsOf(key);
  assert.equal(q.length, 2);
  assert.match(q[1]!.question, /^Otra vez: .+ tomó «Publicar la lista de precios» dos veces seguidas y terminó sin moverlo\. Lo último que dijo: «Sigue denegado el permiso»\. /);
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.refused' and task_key = $1`, [key])).rows[0].n, 0, "nothing was refused");
  assert.equal((await turnOfKey(key)).turn?.turn, "owner", "never left with nobody's turn");

  // The plain «Nadie mueve» too: he answers, Taller has its run, ends without taking the step, and it is nobody's again.
  await answer(db, { project: "micasa", question_id: q[1]!.id, answer: "Inténtalo otra vez." }, webCtx);
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, summary, task_key, work_key, trigger, queued_at, started_at, ended_at)
     values ($1, $2, 'taller', 'ok', 'listo', $3, 'task:' || $3, 'event', now(), now(), now())`,
    [taller, pid, key],
  );
  assert.deepEqual((await loopPass(db, new Date(t0.getTime() + 9 * MIN), { env: ON, source: "test" })).queued, [], "its worker had its turn");
  await sweepTurns(db, new Date(t0.getTime() + 9 * MIN), ON);
  s = await sweepTurns(db, new Date(t0.getTime() + 12 * MIN), ON);
  assert.equal(s.cards, 1);
  q = await questionsOf(key);
  assert.equal(q.length, 3);
  assert.match(q[2]!.question, /^Otra vez: Nadie mueve «Publicar la lista de precios»: estaba listo y nadie lo tomó\./);
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.refused' and task_key = $1`, [key])).rows[0].n, 0);
  // While he has not answered, no card is added.
  for (const m of [13, 14, 20]) assert.equal((await sweepTurns(db, new Date(t0.getTime() + m * MIN), ON)).cards, 0);
  assert.equal((await questionsOf(key)).length, 3);
});

test("only the run's own move and its own result count: a later move by someone else is woken as before (PLA-188)", async () => {
  // A warn written by another session is not what this run said; the runner's summary is not either.
  const other = await ticket("Con un aviso ajeno");
  await handedBack(other, { cite: "aviso de otra sesión", citeBy: "s-other" });
  const t1 = (await turnOfKey(other)).turn;
  assert.deepEqual(t1?.turn === "nobody" && [t1.why, t1.detail], ["handed_back", null]);
  // The owner (or a heal) moved it to Ready after the run: the newest move is not a hand-back.
  const later = await ticket("Listo más tarde");
  await handedBack(later, { cite: "algo" });
  await moveToReady(later, "s-owner", "30 seconds");
  const t2 = (await turnOfKey(later)).turn;
  assert.equal(t2?.turn === "nobody" && t2.why, "not_woken");
  // Handed back once, taken again, and the second hold's lease ran out: the reaper's Ready is not the old hand-back.
  const reaped = await ticket("Reservado otra vez");
  await handedBack(reaped, { cite: "la primera vez" });
  await raw.query(`update tasks set status_changed_at = now() where key = $1`, [reaped]);
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'claim.expired', '{"agent":"plania","session_id":"system"}'::jsonb, '{"from":"In progress","to":"Ready"}'::jsonb from tasks where key = $1`,
    [reaped],
  );
  const t3 = (await turnOfKey(reaped)).turn;
  assert.equal(t3?.turn === "nobody" && t3.why, "not_woken");
  // A PO's run making a Taller step Ready is the PO's job, not a hand-back: Taller is still woken for it.
  const poId = (await raw.query(`select id from agents where role = 'product-owner' limit 1`)).rows[0]?.id;
  assert.ok(poId, "the seed has a product owner");
  const byPo = await ticket("Listo por el PO");
  const runId = randomUUID();
  await raw.query(`insert into agent_runs (id, agent_id, project_id, role, status, task_key, work_key, trigger, started_at, ended_at) values ($1, $2, $3, 'product-owner', 'ok', $4, 'task:' || $4, 'event', now(), now())`, [runId, poId, pid, byPo]);
  await raw.query(`update tasks set status_changed_at = now() where key = $1`, [byPo]);
  await moveToReady(byPo, runSession(runId), "0 seconds");
  const t4 = (await turnOfKey(byPo)).turn;
  assert.equal(t4?.turn === "nobody" && t4.why, "not_woken");
  // With nothing said, the card still names the hand-back, with no quote and no «despertó».
  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  await sweepTurns(db, new Date(t0.getTime() + 6 * MIN), ON);
  const q = (await raw.query(`select q.question from questions q join tasks t on t.id = q.task_id where t.key = $1`, [other])).rows;
  assert.equal(q.length, 1);
  assert.match(q[0].question, /tomó «Con un aviso ajeno» y lo devolvió sin terminar\. Plania no lo vuelve/);
});

test("Taller setting its own step back to Ready does not queue a wake for Taller; another session's move does (PLA-188)", async () => {
  const { setTask } = writes as unknown as { setTask: (...a: unknown[]) => Promise<unknown> };
  const before = process.env.PLANIA_EVENT_WAKES;
  process.env.PLANIA_EVENT_WAKES = "1";
  try {
    const moveBack = async (title: string, actor: { agent: string; session_id: string }) => {
      const key = await ticket(title);
      // PLA-I85-1: the loop queued Taller on the new Ready ticket; that wake is not the one under test.
      await raw.query(`delete from agent_runs where task_key = $1 and status = 'queued'`, [key]);
      await raw.query(`delete from events where type = 'wake.queued' and task_key = $1`, [key]);
      const v = (await raw.query(`update tasks set status = 'In progress', owner = $2::jsonb, lease_until = now() + interval '20 minutes' where key = $1 returning version`, [key, JSON.stringify(actor)])).rows[0].version;
      await setTask(db, { project: "micasa", key, status: "Ready", version: v } as never, { actor });
      return key;
    };
    const wakes = async (key: string) => (await raw.query(`select count(*)::int as n from events where type = 'wake.queued' and task_key = $1`, [key])).rows[0].n;
    // The run is over by the time its write lands (as in a run's last calls): nothing coalesces the wake away.
    const id = randomUUID();
    await raw.query(
      `insert into agent_runs (id, agent_id, project_id, role, status, task_key, work_key, trigger, started_at, ended_at) values ($1, $2, $3, 'taller', 'ok', 'x', 'task:x', 'event', now(), now())`,
      [id, taller, pid],
    );
    const own = await moveBack("Devuelto por su run", { agent: "taller-micasa", session_id: runSession(id) });
    assert.equal(await wakes(own), 0, "no wake for the agent that handed it back");
    assert.equal(((await turnOfKey(own)).turn as { why?: string }).why, "handed_back");
    const others = await moveBack("Devuelto por otra sesión", A.actor);
    assert.equal(await wakes(others), 1, "a move by another session still wakes Taller");
  } finally {
    if (before === undefined) delete process.env.PLANIA_EVENT_WAKES;
    else process.env.PLANIA_EVENT_WAKES = before;
  }
});

// PLA-I87-14: an owner's request split into a build step sat In review with no PR while Taller rebuilt the step; the
// watchdog read it as overdue and asked the owner «Nadie mueve … espera algo de fuera». It waits on its step now.
test("an owner's request in review waits on the step it was split into: no heal, no owner card (PLA-I87-14)", async () => {
  const req = await ticket("Total de clientes junto al título");
  await raw.query(`update tasks set origin = 'owner', work_type = 'ops', status = 'In review', status_changed_at = now() - interval '2 hours' where key = $1`, [req]);
  const step = await ticket("Clientes: total junto al título");
  await raw.query(`insert into threads (kind, project_id) values ('project', $1) on conflict do nothing`, [pid]);
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = $1`, [pid])).rows[0].id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, proposal) values ($1, 'po-micasa', 'product-owner', 'plan', $2::jsonb)`, [
    thread,
    JSON.stringify({ kind: "plan", order: req, steps: [{ title: "Clientes: total junto al título" }], created: [step], needs_approval: false }),
  ]);
  const row = await turnOfKey(req);
  assert.equal(row.turn?.turn, "agent_queued");
  assert.equal(row.turn?.turn === "agent_queued" && row.turn.reason, "waits_step");
  assert.equal(row.turn?.turn === "agent_queued" && row.turn.detail, "Clientes: total junto al título");
  const t0 = new Date();
  for (const m of [0, 3, 7, 40]) await sweepTurns(db, new Date(t0.getTime() + m * MIN), ON);
  assert.equal((await raw.query(`select count(*)::int as n from questions q join tasks t on t.id = q.task_id where t.key = $1`, [req])).rows[0].n, 0);
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.healed' and task_key = $1`, [req])).rows[0].n, 0);

  // Once the step is closed the request no longer waits on it: its own rule applies again.
  await raw.query(`update tasks set status = 'Merged' where key = $1`, [step]);
  const after = (await turnOfKey(req)).turn;
  assert.ok(!(after?.turn === "agent_queued" && after.reason === "waits_step"));
});
