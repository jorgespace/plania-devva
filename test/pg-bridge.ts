// Upstream's tests arrange and read rows with SQL (its store is Postgres). Here the store is devva, so this runs that
// SQL on a throwaway in-process Postgres (PGlite) that holds a copy of the test store, and writes what a statement
// changed back to the store as one ordinary write. Tests merged from upstream then keep their SQL, and the server
// under test never sees anything but the store. Tests only: nothing in src/ may import it.
//
//   read    apply the store's commits since the last statement to the copy, run the statement
//   write   the same inside a store write: run the statement in a transaction, copy the rows it touched (a trigger
//           notes them, cascades too) into the unit of work, roll the copy back; the commit then reaches the copy like
//           any other, so the two cannot drift apart
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite, types } from "@electric-sql/pglite";
import { is, SQL } from "drizzle-orm";
import { getTableConfig, PgDialect, type PgColumn } from "drizzle-orm/pg-core";
import { drizzle, type PgRemoteDatabase } from "drizzle-orm/pg-proxy";
import * as schema from "../src/db/schema.js";
import { columnsOf, metaOf, tableNames, tableOf } from "../src/store/meta.js";
import type { Change, Store, TableName, UnitOfWork } from "../src/store/types.js";

type AnyRow = Record<string, any>;
export type PgResult<R = any> = { rows: R[]; rowCount: number };
export type TestPg = {
  // The same through Drizzle's builder, for upstream's tests that use it. No transactions.
  drizzle: PgRemoteDatabase<typeof schema>;
  query<R = any>(statement: string | { text: string; values?: unknown[] }, values?: unknown[]): Promise<PgResult<R>>;
};

const dialect = new PgDialect();
const id = (s: string) => `"${s.replaceAll('"', '""')}"`;
const lit = (v: unknown): string => {
  if (v === null) return "null";
  if (typeof v === "number" || typeof v === "bigint" || typeof v === "boolean") return String(v);
  return `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replaceAll("'", "''")}'`;
};
// A SQL fragment of the schema (a default, a check, an index condition), with bare column names.
function fragment(s: SQL, table: string): string {
  const q = dialect.sqlToQuery(s);
  return q.sql.replace(/\$(\d+)/g, (_m, n) => lit(q.params[Number(n) - 1])).replaceAll(`${id(table)}.`, "");
}

function defaultSql(c: PgColumn, table: string): string {
  const col = c as PgColumn & { generatedIdentity?: { type?: string } };
  if (col.generatedIdentity) return ` generated ${col.generatedIdentity.type === "always" ? "always" : "by default"} as identity`;
  if (!c.hasDefault || c.default === undefined) return "";
  if (is(c.default, SQL)) return ` default ${fragment(c.default, table)}`;
  if (Array.isArray(c.default) && c.getSQLType().endsWith("[]")) return ` default ${lit(c.mapToDriverValue(c.default))}`;
  return ` default ${lit(c.default)}`;
}

function ddl(): string {
  const make: string[] = [];
  const later: string[] = [];
  for (const name of tableNames()) {
    const t = getTableConfig(tableOf(name));
    const lines = t.columns.map((c) => `${id(c.name)} ${c.getSQLType()}${defaultSql(c, t.name)}${c.notNull ? " not null" : ""}${c.primary ? " primary key" : ""}${c.isUnique ? " unique" : ""}`);
    for (const pk of t.primaryKeys) lines.push(`primary key (${pk.columns.map((c) => id(c.name)).join(", ")})`);
    for (const u of t.uniqueConstraints) lines.push(`constraint ${id(u.name ?? "")} unique${u.nullsNotDistinct ? " nulls not distinct" : ""} (${u.columns.map((c) => id(c.name)).join(", ")})`);
    for (const k of t.checks) lines.push(`constraint ${id(k.name)} check (${fragment(k.value, t.name)})`);
    make.push(`create table ${id(t.name)} (${lines.join(", ")});`);
    for (const i of t.indexes) {
      if (!i.config.unique) continue;
      const cols = i.config.columns.map((c) => (is(c, SQL) ? `(${fragment(c, t.name)})` : id((c as PgColumn).name)));
      later.push(`create unique index ${id(i.config.name ?? "")} on ${id(t.name)} (${cols.join(", ")})${i.config.where ? ` where ${fragment(i.config.where, t.name)}` : ""};`);
    }
    for (const f of t.foreignKeys) {
      const r = f.reference();
      later.push(`alter table ${id(t.name)} add constraint ${id(f.getName())} foreign key (${r.columns.map((c) => id(c.name)).join(", ")}) references ${id(getTableConfig(r.foreignTable).name)} (${r.foreignColumns.map((c) => id(c.name)).join(", ")})${f.onDelete ? ` on delete ${f.onDelete}` : ""}${f.onUpdate ? ` on update ${f.onUpdate}` : ""};`);
    }
    const key = metaOf(name).key.map((p) => columnsOf(name)[p]!.name);
    later.push(`create trigger zz_touched after insert or update or delete on ${id(t.name)} for each row execute function test_touched(${lit(name)}, ${key.map(lit).join(", ")});`);
  }
  return `
    create table _touched (n bigint generated always as identity, tbl text, key jsonb);
    create function test_touched() returns trigger language plpgsql as $f$
    declare r jsonb; k jsonb; i int;
    begin
      if tg_op <> 'INSERT' then
        r := to_jsonb(old); k := '{}';
        for i in 1 .. tg_nargs - 1 loop k := k || jsonb_build_object(tg_argv[i], r -> tg_argv[i]); end loop;
        insert into _touched (tbl, key) values (tg_argv[0], k);
      end if;
      if tg_op <> 'DELETE' then
        r := to_jsonb(new); k := '{}';
        for i in 1 .. tg_nargs - 1 loop k := k || jsonb_build_object(tg_argv[i], r -> tg_argv[i]); end loop;
        insert into _touched (tbl, key) values (tg_argv[0], k);
      end if;
      return null;
    end $f$;
    ${make.join("\n")}
    ${later.join("\n")}`;
}

