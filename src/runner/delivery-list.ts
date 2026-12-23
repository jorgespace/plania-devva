// PLA-I108-9: the list a delivery runs, and the list a close runs. On an initiative's one branch every step paid the
// whole verify list and the build although only the final commit lands. Now:
//   - a step of a one-branch initiative runs the quick part: each step entry's step_command when the project gives one
//     (settings.qa.verify[].step_command, with {files} replaced by the files the step's own commits changed), else the
//     entry whole as before; the host's build is not part of a step;
//   - the close of a one-branch initiative runs the whole list (every entry, whole) and the build once, on the final
//     commit; entries marked when: "close" keep running there only.
// Any other ticket (standalone, or a step of an initiative of the old shape) runs what it ran before.
// Everyone that runs a delivery's list reads it here (the verification lane through finish, the QA lane), so the same
// commit gets the same commands and one result answers all of them.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { verifyListOf, verifyScopeOf, type ReadFile, type VerifyEntry } from "./build-step.js";
import { oneBranchOf, pendingRange, stepRangeOf } from "./one-branch.js";
import { startBranchOf } from "./start-branch.js";
import { defaultGit, type GitFn } from "./worktree.js";

type Q = Db;

const FILES = "{files}";
// A command line longer than this is not built: the entry runs whole instead.
const MAX_COMMAND = 6000;
const MAX_FILES = 150;

const quote = (f: string): string => `'${f.replaceAll("'", `'\\''`)}'`;

/** A step_command with the step's changed files in place of {files}. null: too many files to pass, run the entry whole. */
export function stepCommandOf(template: string, files: string[]): string | null {
  if (!template.includes(FILES)) return template.trim();
  if (files.length > MAX_FILES) return null;
  const command = template.replaceAll(FILES, files.map(quote).join(" ")).trim();
  return command.length > MAX_COMMAND ? null : command;
}

/** The quick part of the list for a step whose own commits changed `files` (null: the diff could not be read, so every
 *  entry runs whole). An entry with a step_command and no changed file to pass has nothing to check and is left out. */
export function quickListOf(p: Pick<Project, "settings">, files: string[] | null): VerifyEntry[] {
  const own = (p.settings?.qa?.verify ?? []).filter((v) => (v.when ?? "step") === "step");
  const out: VerifyEntry[] = [];
  for (const v of own) {
    const whole: VerifyEntry = { name: v.name, command: v.command, ...(v.timeout_minutes ? { timeout_minutes: v.timeout_minutes } : {}) };
    if (!v.step_command || files === null) {
      out.push(whole);
      continue;
    }
    if (v.step_command.includes(FILES) && files.length === 0) continue;
    const command = stepCommandOf(v.step_command, files);
    out.push(command ? { ...whole, command } : whole);
  }
  return out;
}

/** The files the commits from..to changed (from null: since the start branch). null when git cannot say. */
export async function changedBetween(git: GitFn, dir: string, from: string | null, to: string, start: string): Promise<string[] | null> {
  const tries = from ? [`${from}..${to}`] : [`origin/${start}...${to}`, `${start}...${to}`];
  for (const range of tries) {
    const r = await git(["diff", "--name-only", "--no-renames", "--diff-filter=d", range], dir).catch(() => null);
    if (r && r.code === 0) return r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
  }
  return null;
}

export type DeliveryList = {
  items: VerifyEntry[];
  /** True for a step of a one-branch initiative: the quick part ran, the whole list is the close's. */
  quick: boolean;
  /** Where the step's own commits start, when quick. */
  rangeFrom: string | null;
};

/** The list this delivery runs. dir: the checkout it is read in (the builder's folder, the lane's or QA's copy). commit:
 *  the commit being delivered, when the caller knows it before the step's range is recorded (finish). */
export async function deliveryListOf(
  db: Q,
  p: Pick<Project, "settings">,
  t: Pick<Task, "id" | "parentId">,
  dir: string | null,
  opts: { git?: GitFn; read?: ReadFile; commit?: string | null } = {},
): Promise<DeliveryList> {
  const one = t.parentId ? await oneBranchOf(db, t.id) : null;
  if (!one) return { items: verifyListOf(p, dir, opts.read, verifyScopeOf(t)), quick: false, rangeFrom: null };
  const range = opts.commit ? await pendingRange(db, t.id, one, opts.commit) : await stepRangeOf(db, t.id);
  const files = range && dir ? await changedBetween(opts.git ?? defaultGit, dir, range.from, range.to, startBranchOf(p.settings)) : null;
  return { items: quickListOf(p, files), quick: true, rangeFrom: range?.from ?? null };
}

