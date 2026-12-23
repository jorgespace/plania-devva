// PLA-363: each initiative's builds and checks use a test database of their own. Every run and every final review of a
// project got the same TEST_DATABASE_URL, so an initiative that pushed its schema broke the review of another one built
// beside it (one step went back five times on a commit that passed alone). The name is the shared one plus a short hash
// of the initiative (`filmia_verify_1a2b3c4d`), the way Plania's own tests name theirs, so it is the same on every run.
//
//   ownTestUrl         one URL's own form; null when it must stay as it is
//   prepareTestDbs     the environment and the commands of one initiative, with its databases made on first use
//   dropIdleTestDbs    drops the ones whose initiative has no folder left, and releases their footprints
//
// Never another database: only a URL under one of the project's test names (run-env.ts TEST_ENV_NAME, or the ones listed
// in settings.runner.test_env), on this machine, and never the database the app itself uses. A check's command may set
// the variable itself (`export TEST_DATABASE_URL=...; npm test`), which wins over the environment, so the URL is
// rewritten there too. settings.qa.own_test_db false keeps the shared URL.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import type { Exec } from "../captures/run.js";
import type { Ctx } from "../mcp/tx.js";
import { isSelfProject } from "../self/plania-self.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { TEST_ENV_NAME, testEnvNames } from "./run-env.js";
import { repoPathOf, worktreePathFor, worktreeRoot } from "./worktree.js";

const LOCAL = ["localhost", "127.0.0.1", "::1", "[::1]"];
// Postgres cuts a name at 63 characters: 50 of the base, "_" and the hash fit.
const BASE_NAME = /^[A-Za-z0-9_]{1,50}$/;
const OWN_NAME = /^[A-Za-z0-9_]{1,50}_[0-9a-f]{8}$/;
/** The session that holds these databases' footprints: only they are ever dropped by the sweep. */
export const TEST_DB_SESSION = "runner-test-db";

type P = Pick<Project, "slug" | "settings">;
type OwnUrl = { url: string; name: string; base: string; baseUrl: string };

export const testDbName = (base: string, slug: string, initiative: string): string => `${base}_${createHash("sha256").update(`${slug}/${initiative}`).digest("hex").slice(0, 8)}`;

const databaseOf = (value: string): { url: URL; name: string; id: string } | null => {
  try {
    const url = new URL(value.trim());
    if (!/^postgres(ql)?:$/.test(url.protocol)) return null;
    const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
    const host = LOCAL.includes(url.hostname) ? "localhost" : url.hostname;
    return { url, name, id: `${host}:${url.port || "5432"}/${name}` };
  } catch {
    return null;
  }
};

