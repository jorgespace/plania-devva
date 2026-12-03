// PLA-I79-6: the Postgres servers on this Mac that Plania knows: its own (DATABASE_URL) and the one the project's env
// file points at, each by host:port. Two databases with one name on two ports are two databases. The credentials are
// the ones each URL carries; they stay here and never reach the screen, a log or a stored row.
import pg from "pg";
import { isLocalHost } from "./evidence.js";

export type LocalServer = { host: string; port: number; /** Server-side only: reaches /postgres on that server. */ url: string; plania: boolean };

const portOf = (u: URL) => Number(u.port || 5432);
const hostOf = (u: URL) => (u.hostname === "[::1]" ? "::1" : u.hostname);

export function localServers(planiaUrl: string | null | undefined, ownUrl: string | null | undefined): LocalServer[] {
  const out: LocalServer[] = [];
  for (const [raw, plania] of [
    [planiaUrl, true],
    [ownUrl, false],
  ] as const) {
    if (!raw) continue;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    if (!isLocalHost(u.hostname)) continue;
    const host = hostOf(u);
    const port = portOf(u);
    if (out.some((s) => s.port === port && (s.host === host || (isLocalHost(s.host) && isLocalHost(host))))) continue;
    u.pathname = "/postgres";
    out.push({ host, port, url: u.toString(), plania });
  }
  return out;
}

/** The URL of one database on one of those servers (port null: Plania's own server, else the first). */
export function localDbUrl(servers: LocalServer[], name: string, port: number | null | undefined): string | null {
  const s = port ? servers.find((x) => x.port === port) : (servers.find((x) => x.plania) ?? servers[0]);
  if (!s) return null;
  const u = new URL(s.url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** The host an env file's database URL names when it is NOT on this Mac (host only, never the URL). */
export function remoteHostOf(ownUrl: string | null | undefined): string | null {
  if (!ownUrl) return null;
  try {
    const u = new URL(ownUrl);
    return isLocalHost(u.hostname) ? null : u.hostname;
  } catch {
    return null;
  }
}

export async function listOn(server: LocalServer): Promise<string[] | null> {
  const c = new pg.Client({ connectionString: server.url, connectionTimeoutMillis: 3_000 });
  try {
    await c.connect();
    const r = await c.query<{ datname: string }>("select datname from pg_database where not datistemplate order by datname");
    return r.rows.map((x) => x.datname);
  } catch {
    return null;
  } finally {
    await c.end().catch(() => {});
  }
}
