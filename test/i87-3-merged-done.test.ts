// PLA-I87-3: an agent's Done (or Merged) on an In review code step whose PR GitHub already merged goes through in one
// call: the server reads the PR (GitHub injected), records the merge as the poller would, then makes the move.
// Not merged, or GitHub unreadable: today's refusal, now saying what GitHub said, and nothing moves.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { ToolError } = await import("../src/mcp/errors.js");

const A = { actor: { agent: "test-agent", session_id: "s-i87-3" } };
const REPO = "o/micasa";
const MERGE_SHA = "abcdef1234567890abcdef1234567890abcdef12";
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let prNo = 700;

const calls: string[] = [];
type Answer = { status: number; body?: unknown } | "throw";
function github(routes: Record<string, Answer>) {
  return async (url: string) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(path);
    const hit = Object.entries(routes).find(([prefix]) => path.startsWith(prefix))?.[1];
    if (hit === "throw") throw new Error("getaddrinfo ENOTFOUND api.github.com");
    return { status: hit?.status ?? 404, headers: { get: () => null }, json: async () => hit?.body ?? {} };
  };
}
const reader = (routes: Record<string, Answer>) => ({ fetch: github(routes) as never, env: { GITHUB_TOKEN: "ghp_test" }, tokenFile: () => ({ token: null }), fallback: false });
const prBody = (n: number, merged: boolean) => ({
  number: n,
  html_url: `https://github.com/${REPO}/pull/${n}`,
  title: "pr",
  state: merged ? "closed" : "open",
  body: null,
  merged_at: merged ? new Date().toISOString() : null,
  merge_commit_sha: merged ? MERGE_SHA : "1111111111111111111111111111111111111111",
  updated_at: new Date().toISOString(),
  head: { sha: "f".repeat(40), ref: `plania/p-${n}` },
  base: { ref: "main" },
});

// An In review code step with its check closed and a PR the poller has not seen merged.
async function inReview(): Promise<{ key: string; n: number; version: number }> {
  const { key } = (await writes.createTask(db, { project: "micasa", title: `Paso ${prNo}`, scope: "s", checks: ["c"], status: "Ready" } as never, A)) as { key: string };
  const n = prNo++;
  const url = `https://github.com/${REPO}/pull/${n}`;
  const { rows } = await raw.query(`update tasks set status = 'In review', work_type = 'code', pr_url = $2, branch = $3 where key = $1 returning id, version`, [key, url, `plania/p-${n}`]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = $1`, [rows[0].id]);
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, head_branch, base_branch, gh_updated_at) values ($1, $2, $3, $4, 'pr', $5, 'open', $6, 'main', now())`,
    [pid, REPO, n, url, rows[0].id, `plania/p-${n}`],
  );
  return { key, n, version: rows[0].version };
}
const state = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
async function refusal(p: Promise<unknown>): Promise<InstanceType<typeof ToolError>> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ToolError) return e;
    throw e;
  }
  assert.fail("expected a refusal");
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`update projects set settings = settings || $1::jsonb where slug = 'micasa' returning id`, [JSON.stringify({ github: { repo: REPO } })])).rows[0].id;
});
beforeEach(() => {
  calls.length = 0;
});
after(async () => {
  writes.setMergeReader(null);
  await closeDb?.();
  await raw?.end();
});

test("#1 Done on an In review step whose PR is merged on GitHub: one call, the merge recorded as the poller would", async () => {
  const { key, n, version } = await inReview();
  writes.setMergeReader(reader({ [`/repos/${REPO}/pulls/${n}`]: { status: 200, body: prBody(n, true) } }));
  await writes.setTask(db, { project: "micasa", key, status: "Done", version }, A);
  assert.equal(await state(key), "Done");
  assert.deepEqual(calls, [`/repos/${REPO}/pulls/${n}`]);
  const pr = (await raw.query(`select state, merge_sha from pull_requests where repo = $1 and number = $2`, [REPO, n])).rows[0];
  assert.deepEqual([pr.state, pr.merge_sha], ["merged", MERGE_SHA]);
  const moves = (await raw.query(`select e.payload->>'to' as "to", e.actor->>'session_id' as who from events e join tasks t on t.id = e.task_id where t.key = $1 and e.type = 'task.status' order by e.id`, [key])).rows;
  assert.deepEqual(moves.slice(-2), [
    { to: "Merged", who: "system" },
    { to: "Done", who: "s-i87-3" },
  ]);
});

