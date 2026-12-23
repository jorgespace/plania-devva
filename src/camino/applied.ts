// PLA-I79-5: how many migrations an environment's database really applied, read from the database itself:
//   local      the migration table's row count on this Mac's Postgres (the server and port the environment names)
//   neon       with the saved Neon key: Plania asks Neon for a connection to that project's default branch and reads ONLY
//              the migration table's row count (the owner's decision; never another table, in a read-only transaction)
//   record     otherwise the screen shows the record's value, labelled «según el registro»
// The connection string Neon returns stays in this function; it is never stored, logged or sent to the screen.
import pg from "pg";
import type { Project } from "../db/schema.js";
import { caminoKeys } from "./keys.js";
import { localDbUrl, type LocalServer } from "./local-db.js";
import { NEON, neonOrgQuery, type HttpFetch } from "./providers.js";
import type { CaminoEnv } from "./types.js";

export const MIGRATION_TABLES: Record<string, string> = {
  drizzle: "select count(*)::int as n from drizzle.__drizzle_migrations",
  prisma: "select count(*)::int as n from _prisma_migrations where finished_at is not null",
  supabase: "select count(*)::int as n from supabase_migrations.schema_migrations",
  knex: "select count(*)::int as n from knex_migrations",
};

export type Applied = { ok: true; count: number; source: "local" | "neon"; where: string } | { ok: false; reason: "no_tool" | "no_database" | "no_key" | "unreachable" | "not_found" | "refused" };

/** The row count of one migration table, in a read-only transaction with a short timeout. */
export async function countOn(url: string, tool: string, ssl = false): Promise<number | null> {
  const q = MIGRATION_TABLES[tool];
  if (!q) return null;
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8_000, ...(ssl ? { ssl: { rejectUnauthorized: true } } : {}) });
  try {
    await c.connect();
    await c.query("begin transaction read only");
    await c.query("set local statement_timeout = 5000");
    const r = await c.query<{ n: number }>(q);
    return r.rows[0]?.n ?? 0;
  } catch {
    return null;
  } finally {
    await c.query("rollback").catch(() => {});
    await c.end().catch(() => {});
  }
}

async function neonJson(fetch: HttpFetch, key: string, path: string): Promise<any> {
  const r = await fetch(`${NEON}${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": "plania" } });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error("refused"), { refused: true });
  if (r.status < 200 || r.status >= 300) throw new Error(`status ${r.status}`);
  return r.json();
}

/** The Neon connection to a project (by id or name) on its default branch, for its app database. Server side only. */
/** PLA-I89-1: org is the Neon organization saved with the connection; the project list needs it on such accounts. */
export async function neonUri(fetch: HttpFetch, key: string, project: string, org: string | null = null): Promise<{ uri: string; where: string } | null> {
  const list = (await neonJson(fetch, key, `/projects?limit=100${neonOrgQuery(org)}`))?.projects ?? [];
  const p = (list as { id: string; name: string }[]).find((x) => x.id === project || x.name === project);
  if (!p) return null;
  const branches = ((await neonJson(fetch, key, `/projects/${encodeURIComponent(p.id)}/branches`))?.branches ?? []) as { id: string; name: string; default?: boolean; primary?: boolean }[];
  const b = branches.find((x) => x.default || x.primary) ?? branches[0];
  if (!b) return null;
  const dbs = ((await neonJson(fetch, key, `/projects/${encodeURIComponent(p.id)}/branches/${encodeURIComponent(b.id)}/databases`))?.databases ?? []) as { name: string; owner_name: string }[];
  const d = dbs.find((x) => x.name !== "postgres") ?? dbs[0];
  if (!d) return null;
  const q = new URLSearchParams({ branch_id: b.id, database_name: d.name, role_name: d.owner_name, pooled: "false" });
  const uri = (await neonJson(fetch, key, `/projects/${encodeURIComponent(p.id)}/connection_uri?${q}`))?.uri as string | undefined;
  return uri ? { uri, where: `${p.name} · ${b.name} · ${d.name}` } : null;
}

export async function appliedFor(p: Project, env: CaminoEnv, tool: string | null, servers: LocalServer[], fetch: HttpFetch, count: typeof countOn = countOn, org: string | null = null): Promise<Applied> {
  if (!tool || !MIGRATION_TABLES[tool]) return { ok: false, reason: "no_tool" };
  const db = env.database;
  if (!db?.provider || !db.name) return { ok: false, reason: "no_database" };
  if (db.provider === "local_postgres") {
    const port = (db as { port?: number | null }).port ?? null;
    const url = localDbUrl(servers, db.name, port);
    if (!url) return { ok: false, reason: "unreachable" };
    const n = await count(url, tool);
    return n === null ? { ok: false, reason: "unreachable" } : { ok: true, count: n, source: "local", where: `${new URL(url).hostname}:${new URL(url).port || 5432} / ${db.name}` };
  }
  if (db.provider === "neon") {
    const key = await caminoKeys().get(p.slug, "neon");
    if (!key) return { ok: false, reason: "no_key" };
    let target: { uri: string; where: string } | null;
    try {
      target = await neonUri(fetch, key, db.name, org);
    } catch (e) {
      return { ok: false, reason: (e as { refused?: boolean }).refused ? "refused" : "unreachable" };
    }
    if (!target) return { ok: false, reason: "not_found" };
    const n = await count(target.uri, tool, !/localhost|127\.0\.0\.1/.test(target.uri));
    return n === null ? { ok: false, reason: "unreachable" } : { ok: true, count: n, source: "neon", where: target.where };
  }
  return { ok: false, reason: "no_database" };
}
