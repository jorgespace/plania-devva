// PLA-71: a delivery the owner sent back carries his words into Taller's next prompt. In PLA-64 a fresh session saw
// only «ticket ready», took the work for unfinished, re-ran the checks and delivered the same muestra again.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const runner = await import("../src/runner/runner.js");

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let project: string;
const actor = { agent: "test", session_id: "s" };
const ev = (type: string, payload: Record<string, unknown>) => store.fix((uow) => uow.insert("events", { projectId: project, taskKey: "PX-1", type, actor, payload }));

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  project = await store.projectId("micasa");
});
after(async () => {
  await closeDb();
  await store.end();
});

test("PLA-71 #1: the owner's note counts only when it is newer than the last delivery", async () => {
  assert.equal(await runner.ownerChangesOf(db, project, "PX-1"), null, "never sent back");
  await ev("task.status", { from: "In progress", to: "In review" });
  await ev("note", { text: "Cambios que pide el dueño: No se ve bien: abre una clienta para que se vea Seguimiento." });
  assert.equal(await runner.ownerChangesOf(db, project, "PX-1"), "No se ve bien: abre una clienta para que se vea Seguimiento.");
  await ev("note", { text: "Una nota cualquiera" });
  assert.equal(await runner.ownerChangesOf(db, project, "PX-1"), "No se ve bien: abre una clienta para que se vea Seguimiento.", "other notes do not hide it");
  await ev("task.status", { from: "In progress", to: "In review" });
  assert.equal(await runner.ownerChangesOf(db, project, "PX-1"), null, "answered by the next delivery");
});

test("PLA-71 #2: the prompt quotes his words and says to answer them, not just re-run the checks", () => {
  const base = { agent: "Taller", role: "taller", project: { slug: "micasa", title: "MiCasa" }, goal: null, task: { key: "PX-1", title: "Algo" }, workspace: null, sessionId: "run-1", reason: "ticket ready" };
  const p = runner.userPrompt({ ...base, changes: "abre una clienta" });
  assert.match(p, /The owner sent your last delivery of this ticket back\. Their words: «abre una clienta»/);
  assert.match(p, /re-running the checks alone does not answer them/);
  assert.doesNotMatch(runner.userPrompt(base), /sent your last delivery/);
});

test("PLA-316: Plania's conflict note rides in the next prompt until the next delivery, with fetch and merge spelled out", async () => {
  await ev("task.status", { from: "In progress", to: "In review" });
  assert.equal(await runner.conflictBackOf(db, project, "PX-1"), null);
  await ev("note", { text: "El PR #12 choca con la rama de trabajo.", kind: "merge_conflict" });
  await ev("note", { text: "Una nota cualquiera" });
  assert.equal(await runner.conflictBackOf(db, project, "PX-1"), "El PR #12 choca con la rama de trabajo.");
  const base = { agent: "Taller", role: "taller", project: { slug: "micasa", title: "MiCasa", startBranch: "sandbox" }, goal: null, task: { key: "PX-1", title: "Algo" }, workspace: null, sessionId: "run-1", reason: "ticket ready" };
  const p = runner.userPrompt({ ...base, conflict: "El PR #12 choca con la rama de trabajo." });
  assert.match(p, /because its PR no longer merges: «El PR #12 choca/);
  assert.match(p, /git fetch origin sandbox/);
  assert.match(p, /merge origin\/sandbox into your branch/);
  assert.doesNotMatch(runner.userPrompt(base), /no longer merges/);
  await ev("task.status", { from: "In progress", to: "In review" });
  assert.equal(await runner.conflictBackOf(db, project, "PX-1"), null, "answered by the next delivery");
});
