// PLA-I29-4: one worktree per ticket, outside every repo, cut from origin/sandbox.
// Never `claude -w`: it writes into <repo>/.claude/worktrees, which breaks the no-repo rule.
// PLA-I29-5: the runner refuses main as the branch and any base other than sandbox.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { PROTECTED_BRANCHES } from "./deny.js";
import { defaultFolders } from "../folders.js"; // PLA-I2-3: neutral defaults, asked at first start
import { DEFAULT_START_BRANCH } from "./start-branch.js";

// PLA-I2-5: the default start branch. A project's own is startBranchOf(project.settings) (./start-branch.ts); the
// functions below take it as `base`/`allowed` and fall back to this.
export const ALLOWED_BASE = DEFAULT_START_BRANCH;
// PLA-I2-7: one list, shared with the deny rules (deny.ts).
const PROTECTED = new Set<string>(PROTECTED_BRANCHES);

export type GitResult = { code: number; stdout: string; stderr: string };
export type GitFn = (args: string[], cwd: string) => Promise<GitResult>;

export const defaultGit: GitFn = (args, cwd) =>
  new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 120_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

export const expandHome = (p: string): string => p.replace(/^~(?=$|\/)/, homedir());

export const worktreeRoot = (env: NodeJS.ProcessEnv = process.env): string =>
  path.resolve(expandHome(env.PLANIA_WORKTREES_ROOT || defaultFolders().worktrees));

export const projectsRoot = (env: NodeJS.ProcessEnv = process.env): string =>
  path.resolve(expandHome(env.PLANIA_PROJECTS_ROOT || defaultFolders().projects));

export const repoPathOf = (slug: string, settings: { local?: { repo_path?: string } } | null, env: NodeJS.ProcessEnv = process.env): string =>
  path.resolve(expandHome(settings?.local?.repo_path || path.join(projectsRoot(env), slug)));

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** PLA-I70-6: the neutral default for work branches; a project's Camino pattern («Ramas de trabajo») replaces it. */
export const DEFAULT_WORK_PATTERN = "plania/<clave>";
/** The work branch for a ticket: the pattern with <clave> replaced by the lower-cased key. A pattern with no <clave>, or one that
 * would not be a safe branch name, falls back to the default. */
export function branchFor(key: string, pattern: string | null | undefined = DEFAULT_WORK_PATTERN): string {
  const k = key.toLowerCase();
  const p = pattern && pattern.includes("<clave>") ? pattern : DEFAULT_WORK_PATTERN;
  const name = p.replace(/<clave>/g, k);
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/.test(name) && !name.includes("..") && !name.endsWith("/") ? name : DEFAULT_WORK_PATTERN.replace("<clave>", k);
}

export function worktreePathFor(root: string, project: string, key: string): string {
  if (!SAFE_KEY.test(project) || !SAFE_KEY.test(key)) throw new Error("unsafe worktree name");
  return path.join(root, project, key);
}

// A folder for runs with no ticket (a PO reviewing its project). Also outside every repo.
export const scratchPathFor = (root: string, project: string, agent: string): string => path.join(root, project, `_${agent}`);

export const isInside = (child: string, parent: string): boolean => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

export type BaseCheck = { ok: true } | { ok: false; summary: string };

