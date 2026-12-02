// PLA-I79-7: «Comprobar ahora». One GET per item (the address, the health route, each page to open), read-only: no
// cookie, no body, redirects not followed, 5 s each. A redirect to a sign-in or SSO host means the address is
// protected (a team URL behind the host's login answers 302, not the app); when the host lists a public alias for the
// project, that alias is the suggestion. Nothing is written and nothing is stored.
import type { HttpFetch } from "./providers.js";
import type { CaminoEnv } from "./types.js";

export type CheckItem = { what: "url" | "health" | "page"; url: string; status: number | null; ms: number | null; result: "ok" | "protected" | "redirect" | "error" | "down"; location: string | null };
export type CheckOut = { at: string; items: CheckItem[]; suggestion: string | null };

/** Sign-in and SSO pages, on the host or on the app. */
const LOGIN = /(?:^|\.)vercel\.com$|(?:^|\.)netlify\.com$|accounts\.|(?:^|\.)okta\.com$|(?:^|\.)auth0\.com$|(?:^|\.)clerk\.|(?:^|\/)(?:sso|login|signin|sign-in|auth|iniciar-sesion|entrar)(?:\/|$|\?)/i;
export function isLoginRedirect(location: string | null, base: string): boolean {
  if (!location) return false;
  try {
    const u = new URL(location, base);
    return LOGIN.test(u.hostname) || LOGIN.test(u.pathname);
  } catch {
    return false;
  }
}

export async function probe(fetch: HttpFetch, what: CheckItem["what"], url: string, now: () => number = Date.now): Promise<CheckItem> {
  const t0 = now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5_000);
  try {
    const r = await fetch(url, { method: "GET", headers: { "User-Agent": "plania-check", Accept: "text/html,application/json" }, signal: ctl.signal, redirect: "manual" });
    const ms = now() - t0;
    const location = r.headers.get("location");
    const result: CheckItem["result"] =
      r.status === 401 || (r.status >= 300 && r.status < 400 && isLoginRedirect(location, url)) ? "protected" : r.status >= 300 && r.status < 400 ? "redirect" : r.status >= 200 && r.status < 300 ? "ok" : "error";
    return { what, url, status: r.status, ms, result, location: location ? new URL(location, url).origin + new URL(location, url).pathname : null };
  } catch {
    return { what, url, status: null, ms: null, result: "down", location: null };
  } finally {
    clearTimeout(timer);
  }
}

const join = (base: string, p: string) => new URL(p, base.endsWith("/") ? base : `${base}/`).toString();
const httpish = (u: string | null): u is string => !!u && /^https?:\/\/[^\s]+$/.test(u);

/** Every item of one environment, in order: the address, the health route, the pages. alias: the host's public address. */
export async function checkEnv(env: CaminoEnv, fetch: HttpFetch, alias: string | null = null, now: () => number = Date.now): Promise<CheckOut> {
  const at = new Date(now()).toISOString();
  if (!httpish(env.url)) return { at, items: [], suggestion: alias };
  const items: CheckItem[] = [await probe(fetch, "url", env.url, now)];
  if (env.health.url) items.push(await probe(fetch, "health", httpish(env.health.url) ? env.health.url : join(env.url, env.health.url), now));
  for (const pg of env.health.pages.slice(0, 12)) items.push(await probe(fetch, "page", join(env.url, pg), now));
  const suggestion = items[0]!.result === "protected" && alias && alias !== env.url ? alias : null;
  return { at, items, suggestion };
}
