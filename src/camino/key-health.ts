// PLA-I92-11: why a service refused a saved key, and when a saved key runs out. Pure, except vercelTokenExpiry (one
// read-only call, made only when a key is saved or tried, and kept in the connection's metadata).
//   refusalCause    a 401/403 read from the service's own error body: expired, invalid (expired or deleted), or no
//                   access to the team/scope the project lives in. null when the body says nothing we know.
//   keyWarnings     saved keys that expire within N days (or already did), from the stored expiry only: no call.
//   vercelTokenExpiry  GET /v5/user/tokens/current → token.expiresAt (ms since epoch), as an ISO date.
// Never a key value in a reply, a log or an error.
import type { HttpFetch } from "./providers.js";
import type { ConnMeta, ProviderId } from "./types.js";

export type RefusalCause = "expired" | "invalid" | "no_access";

/** The brief warns this many days before a saved key expires (Despliegue's own card warns from 14). */
export const KEY_WARN_DAYS = 5;

const EXPIRED = /expir|vencid|venci[oó]/i;
const NO_ACCESS = /scope|team|not a member|permission|access to this|forbidden to access|insufficient/i;

/**
 * The most likely cause of a 401/403, from the service's error body. Known shapes:
 *   Vercel  {error: {code: "forbidden", message: "Not authorized", invalidToken: true}}           invalid (expired or deleted)
 *           {error: {code: "forbidden", message: "...token... expired"}} / code "token_expired"     expired
 *           {error: {code: "forbidden", message: "Not authorized: Trying to access resource under scope \"team_x\"..."}}  no_access
 *   others  {message: "..."} / {error: "..."} / {errors: [{message}]} read the same way.
 * A stored expiry already past wins: the key ran out whatever the body says.
 */
export function refusalCause(status: number | null | undefined, body: unknown, expiresAt?: string | null, now: Date = new Date()): RefusalCause | null {
  if (status !== 401 && status !== 403) return null;
  if (expiresAt && Date.parse(expiresAt) <= now.getTime()) return "expired";
  const b = (body ?? null) as Record<string, any> | null;
  const err = b && typeof b.error === "object" && b.error ? (b.error as Record<string, any>) : null;
  const code = String(err?.code ?? b?.code ?? "");
  const msg = [err?.message, typeof b?.error === "string" ? b.error : null, b?.message, b?.errors?.[0]?.message].filter((x) => typeof x === "string").join(" ");
  if (/expired/i.test(code) || err?.expiredToken === true || EXPIRED.test(msg)) return "expired";
  if (err?.scope || err?.teamId || NO_ACCESS.test(msg) || /team|scope/i.test(code)) return "no_access";
  if (err?.invalidToken === true || /invalid.?token|token.*invalid|bad.?credentials|unauthori[sz]ed/i.test(`${code} ${msg}`)) return "invalid";
  return null;
}

export type KeyWarning = { provider: ProviderId; days: number; expires_at: string };

/** Saved keys that expire within `within` days, or already did (days <= 0). Soonest first. */
export function keyWarnings(connections: Partial<Record<ProviderId, ConnMeta>> | null | undefined, now: Date, within = KEY_WARN_DAYS): KeyWarning[] {
  const out: KeyWarning[] = [];
  for (const [provider, m] of Object.entries(connections ?? {}) as [ProviderId, ConnMeta | undefined][]) {
    const at = m?.expires_at ? Date.parse(m.expires_at) : NaN;
    if (!Number.isFinite(at)) continue;
    const days = Math.ceil((at - now.getTime()) / 86_400_000);
    if (days <= within) out.push({ provider, days, expires_at: new Date(at).toISOString() });
  }
  return out.sort((a, b) => a.days - b.days);
}

/** When a Vercel token expires, or null (no expiry, or Vercel would not say). Never throws. */
export async function vercelTokenExpiry(key: string, fetch: HttpFetch, timeoutMs = 10_000): Promise<string | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch("https://api.vercel.com/v5/user/tokens/current", { headers: { "User-Agent": "plania", Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: ctl.signal });
    if (r.status < 200 || r.status >= 300) return null;
    const b = (await r.json().catch(() => null)) as { token?: { expiresAt?: unknown } } | null;
    const at = b?.token?.expiresAt;
    const ms = typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) : NaN;
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
