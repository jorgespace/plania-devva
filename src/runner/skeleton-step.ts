// PLA-I108-5: the skeleton that was built early is delivered as step 1. The early skeleton (PLA-I73-6) is built on the
// idea's branch before the build order, by a run with no ticket. Step 1's run then started on that branch knowing
// nothing of it: its prompt said only that the ticket was ready, so it read the plan and built the skeleton again, and
// its finish ran the whole verify list on a commit nobody had changed.
//
//   recordSkeletonBuilt   at the end of the skeleton's run: where its branch ended (esqueleto.construido on the idea).
//   checkSkeleton         then the project's checks run once on that commit; the pass is kept as that commit's
//                         verification (src/runner/verification.ts) and as the idea's verify.local (its history).
//   skeletonForStep       the built skeleton behind a step 1, while the plan is the one it was built for.
//   skeletonChecksAt      finish's question: did the checks already pass on exactly this commit when the skeleton was
//                         built? Then the list is not run again. It reads the commit's verification, so it holds in
//                         both modes: where finish hands the list to the verification lane (the default), asking for
//                         the same commit answers pass and queues nothing; where finish runs the list itself
//                         (settings.qa.verify_on_finish true), finish asks here first.
//   skeletonLine          what step 1's run is told.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { shellExec, type Exec } from "../captures/run.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { verifyListOf } from "./build-step.js";
import { EARLY_EVENT, earlyBranchOfInitiative } from "./stack.js";
import { askedCommands, recordVerification, verificationOf } from "./verification.js";
import { runVerifyList, type VerifyItem } from "./verify.js";
import type { GitFn } from "./worktree.js";

export const SKELETON_BUILT_EVENT = "esqueleto.construido";
const SKELETON_REASON = /^early skeleton for (\S+?):/;
const CTX = { actor: { agent: "plania", session_id: "plania-runner" }, system: true, tool: "runner.skeleton" } as const;

/** The idea a run's reason names when it is the early skeleton's run (stage-docs.ts EARLY_REASON). */
export const skeletonIdeaOf = (reason: string | null | undefined): string | null => SKELETON_REASON.exec(reason ?? "")?.[1] ?? null;

const sameCommit = (a: string, b: string): boolean => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

export type BuiltSkeleton = { idea: string; ideaId: string; branch: string; commit: string; checked: boolean };

/** The skeleton already built behind this step: the step is step 1 of an initiative whose idea got an early skeleton for
 *  the plan that is still current, and that skeleton's run ended with a commit. Null for any other step, and when the
 *  plan changed after the skeleton (step 1 is then built in full). */
