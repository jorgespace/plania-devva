// PLA-I82-6 (guided test 4): a Taller run worked past its ticket's lease; the lease expired, the ticket went back to Ready
// with nobody on it. The runner keeps the claim of a live run's ticket; a dead run's claim still expires.
// Throwaway DB; the clock is the injected `now` plus leases shifted back to stand for time passing.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { notNull, resetTestStore, type TestStore, useOwnerCode, useTestEnv } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { runSession } = await import("../src/runner/run-session.js");
const { keepRunClaims, CLAIM_KEEP_MS } = await import("../src/runner/runner.js");

type Json = Record<string, any>;
let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const ME = { actor: { agent: "test", session_id: "i82-6" } };

before(async () => {
  raw = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
});
after(async () => {
  await closeDb?.();
});

async function runRow(key: string, status: string): Promise<string> {
  const taller = (await raw.find("agents", { roleTemplate: "taller" })).sort((a, b) => Number(a.projectId === null) - Number(b.projectId === null))[0]!.id;
  const projectId = await raw.projectId("micasa");
  return (await raw.fix((u) => u.insert("agentRuns", { agentId: taller, projectId, taskKey: key, role: "taller", status, workKey: `task:${key}`, startedAt: u.now }))).id;
}
async function claimedBy(runId: string, title: string): Promise<string> {
  const key = ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, ME as never)) as Json).key as string;
  await writes.claim(db, { project: "micasa", key, ttl_minutes: 5 } as never, { actor: { agent: "taller", session_id: runSession(runId) } } as never);
  return key;
}
const row = async (key: string) => {
  const t = (await raw.get("tasks", { key }))!;
  return { status: t.status, owner: t.owner as Json | null, lease_until: t.leaseUntil };
};
// Time passes: every lease moves back by this much.
const pass = async (minutes: number) =>
  raw.fix(async (u) => {
    for (const t of await u.find("tasks", { leaseUntil: notNull() })) await u.update("tasks", { id: t.id }, { leaseUntil: new Date(t.leaseUntil!.getTime() - minutes * 60_000) });
  });
// Any write runs the reaper.
const anyWrite = () => writes.createTask(db, { project: "micasa", title: "Otra cosa", scope: "s", checks: ["c"], status: "Backlog" } as never, ME as never);

test("PLA-I82-6: a live run keeps its ticket past the lease; a dead run's claim still expires", async () => {
  const liveId = await runRow("MIC-VIVO", "running");
  const deadId = await runRow("MIC-MUERTO", "running");
  const live = await claimedBy(liveId, "Ticket de un run vivo");
  const dead = await claimedBy(deadId, "Ticket de un run que murió");
  await raw.fix((u) => u.update("agentRuns", { id: deadId }, { status: "fail", endedAt: u.now }));

  // Four minutes in (one left on the 5-minute lease) the worker beats for the runs it supervises.
  await pass(4);
  const now = new Date();
  const kept = await keepRunClaims(db, [liveId, deadId], now);
  assert.deepEqual(kept, [live]);
  const kept0 = await row(live);
  assert.equal(new Date(kept0.lease_until!).getTime(), now.getTime() + CLAIM_KEEP_MS);

  // Three more minutes: past the original lease. The reaper takes the dead run's ticket back; the live one stays.
  await pass(3);
  await anyWrite();
  const a = await row(live);
  const b = await row(dead);
  assert.equal(a.status, "In progress");
  assert.equal(a.owner!.session_id, runSession(liveId));
  assert.equal(b.status, "Ready");
  assert.equal(b.owner, null);

  // A lease already longer than the keep window is not shortened.
  await raw.fix((u) => u.update("tasks", { key: live }, { leaseUntil: new Date(u.now.getTime() + 2 * 3_600_000) }));
  assert.deepEqual(await keepRunClaims(db, [liveId]), []);
  // No live runs, nothing to do.
  assert.deepEqual(await keepRunClaims(db, []), []);
});
