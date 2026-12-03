// PLA-I82-5 (guided test 4): the PO filed a planned idea's steps before the idea named its initiative, so no step
// got the plan's depends_on and PLA-214 chained them by phase (safe, but one at a time). The plan's links now land
// on the filed steps once the plan is reachable, and independent steps go Ready together after their shared parent.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { writeTx } = await import("../src/mcp/tx.js");
const { promoteChained } = await import("../src/mcp/blockers.js");

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const po = { actor: { agent: "po", session_id: "po-1", machine: "m" } };

// The fixture plan: step 1 is the skeleton; 2 and 4 need only it; 3 needs 2.
const step = (title: string, extra: Record<string, unknown> = {}) => ({ title, done_when: `Se ve ${title}`, try_it: `Prueba ${title}`, ...extra });
const PLAN = {
  steps: [step("esqueleto", { esqueleto: true }), step("abonos", { depends_on: [0] }), step("anular", { depends_on: [1] }), step("recibo", { depends_on: [0] })],
  risks: ["ninguno"],
  size: null,
};

before(async () => {
  store = await resetTestStore();
  await store.fix((u) => u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND" }));
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
});

async function plannedIdea(key: string) {
  await writes.createTask(db, { project: "tienda", key, kind: "idea", title: `Idea ${key}` }, po);
  const idea = await store.get("tasks", { key });
  await store.fix((u) => u.insert("events", { projectId: idea!.projectId, taskId: idea!.id, taskKey: key, type: "stage.delivered", actor: po.actor, payload: { stage: "planning", data: PLAN, doc_version: 1 } }));
  return idea!;
}
const waitsOn = async (key: string) => {
  const t = await store.get("tasks", { key });
  const links = await store.find("taskBlockers", { taskId: t!.id });
  const rows = links.length ? await store.find("tasks", { id: links.map((l) => l.blockerId) }) : [];
  return rows.map((r) => r.key).sort();
};
const statusOf = async (keys: string[]) => Object.fromEntries((await store.find("tasks", { key: keys })).map((r) => [r.key, r.status]));
const versionOf = async (key: string) => (await store.get("tasks", { key }))!.version;

test("steps filed before the idea names its initiative get the plan's links when it does", async () => {
  await plannedIdea("TND-IDEA1");
  await writes.createTask(db, { project: "tienda", key: "TND-I1", kind: "initiative", title: "Pagos" }, po);
  for (const n of [1, 2, 3, 4]) await writes.createTask(db, { project: "tienda", key: `TND-I1-${n}`, title: `Paso ${n}`, parent_key: "TND-I1", phase: n, status: "Backlog", scope: "s", checks: ["c"] }, po);
  assert.deepEqual(await waitsOn("TND-I1-2"), [], "no plan reachable yet: no links");

  await writes.setTask(db, { project: "tienda", key: "TND-IDEA1", promoted_to: "TND-I1", version: await versionOf("TND-IDEA1") }, po);
  assert.deepEqual(await waitsOn("TND-I1-1"), []);
  assert.deepEqual(await waitsOn("TND-I1-2"), ["TND-I1-1"]);
  assert.deepEqual(await waitsOn("TND-I1-3"), ["TND-I1-2"]);
  assert.deepEqual(await waitsOn("TND-I1-4"), ["TND-I1-1"]);

  // The initiative builds; step 1 lands: 2 and 4 go Ready together, 3 still waits on 2.
  await store.fix((u) => u.update("tasks", { key: "TND-I1" }, { status: "Active" }));
  await store.fix((u) => u.update("tasks", { key: "TND-I1-1" }, { status: "Merged", statusChangedAt: u.now }));
  const p = await findProject(db, "tienda");
  const promoted = await writeTx(db, p, po, (tx, emit) => promoteChained(tx, emit, p.id));
  assert.deepEqual([...promoted].sort(), ["TND-I1-2", "TND-I1-4"]);
  assert.deepEqual(await statusOf(["TND-I1-2", "TND-I1-3", "TND-I1-4"]), { "TND-I1-2": "Ready", "TND-I1-3": "Backlog", "TND-I1-4": "Ready" });
});

test("a step filed after the ones that depend on it links them; a moved step and hand links are left alone", async () => {
  await plannedIdea("TND-IDEA2");
  await writes.createTask(db, { project: "tienda", key: "TND-I2", kind: "initiative", title: "Agenda" }, po);
  await writes.setTask(db, { project: "tienda", key: "TND-IDEA2", promoted_to: "TND-I2", version: await versionOf("TND-IDEA2") }, po);
  const file = async (phase: number) =>
    ((await writes.createTask(db, { project: "tienda", title: `Paso ${phase}`, parent_key: "TND-I2", phase, status: "Backlog", scope: "s", checks: ["c"] }, po)) as { key: string }).key;
  // Steps 3 and 4 first: their parents are not filed yet.
  const s3 = await file(3);
  const s4 = await file(4);
  // Someone put step 4 back in Backlog by hand: it moved, so the plan does not touch it.
  await store.fix((u) => u.update("tasks", { key: s4 }, { statusChangedAt: u.now }));
  const s1 = await file(1);
  const s2 = await file(2);
  assert.deepEqual(await waitsOn(s2), [s1]);
  assert.deepEqual(await waitsOn(s3), [s2]);
  assert.deepEqual(await waitsOn(s4), []);
  const linked = await store.find("events", { taskKey: s3, type: "task.updated" });
  assert.equal(linked.length, 1, "one event says the plan linked it");
});
