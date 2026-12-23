// PLA-I107-3: the ways out of a stuck step (src/api/destrabar.ts). Each one answers the step's open card and moves the
// step in one write, and the step is not stuck any more. «Lo hago yo» leaves it to the owner: the loop wakes nobody.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { findProject, findTask } = await import("../src/mcp/queries.js");
const { stalledOf } = await import("../src/state/stalled.js");
const { destrabar, salidasOf } = await import("../src/api/destrabar.js");
const { loopPass } = await import("../src/runner/loop/act.js");

const A = { actor: { agent: "test-agent", session_id: "s-i107-3" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
const seat: Record<string, string> = {};

const ticket = async (title: string) => ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready" } as never, A)) as { key: string }).key;
const taskOf = async (key: string) => (await findTask(db, (await findProject(db, "micasa")).id, key))!;
const row = async (key: string) =>
  (await raw.query(`select t.status, t.work_type, a.slug as owner from tasks t left join agents a on a.id = t.owner_agent where t.key = $1`, [key])).rows[0] as { status: string; work_type: string; owner: string | null };
const openQuestions = async (key: string) => (await raw.query(`select count(*)::int as n from questions q join tasks t on t.id = q.task_id where t.key = $1 and q.answered_at is null`, [key])).rows[0].n as number;

/** A step owned by this seat, which it took twice without moving it, and the watchdog's card on it. */
async function stuck(title: string, slug: string, status = "Ready"): Promise<string> {
  const key = await ticket(title);
  await raw.query(`update tasks set owner_agent = $2, work_type = 'ops' where key = $1`, [key, seat[slug]]);
  for (const [said, min] of [["a", 20], ["No puedo seguir.", 5]] as const)
    await raw.query(
      `insert into events (project_id, task_id, task_key, type, actor, payload, created_at)
       select project_id, id, key, 'turn.ended_holding', '{"agent":"plania","session_id":"system"}'::jsonb, $2::jsonb, now() - ($3 || ' minutes')::interval from tasks where key = $1`,
      [key, JSON.stringify({ agent: slug, agent_id: seat[slug], run_id: null, moved: false, said }), String(min)],
    );
  await raw.query(
    `insert into questions (project_id, task_id, question, human_only, asked_by)
     select project_id, id, $2, true, '{"agent":"plania","session_id":"system"}'::jsonb from tasks where key = $1`,
    [key, `${slug} tomó «${title}» dos veces seguidas y terminó sin moverlo.`],
  );
  if (status !== "Ready") await raw.query(`update tasks set status = $2 where key = $1`, [key, status]);
  assert.ok(await stalledOf(db, await taskOf(key)), "stuck before");
  return key;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`update projects set runs_paused = false where slug = 'micasa' returning id`)).rows[0].id;
  for (const s of ["po-micasa", "taller-micasa", "ceo"]) seat[s] = (await raw.query(`select id from agents where slug = $1`, [s])).rows[0].id;
});

beforeEach(async () => {
  await raw.query(`delete from agent_runs`);
  await raw.query(`update tasks set status = 'Won''t do', owner = null, claimed_at = null, lease_until = null where project_id = $1 and kind = 'ticket'`, [pid]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("PLA-I107-3: the ways out depend on who could not go on", () => {
  assert.deepEqual(salidasOf("product-owner"), ["taller", "yo", "descartar"]);
  assert.deepEqual(salidasOf("taller"), ["po", "yo", "descartar"]);
  assert.deepEqual(salidasOf(null), ["yo", "descartar"]);
});

test("PLA-I107-3: «Pasarlo a Taller» answers the card and leaves the step Taller's, code, ready; Taller is woken", async () => {
  const key = await stuck("Abrir el PR del arreglo", "po-micasa");
  const out = await destrabar(db, "micasa", key, "taller");
  assert.equal((out as { moved?: boolean }).moved, true);
  assert.deepEqual(await row(key), { status: "Ready", work_type: "code", owner: "taller-micasa" });
  assert.equal(await openQuestions(key), 0);
  assert.equal(await stalledOf(db, await taskOf(key)), null, "not stuck any more");
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.ok(pass.queued.some((q) => q.taskKey === key), "Taller is queued for it");
});

test("PLA-I107-3: «Devolverlo al PO» for a step Taller could not go on, from In progress back to Ready", async () => {
  const key = await stuck("Cambio que Taller no sube", "taller-micasa", "In progress");
  await destrabar(db, "micasa", key, "po");
  const r = await row(key);
  assert.deepEqual([r.status, r.owner], ["Ready", "po-micasa"]);
  assert.equal(await stalledOf(db, await taskOf(key)), null);
});

test("PLA-I107-3: «Lo hago yo» leaves it to the owner and the loop wakes nobody on it", async () => {
  const key = await stuck("Lo arreglo yo", "po-micasa");
  await destrabar(db, "micasa", key, "yo");
  assert.deepEqual(await row(key), { status: "Ready", work_type: "ops", owner: "ceo" });
  assert.equal(await openQuestions(key), 0);
  const pass = await loopPass(db, new Date(), { env: ON, source: "test" });
  assert.equal(pass.queued.some((q) => q.taskKey === key), false);
});

test("PLA-I107-3: «Descartar» closes it with its reason", async () => {
  const key = await stuck("Ya no hace falta", "po-micasa");
  await destrabar(db, "micasa", key, "descartar");
  assert.equal((await row(key)).status, "Won't do");
  assert.equal(await openQuestions(key), 0);
  const note = (await raw.query(`select payload from events where task_key = $1 and type = 'task.status' order by id desc limit 1`, [key])).rows[0];
  assert.ok(note, "the move is logged");
});

test("PLA-I107-3: a step that is not stuck, or a way out that does not fit, is refused and nothing moves", async () => {
  const calm = await ticket("Nada atorado");
  assert.equal(((await destrabar(db, "micasa", calm, "yo")) as { error?: string }).error, "NOT_STUCK");
  const key = await stuck("El PO no puede", "po-micasa");
  assert.equal(((await destrabar(db, "micasa", key, "po")) as { error?: string }).error, "SALIDA_NO_APLICA");
  assert.deepEqual((await row(key)).owner, "po-micasa");
  assert.equal(await openQuestions(key), 1);
});
