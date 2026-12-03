// PLA-184: goal progress is Done over the work still meant to happen. A Won't do ticket, and every ticket of a
// Won't do initiative (even a Done one), count in neither done nor the total; a sub-goal's work rolls up.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { listGoals } = await import("../src/mcp/goals.js");

let db: ReturnType<typeof makeDb>["db"];
let store: TestStore;
before(async () => {
  store = await resetTestStore();
  db = makeDb().db;
});

test("PLA-184: dropped work counts nowhere in a goal's progress, a sub-goal's work rolls up", async () => {
  const project = await store.projectId("micasa");
  const meta = (await store.fix((u) => u.insert("goals", { title: "Primera entrega", why: "Que alguien pague", position: 0 }))).id;
  const sub = (await store.fix((u) => u.insert("goals", { title: "Sub", projectId: project, parentId: meta }))).id;
  const ini = async (key: string, status: string, goal: string) => (await store.fix((u) => u.insert("tasks", { projectId: project, kind: "initiative", key, title: key, status, goalId: goal }))).id;
  const ticket = (key: string, status: string, parent: string) => store.fix((u) => u.insert("tasks", { projectId: project, kind: "ticket", key, title: key, status, parentId: parent }));
  const hecha = await ini("SEG-I1", "Done", meta);
  const activa = await ini("SEG-I2", "Active", meta);
  const descartada = await ini("SEG-I6", "Won't do", meta);
  const deSub = await ini("SEG-I7", "Active", sub);
  await ticket("SEG-I1-1", "Done", hecha);
  await ticket("SEG-I1-2", "Done", hecha);
  await ticket("SEG-I2-1", "Done", activa);
  await ticket("SEG-I2-2", "Ready", activa);
  await ticket("SEG-I7-1", "In progress", deSub);
  await ticket("SEG-I2-3", "Won't do", activa);
  await ticket("SEG-I6-1", "Ready", descartada);
  await ticket("SEG-I6-2", "Done", descartada);

  const { goals } = await listGoals(db);
  const g = goals.find((x) => x.id === meta)!;
  // 3 Done of 5 tickets, sub-goal included; the three dropped ones are in neither.
  assert.deepEqual(g.progress, { done: 3, total: 5 });
});
