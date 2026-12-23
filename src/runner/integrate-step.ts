// PLA-I108-12 (ADR 0024): a step built in a folder of its own (src/runner/parallel-steps.ts) is joined onto its
// initiative's branch when it is delivered. Plania does the join, in the server, inside finish; the model never moves
// the initiative's branch.
//
//   integrateCommit   git only. The initiative's branch gets the step's commits:
//                       - it moves forward to the step's commit when that commit already holds the branch's tip
//                         (nothing was joined since the step was cut, or the builder merged the branch in);
//                       - else a merge commit, made without a checkout (git merge-tree, commit-tree), whose first
//                         parent is the branch's tip and whose second is the step's commit;
//                       - a clash changes nothing and names its files.
//                     The folder that has the branch checked out (the initiative's) is moved with it; the branch is
//                     pushed, so the initiative's one pull request shows the join.
//   joinAtFinish      finish's side: which step this applies to, the join recorded on the step (`step.integrated`), the
//                     refusal a clash gives (STEP_NOT_INTEGRATED: the builder merges the initiative's branch into its
//                     own, in the same run, and calls finish again), and what finish goes on with: the joined commit.
//   deliverInTurn     one delivery per initiative at a time, so the branch's end and the steps' ranges are recorded in
//                     the order the joins were made.
// The quick checks run on the joined commit: finish asks the verification lane for it as for any delivery
// (queueAfterFinish), because the commit finish records is the joined one.
import { existsSync } from "node:fs";
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { SYSTEM_ACTOR, writeTx } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { oneBranchOf, STEP_INTEGRATED_EVENT, type OneBranch } from "./one-branch.js";
import { ownPlaceOf } from "./parallel-steps.js";
import { branchHolderOf, defaultGit, repoPathOf, type GitFn } from "./worktree.js";

export type Joined = {
  ok: true;
  /** the commit the initiative's branch got: the merge commit, or the step's own commit when the branch moved forward */
  commit: string;
  /** the branch's tip before (the merge's first parent); null when it could not be read (an old join found again) */
  onto: string | null;
  /** the step's own last commit */
  own: string;
  mode: "forward" | "merge" | "already";
  /** uncommitted files found in the initiative's folder were put aside (git stash) so the folder could follow */
  stashed?: boolean;
};
export type NotJoined = { ok: false; reason: "conflict" | "no_commit" | "no_branch" | "diverged" | "git" | "push"; files?: string[]; detail?: string };

const out = (r: { stdout: string } | null | undefined): string => (r?.stdout ?? "").trim();
const first = (text: string): string => (text.split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 300);
const ZERO = "0".repeat(40);

