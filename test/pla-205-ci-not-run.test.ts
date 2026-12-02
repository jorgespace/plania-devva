// PLA-205: a CI job that never ran is not a CI job that failed.
// GitHub ends a job it found no runner for as `cancelled`, with no step run. The poller used to read that as a red
// check: a `ci` result with verdict fail, pr.ci_failed, and the finished step sent from In review back to Ready.
// 1. A cancelled check leaves the step In review: the PR reads pending, no ci result, no pr.ci_failed, one note.
// 2. A real failure still records the failure and sends the step back, also with a cancelled sibling beside it.
// 3. A pass that arrives after the cancelled attempt, on the same head, is recorded as a pass.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { pollGithubProject, ciStateOf } = await import("../src/jobs/github.js");

const ctx = { actor: { agent: "t", session_id: "s-205", machine: "ci" } };
const SLUG = "tienda-ci";
const REPO = "o/tienda-ci";
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let prNo = 300;

function github(routes: Record<string, unknown>) {
  return async (url: string) => {
    const path = url.replace("https://api.github.com", "");
    const hit = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    return { status: hit ? 200 : 404, headers: { get: () => null }, json: async () => (hit ? hit[1] : {}) };
  };
}
const deps = (fetch: unknown) => ({ fetch: fetch as never, env: { GITHUB_TOKEN: "ghp_test" }, tokenFile: () => ({ token: null }), fallback: false });
const poll = async (routes: Record<string, unknown>) => pollGithubProject(db, await findProject(db, SLUG), deps(github(routes)));
const status = async (key: string) => (await ts.get("tasks", { key }))!.status;
const taskId = async (key: string) => (await ts.get("tasks", { key }))!.id;
const ciResults = async (key: string) =>
  (await ts.find("results", { taskId: await taskId(key), kind: "ci" }, { orderBy: [{ column: "createdAt" }] })).map((r) => ({ verdict: r.verdict, cite: r.cite }));
const eventsOf = async (key: string, type: string) =>
  (await ts.find("events", { taskId: await taskId(key), type }, { orderBy: [{ column: "id" }] })).map((r) => r.payload as Record<string, unknown>);
const ciOf = async (n: number) => {
  const pr = (await ts.get("pullRequests", { repo: REPO, number: n }))!;
  return { ci_state: pr.ciState, ci_url: pr.ciUrl };
};

type Run = { name: string; status: string; conclusion: string | null; html_url: string; head_sha: string };
const job = (name: string, conclusion: string | null, sha: string, st = conclusion ? "completed" : "in_progress"): Run => ({ name, status: st, conclusion, html_url: `https://ci.test/${name}`, head_sha: sha });

/** One In review step with an open PR on `sha`, and the routes a poll reads for it. */
async function delivered(title: string, sha: string) {
  const t = (await createTask(db, { project: SLUG, title, scope: "s", checks: ["c"], status: "Ready" } as never, ctx)) as { key: string };
  await ts.fix((u) => u.update("tasks", { key: t.key }, { status: "In review", statusChangedAt: new Date(Date.now() - 2 * 3_600_000) }));
  const n = prNo++;
  const c = `/repos/${REPO}/commits/${sha}`;
  const routes: Record<string, unknown> = {
    [`/repos/${REPO}/pulls?`]: [
      {
        number: n,
        html_url: `https://github.com/${REPO}/pull/${n}`,
        title: "pr",
        state: "open",
        body: `Plania: ${t.key}\n`,
        merged_at: null,
        merge_commit_sha: null,
        updated_at: "2026-11-30T08:00:00Z",
        head: { sha, ref: `jl/b-${n}` },
        base: { ref: "main" },
      },
    ],
    [`/repos/${REPO}/branches`]: [],
    [`/repos/${REPO}/pulls/`]: [],
    [`${c}/status`]: { state: "pending", total_count: 0, statuses: [] },
  };
  const runs = (...list: Run[]) => {
    routes[`${c}/check-runs`] = { total_count: list.length, check_runs: list };
  };
  return { key: t.key, n, routes, runs };
}

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await ts.fix(async (u) => {
    await u.update("projects", {}, { runsPaused: true });
    await u.insert("projects", { slug: SLUG, title: SLUG, keyPrefix: "TCI", settings: { github: { repo: REPO } } as never, runsPaused: true });
  });
});
after(async () => {
  await closeDb();
});