// Parameters as the pg driver sends them: text the server reads as the parameter's type.
function param(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return `{${v.map((x) => (Array.isArray(x) ? param(x) : x === null || x === undefined ? "NULL" : `"${String(x instanceof Date || typeof x === "object" ? param(x) : x).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)).join(",")}}`;
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
const asText = Object.fromEntries(Object.values(types).filter((n) => typeof n === "number").map((oid) => [String(oid), (v: unknown) => v as string]));
// Results as the pg driver gives them: bigint and numeric as text.
const PARSERS = { [types.INT8]: (v: string) => v, [types.NUMERIC]: (v: string) => v };

// The empty copy (its tables made) is kept in the temp folder, named after its definition: making it takes seconds and
// every test file is a process of its own.
async function fresh(): Promise<PGlite> {
  const sql = ddl();
  const file = path.join(tmpdir(), `plania-test-pg-${createHash("sha1").update(`${process.versions.node}|${sql}`).digest("hex").slice(0, 12)}.tar`);
  const options = { parsers: PARSERS, serializers: asText };
  if (!existsSync(file)) {
    const pg = await PGlite.create(options);
    await pg.exec(sql);
    const dump = Buffer.from(await (await pg.dumpDataDir("none")).arrayBuffer());
    await pg.close();
    // Written whole under another name first: several test files start at once.
    const mine = `${file}.${process.pid}`;
    writeFileSync(mine, dump);
    try {
      renameSync(mine, file);
    } catch {
      rmSync(mine, { force: true });
    }
    return PGlite.create({ ...options, loadDataDir: new Blob([dump]) });
  }
  return PGlite.create({ ...options, loadDataDir: new Blob([readFileSync(file)]) });
}

export async function openBridge(store: () => Store): Promise<TestPg & { close(): Promise<void> }> {
  const pg = await fresh();
  let pending: Change[] = [];
  const off = store().onCommit((c) => pending.push(...c.changes));
  await store().read(async (r) => {
    for (const table of tableNames()) for (const row of await r.find(table)) pending.push({ table, op: "put", key: Object.fromEntries(metaOf(table).key.map((k) => [k, (row as AnyRow)[k]])), row: row as AnyRow });
  });

  const nameOf = (table: TableName) => id(getTableConfig(tableOf(table)).name);
  const where = (table: TableName) => metaOf(table).key.map((p, i) => `${id(columnsOf(table)[p]!.name)} = $${i + 1}`).join(" and ");
  const driver = (c: PgColumn, v: unknown) => (v === null || v === undefined ? null : param(c.getSQLType() === "jsonb" || c.getSQLType() === "json" ? JSON.stringify(v) : Array.isArray(v) || v instanceof Date ? v : c.mapToDriverValue(v)));

  // The store's commits, applied to the copy without its rules: they were the store's to check.
  async function level(): Promise<void> {
    if (!pending.length) return;
    const last = new Map<string, Change>();
    for (const ch of pending) last.set(`${ch.table}:${JSON.stringify(Object.values(ch.key).map(String))}`, ch);
    pending = [];
    await pg.exec("begin; set local session_replication_role = replica;");
    try {
      const keyed = (ch: Change) => metaOf(ch.table).key.map((p) => driver(columnsOf(ch.table)[p]!, ch.key[p]));
      for (const ch of last.values()) await pg.query(`delete from ${nameOf(ch.table)} where ${where(ch.table)}`, keyed(ch));
      for (const ch of last.values()) {
        if (ch.op === "delete") continue;
        const cols = Object.entries(columnsOf(ch.table));
        await pg.query(
          `insert into ${nameOf(ch.table)} (${cols.map(([, c]) => id(c.name)).join(", ")}) overriding system value values (${cols.map((_c, i) => `$${i + 1}`).join(", ")})`,
          cols.map(([p, c]) => driver(c, ch.row![p])),
        );
      }
      for (const table of new Set([...last.values()].map((ch) => ch.table))) {
        for (const p of metaOf(table).numbered) {
          const col = columnsOf(table)[p]!.name;
          const seq = `pg_get_serial_sequence(${lit(nameOf(table))}, ${lit(col)})`;
          await pg.exec(`select setval(${seq}, greatest((select coalesce(max(${id(col)}), 0) from ${nameOf(table)}), coalesce(pg_sequence_last_value(${seq}::regclass), 0), 1), coalesce(pg_sequence_last_value(${seq}::regclass), (select max(${id(col)}) from ${nameOf(table)})) is not null)`);
        }
      }
      await pg.exec("commit");
    } catch (e) {
      await pg.exec("rollback");
      throw e;
    }
  }

  async function run(text: string, values: unknown[] | undefined, rowMode: "object" | "array" = "object"): Promise<PgResult> {
    if (!values?.length && /;\s*\S/.test(text.replace(/'(?:[^']|'')*'/g, "''"))) {
      const all = await pg.exec(text);
      const r = all.at(-1);
      return { rows: r?.rows ?? [], rowCount: r?.affectedRows || (r?.rows.length ?? 0) };
    }
    const r = await pg.query<any>(text, (values ?? []).map(param), { rowMode });
    return { rows: r.rows, rowCount: r.affectedRows || r.rows.length };
  }

  async function copyBack(uow: UnitOfWork): Promise<void> {
    const touched = (await pg.query<{ tbl: TableName; key: AnyRow }>("select tbl, key from _touched group by tbl, key order by min(n)")).rows;
    const puts: { table: TableName; key: AnyRow; row: AnyRow }[] = [];
    for (const { tbl: table, key } of touched) {
      const cols = columnsOf(table);
      const js = (c: PgColumn, v: unknown) => (v === null || v === undefined ? null : c.mapFromDriverValue(v));
      const k = Object.fromEntries(metaOf(table).key.map((p) => [p, js(cols[p]!, key[cols[p]!.name])]));
      const row = (await pg.query<AnyRow>(`select * from ${nameOf(table)} where ${where(table)}`, metaOf(table).key.map((p) => driver(cols[p]!, k[p])))).rows[0];
      if (!row) await uow.delete(table, k as never);
      else puts.push({ table, key: k, row: Object.fromEntries(Object.entries(cols).map(([p, c]) => [p, js(c, row[c.name])])) });
    }
    for (const { table, key, row } of puts) {
      if (await uow.get(table, key as never)) await uow.update(table, key as never, row as never);
      else await uow.insert(table, row as never);
    }
  }

  // One statement at a time: there is one connection.
  let chain: Promise<unknown> = Promise.resolve();
  const alone = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  const statement = (text: string, values: unknown[] | undefined, rowMode?: "array"): Promise<PgResult> => {
    if (/^\s*(begin|commit|rollback|start\s+transaction|listen|notify)\b/i.test(text)) throw new Error("test SQL: transactions are the store's; use fix() on the store instead");
    const writes = /\b(insert|update|delete|truncate|merge)\b/i.test(text.replace(/'(?:[^']|'')*'/g, "''"));
    if (!writes) return alone(async () => (await level(), run(text, values, rowMode)));
    return store().write("", {}, (uow) =>
      alone(async () => {
        await level();
        await pg.exec("begin");
        try {
          const out = await run(text, values, rowMode);
          await copyBack(uow);
          return out;
        } finally {
          await pg.exec("rollback");
        }
      }),
    );
  };

  return {
    query: (sql, given) => (typeof sql === "string" ? statement(sql, given) : statement(sql.text, sql.values ?? given)),
    drizzle: drizzle(async (sql, params) => ({ rows: (await statement(sql, params, "array")).rows }), { schema }),
    close: async () => {
      off();
      await alone(() => pg.close());
    },
  };
}
