// PLA-211 (guided test 4): a «Hacerlo ya» request is born Ready and owned by the PO. A PO that scoped it as code and
// put the same ticket back in Ready, still its own, was woken for it again after every run and Taller never saw it.
// Once the PO has run on a code ticket it owns, Plania hands it to Taller. Throwaway DB, fake values only.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestStore, useOwnerCode, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { loopPass } = await import("../src/runner/loop/act.js");

type Json = Record<string, any>;
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const ME = { actor: { agent: "test", session_id: "pla211" } };

before(async () => {
  ts = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
  await ts.fix(async (u) => {
    await u.update("runnerSettings", {}, { companyPaused: false });
    await u.update("projects", {}, { runsPaused: false });
  });
});
after(async () => {
  await closeDb?.();
});
const clearRuns = () => ts.fix((u) => u.delete("agentRuns", {}));
beforeEach(async () => {
  await clearRuns();
});

const projectRef = async () => ({ id: await ts.projectId("micasa"), slug: "micasa" });
async function agentOf(template: string): Promise<{ agent: never; id: string; slug: string }> {
  const micasa = await ts.projectId("micasa");
  const all = await ts.find("agents", { roleTemplate: template, projectId: [micasa, null] });
  const a = all.find((x) => x.projectId === micasa) ?? all[0];
  assert.ok(a, `seed has a ${template}`);
  return { agent: a as never, id: a.id, slug: a.slug };
}
const ticket = async (title: string, extra: Json = {}) =>
  ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", ...extra } as never, ME)) as Json).key as string;
const ownerOf = async (key: string) => {
  const t = await ts.get("tasks", { key });
  return t?.ownerAgent ? ((await ts.get("agents", { id: t.ownerAgent }))?.slug ?? null) : null;
};
const queued = async (key: string) => {
  const runs = await ts.find("agentRuns", { taskKey: key, status: "queued" });
  const slugs: string[] = [];
  for (const r of runs) {
    const a = await ts.get("agents", { id: r.agentId });
    if (a) slugs.push(a.slug);
  }
  return slugs.sort();
};
async function poRan(poId: string, key: string, status = "ok"): Promise<void> {
  const projectId = await ts.projectId("micasa");
  await ts.fix((u) =>
    u.insert("agentRuns", { agentId: poId, projectId, taskKey: key, role: "product-owner", status, workKey: `task:${key}`, startedAt: new Date(u.now.getTime() - 2 * 60_000), endedAt: u.now }),
  );
}
const version = async (key: string) => (await ts.get("tasks", { key }))!.version;

test("PLA-211 #1: a fresh «Hacerlo ya» request (no PO run yet) still wakes the PO first", async () => {
  const po = await agentOf("product-owner");
  const key = await ticket("Columna nueva en el Excel", { owner_agent: po.slug, work_type: "code" });
  assert.deepEqual(await queued(key), [po.slug]);
  assert.equal(await ownerOf(key), po.slug);
});

test("PLA-211 #2: a code ticket the PO already ran on, moved back to Ready, goes to Taller and wakes it", async () => {
  const po = await agentOf("product-owner");
  const taller = await agentOf("taller");
  const key = await ticket("Otra columna en el Excel", { owner_agent: po.slug, work_type: "code" });
  await clearRuns();
  await poRan(po.id, key);
  await writes.setTask(db, { project: "micasa", key, status: "Backlog", version: await version(key) } as never, ME);
  await writes.setTask(db, { project: "micasa", key, status: "Ready", version: await version(key) } as never, ME);
  assert.equal(await ownerOf(key), taller.slug);
  assert.deepEqual(await queued(key), [taller.slug]);
  const assigned = (await ts.find("events", { taskKey: key, type: "task.assigned" })) as { payload: Json }[];
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0]!.payload.to_agent, taller.slug);
});

test("PLA-211 #3: when a PO run ends, the code ticket it left Ready goes to Taller instead of re-waking the PO", async () => {
  const po = await agentOf("product-owner");
  const taller = await agentOf("taller");
  const left = await ticket("Ticket que el PO dejó listo", { owner_agent: po.slug, work_type: "code" });
  await clearRuns();
  await poRan(po.id, left);
  // The run that just ended was on the same ticket: the loop's pass hands it over at once (PLA-I3-5, rule po-scoped-code).
  const out = (await loopPass(db as never, new Date(), { source: "run.ended" })).queued.find((q) => q.taskKey === left);
  assert.ok(out, "queued");
  assert.equal(out.rule, "po-scoped-code");
  assert.equal(out.agent, taller.slug);
  assert.equal(await ownerOf(left), taller.slug);
  assert.deepEqual(await queued(left), [taller.slug]);
  // Later passes never give it back to the PO: it is Taller's now.
  await clearRuns();
  const again = await loopPass(db as never, new Date(), { source: "test" });
  assert.ok(!again.queued.some((q) => q.taskKey === left && q.agent === po.slug));
});

test("PLA-211 #4: an ops ticket the PO owns stays with the PO", async () => {
  const po = await agentOf("product-owner");
  const key = await ticket("Plan de la semana", { owner_agent: po.slug, work_type: "ops" });
  await clearRuns();
  await poRan(po.id, key);
  await writes.setTask(db, { project: "micasa", key, status: "Backlog", version: await version(key) } as never, ME);
  await writes.setTask(db, { project: "micasa", key, status: "Ready", version: await version(key) } as never, ME);
  assert.equal(await ownerOf(key), po.slug);
  assert.deepEqual(await queued(key), [po.slug]);
});
