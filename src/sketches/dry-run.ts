// PLA-I86-3 (fork PLA-I3-13): the dry run «Qué va a pasar» shows for data work: on a throwaway copy of the app's database, never the
// database itself, the rows of every table are counted, the change's migrations are applied, and they are counted
// again. The copy is <db>_ensayo (entregaUrl, src/captures/prueba.ts), made from the app's database the same way the
// test copies are (create, then pg_dump into it), on a local Postgres only, and dropped when the counts are read. The
// URLs go in the commands' environment, never on a command line. The migrate command runs in the change's own worktree
// with the app's database variable pointed at the copy.
//
// Nothing here starts on its own: the owner's route asks for it (src/api/sketches.ts). A project with no copy settings
// (settings.capture.database), Plania itself, or a change with no worktree yet gets a record that says so.
// PLA-I86-3: a second guard on top of the self-project one: a source or copy database named like Plania's live one
// (liveDatabaseName(DATABASE_URL)) is refused too, so the dry run never reads or drops Plania's own data.
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { appBaseUrl, entregaUrl, pgPathFor } from "../captures/prueba.js";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import { registerFootprint, releaseFootprint } from "../mcp/footprint.js";
import { SYSTEM_ACTOR, type Ctx } from "../mcp/tx.js";
import { isSelfProject, liveDatabaseName, serverRoot } from "../self/plania-self.js";
import { repoPathOf } from "../runner/worktree.js";
import { defineWords, say } from "../words.js";

export type TableCount = { table: string; before: number | null; after: number | null };
export type DryRun =
  | { status: "done"; database: string; tables: TableCount[]; changed: number; note: string }
  | { status: "no_copy" | "no_change" | "not_local" | "failed"; database: string | null; tables: TableCount[]; changed: number; note: string; step?: string };

export type DryRunDeps = {
  exec?: Exec;
  pgPath?: (url: string) => Promise<string>;
  footprints?: boolean;
  env?: NodeJS.ProcessEnv;
};

export const DRY_RUN_WORDS = defineWords({
  es: {
    noCopy: "Este proyecto no tiene una copia de su base de datos configurada, así que no se ensayó con datos.",
    self: "Plania no ensaya sobre sus propios datos.",
    noChange: "Todavía no hay un cambio que ensayar: se ensaya cuando el cambio exista en su propia copia del código.",
    notLocal: "La base de datos de la app no está en esta máquina: el ensayo solo se hace sobre una copia local.",
    failed: (step: string) => `El ensayo no terminó (${step}). Tus datos no se tocaron: todo pasó en una copia aparte.`,
    done: (changed: number) => (changed === 0 ? "Ensayado en una copia de tus datos: ninguna tabla cambió de cantidad." : `Ensayado en una copia de tus datos: ${changed} ${changed === 1 ? "tabla cambia" : "tablas cambian"} de cantidad.`),
  },
  en: {
    noCopy: "This project has no copy of its database set up, so nothing was tried on data.",
    self: "Plania does not try changes on its own data.",
    noChange: "There is no change to try yet: it is tried once the change exists in its own copy of the code.",
    notLocal: "The app's database is not on this machine: the dry run only ever uses a local copy.",
    failed: (step: string) => `The dry run did not finish (${step}). Your data was not touched: everything happened on a separate copy.`,
    done: (changed: number) => (changed === 0 ? "Tried on a copy of your data: no table changed its row count." : `Tried on a copy of your data: ${changed} ${changed === 1 ? "table changes" : "tables change"} its row count.`),
  },
});

// Exact counts of every base table outside the system schemas, one "schema.table|count" line each.
export const COUNT_SQL =
  "select table_schema || '.' || table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') order by 1";

export function parseCounts(out: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const line of out.split(/\r?\n/)) {
    const [t, n] = line.split("|");
    if (t && n !== undefined && /^\d+$/.test(n.trim())) m.set(t.trim(), Number(n.trim()));
  }
  return m;
}

const empty = (status: Exclude<DryRun["status"], "done">, note: string, database: string | null = null, step?: string): DryRun => ({ status, database, tables: [], changed: 0, note, ...(step ? { step } : {}) });

