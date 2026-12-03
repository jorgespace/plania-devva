// PLA-I3-8 (El mundo): a change's world on this machine, made from the machinery Plania already has.
//
//   preview    two detached worktrees of the product's repo, made like a skill trial's copy (src/runner/trial.ts):
//              <worktrees>/<slug>/_mundo-<key>-antes at the old version (the commit the change branched from: the
//              merge base of its branch and the start branch) and _mundo-<key>-nuevo at the new one (its branch head).
//              Never the owner's checkout, never the ticket's own worktree.
//   data copy  a database of its own on the app's local Postgres, <app db>_mundo_<key>, never the app's database and
//              never one named plania. By default it is created empty, migrated with the new version's
//              settings.capture.database.migrate_command, and filled from the data template with invented people
//              (src/world/template.ts, src/world/people.ts); the app's database is not read at all. Only with
//              settings.world.real_data on (the owner's switch) is it a copy of the app's local database instead.
//   footprint  every worktree and the database are registered footprints with their teardown, the way the test copies
//              are (src/captures/prueba.ts), and released by closeWorld.
//
// Every outside call (git, the shell, the filesystem check) is injected; tests never run a real git or a real psql
// unless they mean to (test/world.test.ts).
import { existsSync, readFileSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import { envValue, pgPathFor, syncEnvFile } from "../captures/prueba.js";
import { ENV_FILES } from "../maquinas/env.js";
import { registerFootprint, releaseFootprint } from "../mcp/footprint.js";
import { ToolError } from "../mcp/errors.js";
import { findProject, requireTask } from "../mcp/queries.js";
import type { Ctx } from "../mcp/tx.js";
import { startBranchOf } from "../runner/start-branch.js";
import { addTrialCopy, changeRefs } from "../runner/trial.js";
import { defaultGit, repoPathOf, worktreeRoot, type GitFn } from "../runner/worktree.js";
import { realDataOn, worldOn, WORLD_PEOPLE_DEFAULT } from "./settings.js";
import { DEFAULT_TEMPLATE, fillTemplate } from "./template.js";

export type WorldDeps = { git?: GitFn; exec?: Exec; exists?: (p: string) => boolean; env?: NodeJS.ProcessEnv; pgPath?: (url: string) => Promise<string>; footprints?: boolean };
let deps: WorldDeps = {};
/** Tests inject git, the shell and the rest; null puts the real ones back. */
export const setWorldDeps = (d: WorldDeps | null): void => {
  deps = d ?? {};
};

const sys = (tool: string): Ctx => ({ actor: { agent: "plania", session_id: "plania-world", machine: hostname() }, system: true, tool });
const gitOf = () => deps.git ?? defaultGit;
const exists = (p: string) => (deps.exists ?? existsSync)(p);

/** The change's branch, as the ticket knows it. */
const branchOf = (t: Task): string | null => t.branch?.trim() || t.workspace?.branch?.trim() || null;

/** The change's two versions: old, the commit it branched from; new, the head of its branch. Null when unreadable. */
export async function changeVersions(p: Project, t: Task): Promise<{ old: string; new: string } | null> {
  const branch = branchOf(t);
  if (!branch) return null;
  const repo = repoPathOf(p.slug, p.settings, deps.env);
  if (!exists(repo)) return null;
  const refs = await changeRefs(gitOf(), repo, branch, startBranchOf(p.settings)).catch(() => null);
  return refs ? { old: refs.base, new: refs.ref } : null;
}

const keySlug = (key: string) => key.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

export function previewPaths(root: string, slug: string, key: string): { antes: string; nuevo: string } {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(slug) || !/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/.test(key)) throw new Error("unsafe worktree name");
  return { antes: path.join(root, slug, `_mundo-${key}-antes`), nuevo: path.join(root, slug, `_mundo-${key}-nuevo`) };
}

/** The data copy's address: the app's local database URL with its name + _mundo_<key>. Null for anything that is not a
 * local Postgres database, and for the name plania (never touched), as the app's or as the copy's. */
export function worldDatabaseUrl(base: string, key: string): { url: string; name: string; admin: string; host: string; port: string } | null {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return null;
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return null;
  if (!["localhost", "127.0.0.1", "::1", "[::1]", ""].includes(u.hostname)) return null;
  const app = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!/^[A-Za-z0-9_]{1,40}$/.test(app) || app.toLowerCase() === "plania") return null;
  const name = `${app}_mundo_${keySlug(key)}`.slice(0, 63).toLowerCase();
  if (name === "plania" || !/^[a-z0-9_]+$/.test(name)) return null;
  const copy = new URL(u.toString());
  copy.pathname = `/${name}`;
  const admin = new URL(u.toString());
  admin.pathname = "/postgres";
  return { url: copy.toString(), name, admin: admin.toString(), host: u.hostname || "localhost", port: u.port || "5432" };
}

// A variable in a command line, as the platform's shell reads it (cmd.exe on Windows, sh elsewhere). The values stay in
// the environment, never on a command line.
const ref = (name: string, platform: NodeJS.Platform = process.platform) => (platform === "win32" ? `"%${name}%"` : `"$${name}"`);

