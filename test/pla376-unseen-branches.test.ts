// PLA-376: a branch record the poller never saw on GitHub (no head, no PR) stayed listed forever once the branch was
// gone. A complete branch list now marks it deleted too, unless live work may still push it: a release branch, the
// branch or workspace of an open ticket, or the branch an open initiative owns.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { inTx, resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const { touchBranch } = await import("../src/mcp/branches.js");
const { createTask } = await import("../src/mcp/writes.js");
const { pollGithubProject } = await import("../src/jobs/github.js");

let raw: TestDb;
const ctx = { actor: { agent: "t", session_id: "s1", machine: "ci" } };
const REPO = "Jorg3L3on/micasa";
const sha = (c: string) => c.repeat(40);
const PAGE1 = Array.from({ length: 100 }, (_, i) => ({ name: `jl/a-${String(i).padStart(3, "0")}`, commit: { sha: sha("1") } }));

function fakeFetch(pages: Record<number, unknown[] | "fail">) {
  return async (url: string) => {
    const path = url.replace(/^https:\/\/api\.github\.com/, "");
    const ok = (data: unknown) => ({ status: 200, headers: { get: () => null }, json: async () => data });
    if (path.startsWith(`/repos/${REPO}/pulls?`)) return ok([]);
    const m = /\/branches\?per_page=100&page=(\d+)$/.exec(path);
    if (m) {
      const page = pages[Number(m[1])] ?? [];
      if (page === "fail") return { status: 502, headers: { get: () => null }, json: async () => ({}) };
      return ok(page);
    }
    return { status: 404, headers: { get: () => null }, json: async () => ({}) };
  };
}

async function poll(pages: Record<number, unknown[] | "fail">) {
  const { db, close } = makeDb();
  try {
    const p = await findProject(db, "micasa");
    await pollGithubProject(db, p, { fetch: fakeFetch(pages), env: { GITHUB_TOKEN: "ghp_test" } });
  } finally {
    await close();
  }
}

async function deleted(name: string): Promise<boolean> {
  const { rows } = await raw.query("select b.deleted_at is not null as deleted from branches b join projects p on p.id = b.project_id where p.slug = 'micasa' and b.name = $1", [name]);
  assert.equal(rows.length, 1, `${name} has a record`);
  return rows[0].deleted;
}

async function deletedEvents(name: string): Promise<number> {
  const { rows } = await raw.query("select count(*)::int as n from events e join projects p on p.id = e.project_id where p.slug = 'micasa' and e.type = 'branch.deleted' and e.payload->>'branch' = $1", [name]);
  return rows[0].n;
}

before(async () => {
  raw = await resetTestDb();
  const { db, close } = makeDb();
  try {
    const p = await findProject(db, "micasa");
    await setProject(db, { project: "micasa", version: p.version, settings: { github: { repo: REPO }, release: { env: "prod", from: "sandbox", into: "main", mode: "merge" } } }, ctx);
    // Never seen on GitHub, nothing uses it: the MiCasa case.
    await inTx((tx) => touchBranch(tx, p.id, "feat/gone-unseen", {}));
    // Owned by an open initiative, and by a closed one.
    await createTask(db, { project: "micasa", kind: "initiative", key: "MIC-I90", title: "Open", scope: "PRD", summary: "s", integration_branch: "feat/open-init" }, ctx);
    await createTask(db, { project: "micasa", kind: "initiative", key: "MIC-I91", title: "Closed", scope: "PRD", summary: "s", integration_branch: "feat/closed-init" }, ctx);
    await raw.query("update tasks set status = 'Won''t do' where key = 'MIC-I91'");
    // The workspace of an open ticket that has not pushed yet, and of a closed one.
    await createTask(db, { project: "micasa", key: "MIC-90", title: "Open ticket", scope: "s", checks: ["c"], status: "Ready" }, ctx);
    await createTask(db, { project: "micasa", key: "MIC-91", title: "Closed ticket", scope: "s", checks: ["c"], status: "Ready" }, ctx);
    await raw.query(`update tasks set workspace = '{"branch":"plania/MIC-90"}'::jsonb where key = 'MIC-90'`);
    await raw.query(`update tasks set workspace = '{"branch":"plania/MIC-91"}'::jsonb, status = 'Done' where key = 'MIC-91'`);
    await inTx((tx) => touchBranch(tx, p.id, "plania/MIC-90", {}));
    await inTx((tx) => touchBranch(tx, p.id, "plania/MIC-91", {}));
  } finally {
    await close();
  }
});

after(async () => {
  await raw?.end();
});

const UNSEEN = ["feat/gone-unseen", "feat/open-init", "feat/closed-init", "plania/MIC-90", "plania/MIC-91", "sandbox"];

test("a partial branch list marks no unseen record deleted", async () => {
  await poll({ 1: PAGE1, 2: "fail" });
  for (const name of UNSEEN) assert.equal(await deleted(name), false, `${name} kept on a partial read`);
});

test("a complete list marks unseen records deleted unless live work may still push them", async () => {
  await poll({ 1: [{ name: "main", commit: { sha: sha("2") } }] });
  assert.equal(await deleted("feat/gone-unseen"), true);
  assert.equal(await deletedEvents("feat/gone-unseen"), 1, "a branch.deleted event");
  assert.equal(await deleted("feat/closed-init"), true, "a closed initiative's branch goes");
  assert.equal(await deleted("plania/MIC-91"), true, "a closed ticket's workspace goes");
  assert.equal(await deleted("feat/open-init"), false, "an open initiative's branch stays");
  assert.equal(await deleted("plania/MIC-90"), false, "an open ticket's unpushed workspace stays");
  assert.equal(await deleted("sandbox"), false, "the release branch stays");
  assert.equal(await deleted("main"), false);

  // A second poll adds no second event.
  await poll({ 1: [{ name: "main", commit: { sha: sha("2") } }] });
  assert.equal(await deletedEvents("feat/gone-unseen"), 1);
});

test("a branch that comes back on GitHub is live again", async () => {
  await poll({ 1: [{ name: "main", commit: { sha: sha("2") } }, { name: "feat/gone-unseen", commit: { sha: sha("5") } }] });
  assert.equal(await deleted("feat/gone-unseen"), false);
});
