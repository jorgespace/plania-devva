// PLA-272 (guided test): Publicar listed one change but shipped every commit ahead. Two other PRs merged into the
// integration branch outside Plania went out unseen. The release now groups the commits ahead into changes (one per
// merged PR, or per commit that came without one); the sheet lists and counts them all and marks the ones no Plania
// task owns as not reviewed here, and Publicar asks the owner to say he saw them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject, findTask } = await import("../src/mcp/queries.js");
const { pollGithubProject } = await import("../src/jobs/github.js");
const { compareChanges, releasePlan } = await import("../src/mcp/release-plan.js");
const { decisionsRead, releaseExtra } = await import("../src/api/company-decisions.js");
const { publishRows, releaseExtraOf } = (await import(new URL("../ui/src/lib/publicar.ts", import.meta.url).href)) as {
  releaseExtraOf: (plan: { changes?: { title: string; ticket: string | null; listed: boolean }[] | null }) => { title: string; reviewed: boolean }[];
  publishRows: (r: { tickets: { key: string; title: string }[]; extra?: { title: string; reviewed: boolean }[] }, cap?: number) => { n: number; shown: { id: string; title: string; reviewed: boolean }[]; more: number; unreviewed: number };
};
const { HOJAS_WORDS } = (await import(new URL("../ui/src/lib/hojas-words.ts", import.meta.url).href)) as {
  HOJAS_WORDS: Record<"es" | "en", { changesGo: (n: number, from: string, into: string, ahead: number | null) => string; unreviewedLead: (k: number, n: number) => string; unreviewedMark: string; unreviewedOk: (k: number) => string }>;
};

const sha = (c: string) => c.repeat(40);
const commit = (s: string, message: string, parents: string[]) => ({ sha: s, commit: { message }, parents: parents.map((p) => ({ sha: p })) });
const MAIN = sha("0");
// The live shape: the ticket's PR (a commit and its merge) and two PRs merged outside Plania (a commit and a merge each).
const T1 = sha("1");
const M1 = sha("2");
const X1 = sha("3");
const M2 = sha("4");
const X2 = sha("5");
const M3 = sha("6");
const LIVE = [
  commit(T1, "Add the badge", [MAIN]),
  commit(M1, "Merge pull request #600 from acme/jl/badge\n\nBadge on the card", [MAIN, T1]),
  commit(X1, "Try the other server", [MAIN]),
  commit(M2, "Merge pull request #41 from acme/test/a\n\nA change from elsewhere", [M1, X1]),
  commit(X2, "Second outside change", [M2]),
  commit(M3, "Merge pull request #42 from acme/test/b\n\nAnother change from elsewhere", [M2, X2]),
];

describe("PLA-272: the commits ahead as changes", () => {
  test("each PR merge claims the commits its branch brought; the count is the PRs, not the commits", () => {
    assert.deepEqual(compareChanges(LIVE), [
      { pr: 600, title: "Badge on the card", commits: [T1.slice(0, 7), M1.slice(0, 7)] },
      { pr: 41, title: "A change from elsewhere", commits: [X1.slice(0, 7), M2.slice(0, 7)] },
      { pr: 42, title: "Another change from elsewhere", commits: [X2.slice(0, 7), M3.slice(0, 7)] },
    ]);
  });

  test("a squash is its PR; a commit pushed by hand is its own change; a merge of another branch brings none", () => {
    const out = compareChanges([
      commit(sha("a"), "Fix the date (#77)", [MAIN]),
      commit(sha("b"), "Hotfix pushed by hand\n\nbody", [sha("a")]),
      commit(sha("c"), "Merge branch 'main' into sandbox", [sha("b"), sha("f")]),
      { sha: sha("d"), parents: [{ sha: sha("c") }] },
    ]);
    assert.deepEqual(
      out.map((c) => [c.pr, c.title, c.commits.length]),
      [
        [77, "Fix the date", 1],
        [null, "Hotfix pushed by hand", 1],
        [null, sha("d").slice(0, 7), 1],
      ],
    );
    assert.deepEqual(compareChanges([]), []);
  });
});

