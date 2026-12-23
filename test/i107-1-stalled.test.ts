// PLA-I107-1: the step ficha reads whether a step is stuck: the seat whose runs ended holding it without moving it,
// how many in a row, since when and in which role (src/state/stalled.ts). Only past the loop's own limit.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { findProject, findTask, taskFull } = await import("../src/mcp/queries.js");
const { stalledOf } = await import("../src/state/stalled.js");

const A = { actor: { agent: "test-agent", session_id: "s-i107-1" } };
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let po = "";
let taller = "";

const ticket = async (title: string, status = "Ready") => ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status } as never, A)) as { key: string }).key;
const taskOf = async (key: string) => (await findTask(db, (await findProject(db, "micasa")).id, key))!;
async function held(key: string, agentId: string, slug: string, said: string, moved = false, minutesAgo = 0): Promise<void> {
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload, created_at)
     select project_id, id, key, 'turn.ended_holding', '{"agent":"plania","session_id":"system"}'::jsonb, $2::jsonb, now() - ($3 || ' minutes')::interval from tasks where key = $1`,
    [key, JSON.stringify({ agent: slug, agent_id: agentId, run_id: null, moved, said }), String(minutesAgo)],
  );
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  po = (await raw.query(`select id from agents where slug = 'po-micasa'`)).rows[0].id;
  taller = (await raw.query(`select id from agents where slug = 'taller-micasa'`)).rows[0].id;
});

beforeEach(async () => {
  await raw.query(`delete from events where type = 'turn.ended_holding'`);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("two runs of the PO in a row that did not move the step: stuck, with who, how many, since when and the last words", async () => {
  const key = await ticket("Abrir el PR del arreglo");
  await held(key, po, "po-micasa", "No puedo abrir el PR.", false, 30);
  await held(key, po, "po-micasa", "Sigo sin permiso para abrir el PR.", false, 5);
  const s = await stalledOf(db, await taskOf(key));
  assert.ok(s);
  assert.equal(s.agent.slug, "po-micasa");
  assert.equal(s.agent.role, "product-owner");
  assert.equal(s.turns, 2);
  assert.equal(s.said, "Sigo sin permiso para abrir el PR.");
  assert.ok(s.since && Date.now() - Date.parse(s.since) > 25 * 60_000, "since is the first turn of the row");
});

test("one turn is not stuck yet, a turn that moved the step starts over, and another seat starts its own row", async () => {
  const one = await ticket("Un intento");
  await held(one, taller, "taller-micasa", "a");
  assert.equal(await stalledOf(db, await taskOf(one)), null);

  const moved = await ticket("Se movió");
  await held(moved, taller, "taller-micasa", "a", false, 20);
  await held(moved, taller, "taller-micasa", "b", true, 10);
  await held(moved, taller, "taller-micasa", "c", false, 1);
  assert.equal(await stalledOf(db, await taskOf(moved)), null);

  const swap = await ticket("Cambió de asiento");
  await held(swap, po, "po-micasa", "a", false, 20);
  await held(swap, taller, "taller-micasa", "b", false, 10);
  await held(swap, taller, "taller-micasa", "c", false, 1);
  const s = await stalledOf(db, await taskOf(swap));
  assert.equal(s?.agent.role, "taller");
  assert.equal(s?.turns, 2);
});

test("a step that is not Ready or In progress is never stuck, and get_task's shape does not carry it", async () => {
  const key = await ticket("En el backlog", "Backlog");
  await held(key, po, "po-micasa", "a", false, 10);
  await held(key, po, "po-micasa", "b", false, 1);
  const t = await taskOf(key);
  assert.equal(await stalledOf(db, t), null);
  assert.equal("stalled" in (await taskFull(db, t)), false);
});