export async function skeletonForStep(db: Q, taskId: string): Promise<BuiltSkeleton | null> {
  const r = readerOf(db);
  const t = await r.get("tasks", { id: taskId });
  if (!t?.parentId || t.phase !== 1) return null;
  const ini = await r.get("tasks", { id: t.parentId });
  if (!ini) return null;
  const early = await earlyBranchOfInitiative(db, { projectId: t.projectId, key: ini.key });
  if (!early) return null;
  const [built] = await r.find("events", { taskId: early.ideaId, type: SKELETON_BUILT_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  const p = (built?.payload ?? {}) as { commit?: string; doc_version?: number | null; branch?: string };
  // Built for an older plan, or for another branch: not this plan's skeleton.
  if (!p.commit || (p.doc_version ?? null) !== early.docVersion || p.branch !== early.branch) return null;
  // PLA-I108 (join): the skeleton's pass is the commit's own verification, the one result everyone reads.
  const checked = (await verificationOf(db, t.projectId, p.commit)).state === "pass";
  return { idea: early.idea, ideaId: early.ideaId, branch: early.branch, commit: p.commit, checked };
}

/** Finish's reuse: the project's checks passed on exactly this commit when the skeleton was built, with every command of
 *  the list finish would run now. Null: a commit added since, a list that changed, a skeleton of another plan, a step
 *  that is not step 1. The caller has already made sure the folder is clean. */
export async function skeletonChecksAt(db: Db, taskId: string, head: string, list: VerifyItem[]): Promise<{ idea: string; commit: string } | null> {
  if (!head || list.length === 0) return null;
  const sk = await skeletonForStep(db, taskId);
  if (!sk || !sameCommit(sk.commit, head)) return null;
  // PLA-I108 (join): the commit's verification, with every command finish would run now, none of them flaky.
  const asked = askedCommands(list);
  if (!asked.length) return null;
  const t = await readerOf(db).get("tasks", { id: taskId });
  if (!t) return null;
  const r = await verificationOf(db, t.projectId, head, { commands: asked });
  return r.state === "pass" && !r.checks.some((c) => c.flaky) ? { idea: sk.idea, commit: sk.commit } : null;
}

/** What step 1's run is told, so it delivers what is built instead of building it again. */
export function skeletonLine(sk: Pick<BuiltSkeleton, "idea" | "branch" | "commit" | "checked">): string {
  const at = sk.commit.slice(0, 10);
  return [
    `This step is the skeleton, and it is already built: an earlier run built it for ${sk.idea} before the build order, on ${sk.branch}, and it ends at commit ${at}, which this workspace holds (git log shows it).`,
    "Do not build it again and do not start over. Read the ticket's Done when, check each item against what is here, and change only what an item still lacks.",
    "Then go straight to the delivery: evidence for each item (add_result, with that commit when you changed nothing), open_pr, finish.",
    sk.checked
      ? `Plania already ran the project's checks on ${at}: while you add no commit, finish does not run them again.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export type SkeletonBuiltDeps = { git: GitFn; exec?: Exec; env?: Record<string, string>; exists?: (p: string) => boolean };
export type SkeletonEnd = { idea: { id: string; key: string }; commit: string; clean: boolean };

/** At the end of the early skeleton's run: its branch's last commit is recorded on the idea. Nothing is written when
 *  the folder has no commit to name. Quick (two git reads): it runs before the loop's pass, so a step 1 that starts
 *  right after already knows. */
export async function recordSkeletonBuilt(db: Db, input: { project: Pick<Project, "id" | "slug">; ideaKey: string; cwd: string; runId: string }, deps: Pick<SkeletonBuiltDeps, "git">): Promise<SkeletonEnd | null> {
  const idea = await readerOf(db).get("tasks", { projectId: input.project.id, key: input.ideaKey, kind: "idea" });
  if (!idea) return null;
  const [early] = await readerOf(db).find("events", { taskId: idea.id, type: EARLY_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  const ep = (early?.payload ?? {}) as { doc_version?: number; branch?: string };
  if (!ep.branch) return null;
  const head = await deps.git(["rev-parse", "HEAD"], input.cwd).catch(() => null);
  const commit = head && head.code === 0 ? head.stdout.trim() : "";
  if (!/^[0-9a-f]{7,40}$/.test(commit)) return null;
  const status = await deps.git(["status", "--porcelain"], input.cwd).catch(() => null);
  const clean = !!status && status.code === 0 && status.stdout.trim() === "";
  // Loaded here, like qa.ts above: the write path reaches the runner, which imports this file.
  const { recordEvent } = await import("../mcp/tx.js");
  await recordEvent(db, input.project, CTX, SKELETON_BUILT_EVENT, { id: idea.id, key: idea.key }, { commit, branch: ep.branch, doc_version: ep.doc_version ?? null, run_id: input.runId, clean });
  return { idea: { id: idea.id, key: idea.key }, commit, clean };
}

/** After that: the project's step checks run once on the skeleton's commit, in its folder, when the folder is clean. A
 *  full pass is kept as the commit's verification (scope step: what step 1's delivery on the same commit asks for, in
 *  either mode) and as verify.local on the idea (the shape finish writes, for its history). It may take minutes, so the
 *  runner calls it after the queue has moved on. True when the list passed. */
export async function checkSkeleton(db: Db, input: { project: Pick<Project, "id" | "slug" | "settings">; cwd: string }, end: SkeletonEnd, deps: SkeletonBuiltDeps): Promise<boolean> {
  if (!end.clean) return false;
  // The entries a step's finish runs (a step of an initiative: scope step), read from the same folder.
  const list = verifyListOf(input.project, input.cwd, undefined, "step");
  if (!list.length) return false;
  const ran = await runVerifyList(input.cwd, list, deps.exec ?? shellExec, { env: deps.env, exists: deps.exists });
  if (ran.length !== list.length || ran.some((v) => !v.ok || v.flaky)) return false;
  // The commit must still be the folder's: a run that started in it meanwhile may have moved it.
  const head = await deps.git(["rev-parse", "HEAD"], input.cwd).catch(() => null);
  if (!head || head.code !== 0 || head.stdout.trim() !== end.commit) return false;
  // PLA-I108 (join): one result per commit. A run the lane already has for this commit (step 1 delivered first) is left
  // to the lane.
  const kept = await verificationOf(db, input.project.id, end.commit);
  if (kept.state !== "queued" && kept.state !== "running") {
    const [early] = await readerOf(db).find("events", { taskId: end.idea.id, type: EARLY_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
    await recordVerification(db, {
      projectId: input.project.id,
      commit: end.commit,
      scope: "step",
      source: "lane",
      ok: true,
      items: list.map((v) => ({ name: v.name, command: v.command })),
      checks: ran.map((v) => ({ name: v.name, command: v.command, ok: true, exit_code: v.exit_code, duration_s: v.duration_s, tail: "" })),
      task: end.idea,
      branch: (early?.payload as { branch?: string } | undefined)?.branch ?? null,
    });
  }
  const { recordEvent } = await import("../mcp/tx.js");
  await recordEvent(db, input.project, CTX, "verify.local", end.idea, {
    duration_s: ran.reduce((a, v) => a + v.duration_s, 0),
    checks: ran.map((v) => ({ name: v.name, duration_s: v.duration_s })),
    head: end.commit,
    clean: true,
    commands: list.map((v) => v.command),
    skeleton: true,
  });
  return true;
}