/** A shared test URL as one initiative's own: only the database name changes. null: it stays as it is. */
export function ownTestUrl(value: string, slug: string, initiative: string): OwnUrl | null {
  const d = databaseOf(value);
  if (!d || !LOCAL.includes(d.url.hostname) || !BASE_NAME.test(d.name)) return null;
  const name = testDbName(d.name, slug, initiative);
  // Replaced in the text, not through URL, which would rewrite how the rest is spelled.
  const at = value.trim().replace(/^([a-z]+:\/\/[^/?#]*\/)[^?#]*/i, `$1${name}`);
  return { url: at, name, base: d.name, baseUrl: value.trim() };
}

const isTestName = (name: string, listed: ReadonlySet<string>) => TEST_ENV_NAME.test(name) || listed.has(name);

/** The databases the app itself uses: a test variable that points at one of them is left alone. */
function appDatabases(p: P, app: Map<string, string>, listed: ReadonlySet<string>): Set<string> {
  const appVar = p.settings?.capture?.database?.env_var ?? "DATABASE_URL";
  const out = new Set<string>();
  for (const [k, v] of app) {
    const d = k === appVar || k === "DATABASE_URL" || !isTestName(k, listed) ? databaseOf(v) : null;
    if (d) out.add(d.id);
  }
  return out;
}

// NAME=url inside a command, with or without quotes.
const ASSIGNED = /\b([A-Z_][A-Z0-9_]*)=(["']?)(postgres(?:ql)?:\/\/[^\s"';&|]+)\2/g;

/** What one initiative's environment and commands become. Pure; `made` collects every database they name. */
export function ownTestValues(p: P, initiative: string, app: Map<string, string>) {
  const off = p.settings?.qa?.own_test_db === false;
  const listed = new Set(testEnvNames(p.settings));
  const appIds = appDatabases(p, app, listed);
  const made = new Map<string, OwnUrl>();
  // Names that could not be made: their URLs stay shared.
  const refused = new Set<string>();
  const own = (name: string, value: string): string => {
    if (off || !isTestName(name, listed)) return value;
    const d = databaseOf(value);
    if (!d || appIds.has(d.id)) return value;
    const o = ownTestUrl(value, p.slug, initiative);
    if (!o || refused.has(o.name)) return value;
    made.set(o.name, o);
    return o.url;
  };
  return {
    env: <T extends Record<string, string>>(e: T): T => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, own(k, v)])) as T,
    command: (c: string): string => c.replace(ASSIGNED, (_m, name: string, q: string, url: string) => `${name}=${q}${own(name, url)}${q}`),
    made,
    refused,
  };
}

export type TestDbDeps = { exec?: Exec; pgPath?: (url: string) => Promise<string>; footprints?: boolean };
let deps: TestDbDeps = {};
export function setTestDbDeps(d: TestDbDeps): void {
  deps = d;
}

const ctx = (machine = hostname()): Ctx => ({ actor: { agent: "plania-runner", session_id: TEST_DB_SESSION, machine }, system: true, tool: "runner.test_db" });
const log = (line: string) => console.log(`[test-db] ${line}`);

// psql refuses a query parameter it does not know (Prisma's ?schema=), so only sslmode stays. The URLs go in the
// environment, never in the command line.
const plain = (value: string, database?: string): string => {
  const u = new URL(value);
  for (const k of Array.from(u.searchParams.keys())) if (k !== "sslmode") u.searchParams.delete(k);
  if (database) u.pathname = `/${database}`;
  return u.toString();
};
async function sh(command: string, near: string, extra: Record<string, string> = {}, timeoutMs = 60_000) {
  // Loaded when used: they read the runner's own modules.
  const [{ pgPathFor }, { checkoutEnv, shellExec }] = await Promise.all([import("../captures/prueba.js"), import("../captures/run.js")]);
  const env = checkoutEnv({ PATH: await (deps.pgPath ?? pgPathFor)(plain(near)), PLANIA_ADMIN_URL: plain(near, "postgres"), ...extra });
  return (deps.exec ?? shellExec)(command, { cwd: "/", timeoutMs, env });
}
const dropSql = (name: string) => `psql "$PLANIA_ADMIN_URL" -X -v ON_ERROR_STOP=1 -q -c 'drop database if exists ${name} with (force)'`;

// Two starts at once make it one time.
const making = new Map<string, Promise<boolean>>();
function ensure(db: Db, p: P, initiative: string, o: OwnUrl): Promise<boolean> {
  const had = making.get(o.name);
  if (had) return had;
  const job = make(db, p, initiative, o)
    .catch((e: unknown) => (log(`${o.name}: ${e instanceof Error ? e.message : String(e)}`), false))
    .finally(() => making.delete(o.name));
  making.set(o.name, job);
  return job;
}

// Made as a copy of the shared one, so the tests start from what they started from before. Where the shared one does not
// exist (the project's tests create it themselves) none is made: they create this one the same way.
async function make(db: Db, p: P, initiative: string, o: OwnUrl): Promise<boolean> {
  const there = await sh(`psql "$PLANIA_ADMIN_URL" -X -tA -c "select datname from pg_database where datname in ('${o.name}', '${o.base}')"`, o.baseUrl, {}, 30_000);
  if (there.code !== 0) return log(`${p.slug} ${initiative}: this machine's Postgres did not answer; the shared test database stays`), false;
  const names = new Set(there.stdout.split(/\s+/).filter(Boolean));
  if (!names.has(o.name) && names.has(o.base)) {
    const copied = await sh(
      `set -e; psql "$PLANIA_ADMIN_URL" -X -v ON_ERROR_STOP=1 -q -c 'create database ${o.name}'; pg_dump --no-owner --no-privileges "$PLANIA_BASE_URL" | psql -X -v ON_ERROR_STOP=1 -q "$PLANIA_NEW_URL"`,
      o.baseUrl,
      { PLANIA_BASE_URL: plain(o.baseUrl), PLANIA_NEW_URL: plain(o.url) },
      300_000,
    );
    if (copied.code !== 0) {
      // A half copy would be taken as made next time.
      await sh(dropSql(o.name), o.baseUrl);
      return log(`${p.slug} ${initiative}: ${o.name} could not be made; the shared test database stays`), false;
    }
  }
  if (deps.footprints !== false) await declare(db, p, initiative, o).catch((e: unknown) => log(`${o.name}: not registered (${e instanceof Error ? e.message : String(e)})`));
  return true;
}

async function declare(db: Db, p: P, initiative: string, o: OwnUrl): Promise<void> {
  const u = new URL(o.url);
  const port = u.port || "5432";
  const locator = `${o.name}@127.0.0.1:${port}`;
  const held = await readerOf(db).find("footprints", { kind: "database", locator, releasedAt: null });
  if (held.some((f) => f.holder?.session_id === TEST_DB_SESSION)) return;
  const { registerFootprint } = await import("../mcp/footprint.js");
  await registerFootprint(db, { project: p.slug, kind: "database", locator, purpose: `Test database of ${initiative} (copy of ${o.base})`, teardown: `dropdb --if-exists -h ${u.hostname.replace(/[[\]]/g, "")} -p ${port} ${o.name}`, task_key: initiative }, ctx());
}

/** The initiative a task belongs to (its own key when it has none): what the database is named after. */
export async function testPlaceOf(db: Db, projectId: string, key: string): Promise<string> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId, key });
  if (!t?.parentId) return key;
  const parent = await r.get("tasks", { id: t.parentId });
  return parent?.key ?? key;
}

