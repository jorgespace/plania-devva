import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { readerOf, uowOf } from "../store/port.js";
import { lt, type Row } from "../store/types.js";
import { UUID_TEXT, setMetricInTx } from "./blockers.js";
import { ToolError, findProject, requireTask, writeReply } from "./queries.js";
import { iso, writeTx, type Ctx, type Emit, type Q } from "./tx.js";
import { isVisualCheck } from "./visual-check.js";
import { photoProof, photoRuleApplies, VISUAL_NEEDS_PHOTO_HINT } from "./visual-proof.js";

// Evidence as records. Anyone may add a result (the owner, a QA session, CI); In review needs one
// that fits the ticket's work_type and was recorded during the current claim.

export const RESULT_KINDS = [
  "unit", "integration", "test", "verify", "live", "grep", "subagent", "ci",
  "e2e", "visual", "a11y", "perf", "security", "migration", "scan",
] as const;
export const VERDICTS = ["pass", "warn", "fail"] as const;

// What In review accepts per work_type: a passing result of one of these kinds.
// research also accepts any result or an attached doc; decision-needed never goes to In review.
export const REVIEW_EVIDENCE: Record<string, readonly string[]> = {
  code: ["unit", "integration", "test", "live", "ci", "e2e", "visual", "a11y", "perf", "security"],
  ops: ["live", "verify", "ci", "migration", "security", "perf"],
  bug: ["unit", "integration", "test", "live", "ci", "e2e", "visual"],
  debt: ["unit", "integration", "test", "live", "ci", "grep"],
  research: RESULT_KINDS,
};

type Result = Row<"results">;

// stale_for_head: the result's commit is no longer the branch head (the poller tracks heads); null
// when the result names no commit, or the head is unknown.
export function resultShape(r: Result, head: string | null = null) {
  const stale = r.commit && head ? !head.startsWith(r.commit) && !r.commit.startsWith(head) : null;
  return {
    id: r.id,
    kind: r.kind,
    verdict: r.verdict,
    cite: r.cite,
    url: r.url,
    commit: r.commit,
    branch: r.branch,
    env: r.env,
    command: r.command,
    exit_code: r.exitCode,
    counts: r.counts,
    duration_s: r.durationS,
    attachments: r.attachments,
    viewport: r.viewport,
    device: r.device,
    metrics: r.metrics,
    stale_for_head: stale,
    actor: r.actor,
    at: iso(r.createdAt),
  };
}

// The head of a result's branch: what the poller saw, else the newest commit any result reported on it.
export async function headFor(db: Q, t: Pick<Task, "projectId">, branch: string | null): Promise<string | null> {
  if (!branch) return null;
  const { branchHead } = await import("./branches.js");
  const known = await branchHead(db, t.projectId, branch);
  if (known) return known;
  // Results carry no project: read the project's tasks, then their results on the branch, newest first.
  const r = readerOf(db);
  const taskIds = (await r.find("tasks", { projectId: t.projectId })).map((x) => x.id);
  const onBranch = taskIds.length ? await r.find("results", { taskId: taskIds, branch }, { orderBy: [{ column: "createdAt", desc: true }] }) : [];
  return onBranch.find((x) => x.commit !== null)?.commit ?? null;
}

// PLA-169: a redelivery pushed seconds before finish names a commit the poller has not read yet. The stored head is
// then older than the pass, not newer, and the pass is not stale. Whether the pass's commit descends from the stored
// head is asked of git in the ticket's own workspace (when it is a folder on this machine); git says no → stale.
// When git cannot tell (no workspace here, a commit it does not have), a pass recorded after the poller saw the head,
// on a ticket whose earlier pass named that head, is a newer delivery: the head is the one it delivered before.
export type Ancestry = (cwd: string, ancestor: string, descendant: string) => Promise<boolean | null>;
const ANCESTRY_MS = 3000;
const gitAncestry: Ancestry = (cwd, ancestor, descendant) =>
  new Promise((resolve) => {
    execFile("git", ["-C", cwd, "merge-base", "--is-ancestor", ancestor, descendant], { timeout: ANCESTRY_MS }, (err) => {
      if (!err) return resolve(true);
      const code = (err as { code?: unknown }).code;
      resolve(code === 1 ? false : null);
    });
  });
let ancestry: Ancestry = gitAncestry;
/** Test seam: replaces the git call. Pass null to restore it. */
export function setAncestryForTests(fn: Ancestry | null): void {
  ancestry = fn ?? gitAncestry;
}

