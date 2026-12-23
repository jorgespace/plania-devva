// PLA-I100-3: a run's shell has the project's tools. Under launchd Plania's own PATH is the bare system one, so a
// builder's shell did not find node, npm, npx, gh or createdb: runs kept a private note with one machine's folders and
// read it in about fifty runs. The folders are looked for here, on the machine the run starts on, and nowhere written
// down: the running Node's own folder (npm and npx live beside it), the project's package manager, gh, and Postgres's
// client programs (src/lib/pg-bin.ts). The machine check (src/machine-check/) reads the same list and names what is
// missing; the runner appends the folders found to the run's PATH (src/runner/run-env.ts, toolDirs), after what PATH
// already had, so nothing a machine set up on purpose is shadowed.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { findOnPath, type Exists } from "../lib/claude-bin.js";
import { pgSearchPath, pgToolFor } from "../lib/pg-bin.js";
import { packageManagerOf } from "./build-step.js";

/** What every run's shell must find. The machine check fails each one that is missing, by name. */
export const RUN_TOOLS = ["node", "npm", "npx", "psql", "createdb"] as const;
/** Looked for too, and added when found: gh has its own item in the machine check, and pg_dump its own. */
const ALSO = ["gh", "pg_dump"] as const;
const PG_TOOLS = new Set<string>(["psql", "createdb", "pg_dump"]);

export type RunToolsDeps = {
  exists?: Exists;
  /** The running Node (process.execPath): its folder holds npm, npx and corepack's pnpm. */
  execPath?: string;
  platform?: NodeJS.Platform;
  home?: string;
  /** The Postgres server's major and its own folder, when the caller read them. */
  major?: number;
  serverBinDir?: string | null;
  /** The project's checkout: its lockfile names the package manager to look for. */
  dir?: string | null;
  /** The package manager, when the caller already read it from the checkout (runToolDirs). */
  pm?: string;
};

export type RunTools = { found: Record<string, string>; missing: string[]; dirs: string[] };

const USUAL = ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/usr/bin"];

/** The tools a run needs, where each was found, and the folders to add to its PATH (those PATH does not have yet). */
export function runTools(base: NodeJS.ProcessEnv, deps: RunToolsDeps = {}): RunTools {
  const exists = deps.exists ?? existsSync;
  const platform = deps.platform ?? process.platform;
  const execPath = deps.execPath ?? process.execPath;
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = deps.home ?? base.HOME ?? base.USERPROFILE ?? homedir();
  const onPath = (base.PATH ?? base.Path ?? "").split(p.delimiter).filter(Boolean);
  // Where a tool is looked for: what PATH has first (so a machine's own choice wins), then the usual places.
  const general = [
    ...onPath,
    p.dirname(execPath),
    ...[base.PNPM_HOME, base.NVM_BIN, base.VOLTA_HOME ? p.join(base.VOLTA_HOME, "bin") : undefined].filter((d): d is string => !!d?.trim()),
    ...(home ? [p.join(home, ".local", "bin")] : []),
    ...(platform === "win32" ? [] : USUAL),
  ];
  const psql = pgToolFor("psql", deps.major ?? 0, { env: base, exists, platform, serverBinDir: deps.serverBinDir ?? null });
  const pg = [
    ...(psql !== "psql" && exists(psql) ? [p.dirname(psql)] : []),
    ...pgSearchPath(base.PATH, { env: base, exists, platform, major: deps.major ?? 0, serverBinDir: deps.serverBinDir ?? null }).split(p.delimiter).filter(Boolean),
    ...(platform === "win32" ? [] : USUAL),
  ];
  const find = (name: string): string | null => {
    if (name === "node" && exists(execPath)) return onPathFirst("node") ?? execPath;
    return findOnPath(name, { ...base, PATH: (PG_TOOLS.has(name) ? pg : general).join(p.delimiter) }, exists, platform, { runnable: true });
  };
  const onPathFirst = (name: string) => findOnPath(name, { ...base, PATH: onPath.join(p.delimiter) }, exists, platform, { runnable: true });
  const pm = deps.pm ?? (deps.dir ? packageManagerOf(deps.dir) : "npm");
  const names = [...new Set<string>([...RUN_TOOLS, pm, ...ALSO])];
  const found: Record<string, string> = {};
  const missing: string[] = [];
  const dirs: string[] = [];
  const has = new Set(onPath);
  for (const name of names) {
    const at = find(name);
    if (!at) {
      if ((RUN_TOOLS as readonly string[]).includes(name)) missing.push(name);
      continue;
    }
    found[name] = at;
    const dir = p.dirname(at);
    if (!has.has(dir)) {
      has.add(dir);
      dirs.push(dir);
    }
  }
  return { found, missing, dirs };
}

// One look per PATH, package manager and Node for the life of the process: a run's start does not walk the disk again.
// PLA-291: keyed on the package manager the checkout's lockfile names, not on the checkout. Every ticket, sketch and
// scratch folder is a different path, so the old key missed on almost every start and each one walked PATH with
// synchronous existsSync, about 30 ms of blocked event loop per start under load, while other admitters held
// the admission lock waiting for their awaits to come back. The lockfiles are only looked for, never read whole.
const kept = new Map<string, string[]>();
const present = (file: string): string | null => (existsSync(file) ? "" : null);

/** The folders to append to a run's PATH so its shell finds the tools (empty when PATH already has them all). */
export function runToolDirs(base: NodeJS.ProcessEnv, dir: string | null = null, look: typeof runTools = runTools): string[] {
  const pm = dir ? packageManagerOf(dir, present) : "npm";
  const key = `${base.PATH ?? ""}\0${pm}\0${base.PLANIA_PG_BIN ?? ""}\0${process.execPath}`;
  let dirs = kept.get(key);
  if (!dirs) {
    dirs = look(base, { pm }).dirs;
    if (kept.size > 200) kept.clear();
    kept.set(key, dirs);
  }
  return dirs;
}
