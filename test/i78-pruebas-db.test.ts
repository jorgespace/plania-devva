// PLA-I78: the server side of Pruebas that tells the truth. The owner's security switches are direct GitHub settings
// with a one-button undo in Historial; security updates refuse while alerts are off; accepted risks get the server's
// date; meanings and kept workflows have a fixed shape; a Dependabot fix merged into the published branch comes back
// to the integration branch as one PR; open critical/high alerts reach the release plan. Fake GitHub, test database.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const keys = await import("../src/camino/keys.js");
const { caminoDeps, caminoRead } = await import("../src/camino/store.js");
const { applyChanges } = await import("../src/camino/changes.js");
const { ghApi } = await import("../src/camino/github.js");
const { bringBackSecurity } = await import("../src/camino/security-back.js");
const { releasePlan } = await import("../src/mcp/release-plan.js");

let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const ctx = { actor: { agent: "t", session_id: "s-i78", machine: "ci" } };
const REPO = "acme/zigzag";
const NOW = new Date("2026-11-29T12:00:00Z");
let calls: { method: string; path: string; body?: unknown }[] = [];
let alertsOn = false;
const ok = (data: unknown, status = 200) => ({ status, headers: { get: () => null }, json: async () => data });
const fakeFetch = async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? "GET";
  const p = url.replace("https://api.github.com", "");
  calls.push({ method, path: p, body: init?.body ? JSON.parse(init.body) : undefined });
  const R = `/repos/${REPO}`;
  if (p === `${R}/vulnerability-alerts`) {
    if (method === "PUT") return (alertsOn = true), ok(null, 204);
    if (method === "DELETE") return (alertsOn = false), ok(null, 204);
    return alertsOn ? ok(null, 204) : ok({ message: "Vulnerability alerts are disabled." }, 404);
  }
  if (p === `${R}/automated-security-fixes` && method !== "GET") return ok(null, 204);
  if (p.startsWith(`${R}/compare/sandbox...main`)) return ok({ ahead_by: 2, behind_by: 0 });
  if (p.startsWith(`${R}/pulls?state=open`)) return ok([]);
  if (p === `${R}/pulls` && method === "POST") return ok({ number: 701, html_url: `https://github.com/${REPO}/pull/701` }, 201);
  return ok({ message: "Not Found" }, 404);
};
const version = async () => {
  const p = await findProject(db, "zigzag");
  return (await raw.get("camino", { projectId: p.id }))?.version ?? 0;
};

before(async () => {
  raw = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  keys.useCaminoKeyStore(new keys.MemoryCaminoKeyStore());
  Object.assign(caminoDeps, { fetch: fakeFetch, env: { ...process.env, GITHUB_TOKEN: "ghp_test" }, now: () => NOW, listDatabases: async () => [] });
  const p = await findProject(db, "zigzag");
  await setProject(db, { project: "zigzag", version: p.version, settings: { github: { repo: REPO } } }, ctx);
});
after(async () => {
  keys.useCaminoKeyStore(null);
  await closeDb?.();
});

