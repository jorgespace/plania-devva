// PLA-I82-28 (guided test 4): a run's next_action that names the owner («Pendiente: <owner> revisa la muestra»)
// became an inbox task with «mark done», next to the real card. A run's initiative notes make no human action now;
// the same line from a human (an interactive session, the owner's screen) still does.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { webCtx } = await import("../src/mcp/tx.js");

let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const run = { actor: { agent: "po", session_id: "run-abcd1234ef567890" } };
const runByHeader = { actor: { agent: "po", session_id: "po-session" }, runSession: "run-0123456789abcdef" };
const human = { actor: { agent: "claude", session_id: "laptop-1", machine: "laptop" } };

before(async () => {
  raw = await resetTestStore();
  await raw.fix((u) => u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND" }));
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
});

async function humanActions(key: string): Promise<string[]> {
  const t = await raw.get("tasks", { key });
  const rows = t ? await raw.find("blockers", { taskId: t.id, type: "human_action" }) : [];
  return rows.map((r) => String((r.spec as { text: string }).text));
}
const versionOf = async (key: string) => (await raw.get("tasks", { key }))!.version;

test("a run's next_action naming the owner makes no human action, and says why", async () => {
  const made = (await writes.createTask(db, { project: "tienda", key: "TND-I1", kind: "initiative", title: "Catálogo" }, human)) as { key: string };
  const r = (await writes.setTask(db, { project: "tienda", key: made.key, next_action: "Owner: revisa la muestra del paso 2", version: await versionOf(made.key) }, run)) as { warnings?: { code: string }[] };
  assert.deepEqual(await humanActions(made.key), []);
  assert.ok(r.warnings?.some((w) => typeof w === "object" && w.code === "RUN_OWNER_LINE_IGNORED"), JSON.stringify(r));

  // A run named by the X-Plania-Run header (an agent token with its own session id) is a run too.
  await writes.setTask(db, { project: "tienda", key: made.key, in_progress_note: "El dueño revisa la muestra cuando la vea.", next_action: "Owner: decide si lo acepta", version: await versionOf(made.key) }, runByHeader);
  assert.deepEqual(await humanActions(made.key), []);
});

test("the same owner line from a human still becomes a human action", async () => {
  await writes.createTask(db, { project: "tienda", key: "TND-I2", kind: "initiative", title: "Agenda" }, human);
  await writes.setTask(db, { project: "tienda", key: "TND-I2", next_action: "Owner: pon la llave del correo", version: await versionOf("TND-I2") }, human);
  assert.deepEqual(await humanActions("TND-I2"), ["pon la llave del correo"]);

  await writes.createTask(db, { project: "tienda", key: "TND-I3", kind: "initiative", title: "Pagos" }, webCtx);
  await writes.setTask(db, { project: "tienda", key: "TND-I3", next_action: "Owner: firma el contrato", version: await versionOf("TND-I3") }, webCtx);
  assert.deepEqual(await humanActions("TND-I3"), ["firma el contrato"]);
});

test("a run's later write keeps a human's line, and a run's blocked_note still raises one", async () => {
  // The run writes another field; the human's next_action line stays (it is resynced, not dropped).
  await writes.setTask(db, { project: "tienda", key: "TND-I2", in_progress_note: "Paso 1 en marcha", version: await versionOf("TND-I2") }, run);
  assert.deepEqual(await humanActions("TND-I2"), ["pon la llave del correo"]);

  await writes.createTask(db, { project: "tienda", key: "TND-1", title: "Paso", scope: "s", checks: ["c"] }, human);
  await writes.setTask(db, { project: "tienda", key: "TND-1", status: "Blocked", note: "Owner: conecta la cuenta del banco", version: await versionOf("TND-1") }, run);
  assert.deepEqual(await humanActions("TND-1"), ["conecta la cuenta del banco"]);
});
