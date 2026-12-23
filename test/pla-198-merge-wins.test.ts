// PLA-198: a PR merged on GitHub wins over a step still being worked.
// 1. The watchdog asks GitHub about the step's PR before it wakes anyone: merged → the step follows it, no wake.
// 2. The poller follows a merge for a step In progress (its live run is stopped, the claim released, its open
//    question closed) and for one waiting on the owner (Needs owner). A step reopened after the merge stays.
// 3. A lease a runner run left when its process ended does not keep another session from moving the step.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { pollGithubProject } = await import("../src/jobs/github.js");
const { sweepTurns, resetTurnWatchForTests } = await import("../src/jobs/turns.js");
const { runSession } = await import("../src/runner/run-session.js");
const { loopPass } = await import("../src/runner/loop/act.js");
const { projectEtapas } = await import("../src/api/etapa.js");

const A = { actor: { agent: "test-agent", session_id: "s-198" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;
const REPO = "o/micasa";
const MIN = 60_000;
const MERGE_SHA = "abcdef1234567890abcdef1234567890abcdef12";
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let taller = "";
let prNo = 500;

type Routes = Record<string, unknown>;
const calls: string[] = [];
function github(routes: Routes) {
  return async (url: string) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(path);
    const hit = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    return { status: hit ? 200 : 404, headers: { get: () => null }, json: async () => (hit ? hit[1] : {}) };
  };
}
const deps = (routes: Routes) => ({ fetch: github(routes) as never, env: { GITHUB_TOKEN: "ghp_test" }, tokenFile: () => ({ token: null }), fallback: false });
const poll = async () => pollGithubProject(db, await findProject(db, "micasa"), deps({ [`/repos/${REPO}/pulls?`]: [], [`/repos/${REPO}/branches`]: [] }));

const ticket = async (title: string) => ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready" } as never, A)) as { key: string }).key;
const row = async (key: string) => (await raw.query(`select id, status, owner, lease_until from tasks where key = $1`, [key])).rows[0];

// A Taller run that claimed the step; running, or ended without freeing it.
async function heldByRun(key: string, runStatus: "ok" | "running"): Promise<string> {
  const id = randomUUID();
  await raw.query(
    // PLA-I85-1: queued before it claimed the step, as a real run is (the loop reads the order).
    `insert into agent_runs (id, agent_id, project_id, role, status, summary, task_key, work_key, trigger, queued_at, started_at, ended_at)
     values ($1, $2, $3, 'taller', $4, 'listo', $5, 'task:' || $5, 'event', now() - interval '6 minutes', now() - interval '5 minutes', ${runStatus === "running" ? "null" : "now() - interval '1 minute'"})`,
    [id, taller, pid, runStatus, key],
  );
  await raw.query(
    `update tasks set status = 'In progress', status_changed_at = now() - interval '5 minutes', owner = $2::jsonb, claimed_at = now() - interval '5 minutes', lease_until = now() + interval '25 minutes' where key = $1`,
    [key, JSON.stringify({ agent: "taller-micasa", session_id: runSession(id) })],
  );
  return id;
}
async function storedPr(taskId: string, state: "open" | "merged", mergedAgo = "1 minute"): Promise<number> {
  const n = prNo++;
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, head_branch, base_branch, merged_at, merge_sha, gh_updated_at)
     values ($1, $2, $3, $4, 'pr', $5, $6, $7, 'main', ${state === "merged" ? "now() - $8::interval" : "null"}, ${state === "merged" ? `'${MERGE_SHA}'` : "null"}, now())`,
    [pid, REPO, n, `https://github.com/${REPO}/pull/${n}`, taskId, state, `plania/p-${n}`, ...(state === "merged" ? [mergedAgo] : [])],
  );
  return n;
}
async function openQuestion(taskId: string, statusBefore: string) {
  await raw.query(`insert into questions (project_id, task_id, question, asked_by, status_before) values ($1, $2, '¿Cierro el paso a mano?', '{"agent":"taller-micasa","session_id":"run-x"}', $3)`, [
    pid,
    taskId,
    statusBefore,
  ]);
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`update projects set runs_paused = false, settings = settings || $1::jsonb where slug = 'micasa' returning id`, [JSON.stringify({ github: { repo: REPO } })])).rows[0].id;
  taller = (await raw.query(`select id from agents where slug = 'taller-micasa'`)).rows[0].id;
});

beforeEach(async () => {
  resetTurnWatchForTests();
  calls.length = 0;
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from questions`);
  await raw.query(`update tasks set status = 'Won''t do', owner = null, claimed_at = null, lease_until = null where project_id = $1 and kind = 'ticket'`, [pid]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("#1 the watchdog finds a step an ended run holds whose PR merged on GitHub: it follows the merge and wakes nobody", async () => {
  const key = await ticket("Paso mezclado en GitHub");
  await heldByRun(key, "ok");
  const t = await row(key);
  const n = await storedPr(t.id, "open");
  const gh = deps({ [`/repos/${REPO}/pulls/${n}`]: { number: n, html_url: `https://github.com/${REPO}/pull/${n}`, title: "pr", state: "closed", body: null, merged_at: new Date().toISOString(), merge_commit_sha: MERGE_SHA, updated_at: new Date().toISOString(), head: { sha: "f".repeat(40), ref: `plania/p-${n}` }, base: { ref: "main" } } });
  const t0 = new Date();
  await sweepTurns(db, t0, ON, gh);
  const s = await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON, gh);
  assert.equal(s.merged, 1);
  assert.equal(s.healed, 0);
  assert.ok(calls.includes(`/repos/${REPO}/pulls/${n}`), "one read of that PR");
  const after = await row(key);
  assert.deepEqual([after.status, after.owner], ["Merged", null]);
  assert.equal((await raw.query(`select count(*)::int as n from agent_runs where status = 'queued'`)).rows[0].n, 0, "no wake");
  assert.equal((await raw.query(`select count(*)::int as n from events where type = 'turn.healed' and task_key = $1`, [key])).rows[0].n, 0);
});

