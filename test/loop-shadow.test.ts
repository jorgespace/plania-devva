// PLA-I3-4: the loop in shadow against a real (throwaway, t_*) store. It records each difference as a loop.diff event,
// once while it lasts, and starts, queues or changes no run. With PLANIA_LOOP off it does nothing, from admission or by
// hand. PLA-I3-5: on (the default) queues; that is test/loop-on.test.ts. Every outside call is injected: no claude, no usage probe, no spawn.
import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { admit } = await import("../src/runner/runner.js");
const { shadowPass, resetShadowForTests, LOOP_DIFF_EVENT } = await import("../src/runner/loop/shadow.js");

let store: TestStore;
let pid: string;
let tallerId: string;
const db = () => makeDb().db;
const SHADOW = { PLANIA_LOOP: "shadow" } as NodeJS.ProcessEnv;
const noSpawn = () => {
  throw new Error("the shadow loop must never spawn");
};
const deps = (env: NodeJS.ProcessEnv) => ({ env, probeUsage: async () => null, spawn: noSpawn as never, spawnDetached: noSpawn as never });

before(async () => {
  store = await resetTestStore();
  pid = await store.projectId("zigzag");
  // A project's runs start paused; this one runs.
  await store.fix((uow) => uow.update("projects", { id: pid }, { runsPaused: false }));
});

beforeEach(async () => {
  resetShadowForTests();
  await store.fix(async (uow) => {
    for (const t of await uow.find("events", { type: LOOP_DIFF_EVENT })) await uow.delete("events", { id: t.id });
    for (const r of await uow.find("agentRuns", { projectId: pid })) await uow.delete("agentRuns", { id: r.id });
    for (const t of await uow.find("tasks", { projectId: pid })) await uow.delete("tasks", { id: t.id });
    for (const a of await uow.find("agents", { slug: "loop-taller" })) await uow.delete("agents", { id: a.id });
    tallerId = (await uow.insert("agents", { slug: "loop-taller", name: "Taller", role: "taller", kind: "coder", adapter: "claude_code", projectId: pid, roleTemplate: "taller" })).id;
    // A standalone, unowned code ticket written straight into Ready: no move, so no wake rule queued anything for it.
    await uow.insert("tasks", { projectId: pid, kind: "ticket", key: "ZIG-L1", title: "Ready, nobody woken", status: "Ready", workType: "code", statusChangedAt: new Date(Date.now() - 60_000) });
    // A Done ticket with a wake still queued for it (not before an hour from now, so admission leaves it queued).
    await uow.insert("tasks", { projectId: pid, kind: "ticket", key: "ZIG-L2", title: "Done already", status: "Done", workType: "code" });
    await uow.insert("agentRuns", { agentId: tallerId, projectId: pid, taskKey: "ZIG-L2", workKey: "task:ZIG-L2", role: "taller", status: "queued", trigger: "event", reason: "ticket ready", notBefore: new Date(Date.now() + 3_600_000) });
  });
});

const diffs = async () => (await store.find("events", { type: LOOP_DIFF_EVENT, projectId: pid })).map((e) => e.payload as Record<string, unknown>);
const runs = async () => (await store.find("agentRuns", { projectId: pid })).map((r) => `${r.taskKey}:${r.status}`).sort();

test("in shadow the loop logs each difference once and starts no run", async () => {
  const runsBefore = await runs();
  const pass = await shadowPass(db(), new Date(), { env: SHADOW, source: "timer" });
  assert.equal(pass.mode, "shadow");
  const mine = (await diffs()).map((p) => `${p.kind}:${p.task_key}:${p.agent}:${p.rule ?? p.trigger}:${p.source}:${p.mode}`).sort();
  assert.deepEqual(mine, ["extra:ZIG-L2:loop-taller:event:timer:shadow", "missing:ZIG-L1:loop-taller:ready-taller:timer:shadow"]);
  // Nothing queued, started or ended.
  assert.deepEqual(await runs(), runsBefore);
  // A difference that lasts is logged once.
  await shadowPass(db(), new Date(), { env: SHADOW, source: "timer" });
  assert.equal((await diffs()).length, 2);
});

test("admission runs the shadow pass first, and it starts nothing of its own", async () => {
  const runsBefore = await runs();
  const out = await admit(db(), new Date(), deps(SHADOW));
  assert.equal(out.started, 0);
  assert.deepEqual(await runs(), runsBefore);
  assert.deepEqual((await diffs()).map((p) => `${p.kind}:${p.task_key}:${p.source}`).sort(), ["extra:ZIG-L2:admission", "missing:ZIG-L1:admission"]);
});

// PLA-I3-5: rewritten. on is the default and queues (loop-on.test.ts); here, with wakes off (PLANIA_JOBS unset, no
// PLANIA_EVENT_WAKES), admission's pass in on queues nothing and records nothing, as the wake table did with wakes off.
test("on with wakes off: admission's pass queues nothing and records nothing", async () => {
  const runsBefore = await runs();
  await admit(db(), new Date(), deps({ PLANIA_LOOP: "on" } as NodeJS.ProcessEnv));
  assert.deepEqual(await runs(), runsBefore);
  assert.deepEqual(await diffs(), []);
});

test("PLANIA_LOOP off: no pass, no event, from admission or by hand", async () => {
  for (const env of [{ PLANIA_LOOP: "off" }] as NodeJS.ProcessEnv[]) {
    const pass = await shadowPass(db(), new Date(), { env });
    assert.deepEqual(pass, { mode: "off", differences: [], recorded: [] });
    await admit(db(), new Date(), deps(env));
  }
  assert.deepEqual(await diffs(), []);
});

test("a difference that goes away and comes back is logged again", async () => {
  await shadowPass(db(), new Date(), { env: SHADOW });
  // The wake table catches up: a run is queued for ZIG-L1, so it is no longer missing.
  await store.fix((uow) => uow.insert("agentRuns", { agentId: tallerId, projectId: pid, taskKey: "ZIG-L1", workKey: "task:ZIG-L1", role: "taller", status: "queued", trigger: "event", reason: "ticket ready", notBefore: new Date(Date.now() + 3_600_000) }));
  const settled = await shadowPass(db(), new Date(), { env: SHADOW });
  assert.deepEqual(settled.differences.filter((d) => d.kind === "missing" && d.want.taskKey === "ZIG-L1"), []);
  // It ends without having its turn (a crash): missing again, and logged again.
  await store.fix(async (uow) => {
    const r = (await uow.find("agentRuns", { taskKey: "ZIG-L1" }))[0]!;
    await uow.update("agentRuns", { id: r.id }, { status: "fail", stopReason: "worker_lost", endedAt: new Date() });
  });
  await shadowPass(db(), new Date(), { env: SHADOW });
  assert.equal((await diffs()).filter((p) => p.kind === "missing" && p.task_key === "ZIG-L1").length, 2);
});