/** Where git can answer for this ticket: its workspace folder, when it is on this machine. */
const workspaceOf = (t: Pick<Task, "workspace">): string | null => {
  const ws = t.workspace;
  if (!ws?.worktree_path || (ws.machine && ws.machine !== hostname()) || !existsSync(ws.worktree_path)) return null;
  return ws.worktree_path;
};

export type HeadRelation = "same" | "newer" | "older" | "unknown";
/** How a result's commit stands against the branch's stored head. */
export async function relationToHead(db: Q, t: Pick<Task, "id" | "projectId" | "workspace">, r: Pick<Result, "commit" | "branch" | "createdAt">, head: string | null, branch: string | null): Promise<HeadRelation | null> {
  if (!r.commit || !head) return null;
  if (head.startsWith(r.commit) || r.commit.startsWith(head)) return "same";
  const cwd = workspaceOf(t);
  const known = cwd ? await ancestry(cwd, head, r.commit) : null;
  if (known === true) return "newer";
  if (known === false) return "older";
  // git cannot tell: the head was this ticket's own earlier delivery and the pass came after the poller saw it.
  const reader = readerOf(db);
  const b = branch ? await reader.get("branches", { projectId: t.projectId, name: branch }) : undefined;
  if (b?.headAt && r.createdAt > b.headAt) {
    const prefix = head.slice(0, 7);
    const before = (await reader.find("results", { taskId: t.id, createdAt: lt(r.createdAt) })).find((x) => x.commit?.startsWith(prefix));
    if (before) return "newer";
  }
  return "unknown";
}
/** stale_for_head with PLA-169's rule: a pass on a commit newer than the stored head is not stale. */
export async function staleFor(db: Q, t: Pick<Task, "id" | "projectId" | "workspace">, r: Pick<Result, "commit" | "branch" | "createdAt">, head: string | null, branch: string | null): Promise<boolean | null> {
  const rel = await relationToHead(db, t, r, head, branch);
  return rel === null ? null : rel === "older" || rel === "unknown";
}

// 2.11 (fix d): each result also says which of this task's checks it ticked (checks.evidence_id),
// so the sheet's timeline can show "☑ 2, 3" on the row.
export async function taskResults(db: Q, t: Pick<Task, "id" | "projectId" | "branch" | "workspace">) {
  const r = readerOf(db);
  const rows = await r.find("results", { taskId: t.id }, { orderBy: [{ column: "createdAt" }] });
  const ticked = (await r.find("checks", { taskId: t.id }, { orderBy: [{ column: "n" }] })).filter((c) => c.evidenceId !== null);
  const heads = new Map<string, string | null>();
  const out = [];
  for (const r of rows) {
    const b = r.branch ?? t.branch ?? null;
    if (b && !heads.has(b)) heads.set(b, await headFor(db, t, b));
    const head = b ? (heads.get(b) ?? null) : null;
    out.push({ ...resultShape(r, head), stale_for_head: await staleFor(db, t, r, head, b), ticked_checks: ticked.filter((c) => c.evidenceId === r.id).map((c) => c.n) });
  }
  return out;
}

// Throws EVIDENCE_REQUIRED unless the ticket may enter In review, or EVIDENCE_STALE when every
// fitting pass names a commit the branch has moved past. hasDoc is for research tickets.
export async function assertReviewEvidence(tx: Q, t: Task, hasDoc: (tx: Q, t: Task) => Promise<boolean>): Promise<void> {
  const workType = t.workType ?? "code";
  if (workType === "decision-needed") {
    throw new ToolError("EVIDENCE_REQUIRED", { work_type: workType, hint: "a decision is answered (ask/answer), not reviewed" });
  }
  const accepts = REVIEW_EVIDENCE[workType] ?? REVIEW_EVIDENCE.code!;
  const fitting = await readerOf(tx).find(
    "results",
    { taskId: t.id, kind: [...accepts], ...(workType !== "research" ? { verdict: "pass" } : {}) },
    { orderBy: [{ column: "createdAt", desc: true }] },
  );
  // Evidence counts from the current claim on; a new session proves its own work.
  const found = t.claimedAt ? fitting.filter((r) => r.createdAt >= t.claimedAt!) : fitting;
  if (found.length) {
    const relations: HeadRelation[] = [];
    for (const r of found) {
      const b = r.branch ?? t.branch ?? null;
      const head = b ? await headFor(tx, t, b) : null;
      const rel = await relationToHead(tx, t, r, head, b);
      if (rel === null || rel === "same" || rel === "newer") return;
      relations.push(rel);
    }
    const branch = found[0]!.branch ?? t.branch;
    const head = await headFor(tx, t, branch ?? null);
    const named = [...new Set(found.map((r) => r.commit?.slice(0, 7)).filter(Boolean))].join(", ");
    const at = head?.slice(0, 7) ?? "?";
    throw new ToolError("EVIDENCE_STALE", {
      branch,
      head,
      results: found.map((r) => ({ id: r.id, kind: r.kind, commit: r.commit })),
      // 2.13: say what moved, so the fix is obvious. PLA-169: only a pass known to be older than the head is told to
      // run again at the head; when Plania cannot tell, the commit may be newer and only unpushed or unread.
      hint: relations.every((x) => x === "older")
        ? `${branch} is at ${at} (what the GitHub poller last saw), past the commits your passes name (${named}); run the checks again at ${at} and add a pass with that commit`
        : `${branch} is at ${at} as far as Plania knows (what the GitHub poller last saw, else the newest commit a result named) and your passes name ${named}. If ${named} is newer, push it to ${branch} and call finish again (the poller reads a push within a minute); if it is older, run the checks again on the branch's current head`,
    });
  }
  if (workType === "research" && (await hasDoc(tx, t))) return;
  throw new ToolError("EVIDENCE_REQUIRED", {
    work_type: workType,
    accepts: workType === "research" ? "any result, or a doc (attach_doc)" : accepts.map((k) => `${k} pass`),
    since: iso(t.claimedAt),
  });
}