test("#1b Merged by hand on the same kind of step needs no ci result either", async () => {
  const { key, n, version } = await inReview();
  writes.setMergeReader(reader({ [`/repos/${REPO}/pulls/${n}`]: { status: 200, body: prBody(n, true) } }));
  await writes.setTask(db, { project: "micasa", key, status: "Merged", version }, A);
  assert.equal(await state(key), "Merged");
});

test("#1c the same inside a batch (its result and Done in one call)", async () => {
  const { key, n, version } = await inReview();
  writes.setMergeReader(reader({ [`/repos/${REPO}/pulls/${n}`]: { status: 200, body: prBody(n, true) } }));
  const { runBatch } = await import("../src/mcp/batch.js");
  await runBatch(db, { project: "micasa", ops: [{ op: "note", key, text: "cerrando" }, { op: "set_task", key, status: "Done", version }] }, A);
  assert.equal(await state(key), "Done");
});

test("#2 the PR is not merged: today's refusal, saying so, and nothing moves", async () => {
  const { key, n, version } = await inReview();
  writes.setMergeReader(reader({ [`/repos/${REPO}/pulls/${n}`]: { status: 200, body: prBody(n, false) } }));
  const e = await refusal(writes.setTask(db, { project: "micasa", key, status: "Done", version }, A));
  assert.equal(e.code, "INVALID_TRANSITION");
  assert.equal(e.detail.github, `PR #${n} is not merged`);
  assert.equal(await state(key), "In review");
  const m = await refusal(writes.setTask(db, { project: "micasa", key, status: "Merged", version }, A));
  assert.equal(m.code, "EVIDENCE_REQUIRED");
  assert.equal(await state(key), "In review");
});

test("#3 GitHub cannot be read (network error, server error, no token): today's refusal with the reason, nothing moves", async () => {
  for (const [answer, why] of [
    ["throw", /ENOTFOUND/],
    [{ status: 502 }, /GitHub 502/],
  ] as const) {
    const { key, n, version } = await inReview();
    writes.setMergeReader(reader({ [`/repos/${REPO}/pulls/${n}`]: answer }));
    const e = await refusal(writes.setTask(db, { project: "micasa", key, status: "Done", version }, A));
    assert.equal(e.code, "INVALID_TRANSITION");
    assert.match(String(e.detail.github), /^GitHub could not be read: /);
    assert.match(String(e.detail.github), why);
    assert.equal(await state(key), "In review");
  }
  const { key, version } = await inReview();
  writes.setMergeReader({ fetch: github({}) as never, env: {}, tokenFile: () => ({ token: null }), fallback: false });
  const e = await refusal(writes.setTask(db, { project: "micasa", key, status: "Done", version }, A));
  assert.equal(e.detail.github, "GitHub could not be read: no GitHub token");
  assert.deepEqual(calls, [`/repos/${REPO}/pulls/${prNo - 3}`, `/repos/${REPO}/pulls/${prNo - 2}`], "no call without a token");
  assert.equal(await state(key), "In review");
});

test("#4 without a reader (the jobs are off) nothing is asked and the rule is today's", async () => {
  const { key, version } = await inReview();
  writes.setMergeReader(null);
  const e = await refusal(writes.setTask(db, { project: "micasa", key, status: "Done", version }, A));
  assert.equal(e.code, "INVALID_TRANSITION");
  assert.equal(e.detail.github, undefined);
  assert.deepEqual(calls, []);
});