describe("PLA-205: the state of a head, from its check runs", () => {
  const S = "9".repeat(40);
  test("a cancelled check alone is pending and is named as not run, never as failed", () => {
    const r = ciStateOf([job("tests (macos)", "cancelled", S), job("tests (linux)", "success", S)], []);
    assert.equal(r.state, "pending");
    assert.equal(r.failed, null);
    assert.deepEqual(r.notRun, { name: "tests (macos)", url: "https://ci.test/tests (macos)" });
    assert.equal(r.url, "https://ci.test/tests (macos)", "the link goes to the run that needs a re-run");
  });

  test("a real failure beside a cancelled sibling is red and names the check that failed", () => {
    const r = ciStateOf([job("tests (macos)", "cancelled", S), job("tests (linux)", "failure", S)], []);
    assert.equal(r.state, "failure");
    assert.deepEqual(r.failed, { name: "tests (linux)", why: "failure", url: "https://ci.test/tests (linux)" });
    assert.equal(r.notRun, null);
  });

  test("failure, timed_out and action_required read as before; a red commit status too", () => {
    for (const why of ["failure", "timed_out", "action_required"]) {
      const r = ciStateOf([job("tests", why, S)], []);
      assert.deepEqual([r.state, r.failed?.why, r.notRun], ["failure", why, null]);
    }
    const st = ciStateOf([job("tests", "cancelled", S)], [{ context: "host", state: "error", target_url: "https://host.test/1" }]);
    assert.deepEqual([st.state, st.failed?.name, st.notRun], ["failure", "host", null]);
  });

  test("green and running heads carry no notRun", () => {
    assert.deepEqual(ciStateOf([job("tests", "success", S), job("lint", "skipped", S)], []).notRun, null);
    assert.equal(ciStateOf([job("tests", "success", S)], []).state, "success");
    assert.deepEqual([ciStateOf([job("tests", null, S)], []).state, ciStateOf([job("tests", null, S)], []).notRun], ["pending", null]);
  });
});