export type OwnTests = { env: Record<string, string>; command: (c: string) => string; exec: (e: Exec) => Exec };

/**
 * One task's test environment and commands on its initiative's own databases, made when they are not there. A database
 * that cannot be made keeps its shared URL, with a line in the log: the work goes on as it did before.
 */
export async function prepareTestDbs(db: Db, p: Project, key: string | null, app: Map<string, string>, env: Record<string, string>, commands: string[] = []): Promise<OwnTests> {
  const same: OwnTests = { env, command: (c) => c, exec: (e) => e };
  // Plania's own tests already name one database per folder (test/helpers.ts).
  if (!key || p.settings?.qa?.own_test_db === false || isSelfProject(repoPathOf(p.slug, p.settings))) return same;
  const initiative = await testPlaceOf(db, p.id, key);
  const own = ownTestValues(p, initiative, app);
  own.env(env);
  for (const c of commands) own.command(c);
  for (const o of own.made.values()) if (!(await ensure(db, p, initiative, o))) own.refused.add(o.name);
  return { env: own.env(env), command: own.command, exec: (e) => (c, o) => e(own.command(c), o) };
}

/**
 * Drops the test databases of initiatives with no folder left and nothing running, and releases their footprints.
 * Called by the worktree cleanup; a database needed again later is made again.
 */
export async function dropIdleTestDbs(db: Db, opts: { root?: string; env?: NodeJS.ProcessEnv; appEnv?: (p: Project) => Map<string, string> } = {}): Promise<number> {
  const reader = readerOf(db);
  const rows = (await reader.find("footprints", { kind: "database", projectId: notNull(), releasedAt: null })).filter((f) => f.holder?.session_id === TEST_DB_SESSION);
  const projectById = new Map((await reader.find("projects", { id: [...new Set(rows.map((f) => f.projectId!))] })).map((p) => [p.id, p]));
  const { releaseFootprint } = await import("../mcp/footprint.js");
  const root = opts.root ?? worktreeRoot(opts.env ?? process.env);
  let n = 0;
  for (const r of rows) {
    const name = r.locator.split("@")[0]!;
    const project = projectById.get(r.projectId!);
    if (!project || !r.taskId || !OWN_NAME.test(name)) continue;
    const group = [...(await reader.find("tasks", { id: r.taskId })), ...(await reader.find("tasks", { parentId: r.taskId }))];
    const keys = group.flatMap((t) => (t.key ? [t.key] : []));
    const initiative = group.find((t) => t.id === r.taskId)?.key;
    if (!initiative) continue;
    const runs = await reader.find("agentRuns", { projectId: project.id, taskKey: keys });
    if (runs.some((x) => ["queued", "starting", "running"].includes(x.status) || (x.worktreePath && existsSync(x.worktreePath)))) continue;
    if (keys.some((k) => existsSync(worktreePathFor(root, project.slug, k)))) continue;
    // The server is reached through the URL it was made from, never from the footprint (it keeps no password).
    const near = await nearUrl(project, initiative, name, opts.appEnv);
    if (!near) continue;
    const gone = await sh(dropSql(name), near).catch(() => null);
    if (gone?.code !== 0) {
      log(`${name} could not be dropped; it is tried again on the next pass`);
      continue;
    }
    await releaseFootprint(db, { project: project.slug, kind: "database", locator: r.locator }, ctx(r.machine)).catch(() => undefined);
    n += 1;
  }
  return n;
}

async function nearUrl(p: Project, initiative: string, name: string, appEnv?: (p: Project) => Map<string, string>): Promise<string | null> {
  let app = new Map<string, string>();
  try {
    app = appEnv ? appEnv(p) : (await import("../maquinas/machines.js")).appEnvOf(p).env.values;
  } catch {
    // no app folder on this machine: the checks' commands may still name it
  }
  // The switch may have been turned off since: what was made is still dropped.
  const own = ownTestValues({ slug: p.slug, settings: { ...p.settings, qa: { ...p.settings?.qa, own_test_db: true } } as Project["settings"] }, initiative, app);
  own.env(Object.fromEntries(app));
  for (const v of p.settings?.qa?.verify ?? []) for (const c of [v.command, v.step_command]) if (c) own.command(c);
  return own.made.get(name)?.baseUrl ?? null;
}