// R-14: evidence may come from any task of the project (an initiative check proven by a child's result).
export async function validateEvidence(tx: Q, t: Task, id: string): Promise<{ source: string }> {
  const r = readerOf(tx);
  const result = typeof id === "string" && UUID_TEXT.test(id) ? await r.get("results", { id }) : undefined;
  const task = result ? await r.get("tasks", { id: result.taskId }) : undefined;
  if (!task || task.projectId !== t.projectId) throw new ToolError("RESULT_NOT_FOUND", { evidence_id: id });
  return { source: task.key };
}

export type AddResultInput = {
  project: string;
  key: string;
  kind: string;
  verdict: string;
  cite: string;
  url?: string;
  check_ns?: number[];
  commit?: string;
  branch?: string;
  env?: string;
  command?: string;
  exit_code?: number;
  counts?: { pass?: number; fail?: number; skip?: number };
  duration_s?: number;
  attachments?: string[];
  viewport?: string;
  device?: string;
  metrics?: Record<string, number>;
};

const SHA = /^[0-9a-f]{7,40}$/;
const SCAN_SHA = /^[0-9a-f]{40}$/;

// PLA-I105-3: opts.visualFree: finish found that the delivery changes no screen, so no photo can prove its
// visual-looking items and they tick like any other.
export async function addResultInTx(tx: Q, emit: Emit, p: Project, input: AddResultInput, ctx: Ctx, opts: { visualFree?: boolean } = {}) {
  if (!(RESULT_KINDS as readonly string[]).includes(input.kind)) throw new ToolError("INVALID_RESULT", { field: "kind", allowed: RESULT_KINDS });
  if (!(VERDICTS as readonly string[]).includes(input.verdict)) throw new ToolError("INVALID_RESULT", { field: "verdict", allowed: VERDICTS });
  if (!input.cite.trim()) throw new ToolError("INVALID_RESULT", { field: "cite" });
  if (input.check_ns?.length && input.verdict !== "pass") throw new ToolError("INVALID_RESULT", { field: "check_ns", hint: "only a pass ticks checks" });
  const commit = input.commit?.trim().toLowerCase();
  if (input.kind === "scan") {
    if (!commit || !SCAN_SHA.test(commit)) throw new ToolError("INVALID_RESULT", { field: "commit", hint: "scan commit is 40 hex", fix: "pass the full sha: git rev-parse HEAD" });
  } else if (commit !== undefined && !SHA.test(commit)) throw new ToolError("INVALID_RESULT", { field: "commit", hint: "7-40 hex" });
  if (input.exit_code !== undefined && !Number.isInteger(input.exit_code)) throw new ToolError("INVALID_RESULT", { field: "exit_code" });
  if (input.duration_s !== undefined && (!Number.isInteger(input.duration_s) || input.duration_s < 0)) throw new ToolError("INVALID_RESULT", { field: "duration_s" });
  if (input.counts) {
    for (const [k, v] of Object.entries(input.counts)) {
      if (!["pass", "fail", "skip"].includes(k) || !Number.isInteger(v) || (v as number) < 0) throw new ToolError("INVALID_RESULT", { field: "counts", hint: "{pass, fail, skip} as counts" });
    }
  }
  // PLA-I97-3: runs put local screenshot paths in attachments 12 times. Plania stores no files and the owner cannot open
  // a path on another machine, so a local path moves into the cite (where it is a fact about the run) with a warning;
  // anything else that is not a link is still refused.
  const isLink = (a: string) => /^https?:\/\//.test(a);
  const isLocal = (a: string) => /^(?:file:\/\/)?(?:\/|~\/)\S/.test(a.trim());
  const bad = input.attachments?.find((a) => !isLink(a) && !isLocal(a));
  if (bad !== undefined) throw new ToolError("INVALID_RESULT", { field: "attachments", hint: "links only (https://...)", value: bad, fix: "put a link the owner can open (https://...); a local file path goes in cite" });
  const local = (input.attachments ?? []).filter((a) => !isLink(a)).map((a) => a.trim().replace(/^file:\/\//, ""));
  const warnings: { code: string; field: string; moved: string[]; fix_hint: string }[] = [];
  if (local.length) {
    const line = `Local files: ${local.join(", ")}`;
    input = { ...input, attachments: input.attachments!.filter(isLink), cite: `${input.cite.trimEnd()}\n${line}`.slice(0, 2_000) };
    warnings.push({ code: "ATTACHMENT_LOCAL", field: "attachments", moved: local, fix_hint: "attachments take links (https://...); local paths were added to cite" });
  }
  if (input.metrics) {
    for (const [k, v] of Object.entries(input.metrics)) {
      if (!/^[a-z][a-z0-9_-]{0,39}$/.test(k) || !Number.isInteger(v)) throw new ToolError("INVALID_RESULT", { field: "metrics", hint: "{name: integer}" });
    }
  }
  const t = await requireTask(tx, p.id, input.key);
  const uow = uowOf(tx);
  const r = await uow.insert("results", {
    taskId: t.id,
    kind: input.kind,
    verdict: input.verdict,
    cite: input.cite,
    url: input.url ?? null,
    commit: commit ?? null,
    branch: input.branch?.trim() || null,
    env: input.env?.trim() || null,
    command: input.command ?? null,
    exitCode: input.exit_code ?? null,
    counts: input.counts ?? null,
    durationS: input.duration_s ?? null,
    attachments: input.attachments ?? [],
    viewport: input.viewport ?? null,
    device: input.device ?? null,
    metrics: input.metrics ?? null,
    actor: ctx.actor,
  });
  // Reported metrics feed metric_gte blockers.
  for (const [name, value] of Object.entries(input.metrics ?? {})) await setMetricInTx(tx, emit, p.id, name, value, ctx.actor);
  const ticked: number[] = [];
  // PLA-I105-3: a builder's run ticks a visual item only with photos (src/mcp/visual-proof.ts); else it stays open.
  const asked = [...new Set(input.check_ns ?? [])];
  const needPhoto: number[] = [];
  if (asked.length && !opts.visualFree && (await photoRuleApplies(tx, p, ctx)) && !(await photoProof(tx, t, { kind: input.kind, attachments: input.attachments, commit })))  {
    const rows = await uow.find("checks", { taskId: t.id, n: asked });
    needPhoto.push(...rows.filter((c) => !c.done && isVisualCheck(c.text)).map((c) => c.n));
    if (needPhoto.length) warnings.push({ code: "VISUAL_NEEDS_PHOTO", field: "check_ns", moved: needPhoto.map(String), fix_hint: VISUAL_NEEDS_PHOTO_HINT });
  }
  for (const n of asked) {
    if (needPhoto.includes(n)) continue;
    // A missing n names no check (the port would read a missing value as "every check").
    const [c] = n == null ? [] : await uow.update("checks", { taskId: t.id, n }, { done: true, doneAt: uow.now, doneBy: ctx.actor, evidenceId: r.id, waitingPhotosAt: null });
    if (!c) throw new ToolError("CHECK_NOT_FOUND", { n });
    ticked.push(n);
  }
  const [u] = (await uow.update("tasks", { id: t.id }, { updatedAt: uow.now })) as [Task];
  await emit("result.added", u, {
    result_id: r.id,
    kind: r.kind,
    verdict: r.verdict,
    cite: r.cite,
    url: r.url,
    ...(commit ? { commit } : {}),
    ...(r.branch ? { branch: r.branch } : {}),
    checks: ticked,
  });
  const rb = r.branch ?? t.branch ?? null;
  const head = await headFor(tx, t, rb);
  return writeReply(tx, u, ctx, ticked.length ? ["results", "checks"] : ["results"], { result: { ...resultShape(r, head), stale_for_head: await staleFor(tx, t, r, head, rb) }, ...(warnings.length ? { warnings } : {}) });
}

export async function addResult(db: Db, input: AddResultInput, ctx: Ctx) {
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, (tx, emit) => addResultInTx(tx, emit, p, input, ctx));
}