export function checkBase(branch: string | null, base: string | null, allowed: string = ALLOWED_BASE): BaseCheck {
  const b = (branch ?? "").trim();
  const from = (base ?? allowed).trim() || allowed;
  if (b && PROTECTED.has(b.replace(/^origin\//, ""))) return { ok: false, summary: "fail: base not allowed (branch main)" };
  // PLA-I2-5: the start branch itself is never a protected one, whatever the setting says.
  if (PROTECTED.has(from) || from !== allowed) return { ok: false, summary: `fail: base not allowed (${from.slice(0, 40)})` };
  return { ok: true };
}

const isProtectedBranch = (b: string): boolean => PROTECTED.has(b.replace(/^origin\//, ""));

/**
 * PLA-213: the base a step inherits from its initiative. A protected one is the old create_task default («main»),
 * so the step starts from the project's start branch instead (null). The runner (taskBranchInfo) and the
 * initiative-base rule below both read it here.
 */
export function inheritedBase(base: string | null | undefined): string | null {
  return base && !isProtectedBranch(base) ? base : null;
}

type Roles = { model: string; published: string; integration: string | null };
const trunkOnly = (roles: Roles) => roles.model === "trunk" && roles.integration === null;

/**
 * PLA-I89-2: the bases an initiative may record. Its steps inherit it, so the runner must accept it (checkBase on
 * inheritedBase, exactly as preflight does), and open_pr must accept it as a PR base (never a protected branch, except
 * a trunk project's published branch). That leaves the project's start branch, and on a trunk project with no
 * integration branch its published branch when that is protected (the runner ignores it, the closing PR goes there).
 */
export function initiativeBases(start: string, roles: Roles): string[] {
  const out = [start];
  if (trunkOnly(roles) && isProtectedBranch(roles.published) && roles.published !== start) out.push(roles.published);
  return out;
}

/** PLA-I89-2: the base create_task gives an initiative without one: a trunk project's protected published branch
 * (what open_pr targets, as before), else the start branch every step is cut from. Always one of initiativeBases. */
export function defaultInitiativeBase(start: string, roles: Roles): string {
  return trunkOnly(roles) && isProtectedBranch(roles.published) ? roles.published : start;
}

/** PLA-I89-2: whether an initiative may record `base`: its steps would start (runner) and its PR could open (open_pr). */
export function initiativeBaseAllowed(base: string, start: string, roles: Roles): boolean {
  const runnerOk = checkBase(null, inheritedBase(base), start).ok;
  const prOk = !isProtectedBranch(base) || (trunkOnly(roles) && base.replace(/^origin\//, "") === roles.published);
  return runnerOk && prOk;
}

// moved (PLA-339): the folder already existed under another name and was moved here with everything in it.
export type WorktreeOutcome = { ok: true; path: string; branch: string; created: boolean; moved?: boolean } | { ok: false; summary: string };

// Creates (or reuses) <root>/<project>/<KEY> on its branch from origin/sandbox.
export async function ensureWorktree(
  // PLA-I99-12 (ADR 0022) at: a commit to stand on with no branch checked out (a detached copy). The QA lane of a step on
  // its initiative's one branch reads the step's last commit this way: the branch itself stays in the builder's folder.
  // PLA-339 idle: asked before a live folder that holds the wanted branch is moved to this step's place; without it
  // (or when it says no) that folder is never touched.
  // PLA-I108-12 (ADR 0024) fromLocal: cut from this machine's own `from` branch when it has one (a step's own folder
  // starts at the initiative's branch as Plania last joined it here), else from origin's as before.
  input: { repo: string; root: string; project: string; key: string; branch: string; base?: string; from?: string; fromLocal?: boolean; at?: string; idle?: (folder: string) => Promise<boolean> },
  git: GitFn = defaultGit,
): Promise<WorktreeOutcome> {
  const start = input.base ?? ALLOWED_BASE;
  const base = checkBase(input.branch, start, start);
  if (!base.ok) return base;
  let target: string;
  try {
    target = worktreePathFor(input.root, input.project, input.key);
  } catch {
    return { ok: false, summary: "fail: bad worktree name" };
  }
  if (isInside(target, input.repo)) return { ok: false, summary: "fail: worktree inside the repo" };
  if (!existsSync(input.repo)) return { ok: false, summary: "fail: no repo" };

  if (existsSync(target)) {
    const head = await git(["rev-parse", "--abbrev-ref", "HEAD"], target);
    if (head.code !== 0) return { ok: false, summary: "fail: worktree unreadable" };
    const current = head.stdout.trim();
    const check = checkBase(current, start, start);
    if (!check.ok) return check;
    return { ok: true, path: target, branch: input.at ? input.branch : current, created: false };
  }

  // The summary is a fixed reason code (start-failures.ts), whatever the branch is called.
  const fetched = await git(["fetch", "origin", start], input.repo);
  if (fetched.code !== 0) return { ok: false, summary: "fail: fetch origin/sandbox" };
  mkdirSync(path.dirname(target), { recursive: true });
  const exists = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${input.branch}`], input.repo)).code === 0;
  // PLA-I73-2: a stacked step starts from the delivered step under it, not from the start branch.
  let from = `origin/${start}`;
  if (!exists && input.from && input.from !== start) {
    const got = await git(["fetch", "origin", input.from], input.repo);
    if (got.code === 0) {
      from = `origin/${input.from}`;
      // A clone that follows one branch only has no origin/<from> after the fetch (the initiative's branch, pushed by
      // the early skeleton, was an invalid reference and the builder's run failed at «worktree add»): start from the
      // commit the fetch just read.
      if ((await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${input.from}`], input.repo)).code !== 0) {
        const read = await git(["rev-parse", "--verify", "--quiet", "FETCH_HEAD"], input.repo);
        if (read.code === 0 && read.stdout.trim()) from = read.stdout.trim();
      }
    }
  }
  if (!exists && input.fromLocal && input.from && (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${input.from}^{commit}`], input.repo)).code === 0) from = input.from;
  // PLA-I92-2: a folder that vanished while git still lists it (prunable) made `worktree add` fail at the same path,
  // and the QA lane ended with no word. That stale registration is pruned first.
  // PLA-339: git also refuses a branch that another folder has checked out («'<branch>' is already used by worktree
  // at ...»). The early skeleton is built in the idea's folder on the idea's branch, and an initiative on one branch
  // takes that branch in its own folder, so every step of it failed here; once the idea's folder vanished from disk the
  // stale registration kept the branch for good. A holder that is gone is pruned; a live one inside this project's
  // folders, with nothing running in it, is moved to this step's place (its modules and all); any other is said so.
  const listed = await git(["worktree", "list", "--porcelain"], input.repo).catch(() => null);
  const porcelain = listed?.code === 0 ? listed.stdout : "";
  let holder = input.at ? null : branchHolderOf(porcelain, input.branch);
  if (holder && samePlace(holder.path, target)) holder = null;
  const holderGone = !!holder && (holder.prunable || !existsSync(holder.path));
  if (prunableAt(porcelain, target) || holderGone) await git(["worktree", "prune"], input.repo).catch(() => null);
  if (holder && !holderGone) {
    const ours = placesOf(path.dirname(target)).some((dir) => isInside(holder.path, dir) && path.resolve(holder.path) !== dir);
    if (!ours || !(await input.idle?.(holder.path))) return { ok: false, summary: "fail: branch in another folder" };
    const moved = await git(["worktree", "move", holder.path, target], input.repo);
    if (moved.code !== 0) {
      console.log(`[runner] git worktree move ${holder.path} ${target} failed: ${firstLine(moved.stderr) || `exit ${moved.code}`}`);
      return { ok: false, summary: "fail: branch in another folder" };
    }
    const at = await git(["rev-parse", "--abbrev-ref", "HEAD"], target);
    const stands = checkBase(at.stdout.trim(), start, start);
    if (!stands.ok) return stands;
    return { ok: true, path: target, branch: input.branch, created: false, moved: true };
  }
  if (input.at) await git(["fetch", "origin", input.branch], input.repo);
  const args = input.at
    ? ["worktree", "add", "--detach", target, input.at]
    : exists
      ? ["worktree", "add", target, input.branch]
      : ["worktree", "add", "--no-track", target, "-b", input.branch, from];
  const added = await git(args, input.repo);
  if (added.code !== 0) {
    // PLA-339: git's own reason goes to the server log; the summary stays a fixed code.
    console.log(`[runner] git worktree add ${target} failed: ${firstLine(added.stderr) || `exit ${added.code}`}`);
    return { ok: false, summary: "fail: worktree add" };
  }
  const head = await git(["rev-parse", "--abbrev-ref", "HEAD"], target);
  const check = checkBase(head.stdout.trim(), start, start);
  if (!check.ok) return check;
  return { ok: true, path: target, branch: input.branch, created: true };
}

const firstLine = (text: string): string => (text.split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 300);

// git prints resolved paths (/private/var for /var on macOS, the long name on Windows): a folder as written and as resolved.
function placesOf(folder: string): string[] {
  const out = [path.resolve(folder)];
  try {
    const real = realpathSync.native(folder);
    if (real !== out[0]) out.push(real);
  } catch {
    // the folder is gone
  }
  return out;
}
const samePlace = (a: string, b: string): boolean =>
  placesOf(path.dirname(b)).some((dir) => path.join(dir, path.basename(b)) === path.resolve(a));

/** PLA-339: the worktree that has `branch` checked out, from `git worktree list --porcelain`, and whether its folder
 *  is gone (prunable). The repo's own checkout counts: it is the first block. null: no folder holds the branch. */
export function branchHolderOf(porcelain: string, branch: string): { path: string; prunable: boolean } | null {
  for (const block of porcelain.split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim());
    const at = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    if (!at || !lines.includes(`branch refs/heads/${branch}`)) continue;
    return { path: at, prunable: lines.some((l) => l === "prunable" || l.startsWith("prunable ")) };
  }
  return null;
}

/** PLA-I92-2: whether git lists `target` as a prunable worktree (its folder is gone), from `git worktree list --porcelain`.
 *  git prints resolved paths (/private/var for /var on macOS), so both spellings are compared. */
export function prunableAt(porcelain: string, target: string): boolean {
  const want = new Set([path.resolve(target)]);
  try {
    want.add(path.join(realpathSync.native(path.dirname(target)), path.basename(target)));
  } catch {
    // the parent folder is gone too
  }
  for (const block of porcelain.split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim());
    const at = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    if (at && want.has(path.resolve(at)) && lines.some((l) => l === "prunable" || l.startsWith("prunable "))) return true;
  }
  return false;
}
export async function pruneStaleAt(repo: string, target: string, git: GitFn): Promise<void> {
  const list = await git(["worktree", "list", "--porcelain"], repo).catch(() => null);
  if (list?.code === 0 && prunableAt(list.stdout, target)) await git(["worktree", "prune"], repo).catch(() => null);
}

/** PLA-309: a copy Plania keeps for itself: <root>/<project>/_<name> (_entrega, _prueba, _publicado, _ini_<key>).
 *  Nobody works in one, so changes left in it are Plania's own (the app wrote a file while Plania ran it: Next.js
 *  16.5 with experimental.agentUpgrade rewrites AGENTS.md on every `next dev`) and are discarded, never a reason to
 *  stop. An agent's worktree (<root>/<project>/<KEY>) is not one: its changes are its work. */
export function isPlaniaCopy(wt: string, root: string): boolean {
  return path.resolve(path.dirname(path.dirname(wt))) === path.resolve(root) && path.basename(wt).startsWith("_");
}

/** PLA-309: the tracked files `git status --porcelain` lists as changed. */
export function changedFiles(porcelain: string): string[] {
  return porcelain
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.length > 3)
    .map((l) => l.slice(3).replace(/^.* -> /, ""));
}

// PLA-66: a question (Preguntar) reads its own copy of the project, never the owner's checkout as it sits (that
// checkout was 27 commits behind and the PO answered about a 5-day-old app). <root>/<project>/_consulta is a detached
// worktree moved to a freshly fetched origin/sandbox before each question. Read-only runs only: it is reset by force.
export type ReadCopy = { ok: true; path: string; branch: string; commit: string; created: boolean } | { ok: false; summary: string };
export const readCopyPathFor = (root: string, project: string): string => {
  if (!SAFE_KEY.test(project)) throw new Error("unsafe worktree name");
  return path.join(root, project, "_consulta");
};
export async function ensureReadCopy(input: { repo: string; root: string; project: string; base?: string }, git: GitFn = defaultGit): Promise<ReadCopy> {
  const start = input.base ?? ALLOWED_BASE;
  if (!checkBase(null, start, start).ok) return { ok: false, summary: `fail: base not allowed (${start.slice(0, 40)})` };
  let target: string;
  try {
    target = readCopyPathFor(input.root, input.project);
  } catch {
    return { ok: false, summary: "fail: bad worktree name" };
  }
  if (isInside(target, input.repo)) return { ok: false, summary: "fail: worktree inside the repo" };
  if (!existsSync(input.repo)) return { ok: false, summary: "fail: no repo" };
  const ref = `origin/${start}`;
  const fetched = await git(["fetch", "origin", start], input.repo);
  if (fetched.code !== 0) return { ok: false, summary: "fail: fetch origin/sandbox" };
  let created = false;
  if (existsSync(target)) {
    const moved = await git(["checkout", "--detach", "--force", ref], target);
    if (moved.code !== 0) return { ok: false, summary: "fail: read copy checkout" };
  } else {
    mkdirSync(path.dirname(target), { recursive: true });
    await git(["worktree", "prune"], input.repo);
    const added = await git(["worktree", "add", "--detach", target, ref], input.repo);
    if (added.code !== 0) return { ok: false, summary: "fail: worktree add" };
    created = true;
  }
  const head = await git(["rev-parse", "--short", "HEAD"], target);
  if (head.code !== 0) return { ok: false, summary: "fail: worktree unreadable" };
  return { ok: true, path: target, branch: start, commit: head.stdout.trim(), created };
}

export async function removeWorktree(input: { repo: string; path: string }, git: GitFn = defaultGit): Promise<boolean> {
  const out = await git(["worktree", "remove", input.path], input.repo);
  return out.code === 0;
}

// PLA-I60-2: git on one repo from several runs at once. Transient lock errors are retried; `git fetch` of a repo
// runs at most once a minute per process (worktrees are cut from origin/sandbox, which a minute does not change).
const LOCK_ERR = /index\.lock|cannot lock ref|Unable to create .*\.lock|another git process/i;
const lastFetch = new Map<string, number>();
export function carefulGit(git: GitFn, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): GitFn {
  return async (args, cwd) => {
    if (args[0] === "fetch") {
      const at = lastFetch.get(cwd);
      if (at && Date.now() - at < 60_000) return { code: 0, stdout: "", stderr: "" };
    }
    let out = await git(args, cwd);
    for (const wait of [500, 2_000, 5_000]) {
      if (out.code === 0 || !LOCK_ERR.test(out.stderr)) break;
      await sleep(wait);
      out = await git(args, cwd);
    }
    if (args[0] === "fetch" && out.code === 0) lastFetch.set(cwd, Date.now());
    return out;
  };
}
export const resetGitThrottleForTests = (): void => lastFetch.clear();
