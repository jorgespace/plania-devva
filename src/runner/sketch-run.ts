// PLA-I86-3 (fork PLA-I3-13) (Tres borradores, docs/sketches.md): how a sketch run («Borrador») is built. The runner (runner.ts start)
// asks these for a sketch's workspace, prompt, rules and environment; the round itself is src/sketches/round.ts.
//
// A sketch never reaches real keys or real data, and nothing of it can land. That is enforced in how the run is built,
// not only in its prompt:
//   - workspace   its own worktree <root>/<project>/_borrador-<id> on its own local branch borrador/<key>-<n>, cut from
//                 the start branch: a fresh checkout, so no app env file is in it. The branch is never pushed.
//   - Plania      its MCP config is empty (no Plania server, no connection), and it gets no run token: it cannot open a
//                 PR, finish, claim or write to the plan.
//   - environment the run-env allow-list with no project-named variable, no test variable, no Taller database, no heavy
//                 queue; sketchEnvProblem refuses to start a run whose environment still carries any of them, or any
//                 value of the app's env file, or Plania's own variables.
//   - rules       SKETCH_DENY_RULES (deny.ts: the trial's group and «borrador»), plus run rules that keep its file tools
//                 off env files and off the owner's checkout (sketchRunRules).
//   - model       SKETCH_MODEL (motor.ts).
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { Project } from "../db/schema.js";
import { isPlaniaOwn, projectEnvNames, testEnvNames, TEST_ENV_NAME } from "./run-env.js";
import { languageLine } from "./owner-language.js";
import { kitLines, type KitWritten } from "./kit.js";
import { personalize } from "../owner.js";
import type { GitFn } from "./worktree.js";

export { sketchIdOfRun } from "./queue.js";

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const sketchPathFor = (root: string, project: string, id: string): string => {
  if (!SAFE.test(project) || !/^[0-9a-f-]{36}$/.test(id)) throw new Error("unsafe worktree name");
  return path.join(root, project, `_borrador-${id}`);
};

/** The sketch's local branch: borrador/<key>-<n>, the word «Borrador» in the name the screen shows. */
export const sketchBranchFor = (key: string, n: number): string => `borrador/${key.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}-${n}`;
export const isSketchBranch = (branch: string | null | undefined): boolean => !!branch && branch.startsWith("borrador/");

/** Its own worktree on its own new branch from origin/<start> (the start branch itself if origin has none). */
export async function addSketchCopy(input: { repo: string; target: string; branch: string; base: string }, git: GitFn): Promise<{ ok: true } | { ok: false; summary: string }> {
  if (!isSketchBranch(input.branch)) return { ok: false, summary: "fail: sketch branch" };
  if (!existsSync(input.repo)) return { ok: false, summary: "fail: no repo" };
  if (existsSync(input.target)) rmSync(input.target, { recursive: true, force: true });
  mkdirSync(path.dirname(input.target), { recursive: true });
  await git(["worktree", "prune"], input.repo).catch(() => null);
  const fetched = await git(["fetch", "origin", input.base], input.repo).catch(() => null);
  const from = fetched && fetched.code === 0 ? `origin/${input.base}` : input.base;
  // A branch left by an earlier attempt of the same sketch is replaced: a sketch starts clean.
  await git(["branch", "-D", input.branch], input.repo).catch(() => null);
  const added = await git(["worktree", "add", "--no-track", "-b", input.branch, input.target, from], input.repo).catch(() => null);
  return added && added.code === 0 ? { ok: true } : { ok: false, summary: "fail: sketch copy" };
}

/** What the sketch built, read from its copy (new files too). The copy stays: the owner may keep it. */
export async function sketchResult(git: GitFn, cwd: string, max = 20_000): Promise<string | null> {
  if (!existsSync(cwd)) return null;
  await git(["add", "-A", "-N", "."], cwd).catch(() => null);
  const stat = await git(["diff", "--stat"], cwd).catch(() => null);
  const full = await git(["diff"], cwd).catch(() => null);
  const diff = [stat?.code === 0 ? stat.stdout.trim() : "", full?.code === 0 ? full.stdout.trim() : ""].filter(Boolean).join("\n\n");
  if (!diff) return null;
  return diff.length > max ? `${diff.slice(0, max)}\n…` : diff;
}

