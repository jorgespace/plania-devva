// PLA-I89-3: Despliegue › Repositorio y ramas › «Usar lo recomendado». What the card promises is what GitHub holds:
// on a project with an integration branch, ticket PRs into it can only squash (one commit titled as the PR) while the
// published branch keeps the merge commit Publicar makes; on a trunk project the published branch takes squash only.
// Once the published branch takes PRs only and the owner cannot skip that rule, the release step offers the PR route
// instead of a direct push, and the screen reads whether the owner can skip the rule. A fake GitHub answers
// everything; nothing real runs. Test DB only.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const keys = await import("../src/camino/keys.js");
const { caminoDeps } = await import("../src/camino/store.js");
const { applyChanges, mergeMethodsFor: serverMethods } = await import("../src/camino/changes.js");
const { releasePlan, intoRuleOf, pushBlocked } = await import("../src/mcp/release-plan.js");
const codigo = (await import(new URL("../ui/src/lib/camino-codigo.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-codigo.js");
const camino = (await import(new URL("../ui/src/lib/camino.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const ctx = { actor: { agent: "t", session_id: "s-i89-3", machine: "ci" } };

let calls: { method: string; path: string; body: any }[] = [];
let rulesets: { id: number; name: string }[] = [];
const ok = (data: unknown, status = 200) => ({ status, headers: { get: () => null }, json: async () => data });
const fakeFetch = async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? "GET";
  const p = url.replace("https://api.github.com", "");
  const body = init?.body ? JSON.parse(init.body) : null;
  calls.push({ method, path: p, body });
  if (/^\/repos\/acme\/[a-z]+$/.test(p)) return ok({ full_name: p.slice(7) });
  if (/\/rulesets\?/.test(p)) return ok(rulesets);
  if (/\/rulesets$/.test(p) && method === "POST") return ok({ id: 90 + calls.length, name: body.name }, 201);
  if (/\/rulesets\/\d+$/.test(p)) return method === "DELETE" ? ok(null, 204) : ok({ id: 77 });
  return ok({ message: "Not Found" }, 404);
};

const ruleset = (over: Json) => ({ id: 77, name: "plania-main", enforcement: "active", target: "branch", branches: ["main"], required_checks: [], plania: true, rule_types: ["pull_request", "deletion", "non_fast_forward"], bypass: 0, approvals: 0, ...over });
const discovery = (repo: string, list: Json[] = []) => ({
  checked_at: new Date().toISOString(),
  took_ms: 1,
  github: { ok: true, repo: { full_name: repo, private: false, default_branch: "main", admin: true, push: true, html_url: "", merge: null }, token: { source: "x", scopes: [], expires_at: null }, branches: [], branches_total: 0, rules: { available: true, reason: null, list }, workflows: [], workflow_files: [], dependabot: null, checks: [], runs: [], commits: [], repos: [] },
  mac: { folder: null, postgres: null, env_example: null, scripts: null, folders: null, migrations: null },
});
const setDiscovery = async (slug: string, list: Json[] = []) => {
  const p = await findProject(db, slug);
  await raw.query(`insert into camino (project_id, discovery, checked_at) values ($1, $2, now()) on conflict (project_id) do update set discovery = excluded.discovery`, [p.id, JSON.stringify(discovery(`acme/${slug}`, list))]);
};
const version = async (slug: string) => Number((await raw.query(`select coalesce((select version from camino where project_id = (select id from projects where slug = $1)), 0) as v`, [slug])).rows[0].v);
const rulePosted = (name: string) => calls.find((c) => c.method === "POST" && /\/rulesets$/.test(c.path) && c.body.name === name)?.body;
const methodsOf = (body: Json) => (body.rules as Json[]).find((r) => r.type === "pull_request")?.parameters.allowed_merge_methods;
const RULE = { on: true, pr: true, nodel: true, agents: false };
const MERGE = { kind: "repo_merge", label: "Cómo se fusionan las propuestas", squash: true, promo_merge: true, delete_on_merge: true, suggest_update: false };

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  keys.useCaminoKeyStore(new keys.MemoryCaminoKeyStore());
  Object.assign(caminoDeps, { fetch: fakeFetch, env: { ...process.env, GITHUB_TOKEN: "ghp_test" }, now: () => new Date(), listDatabases: async () => [] });
  await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND'), ('blog', 'Blog', 'BLG')");
  let p = await findProject(db, "tienda");
  await setProject(db, { project: "tienda", version: p.version, settings: { github: { repo: "acme/tienda" }, release: { from: "sandbox", into: "main", env: "prod" } } }, ctx);
  p = await findProject(db, "blog");
  await setProject(db, { project: "blog", version: p.version, settings: { github: { repo: "acme/blog" } } }, ctx);
  await setDiscovery("tienda");
  await setDiscovery("blog");
});
beforeEach(() => {
  calls = [];
  rulesets = [];
});
after(async () => {
  keys.useCaminoKeyStore(null);
  await closeDb?.();
  await raw?.end();
});

describe("«Usar lo recomendado» on GitHub (check 1)", () => {
  test("with an integration branch: ticket PRs into it squash only, the published branch keeps merge, the squash commit is the PR title", async () => {
    const out = await applyChanges(db, "tienda", {
      version: await version("tienda"),
      changes: [
        { kind: "roles", label: "Cómo se publica", model: "integ", published: "main", integration: "sandbox", work_pattern: "plania/<clave>" },
        { kind: "ruleset", label: "Regla de GitHub para main", branch: "main", rule: RULE },
        { kind: "ruleset", label: "Regla de GitHub para sandbox", branch: "sandbox", rule: RULE },
        MERGE as any,
      ],
    });
    assert.ok(out.results.every((r: Json) => r.ok), JSON.stringify(out.results));
    const main = rulePosted("plania-main");
    const sandbox = rulePosted("plania-sandbox");
    assert.deepEqual(methodsOf(main), ["merge", "squash"], "publishing sandbox → main is a merge commit");
    assert.deepEqual(methodsOf(sandbox), ["squash"], "a ticket PR lands as one commit");
    assert.deepEqual(main.bypass_actors, []);
    assert.deepEqual((sandbox.rules as Json[]).map((r) => r.type), ["pull_request", "deletion", "non_fast_forward"], "the integration branch is never deleted on merge either");
    const patch = calls.find((c) => c.method === "PATCH")!.body;
    assert.equal(patch.allow_squash_merge, true);
    assert.equal(patch.allow_merge_commit, true, "the promotion's merge commit stays allowed");
    assert.equal(patch.allow_rebase_merge, false, "rebase would land every commit");
    assert.equal(patch.squash_merge_commit_title, "PR_TITLE");
    assert.equal(patch.squash_merge_commit_message, "PR_BODY");
    assert.equal(patch.delete_branch_on_merge, true);
  });

  test("a trunk project: the published branch takes squash only, and merge commits are off for the repo", async () => {
    const out = await applyChanges(db, "blog", {
      version: await version("blog"),
      changes: [
        { kind: "roles", label: "Cómo se publica", model: "trunk", published: "main", integration: null, work_pattern: "plania/<clave>" },
        { kind: "ruleset", label: "Regla de GitHub para main", branch: "main", rule: RULE },
        MERGE as any,
      ],
    });
    assert.ok(out.results.every((r: Json) => r.ok), JSON.stringify(out.results));
    assert.deepEqual(methodsOf(rulePosted("plania-main")), ["squash"]);
    const patch = calls.find((c) => c.method === "PATCH")!.body;
    assert.deepEqual([patch.allow_squash_merge, patch.allow_merge_commit, patch.allow_rebase_merge, patch.squash_merge_commit_title], [true, false, false, "PR_TITLE"]);
  });

  test("turning squash off rewrites Plania's own rulesets: no merge-method limit left on either branch", async () => {
    rulesets = [{ id: 77, name: "plania-main" }, { id: 78, name: "plania-sandbox" }];
    const out = await applyChanges(db, "tienda", { version: await version("tienda"), changes: [{ ...MERGE, squash: false } as any] });
    assert.ok(out.results.every((r: Json) => r.ok), JSON.stringify(out.results));
    const puts = calls.filter((c) => c.method === "PUT" && /\/rulesets\/\d+$/.test(c.path));
    assert.deepEqual(puts.map((c) => c.path.split("/").pop()).sort(), ["77", "78"]);
    assert.ok(puts.every((c) => methodsOf(c.body) === undefined));
    const patch = calls.find((c) => c.method === "PATCH")!.body;
    assert.deepEqual([patch.allow_merge_commit, patch.allow_rebase_merge, "squash_merge_commit_title" in patch], [true, true, false]);
  });

  test("the screen's mirror says the same methods as the server, and reads GitHub to know what is still missing", () => {
    const integ = { model: "integ" as const, published: "main", integration: "sandbox" };
    const trunk = { model: "trunk" as const, published: "main", integration: null };
    // A release from the published branch into itself promotes nothing: squash only, no second branch (seen in the browser pass).
    assert.equal(codigo.promotionFrom(trunk, "main"), null);
    assert.deepEqual(codigo.mergeMethodsFor("main", trunk, true, "main"), ["squash"]);
    for (const [roles, from] of [[integ, "sandbox"], [trunk, null], [trunk, "main"]] as const) {
      for (const b of ["main", "sandbox", "other"]) {
        assert.deepEqual(codigo.mergeMethodsFor(b, roles, true, from), serverMethods(b, { ...roles, branches: roles, merge: { squash: true } } as any, from ? { from } : null), `${roles.model} ${b}`);
      }
    }
    const goodMerge = { squash: true, merge: true, rebase: false, delete_on_merge: true, suggest_update: false, squash_title: "PR_TITLE" };
    const rules = [ruleset({ merge_methods: ["merge", "squash"] }), ruleset({ id: 78, name: "plania-sandbox", branches: ["sandbox"], merge_methods: ["squash"] })] as any;
    assert.deepEqual(codigo.oneCommitOnGithub({ roles: integ, releaseFrom: "sandbox", merge: goodMerge, rules }), { repo: true, rules: true, missing: [] });
    // What the bug report read back: all three methods, squash titled «commit or PR title», no ruleset on sandbox.
    const today = codigo.oneCommitOnGithub({ roles: integ, releaseFrom: "sandbox", merge: { ...goodMerge, rebase: true, squash_title: "COMMIT_OR_PR_TITLE" }, rules: [ruleset({ merge_methods: ["merge", "squash", "rebase"] })] as any });
    assert.deepEqual(today, { repo: false, rules: false, missing: ["main", "sandbox"] });
    const ex = camino.caminoWords("es").expert.codigo;
    assert.match(ex.mergeInteg("sandbox", "main"), /sandbox como un solo commit con el título de la propuesta/);
    assert.match(ex.mergeInteg("sandbox", "main"), /main sigue aceptando el commit de fusión/);
    assert.match(ex.mergeTrunk("main"), /main como un solo commit/);
  });
});

describe("the release step once main takes PRs only (check 2)", () => {
  test("no owner bypass: the command is the PR route, never a direct push to main", async () => {
    await setDiscovery("tienda", [ruleset({ can_bypass: "never" })]);
    const plan = (await releasePlan(db, await findProject(db, "tienda")))!;
    assert.equal(plan.command_route, "pr");
    assert.doesNotMatch(plan.command, /git push origin main/);
    assert.equal(plan.command, 'gh pr create --repo acme/tienda --base main --head sandbox --title "Publicar sandbox → main" --body "" && gh pr merge sandbox --repo acme/tienda --merge');
    assert.deepEqual(plan.into_rule, { requires_pr: true, owner_bypass: "never", rulesets: ["plania-main"] });
  });

  test("pull_requests_only is refused too; a read from before (no bypass actors) counts as never; an owner who may skip it keeps the push", async () => {
    await setDiscovery("tienda", [ruleset({ can_bypass: "pull_requests_only" })]);
    assert.equal((await releasePlan(db, await findProject(db, "tienda")))!.command_route, "pr");
    await setDiscovery("tienda", [ruleset({})]);
    assert.equal((await releasePlan(db, await findProject(db, "tienda")))!.into_rule?.owner_bypass, "never");
    await setDiscovery("tienda", [ruleset({ can_bypass: "always", bypass: 1 })]);
    let plan = (await releasePlan(db, await findProject(db, "tienda")))!;
    assert.equal(plan.command_route, "push");
    assert.match(plan.command, /git push origin main$/);
    await setDiscovery("tienda", []);
    plan = (await releasePlan(db, await findProject(db, "tienda")))!;
    assert.deepEqual([plan.command_route, plan.into_rule], ["push", null], "no rule on main: the push works");
  });

  test("a ruleset with no pull_request rule, or one that is off, does not block the push", () => {
    const d = (list: Json[]) => discovery("acme/tienda", list) as any;
    assert.equal(intoRuleOf(d([ruleset({ rule_types: ["deletion"] })]), "main"), null);
    assert.equal(intoRuleOf(d([ruleset({ enforcement: "disabled" })]), "main"), null);
    assert.equal(intoRuleOf(d([ruleset({ branches: ["~DEFAULT_BRANCH"], can_bypass: "never" })]), "main")?.owner_bypass, "never");
    assert.equal(pushBlocked(intoRuleOf(d([ruleset({ can_bypass: "exempt" })]), "main")), false);
  });
});

describe("Despliegue says whether the owner can skip the rule (check 3)", () => {
  test("the screen reads current_user_can_bypass, the strictest ruleset wins, and every answer has a sentence", () => {
    const rules = [ruleset({ can_bypass: "always", bypass: 1 }), ruleset({ id: 78, name: "repo-main", can_bypass: "never" })] as any;
    assert.equal(codigo.ownerBypass(rules, "main", "main"), "never");
    assert.equal(codigo.ownerBypass([ruleset({ can_bypass: "always", bypass: 1 })] as any, "main", "main"), "always");
    assert.equal(codigo.ownerBypass([ruleset({ bypass: 2 })] as any, "main", "main"), "unknown");
    assert.equal(codigo.ownerBypass([], "main", "main"), null);
    for (const lang of ["es", "en"] as const) {
      const say = camino.caminoWords(lang).expert.codigo.bypass;
      for (const k of ["never", "pull_requests_only", "always", "exempt", "unknown"] as const) assert.match(say[k]("main"), /main/);
    }
    assert.match(camino.caminoWords("es").expert.codigo.bypass.never("main"), /tampoco tú/);
  });

  test("the GitHub read keeps current_user_can_bypass and allowed_merge_methods from the ruleset", async () => {
    const { discoverGithub } = await import("../src/camino/github.js");
    const R = "/repos/acme/tienda";
    const answers: Record<string, unknown> = {
      "/user": { login: "owner" },
      [R]: { full_name: "acme/tienda", private: false, default_branch: "main", html_url: "", permissions: { admin: true, push: true }, allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: true, delete_branch_on_merge: true, squash_merge_commit_title: "COMMIT_OR_PR_TITLE" },
      [`${R}/rulesets?per_page=100`]: [{ id: 5, name: "plania-main", enforcement: "active", target: "branch" }],
      [`${R}/rulesets/5`]: { id: 5, name: "plania-main", enforcement: "active", target: "branch", conditions: { ref_name: { include: ["refs/heads/main"] } }, rules: [{ type: "pull_request", parameters: { allowed_merge_methods: ["merge", "squash", "rebase"] } }, { type: "deletion" }], bypass_actors: [], current_user_can_bypass: "never" },
    };
    const api = { source: "test", call: async (_m: string, path: string) => (path in answers ? { status: 200, headers: { get: () => null }, json: async () => answers[path] } : { status: 404, headers: { get: () => null }, json: async () => ({}) }) };
    const g = await discoverGithub(api as any, "acme/tienda", ["main"], new Date());
    assert.ok(g.ok);
    if (!g.ok) return;
    const rule = g.rules.list.find((x) => x.name === "plania-main")!;
    assert.equal(rule.can_bypass, "never");
    assert.deepEqual(rule.merge_methods, ["merge", "squash", "rebase"]);
    assert.equal(g.repo.merge?.squash_title, "COMMIT_OR_PR_TITLE");
    assert.equal(codigo.ownerBypass(g.rules.list, "main", g.repo.default_branch), "never");
  });
});