describe("PLA-272: the sheet's list and count", () => {
  test("the count is the tickets plus every other change; unreviewed ones always show", () => {
    const r = {
      tickets: [{ key: "K-1", title: "Badge on the card" }],
      extra: [
        { title: "A change from elsewhere", reviewed: false },
        { title: "Another change from elsewhere", reviewed: false },
      ],
    };
    const rows = publishRows(r);
    assert.equal(rows.n, 3);
    assert.equal(rows.unreviewed, 2);
    assert.equal(rows.shown.length, 3, "the count matches the list");
    assert.deepEqual(rows.shown.map((x) => x.reviewed), [true, false, false]);
    const many = publishRows({ tickets: Array.from({ length: 6 }, (_, i) => ({ key: `K-${i}`, title: `t${i}` })), extra: r.extra });
    assert.equal(many.n, 8);
    assert.equal(many.more, 2);
    assert.equal(many.shown.filter((x) => !x.reviewed).length, 2, "unreviewed changes are never behind «y N más»");
    assert.deepEqual(publishRows({ tickets: r.tickets }), { n: 1, shown: [{ id: "K-1", title: "Badge on the card", reviewed: true }], more: 0, unreviewed: 0 });
  });

  test("the words: plain Spanish, no keys, no branch words", () => {
    const es = HOJAS_WORDS.es;
    assert.match(es.changesGo(3, "sandbox", "main", 6), /^3 cambios terminados pasan/);
    assert.equal(es.unreviewedLead(2, 3), "2 de ellos llegaron sin pasar por Plania: nadie los revisó aquí.");
    assert.equal(es.unreviewedLead(1, 3), "Uno de ellos llegó sin pasar por Plania: nadie lo revisó aquí.");
    assert.equal(es.unreviewedLead(1, 1), "Ese cambio llegó sin pasar por Plania: nadie lo revisó aquí.");
    for (const s of [es.unreviewedLead(2, 3), es.unreviewedMark, es.unreviewedOk(1), es.unreviewedOk(2)]) assert.doesNotMatch(s, /sandbox|commit|PR|rama/i, s);
    assert.ok(HOJAS_WORDS.en.unreviewedMark);
  });

  test("Publicar waits for «Lo vi» when something ships unreviewed", () => {
    const sheet = readFileSync(new URL("../ui/src/components/corriente/hojas.tsx", import.meta.url), "utf8");
    assert.match(sheet, /\(rows\.unreviewed > 0 && !unreviewedSeen\)/);
    assert.match(sheet, /const n = rows\.n;/);
  });

  test("Bandeja's Lanzar ships the same release: it lists the unreviewed changes and asks the same «Lo vi»", () => {
    const step = readFileSync(new URL("../ui/src/components/release-step.tsx", import.meta.url), "utf8");
    assert.match(step, /const extra = releaseExtraOf\(plan\);/);
    assert.match(step, /\(rows\.unreviewed > 0 && !unreviewedSeen\)/);
    assert.match(step, /hw\.unreviewedMark/);
    assert.match(step, /hw\.unreviewedOk\(rows\.unreviewed\)/);
    assert.doesNotMatch(step, /sin pasar por Plania|Sin revisar en Plania/, "the words live once, in hojas-words");
    assert.deepEqual(releaseExtraOf({ changes: null }), []);
  });
});

