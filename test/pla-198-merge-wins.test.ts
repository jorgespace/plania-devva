// PLA-198: a PR merged on GitHub wins over a step still being worked.
// 1. The watchdog asks GitHub about the step's PR before it wakes anyone: merged → the step follows it, no wake.
// 2. The poller follows a merge for a step In progress (its live run is stopped, the claim released, its open
//    question closed) and for one waiting on the owner (Needs owner). A step reopened after the merge stays.
// 3. A lease a runner run left when its process ended does not keep another session from moving the step.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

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
let ts: TestStore;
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
const row = async (key: string) => {
  const t = (await ts.get("tasks", { key }))!;
  return { id: t.id, status: t.status, owner: t.owner, lease_until: t.leaseUntil, version: t.version };
};
const ago = (ms: number) => new Date(Date.now() - ms);
const span = (s: string) => {
  const [n, unit] = s.split(" ") as [string, string];
  return Number(n) * (unit.startsWith("hour") ? 60 : 1) * MIN;
};

// A Taller run that claimed the step; running, or ended without freeing it.
async function heldByRun(key: string, runStatus: "ok" | "running"): Promise<string> {
  const id = randomUUID();
  await ts.fix(async (u) => {
    await u.insert("agentRuns", {
      id, agentId: taller, projectId: pid, role: "taller", status: runStatus, summary: "listo", taskKey: key, workKey: `task:${key}`, trigger: "event",
      // PLA-I3-5: queued before it claimed the step, as a real run is (the loop reads the order).
      queuedAt: ago(6 * MIN),
      startedAt: ago(5 * MIN), endedAt: runStatus === "running" ? null : ago(MIN),
    });
    await u.update("tasks", { key }, {
      status: "In progress", statusChangedAt: ago(5 * MIN), owner: { agent: "taller-micasa", session_id: runSession(id) } as never, claimedAt: ago(5 * MIN), leaseUntil: new Date(Date.now() + 25 * MIN),
    });
  });
  return id;
}
async function storedPr(taskId: string, state: "open" | "merged", mergedAgo = "1 minute"): Promise<number> {
  const n = prNo++;
  await ts.fix((u) =>
    u.insert("pullRequests", {
      projectId: pid, repo: REPO, number: n, url: `https://github.com/${REPO}/pull/${n}`, title: "pr", taskId, state, headBranch: `plania/p-${n}`, baseBranch: "main",
      mergedAt: state === "merged" ? ago(span(mergedAgo)) : null, mergeSha: state === "merged" ? MERGE_SHA : null, ghUpdatedAt: new Date(),
    }),
  );
  return n;
}
async function openQuestion(taskId: string, statusBefore: string) {
  await ts.fix((u) => u.insert("questions", { projectId: pid, taskId, question: "¿Cierro el paso a mano?", askedBy: { agent: "taller-micasa", session_id: "run-x" } as never, statusBefore }));
}

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await ts.fix(async (u) => {
    await u.update("projects", {}, { runsPaused: true });
    const p = (await u.get("projects", { slug: "micasa" }))!;
    pid = p.id;
    await u.update("projects", { id: pid }, { runsPaused: false, settings: { ...(p.settings ?? {}), github: { repo: REPO } } as never });
  });
  taller = (await ts.get("agents", { slug: "taller-micasa" }))!.id;
});

beforeEach(async () => {
  resetTurnWatchForTests();
  calls.length = 0;
  await ts.fix(async (u) => {
    await u.delete("agentRuns", {});
    await u.delete("questions", {});
    await u.update("tasks", { projectId: pid, kind: "ticket" }, { status: "Won't do", owner: null, claimedAt: null, leaseUntil: null });
  });
});

after(async () => {
  await closeDb?.();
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
  assert.equal(await ts.count("agentRuns", { status: "queued" }), 0, "no wake");
  assert.equal(await ts.count("events", { type: "turn.healed", taskKey: key }), 0);
});

// PLA-I3-5: the watchdog follows no merge and wakes nobody; the loop frees the hold (rule held-by-ended-run).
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
  const run = (await ts.get("agentRuns", { id: runId }))!;
  assert.match(run.stopRequested ?? "", /merged on GitHub/);
  const q = (await ts.get("questions", { taskId: t.id }))!;
  assert.equal(q.answer, "PR merged on GitHub");
  assert.ok(q.answeredAt);
  const wins = (await ts.find("events", { type: "pr.merge_wins", taskId: t.id })) as { payload: Record<string, any> }[];
  assert.equal(wins.length, 1);
  assert.equal(wins[0]!.payload.from, "In progress");
  assert.equal(wins[0]!.payload.closed_questions, 1);
  // The card stops saying «Construyendo»: the step reads as integrated.
  const etapa = (await projectEtapas(db, await findProject(db, "micasa"), new Date())).byTicket.get(key)!.etapa;
  assert.equal(etapa.etapa, "integrado");
});

test("#3 a step waiting on the owner (Needs owner) when its PR merges follows the merge too", async () => {
  const key = await ticket("Paso que preguntó");
  await heldByRun(key, "ok");
  const t = await row(key);
  await ts.fix((u) => u.update("tasks", { id: t.id }, { status: "Needs owner" }));
  await openQuestion(t.id, "In progress");
  await storedPr(t.id, "merged");
  await poll();
  assert.equal((await row(key)).status, "Merged");
  assert.equal(await ts.count("questions", { taskId: t.id, answeredAt: null }), 0);
});

test("#3b a step reopened after its PR merged is old work: it stays where it is", async () => {
  const key = await ticket("Paso reabierto");
  await heldByRun(key, "running");
  const t = await row(key);
  await storedPr(t.id, "merged", "2 hours");
  await ts.fix((u) => u.insert("events", { projectId: pid, taskId: t.id, taskKey: key, type: "task.status", actor: { agent: "web", session_id: "web" } as never, payload: { from: "Done", to: "Ready" }, createdAt: ago(60 * MIN) }));
  await poll();
  assert.equal((await row(key)).status, "In progress");
});

test("#4 once a run's process has ended, another session moves its step without waiting for the lease", async () => {
  const ended = await ticket("Paso de un trabajo terminado");
  await heldByRun(ended, "ok");
  const other = { actor: { agent: "otra", session_id: "s-otra" } };
  const v = (await row(ended)).version;
  await writes.setTask(db, { project: "micasa", key: ended, version: v, status: "Ready" } as never, other);
  assert.equal((await row(ended)).status, "Ready");

  const live = await ticket("Paso de un trabajo vivo");
  await heldByRun(live, "running");
  const v2 = (await row(live)).version;
  await assert.rejects(writes.setTask(db, { project: "micasa", key: live, version: v2, status: "Ready" } as never, other), /NOT_OWNER/);
});