/** Joins a step's commit onto its initiative's branch. repo: the project's checkout (every worktree shares its objects). */
export async function integrateCommit(
  git: GitFn,
  o: { repo: string; branch: string; stepBranch: string; stepKey: string; commit: string | null; push?: boolean; exists?: (p: string) => boolean },
): Promise<Joined | NotJoined> {
  const run = (args: string[], cwd = o.repo) => git(args, cwd).catch(() => ({ code: 1, stdout: "", stderr: "git could not run" }));
  const rev = async (name: string): Promise<string | null> => {
    const r = await run(["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
    return r.code === 0 && out(r) ? out(r) : null;
  };
  const ancestor = async (a: string, b: string): Promise<boolean> => (await run(["merge-base", "--is-ancestor", a, b])).code === 0;

  // The step's commit: the one finish names, else its branch's tip. A builder on another machine pushed it.
  const named = o.commit?.trim() || `refs/heads/${o.stepBranch}`;
  let own = await rev(named);
  if (!own) {
    const fetched = await run(["fetch", "--quiet", "origin", o.stepBranch]);
    own = fetched.code === 0 ? ((await rev(o.commit?.trim() || "FETCH_HEAD")) ?? null) : null;
  }
  if (!own) return { ok: false, reason: "no_commit", detail: `no commit ${o.commit?.trim() || o.stepBranch} in the repository` };

  // The initiative's branch: this machine's, caught up with origin's when origin is ahead.
  const local = await rev(`refs/heads/${o.branch}`);
  let tip = local;
  if (o.push !== false) {
    const fetched = await run(["fetch", "--quiet", "origin", o.branch]);
    const remote = fetched.code === 0 ? await rev("FETCH_HEAD") : null;
    if (remote && !tip) tip = remote;
    else if (remote && tip && remote !== tip) {
      if (await ancestor(tip, remote)) tip = remote;
      else if (!(await ancestor(remote, tip))) return { ok: false, reason: "diverged", detail: `${o.branch} here and on origin went different ways` };
    }
  }
  if (!tip) return { ok: false, reason: "no_branch", detail: `the initiative's branch ${o.branch} does not exist` };

  let joined: Joined;
  if (await ancestor(own, tip)) {
    // Joined before (a finish retried after the join). The merge that brought it in is the oldest commit on the
    // branch's own line that holds it.
    const line = out(await run(["rev-list", "--first-parent", "--ancestry-path", `${own}..${tip}`])).split("\n").filter(Boolean);
    const oldest = line[line.length - 1] ?? null;
    const parent = oldest ? await rev(`${oldest}^1`) : null;
    joined = oldest && parent && parent !== own ? { ok: true, commit: oldest, onto: parent, own, mode: "already" } : { ok: true, commit: own, onto: null, own, mode: "already" };
  } else if (await ancestor(tip, own)) {
    joined = { ok: true, commit: own, onto: tip, own, mode: "forward" };
  } else {
    const merged = await run(["merge-tree", "--write-tree", "--name-only", "--no-messages", tip, own]);
    if (merged.code === 1) {
      const files = merged.stdout.split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
      return { ok: false, reason: "conflict", files: [...new Set(files)] };
    }
    const tree = merged.stdout.split("\n")[0]?.trim();
    if (merged.code !== 0 || !tree) return { ok: false, reason: "git", detail: first(merged.stderr) || "git merge-tree failed" };
    // The merge commit carries the name of whoever made the step's commit.
    const who = out(await run(["log", "-1", "--format=%an%n%ae", own])).split("\n");
    const made = await run(["-c", `user.name=${who[0] || "Plania"}`, "-c", `user.email=${who[1] || "plania@localhost"}`, "commit-tree", tree, "-p", tip, "-p", own, "-m", `Merge ${o.stepKey} into ${o.branch}`]);
    if (made.code !== 0 || !out(made)) return { ok: false, reason: "git", detail: first(made.stderr) || "git commit-tree failed" };
    joined = { ok: true, commit: out(made), onto: tip, own, mode: "merge" };
  }

  // Move the branch. A folder that has it checked out (the initiative's) moves with it; nobody builds there while
  // steps are in their own folders (parallel-steps.ts), so what is uncommitted there is nobody's work in progress: it
  // is put aside, not deleted, when it is in the way.
  const head = joined.mode === "already" ? tip : joined.commit;
  if (head !== local) {
    const listed = await run(["worktree", "list", "--porcelain"]);
    const holder = listed.code === 0 ? branchHolderOf(listed.stdout, o.branch) : null;
    const there = holder && !holder.prunable && (o.exists ?? existsSync)(holder.path) ? holder.path : null;
    if (there) {
      let moved = await run(["merge", "--ff-only", "--quiet", head], there);
      if (moved.code !== 0) {
        const aside = await run(["stash", "push", "--include-untracked", "-m", `plania: put aside to join ${o.stepKey}`], there);
        if (aside.code === 0) {
          moved = await run(["merge", "--ff-only", "--quiet", head], there);
          joined.stashed = true;
        }
      }
      if (moved.code !== 0) return { ok: false, reason: "git", detail: first(moved.stderr) || `could not move ${o.branch} in ${there}` };
    } else {
      const moved = await run(["update-ref", `refs/heads/${o.branch}`, head, local ?? ZERO]);
      if (moved.code !== 0) return { ok: false, reason: "git", detail: first(moved.stderr) || `could not move ${o.branch}` };
    }
  }
  if (o.push !== false) {
    const pushed = await run(["push", "--quiet", "origin", `${head}:refs/heads/${o.branch}`]);
    if (pushed.code !== 0) return { ok: false, reason: "push", detail: first(pushed.stderr) || "git push failed" };
  }
  return joined;
}

// ---- finish's side

export type JoinDeps = { git?: GitFn; exists?: (p: string) => boolean; env?: NodeJS.ProcessEnv; push?: boolean };
export type StepJoin = { one: OneBranch; stepBranch: string; stepId: string; joined: Joined };

const sameSha = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** The step's newest recorded join of this commit of its own, if any. */
async function joinedBefore(db: Db, stepId: string, own: string): Promise<Joined | null> {
  const rows = await readerOf(db).find("events", { taskId: stepId, type: STEP_INTEGRATED_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 20 });
  for (const r of rows) {
    const p = r.payload as { own?: string; commit?: string; onto?: string | null };
    if (p.own && p.commit && sameSha(p.own, own)) return { ok: true, commit: p.commit, onto: p.onto ?? null, own: p.own, mode: "already" };
  }
  return null;
}

function refusal(t: Pick<Task, "key">, one: OneBranch, stepBranch: string, r: NotJoined): ToolError {
  const hint =
    r.reason === "conflict"
      ? `A sibling step joined ${one.branch} since your branch was cut and changed the same lines. In your folder run git merge ${one.branch}, resolve ${(r.files ?? []).join(", ")} keeping both changes, run the quick checks, commit on ${stepBranch} (push it if you pushed before), then call finish again with the new commit. Never check out, rebase or push ${one.branch} yourself: finish joins your step onto it.`
      : r.reason === "no_commit"
        ? `Commit your work on ${stepBranch} and name that commit in the result (push the branch when your folder is on another machine), then call finish again.`
        : `Plania could not move ${one.branch} (${r.detail ?? r.reason}). Call finish again in a moment; if it says the same, say so in the thread and stop.`;
  return new ToolError("STEP_NOT_INTEGRATED", { key: t.key, branch: one.branch, step_branch: stepBranch, reason: r.reason, ...(r.files?.length ? { files: r.files } : {}), ...(r.detail ? { detail: r.detail } : {}), hint });
}

/**
 * finish, for a step built in a folder of its own: its commit is joined onto the initiative's branch (once per commit)
 * and the join is recorded on the step. Returns null for any other ticket. Throws STEP_NOT_INTEGRATED when the join
 * cannot be made; a clash names its files and the builder resolves it in the same run.
 */
export async function joinAtFinish(db: Db, p: Pick<Project, "id" | "slug" | "settings">, t: Pick<Task, "id" | "key" | "parentId" | "kind">, commit: string | null | undefined, deps: JoinDeps = {}): Promise<StepJoin | null> {
  if (t.kind !== "ticket" || !t.parentId) return null;
  const one = await oneBranchOf(db, t.id);
  const place = one ? await ownPlaceOf(db, t, one) : null;
  if (!one || !place) return null;
  const stepBranch = place.branch;
  const named = commit?.trim() || null;
  const before = named ? await joinedBefore(db, t.id, named) : null;
  if (before) return { one, stepBranch, stepId: t.id, joined: before };
  const repo = repoPathOf(p.slug, p.settings, deps.env);
  if (!(deps.exists ?? existsSync)(repo)) throw refusal(t, one, stepBranch, { ok: false, reason: "git", detail: "the project's repository is not on this machine" });
  const joined = await integrateCommit(deps.git ?? defaultGit, { repo, branch: one.branch, stepBranch, stepKey: t.key, commit: named, push: deps.push, exists: deps.exists });
  if (!joined.ok) throw refusal(t, one, stepBranch, joined);
  await writeTx(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "runner.integrate" }, async (_tx, emit) => {
    await emit(STEP_INTEGRATED_EVENT, { id: t.id, key: t.key }, { own: joined.own, commit: joined.commit, onto: joined.onto, mode: joined.mode, branch: one.branch, step_branch: stepBranch, ...(joined.stashed ? { stashed: true } : {}) });
  });
  return { one, stepBranch, stepId: t.id, joined };
}

/** The verification finish asks for a join that made a merge commit, when its own check of the delivery planned none
 *  (settings.qa.verify_on_finish true: the list ran in the step's folder, on the step's own commit). */
export async function joinedQueue(db: Db, p: Pick<Project, "id" | "slug" | "settings">, join: StepJoin, deps: JoinDeps = {}) {
  if (join.joined.mode !== "merge") return null;
  const { planAfterFinish } = await import("./verification-lane.js");
  return planAfterFinish(db, p, { id: join.stepId, parentId: join.one.initiativeId }, { cwd: repoPathOf(p.slug, p.settings, deps.env), head: join.joined.commit, named: join.joined.commit, branch: join.one.branch, git: deps.git ?? defaultGit });
}

// One delivery per initiative at a time (this process is the only one that answers finish).
const turns = new Map<string, Promise<unknown>>();

/** Runs fn alone among the deliveries of the same initiative from steps' own folders; any other ticket runs at once. */
export async function deliverInTurn<T>(db: Db, t: Pick<Task, "id" | "key" | "parentId" | "kind"> | null, fn: () => Promise<T>): Promise<T> {
  if (!t?.parentId || t.kind !== "ticket") return fn();
  const one = await oneBranchOf(db, t.id).catch(() => null);
  if (!one || !(await ownPlaceOf(db, t, one).catch(() => null))) return fn();
  const prev = turns.get(one.initiativeId) ?? Promise.resolve();
  const mine = prev.catch(() => undefined).then(fn);
  const settled = mine.catch(() => undefined);
  turns.set(one.initiativeId, settled);
  try {
    return await mine;
  } finally {
    if (turns.get(one.initiativeId) === settled) turns.delete(one.initiativeId);
  }
}
