// PLA-I79-1: what a local database shows about its data, so «Datos» is never a guess. Plania reads COUNTS only: how
// many accounts the app's user table holds, and how many of them use a test domain (example.com, *.test…). Never an
// email, a name or any other value. Local servers only (localhost), in a read-only transaction with a short timeout.
import pg from "pg";

export type DataEvidence = { ok: true; table: string; total: number; test: number; other: number } | { ok: false; reason: "unreachable" | "no_table" | "not_local" };

/** Domains that only ever hold fake accounts: RFC 2606 / 6761 names and the usual throwaway inboxes. */
export const TEST_DOMAIN_RE = "@([a-z0-9.-]+\\.)?(example\\.(com|org|net)|test|example|invalid|localhost|local|test\\.com|mailinator\\.com|yopmail\\.com)$";

const LOCAL = ["localhost", "127.0.0.1", "::1", "[::1]"];
export const isLocalHost = (h: string): boolean => LOCAL.includes(h);

/** The user table: a table named like users/accounts/customers… with an email column, the plainest name first. */
const FIND_TABLE = `
  select c.table_schema as s, c.table_name as t, c.column_name as col
    from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
   where c.column_name in ('email', 'correo', 'email_address', 'mail')
     and c.table_schema not in ('pg_catalog', 'information_schema')
     and c.table_name ~* '(user|account|cliente|customer|member|profile|usuario|cuenta|person)'
   order by (c.table_name ~* '^(users?|accounts?|usuarios?|cuentas?)$') desc, (c.table_schema = 'public') desc, length(c.table_name), c.table_name
   limit 1`;

const ident = (x: string) => `"${x.replace(/"/g, '""')}"`;

/** Counts on one database reached by url (already pointing at it). The url never leaves this function. */
export async function dataEvidence(url: string, connect: (url: string) => pg.Client = (u) => new pg.Client({ connectionString: u, connectionTimeoutMillis: 3_000 })): Promise<DataEvidence> {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (!isLocalHost(host)) return { ok: false, reason: "not_local" };
  const c = connect(url);
  try {
    await c.connect();
    await c.query("begin transaction read only");
    await c.query("set local statement_timeout = 3000");
    const t = await c.query<{ s: string; t: string; col: string }>(FIND_TABLE);
    const row = t.rows[0];
    if (!row) return { ok: false, reason: "no_table" };
    const r = await c.query<{ total: number; test: number }>(
      `select count(*)::int as total, count(*) filter (where lower(${ident(row.col)}::text) ~ $1)::int as test from ${ident(row.s)}.${ident(row.t)} where ${ident(row.col)} is not null`,
      [TEST_DOMAIN_RE],
    );
    const total = r.rows[0]?.total ?? 0;
    const test = r.rows[0]?.test ?? 0;
    return { ok: true, table: row.s === "public" ? row.t : `${row.s}.${row.t}`, total, test, other: total - test };
  } catch {
    return { ok: false, reason: "unreachable" };
  } finally {
    await c.query("rollback").catch(() => {});
    await c.end().catch(() => {});
  }
}
