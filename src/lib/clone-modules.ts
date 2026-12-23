// PLA-I73-4: a fresh copy of the app (a Taller worktree, a photo copy) gets its node_modules as a copy-on-write clone
// of a checkout with the same lockfile instead of a fresh install. On APFS (`cp -c`) the clone is near instant and
// takes almost no disk until a file changes; the guided-test Mac had 555 MB of modules per copy and a 91 % full disk.
// Elsewhere, or when the lockfiles differ, it does nothing and the caller installs as before.
// PLA-I74-6: and only when the checkout's modules were installed by the tool its lockfile names (npm for
// package-lock.json, pnpm for pnpm-lock.yaml, yarn for yarn.lock): the tool and the lockfile hash must both match.
// PLA-381: a clone is not an install: the app's own install scripts (postinstall: prisma generate) never ran, and what
// they write outside node_modules was missing. After a clone they run here, with the lockfile's tool.
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { shellExec } from "../captures/run.js";

export const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"];
export type Tool = "npm" | "pnpm" | "yarn";
/** The package manager each lockfile names. */
export const LOCK_TOOL: Record<string, Tool> = { "package-lock.json": "npm", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn" };

/** PLA-I74-6: the tool that installed a folder's node_modules, from the marker each one leaves; null when unknown.
 * A pnpm-installed checkout of an npm-locked project lent its pnpm layout to the copies and a project test went flaky. */
export function installedBy(dir: string): Tool | null {
  const nm = path.join(dir, "node_modules");
  if (!existsSync(nm)) return null;
  if (existsSync(path.join(nm, ".modules.yaml")) || existsSync(path.join(nm, ".pnpm"))) return "pnpm";
  if (existsSync(path.join(nm, ".yarn-integrity")) || existsSync(path.join(nm, ".yarn-state.yml"))) return "yarn";
  if (existsSync(path.join(nm, ".package-lock.json"))) return "npm";
  return null;
}

/** The lockfile a folder has (the first of LOCKFILES) and the tool it names; null when there is none. */
export function lockTool(dir: string): { lockfile: string; tool: Tool } | null {
  const f = LOCKFILES.find((x) => existsSync(path.join(dir, x)));
  return f ? { lockfile: f, tool: LOCK_TOOL[f]! } : null;
}
const SCRIPT_TIMEOUT_MS = 5 * 60_000;
type Exec = (cmd: string, opts: { cwd: string; timeoutMs: number }) => Promise<{ code: number | null; stdout: string; stderr: string }>;

/** The lockfile both folders have, when its bytes are the same; null otherwise. */
export function sameLockfile(from: string, to: string): string | null {
  for (const f of LOCKFILES) {
    const a = path.join(from, f);
    const b = path.join(to, f);
    if (existsSync(a) || existsSync(b)) {
      if (!existsSync(a) || !existsSync(b)) return null;
      return readFileSync(a).equals(readFileSync(b)) ? f : null;
    }
  }
  return null;
}

const readIf = (file: string): string => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** PLA-381: the root project's own scripts a plain install runs, in order, as [name, body]; the ones package.json has.
 * npm ci: preinstall, install, postinstall, prepublish, preprepare, prepare, postprepare (yarn 1 runs these too).
 * pnpm install: the same without prepublish. Yarn 2 and later: only the first three. None where the project's own
 * config turns install scripts off. */
export function installScripts(dir: string, tool: Tool | null = lockTool(dir)?.tool ?? null): [string, string][] {
  if (!tool) return [];
  let scripts: Record<string, unknown> | undefined;
  try {
    scripts = (JSON.parse(readIf(path.join(dir, "package.json"))) as { scripts?: Record<string, unknown> } | null)?.scripts;
  } catch {
    return [];
  }
  if (!scripts || typeof scripts !== "object") return [];
  if (tool !== "yarn" && /^\s*ignore-scripts\s*=\s*"?true/m.test(readIf(path.join(dir, ".npmrc")))) return [];
  if (tool === "pnpm" && /^ignoreScripts:\s*true/m.test(readIf(path.join(dir, "pnpm-workspace.yaml")))) return [];
  const names = ["preinstall", "install", "postinstall"];
  if (tool !== "pnpm" && !yarnModern(dir, tool)) names.push("prepublish");
  if (!yarnModern(dir, tool)) names.push("preprepare", "prepare", "postprepare");
  return names.flatMap((n): [string, string][] => (typeof scripts[n] === "string" && scripts[n] ? [[n, scripts[n]]] : []));
}

const yarnModern = (dir: string, tool: Tool): boolean => tool === "yarn" && (existsSync(path.join(dir, ".yarnrc.yml")) || /^__metadata:/m.test(readIf(path.join(dir, "yarn.lock"))));

/** The commands that run those scripts, each script once. `npm rebuild` leaves prepare out and `pnpm rebuild` runs none
 * of the root's, so each is run by name. npm, pnpm and yarn 1 run a script's own pre and post with it (pnpm before 9
 * only when told), so those are not named again; Yarn 2 and later never do. */
export function installScriptCommands(dir: string): string[] {
  const tool = lockTool(dir)?.tool;
  if (!tool) return [];
  const names = installScripts(dir, tool).map(([n]) => n);
  const run = tool === "pnpm" ? "pnpm --config.enable-pre-post-scripts=true run" : `${tool} run`;
  const withMain = (n: string) => !yarnModern(dir, tool) && names.some((m) => n === `pre${m}` || n === `post${m}`);
  return names.filter((n) => !withMain(n)).map((n) => `${run} ${n}`);
}

/** Clones the checkout's modules and runs the app's install scripts. False: the folder has no modules, install them.
 * The scripts are the app's code: run must give them the app's environment, never the server's (shellExec's default). */
export async function cloneModules(from: string, to: string, run: Exec = shellExec, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (platform !== "darwin") return false;
  const src = path.join(from, "node_modules");
  if (!existsSync(src) || path.resolve(from) === path.resolve(to)) return false;
  const lock = sameLockfile(from, to);
  if (!lock) return false;
  // PLA-I74-6: only modules the lockfile's own tool installed are lent; anything else installs fresh.
  if (installedBy(from) !== LOCK_TOOL[lock]) return false;
  const dst = path.join(to, "node_modules");
  if (existsSync(dst)) rmSync(dst, { recursive: true, force: true });
  const q = (p: string) => `'${p.replaceAll("'", `'\\''`)}'`;
  const r = await run(`cp -c -R ${q(src)} ${q(dst)}`, { cwd: to, timeoutMs: 120_000 }).catch(() => ({ code: 1, stdout: "", stderr: "" }));
  if (r.code !== 0) {
    rmSync(dst, { recursive: true, force: true });
    return false;
  }
  for (const cmd of installScriptCommands(to)) {
    const s = await run(cmd, { cwd: to, timeoutMs: SCRIPT_TIMEOUT_MS }).catch(() => ({ code: 1, stdout: "", stderr: "" }));
    if (s.code === 0) continue;
    console.log(`[clone] ${to}: ${cmd} failed (exit ${s.code}) on cloned modules; they are dropped for a normal install`);
    rmSync(dst, { recursive: true, force: true });
    return false;
  }
  return true;
}