/** A discarded sketch: its copy removed and its local branch deleted. */
export async function dropSketchBranch(git: GitFn, repo: string, branch: string): Promise<boolean> {
  if (!isSketchBranch(branch)) return false;
  const out = await git(["branch", "-D", branch], repo).catch(() => null);
  return !!out && out.code === 0;
}

// Claude Code's own path rules: an absolute path is written //<path> with forward slashes.
const absRule = (p: string) => `//${path.resolve(p).replace(/\\/g, "/").replace(/^\/+/, "")}/**`;

/** The run's own rules on top of SKETCH_DENY_RULES: its file tools stay off env files and off the owner's checkout. */
export function sketchRunRules(repo: string): string[] {
  const rules: string[] = [];
  for (const t of ["Read", "Edit", "Write"]) rules.push(`${t}(**/.env*)`);
  rules.push(`Read(${absRule(repo)})`, `Edit(${absRule(repo)})`, `Write(${absRule(repo)})`);
  return rules;
}

/** Why a sketch's environment may not start, or null. Checked by the runner right before it starts the process. */
export function sketchEnvProblem(env: NodeJS.ProcessEnv, project: Pick<Project, "settings">, appValues: ReadonlyMap<string, string>): string | null {
  const named = new Set([...projectEnvNames(project.settings), ...testEnvNames(project.settings)]);
  // A value of the app's env file long enough to be a key or a URL (short ones like a time zone say nothing).
  const values = new Set([...appValues.values()].filter((v) => v && v.length >= 12));
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (isPlaniaOwn(k)) return `sketch environment holds ${k}`;
    if (named.has(k) || TEST_ENV_NAME.test(k)) return `sketch environment holds ${k}`;
    if (values.has(v)) return `sketch environment holds a value of the app's env file (${k})`;
  }
  return null;
}

// The direction each sketch takes, so the three are different (stored as sketches.angle).
export const SKETCH_ANGLES = ["a", "b", "c"] as const;
export type SketchAngle = (typeof SKETCH_ANGLES)[number];
const ANGLE_TEXT: Record<SketchAngle, string> = {
  a: "the plainest version that does the job: the obvious layout, the fewest parts",
  b: "a different shape from the obvious one: another layout, order or flow for the same need",
  c: "the boldest take you can defend: what this would look like if it were the best part of the app",
};

export function sketchPrompt(input: {
  agent: string;
  role: string;
  project: { slug: string; title: string };
  idea: { key: string; title: string; scope: string | null; ownerWords: string | null };
  angle: SketchAngle;
  n: number;
  count: number;
  cwd: string;
  branch: string;
  kit: KitWritten[];
}): string {
  const lines = [
    `You are ${input.agent} (${input.role}) for project ${input.project.slug} (${input.project.title}), building a «Borrador»: a throwaway sketch the owner asked for.`,
    `Idea ${input.idea.key}: ${input.idea.title}.`,
    ...(input.idea.ownerWords ? ["The owner's own words:", input.idea.ownerWords] : []),
    ...(input.idea.scope ? ["What the idea says so far:", input.idea.scope] : []),
    `You are sketch ${input.n} of ${input.count}; each one takes a different direction. Yours: ${ANGLE_TEXT[input.angle]}.`,
    `Workspace: ${input.cwd}, its own copy on the local branch ${input.branch}. Build the screen so the owner can see and try it: change the files, run the app's dev checks if they work without keys.`,
    "This is a throwaway. Nothing you do is delivered: Plania is not reachable in this run, there are no keys and no real data. Never commit, push, change branches or touch a pull request, and never read env files or connect to a database: use made-up example data in the code itself.",
    "Keep it small: the owner will keep one sketch and say what is wrong with it; the real work is planned after that.",
    "End with a short plain summary: what the screen shows, how to try it, and what you left out.",
    languageLine(),
    ...kitLines(input.kit),
  ];
  return personalize(lines.join("\n"));
}
