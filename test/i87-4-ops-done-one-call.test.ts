// PLA-I87-4: an ops or research step that is already done closes in one call (batch: its result, then Done), from
// Backlog, Ready or In progress, unclaimed. The checks still have to be closed, the evidence still has to fit, a
// step another session holds is still NOT_OWNER, and code steps keep Merged/Released.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { runBatch } = await import("../src/mcp/batch.js");
const { addResult } = await import("../src/mcp/evidence.js");
const { ToolError } = await import("../src/mcp/errors.js");

const A = { actor: { agent: "claude", session_id: "s-i87-4", machine: "test-mac" } };
const B = { actor: { agent: "claude", session_id: "s-other", machine: "test-mac" } };
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
});
after(async () => {
  await close?.();
  await raw?.end();
});

const step = async (work_type: string, status = "Ready", checks = ["the setting is on"]) =>
  ((await writes.createTask(db, { project: "zigzag", title: `Paso ${work_type}`, scope: "s", checks, status, work_type, ...(work_type === "bug" ? { severity: "S3" } : {}) } as never, A)) as { key: string }).key;
const row = async (key: string) => (await raw.query(`select status, owner from tasks where key = $1`, [key])).rows[0] as { status: string; owner: unknown };
async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof ToolError) return e;
    throw e;
  }
  return assert.fail("expected a refusal");
}
const failed = (e: InstanceType<typeof ToolError>) => (e.detail.failed as Record<string, unknown>) ?? {};
const closeInOneCall = (key: string, kind: string, ctx = A) =>
  runBatch(db, { project: "zigzag", ops: [{ op: "add_result", key, kind, verdict: "pass", cite: "ran it, it holds", check_ns: [1] }, { op: "set_task", key, status: "Done" }] }, ctx);

test("#1 an unclaimed Ready ops step with its check closed by its own evidence goes to Done in one call", async () => {
  const key = await step("ops");
  await closeInOneCall(key, "verify");
  const r = await row(key);
  assert.deepEqual([r.status, r.owner], ["Done", null]);
  const results = (await raw.query(`select r.kind, r.verdict from results r join tasks t on t.id = r.task_id where t.key = $1`, [key])).rows;
  assert.deepEqual(results, [{ kind: "verify", verdict: "pass" }]);
});

test("#1b from Backlog, and from In progress by the session holding it (its lease ends)", async () => {
  const backlog = await step("ops", "Backlog");
  await closeInOneCall(backlog, "live");
  assert.equal((await row(backlog)).status, "Done");
  const held = await step("ops");
  await writes.claim(db, { project: "zigzag", key: held }, A);
  await closeInOneCall(held, "verify");
  assert.deepEqual([(await row(held)).status, (await row(held)).owner], ["Done", null]);
});

test("#2 the same for research", async () => {
  const key = await step("research");
  await closeInOneCall(key, "grep");
  assert.equal((await row(key)).status, "Done");
});

test("#3 an open check refuses it with CHECKS_OPEN, and nothing is written", async () => {
  const key = await step("ops", "Ready", ["one", "two"]);
  const e = await refusal(closeInOneCall(key, "verify"));
  assert.equal(e.code, "BATCH_FAILED");
  assert.equal(failed(e).error, "CHECKS_OPEN");
  assert.equal((await row(key)).status, "Ready");
  assert.equal((await raw.query(`select count(*)::int as n from results r join tasks t on t.id = r.task_id where t.key = $1`, [key])).rows[0].n, 0);
});

test("#3b without fitting evidence it is EVIDENCE_REQUIRED (a grep is not ops evidence)", async () => {
  const key = await step("ops");
  await raw.query(`update checks set done = true where task_id = (select id from tasks where key = $1)`, [key]);
  const e = await refusal(writes.setTask(db, { project: "zigzag", key, status: "Done", version: 1 }, A));
  assert.equal(e.code, "EVIDENCE_REQUIRED");
  const e2 = await refusal(runBatch(db, { project: "zigzag", ops: [{ op: "add_result", key, kind: "grep", verdict: "pass", cite: "found it" }, { op: "set_task", key, status: "Done" }] }, A));
  assert.equal(failed(e2).error, "EVIDENCE_REQUIRED");
  assert.equal((await row(key)).status, "Ready");
});

test("#3d a pass from before a reopen does not count, a research doc alone does not close it, and a blocker holds it", async () => {
  const key = await step("ops");
  await addResult(db, { project: "zigzag", key, kind: "verify", verdict: "pass", cite: "old run" } as never, A);
  await raw.query(`update results set created_at = now() - interval '1 day' where task_id = (select id from tasks where key = $1)`, [key]);
  await raw.query(`update tasks set status_changed_at = now() - interval '1 hour' where key = $1`, [key]);
  await raw.query(`update checks set done = true where task_id = (select id from tasks where key = $1)`, [key]);
  const version = (await raw.query(`select version from tasks where key = $1`, [key])).rows[0].version as number;
  assert.equal((await refusal(writes.setTask(db, { project: "zigzag", key, status: "Done", version }, A))).code, "EVIDENCE_REQUIRED");
  const blocked = await step("ops");
  const first = await step("code");
  await raw.query(`insert into task_blockers (task_id, blocker_id) select b.id, f.id from tasks b, tasks f where b.key = $1 and f.key = $2`, [blocked, first]);
  assert.equal(failed(await refusal(closeInOneCall(blocked, "verify"))).error, "STEP_BLOCKED");
  assert.equal((await row(blocked)).status, "Ready");
});

test("#3e a code step relabelled ops in its own Done call is still a code step", async () => {
  const key = await step("code");
  await raw.query(`update checks set done = true where task_id = (select id from tasks where key = $1)`, [key]);
  await addResult(db, { project: "zigzag", key, kind: "verify", verdict: "pass", cite: "x" } as never, A);
  const e = await refusal(writes.setTask(db, { project: "zigzag", key, status: "Done", work_type: "ops", version: 1 } as never, A));
  assert.equal(e.code, "INVALID_TRANSITION");
  assert.equal((await row(key)).status, "Ready");
});

test("#3c a step another session holds is still NOT_OWNER", async () => {
  const key = await step("ops");
  await writes.claim(db, { project: "zigzag", key }, B);
  const e = await refusal(closeInOneCall(key, "verify"));
  assert.equal(failed(e).error, "NOT_OWNER");
  assert.equal((await row(key)).status, "In progress");
});

test("#4 code steps keep today's rule: Done only from Merged or Released", async () => {
  for (const wt of ["code", "bug", "debt"]) {
    const key = await step(wt);
    const e = await refusal(closeInOneCall(key, "test"));
    assert.equal(failed(e).error, "INVALID_TRANSITION", wt);
    assert.deepEqual(failed(e).allowed_from, ["Merged", "Released"], wt);
    assert.equal((await row(key)).status, "Ready", wt);
  }
});
