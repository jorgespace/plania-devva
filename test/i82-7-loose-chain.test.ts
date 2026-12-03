// PLA-I82-7 (guided test 4): a planned chain of three loose steps (no initiative) needed the owner's «Pasar a Lista»
// on every step; steps 2 and 3 waited silently after their blocker merged. The owner starting the first step now
// starts the chain, and the first step's line says the next ones follow by themselves.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { webCtx, writeTx } = await import("../src/mcp/tx.js");
const { promoteChained } = await import("../src/mcp/blockers.js");
const { projectEtapas } = await import("../src/api/etapa.js");

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const po = { actor: { agent: "po", session_id: "po-1", machine: "m" } };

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

const file = async (title: string, waits?: string) =>
  ((await writes.createTask(db, { project: "tienda", title, status: "Backlog", scope: "s", checks: ["c"], ...(waits ? { blocked_by: [waits] } : {}) }, po)) as { key: string }).key;
const versionOf = async (key: string) => (await store.get("tasks", { key }))!.version;
const statusOf = async (keys: string[]) => Object.fromEntries((await store.find("tasks", { key: keys })).map((r) => [r.key, r.status]));
async function lands(key: string) {
  await store.fix((u) => u.update("tasks", { key }, { status: "Merged", statusChangedAt: u.now }));
  const p = await findProject(db, "tienda");
  return writeTx(db, p, po, (tx, emit) => promoteChained(tx, emit, p.id));
}

test("the owner starting the first loose step starts the chain: each next step goes Ready when the one before lands", async () => {
  const a = await file("Registrar el abono");
  const b = await file("Recibo del abono", a);
  const c = await file("Resumen por sucursal", b);

  const p = await findProject(db, "tienda");
  const line = (await projectEtapas(db, p)).byTicket.get(a)!.etapa.reason;
  assert.equal(line, "Está en Backlog: pásala a Lista y el paso que espera a esta sigue solo.");

  await writes.setTask(db, { project: "tienda", key: a, status: "Ready", version: await versionOf(a) }, webCtx);
  assert.deepEqual(await lands(a), [b]);
  assert.deepEqual(await statusOf([b, c]), { [b]: "Ready", [c]: "Backlog" });
  assert.deepEqual(await lands(b), [c]);
  assert.equal((await statusOf([c]))[c], "Ready");
});

test("a loose chain nobody started stays in Backlog, and one step put back by hand stays put", async () => {
  const a = await file("Paso suelto");
  const b = await file("Después del paso suelto", a);
  // An agent, not the owner, moved the first step: the chain was not started from the screen.
  await writes.setTask(db, { project: "tienda", key: a, status: "Ready", version: await versionOf(a) }, po);
  assert.deepEqual(await lands(a), []);
  assert.equal((await statusOf([b]))[b], "Backlog");

  const x = await file("Primero");
  const y = await file("Segundo", x);
  await store.fix((u) => u.update("tasks", { key: y }, { statusChangedAt: u.now }));
  await writes.setTask(db, { project: "tienda", key: x, status: "Ready", version: await versionOf(x) }, webCtx);
  assert.deepEqual(await lands(x), []);
});
