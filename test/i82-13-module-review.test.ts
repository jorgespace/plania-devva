// PLA-I82-13 (guided test 4): under velocidad.revision = por_modulo one initiative's steps went into the test copy on
// their photos and no module review ever reached the owner; another asked for every step. When the last step of a
// por_modulo initiative lands, the owner now gets one review card with every step's photos, on both paths.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { events, questions, tasks } = await import("../src/db/schema.js");
const writes = await import("../src/mcp/writes.js");
const { sweepModuleReviews, withdrawStaleModuleReviews, MODULE_REVIEW, WITHDRAWN_MODULE_REVIEW } = await import("../src/api/module-review.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const { autoAcceptOf } = await import("../src/api/auto-accept.js");
const { findProject } = await import("../src/mcp/queries.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const po = { actor: { agent: "po-tienda", session_id: "po-1" } };

before(async () => {
  raw = await resetTestDb();
  // tienda keeps the default (por_modulo); taller-libre reviews every step.
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda','Tienda','TND', false, '{}'), ('libre','Libre','LIB', false, '{"velocidad":{"revision":"por_paso"}}')`);
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

async function initiative(project: string, title: string, n: number) {
  const i = ((await writes.createTask(db, { project, kind: "initiative", title }, po)) as { key: string }).key;
  const steps: string[] = [];
  for (let k = 1; k <= n; k++) steps.push(((await writes.createTask(db, { project, title: `${title} paso ${k}`, parent_key: i, phase: k, scope: "s", checks: ["c"] }, po)) as { key: string }).key);
  await raw.query("update tasks set status = 'Active' where key = $1", [i]);
  return { i, steps };
}
async function land(project: string, key: string, by: "auto" | "screen") {
  const [t] = await sqlDb().select().from(tasks).where(eq(tasks.key, key));
  await raw.query("update tasks set status = 'Merged', status_changed_at = now() where key = $1", [key]);
  await sqlDb().insert(events).values({ projectId: t!.projectId, taskId: t!.id, taskKey: key, type: "pr.merged", actor: po.actor, payload: { by, number: 1 } });
}
const reviewsOf = async (key: string) => {
  const [t] = await sqlDb().select().from(tasks).where(eq(tasks.key, key));
  return sqlDb().select().from(questions).where(eq(questions.taskId, t!.id));
};

// PLA-I108-6: the owner approves once. An initiative whose steps he accepted one by one himself gets no review on top
// (it did: four accepts and then the review of the same steps); one where any step went in without him still does.
test("the last step landing raises one module review, on the auto-accepted path and where only some steps were his; never after he accepted every step", async () => {
  const a = await initiative("tienda", "Agenda", 3);
  const b = await initiative("tienda", "Pagos", 2);
  const mine = await initiative("tienda", "Recibos", 2);
  for (const s of a.steps.slice(0, 2)) await land("tienda", s, "auto");
  await land("tienda", b.steps[0]!, "screen");
  await land("tienda", mine.steps[0]!, "screen");
  assert.deepEqual(await sweepModuleReviews(db), [], "nothing until every step landed");

  await land("tienda", a.steps[2]!, "auto");
  await land("tienda", b.steps[1]!, "auto");
  await land("tienda", mine.steps[1]!, "screen");
  assert.deepEqual((await sweepModuleReviews(db)).sort(), [a.i, b.i].sort());
  assert.deepEqual(await sweepModuleReviews(db), [], "one per initiative");
  assert.equal((await reviewsOf(mine.i)).length, 0, "he accepted every step himself: not asked again");

  const [qa] = await reviewsOf(a.i);
  const [qb] = await reviewsOf(b.i);
  assert.match(qa!.question, /«Agenda» está completo en la copia de prueba: sus 3 pasos entraron \(todos con sus fotos, sin pedirte el visto bueno\)/);
  assert.match(qb!.question, /«Pagos» está completo en la copia de prueba: sus 2 pasos entraron \(1 con sus fotos, sin pedirte el visto bueno\)\. Revisa el módulo entero/);
  assert.equal(qa!.humanOnly, true);
  assert.deepEqual(qa!.options, ["Se ve bien", "Quiero cambios"]);
  const [ev] = await sqlDb().select().from(events).where(and(eq(events.taskKey, a.i), eq(events.type, MODULE_REVIEW)));
  assert.deepEqual((ev!.payload as { steps: string[] }).steps, a.steps);

  // Te toca's card for it is a question that carries the steps' photos of the change (PLA-I109-3).
  const rows = (await decisionsRead(db)).filter((d) => d.kind === "question" && (d.ref === a.i || d.ref === b.i));
  assert.equal(rows.length, 2);
  for (const r of rows) assert.equal("reel" in r, false, "no reel: the photos of the change instead");
  // The initiative stays where it was: the question waits in the inbox, nothing moved.
  assert.equal((await sqlDb().select({ s: tasks.status }).from(tasks).where(eq(tasks.key, a.i)))[0]!.s, "Active");
});

test("a project that reviews every step gets no module review; the Panel's card says por_modulo", async () => {
  const c = await initiative("libre", "Catálogo", 1);
  await land("libre", c.steps[0]!, "screen");
  assert.deepEqual(await sweepModuleReviews(db), []);
  assert.equal((await autoAcceptOf(db, await findProject(db, "tienda"), [])).modulo, true);
  assert.equal((await autoAcceptOf(db, await findProject(db, "libre"), [])).modulo, undefined);
});

// PLA-I88-19: «Revisa el módulo antes de publicarlo» on closed, live initiatives kept Te toca at 7 when one thing waited.
test("an initiative whose steps are all published gets no module review", async () => {
  const d = await initiative("tienda", "Publicado", 2);
  await raw.query("update tasks set status = 'Released' where key = $1", [d.steps[0]]);
  await raw.query("update tasks set status = 'Done' where key = $1", [d.steps[1]]);
  assert.deepEqual(await sweepModuleReviews(db), []);
  assert.equal((await reviewsOf(d.i)).length, 0);
});

test("an open module review is withdrawn once its initiative closes or every step is published; one with a step to publish stays", async () => {
  const closed = await initiative("tienda", "Cerrada", 1);
  const published = await initiative("tienda", "Publicada", 2);
  const pending = await initiative("tienda", "Pendiente", 2);
  for (const x of [closed, published, pending]) for (const s of x.steps) await land("tienda", s, "auto");
  assert.deepEqual((await sweepModuleReviews(db)).sort(), [closed.i, published.i, pending.i].sort());

  await raw.query("update tasks set status = 'Done' where key = any($1)", [[closed.i, ...closed.steps]]);
  await raw.query("update tasks set status = 'Released' where key = any($1)", [published.steps]);
  await raw.query("update tasks set status = 'Released' where key = $1", [pending.steps[0]]);

  assert.deepEqual((await withdrawStaleModuleReviews(db)).sort(), [closed.i, published.i].sort());
  assert.deepEqual(await withdrawStaleModuleReviews(db), [], "once");
  for (const k of [closed.i, published.i]) {
    const [q] = await reviewsOf(k);
    assert.ok(q!.answeredAt, `${k} closed`);
    assert.equal(q!.answer, WITHDRAWN_MODULE_REVIEW);
    const ev = await sqlDb().select().from(events).where(and(eq(events.taskKey, k), eq(events.type, "question.answered")));
    assert.equal((ev[0]!.payload as { withdrawn?: boolean }).withdrawn, true);
  }
  const [q] = await reviewsOf(pending.i);
  assert.equal(q!.answeredAt, null, "a step still to publish keeps the review");
  // Te toca no longer counts the withdrawn ones as waiting (a recently answered card stays, marked as acted on).
  const waiting = (await decisionsRead(db)).filter((r) => r.kind === "question" && !r.state).map((r) => r.ref);
  assert.ok(!waiting.includes(closed.i) && !waiting.includes(published.i));
  assert.ok(waiting.includes(pending.i));
});

// PLA-I101-2: a step that went in with every view the same as before is named, so the owner looks at it himself.
test("the module review names the steps that went in without a photo of the change", async () => {
  const m = await initiative("tienda", "Mayor o menor", 2);
  await raw.query(`update tasks set probador = '{"state":"lista","attempts":0,"error":null,"commit":"abc","at":"2026-12-10T00:00:00Z","blanks":2,"sin_foto":true}'::jsonb where key = $1`, [m.steps[1]]);
  for (const s of m.steps) await land("tienda", s, "auto");
  assert.deepEqual(await sweepModuleReviews(db), [m.i]);
  const [q] = await reviewsOf(m.i);
  assert.match(q!.question, /Revisa el módulo entero antes de publicarlo\. Sin foto del cambio \(míralos en la copia de prueba\): «Mayor o menor paso 2»\.$/);
});

// PLA-I101-3: an agent's own waiver no longer stops a step under one review per module: the review lists it.
test("the module review lists the checks an agent left unchecked, with their reasons; the owner's own waivers are not listed", async () => {
  const m = await initiative("tienda", "Selector", 2);
  await raw.query(`update checks set waived_at = now(), waived_by = '{"agent":"taller-tienda","session_id":"r"}'::jsonb, waive_reason = 'no pude tomar las capturas a 375' where task_id = (select id from tasks where key = $1)`, [m.steps[0]]);
  await raw.query(`update checks set waived_at = now(), waived_by = '{"agent":"owner","session_id":"web","machine":"screen"}'::jsonb, waive_reason = 'no hace falta' where task_id = (select id from tasks where key = $1)`, [m.steps[1]]);
  for (const s of m.steps) await land("tienda", s, "auto");
  assert.deepEqual(await sweepModuleReviews(db), [m.i]);
  const [q] = await reviewsOf(m.i);
  assert.match(q!.question, /Puntos que el equipo dejó sin comprobar: «Selector paso 1»: «c» \(no pude tomar las capturas a 375\)\.$/);
  assert.doesNotMatch(q!.question, /no hace falta/);
});
