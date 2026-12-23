// The SQL bridge upstream's tests run on (test/pg-bridge.ts): what a statement changes reaches the store, what the store
// commits reaches the next statement, and a statement that fails changes neither.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
let db: TestDb;
before(async () => {
  db = await resetTestDb();
});
after(() => db.end());

test("SQL reads what the store wrote, with the pg driver's types", async () => {
  const { rows } = await db.query("select slug, created_at, settings from projects order by slug");
  assert.deepEqual(rows.map((r) => r.slug), ["filmia", "micasa", "workia", "zigzag"]);
  assert.ok(rows[0].created_at instanceof Date);
  assert.equal(typeof rows[0].settings, "object");
  assert.equal((await db.query("select count(*) as n from projects")).rows[0].n, "4");
});

test("an insert, an update and a delete by SQL reach the store, defaults and numbers included", async () => {
  const p = await db.store.projectId("micasa");
  const ins = await db.query("insert into tasks (project_id, kind, key, title, status) values ($1, 'ticket', 'MIC-1', $2, 'Ready') returning id", [p, "Ñandú 'x' 🎉"]);
  assert.equal(ins.rowCount, 1);
  const t = (await db.store.get("tasks", { key: "MIC-1" }))!;
  assert.equal(t.id, ins.rows[0].id);
  assert.equal(t.title, "Ñandú 'x' 🎉");
  assert.ok(t.createdAt instanceof Date);
  for (let i = 0; i < 2; i++) await db.query("insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, 'MIC-1', 'note', '{\"agent\":\"t\"}', $3)", [p, t.id, { n: i, list: ["a"] }]);
  const own = await db.store.fix((u) => u.insert("events", { projectId: p, taskId: t.id, taskKey: "MIC-1", type: "note", actor: { agent: "t", session_id: "s" }, payload: { n: 2 } }));
  await db.query("insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, 'MIC-1', 'note', '{\"agent\":\"t\"}', '{\"n\":3}'::jsonb)", [p, t.id]);
  const events = await db.store.find("events", { taskKey: "MIC-1" }, { orderBy: [{ column: "id" }] });
  assert.deepEqual(events.map((e) => (e.payload as { n: number }).n), [0, 1, 2, 3]);
  assert.ok(events[3]!.id > own.id, "a number the store handed out is not handed out again");
  assert.equal((await db.query("update tasks set status = 'Backlog', status_changed_at = now() - interval '3 days' where key = $1", ["MIC-1"])).rowCount, 1);
  assert.equal((await db.store.get("tasks", { key: "MIC-1" }))!.status, "Backlog");
  await db.query("delete from tasks where key = 'MIC-1'");
  assert.equal(await db.store.get("tasks", { key: "MIC-1" }), undefined);
});

test("a statement that breaks a rule fails with Postgres's code and changes nothing", async () => {
  await assert.rejects(db.query("insert into projects (slug, title, key_prefix) values ('nuevo', 'N', 'NUE'), ('micasa', 'M', 'XXX')"), { code: "23505" });
  assert.equal(await db.store.count("projects"), 4);
  assert.equal((await db.query("select 1 as ok")).rows[0].ok, 1);
});