// PLA-I85-1: the watchdog follows no merge and wakes nobody; the loop frees the hold (rule held-by-ended-run).
test("#1b with the PR still open on GitHub nothing follows a merge: the watchdog logs the gap and the loop frees the step", async () => {
  const key = await ticket("Paso con PR abierto");
  await heldByRun(key, "ok");
  const n = await storedPr((await row(key)).id, "open");
  const gh = deps({ [`/repos/${REPO}/pulls/${n}`]: { number: n, html_url: "u", title: "pr", state: "open", body: null, merged_at: null, merge_commit_sha: null, updated_at: new Date().toISOString(), head: { sha: "f".repeat(40), ref: "b" }, base: { ref: "main" } } });
  const t0 = new Date();
  await sweepTurns(db, t0, ON, gh);
  const s = await sweepTurns(db, new Date(t0.getTime() + 3 * MIN), ON, gh);
  assert.equal(s.healed, 1);
  await loopPass(db, new Date(t0.getTime() + 3 * MIN), { env: ON, source: "test" });
  assert.equal((await row(key)).status, "Ready");
});

test("#2 the poller sees a merged PR for a step In progress with a live run: run stopped, claim released, Merged, question closed", async () => {
  const key = await ticket("Paso en obra mezclado");
  const runId = await heldByRun(key, "running");
  const t = await row(key);
  await openQuestion(t.id, "In progress");
  await storedPr(t.id, "merged");
  await poll();
  const after = await row(key);
  assert.deepEqual([after.status, after.owner, after.lease_until], ["Merged", null, null]);
  const run = (await raw.query(`select stop_requested from agent_runs where id = $1`, [runId])).rows[0];
  assert.match(run.stop_requested, /merged on GitHub/);
  const q = (await raw.query(`select answer, answered_at from questions where task_id = $1`, [t.id])).rows[0];
  assert.equal(q.answer, "PR merged on GitHub");
  assert.ok(q.answered_at);
  const wins = (await raw.query(`select payload from events where type = 'pr.merge_wins' and task_id = $1`, [t.id])).rows;
  assert.equal(wins.length, 1);
  assert.equal(wins[0].payload.from, "In progress");
  assert.equal(wins[0].payload.closed_questions, 1);
  // The card stops saying «Construyendo»: the step reads as integrated.
  const etapa = (await projectEtapas(db, await findProject(db, "micasa"), new Date())).byTicket.get(key)!.etapa;
  assert.equal(etapa.etapa, "integrado");
});

test("#3 a step waiting on the owner (Needs owner) when its PR merges follows the merge too", async () => {
  const key = await ticket("Paso que preguntó");
  await heldByRun(key, "ok");
  const t = await row(key);
  await raw.query(`update tasks set status = 'Needs owner' where id = $1`, [t.id]);
  await openQuestion(t.id, "In progress");
  await storedPr(t.id, "merged");
  await poll();
  assert.equal((await row(key)).status, "Merged");
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1 and answered_at is null`, [t.id])).rows[0].n, 0);
});

test("#3b a step reopened after its PR merged is old work: it stays where it is", async () => {
  const key = await ticket("Paso reabierto");
  await heldByRun(key, "running");
  const t = await row(key);
  await storedPr(t.id, "merged", "2 hours");
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload, created_at) values ($1, $2, $3, 'task.status', '{"agent":"web","session_id":"web"}', '{"from":"Done","to":"Ready"}', now() - interval '1 hour')`,
    [pid, t.id, key],
  );
  await poll();
  assert.equal((await row(key)).status, "In progress");
});

test("#4 once a run's process has ended, another session moves its step without waiting for the lease", async () => {
  const ended = await ticket("Paso de un trabajo terminado");
  await heldByRun(ended, "ok");
  const other = { actor: { agent: "otra", session_id: "s-otra" } };
  const v = (await raw.query(`select version from tasks where key = $1`, [ended])).rows[0].version;
  await writes.setTask(db, { project: "micasa", key: ended, version: v, status: "Ready" } as never, other);
  assert.equal((await row(ended)).status, "Ready");

  const live = await ticket("Paso de un trabajo vivo");
  await heldByRun(live, "running");
  const v2 = (await raw.query(`select version from tasks where key = $1`, [live])).rows[0].version;
  await assert.rejects(writes.setTask(db, { project: "micasa", key: live, version: v2, status: "Ready" } as never, other), /NOT_OWNER/);
});
