// PLA-I88-21: an idea that became a ticket or an initiative is hidden on the screen and cannot be discarded there, so
// dropping what it became drops the idea too. An «extend» idea is dropped once every ticket its brief plan lists is
// dropped. Done never cascades.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { briefPlanRequests, events, morningBriefs, tasks } = await import("../src/db/schema.js");
const writes = await import("../src/mcp/writes.js");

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

const taskOf = async (key: string) => (await sqlDb().select().from(tasks).where(eq(tasks.key, key)))[0]!;
const make = async (input: Record<string, unknown>) => ((await writes.createTask(db, { project: "tienda", ...input } as never, po)) as { key: string }).key;
const ticket = (title: string, parent_key?: string) => make({ title, scope: "s", checks: ["c"], ...(parent_key ? { parent_key } : {}) });
const idea = async (title: string, to?: string) => {
  const key = await make({ kind: "idea", title });
  if (to) await writes.setTask(db, { project: "tienda", key, promoted_to: to, version: (await taskOf(key)).version } as never, po);
  return key;
};
const drop = async (key: string) => writes.setTask(db, { project: "tienda", key, status: "Won't do", reason: "prueba", version: (await taskOf(key)).version } as never, screen);

test("dropping a standalone ticket drops the idea it came from, with the reason and an event", async () => {
  const t = await ticket("El teléfono con espacios");
  const i = await idea("El teléfono con espacios", t);
  const res = (await drop(t)) as { changed: string[] };
  assert.ok(res.changed.includes("ideas_dropped"));
  assert.equal((await taskOf(i)).status, "Won't do");
  const ev = await sqlDb().select().from(events).where(and(eq(events.taskKey, i), eq(events.type, "task.status")));
  const last = ev.at(-1)!.payload as { to: string; dropped_with: string; reason: string };
  assert.equal(last.to, "Won't do");
  assert.equal(last.dropped_with, t);
  assert.match(last.reason, new RegExp(t));
});

test("dropping an initiative (its tickets first) drops the idea promoted to it", async () => {
  const ini = await make({ kind: "initiative", title: "Recomendaciones", scope: "s" });
  const a = await ticket("Enlace", ini);
  const i = await idea("Recomendaciones", ini);
  await drop(a);
  assert.equal((await taskOf(i)).status, "Open", "a ticket of the initiative is not what the idea became");
  await drop(ini);
  assert.equal((await taskOf(i)).status, "Won't do");
});

test("an extend idea is dropped once every ticket its brief plan lists is dropped; the initiative stays", async () => {
  const ini = await make({ kind: "initiative", title: "Video", scope: "s" });
  const own = await ticket("Composición", ini);
  const x = await ticket("Escena 1", ini);
  const y = await ticket("Escena 2", ini);
  const i = await idea("Escena de la agenda", ini);
  const [brief] = await sqlDb().insert(morningBriefs).values({ localDate: "2026-01-01", trigger: "cli", mode: "facts_only", data: {} }).returning();
  await sqlDb().insert(briefPlanRequests).values({
    briefId: brief!.id,
    codes: ["W2"],
    ideas: [],
    targets: [{ slug: "tienda", po_agent: "po-tienda", codes: ["W2"], state: "done", results: [{ code: "W2", status: "created", shape: "extend", idea_key: i, initiative_key: ini, ticket_keys: [x, y] }] }],
  });
  await drop(x);
  assert.equal((await taskOf(i)).status, "Open", "one of two dropped");
  await drop(y);
  assert.equal((await taskOf(i)).status, "Won't do");
  assert.equal((await taskOf(ini)).status, "Planning", "the initiative is untouched");
  assert.equal((await taskOf(own)).status, "Backlog");
});

test("Done does not drop the idea, and an idea already closed is left alone", async () => {
  const t = await ticket("Hecho");
  const i = await idea("Hecho", t);
  await raw.query("update tasks set status = 'Done' where key = $1", [t]);
  assert.equal((await taskOf(i)).status, "Open");
  const t2 = await ticket("Cerrada");
  const i2 = await idea("Cerrada", t2);
  await raw.query("update tasks set status = 'Done' where key = $1", [i2]);
  const v = (await taskOf(i2)).version;
  await drop(t2);
  assert.equal((await taskOf(i2)).status, "Done");
  assert.equal((await taskOf(i2)).version, v);
});

// ---- PLA-I88-22: the heartbeat sweep for results dropped before the cascade (or by another path)

test("PLA-I88-22: the sweep drops ideas whose result was already dropped, leaves the others, and finds nothing twice", async () => {
  const { sweepIdeasOfDropped } = await import("../src/mcp/idea-cascade.js");
  const dropped = await ticket("Cerrado antes");
  const ideaA = await idea("Cerrado antes", dropped);
  const ini = await make({ kind: "initiative", title: "Cerrada antes", scope: "s" });
  const ideaB = await idea("Cerrada antes", ini);
  const openT = await ticket("Sigue abierto");
  const ideaC = await idea("Sigue abierto", openT);
  const doneT = await ticket("Hecho");
  const ideaD = await idea("Hecho", doneT);
  // An extend idea promoted to an initiative that stays open, its two tickets dropped by a path that skipped set_task.
  const host = await make({ kind: "initiative", title: "Anfitriona", scope: "s" });
  const x = await ticket("Paso x", host);
  const y = await ticket("Paso y", host);
  const ideaE = await idea("Sumada", host);
  const [brief] = await sqlDb().insert(morningBriefs).values({ localDate: "2026-01-02", trigger: "cli", mode: "facts_only", data: {} }).returning();
  await sqlDb().insert(briefPlanRequests).values({
    briefId: brief!.id,
    codes: ["W5"],
    ideas: [],
    targets: [{ slug: "tienda", po_agent: "po-tienda", codes: ["W5"], state: "done", results: [{ code: "W5", status: "created", shape: "extend", idea_key: ideaE, initiative_key: host, ticket_keys: [x, y] }] }],
  });
  // Closed before PLA-I88-21: straight in the table, no cascade.
  await raw.query("update tasks set status = 'Won''t do' where key = any($1)", [[dropped, ini, x, y]]);
  await raw.query("update tasks set status = 'Done' where key = $1", [doneT]);

  const got = await sweepIdeasOfDropped(db);
  assert.deepEqual([...got].sort(), [ideaA, ideaB, ideaE].sort());
  for (const k of [ideaA, ideaB, ideaE]) assert.equal((await taskOf(k)).status, "Won't do", k);
  for (const k of [ideaC, ideaD]) assert.equal((await taskOf(k)).status, "Open", k);
  assert.equal((await taskOf(host)).status, "Planning", "the host initiative is untouched");
  const ev = await sqlDb().select().from(events).where(and(eq(events.taskKey, ideaB), eq(events.type, "task.status")));
  assert.equal((ev.at(-1)!.payload as { dropped_with: string }).dropped_with, ini);
  assert.deepEqual(await sweepIdeasOfDropped(db), [], "a second pass drops nothing");
});
