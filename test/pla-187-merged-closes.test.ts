// PLA-187: shipped work stops waiting as if it were queued.
// 1. A Ready or Backlog step whose linked PR merged after its last move follows the merge (Merged), and the screen
//    reads it as merged before the poller gets there; a merge from before that move (old work the step was reopened
//    from) moves nothing.
// 2. An In review phase with no PR of its own follows its initiative's merged PR.
// 3. A step a red check sent back from review returns to it once the same PR is green again (a re-run touches
//    neither the PR nor its head); a step sent back for another reason stays Ready.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { findProject } = await import("../src/mcp/queries.js");
const { pollGithubProject } = await import("../src/jobs/github.js");
const { etapaOf } = await import("../src/api/etapa.js");

const ctx = { actor: { agent: "t", session_id: "s-187", machine: "ci" } };
const SLUG = "tienda-cierre";
const REPO = "o/tienda";
const SHA = "1".repeat(40);
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let projectId = "";
let prNo = 100;

function github(routes: Record<string, unknown>) {
  return async (url: string) => {
    const path = url.replace("https://api.github.com", "");
    const hit = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    return { status: hit ? 200 : 404, headers: { get: () => null }, json: async () => (hit ? hit[1] : {}) };
  };
}
const deps = (fetch: unknown) => ({ fetch: fetch as never, env: { GITHUB_TOKEN: "ghp_test" }, tokenFile: () => ({ token: null }), fallback: false });
const status = async (key: string) => (await ts.get("tasks", { key }))!.status;
const idOf = async (key: string) => (await ts.get("tasks", { key }))!.id;
const ago = (span: string) => {
  const [n, unit] = span.split(" ") as [string, string];
  return new Date(Date.now() - Number(n) * (unit.startsWith("hour") ? 3_600_000 : 60_000));
};
const lastNote = async (taskId: string) =>
  ((await ts.find("events", { taskId, type: "note" }, { orderBy: [{ column: "id", desc: true }], limit: 1 }))[0]?.payload as { text?: string } | undefined)?.text;
const poll = async (routes: Record<string, unknown> = { [`/repos/${REPO}/pulls?`]: [], [`/repos/${REPO}/branches`]: [] }) =>
  pollGithubProject(db, await findProject(db, SLUG), deps(github(routes)));

async function ticket(title: string, st: string, extra: Record<string, unknown> = {}): Promise<string> {
  const t = (await createTask(db, { project: SLUG, title, scope: "s", checks: ["c"], status: "Ready", ...extra } as never, ctx)) as { key: string };
  await ts.fix((u) => u.update("tasks", { key: t.key }, { status: st, statusChangedAt: ago("2 hours") }));
  return t.key;
}
/** A PR stored as merged, linked to taskId (or only sharing its url), merged `ago` before now. */
async function mergedPr(taskId: string | null, since: string, url?: string): Promise<string> {
  const n = prNo++;
  const u = url ?? `https://github.com/${REPO}/pull/${n}`;
  await ts.fix((uow) =>
    uow.insert("pullRequests", {
      projectId, repo: REPO, number: n, url: u, title: "pr", taskId, state: "merged", headBranch: `jl/p-${n}`, baseBranch: "main",
      mergedAt: ago(since), mergeSha: "abcdef1234567890abcdef1234567890abcdef12", ghUpdatedAt: new Date(),
    }),
  );
  return u;
}

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await ts.fix((u) => u.update("projects", {}, { runsPaused: true }));
  projectId = (await ts.fix((u) => u.insert("projects", { slug: SLUG, title: SLUG, keyPrefix: "CIE", settings: { github: { repo: REPO } } as never, runsPaused: true }))).id;
});
after(async () => {
  await closeDb();
});

