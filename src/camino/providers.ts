// PLA-I68-2: the services a key can be saved for, and how Plania tries a key (Probar, and before saving: «Guardar y
// probar»). One read-only call per service that needs nothing but the key. A refusal comes back with the service's own
// status and message so the screen can say why; the key itself is never in a reply, a log or an error.
import type { ProviderId } from "./types.js";
import { refusalCause, vercelTokenExpiry, type RefusalCause } from "./key-health.js";

export type HttpFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "manual" | "follow" },
) => Promise<{ status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> }>;

export type NeonOrg = { id: string; name: string };
export type KeyTest = {
  ok: boolean;
  status: number | null;
  message: string;
  account: string | null;
  scopes: string[] | null;
  expires_at: string | null;
  /** PLA-I92-11: on a 401/403, the most likely cause read from the service's error body. */
  cause?: RefusalCause | null;
  /** PLA-I89-1 (Neon): the organization the key passed in. */
  org?: NeonOrg | null;
  /** PLA-I89-1 (Neon): the key opens several organizations and needs the owner's pick; nothing passed yet. */
  orgs?: NeonOrg[];
  /** PLA-I89-1 (Neon): Neon asked for an organization and none could be found or used: the key is not the problem. */
  org_missing?: boolean;
};

type Probe = {
  url: string;
  method?: string;
  body?: string;
  headers: (key: string) => Record<string, string>;
  account: (body: any) => string | null;
  // PLA-189: asked when the first call refuses the key; the key passes when this one answers.
  fallback?: Omit<Probe, "fallback">;
};

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
export const NEON = "https://console.neon.tech/api/v2";
/** PLA-I89-1: `&org_id=` for a Neon project list, when the connection has an organization. */
export const neonOrgQuery = (org: string | null | undefined): string => (org ? `&org_id=${encodeURIComponent(org)}` : "");
const PROBES: Partial<Record<ProviderId, Probe>> = {
  github: { url: "https://api.github.com/user", headers: (k) => ({ ...bearer(k), Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }), account: (b) => b?.login ?? null },
  // PLA-189: a token scoped to a team answers 404 «User not found» on the user endpoint, yet it can list the team's
  // projects, which is all Plania reads (the picker and the deploy poller make the same call).
  vercel: {
    url: "https://api.vercel.com/v2/user",
    headers: bearer,
    account: (b) => b?.user?.username ?? b?.user?.email ?? null,
    fallback: { url: "https://api.vercel.com/v9/projects?limit=1", headers: bearer, account: () => null },
  },
  netlify: { url: "https://api.netlify.com/api/v1/user", headers: bearer, account: (b) => b?.full_name ?? b?.slug ?? null },
  render: { url: "https://api.render.com/v1/owners?limit=1", headers: (k) => ({ ...bearer(k), Accept: "application/json" }), account: (b) => (Array.isArray(b) ? (b[0]?.owner?.name ?? null) : null) },
  railway: {
    url: "https://backboard.railway.com/graphql/v2",
    method: "POST",
    body: JSON.stringify({ query: "{ me { name email } }" }),
    headers: (k) => ({ ...bearer(k), "Content-Type": "application/json" }),
    account: (b) => b?.data?.me?.name ?? b?.data?.me?.email ?? null,
  },
  fly: { url: "https://api.machines.dev/v1/apps?org_slug=personal", headers: bearer, account: () => null },
  cloudflare: { url: "https://api.cloudflare.com/client/v4/user/tokens/verify", headers: bearer, account: (b) => b?.result?.status ?? null },
  // PLA-I89-1: testKey asks Neon for organizations when the project list wants one (testNeon below).
  neon: { url: `${NEON}/projects?limit=1`, headers: (k) => ({ ...bearer(k), Accept: "application/json" }), account: (b) => b?.projects?.[0]?.name ?? null },
  supabase: { url: "https://api.supabase.com/v1/projects", headers: bearer, account: (b) => (Array.isArray(b) ? (b[0]?.name ?? null) : null) },
  // A PlanetScale service token is «id:token».
  planetscale: { url: "https://api.planetscale.com/v1/organizations", headers: (k) => ({ Authorization: k, Accept: "application/json" }), account: (b) => b?.data?.[0]?.name ?? null },
};

/** The services whose key Camino can save and try. The rest are Detected or Manual: no key here. */
export const KEYED: ProviderId[] = Object.keys(PROBES) as ProviderId[];
export const keyed = (p: string): p is ProviderId => (KEYED as string[]).includes(p);

function reason(body: unknown): string {
  const b = body as Record<string, any> | null;
  const raw = b?.message ?? b?.error?.message ?? b?.error ?? b?.errors?.[0]?.message ?? b?.errors?.[0] ?? "";
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").slice(0, 200) : "";
}

