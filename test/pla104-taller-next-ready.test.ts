// PLA-104: a wake for Taller that arrived while it was busy was coalesced and lost, so an idle Taller sat next to its
// own Ready tickets (MIA-38, MIA-40 in guided test 2). When a Taller run ends well it takes the next one it owns:
// «Hacer primero» first, never the ticket that just ran, never a blocked one. Throwaway DB, fake values only.
// PLA-I85-1: wakeTallerIfWaiting is gone; the loop's ready-taller rule wants Taller on every unblocked Ready ticket it
// owns that it has had no turn on, so a coalesced wake has nothing to lose. Which one starts first («Hacer primero»,
// then priority) is admission's queue order.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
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
const ME = { actor: { agent: "test", session_id: "pla104" } };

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

async function taller(): Promise<{ agent: never; slug: string }> {
  const rows = (
    await raw.query(
      `select * from agents where role_template = 'taller' and (project_id = (select id from projects where slug = 'micasa') or project_id is null) order by project_id nulls last`,
    )
  ).rows;
  const a = rows[0];
  assert.ok(a, "seed has a Taller");
  return { agent: { ...a, projectId: a.project_id, roleTemplate: a.role_template, capabilities: a.capabilities } as never, slug: a.slug };
}
const ticket = async (title: string, extra: Json = {}) =>
  ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", ...extra } as never, ME)) as Json).key as string;

// A run of Taller on that ticket that ended well just now.
const ranOk = async (agentId: string, key: string) =>
  raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, work_key, role, status, trigger, started_at, ended_at)
     values ($1, (select id from projects where slug = 'micasa'), $2, 'task:' || $2, 'taller', 'ok', 'event', now(), now())`,
    [agentId, key],
  );
const passFor = async (slug: string) => (await loopPass(db as never, new Date(), { source: "run.ended" })).queued.filter((q) => q.agent === slug && q.rule === "ready-taller").map((q) => q.taskKey!);

test("PLA-104 #1: a Taller run that ends: the loop queues every other unblocked Ready ticket it owns, never the one that ran", async () => {
  const { agent, slug } = await taller();
  const ran = await ticket("La que corrió", { owner_agent: slug });
  const older = await ticket("Más vieja", { owner_agent: slug });
  const first = await ticket("Hacer primero", { owner_agent: slug });
  const blocked = await ticket("Bloqueada", { owner_agent: slug, blocked_by: [{ human_action: { text: "Owner: algo" } }] });
  const prueba = await ticket("[PRUEBA] no", { owner_agent: slug });
  await raw.query(`delete from agent_runs`);
  await raw.query(`update projects set settings = settings || jsonb_build_object('next_first', $1::text) where slug = 'micasa'`, [first]);
  await ranOk((agent as { id: string }).id, ran);
  const keys = await passFor(slug);
  assert.deepEqual(keys.filter((k) => [ran, older, first, blocked, prueba].includes(k)).sort(), [older, first].sort());
  // A second pass queues nothing more: one active run per slot.
  assert.deepEqual((await passFor(slug)).filter((k) => [ran, older, first].includes(k)), []);
  await raw.query(`update projects set settings = settings - 'next_first' where slug = 'micasa'`);
});

test("PLA-104 #2: nothing is queued when Taller owns no unblocked Ready ticket besides the one that ran", async () => {
  const { agent, slug } = await taller();
  const left = (await raw.query(`select key from tasks where kind = 'ticket' and status = 'Ready' and title = 'La que corrió'`)).rows[0].key as string;
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'Ready' and title in ('Más vieja', 'Hacer primero')`);
  await raw.query(`delete from agent_runs`);
  await ranOk((agent as { id: string }).id, left);
  assert.deepEqual((await passFor(slug)).filter((k) => k === left), []);
});