export type WorldRead = {
  key: string;
  versions: { old: string; new: string };
  preview: { antes: string; nuevo: string };
  data: { database: string; real_data: boolean; people: number; env: Record<string, string> } | null;
  warnings: string[];
};

const unavailable = (reason: string, hint: string, extra: Record<string, unknown> = {}) => new ToolError("WORLD_UNAVAILABLE", { reason, hint, ...extra });

/** open_world: the change's preview (old and new) and its data copy. Remade from scratch each time. */
export async function openWorld(db: Db, input: { project: string; key: string }): Promise<WorldRead> {
  const p = await findProject(db, input.project);
  if (!worldOn(p.settings)) throw new ToolError("WORLD_OFF", { project: p.slug });
  const t = await requireTask(db, p.id, input.key);
  const branch = branchOf(t);
  if (!branch) throw unavailable("no_branch", "the ticket has no branch yet: the world is made once its work has one");
  const env = deps.env ?? process.env;
  const repo = repoPathOf(p.slug, p.settings, env);
  if (!exists(repo)) throw unavailable("no_repo", "the product's repository is not on this machine", { repo });
  const versions = await changeVersions(p, t);
  if (!versions) throw unavailable("versions_unknown", "the ticket's branch or the start branch could not be read");
  const git = gitOf();
  const paths = previewPaths(worktreeRoot(env), p.slug, t.key);
  const made: string[] = [];
  const undo = async () => {
    for (const wt of made) await git(["worktree", "remove", "--force", wt], repo).catch(() => null);
  };
  for (const [wt, commit] of [
    [paths.antes, versions.old],
    [paths.nuevo, versions.new],
  ] as const) {
    const added = await addTrialCopy({ repo, target: wt, base: commit }, git);
    if (!added.ok) {
      await undo();
      throw unavailable("no_preview", "a preview worktree could not be made", { at: commit });
    }
    made.push(wt);
  }
  const warnings: string[] = [];
  const footprints = deps.footprints !== false;
  if (footprints) {
    for (const [wt, which] of [
      [paths.antes, "old"],
      [paths.nuevo, "new"],
    ] as const) {
      await registerFootprint(
        db,
        { project: p.slug, kind: "worktree", locator: wt, purpose: `World preview of ${t.key} at the ${which} version`, teardown: `git -C ${repo} worktree remove --force ${wt}`, task_key: t.key },
        sys("world.preview"),
      ).catch(() => warnings.push(`footprint not registered: ${wt}`));
    }
  }
  let data: WorldRead["data"] = null;
  const cfg = p.settings?.capture?.database;
  if (!cfg) warnings.push("no data copy: settings.capture.database names no database for this app");
  else {
    try {
      data = await makeDataCopy(db, p, t, repo, paths.nuevo, cfg, footprints);
    } catch (e) {
      await undo();
      if (footprints) for (const wt of made) await releaseFootprint(db, { project: p.slug, kind: "worktree", locator: wt }, sys("world.preview")).catch(() => undefined);
      throw e;
    }
  }
  return { key: t.key, versions, preview: paths, data, warnings };
}

