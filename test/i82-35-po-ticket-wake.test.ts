// PLA-I82-35 (guided test 4): a PO run that splits a «Hacerlo ya» into a standalone code ticket, Ready and unowned,
// left Taller asleep until the watchdog healed it ~3.5 min later. The ticket's task.created now queues the Taller wake.
// Throwaway DB, fake values only; no watchdog tick runs here.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestStore, type TestStore, useOwnerCode, useTestEnv } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { runSession } = await import("../src/runner/run-session.js");

type Json = Record<string, any>;
let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;

before(async () => {
  raw = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
  await raw.fix(async (u) => {
    await u.update("runnerSettings", { id: 1 }, { companyPaused: false });
    await u.update("projects", {}, { runsPaused: false });
  });
});
after(async () => {
  await closeDb?.();
});
beforeEach(async () => {
  await raw.fix((u) => u.delete("agentRuns", {}));
});

async function agentOf(template: string): Promise<{ id: string; slug: string }> {
  const micasa = await raw.projectId("micasa");
  const a = (await raw.find("agents", { roleTemplate: template, projectId: [micasa, null] })).sort((x, y) => Number(x.projectId === null) - Number(y.projectId === null))[0];
  assert.ok(a, `seed has a ${template}`);
  return { id: a.id, slug: a.slug };
}
// A live run of this agent, and the actor it writes as.
async function liveRun(agentId: string, role: string): Promise<Json> {
  const projectId = await raw.projectId("micasa");
  const id = (await raw.fix((u) => u.insert("agentRuns", { agentId, projectId, taskKey: "MIC-PEDIDO", role, status: "running", workKey: "task:MIC-PEDIDO", startedAt: u.now }))).id;
  return { actor: { agent: "run", session_id: runSession(id) } };
}
const ticket = async (ctx: Json, title: string, extra: Json = {}) =>
  ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", ...extra } as never, ctx as never)) as Json).key as string;
const queued = async (key: string) =>
  Promise.all((await raw.find("agentRuns", { taskKey: key, status: "queued" })).map(async (r) => (await raw.get("agents", { id: r.agentId }))!.slug));

test("PLA-I82-35 #1: a Ready, unowned code ticket a PO run creates queues a Taller wake from task.created", async () => {
  const po = await agentOf("product-owner");
  const taller = await agentOf("taller");
  const ctx = await liveRun(po.id, "product-owner");
  const key = await ticket(ctx, "Columna nueva en la tabla", { work_type: "code" });
  assert.deepEqual(await queued(key), [taller.slug]);
  const wake = await raw.find("events", { taskKey: key, type: "wake.queued" });
  assert.equal(wake.length, 1);
  // PLA-I3-5: the loop queued it (rule ready-taller), nudged by the write that created it.
  assert.equal(wake[0]!.payload.from_event, "loop");
  assert.equal(wake[0]!.payload.rule, "ready-taller");
});

// PLA-I3-5: rewritten against the loop. The wake table woke Taller on creation only for a PO run's ticket; the loop's
// ready-taller rule reads the state, which does not say who created it (docs/loop.md rule 15, the difference shadow
// predicted): a person's unowned code ticket in Ready gets Taller too, instead of waiting for the watchdog.
test("PLA-I82-35 #2: the same ticket made by a person (not a PO run) gets Taller as well (the loop reads the state)", async () => {
  const taller = await agentOf("taller");
  const key = await ticket({ actor: { agent: "test", session_id: "i82-35" } }, "Ticket suelto de una persona", { work_type: "code" });
  assert.deepEqual(await queued(key), [taller.slug]);
});

// PLA-I3-5: ops is Taller work for the loop (rule 1, as the old move-to-Ready rule had it); a ticket behind a blocker
// still waits.
test("PLA-I82-35 #3: a PO run's unowned ops ticket gets Taller; one behind a blocker does not", async () => {
  const po = await agentOf("product-owner");
  const taller = await agentOf("taller");
  const ctx = await liveRun(po.id, "product-owner");
  const ops = await ticket(ctx, "Plan de la semana", { work_type: "ops" });
  assert.deepEqual(await queued(ops), [taller.slug]);
  const first = await ticket(ctx, "Paso uno", { work_type: "code", status: "Backlog" });
  const second = await ticket(ctx, "Paso dos", { work_type: "code", blocked_by: [first] });
  assert.deepEqual(await queued(second), []);
});
