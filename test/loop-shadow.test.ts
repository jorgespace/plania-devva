// PLA-I83-5 (fork PLA-I3-4): the loop in shadow against a throwaway Postgres database. It records each difference as a
// loop.diff event, once while it lasts, and starts, queues or changes no run. With PLANIA_LOOP off it does nothing, from
// admission or by hand. PLA-I85-1: on (the default) queues; that is test/loop-on.test.ts. Every outside call is
// injected: no claude, no usage probe, no spawn.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { admit } = await import("../src/runner/runner.js");
const { shadowPass, resetShadowForTests, LOOP_DIFF_EVENT } = await import("../src/runner/loop/shadow.js");

let raw: TestDb;
let pid: string;
let tallerId: string;
let closeDb: () => Promise<void>;
let dbi: ReturnType<typeof makeDb>["db"];
const db = () => dbi;
const SHADOW = { PLANIA_LOOP: "shadow" } as NodeJS.ProcessEnv;
const noSpawn = () => {
  throw new Error("the shadow loop must never spawn");
};
const deps = (env: NodeJS.ProcessEnv) => ({ env, probeUsage: async () => null, spawn: noSpawn as never, spawnDetached: noSpawn as never });
const queueRun = (key: string) =>
  raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, work_key, role, status, trigger, reason, not_before)
     values ($1, $2, $3, 'task:' || $3, 'taller', 'queued', 'event', 'ticket ready', now() + interval '1 hour')`,
    [tallerId, pid, key],
  );

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  dbi = made.db;
  closeDb = made.close;
  pid = (await raw.query(`select id from projects where slug = 'zigzag'`)).rows[0].id;
  // A project's runs start paused; this one runs.
  await raw.query(`update projects set runs_paused = false where id = $1`, [pid]);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

beforeEach(async () => {
  resetShadowForTests();
  // Foreign-key order: runs, events, tasks, then the agent.
  await raw.query(`delete from agent_runs where project_id = $1`, [pid]);
  await raw.query(`delete from events where type = $1 or project_id = $2`, [LOOP_DIFF_EVENT, pid]);
  await raw.query(`delete from tasks where project_id = $1`, [pid]);
  await raw.query(`delete from agents where slug = 'loop-taller'`);
  tallerId = (
    await raw.query(
      `insert into agents (slug, name, role, kind, adapter, project_id, role_template) values ('loop-taller', 'Taller', 'taller', 'coder', 'claude_code', $1, 'taller') returning id`,
      [pid],
    )
  ).rows[0].id;
  // A standalone, unowned code ticket written straight into Ready: no move, so no wake rule queued anything for it.
  await raw.query(
    `insert into tasks (project_id, kind, key, title, status, work_type, status_changed_at) values ($1, 'ticket', 'ZIG-L1', 'Ready, nobody woken', 'Ready', 'code', now() - interval '1 minute')`,
    [pid],
  );
  // A Done ticket with a wake still queued for it (not before an hour from now, so admission leaves it queued).
  await raw.query(`insert into tasks (project_id, kind, key, title, status, work_type) values ($1, 'ticket', 'ZIG-L2', 'Done already', 'Done', 'code')`, [pid]);
  await queueRun("ZIG-L2");
});

const diffs = async () => (await raw.query(`select payload from events where type = $1 and project_id = $2 order by id`, [LOOP_DIFF_EVENT, pid])).rows.map((e) => e.payload as Record<string, unknown>);
const runs = async () => (await raw.query(`select task_key, status from agent_runs where project_id = $1`, [pid])).rows.map((r) => `${r.task_key}:${r.status}`).sort();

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

// PLA-I85-1: rewritten. on is the default and queues (loop-on.test.ts); here, with wakes off (PLANIA_JOBS unset, no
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
  await queueRun("ZIG-L1");
  const settled = await shadowPass(db(), new Date(), { env: SHADOW });
  assert.deepEqual(settled.differences.filter((d) => d.kind === "missing" && d.want.taskKey === "ZIG-L1"), []);
  // It ends without having its turn (a crash): missing again, and logged again.
  await raw.query(`update agent_runs set status = 'fail', stop_reason = 'worker_lost', ended_at = now() where task_key = 'ZIG-L1'`);
  await shadowPass(db(), new Date(), { env: SHADOW });
  assert.equal((await diffs()).filter((p) => p.kind === "missing" && p.task_key === "ZIG-L1").length, 2);
});

// PLA-I83-5 (ticket check 9, pinned default): loop.diff is not activity. The rows stay readable with list_events, and
// out of what the owner's screens read: get_resume's recent list and last movement, the projects' activity bars.
test("loop.diff rows stay out of get_resume's recent list and the activity counts, and list_events still returns them", async () => {
  const { resumeDigest } = await import("../src/mcp/resume.js");
  const { findProject, listEvents } = await import("../src/mcp/queries.js");
  const { isActivity } = await import("../src/state/activity.js");
  await raw.query(`delete from events where project_id = $1`, [pid]);
  await shadowPass(db(), new Date(), { env: SHADOW });
  assert.equal((await diffs()).length, 2);
  const digest = (await resumeDigest(db(), await findProject(db(), "zigzag"))) as { recent: { type: string }[] };
  assert.deepEqual(digest.recent.filter((e) => e.type === LOOP_DIFF_EVENT), []);
  const active = (await raw.store.find("events", { projectId: pid })).filter((e) => isActivity(e.type));
  assert.equal(active.length, 0, "no activity counted for the project");
  const listed = (await listEvents(db(), pid, { types: ["loop"] })) as unknown as { events?: { type: string }[] } | { type: string }[];
  const rows = Array.isArray(listed) ? listed : (listed.events ?? []);
  assert.equal(rows.filter((e) => e.type === LOOP_DIFF_EVENT).length, 2, "list_events still returns them");
});
