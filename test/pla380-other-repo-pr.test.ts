// PLA-380: a step's PR may live in another repo of the same owner (Plania Light's, in plania-live). Plania read only
// the number of its pr_url and looked it up in the project's own repo: PLA-I122-3 moved to Merged on an unrelated PR
// with the same number, and its sisters, whose PR had merged, were refused and stayed In review.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { followMerge, otherRepoPr, pollGithubProject } = await import("../src/jobs/github.js");

const ctx = { actor: { agent: "t", session_id: "s-380", machine: "ci" } };
const SLUG = "tienda-dos-repos";
const REPO = "o/tienda";
const LIVE = "o/tienda-live";
const LIVE_SHA = "b".repeat(40);
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const calls: string[] = [];

const pr = (repo: string, n: number, merged: boolean, sha = "a".repeat(40)) => ({
  number: n,
  html_url: `https://github.com/${repo}/pull/${n}`,
  title: "pr",
  state: merged ? "closed" : "open",
  body: "",
  merged_at: merged ? "2026-12-22T06:52:48Z" : null,
  merge_commit_sha: merged ? sha : null,
  updated_at: "2026-12-22T06:52:48Z",
  head: { sha: "c".repeat(40), ref: "jl/x" },
  base: { ref: "main" },
});
const deps = (routes: Record<string, unknown>) => ({
  fetch: (async (url: string) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(path);
    const hit = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    return { status: hit ? 200 : 404, headers: { get: () => null }, json: async () => (hit ? hit[1] : {}) };
  }) as never,
  env: { GITHUB_TOKEN: "ghp_test" },
  tokenFile: () => ({ token: null }),
  fallback: false,
});
const QUIET = { [`/repos/${REPO}/pulls?`]: [], [`/repos/${REPO}/branches`]: [] };
const project = () => findProject(db, SLUG);
const status = async (key: string) => (await raw.query("select status from tasks where key = $1", [key])).rows[0].status as string;

async function inReview(title: string, prUrl: string): Promise<string> {
  const t = (await createTask(db, { project: SLUG, title, scope: "s", checks: ["c"], status: "Ready" } as never, ctx)) as { key: string };
  await raw.query("update tasks set status = 'In review', pr_url = $2, status_changed_at = now() where key = $1", [t.key, prUrl]);
  return t.key;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await raw.query(`insert into projects (slug, title, key_prefix, settings, runs_paused) values ($1, $1, 'DOS', $2, true)`, [SLUG, JSON.stringify({ github: { repo: REPO } })]);
});
beforeEach(async () => {
  calls.length = 0;
  await raw.query("update tasks set status = 'Won''t do' where status = 'In review'");
});
after(async () => {
  await closeDb();
  await raw.end();
});

test("otherRepoPr: null in the project's own repo, trusted only with the same owner", () => {
  assert.equal(otherRepoPr(REPO, `https://github.com/${REPO}/pull/10`), null);
  assert.equal(otherRepoPr(REPO, "https://github.com/O/Tienda/pull/10"), null, "GitHub names ignore case");
  assert.equal(otherRepoPr(REPO, null), null);
  assert.deepEqual(otherRepoPr(REPO, `https://github.com/${LIVE}/pull/10`), { repo: LIVE, number: 10, trusted: true });
  assert.equal(otherRepoPr(REPO, "https://github.com/stranger/tienda/pull/10")?.trusted, false);
});

test("an open PR in the other repo does not merge the step on the same number here", async () => {
  const key = await inReview("Abierto alla", `https://github.com/${LIVE}/pull/10`);
  const read = await followMerge(db, await project(), key, deps({ [`/repos/${REPO}/pulls/10`]: pr(REPO, 10, true), [`/repos/${LIVE}/pulls/10`]: pr(LIVE, 10, false) }));
  assert.equal(read.state, "not_merged");
  assert.equal(await status(key), "In review");
  assert.deepEqual(calls, [`/repos/${LIVE}/pulls/10`]);
});

test("the poll follows the merge for every step that names that PR, with one read", async () => {
  const a = await inReview("Guardar", `https://github.com/${LIVE}/pull/11`);
  const b = await inReview("Pantallas", `https://github.com/${LIVE}/pull/11`);
  await pollGithubProject(db, await project(), deps({ ...QUIET, [`/repos/${REPO}/pulls/11`]: pr(REPO, 11, false), [`/repos/${LIVE}/pulls/11`]: pr(LIVE, 11, true, LIVE_SHA) }));
  assert.equal(await status(a), "Merged");
  assert.equal(await status(b), "Merged");
  assert.equal(calls.filter((c) => c.includes("/pulls/11")).length, 1);
  const stored = (await raw.query("select repo, merge_sha from pull_requests where number = 11")).rows;
  assert.deepEqual(stored, [{ repo: LIVE, merge_sha: LIVE_SHA }]);
});

test("a merged PR in a stranger's repo moves nothing and is never read", async () => {
  const key = await inReview("Ajeno", "https://github.com/stranger/lib/pull/12");
  const d = deps({ ...QUIET, "/repos/stranger/lib/pulls/12": pr("stranger/lib", 12, true), [`/repos/${REPO}/pulls/12`]: pr(REPO, 12, true) });
  assert.equal((await followMerge(db, await project(), key, d)).state, "unreadable");
  await pollGithubProject(db, await project(), d);
  assert.equal(await status(key), "In review");
  assert.ok(!calls.some((c) => c.includes("/pulls/12")));
});

test("a PR that cannot be read in the other repo does not stop the poll", async () => {
  const key = await inReview("Sin permiso", `https://github.com/${LIVE}/pull/13`);
  await pollGithubProject(db, await project(), deps(QUIET));
  assert.equal(await status(key), "In review");
});
