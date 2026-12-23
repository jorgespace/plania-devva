// PLA-I108-2: what the app's own server or build writes into the builder's folder while Plania runs it. A look starts
// the product's dev server inside the builder's worktree, and some frameworks rewrite tracked files when they start or
// build (Next.js 16.5 rewrites AGENTS.md). Plania already puts such files back in its own copies (PLA-309); in the
// builder's folder one rewritten file made the delivery read as dirty, so the QA lane refused to reuse the delivery's
// checks and ran the whole list again.
//
// Two pieces:
//   appWindow   runs something of Plania's (the app's start, a photo pass, the check list) and afterwards puts back
//               every tracked file that was untouched before it and changed during it. A file that appeared (untracked)
//               goes to the worktree's local exclude file. What the app wrote is remembered by content.
//               PLA-346: in a look's window (removeNew) a file that appeared is removed instead, so it can never be
//               committed (a framework's generated AGENTS.md was); its content is kept like a put-back file's.
//   settleTree  the clean test. A changed file whose content is exactly what the app wrote before (it rewrote it again
//               outside a window, for example on a recompile) is put back; everything else is the builder's own edit
//               and still counts as dirty.
// Nothing here ever touches a file that was already changed when the window opened: that is the builder's work. Before a
// file is put back its content is kept under the worktree's git folder, so nothing is lost if the guess was wrong.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { GitFn } from "../runner/worktree.js";

const KNOWN_FILE = "plania-app-wrote.json";
const KEEP_DIR = "plania-app-wrote";
const MAX_HASHES = 8;

type Entry = { xy: string; hash: string };
type Known = Record<string, string[]>;
const memory = new Map<string, Known>();

/** Tests: forget what was learned in this process.
 * @internal */
export function resetAppWrote(): void {
  memory.clear();
}

function hashOf(wt: string, rel: string): string {
  try {
    const file = path.join(wt, rel);
    if (!existsSync(file)) return "gone";
    if (statSync(file).isDirectory()) return "dir";
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return "unreadable";
  }
}

/** One line of `git status --porcelain`: its two status letters and its path (the new one for a rename). */
function parseLine(line: string): { xy: string; path: string } | null {
  if (line.length < 4) return null;
  const xy = line.slice(0, 2);
  let p = line.slice(3);
  const arrow = p.indexOf(" -> ");
  if (arrow >= 0) p = p.slice(arrow + 4);
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  return p ? { xy, path: p } : null;
}

async function snapshot(git: GitFn, wt: string): Promise<Map<string, Entry> | null> {
  const r = await git(["status", "--porcelain"], wt).catch(() => null);
  if (!r || r.code !== 0) return null;
  const out = new Map<string, Entry>();
  for (const line of r.stdout.split("\n")) {
    const l = parseLine(line.replace(/\r$/, ""));
    if (l) out.set(l.path, { xy: l.xy, hash: hashOf(wt, l.path) });
  }
  return out;
}

async function gitPath(git: GitFn, wt: string, name: string): Promise<string | null> {
  const r = await git(["rev-parse", "--git-path", name], wt).catch(() => null);
  const at = r && r.code === 0 ? r.stdout.trim() : "";
  return at ? path.resolve(wt, at) : null;
}

async function readKnown(git: GitFn, wt: string): Promise<Known> {
  const mem = memory.get(wt) ?? {};
  const file = await gitPath(git, wt, KNOWN_FILE);
  if (!file || !existsSync(file)) return mem;
  try {
    const disk = JSON.parse(readFileSync(file, "utf8")) as Known;
    const out: Known = { ...disk };
    for (const [k, v] of Object.entries(mem)) out[k] = [...new Set([...(out[k] ?? []), ...v])];
    return out;
  } catch {
    return mem;
  }
}

async function remember(git: GitFn, wt: string, wrote: { path: string; hash: string }[]): Promise<void> {
  if (!wrote.length) return;
  const known = await readKnown(git, wt);
  for (const w of wrote) known[w.path] = [...new Set([w.hash, ...(known[w.path] ?? [])])].slice(0, MAX_HASHES);
  memory.set(wt, known);
  const file = await gitPath(git, wt, KNOWN_FILE);
  if (!file) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(known));
  } catch {
    // memory still has it for this server's life
  }
}