describe("PLA-272: the release read", () => {
  let raw: TestDb;
  let db: ReturnType<typeof makeDb>["db"];
  let closeDb: () => Promise<void>;
  const ctx = { actor: { agent: "t", session_id: "s1", machine: "ci" } };
  const REPO = "acme/shop";
  const SANDBOX = M3;
  const project = () => findProject(db, "zigzag");
  let compares = 0;
  const fetch = async (url: string) => {
    const path = url.replace(/^https:\/\/api\.github\.com/, "");
    const ok = (data: unknown) => ({ status: 200, headers: { get: () => null }, json: async () => data });
    if (path.startsWith(`/repos/${REPO}/pulls?`)) return ok([]);
    if (path.startsWith(`/repos/${REPO}/branches`)) return ok([{ name: "sandbox", commit: { sha: SANDBOX } }, { name: "main", commit: { sha: MAIN } }]);
    if (path.startsWith(`/repos/${REPO}/compare/${MAIN}...${SANDBOX}`)) {
      compares++;
      return ok({ status: "ahead", ahead_by: 6, behind_by: 0, commits: LIVE, files: [] });
    }
    if (path.startsWith(`/repos/${REPO}/compare/`)) return ok({ status: "diverged", ahead_by: 1, commits: [] });
    return { status: 404, headers: { get: () => null }, json: async () => ({}) };
  };
  const deps = { fetch, env: { GITHUB_TOKEN: "ghp_test" } };

  before(async () => {
    raw = await resetTestDb();
    const made = makeDb();
    db = made.db;
    closeDb = made.close;
    const p = await project();
    await setProject(db, { project: "zigzag", version: p.version, settings: { github: { repo: REPO }, release: { from: "sandbox", into: "main", env: "prod", mode: "merge" } } }, ctx);
    await createTask(db, { project: "zigzag", title: "Badge", scope: "s", checks: ["c"], status: "Ready" }, ctx);
    const t = (await findTask(db, p.id, "ZIG-01"))!;
    await raw.query("update tasks set status = 'Merged', status_changed_at = now() - interval '1 day', pr_url = $2 where id = $1", [t.id, `https://github.com/${REPO}/pull/600`]);
    await raw.query("update checks set done = true where task_id = $1", [t.id]);
    await raw.query(
      "insert into pull_requests (project_id, repo, number, url, title, task_id, state, head_sha, head_branch, base_branch, merged_at, merge_sha) values ($1, $2, 600, $3, 'Badge', $4, 'merged', $5, 'jl/badge', 'sandbox', now(), $6)",
      [p.id, REPO, `https://github.com/${REPO}/pull/600`, t.id, T1, M1],
    );
  });

  after(async () => {
    await closeDb?.();
    await raw?.end();
  });

  test("get_project's release names every change ahead; the two from outside have no ticket", async () => {
    await pollGithubProject(db, await project(), deps);
    const plan = (await releasePlan(db, await project()))!;
    assert.equal(plan.ahead, 6);
    assert.deepEqual(plan.tickets.map((t) => t.key), ["ZIG-01"]);
    assert.deepEqual(
      plan.changes!.map((c) => [c.pr, c.ticket, c.listed]),
      [
        [600, "ZIG-01", true],
        [41, null, false],
        [42, null, false],
      ],
    );
    assert.deepEqual(releaseExtra(plan), [
      { title: "A change from elsewhere", reviewed: false },
      { title: "Another change from elsewhere", reviewed: false },
    ]);
    assert.deepEqual(releaseExtraOf(plan), releaseExtra(plan), "Lanzar reads the plan with the server's rule");
    assert.equal(publishRows({ tickets: plan.tickets, extra: releaseExtraOf(plan) }, Infinity).unreviewed, 2);
  });

  test("the Publicar decision counts 3 changes and carries the 2 unreviewed ones", async () => {
    const d = (await decisionsRead(db)).find((x) => x.id === "r-zigzag")!;
    assert.ok(d, "the release decision is there");
    assert.equal(d.title, "3 cambios listos para publicar");
    assert.equal(d.release!.extra!.length, 2);
    assert.equal(publishRows(d.release!).n, 3);
  });

  test("a compare cached before PLA-272 is read once more, then stays cached", async () => {
    const p = await project();
    await raw.query("update poll_state set cursor = jsonb_set(cursor, '{release}', (cursor->'release') - 'changes') where project_id = $1 and source = 'github'", [p.id]);
    assert.equal((await releasePlan(db, p))!.changes, null, "an old cache: no changes, the sheet shows the tickets as before");
    const n = compares;
    await pollGithubProject(db, await project(), deps);
    assert.equal(compares, n + 1);
    assert.equal((await releasePlan(db, await project()))!.changes!.length, 3);
    await pollGithubProject(db, await project(), deps);
    assert.equal(compares, n + 1, "cached by the pair of heads");
  });
});

test("PLA-272 review: the owner reads change titles without ticket keys or PR numbers (rule 9)", async () => {
  const server = await import("../src/api/company-decisions.js");
  const ui = await import("../ui/src/lib/publicar.js");
  for (const f of [server.ownerTitle, ui.ownerTitle]) {
    assert.equal(f("ABC-268: the baseline reads only old columns"), "the baseline reads only old columns");
    assert.equal(f("ABC-270, ABC-271: one change, one card (#401)"), "one change, one card");
    assert.equal(f("Agrega la línea de bienvenida (#104)"), "Agrega la línea de bienvenida");
    assert.equal(f("Plain subject"), "Plain subject");
    assert.equal(f("ABC-9:"), "ABC-9:", "never an empty title");
  }
});
