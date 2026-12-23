// PLA-I89-1: connecting Neon when the account belongs to an organization. Neon answers 400 «org_id is required» to the
// project list of a personal key on such an account; Plania then lists the key's organizations, uses the only one, or
// asks the owner to pick one by name, saves the pick with the connection (never the key) and passes it as org_id on
// every project list. An organization key and an account with no organization connect as before. A fake Neon answers
// every call; test DB only.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { findProject } = await import("../src/mcp/queries.js");
const keys = await import("../src/camino/keys.js");
const { caminoDeps } = await import("../src/camino/store.js");
const { storedConfigText } = await import("../src/camino/connections.js");
const { testKey, neonOrgs } = await import("../src/camino/providers.js");
const { neonUri, appliedFor } = await import("../src/camino/applied.js");
const { ERRORS } = await import("../src/mcp/errors.js");
const cam = (await import(new URL("../ui/src/lib/camino.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const SLUG = "tienda";
const KEY = "napi_personal_0123456789abcdefWXYZ";
const store = new keys.MemoryCaminoKeyStore();
const NEON = "https://console.neon.tech/api/v2";
const ORG_REQUIRED = "org_id is required, you can find it on your organization settings page";

// The fake Neon. kind picks the account; orgsAnswer what /users/me/organizations says.
type Kind = "personal_in_org" | "org_key" | "no_org";
let kind: Kind = "personal_in_org";
let orgsAnswer: { status: number; body: unknown } = { status: 200, body: { organizations: [] } };
let calls: string[] = [];
const res = (status: number, body: unknown) => ({ status, headers: { get: () => null }, json: async () => body });
const fakeFetch = async (url: string, init?: { headers?: Record<string, string> }) => {
  calls.push(url.replace(NEON, ""));
  if (!url.startsWith(NEON)) return res(404, {});
  if (init?.headers?.Authorization !== `Bearer ${KEY}`) return res(401, { message: "authentication required" });
  const u = new URL(url);
  if (u.pathname.endsWith("/users/me/organizations")) return res(orgsAnswer.status, orgsAnswer.body);
  if (u.pathname.endsWith("/projects")) {
    const org = u.searchParams.get("org_id");
    if (kind === "personal_in_org" && !org) return res(400, { code: "", message: ORG_REQUIRED });
    const known = ((orgsAnswer.body as Json)?.organizations ?? []).map((o: Json) => o.id);
    if (org && !known.includes(org)) return res(403, { message: "not a member of this organization" });
    const suffix = org ?? "own";
    return res(200, { projects: [{ id: `np_${suffix}`, name: `db-${suffix}`, region_id: "aws-us-east-2" }] });
  }
  if (/\/projects\/[^/]+\/branches$/.test(u.pathname)) return res(200, { branches: [{ id: "br_1", name: "main", default: true }] });
  if (u.pathname.endsWith("/branches/br_1/databases")) return res(200, { databases: [{ name: "app", owner_name: "app_owner" }] });
  if (u.pathname.endsWith("/connection_uri")) return res(200, { uri: "postgres://neon.example/app" });
  return res(404, {});
};

const cookie = () => `${SESSION_COOKIE}=${createSession()}`;
const req = (method: string, p: string, body?: unknown) =>
  app.request(`/api/company${p}`, { method, headers: { Cookie: cookie(), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
const connRow = async (): Promise<Json | undefined> => {
  const r = await raw.query(`select config from camino where project_id = (select id from projects where slug = $1)`, [SLUG]);
  return r.rows[0]?.config?.connections?.neon;
};
const ONE = { organizations: [{ id: "org-a", name: "Acme", handle: "acme", plan: "free", created_at: "2026-01-01T00:00:00Z", managed_by: "console", updated_at: "2026-01-01T00:00:00Z" }] };
const TWO = { organizations: [{ id: "org-b", name: "Beta Studio" }, { id: "org-a", name: "Acme" }] };

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await raw.query(`insert into projects (slug, title, key_prefix) values ('${SLUG}', 'Tienda', 'TND') on conflict do nothing`);
  keys.useCaminoKeyStore(store);
  Object.assign(caminoDeps, { fetch: fakeFetch, env: { ...process.env }, now: () => new Date(), listDatabases: async () => [] });
});
beforeEach(async () => {
  calls = [];
  await store.delete(SLUG, "neon");
  await raw.query(`delete from camino where project_id = (select id from projects where slug = $1)`, [SLUG]);
});
after(async () => {
  keys.useCaminoKeyStore(null);
  await closeDb?.();
  await raw?.end();
});

describe("PLA-I89-1: a Neon key on an account in an organization", () => {
  test("#1 one organization: 400 «org_id is required», then the only organization is used and saved; the card reads connected", async () => {
    kind = "personal_in_org";
    orgsAnswer = { status: 200, body: ONE };
    const r = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: KEY });
    assert.equal(r.status, 200, await r.clone().text());
    const out = (await r.json()) as Json;
    assert.deepEqual(out.meta.org, { id: "org-a", name: "Acme" });
    assert.equal(out.meta.test.ok, true);
    assert.equal(out.meta.last4, "WXYZ");
    assert.deepEqual(calls, ["/projects?limit=1", "/users/me/organizations", "/projects?limit=1&org_id=org-a"], "asks without org_id first, then the organizations, then with it");
    assert.equal(await store.get(SLUG, "neon"), KEY);
    const read = await req("GET", `/projects/${SLUG}/camino`);
    const text = await read.text();
    assert.ok(!text.includes(KEY), "the read never carries the key");
    const conn = (JSON.parse(text) as Json).config.connections.neon;
    assert.equal(conn.org.name, "Acme");
    assert.equal(conn.test.ok, true, "the card's chip reads connected (a saved key whose last test passed)");
  });

  test("#2 two organizations: nothing is saved until the owner picks one by name; the pick is saved and every project list uses it", async () => {
    kind = "personal_in_org";
    orgsAnswer = { status: 200, body: TWO };
    let r = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: KEY });
    assert.equal(r.status, 409);
    const body = (await r.json()) as Json;
    assert.equal(body.error, "CAMINO_NEON_ORG_CHOICE");
    assert.deepEqual(body.orgs, [{ id: "org-b", name: "Beta Studio" }, { id: "org-a", name: "Acme" }]);
    assert.ok(!JSON.stringify(body).includes(KEY));
    assert.equal(await store.get(SLUG, "neon"), null, "nothing saved before the pick");
    assert.equal(await connRow(), undefined);
    // The card lists them by name, sorted, from whatever the server sent.
    assert.deepEqual(cam.neonOrgOptions(body.orgs).map((o) => o.name), ["Acme", "Beta Studio"]);
    assert.match(cam.caminoWords("es").conn.orgPick, /¿Con cuál trabaja Plania\?/);

    calls = [];
    r = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: KEY, org: "org-b" });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(((await r.json()) as Json).meta.org, { id: "org-b", name: "Beta Studio" });
    assert.equal(calls[0], "/projects?limit=1&org_id=org-b");
    assert.deepEqual((await connRow())?.org, { id: "org-b", name: "Beta Studio" });
    assert.ok(!(await storedConfigText(db, (await findProject(db, SLUG)).id)).includes(KEY), "the camino row holds the organization, never the key");

    // envs.ts: the project picker lists in that organization.
    calls = [];
    r = await req("POST", `/projects/${SLUG}/camino/providers/neon/list`, {});
    const list = (await r.json()) as Json;
    assert.deepEqual(list.items.map((x: Json) => x.name), ["db-org-b"]);
    assert.deepEqual(calls, ["/projects?limit=50&org_id=org-b"]);
    // Branches are per project id: no org needed.
    calls = [];
    await req("POST", `/projects/${SLUG}/camino/providers/neon/list`, { project: "np_org-b" });
    assert.deepEqual(calls, ["/projects/np_org-b/branches"]);
    // Probar uses the saved organization.
    calls = [];
    r = await req("POST", `/projects/${SLUG}/camino/keys/neon/test`, {});
    assert.equal(((await r.json()) as Json).ok, true);
    assert.equal(calls[0], "/projects?limit=1&org_id=org-b");
    // applied.ts (and the backup before a release, through neonUri): the project list carries org_id.
    calls = [];
    const target = await neonUri(fakeFetch as never, KEY, "db-org-b", "org-b");
    assert.equal(target?.where, "db-org-b · main · app");
    assert.equal(calls[0], "/projects?limit=100&org_id=org-b");
    calls = [];
    const p = await findProject(db, SLUG);
    const counted = await appliedFor(p, { database: { provider: "neon", name: "db-org-b" } } as never, "drizzle", [], fakeFetch as never, (async () => 4) as never, "org-b");
    assert.deepEqual(counted, { ok: true, count: 4, source: "neon", where: "db-org-b · main · app" });
    assert.equal(calls[0], "/projects?limit=100&org_id=org-b");
  });

  test("#3 an organization key connects without asking for organizations", async () => {
    kind = "org_key";
    orgsAnswer = { status: 403, body: { message: "not allowed for organization keys" } };
    const r = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: KEY });
    assert.equal(r.status, 200, await r.clone().text());
    const out = (await r.json()) as Json;
    assert.equal(out.meta.org, undefined);
    assert.equal(out.meta.test.account, "db-own");
    assert.deepEqual(calls, ["/projects?limit=1"]);
    calls = [];
    await req("POST", `/projects/${SLUG}/camino/providers/neon/list`, {});
    assert.deepEqual(calls, ["/projects?limit=50"], "no org_id when none is saved");
  });

  test("#3 an account with no organization connects as before", async () => {
    kind = "no_org";
    orgsAnswer = { status: 200, body: { organizations: [] } };
    const r = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: KEY });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(((await r.json()) as Json).meta.org, undefined);
    assert.deepEqual(calls, ["/projects?limit=1"]);
  });

  test("#4 a missing organization has its own code and words, not «rechazó la llave»; a refused key still is CAMINO_KEY_REJECTED", async () => {
    kind = "personal_in_org";
    for (const answer of [{ status: 200, body: { organizations: [] } }, { status: 403, body: { message: "forbidden" } }, { status: 200, body: { unexpected: true } }]) {
      orgsAnswer = answer;
      const r = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: KEY });
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { error: "CAMINO_NEON_ORG_MISSING", status: 400, message: ORG_REQUIRED });
      assert.equal(await store.get(SLUG, "neon"), null);
    }
    assert.ok("CAMINO_NEON_ORG_MISSING" in ERRORS && "CAMINO_NEON_ORG_CHOICE" in ERRORS);
    const es = cam.caminoWords("es").conn;
    assert.match(es.orgMissing, /La llave está bien/);
    assert.match(es.orgMissing, /organización/);
    assert.doesNotMatch(es.orgMissing, /rechaz/);
    assert.doesNotMatch(cam.caminoWords("en").conn.orgMissing, /refused/);
    // A wrong key: the service's refusal, and Plania never asks for organizations.
    calls = [];
    const bad = await req("PUT", `/projects/${SLUG}/camino/keys/neon`, { value: "napi_wrong_0123456789" });
    assert.equal(((await bad.json()) as Json).error, "CAMINO_KEY_REJECTED");
    assert.deepEqual(calls, ["/projects?limit=1"]);
  });

  test("the organization list is read defensively and never holds the key", async () => {
    orgsAnswer = { status: 200, body: { organizations: [{ id: "org-x" }, { name: "no id" }, null, { id: "org-y", name: "  Ygrec  " }] } };
    assert.deepEqual(await neonOrgs(KEY, fakeFetch as never), [{ id: "org-x", name: "org-x" }, { id: "org-y", name: "Ygrec" }]);
    orgsAnswer = { status: 200, body: [] };
    assert.deepEqual(await neonOrgs(KEY, fakeFetch as never), []);
    assert.equal(await neonOrgs(KEY, (async () => { throw new Error("offline"); }) as never), null);
    assert.deepEqual(cam.neonOrgOptions("nope"), []);
    // A network failure is not an organization problem.
    const t = await testKey("neon", KEY, (async () => { throw new Error("offline"); }) as never);
    assert.equal(t.status, null);
    assert.equal(t.org_missing, undefined);
  });
});
