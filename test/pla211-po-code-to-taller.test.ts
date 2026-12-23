// PLA-211 (guided test 4): a «Hacerlo ya» request is born Ready and owned by the PO. A PO that scoped it as code and
// put the same ticket back in Ready, still its own, was woken for it again after every run and Taller never saw it.
// Once the PO has run on a code ticket it owns, Plania hands it to Taller. Throwaway DB, fake values only.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { loopPass } = await import("../src/runner/loop/act.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const ME = { actor: { agent: "test", session_id: "pla211" } };

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = false`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});
beforeEach(async () => {
  await raw.query(`delete from agent_runs`);
});

const projectRef = async () => ({ id: (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id as string, slug: "micasa" });
async function agentOf(template: string): Promise<{ agent: never; id: string; slug: string }> {
  const a = (
    await raw.query(
      `select * from agents where role_template = $1 and (project_id = (select id from projects where slug = 'micasa') or project_id is null) order by project_id nulls last`,
      [template],
    )
  ).rows[0];
  assert.ok(a, `seed has a ${template}`);
  return { agent: { ...a, projectId: a.project_id, roleTemplate: a.role_template, capabilities: a.capabilities } as never, id: a.id, slug: a.slug };
}
const ticket = async (title: string, extra: Json = {}) =>
  ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", ...extra } as never, ME)) as Json).key as string;
const ownerOf = async (key: string) =>
  (await raw.query(`select a.slug from tasks t left join agents a on a.id = t.owner_agent where t.key = $1`, [key])).rows[0]?.slug as string | null;
const queued = async (key: string) =>
  (await raw.query(`select a.slug from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1 and r.status = 'queued' order by a.slug`, [key])).rows.map((r) => r.slug as string);
async function poRan(poId: string, key: string, status = "ok"): Promise<void> {
  await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, role, status, work_key, started_at, ended_at)
     values ($1, (select id from projects where slug = 'micasa'), $2, 'product-owner', $3, 'task:' || $2, now() - interval '2 minutes', now())`,
    [poId, key, status],
  );
}
const version = async (key: string) => (await raw.query(`select version from tasks where key = $1`, [key])).rows[0].version as number;

test("PLA-211 #1: a fresh «Hacerlo ya» request (no PO run yet) still wakes the PO first", async () => {
  const po = await agentOf("product-owner");
  const key = await ticket("Columna nueva en el Excel", { owner_agent: po.slug, work_type: "code" });
  assert.deepEqual(await queued(key), [po.slug]);
  assert.equal(await ownerOf(key), po.slug);
});

test("PLA-211 #2: a code ticket the PO already ran on, moved back to Ready, goes to Taller and wakes it", async () => {
  const po = await agentOf("product-owner");
  const taller = await agentOf("taller");
  const key = await ticket("Otra columna en el Excel", { owner_agent: po.slug, work_type: "code" });
  await raw.query(`delete from agent_runs`);
  await poRan(po.id, key);
  await writes.setTask(db, { project: "micasa", key, status: "Backlog", version: await version(key) } as never, ME);
  await writes.setTask(db, { project: "micasa", key, status: "Ready", version: await version(key) } as never, ME);
  assert.equal(await ownerOf(key), taller.slug);
  assert.deepEqual(await queued(key), [taller.slug]);
  const assigned = (await raw.query(`select payload from events where task_key = $1 and type = 'task.assigned'`, [key])).rows;
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].payload.to_agent, taller.slug);
});

test("PLA-211 #3: when a PO run ends, the code ticket it left Ready goes to Taller instead of re-waking the PO", async () => {
  const po = await agentOf("product-owner");
  const taller = await agentOf("taller");
  const left = await ticket("Ticket que el PO dejó listo", { owner_agent: po.slug, work_type: "code" });
  await raw.query(`delete from agent_runs`);
  await poRan(po.id, left);
  // The run that just ended was on the same ticket: the loop's pass hands it over at once (PLA-I85-1, rule po-scoped-code).
  const out = (await loopPass(db as never, new Date(), { source: "run.ended" })).queued.find((q) => q.taskKey === left);
  assert.ok(out, "queued");
  assert.equal(out.rule, "po-scoped-code");
  assert.equal(out.agent, taller.slug);
  assert.equal(await ownerOf(left), taller.slug);
  assert.deepEqual(await queued(left), [taller.slug]);
  // Later passes never give it back to the PO: it is Taller's now.
  await raw.query(`delete from agent_runs`);
  const again = await loopPass(db as never, new Date(), { source: "test" });
  assert.ok(!again.queued.some((q) => q.taskKey === left && q.agent === po.slug));
});

test("PLA-211 #4: an ops ticket the PO owns stays with the PO", async () => {
  const po = await agentOf("product-owner");
  const key = await ticket("Plan de la semana", { owner_agent: po.slug, work_type: "ops" });
  await raw.query(`delete from agent_runs`);
  await poRan(po.id, key);
  await writes.setTask(db, { project: "micasa", key, status: "Backlog", version: await version(key) } as never, ME);
  await writes.setTask(db, { project: "micasa", key, status: "Ready", version: await version(key) } as never, ME);
  assert.equal(await ownerOf(key), po.slug);
  assert.deepEqual(await queued(key), [po.slug]);
});