async function makeDataCopy(db: Db, p: Project, t: Task, repo: string, wt: string, cfg: { env_var: string; migrate_command: string }, footprints: boolean): Promise<NonNullable<WorldRead["data"]>> {
  const envFile = syncEnvFile(repo, wt, p.settings?.maquinas);
  const file = envFile ? path.join(wt, envFile) : null;
  const base = file && exists(file) ? envValue(readFileSync(file, "utf8"), cfg.env_var) : null;
  if (!base) throw unavailable("no_database_url", `the app's env file does not name ${cfg.env_var}`);
  const target = worldDatabaseUrl(base, t.key);
  if (!target) throw unavailable("not_local", `${cfg.env_var} is not a local Postgres database Plania may copy`);
  const exec = deps.exec ?? shellExec;
  // The server's tools are found through its admin database, so without real data the app's database is never opened.
  const pgPath = await (deps.pgPath ?? pgPathFor)(target.admin);
  const real = realDataOn(p.settings);
  const env = checkoutEnv({ PATH: pgPath, PLANIA_ADMIN_URL: target.admin, PLANIA_NEW_URL: target.url, ...(real ? { PLANIA_BASE_URL: base } : {}) });
  const drop = `psql ${ref("PLANIA_ADMIN_URL")} -X -q -c "drop database if exists ${target.name} with (force)"`;
  const fail = async (reason: string, hint: string) => {
    await exec(drop, { cwd: wt, timeoutMs: 60_000, env }).catch(() => null);
    return unavailable(reason, hint, { database: target.name });
  };
  const created = await exec(`psql ${ref("PLANIA_ADMIN_URL")} -X -q -v ON_ERROR_STOP=1 -c "drop database if exists ${target.name} with (force)" -c "create database ${target.name}"`, { cwd: wt, timeoutMs: 120_000, env });
  if (created.code !== 0) throw await fail("no_database", "the data copy's database could not be created");
  // Only with the owner's real_data switch is the app's database read: a dump of it into the copy.
  if (real) {
    const copied = await exec(`pg_dump --no-owner --no-privileges ${ref("PLANIA_BASE_URL")} | psql -X -q -v ON_ERROR_STOP=1 ${ref("PLANIA_NEW_URL")}`, { cwd: wt, timeoutMs: 300_000, env });
    if (copied.code !== 0) throw await fail("no_copy", "the app's database could not be copied");
  }
  if (footprints) {
    await registerFootprint(
      db,
      { project: p.slug, kind: "database", locator: `${target.name}@${target.host === "localhost" ? "127.0.0.1" : target.host}:${target.port}`, purpose: `World data copy of ${t.key} (${real ? "a copy of the app's data" : "invented people"})`, teardown: `dropdb --if-exists -h ${target.host} -p ${target.port} ${target.name}`, task_key: t.key },
      sys("world.data"),
    ).catch(() => undefined);
  }
  const migrated = await exec(cfg.migrate_command, { cwd: wt, timeoutMs: 300_000, env: checkoutEnv({ [cfg.env_var]: target.url }) });
  if (migrated.code !== 0) {
    if (footprints) await releaseWorldDb(db, p, target);
    throw await fail("migrate_failed", `the new version's migrations failed (${cfg.migrate_command})`);
  }
  let people = 0;
  if (!real) {
    const count = p.settings?.world?.people ?? WORLD_PEOPLE_DEFAULT;
    const filled = fillTemplate(p.settings?.world?.template ?? DEFAULT_TEMPLATE, p.settings?.world?.seed ?? t.key, count);
    if (!filled.ok) {
      if (footprints) await releaseWorldDb(db, p, target);
      throw await fail("template_invalid", filled.error);
    }
    const loaded = await exec(`psql ${ref("PLANIA_NEW_URL")} -X -q -v ON_ERROR_STOP=1 --single-transaction -f -`, { cwd: wt, stdin: filled.sql, timeoutMs: 120_000, env });
    if (loaded.code !== 0) {
      if (footprints) await releaseWorldDb(db, p, target);
      throw await fail("template_failed", "the template did not load on the migrated copy");
    }
    people = filled.people.length;
  }
  return { database: target.name, real_data: real, people, env: { [cfg.env_var]: target.url } };
}

const releaseWorldDb = (db: Db, p: Project, target: { name: string; host: string; port: string }) =>
  releaseFootprint(db, { project: p.slug, kind: "database", locator: `${target.name}@${target.host === "localhost" ? "127.0.0.1" : target.host}:${target.port}` }, sys("world.data")).catch(() => undefined);

/** close_world: the preview worktrees and the data copy go, and their footprints are released. */
export async function closeWorld(db: Db, input: { project: string; key: string }): Promise<{ key: string; removed: string[] }> {
  const p = await findProject(db, input.project);
  if (!worldOn(p.settings)) throw new ToolError("WORLD_OFF", { project: p.slug });
  const t = await requireTask(db, p.id, input.key);
  const env = deps.env ?? process.env;
  const repo = repoPathOf(p.slug, p.settings, env);
  const git = gitOf();
  const paths = previewPaths(worktreeRoot(env), p.slug, t.key);
  const removed: string[] = [];
  const footprints = deps.footprints !== false;
  // The data copy's name, read before the new version's worktree (which holds the env file) goes.
  const cfg = p.settings?.capture?.database;
  const file = cfg ? [paths.nuevo, repo].map((d) => envFileIn(d, p)).find((f): f is string => !!f) : null;
  const base = cfg && file ? envValue(readFileSync(file, "utf8"), cfg.env_var) : null;
  const target = base ? worldDatabaseUrl(base, t.key) : null;
  for (const wt of [paths.antes, paths.nuevo]) {
    if (exists(repo)) await git(["worktree", "remove", "--force", wt], repo).catch(() => null);
    if (exists(wt)) rmSync(wt, { recursive: true, force: true });
    if (footprints) await releaseFootprint(db, { project: p.slug, kind: "worktree", locator: wt }, sys("world.preview")).catch(() => undefined);
    removed.push(wt);
  }
  if (target) {
    const exec = deps.exec ?? shellExec;
    const env2 = checkoutEnv({ PATH: await (deps.pgPath ?? pgPathFor)(target.admin), PLANIA_ADMIN_URL: target.admin });
    await exec(`psql ${ref("PLANIA_ADMIN_URL")} -X -q -c "drop database if exists ${target.name} with (force)"`, { cwd: exists(repo) ? repo : process.cwd(), timeoutMs: 60_000, env: env2 }).catch(() => null);
    if (footprints) await releaseWorldDb(db, p, target);
    removed.push(target.name);
  }
  return { key: t.key, removed };
}

// The app's env file in a folder (the one Máquinas names, else the usual ones), or null.
function envFileIn(dir: string, p: Project): string | null {
  const names = p.settings?.maquinas?.env_file ? [p.settings.maquinas.env_file] : ENV_FILES;
  const hit = names.map((n) => path.join(dir, n)).find((f) => exists(f));
  return hit ?? null;
}
