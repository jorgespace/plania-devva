// PLA-I86-10 (fork PLA-I3-15): the facts about a change that src/asking/kinds.ts classifies, and the outside calls this
// step makes (git to read a SQL file), injectable so tests never run real ones.
import type { Project, Task } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { readAt } from "../api/riesgo.js";
import { defaultGit, repoPathOf, type GitFn } from "../runner/worktree.js";
import { startBranchOf } from "../runner/start-branch.js";
import { classify, type Classification } from "./kinds.js";

export type AskingDeps = { git?: GitFn };
let deps: AskingDeps = {};
/** Tests replace git; null puts the real one back. */
export const setAskingDeps = (d: AskingDeps | null): void => {
  deps = d ?? {};
};
export const askingGit = (): GitFn => deps.git ?? defaultGit;

/** Every file a delivery touched, from the runner's task.areas_touched events; null when none were recorded. */
export async function touchedFiles(db: Q, taskId: string): Promise<string[] | null> {
  return (await touchedFilesOf(db, [taskId])).get(taskId) ?? null;
}

/** The same for many deliveries in one read of the events; a delivery none were recorded for is absent. */
export async function touchedFilesOf(db: Q, taskIds: readonly string[]): Promise<Map<string, string[]>> {
  if (!taskIds.length) return new Map();
  const sets = new Map<string, Set<string>>();
  for (const e of await readerOf(db).find("events", { type: "task.areas_touched", taskId: [...taskIds] })) {
    const files = ((e.payload as { files?: unknown }).files as string[] | undefined) ?? [];
    if (!e.taskId || !files.length) continue;
    const set = sets.get(e.taskId) ?? new Set<string>();
    for (const f of files) set.add(f);
    sets.set(e.taskId, set);
  }
  return new Map([...sets].map(([id, set]) => [id, [...set]]));
}

/**
 * A ticket's kind. With readSql, each SQL file's text is read at the tip of the ticket's branch (git show); without it
 * (counting past deliveries), a SQL file counts as unread, which is to say as deleting data.
 */
/**
 * PLA-317: the files a delivery itself changes, from git: what the branch adds over the base since they parted
 * (origin/<base>...origin/<branch>). The runner's task.areas_touched also counts files a stacked branch carried from
 * the step under it, or a merge of the base brought in; seen in a guided initiative, every step of six waited in
 * «siempre te pregunta» for the first step's migration and the second's sign-in file. Null when git cannot answer.
 */
export async function deliveryFiles(git: GitFn, repo: string, base: string, branch: string, range?: CommitRange | null): Promise<string[] | null> {
  await git(["fetch", "--quiet", "origin", base, branch], repo).catch(() => null);
  const r = await git(["diff", "--name-only", ...diffSpec(base, branch, range)], repo).catch(() => null);
  if (!r || r.code !== 0) return null;
  const files = r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
  return files.length ? files : null;
}

/**
 * PLA-I101-1: the lines the delivery adds, per file (origin/<base>...origin/<branch>, no context), so code that deletes
 * rows is found without a SQL file. Null when git cannot answer. Capped: a huge diff is read up to MAX_DIFF characters.
 */
const MAX_DIFF = 2_000_000;
export async function deliveryAdded(git: GitFn, repo: string, base: string, branch: string, range?: CommitRange | null): Promise<Map<string, string[]> | null> {
  const r = await git(["diff", "--no-color", "--unified=0", ...diffSpec(base, branch, range)], repo).catch(() => null);
  if (!r || r.code !== 0) return null;
  return addedLines(r.stdout.slice(0, MAX_DIFF));
}

/** Parses a unified diff into the added lines of each file (the new path; a deleted file has none). */
export function addedLines(diff: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let file: string | null = null;
  let header = false; // between «diff --git» and the first «@@»: «+++ » names the file, it is not an added line
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git")) {
      file = null;
      header = true;
    } else if (header && line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      file = p === "/dev/null" ? null : p.replace(/^b\//, "");
      if (file && !out.has(file)) out.set(file, []);
    } else if (line.startsWith("@@")) header = false;
    else if (!header && file && line.startsWith("+")) out.get(file)!.push(line.slice(1));
  }
  return out;
}

/** PLA-I108-6: a step's own commits on its initiative's one branch (step.commits, src/runner/one-branch.ts). */
export type CommitRange = { from: string | null; to: string };

/**
 * PLA-I108-6: on an initiative's one branch every step shares the branch, so «what the branch adds over the base» is
 * the sum of every step so far: one sign-in file in step 1 held steps 2, 3 and 4, which never touched it. With the
 * step's own range the diff is from where the step started (its `from`, or the base for the first step) to its last
 * commit. Without a range the reads are as before.
 */
const diffSpec = (base: string, branch: string, range?: CommitRange | null): string[] => (range ? (range.from ? [range.from, range.to] : [`origin/${base}...${range.to}`]) : [`origin/${base}...origin/${branch}`]);

/** touched: the files already read for many tickets at once (touchedFilesOf), so a caller in a loop reads no events here. */
export async function classifyTask(db: Q, p: Pick<Project, "slug" | "settings">, t: Task, opts: { readSql?: boolean; base?: string; range?: CommitRange | null; touched?: Map<string, string[]> } = {}): Promise<Classification> {
  const branch = t.branch ?? (t.workspace as { branch?: string } | null)?.branch ?? null;
  const repo = repoPathOf(p.slug, p.settings);
  const base = opts.base ?? startBranchOf(p.settings);
  const range = opts.range ?? null;
  const at = branch ?? (range ? base : null);
  const own = opts.readSql && at ? await deliveryFiles(askingGit(), repo, base, at, range) : null;
  const added = own && at ? await deliveryAdded(askingGit(), repo, base, at, range) : null;
  const files = own ?? (opts.touched ? (opts.touched.get(t.id) ?? null) : await touchedFiles(db, t.id));
  const texts = new Map<string, string | null>();
  if (opts.readSql && files && at) {
    // A step on one branch is read at its own last commit: a later step may have changed the file again.
    const git = askingGit();
    const atCommit = async (file: string): Promise<string | null> => {
      const r = await git(["show", `${range!.to}:${file}`], repo).catch(() => null);
      return r && r.code === 0 ? r.stdout : null;
    };
    const read = range ? atCommit : readAt(git, repo, at);
    for (const f of files.filter((x) => /\.sql$/i.test(x))) texts.set(f.replace(/\\/g, "/"), await read(f));
  }
  return classify({ workType: t.workType, cambio: t.cambio, title: t.title, scope: t.scope, files, added, sqlText: (f) => texts.get(f) ?? null });
}
