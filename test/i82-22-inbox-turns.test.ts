// PLA-I82-22 (guided test 4): a delivery waited for the owner's visto bueno and a step that could not start had a card
// on the Panel, but get_inbox listed neither. get_inbox now lists both, and its deliveries are Te toca's.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { postMessage, resolveThread } = await import("../src/runner/threads.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const { inboxWithTurns } = await import("../src/mcp/inbox-turns.js");
const { inbox } = await import("../src/mcp/inbox.js");

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let projectId: string;
let agentId: string;
const po = { actor: { agent: "po-tienda", session_id: "po-1" } };

before(async () => {
  store = await resetTestStore();
  projectId = (await store.fix((u) => u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND", runsPaused: false }))).id;
  agentId = (await store.fix((u) => u.insert("agents", { slug: "taller-tienda", name: "Taller", role: "taller", kind: "bot", projectId }))).id;
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
});

test("get_inbox lists a delivery waiting for the owner, as Te toca does, and a step that could not start", async () => {
  // A delivery: a research step In review with its delivery message in the project's thread.
  const d = ((await writes.createTask(db, { project: "tienda", title: "Estudio de horarios", work_type: "research", status: "Ready", scope: "s", checks: ["c"] }, po)) as { key: string }).key;
  await store.fix((u) => u.update("tasks", { key: d }, { status: "In review", statusChangedAt: u.now }));
  await postMessage(db, await resolveThread(db, "tienda"), { author: { agent: "po-tienda", role: "product-owner" }, body: "Listo el estudio de horarios.", links: [{ kind: "ticket", ref: d, title: "Estudio de horarios" }] }, po);

  // A step whose newest run failed before it started.
  const f = ((await writes.createTask(db, { project: "tienda", title: "Recibo del abono", status: "Ready", scope: "s", checks: ["c"] }, po)) as { key: string }).key;
  await store.fix((u) => u.insert("agentRuns", { agentId, projectId, taskKey: f, role: "taller", status: "fail", summary: "fail: base not allowed (branch main)", endedAt: u.now }));

  const p = await findProject(db, "tienda");
  const before = await inbox(db, p);
  assert.equal(before.items.filter((i) => i.key === d || i.key === f).length, 0, "the plain inbox never had them");

  const box = await inboxWithTurns(db, p);
  const delivery = box.items.find((i) => i.kind === "delivery");
  const failed = box.items.find((i) => i.kind === "start_failed");
  assert.equal(delivery?.key, d);
  assert.equal(delivery?.group, "pasos");
  assert.equal(failed?.key, f);
  assert.match(failed!.why, /No pudo arrancar/);
  assert.equal(box.count, before.count + 2);
  assert.equal(box.by_project.tienda, (before.by_project.tienda ?? 0) + 2);

  // Against Te toca: the same deliveries, by key.
  const tetoca = (await decisionsRead(db)).filter((r) => (r.kind === "deliverable" || r.kind === "pr") && !r.state).map((r) => r.ref);
  assert.deepEqual(box.items.filter((i) => i.kind === "delivery").map((i) => i.key), tetoca);

  // "all" lists them too; once accepted the delivery leaves.
  assert.ok((await inboxWithTurns(db, "all")).items.some((i) => i.kind === "delivery" && i.key === d));
  await store.fix((u) => u.update("threadMessages", {}, { actionState: { action: "aceptar", at: u.now.toISOString(), result: {} } as never }));
  assert.equal((await inboxWithTurns(db, p)).items.filter((i) => i.kind === "delivery").length, 0);
});

// PLA-I101-5: every held delivery read «Entregada: espera tu visto bueno.» whatever stopped it.
test("PLA-I101-5: a held delivery's why is its hold reason; one with nothing held keeps the generic line", async () => {
  const { deliveryItems } = await import("../src/mcp/inbox-turns.js");
  const base = { kind: "pr", state: null, actions: ["fusionar", "cambios"], project: "micasa", ref: "MIC-1", title: "t", at: new Date().toISOString(), links: [] } as never as import("../src/api/company-decisions.js").Decision;
  const [held] = deliveryItems([{ ...base, id: "a", sola: { entra: false, motivo: "Borrar datos: siempre te pregunta, la decides tú." } } as never]);
  assert.equal(held!.why, "Entregada y detenida: borrar datos: siempre te pregunta, la decides tú.");
  const [photo] = deliveryItems([{ ...base, id: "b", hold: "Faltan fotos: la copia no arrancó" } as never]);
  assert.equal(photo!.why, "Entregada y detenida: faltan fotos: la copia no arrancó");
  const [plain] = deliveryItems([{ ...base, id: "c" } as never]);
  assert.equal(plain!.why, "Entregada: espera tu visto bueno.");
});
