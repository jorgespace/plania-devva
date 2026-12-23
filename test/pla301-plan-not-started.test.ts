// PLA-301: an initiative woken with «Despertar» (not «Constrúyelo») never ran: the loop waited for the owner's go while
// the screen said «Taller la toma al terminar lo que hace» and the watchdog asked «Nadie mueve», which nothing answered.
// And a builder run that never reached the plan server (a server restart) counted as the worker's turn.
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
const { loopPass } = await import("../src/runner/loop/act.js");
const { CRASH_BACKOFF_MS } = await import("../src/runner/loop/model.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const { desired, turnOf: loopTurnOf, PLAN_UNREACHABLE } = await import("../src/runner/loop/model.js");
const { empezarIniciativa } = await import("../src/api/company-empezar.js");
const { StreamReader } = await import("../src/runner/stream.js");
const { initiativeStarted } = await import("../src/state/started.js");
const { cardActs, planWaits } = (await import(new URL("../ui/src/lib/etapas.ts", import.meta.url).href)) as Record<string, any>;
const { ahoraOf } = (await import(new URL("../ui/src/lib/paso-ficha.ts", import.meta.url).href)) as Record<string, any>;

const A = { actor: { agent: "test-agent", session_id: "s-pla301" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;
const MIN = 60_000;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let taller = "";
let n = 0;

const turnOfKey = async (key: string, now = new Date()) => (await projectEtapas(db, await findProject(db, "micasa"), now)).byTicket.get(key)!;

// An idea at Lista, woken with «Despertar» (or ordered with «Constrúyelo»), promoted to an initiative in Planning whose
// first step is Ready and the rest Backlog.
async function plan(go: "despertar" | "construir"): Promise<{ init: string; step1: string; step2: string }> {
  n += 1;
  const init = ((await writes.createTask(db, { project: "micasa", kind: "initiative", title: `Ver juntos ${n}`, scope: "PRD", summary: "s", next_action: "na" } as never, A)) as { key: string }).key;
  await raw.query(`update tasks set status = 'Planning' where key = $1`, [init]);
  const step = async (title: string, status: string) =>
    ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status, parent_key: init, work_type: "code" } as never, A)) as { key: string }).key;
  const step1 = await step(`Sala ${n}`, "Ready");
  const step2 = await step(`Chat ${n}`, "Backlog");
  const idea = (
    await raw.query(
      `insert into tasks (project_id, key, kind, title, status, stage, promoted_to, origin) values ($1, $2, 'idea', $3, 'Open', 'ready', $4, 'owner') returning id`,
      [pid, `MIC-IDEA9${n}`, `Idea ${n}`, init],
    )
  ).rows[0].id;
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, $4, '{"agent":"owner","session_id":"web"}'::jsonb, '{}'::jsonb)`, [
    pid,
    idea,
    `MIC-IDEA9${n}`,
    go === "despertar" ? "idea.despertar" : "pedido.construir",
  ]);
  return { init, step1, step2 };
}

async function run(key: string, status: string, opts: { stop?: string | null; ago?: number } = {}): Promise<string> {
  const id = randomUUID();
  const ago = opts.ago ?? 5;
  await raw.query(
    `insert into agent_runs (id, agent_id, project_id, role, status, summary, task_key, work_key, trigger, queued_at, started_at, ended_at, stop_reason)
     values ($1, $2, $3, 'taller', $4, 'x', $5, ${key ? "'task:' || $5" : "'general'"}, 'event', now() - make_interval(mins => $6), now() - make_interval(mins => $6), ${status === "running" ? "null" : "now()"}, $7)`,
    [id, taller, pid, status, key || null, ago, opts.stop ?? null],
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
  await raw.query(`update agents set max_parallel = null where id = $1`, [taller]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("one rule for «started»: Active or Shipping, or built from an idea the owner said «Constrúyelo» to (not On hold)", () => {
  assert.equal(initiativeStarted("Planning", false), false);
  assert.equal(initiativeStarted("Planning", true), true);
  assert.equal(initiativeStarted("Active", false), true);
  assert.equal(initiativeStarted("Shipping", false), true);
  assert.equal(initiativeStarted("On hold", true), false);
});

test("check 1: a step of an initiative woken with «Despertar» is the owner's turn (plan not started), and the loop agrees", async () => {
  const { step1 } = await plan("despertar");
  // A live run of the builder on something else: before, the step read «Taller la toma al terminar lo que hace».
  await run("", "running");
  const row = await turnOfKey(step1);
  assert.deepEqual(row.turn, { turn: "owner", card: "plan_not_started", detail: null });
  const state = await loadLoopState(db, new Date());
  const t = state.tasks.find((x) => x.key === step1)!;
  assert.equal(t.parentStarted, false);
  assert.deepEqual(loopTurnOf(state, t), { turn: "owner", why: "plan_not_started" });
  assert.equal(desired(state).some((w) => w.taskKey === step1), false, "the loop wants no run before the go");
});

test("check 2: the watchdog neither logs «the loop queues it» nor asks «Nadie mueve» on such a step", async () => {
  const { step1 } = await plan("despertar");
  const t0 = new Date();
  await sweepTurns(db, t0, ON);
  const s = await sweepTurns(db, new Date(t0.getTime() + 10 * MIN), ON);
  assert.deepEqual([s.nobody, s.healed, s.cards], [0, 0, 0]);
  assert.equal((await raw.query(`select count(*)::int as n from events where type in ('turn.healed', 'turn.unhealed') and task_key = $1`, [step1])).rows[0].n, 0);
  assert.equal((await raw.query(`select count(*)::int as n from questions q join tasks t on t.id = q.task_id where t.key = $1`, [step1])).rows[0].n, 0);
});

test("check 3: the step offers «Empezar la iniciativa» and says the initiative waits; pressing it makes the loop queue step 1", async () => {
  const { init, step1 } = await plan("despertar");
  const row = await turnOfKey(step1);
  assert.equal(planWaits(row), init);
  const acts = cardActs(row, { team: [], decisions: [] });
  assert.deepEqual(acts, [{ kind: "empezar", key: init }], "no «Hacer primero»: it would move nothing");
  const ahora = ahoraOf(row.etapa, { status: "Ready", delivery: false, now: Date.now(), planWaits: true }, "es");
  assert.equal(ahora.tone, "you");
  assert.equal(ahora.label, "Te toca");
  assert.match(ahora.text, /La iniciativa espera tu arranque/);

  const out = await empezarIniciativa(db, "micasa", init);
  assert.deepEqual(out, { key: init, status: "Active" });
  assert.equal((await raw.query(`select status from tasks where key = $1`, [init])).rows[0].status, "Active");
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.deepEqual(
    pass.queued.filter((q) => q.taskKey === step1).map((q) => q.rule),
    ["ready-taller"],
  );
  assert.equal((await turnOfKey(step1)).turn?.turn, "agent_queued");
  // A second press is refused with plain words.
  const again = await empezarIniciativa(db, "micasa", init);
  assert.equal("error" in again && again.error, "ALREADY_STARTED");
});

test("check 3: an initiative built with «Constrúyelo» is started: its step is not the owner's", async () => {
  const { step1 } = await plan("construir");
  const row = await turnOfKey(step1);
  assert.notEqual(row.turn?.turn === "owner" && row.turn.card, "plan_not_started");
  assert.equal(planWaits(row), null);
});

test("check 4: with a builder seat cap of 6 and one live run, a Ready step is not «busy» (no «la toma al terminar»)", async () => {
  const { init, step1 } = await plan("construir");
  await raw.query(`update tasks set status = 'Active' where key = $1`, [init]);
  await raw.query(`update agents set max_parallel = 6 where id = $1`, [taller]);
  await run("", "running");
  const free = await turnOfKey(step1);
  assert.notEqual(free.turn?.turn === "agent_queued" && free.turn.reason, "agent_busy");
  // At its cap it is busy.
  await raw.query(`update agents set max_parallel = 1 where id = $1`, [taller]);
  const full = await turnOfKey(step1);
  assert.equal(full.turn?.turn === "agent_queued" && full.turn.reason, "agent_busy");
});

test("check 7: a run whose plan server never came up is a lost wake: the loop queues the step again after a pause", async () => {
  // The stream: init says the plan server failed; the run looked for tools and ended «success».
  const r = new StreamReader();
  r.feed(`${JSON.stringify({ type: "system", subtype: "init", session_id: "x", mcp_servers: [{ name: "plania", status: "failed" }] })}\n`);
  r.feed(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 2, session_id: "x" })}\n`);
  r.end();
  assert.equal(r.planUnreachable(), true);
  const ok = new StreamReader();
  ok.feed(`${JSON.stringify({ type: "system", subtype: "init", mcp_servers: [{ name: "plania", status: "connected" }] })}\n`);
  assert.equal(ok.planUnreachable(), false);
  assert.equal(new StreamReader().planUnreachable(), false, "a stream with no init says nothing");

  const { init, step1 } = await plan("construir");
  await raw.query(`update tasks set status = 'Active' where key = $1`, [init]);
  await raw.query(`update tasks set status_changed_at = now() - interval '10 minutes' where key = $1`, [step1]);
  await run(step1, "fail", { stop: PLAN_UNREACHABLE, ago: 3 });
  const state = await loadLoopState(db, new Date());
  const t = state.tasks.find((x) => x.key === step1)!;
  assert.notDeepEqual(loopTurnOf(state, t), { turn: "owner", why: "failed" }, "not handed to the owner as failed");
  assert.ok(desired(state).some((w) => w.taskKey === step1), "still wanted");
  const before = Date.now();
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  const q = pass.queued.find((x) => x.taskKey === step1);
  assert.ok(q, "queued again");
  const nb = (await raw.query(`select not_before from agent_runs where id = $1`, [q!.runId])).rows[0].not_before as Date | null;
  assert.ok(nb && nb.getTime() >= before + CRASH_BACKOFF_MS - 5_000, "after a pause");
  // A run orphaned by a restart retries at once: the server is back by then (PLA-52 canary).
  await raw.query(`delete from agent_runs`);
  await run(step1, "fail", { stop: "orphaned", ago: 3 });
  const p2 = await loopPass(db, new Date(), { env: ON, source: "test" });
  const q2 = p2.queued.find((x) => x.taskKey === step1);
  assert.ok(q2, "queued again after an orphan");
  const nb2 = (await raw.query(`select not_before from agent_runs where id = $1`, [q2!.runId])).rows[0].not_before as Date | null;
  assert.ok(!nb2 || nb2.getTime() <= Date.now() + 5_000, "no pause after an orphan");
  // An ok run that did reach the plan server is the worker's turn, as before.
  await raw.query(`delete from agent_runs`);
  await run(step1, "ok", { ago: 3 });
  const s2 = await loadLoopState(db, new Date());
  assert.deepEqual(loopTurnOf(s2, s2.tasks.find((x) => x.key === step1)!), { turn: "owner", why: "failed" });
});