/** The content about to be replaced, kept inside the worktree's git folder (never in the repo's tree). */
async function keep(git: GitFn, wt: string, rel: string, hash: string): Promise<void> {
  try {
    const from = path.join(wt, rel);
    if (!existsSync(from) || !statSync(from).isFile()) return;
    const dir = await gitPath(git, wt, KEEP_DIR);
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${hash.slice(0, 16)}-${path.basename(rel)}`), readFileSync(from));
  } catch {
    // best effort
  }
}

async function putBack(git: GitFn, wt: string, rel: string, hash: string): Promise<boolean> {
  await keep(git, wt, rel, hash);
  const r = await git(["checkout", "--", rel], wt).catch(() => null);
  return !!r && r.code === 0;
}

async function exclude(git: GitFn, wt: string, rel: string): Promise<boolean> {
  try {
    const file = await gitPath(git, wt, "info/exclude");
    if (!file) return false;
    const line = `/${rel}`;
    const have = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (have.split(/\r?\n/).includes(line)) return true;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${have && !have.endsWith("\n") ? "\n" : ""}${line}\n`);
    return true;
  } catch {
    return false;
  }
}

/** PLA-346: removes an untracked file that appeared during a look (never a folder), keeping its content first. */
async function removeNew(git: GitFn, wt: string, rel: string, hash: string): Promise<boolean> {
  try {
    const file = path.join(wt, rel);
    if (!statSync(file).isFile()) return false;
    await keep(git, wt, rel, hash);
    rmSync(file);
    return true;
  } catch {
    return false;
  }
}

/** Runs `fn` (Plania running the app in `wt`) and puts back what the app wrote meanwhile. `onWrote` hears the files,
 * also when `fn` throws. A worktree whose status cannot be read is left alone. */
export async function appWindow<T>(git: GitFn, wt: string, fn: () => Promise<T>, onWrote?: (files: string[]) => void, opts: { removeNew?: boolean } = {}): Promise<T> {
  const before = await snapshot(git, wt);
  try {
    return await fn();
  } finally {
    if (before) {
      const files = await restoreSince(git, wt, before, opts).catch(() => []);
      if (files.length) onWrote?.(files);
    }
  }
}

async function restoreSince(git: GitFn, wt: string, before: Map<string, Entry>, opts: { removeNew?: boolean } = {}): Promise<string[]> {
  const after = await snapshot(git, wt);
  if (!after) return [];
  const wrote: { path: string; hash: string }[] = [];
  for (const [rel, now] of after) {
    // Already changed when the window opened: the builder's own edit, whatever happened to it since.
    if (before.has(rel)) continue;
    if (now.xy === "??") {
      if (opts.removeNew && !rel.endsWith("/") && (await removeNew(git, wt, rel, now.hash))) wrote.push({ path: rel, hash: now.hash });
      else if (await exclude(git, wt, rel.replace(/\/$/, ""))) wrote.push({ path: rel, hash: now.hash });
    } else if (await putBack(git, wt, rel, now.hash)) wrote.push({ path: rel, hash: now.hash });
  }
  await remember(git, wt, wrote);
  return wrote.map((w) => w.path);
}

export type TreeState = {
  /** Nothing uncommitted is left (false too when git's status could not be read). */
  clean: boolean;
  /** The paths still changed: the builder's own. */
  dirty: string[];
  /** Files the app had rewritten again, put back by this call. */
  restored: string[];
};

/** The clean test for a builder's folder: `git status`, minus what the app's own server or build is known to write. */
export async function settleTree(git: GitFn, wt: string): Promise<TreeState> {
  const r = await git(["status", "--porcelain"], wt).catch(() => null);
  if (!r || r.code !== 0) return { clean: false, dirty: [], restored: [] };
  const lines = r.stdout.split("\n").map((l) => parseLine(l.replace(/\r$/, ""))).filter((l): l is { xy: string; path: string } => !!l);
  if (!lines.length) return { clean: true, dirty: [], restored: [] };
  const known = await readKnown(git, wt);
  const dirty: string[] = [];
  const restored: string[] = [];
  for (const l of lines) {
    const hashes = known[l.path];
    const hash = hashes ? hashOf(wt, l.path) : "";
    if (hashes?.includes(hash) && l.xy !== "??" && (await putBack(git, wt, l.path, hash))) restored.push(l.path);
    else if (hashes?.includes(hash) && l.xy === "??" && (await exclude(git, wt, l.path.replace(/\/$/, "")))) restored.push(l.path);
    else dirty.push(l.path);
  }
  return { clean: dirty.length === 0, dirty, restored };
}
