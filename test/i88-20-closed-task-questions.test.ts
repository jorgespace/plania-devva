// PLA-I88-20: two tickets closed as Won't do on the owner's order kept their human-only questions in Te toca. ask
// refuses a closed task, so an open question on one is always stale: closing a task closes its open questions, and the
// heartbeat closes any left on tasks already closed.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { events, questions, tasks } = await import("../src/db/schema.js");
const writes = await import("../src/mcp/writes.js");
const { ask, sweepQuestionsOfClosedTasks, WITHDRAWN_CLOSED_TASK } = await import("../src/mcp/questions.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const po = { actor: { agent: "po-tienda", session_id: "po-1" } };
const screen = { actor: { agent: "owner", session_id: "web", machine: "screen" }, human: true };

before(async () => {
  raw = await resetTestDb();
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda','Tienda','TND', false, '{}')`);
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

async function ticketWithQuestion(title: string) {
  const key = ((await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["c"], status: "Ready" }, po)) as { key: string }).key;
  await ask(db, { project: "tienda", key, question: `¿Aceptas ${title}?`, options: ["Sí", "No"], human_only: true }, po);
  return key;
}
const taskOf = async (key: string) => (await sqlDb().select().from(tasks).where(eq(tasks.key, key)))[0]!;
const questionsOf = async (key: string) => sqlDb().select().from(questions).where(eq(questions.taskId, (await taskOf(key)).id));

test("closing a ticket as Won't do closes its open question in the same call", async () => {
  const key = await ticketWithQuestion("el boceto");
  await writes.setTask(db, { project: "tienda", key, status: "Won't do", reason: "ya no", version: (await taskOf(key)).version } as never, screen);
  const [q] = await questionsOf(key);
  assert.ok(q!.answeredAt, "the question closed");
  assert.equal(q!.answer, WITHDRAWN_CLOSED_TASK);
  const ev = await sqlDb().select().from(events).where(and(eq(events.taskKey, key), eq(events.type, "question.answered")));
  assert.equal(ev.length, 1);
  assert.equal((ev[0]!.payload as { withdrawn?: boolean }).withdrawn, true);
});

test("the heartbeat sweep closes a question left on a task already closed, and leaves one on an open task", async () => {
  const closed = await ticketWithQuestion("lo cerrado");
  const open = await ticketWithQuestion("lo abierto");
  // A close by another path (a poller, auto_done) that did not go through set_task.
  await raw.query("update tasks set status = 'Done' where key = $1", [closed]);

  assert.deepEqual(await sweepQuestionsOfClosedTasks(db), [closed]);
  assert.deepEqual(await sweepQuestionsOfClosedTasks(db), [], "once");
  assert.equal((await questionsOf(closed))[0]!.answer, WITHDRAWN_CLOSED_TASK);
  assert.equal((await questionsOf(open))[0]!.answeredAt, null, "an open task keeps its question");
});