test("check 8: «the loop queues it» only when the loop wants the step; otherwise the owner's card at once", async () => {
  const { init, step1 } = await plan("construir");
  await raw.query(`update tasks set status = 'Active' where key = $1`, [init]);
  await raw.query(`update tasks set status_changed_at = now() - interval '30 minutes' where key = $1`, [step1]);
  const t0 = new Date();
  // Wanted (nothing ran on it), and no pass of the loop queued it in two minutes.
  // PLA-350: the watchdog no longer only says «the loop queues it»: it queues the step itself, and the log says so.
  await sweepTurns(db, t0, ON);
  assert.ok(desired(await loadLoopState(db, t0)).some((w) => w.taskKey === step1));
  await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON);
  let healed = (await raw.query(`select payload from events where type = 'turn.healed' and task_key = $1`, [step1])).rows;
  assert.equal(healed.length, 1);
  assert.deepEqual([healed[0].payload.heal, healed[0].payload.woke, healed[0].payload.skipped], ["wake", true, null]);
  assert.deepEqual((await raw.query(`select id::text, status from agent_runs where task_key = $1`, [step1])).rows, [{ id: healed[0].payload.run_id, status: "queued" }]);

  // Two crashed runs since it became Ready: the loop gives up on it, so the watchdog must not say it queues it.
  const { step1: other } = await plan("construir");
  await raw.query(`update tasks set status = 'Active' where key = (select parent.key from tasks c join tasks parent on parent.id = c.parent_id where c.key = $1)`, [other]);
  await raw.query(`update tasks set status_changed_at = now() - interval '30 minutes' where key = $1`, [other]);
  await run(other, "fail", { stop: PLAN_UNREACHABLE, ago: 20 });
  await run(other, "fail", { stop: "crash", ago: 10 });
  const t1 = new Date();
  await sweepTurns(db, t1, ON);
  const s = await sweepTurns(db, new Date(t1.getTime() + 3 * MIN), ON);
  healed = (await raw.query(`select payload from events where type = 'turn.healed' and task_key = $1`, [other])).rows;
  assert.equal(healed.length, 1);
  assert.equal(healed[0].payload.skipped, "the loop does not want it");
  assert.ok(s.cards >= 1, "the owner's card in the same pass");
  assert.equal((await raw.query(`select status from tasks where key = $1`, [other])).rows[0].status, "Needs owner");
});
