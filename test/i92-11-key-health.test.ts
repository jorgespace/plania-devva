// PLA-I92-11: a refused saved key says its most likely cause (expired, no access to the team), and a key about to
// expire warns on Despliegue and in the morning brief. No database, no network: fetch and the clock are injected.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { KEY_WARN_DAYS, keyWarnings, refusalCause, vercelTokenExpiry } from "../src/camino/key-health.js";
import { MemoryCaminoKeyStore, useCaminoKeyStore } from "../src/camino/keys.js";
import { listFor, varsFor } from "../src/camino/envs.js";
import { testKey } from "../src/camino/providers.js";
import { mergeBrief, type MergeInput } from "../src/brief/merge.js";
import { briefProjects, DEFAULT_SETTINGS, resolveBriefSettings } from "../src/brief/settings.js";
import type { BriefSettings } from "../src/brief/types.js";
import type { Project } from "../src/db/schema.js";

const R = (await import(new URL("../ui/src/lib/key-refusal.ts", import.meta.url).href)) as typeof import("../ui/src/lib/key-refusal.js");
const cam = (await import(new URL("../ui/src/lib/camino.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino.js");

type Hit = { status?: number; body?: unknown };
const reply = (h: Hit) => ({ status: h.status ?? 200, headers: { get: () => null }, json: async () => h.body ?? {} });
function net(routes: Record<string, Hit>) {
  const calls: string[] = [];
  const fetch = async (url: string) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    return reply(hit ? hit[1] : { status: 404, body: {} });
  };
  return { fetch, calls };
}

// The shapes Vercel answers a refused token with.
const EXPIRED = { error: { code: "forbidden", message: "The token provided has expired.", invalidToken: true } };
const NO_TEAM = { error: { code: "forbidden", message: 'Not authorized: Trying to access resource under scope "team_abc". You must re-authenticate to this scope or use a token with access to this scope.', scope: "team_abc" } };
const INVALID = { error: { code: "forbidden", message: "Not authorized", invalidToken: true } };

const NOW = new Date("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
const store = new MemoryCaminoKeyStore();
const P = { slug: "tienda-i92", settings: {} } as unknown as Project;

before(async () => {
  useCaminoKeyStore(store);
  await store.set(P.slug, "vercel", "vcp_0123456789abcdefWXYZ");
});
after(() => useCaminoKeyStore(null));

describe("why a saved key was refused", () => {
  test("Vercel's known bodies map to expired, no access to the team, invalid; anything else is no cause", () => {
    assert.equal(refusalCause(403, EXPIRED), "expired");
    assert.equal(refusalCause(403, { error: { code: "token_expired", message: "x" } }), "expired");
    assert.equal(refusalCause(403, NO_TEAM), "no_access");
    assert.equal(refusalCause(403, { error: { code: "forbidden", message: "You don't have permission to access this team." } }), "no_access");
    assert.equal(refusalCause(403, INVALID), "invalid");
    assert.equal(refusalCause(401, { message: "Bad credentials" }), "invalid");
    assert.equal(refusalCause(403, { error: { code: "forbidden", message: "Not authorized" } }), null);
    assert.equal(refusalCause(403, null), null);
    assert.equal(refusalCause(500, EXPIRED), null);
    // A stored expiry already past wins over an unclear body.
    assert.equal(refusalCause(403, INVALID, new Date(NOW.getTime() - DAY).toISOString(), NOW), "expired");
  });

  test("a 403 with an expired-token body shows «La llave venció»", async () => {
    const { fetch } = net({ "https://api.vercel.com/v9/projects": { status: 403, body: EXPIRED } });
    const out = await listFor(P, "vercel", fetch as never, { now: NOW });
    assert.deepEqual(out, { items: [], connected: true, refused: true, cause: "expired" });
    const line = R.refusalLine("Vercel", out.cause, "es");
    assert.match(line, /^La llave venció/);
    assert.doesNotMatch(line, /equipo/);
    // The same cause on the variables list.
    const vars = await varsFor(P, "vercel", fetch as never, "prj_1", "production", { now: NOW });
    assert.equal(vars.cause, "expired");
  });

  test("a no-access body shows the team line; an unclear body keeps the generic line", async () => {
    const team = await listFor(P, "vercel", net({ "https://api.vercel.com/v9/projects": { status: 403, body: NO_TEAM } }).fetch as never, { now: NOW });
    assert.equal(team.cause, "no_access");
    assert.match(R.refusalLine("Vercel", team.cause, "es"), /no tiene acceso al equipo de Vercel/);
    assert.doesNotMatch(R.refusalLine("Vercel", team.cause, "es"), /venció/);
    const plain = await listFor(P, "vercel", net({ "https://api.vercel.com/v9/projects": { status: 403, body: { error: { code: "forbidden", message: "Not authorized" } } } }).fetch as never, { now: NOW });
    assert.deepEqual(plain, { items: [], connected: true, refused: true });
    assert.equal(R.refusalLine("Vercel", undefined, "es"), "Vercel rechazó la llave guardada: no es que no tengas proyectos. Cámbiala en Conexiones y llaves.");
    // A stored expiry in the past says «venció» even when the body is unclear.
    const past = await listFor(P, "vercel", net({ "https://api.vercel.com/v9/projects": { status: 403, body: INVALID } }).fetch as never, { now: NOW, expires_at: "2026-12-01T00:00:00Z" });
    assert.equal(past.cause, "expired");
  });

  test("Probar and Guardar carry the cause: a key refused by both Vercel calls takes the projects call's reason", async () => {
    const { fetch } = net({ "https://api.vercel.com/v2/user": { status: 403, body: INVALID }, "https://api.vercel.com/v9/projects": { status: 403, body: NO_TEAM } });
    const t = await testKey("vercel", "vcp_bad", fetch as never);
    assert.deepEqual([t.ok, t.status, t.cause], [false, 403, "no_access"]);
    assert.ok(!JSON.stringify(t).includes("vcp_bad"));
  });

  test("Despliegue's failed-key finding says the cause", () => {
    const F = cam.findings(read({ vercel: { last4: "WXYZ", saved_at: "", store: "keychain", test: { ok: false, at: "", message: "x", cause: "expired" } } }), NOW, "es");
    const f = F.find((x) => x.id === "key-failed:vercel")!;
    assert.equal(f.sev, "bad");
    assert.match(f.detail, /^La llave venció/);
  });
});

describe("a key about to expire", () => {
  const expiresAt = NOW.getTime() + 3 * DAY;
  const vercel = () => net({ "https://api.vercel.com/v2/user": { body: { user: { username: "someone" } } }, "https://api.vercel.com/v5/user/tokens/current": { body: { token: { id: "t", expiresAt } } } });

  test("testing a Vercel key reads its expiry once, from the token endpoint", async () => {
    const { fetch, calls } = vercel();
    const t = await testKey("vercel", "vcp_ok", fetch as never);
    assert.deepEqual([t.ok, t.expires_at], [true, new Date(expiresAt).toISOString()]);
    assert.deepEqual(calls, ["https://api.vercel.com/v2/user", "https://api.vercel.com/v5/user/tokens/current"]);
    // No expiry, or Vercel would not say: null, never a throw.
    assert.equal(await vercelTokenExpiry("k", net({ "https://api.vercel.com/v5/user/tokens/current": { body: { token: { expiresAt: null } } } }).fetch as never), null);
    assert.equal(await vercelTokenExpiry("k", net({}).fetch as never), null);
  });

  test("a key expiring within N days raises a warning on Despliegue", async () => {
    const t = await testKey("vercel", "vcp_ok", vercel().fetch as never);
    const F = cam.findings(read({ vercel: { last4: "WXYZ", saved_at: "", store: "keychain", expires_at: t.expires_at, test: { ok: true, at: "", message: "ok" } } }), NOW, "es");
    const f = F.find((x) => x.id === "key-expiring:vercel")!;
    assert.equal(f.sev, "warn");
    assert.equal(f.title, "La llave de Vercel vence en 3 días");
    // Far from its expiry: no warning.
    const far = cam.findings(read({ vercel: { last4: "WXYZ", saved_at: "", store: "keychain", expires_at: new Date(NOW.getTime() + 60 * DAY).toISOString(), test: { ok: true, at: "", message: "ok" } } }), NOW, "es");
    assert.ok(!far.some((x) => x.id.startsWith("key-expiring:")));
  });

  test("a key expiring within N days raises a warning in the brief", () => {
    const conns = {
      vercel: { last4: "WXYZ", saved_at: "", store: "keychain" as const, expires_at: new Date(expiresAt).toISOString() },
      neon: { last4: "abcd", saved_at: "", store: "keychain" as const, expires_at: new Date(NOW.getTime() + 30 * DAY).toISOString() },
      netlify: { last4: "efgh", saved_at: "", store: "keychain" as const, expires_at: new Date(NOW.getTime() - DAY).toISOString() },
      render: { last4: "ijkl", saved_at: "", store: "keychain" as const },
    };
    const warn = keyWarnings(conns, NOW);
    assert.equal(KEY_WARN_DAYS, 5);
    assert.deepEqual(warn.map((w) => [w.provider, w.days]), [["netlify", -1], ["vercel", 3]]);
    const data = mergeBrief(briefInput(warn));
    const titles = data.items.map((i) => i.title);
    assert.ok(titles.includes("La llave de Vercel de Tienda vence en 3 días"), titles.join(" | "));
    assert.ok(titles.includes("La llave de Netlify de Tienda venció"), titles.join(" | "));
    const item = data.items.find((i) => i.title.startsWith("La llave de Vercel"))!;
    assert.deepEqual([item.app, item.status], ["tienda", "needs_you"]);
    assert.match(item.detail ?? "", /Despliegue › Conexiones y llaves/);
    // Nothing expiring: no item.
    assert.ok(!mergeBrief(briefInput([])).items.some((i) => i.title.startsWith("La llave")));
  });
});

function briefInput(keys: { provider: string; days: number; expires_at: string }[]): MergeInput {
  const stored: BriefSettings = { ...structuredClone(DEFAULT_SETTINGS), language: "es", projects: { tienda: { order: 0 } } };
  const facts = { projects: [{ slug: "tienda", keys_expiring: keys }], source_errors: [] } as unknown as MergeInput["facts"];
  return {
    settings: resolveBriefSettings(stored, { PLANIA_TZ: "America/Mexico_City" }),
    projects: briefProjects([{ id: "1", slug: "tienda", title: "Tienda", keyPrefix: "TIE" }], stored),
    facts,
    generatedAt: "2026-12-07T07:00:00-06:00",
    window: { from: "2026-12-06T07:00:00-06:00", to: "2026-12-07T07:00:00-06:00" },
    brief: { ok: true, data: { items: [] } },
    ideas: { ok: true, data: { ideas: [{ app: "tienda", title: "Idea", why: "Porque sí." }] } },
  };
}

// A Camino read with nothing to fix but the keys given.
function read(connections: Record<string, unknown>): any {
  return {
    slug: "tienda",
    title: "Tienda",
    version: 1,
    config: { model: "integ", branches: { published: "main", integration: "sandbox", work_pattern: "plania/<clave>" }, rules: {}, merge: {}, required_checks: {}, commits: { convention: null, ai: false }, deps: {}, envs: [], connections, source: { model: "settings", branches: "settings", merge: "default", envs: "settings" } },
    settings: { repo: "acme/tienda", folder: "/x", no_code: false, release: null, capture: false, vercel: false },
    discovery: {
      checked_at: "2026-12-07T00:00:00Z",
      took_ms: 1,
      github: {
        ok: true,
        repo: { full_name: "acme/tienda", private: false, default_branch: "main", admin: true, push: true, html_url: "", merge: null },
        token: { source: "GITHUB_TOKEN", scopes: [], expires_at: null },
        branches: [{ name: "main", sha: "a", ahead: 0, behind: 0, protected: false }],
        branches_total: 1,
        rules: { available: true, reason: null, list: [] },
        workflows: [],
        workflow_files: [],
        dependabot: null,
        checks: [],
        runs: [],
        commits: [],
        repos: [],
      },
      mac: { folder: { path: "/x", exists: true, clone: true, remote: "r", matches: true, clones: [] }, postgres: null, env_example: null, scripts: null, folders: null, migrations: null },
    },
    checked_at: "2026-12-07T00:00:00Z",
    checking: false,
    plania: { envs: [], note_stale: false, keys_store: "keychain" },
    proposals: [],
    history: [],
  };
}