/** The dry run of one change: its worktree (null when none exists yet) against a copy of the app's data. */
export async function dataDryRun(db: Db, project: Project, wt: string | null, deps: DryRunDeps = {}): Promise<DryRun> {
  const w = say(DRY_RUN_WORDS);
  const env = deps.env ?? process.env;
  const cfg = project.settings?.capture?.database;
  if (isSelfProject(repoPathOf(project.slug, project.settings, env), serverRoot())) return empty("no_copy", w.self);
  if (!cfg) return empty("no_copy", w.noCopy);
  const base = appBaseUrl(project);
  if (!base) return empty("no_copy", w.noCopy);
  const target = entregaUrl(base, "_ensayo");
  if (!target) return empty("not_local", w.notLocal);
  const live = liveDatabaseName(env.DATABASE_URL);
  if (live && (liveDatabaseName(base) === live || target.name === live)) return empty("no_copy", w.self);
  if (!wt || !existsSync(wt)) return empty("no_change", w.noChange, target.name);
  const exec = deps.exec ?? shellExec;
  const pgPath = await (deps.pgPath ?? pgPathFor)(base).catch(() => "");
  const pgEnv = checkoutEnv({ ...(pgPath ? { PATH: pgPath } : {}), PLANIA_BASE_URL: base, PLANIA_COPY_URL: target.url });
  const u = new URL(target.url);
  const locator = `${target.name}@${u.hostname || "127.0.0.1"}:${u.port || "5432"}`;
  const ctx: Ctx = { actor: { ...SYSTEM_ACTOR, session_id: "plania-dry-run", machine: hostname() }, system: true, tool: "sketches.dry_run" };
  const footprints = deps.footprints !== false;
  const drop = async () => {
    await exec(`psql "$PLANIA_BASE_URL" -X -q -c 'drop database if exists ${target.name} with (force)'`, { cwd: wt, timeoutMs: 60_000, env: pgEnv }).catch(() => null);
    if (footprints) await releaseFootprint(db, { project: project.slug, kind: "database", locator }, ctx).catch(() => undefined);
  };
  const made = await exec(
    `psql "$PLANIA_BASE_URL" -X -v ON_ERROR_STOP=1 -q -c 'drop database if exists ${target.name} with (force)' -c 'create database ${target.name}' && pg_dump --no-owner --no-privileges "$PLANIA_BASE_URL" | psql -X -v ON_ERROR_STOP=1 -q "$PLANIA_COPY_URL"`,
    { cwd: wt, timeoutMs: 300_000, env: pgEnv },
  ).catch(() => null);
  if (!made || made.code !== 0) {
    await drop();
    return empty("failed", w.failed("copy"), target.name, "copy");
  }
  if (footprints) await registerFootprint(db, { project: project.slug, kind: "database", locator, purpose: `Dry run copy for ${project.slug}`, teardown: `dropdb --if-exists -h ${u.hostname || "localhost"} -p ${u.port || "5432"} ${target.name}` }, ctx).catch(() => undefined);
  const count = async () => {
    const r = await exec(`psql "$PLANIA_COPY_URL" -X -tA -F '|' -c "${COUNT_SQL}"`, { cwd: wt, timeoutMs: 120_000, env: pgEnv }).catch(() => null);
    return r && r.code === 0 ? parseCounts(r.stdout) : null;
  };
  try {
    const before = await count();
    if (!before) return empty("failed", w.failed("count"), target.name, "count");
    const migrated = await exec(cfg.migrate_command, { cwd: wt, timeoutMs: 300_000, env: checkoutEnv({ [cfg.env_var]: target.url }) }).catch(() => null);
    if (!migrated || migrated.code !== 0) return empty("failed", w.failed("migrate"), target.name, "migrate");
    const after = await count();
    if (!after) return empty("failed", w.failed("count"), target.name, "count");
    const names = [...new Set([...before.keys(), ...after.keys()])].sort();
    const tables = names.map((table) => ({ table, before: before.get(table) ?? null, after: after.get(table) ?? null }));
    const changed = tables.filter((t) => t.before !== t.after).length;
    return { status: "done", database: target.name, tables, changed, note: w.done(changed) };
  } finally {
    await drop();
  }
}