describe("PLA-205: the poller and a job that never ran", () => {
  test("a cancelled job leaves the step In review, records no failing result, then a re-run's pass is recorded", async () => {
    const SHA = "a".repeat(40);
    const d = await delivered("Entrega con un job sin runner", SHA);
    // GitHub never found a runner: the job ends cancelled; its sibling passed.
    d.runs(job("tests (macos)", "cancelled", SHA), job("tests (linux)", "success", SHA));
    const first = await poll(d.routes);
    assert.equal(first.ci, 0, "no ci result is counted");
    assert.equal(await status(d.key), "In review", "nothing failed: the step stays in review");
    assert.deepEqual(await ciResults(d.key), [], "no fail result, and no pass either");
    assert.deepEqual(await eventsOf(d.key, "pr.ci_failed"), [], "the builder is not woken for a failure that did not happen");
    assert.deepEqual(await ciOf(d.n), { ci_state: "pending", ci_url: "https://ci.test/tests (macos)" });
    const notes = async () => (await eventsOf(d.key, "note")).map((p) => p.text);
    assert.deepEqual(await notes(), [`CI did not run on PR #${d.n} (tests (macos): cancelled). Nothing failed: the check needs a re-run`]);

    // Later ticks, nothing re-run yet: still asked, nothing written twice.
    const again = await poll(d.routes);
    assert.equal(again.ci, 0);
    assert.equal(await status(d.key), "In review");
    assert.equal((await notes()).length, 1, "the note is said once per head");
    assert.deepEqual(await ciResults(d.key), []);

    // The job is re-run on the same head: queued, then green. Neither the PR's updated_at nor its head moves.
    d.runs(job("tests (macos)", null, SHA, "queued"), job("tests (linux)", "success", SHA));
    await poll(d.routes);
    assert.equal((await ciOf(d.n)).ci_state, "pending");
    d.runs(job("tests (macos)", "success", SHA), job("tests (linux)", "success", SHA));
    const green = await poll(d.routes);
    assert.equal(green.ci, 1);
    assert.equal((await ciOf(d.n)).ci_state, "success");
    assert.deepEqual(await ciResults(d.key), [{ verdict: "pass", cite: "2 checks green" }], "the later pass is the only ci result");
    assert.equal(await status(d.key), "In review");
    assert.equal((await notes()).length, 1);
  });

  test("a job seen queued and then cancelled is still said, though the PR read pending all along", async () => {
    const SHA = "b".repeat(40);
    const d = await delivered("Entrega con un job en cola", SHA);
    d.runs(job("tests (macos)", null, SHA, "queued"));
    await poll(d.routes);
    assert.equal((await ciOf(d.n)).ci_state, "pending");
    assert.deepEqual(await eventsOf(d.key, "note"), []);
    d.runs(job("tests (macos)", "cancelled", SHA));
    await poll(d.routes);
    assert.equal(await status(d.key), "In review");
    assert.equal((await ciOf(d.n)).ci_state, "pending");
    assert.deepEqual(await ciResults(d.key), []);
    assert.equal((await eventsOf(d.key, "note")).length, 1);
  });

  test("a real failure still records the failure and sends the step back, a cancelled sibling beside it or not", async () => {
    const SHA = "c".repeat(40);
    const d = await delivered("Entrega con una prueba rota", SHA);
    // fail-fast: one job fails, GitHub cancels its sibling. The cancelled one comes first in the list.
    d.runs(job("tests (macos)", "cancelled", SHA), job("tests (linux)", "failure", SHA));
    const red = await poll(d.routes);
    assert.equal(red.ci, 1);
    assert.equal(await status(d.key), "Ready", "a red check sends it back from review");
    assert.deepEqual(await ciResults(d.key), [{ verdict: "fail", cite: "tests (linux): failure" }], "the failing check is the one named");
    const [failed] = await eventsOf(d.key, "pr.ci_failed");
    assert.deepEqual([failed?.check, failed?.sha, failed?.url], ["tests (linux)", SHA, "https://ci.test/tests (linux)"]);
    assert.equal((await ciOf(d.n)).ci_state, "failure");
    const notes = (await eventsOf(d.key, "note")).map((p) => p.text);
    assert.deepEqual(notes, [`CI red on PR #${d.n} (tests (linux)); back from review`], "no «did not run» note on a red head");

    const SHA2 = "d".repeat(40);
    const plain = await delivered("Entrega con una sola prueba rota", SHA2);
    plain.runs(job("tests", "failure", SHA2));
    await poll({ ...d.routes, ...plain.routes, [`/repos/${REPO}/pulls?`]: plain.routes[`/repos/${REPO}/pulls?`] });
    assert.equal(await status(plain.key), "Ready");
    assert.deepEqual(await ciResults(plain.key), [{ verdict: "fail", cite: "tests: failure" }]);
    assert.equal((await eventsOf(plain.key, "pr.ci_failed")).length, 1);
  });

  test("a step a real failure sent back returns to review when the re-run passes, a cancelled attempt in between", async () => {
    const SHA = "e".repeat(40);
    const d = await delivered("Entrega con una prueba inestable", SHA);
    d.runs(job("tests", "failure", SHA));
    await poll(d.routes);
    assert.equal(await status(d.key), "Ready");
    // The re-run finds no runner, then a second re-run passes.
    d.runs(job("tests", "cancelled", SHA));
    await poll(d.routes);
    assert.equal(await status(d.key), "Ready", "a cancelled re-run neither returns it nor fails it again");
    assert.equal((await ciOf(d.n)).ci_state, "pending");
    assert.equal((await ciResults(d.key)).length, 1);
    d.runs(job("tests", "success", SHA));
    await poll(d.routes);
    assert.equal(await status(d.key), "In review", "green again: back in review");
    assert.deepEqual((await ciResults(d.key)).map((r) => r.verdict), ["fail", "pass"]);
  });
});