describe("PLA-187 #1: a Ready or Backlog step whose PR merged after its last move", () => {
  test("follows the merge with no claim; a merge from before the move stays a drift", async () => {
    const ready = await ticket("Lista enviada", "Ready");
    const backlog = await ticket("En backlog", "Backlog");
    const reopened = await ticket("Reabierta", "Ready");
    await mergedPr(await idOf(ready), "10 minutes");
    await mergedPr(await idOf(backlog), "10 minutes");
    await mergedPr(await idOf(reopened), "5 hours");
    const s = await poll();
    assert.equal(await status(ready), "Merged");
    assert.equal(await status(backlog), "Merged");
    assert.equal(await status(reopened), "Ready", "old work the step was reopened from moves nothing");
    assert.equal(s.drift, 1, "the reopened one is still said");
    const note = await lastNote(await idOf(ready));
    assert.match(note ?? "", /^PR #\d+ merged into main \(abcdef1\)$/);
  });

  test("En fila does not count it: the step reads as merged before the poller moves it", () => {
    const now = new Date();
    const base = { owner: { agent: "taller", role: "taller" }, lease: null, run: null, qa: { applies: false, lane: null }, waitsOn: [], held: null, blockedNote: null, postponed: false, delivery: null };
    const moved = new Date(now.getTime() - 3_600_000);
    const pr = (minsAgo: number) => ({ state: "merged", ci: "success", head: null, mergedAt: new Date(now.getTime() - minsAgo * 60_000) });
    assert.equal(etapaOf({ ...base, status: "Ready", statusChangedAt: moved, pr: pr(5) }, now)?.etapa, "integrado");
    assert.equal(etapaOf({ ...base, status: "Backlog", statusChangedAt: moved, pr: pr(5) }, now)?.etapa, "integrado");
    assert.equal(etapaOf({ ...base, status: "Ready", statusChangedAt: moved, pr: pr(120) }, now)?.etapa, "lista", "reopened after the merge: still queued");
    assert.equal(etapaOf({ ...base, status: "Ready", statusChangedAt: moved, pr: { state: "open", ci: null, head: null } }, now)?.etapa, "lista");
  });
});

describe("PLA-187 #2: phases under an initiative whose one PR merged", () => {
  test("an In review phase with no PR of its own follows it; a phase with its own PR does not", async () => {
    const ini = (await createTask(db, { project: SLUG, kind: "initiative", title: "Iniciativa", scope: "s" } as never, ctx)) as { key: string };
    const iniId = await idOf(ini.key);
    const a = await ticket("Fase uno", "In review", { parent_key: ini.key });
    const b = await ticket("Fase dos", "In review", { parent_key: ini.key });
    const own = await ticket("Fase propia", "In review", { parent_key: ini.key });
    await ts.fix(async (u) => {
      await u.update("tasks", { key: own }, { prUrl: `https://github.com/${REPO}/pull/999` });
      await u.insert("pullRequests", { projectId, repo: REPO, number: 999, url: `https://github.com/${REPO}/pull/999`, title: "own", taskId: null, state: "open", headBranch: "jl/own", baseBranch: "main", ghUpdatedAt: new Date() });
    });
    await mergedPr(iniId, "1 minute");
    await poll();
    assert.equal(await status(a), "Merged");
    assert.equal(await status(b), "Merged");
    assert.equal(await status(own), "In review", "its own PR is still open");
  });
});

describe("PLA-187 #3: a red check's bounce undoes itself once the PR is green again", () => {
  test("re-run green on the same head returns the step to In review; a step sent back otherwise stays Ready", async () => {
    const bounced = await ticket("Rebotada", "In review");
    const other = await ticket("Devuelta a mano", "Ready");
    const n1 = prNo++;
    const n2 = prNo++;
    const pr = (n: number, key: string, sha: string) => ({
      number: n,
      html_url: `https://github.com/${REPO}/pull/${n}`,
      title: "pr",
      state: "open",
      body: `Plania: ${key}\n`,
      merged_at: null,
      merge_commit_sha: null,
      updated_at: "2026-11-29T08:00:00Z",
      head: { sha, ref: `jl/b-${n}` },
      base: { ref: "main" },
    });
    const OTHER = "2".repeat(40);
    const c = `/repos/${REPO}/commits`;
    const run = (conclusion: string | null) => ({ total_count: 1, check_runs: [{ name: "tests (macos)", status: conclusion ? "completed" : "in_progress", conclusion, html_url: "https://ci.test/1", head_sha: SHA }] });
    const routes: Record<string, unknown> = {
      [`/repos/${REPO}/pulls?`]: [pr(n1, bounced, SHA), pr(n2, other, OTHER)],
      [`/repos/${REPO}/branches`]: [],
      [`/repos/${REPO}/pulls/`]: [],
      [`${c}/${SHA}/check-runs`]: run("failure"),
      [`${c}/${SHA}/status`]: { state: "pending", total_count: 0, statuses: [] },
      [`${c}/${OTHER}/check-runs`]: { ...run("failure"), check_runs: [{ ...run("failure").check_runs[0], head_sha: OTHER }] },
      [`${c}/${OTHER}/status`]: { state: "pending", total_count: 0, statuses: [] },
    };
    await poll(routes);
    assert.equal(await status(bounced), "Ready", "red sends it back from review");
    assert.equal(await status(other), "Ready");

    // The flaky job is re-run: queued, then green. Neither the PR's updated_at nor its head moves.
    routes[`${c}/${SHA}/check-runs`] = run(null);
    await poll(routes);
    assert.equal(await status(bounced), "Ready", "still running");
    routes[`${c}/${SHA}/check-runs`] = run("success");
    routes[`${c}/${OTHER}/check-runs`] = { ...run("success"), check_runs: [{ ...run("success").check_runs[0], head_sha: OTHER }] };
    await poll(routes);
    assert.equal(await status(bounced), "In review", "green again: back in review");
    assert.equal(await status(other), "Ready", "nothing a red check did, so nothing a green one undoes");
    const note = await lastNote(await idOf(bounced));
    assert.equal(note, `CI green again on PR #${n1}; back in review`);
    const again = await poll(routes);
    assert.equal(again.ci, 0, "a green PR is not asked again");
  });
});