describe("PLA-I78-5: the owner turns GitHub's security settings on and off", () => {
  test("security updates refuse while alerts are off, with the reason", async () => {
    calls = [];
    const out = await applyChanges(db, "zigzag", { version: await version(), changes: [{ kind: "security", label: "Encender las propuestas de seguridad en GitHub", setting: "fixes", enable: true }] });
    assert.equal(out.applied ?? 0, 0);
    const bad = out.results[0] as { ok: boolean; error?: string; detail?: { reason?: string } };
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "CAMINO_CHANGE_INVALID");
    assert.equal(bad.detail?.reason, "alerts_off");
    assert.ok(!calls.some((c) => c.method === "PUT"), "nothing was changed on GitHub");
  });

  test("alerts on, then security updates on, as direct settings; Historial keeps a one-button undo", async () => {
    calls = [];
    const out = await applyChanges(db, "zigzag", {
      version: await version(),
      changes: [
        { kind: "security", label: "Encender las alertas de seguridad en GitHub", setting: "alerts", enable: true },
        { kind: "security", label: "Encender las propuestas de seguridad en GitHub", setting: "fixes", enable: true },
      ],
    });
    assert.equal(out.applied, 2);
    assert.deepEqual(calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`), [`PUT /repos/${REPO}/vulnerability-alerts`, `PUT /repos/${REPO}/automated-security-fixes`]);
    const read = await caminoRead(db, "zigzag");
    const h = read.history.find((x) => (x.revert as { setting?: string } | undefined)?.setting === "alerts");
    assert.ok(h);
    assert.equal(h.dest, "github");
    assert.deepEqual(h.revert, { kind: "security", label: "Apagar las alertas de seguridad en GitHub", setting: "alerts", enable: false });
    // The undo is a change like any other.
    calls = [];
    const undo = await applyChanges(db, "zigzag", { version: await version(), changes: [h.revert as never] });
    assert.equal(undo.applied, 1);
    assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [`DELETE /repos/${REPO}/vulnerability-alerts`]);
  });
});

describe("PLA-I78-8/10: meanings, accepted risks and kept workflows are stored in Plania", () => {
  test("a risk's date is the server's, kept while its facts and reason stay; bad shapes are refused", async () => {
    const id = ".github/workflows/ci.yml#unpinned";
    const risk = { reason: "github_actions", note: "", fp: "[1]", at: "2001-01-01T00:00:00Z", by: "owner" };
    const out = await applyChanges(db, "zigzag", { version: await version(), changes: [{ kind: "config", label: "Riesgos", patch: { risks: { [id]: risk }, meanings: { "a#b#c": { text: "Pasan las pruebas", by: "owner" } }, kept_flows: [".github/workflows/migrate-production.yml"] } }] });
    assert.equal(out.applied, 1);
    let read = await caminoRead(db, "zigzag");
    assert.equal(read.config.risks[id]!.at, NOW.toISOString(), "a typed date is replaced by the server's");
    assert.equal(read.config.meanings["a#b#c"]!.text, "Pasan las pruebas");
    assert.deepEqual(read.config.kept_flows, [".github/workflows/migrate-production.yml"]);
    Object.assign(caminoDeps, { now: () => new Date("2026-12-10T00:00:00Z") });
    await applyChanges(db, "zigzag", { version: await version(), changes: [{ kind: "config", label: "Riesgos", patch: { risks: { [id]: { ...risk, at: "x" } } } }] });
    read = await caminoRead(db, "zigzag");
    assert.equal(read.config.risks[id]!.at, NOW.toISOString(), "the same facts keep the first date");
    Object.assign(caminoDeps, { now: () => NOW });
    const bad = await applyChanges(db, "zigzag", { version: await version(), changes: [{ kind: "config", label: "x", patch: { risks: { [id]: { reason: "because", note: "", fp: "" } } } }] });
    assert.equal((bad.results[0] as { error?: string }).error, "CAMINO_CHANGE_INVALID");
  });
});

describe("PLA-I78-13: security fixes come back to the integration branch", () => {
  test("a Dependabot PR merged into main opens one PR main → sandbox, recorded in Historial, never twice", async () => {
    const p = await findProject(db, "zigzag");
    const g: any = {
      ok: true,
      repo: { full_name: REPO, private: false, default_branch: "main", admin: true, push: true, html_url: "", merge: null },
      pr_checks: [{ base: "main", prs: [{ number: 690, head: "dependabot/npm_and_yarn/next-15.5.7", state: "closed", created_at: "2026-11-25T00:00:00Z", merged_at: "2026-11-25T01:00:00Z", checks: {}, author: "dependabot[bot]" }, { number: 689, head: "sandbox", state: "closed", created_at: "2026-11-24T00:00:00Z", merged_at: "2026-11-24T01:00:00Z", checks: {}, author: "acme" }] }],
    };
    const api = ghApi("ghp_test", "test", fakeFetch as never);
    const cfg = { model: "integ" as const, branches: { published: "main", integration: "sandbox", work_pattern: "plania/<clave>" } };
    calls = [];
    assert.deepEqual(await bringBackSecurity(db, p, api, g, cfg, NOW), { opened: [701] });
    const post = calls.find((c) => c.method === "POST");
    assert.deepEqual([(post!.body as any).head, (post!.body as any).base], ["main", "sandbox"]);
    const h = (await raw.find("caminoHistory")).filter((x) => (x.detail as { kind?: string }).kind === "security_back");
    assert.equal(h.length, 1);
    assert.equal(h[0]!.label, "El arreglo de seguridad #690 de main vuelve a sandbox: propuesta #701");
    calls = [];
    assert.deepEqual(await bringBackSecurity(db, p, api, g, cfg, NOW), { opened: [] });
    assert.equal(calls.length, 0, "an already handled fix is not looked at again");
    assert.deepEqual(await bringBackSecurity(db, p, api, g, { ...cfg, model: "trunk" }, NOW), { opened: [] }, "one branch: nothing to bring back");
  });
});

describe("PLA-I78-6: open critical and high alerts reach Publicar", () => {
  test("the release plan carries them from Camino's last read; none or unread is null", async () => {
    const p = await findProject(db, "zigzag");
    await setProject(db, { project: "zigzag", version: p.version, settings: { release: { from: "sandbox", into: "main", env: "prod" } } }, ctx);
    const disc = (open: unknown) => ({ checked_at: NOW.toISOString(), took_ms: 1, github: { ok: true, repo: { full_name: REPO, private: false, default_branch: "main", admin: true, push: true, html_url: "", merge: null }, token: { source: "t", scopes: [], expires_at: null }, branches: [], branches_total: 0, rules: { available: true, reason: null, list: [] }, workflows: [], workflow_files: [], dependabot: null, checks: [], runs: [], commits: [], repos: [], security: { alerts: { state: "on" }, fixes: { state: "on" }, open } }, mac: { folder: null, postgres: null, env_example: null, scripts: null, folders: null, migrations: null } });
    await raw.fix((u) => u.update("camino", { projectId: p.id }, { discovery: disc({ critical: 1, high: 2, medium: 0, low: 4, url: "https://github.com/acme/zigzag/security/dependabot" }) as never }));
    const plan = await releasePlan(db, await findProject(db, "zigzag"));
    assert.deepEqual(plan?.alerts, { critical: 1, high: 2, url: "https://github.com/acme/zigzag/security/dependabot" });
    await raw.fix((u) => u.update("camino", { projectId: p.id }, { discovery: disc({ critical: 0, high: 0, medium: 1, low: 0, url: "u" }) as never }));
    assert.equal((await releasePlan(db, await findProject(db, "zigzag")))?.alerts, null);
    await raw.fix((u) => u.update("camino", { projectId: p.id }, { discovery: disc(null) as never }));
    assert.equal((await releasePlan(db, await findProject(db, "zigzag")))?.alerts, null);
  });
});