/** One read-only call with the key. Never throws; a network failure is ok: false with status null. org: Neon only. */
export async function testKey(provider: ProviderId, key: string, fetch: HttpFetch, timeoutMs = 10_000, org: string | null = null): Promise<KeyTest> {
  const probe = PROBES[provider];
  if (!probe) return { ok: false, status: null, message: "no_probe", account: null, scopes: null, expires_at: null };
  if (provider === "neon") return testNeon(probe, key, fetch, timeoutMs, org);
  const first = await probeOnce(provider, probe, key, fetch, timeoutMs);
  // A refusal (not a network failure) may be the scope of the key, not the key: ask the call Plania really makes.
  if (first.ok || first.status === null || !probe.fallback) return withExpiry(provider, first, key, fetch, timeoutMs);
  const second = await probeOnce(provider, probe.fallback, key, fetch, timeoutMs);
  // PLA-I92-11: the projects call is the one Plania really makes, so its refusal says best why (expired, other team).
  if (second.ok) return withExpiry(provider, second, key, fetch, timeoutMs);
  const cause = second.cause ?? first.cause ?? null;
  return cause ? { ...first, cause } : first;
}

// PLA-I92-11: Vercel says when a token expires only on its own endpoint: one extra call when the key passes, kept in
// the connection's metadata (Despliegue's card and the brief warn from there, with no call of their own).
async function withExpiry(provider: ProviderId, t: KeyTest, key: string, fetch: HttpFetch, timeoutMs: number): Promise<KeyTest> {
  if (provider !== "vercel" || !t.ok || t.expires_at) return t;
  return { ...t, expires_at: await vercelTokenExpiry(key, fetch, timeoutMs) };
}

async function probeOnce(provider: ProviderId, probe: Omit<Probe, "fallback">, key: string, fetch: HttpFetch, timeoutMs: number): Promise<KeyTest> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(probe.url, { method: probe.method ?? "GET", headers: { "User-Agent": "plania", ...probe.headers(key) }, body: probe.body, signal: ctl.signal });
    const body = await res.json().catch(() => null);
    // GraphQL answers 200 with errors for a bad token.
    const gqlError = provider === "railway" && Array.isArray((body as any)?.errors) && !(body as any)?.data?.me;
    // Cloudflare's verify answers 200 for a token that is not active.
    const cfInactive = provider === "cloudflare" && (body as any)?.result?.status && (body as any).result.status !== "active";
    const ok = res.status >= 200 && res.status < 300 && !gqlError && !cfInactive;
    const scopes = provider === "github" ? (res.headers.get("x-oauth-scopes")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null) : null;
    const exp = provider === "github" ? res.headers.get("github-authentication-token-expiration") : provider === "cloudflare" ? ((body as any)?.result?.expires_on ?? null) : null;
    const expires_at = exp ? new Date(exp).toISOString() : null;
    const cause = ok ? null : refusalCause(res.status, body, expires_at);
    return { ok, status: res.status, message: ok ? "ok" : reason(body) || (cfInactive ? `status ${(body as any).result.status}` : ""), account: ok ? probe.account(body) : null, scopes, expires_at, ...(cause ? { cause } : {}) };
  } catch (e) {
    return { ok: false, status: null, message: ctl.signal.aborted ? "timeout" : "network", account: null, scopes: null, expires_at: null };
  } finally {
    clearTimeout(timer);
  }
}

// PLA-I89-1: a personal Neon key on an account in an organization gets 400 «org_id is required» on the project list.
// An organization key, and an account with no organization, pass without it, so the probe asks without org_id first
// and only on that 400 lists the key's organizations (GET /users/me/organizations, {organizations: [{id, name, ...}]},
// per Neon's API reference): one is used as is, several go back for the owner to pick by name, none is org_missing.
export const neonWantsOrg = (t: Pick<KeyTest, "status" | "message">): boolean => t.status === 400 && /org_id|organi[sz]ation/i.test(t.message);

/** The organizations a Neon key opens, or null when Neon would not list them. Never throws. */
export async function neonOrgs(key: string, fetch: HttpFetch, timeoutMs = 10_000): Promise<NeonOrg[] | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${NEON}/users/me/organizations`, { headers: { "User-Agent": "plania", Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: ctl.signal });
    if (r.status < 200 || r.status >= 300) return null;
    const b = (await r.json().catch(() => null)) as { organizations?: unknown } | null;
    const list = Array.isArray(b?.organizations) ? (b.organizations as (Record<string, unknown> | null)[]) : [];
    return list
      .filter((o): o is Record<string, unknown> => !!o && typeof o.id === "string" && !!o.id)
      .map((o) => ({ id: String(o.id), name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : String(o.id) }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function testNeon(probe: Probe, key: string, fetch: HttpFetch, timeoutMs: number, org: string | null): Promise<KeyTest> {
  const withOrg = (id: string | null): Omit<Probe, "fallback"> => ({ ...probe, url: `${NEON}/projects?limit=1${neonOrgQuery(id)}` });
  const first = await probeOnce("neon", withOrg(org), key, fetch, timeoutMs);
  if (org) {
    if (!first.ok) return neonWantsOrg(first) ? { ...first, org_missing: true } : first;
    const name = (await neonOrgs(key, fetch, timeoutMs))?.find((o) => o.id === org)?.name ?? org;
    return { ...first, org: { id: org, name } };
  }
  if (first.ok || !neonWantsOrg(first)) return first;
  const orgs = await neonOrgs(key, fetch, timeoutMs);
  if (!orgs?.length) return { ...first, org_missing: true };
  if (orgs.length > 1) return { ...first, orgs };
  const only = orgs[0]!;
  const second = await probeOnce("neon", withOrg(only.id), key, fetch, timeoutMs);
  if (!second.ok) return neonWantsOrg(second) ? { ...second, org_missing: true } : second;
  return { ...second, org: only };
}
