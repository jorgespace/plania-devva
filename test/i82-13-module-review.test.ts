// PLA-I82-13 (guided test 4): under velocidad.revision = por_modulo one initiative's steps went into the test copy on
// their photos and no module review ever reached the owner; another asked for every step. When the last step of a
// por_modulo initiative lands, the owner now gets one review card with every step's photos, on both paths.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { sweepModuleReviews, MODULE_REVIEW } = await import("../src/api/module-review.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const { autoAcceptOf } = await import("../src/api/auto-accept.js");
const { findProject } = await import("../src/mcp/queries.js");

let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const po = { actor: { agent: "po-tienda", session_id: "po-1" } };

before(async () => {
  raw = await resetTestStore();
  // tienda keeps the default (por_modulo); taller-libre reviews every step.
  await raw.fix(async (u) => {
    await u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND", runsPaused: false, settings: {} });
    await u.insert("projects", { slug: "libre", title: "Libre", keyPrefix: "LIB", runsPaused: false, settings: { velocidad: { revision: "por_paso" } } });
  });
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
});

async function initiative(project: string, title: string, n: number) {
  const i = ((await writes.createTask(db, { project, kind: "initiative", title }, po)) as { key: string }).key;
  const steps: string[] = [];
  for (let k = 1; k <= n; k++) steps.push(((await writes.createTask(db, { project, title: `${title} paso ${k}`, parent_key: i, phase: k, scope: "s", checks: ["c"] }, po)) as { key: string }).key);
  await raw.fix((u) => u.update("tasks", { key: i }, { status: "Active" }));
  return { i, steps };
}
async function land(project: string, key: string, by: "auto" | "screen") {
  await raw.fix(async (u) => {
    const t = (await u.get("tasks", { key }))!;
    await u.update("tasks", { key }, { status: "Merged", statusChangedAt: u.now });
    await u.insert("events", { projectId: t.projectId, taskId: t.id, taskKey: key, type: "pr.merged", actor: po.actor, payload: { by, number: 1 } });
  });
}
const reviewsOf = async (key: string) => {
  const t = (await raw.get("tasks", { key }))!;
  return raw.find("questions", { taskId: t.id });
};

test("the last step landing raises one module review, on the auto-accepted path and on the asked-per-step path alike", async () => {
  const a = await initiative("tienda", "Agenda", 3);
  const b = await initiative("tienda", "Pagos", 2);
  for (const s of a.steps.slice(0, 2)) await land("tienda", s, "auto");
  await land("tienda", b.steps[0]!, "screen");
  assert.deepEqual(await sweepModuleReviews(db), [], "nothing until every step landed");

  await land("tienda", a.steps[2]!, "auto");
  await land("tienda", b.steps[1]!, "screen");
  assert.deepEqual((await sweepModuleReviews(db)).sort(), [a.i, b.i].sort());
  assert.deepEqual(await sweepModuleReviews(db), [], "one per initiative");

  const [qa] = await reviewsOf(a.i);
  const [qb] = await reviewsOf(b.i);
  assert.match(qa!.question, /«Agenda» está completo en la copia de prueba: sus 3 pasos entraron \(todos con sus fotos, sin pedirte el visto bueno\)/);
  assert.match(qb!.question, /«Pagos» está completo en la copia de prueba: sus 2 pasos entraron\. Revisa el módulo entero/);
  assert.equal(qa!.humanOnly, true);
  assert.deepEqual(qa!.options, ["Se ve bien", "Quiero cambios"]);
  const [ev] = await raw.find("events", { taskKey: a.i, type: MODULE_REVIEW });
  assert.deepEqual((ev!.payload as { steps: string[] }).steps, a.steps);

  // Te toca's card for it is a question that carries the steps' photos (none taken in this test).
  const rows = (await decisionsRead(db)).filter((d) => d.kind === "question" && (d.ref === a.i || d.ref === b.i));
  assert.equal(rows.length, 2);
  for (const r of rows) assert.ok(Array.isArray(r.reel), "the card carries the reel");
  // The initiative stays where it was: the question waits in the inbox, nothing moved.
  assert.equal((await raw.get("tasks", { key: a.i }))!.status, "Active");
});

test("a project that reviews every step gets no module review; the Panel's card says por_modulo", async () => {
  const c = await initiative("libre", "Catálogo", 1);
  await land("libre", c.steps[0]!, "screen");
  assert.deepEqual(await sweepModuleReviews(db), []);
  assert.equal((await autoAcceptOf(db, await findProject(db, "tienda"), [])).modulo, true);
  assert.equal((await autoAcceptOf(db, await findProject(db, "libre"), [])).modulo, undefined);
});
