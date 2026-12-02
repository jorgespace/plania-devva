import type { Db } from "../db/client.js";
import { runInGroup, type GroupRun } from "./gh-process.js";
import { oneLine, readTokenFile } from "./gh-token.js";
import { ghLoginOn } from "../install-state.js";
import { commandPath } from "./machine/run.js";
import type { Project, Task } from "../db/schema.js";
import { storeOf, readerOf, uowOf } from "../store/port.js";
import type { UnitOfWork, Where } from "../store/types.js";
import { DRIFT_STATUSES } from "../mcp/audit.js";
import { touchBranch } from "../mcp/branches.js";
import { addResult } from "../mcp/evidence.js";
import { findProject, findTask, prRowOf } from "../mcp/queries.js";
import { compareKey, migrationFiles, releaseCompareOf, releasePlan, type ReleaseCompare } from "../mcp/release-plan.js";
import { recordRelease } from "../mcp/releases.js";
import { SYSTEM_ACTOR, writeTx, type Ctx } from "../mcp/tx.js";
import { setEnv } from "../mcp/env.js";
import { vercelTargetOf } from "./deploy-host.js";
import { mayReleaseByBranch, probeLive, productionUrlOf, readDeployTruth, releaseBranchOf, releasesByBranch, writeDeployTruth } from "./deploy-truth.js";
import { setTask, setTaskLinks } from "../mcp/writes.js";
import type { Job } from "./index.js";
import { defineWords, say } from "../words.js";
import { ST } from "../state/status.js";

// The GitHub poller (R-21, R-12, R-09, R-17). Outbound only: the server is not reachable, so it
// asks GitHub every minute, with ETags, for the repo named in projects.settings.github:
//   pull requests → pull_requests rows, linked to a ticket by pr_url, a "Plania: KEY" line in the
//     body, or a "Plania-Task: KEY" trailer in a commit; a merged PR moves its In review tickets
//     (the linked one and every ticket whose pr_url is that PR) to Merged; merge_commit_sha is kept
//     only once merged_at is set (an open PR's is a test merge); the release target env containing
//     the merge commit moves Merged to Released;
//   check runs on open linked PRs → ci results with the run url; a red check on an In review
//     ticket sends it back to Ready with a note (pr.ci_failed); a cancelled check never ran to a
//     verdict, so the PR stays pending and the ticket only gets a note (PLA-205);
//   branches → heads (stale_for_head), merges and deletions in the registry.
// Every write is idempotent through request_id, so a tick may repeat without harm.
// The token comes from the env var named in settings.github.token_env (default GITHUB_TOKEN); that
// variable keeps priority over the file. Next is ~/.config/plania/github-token (PLANIA_GITHUB_TOKEN_FILE
// overrides the path): one trimmed line, re-read when the mtime or size changes. `gh auth token` runs
// only when PLANIA_GH_FALLBACK=1, detached in its own process group, and a timeout kills the group.
// A success is cached for 10 minutes. A failure is not retried for an hour, and that error says
// `gh auth token` failed (timeout, missing, exit, or empty) rather than only that the file is empty.
// The clock is deps.now.
// The token is never written to the log, an event or poll_state.

export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> }>;

type Pr = {
  number: number;
  html_url: string;
  title: string;
  state: "open" | "closed";
  body: string | null;
  merged_at: string | null;
  merge_commit_sha: string | null;
  updated_at: string;
  head: { sha: string; ref: string };
  base: { ref: string };
};
type CheckRuns = { check_runs: { name: string; status: string; conclusion: string | null; html_url: string; head_sha: string }[] };
// The combined commit status (legacy statuses, e.g. a deploy bot). GitHub answers state "pending" with
// total_count 0 when a commit has no statuses at all, so only the statuses themselves are read.
type CombinedStatus = { state?: string; total_count?: number; statuses?: { context: string; state: string; target_url: string | null }[] };
type Review = { id: number; state: string; submitted_at?: string | null };
// Reviews that ask Taller for something. An approval needs no wake.
const REVIEW_WAKES = ["CHANGES_REQUESTED", "COMMENTED"];
type Branch = { name: string; commit: { sha: string } };
type Compare = { status: "ahead" | "behind" | "identical" | "diverged"; ahead_by?: number; behind_by?: number; commits?: { sha: string }[]; files?: { filename: string; status: string }[] };

export type GithubDeps = {
  fetch: Fetch;
  now?: Date;
  env?: Record<string, string | undefined>;
  /** Test seam: the token file, already read. Production stats ~/.config/plania/github-token. */
  tokenFile?: () => { token: string | null; modeNote?: string | null };
  /** Test seam: replaces `gh auth token`. Production is runInGroup. */
  ghRun?: GroupRun;
  /** Test seam: overrides PLANIA_GH_FALLBACK. */
  fallback?: boolean;
};

const GH_OK_MS = 10 * 60 * 1000;
const GH_FAIL_MS = 60 * 60 * 1000;
const GH_AUTH_TIMEOUT_MS = 5_000;
type GhAuthFailure = "timeout" | "missing" | "exit" | "empty";
let ghAuthCache: { at: number; token: string | null; failure?: GhAuthFailure } | null = null;

function ghTriedAndFailed(gap: string, failure: GhAuthFailure): string {
  return `${gap}; gh auth token failed (${failure})`;
}

export function resetGithubAuthCache(): void {
  ghAuthCache = null;
}

export function githubTokenGap(envName = "GITHUB_TOKEN"): string {
  return `no token: ${envName} unset, ~/.config/plania/github-token missing or empty`;
}

function ghAuthEnv(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") merged[key] = value;
  }
  merged.PATH = commandPath(merged.PATH);
  merged.GH_PROMPT_DISABLED = "1";
  return merged;
}

// Env var, then the token file, then `gh auth token` (PLANIA_GH_FALLBACK=1, or an install made by first start).
// `source` is the poll_state error when there is no token.
export async function githubToken(deps: GithubDeps, cfg: { token_env?: string }): Promise<{ token: string | null; source: string }> {
  const env = deps.env ?? process.env;
  const envName = cfg.token_env ?? "GITHUB_TOKEN";
  const gap = githubTokenGap(envName);
  const fromEnv = env[envName];
  if (fromEnv) return { token: fromEnv, source: envName };

  const file = deps.tokenFile ? deps.tokenFile() : readTokenFile(undefined, env);
  const fromFile = oneLine(file.token);
  if (fromFile) return { token: fromFile, source: "~/.config/plania/github-token" };

  // PLA-I2-5: on for an install made by first start (ghLoginOn), else only with PLANIA_GH_FALLBACK=1.
  const fallback = deps.fallback ?? ghLoginOn(env as NodeJS.ProcessEnv);
  if (!fallback) return { token: null, source: gap };

  const now = deps.now?.getTime() ?? Date.now();
  if (ghAuthCache) {
    const age = now - ghAuthCache.at;
    if (age >= 0 && ghAuthCache.token && age < GH_OK_MS) return { token: ghAuthCache.token, source: "gh auth token" };
    if (age >= 0 && !ghAuthCache.token && age < GH_FAIL_MS) return { token: null, source: ghTriedAndFailed(gap, ghAuthCache.failure ?? "exit") };
  }

  const run = deps.ghRun ?? runInGroup;
  const result = await run("gh", ["auth", "token"], { timeoutMs: GH_AUTH_TIMEOUT_MS, env: ghAuthEnv(env), maxBuffer: 64 * 1024 });
  const token = result.ok ? oneLine(result.stdout) : null;
  const failure: GhAuthFailure | undefined = token ? undefined : result.ok ? "empty" : result.reason;
  ghAuthCache = { at: now, token, failure };
  return token ? { token, source: "gh auth token" } : { token: null, source: ghTriedAndFailed(gap, failure ?? "exit") };
}

const API = "https://api.github.com";
const KEY_LINE = /^\s*Plania(?:-Task)?:\s*([A-Z][A-Z0-9]{1,5}-[A-Z0-9-]+)\s*$/im;

function systemCtx(requestId: string, tool: string): Ctx {
  return { actor: { ...SYSTEM_ACTOR, machine: "poller" }, system: true, requestId, tool };
}

async function gh(deps: GithubDeps, token: string, path: string, etag?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "plania" };
  if (etag) headers["If-None-Match"] = etag;
  const res = await deps.fetch(`${API}${path}`, { headers });
  if (res.status === 304) return { status: 304 as const, data: null, etag };
  if (res.status === 404) return { status: 404 as const, data: null, etag: undefined };
  if (res.status >= 400) throw new Error(`GitHub ${res.status} on ${path}`);
  return { status: 200 as const, data: await res.json(), etag: res.headers.get("etag") ?? undefined };
}

// The poller's own rows (poll_state, pull_requests, branches) change outside writeTx: each change is a
// store write of its own, with no request id and no event.
const write = (db: Db, projectId: string, fn: (uow: UnitOfWork) => Promise<unknown>) => storeOf(db).write(projectId, {}, fn);
const branchSeen = (db: Db, projectId: string, name: string, patch: Parameters<typeof touchBranch>[3]) =>
  write(db, projectId, (uow) => touchBranch(uow.sql, projectId, name, patch));

// PLA-46: the whole branch list, page by page. GitHub pages at 100; plania had 110 branches, and every one past
// page 1 (main and sandbox among them) kept its old head for good. complete is false when a page failed or the cap
// was hit: the heads read still count, but nothing is marked deleted from a partial read.
const BRANCH_PAGE = 100;
const BRANCH_PAGES_MAX = 20;
export async function remoteBranches(deps: GithubDeps, token: string, repo: string): Promise<{ heads: Map<string, string>; complete: boolean }> {
  const heads = new Map<string, string>();
  for (let page = 1; page <= BRANCH_PAGES_MAX; page++) {
    let r: Awaited<ReturnType<typeof gh>>;
    try {
      r = await gh(deps, token, `/repos/${repo}/branches?per_page=${BRANCH_PAGE}&page=${page}`);
    } catch {
      return { heads, complete: false };
    }
    if (r.status !== 200) return { heads, complete: false };
    const list = r.data as Branch[];
    for (const b of list) heads.set(b.name, b.commit.sha);
    if (list.length < BRANCH_PAGE) return { heads, complete: true };
  }
  return { heads, complete: false };
}

async function cursorOf(db: Db, projectId: string): Promise<Record<string, unknown>> {
  const row = await readerOf(db).get("pollState", { projectId, source: "github" });
  return row?.cursor ?? {};
}

async function saveCursor(db: Db, projectId: string, cursor: Record<string, unknown>, error: string | null) {
  await write(db, projectId, async (uow) => {
    const at = { projectId, source: "github" };
    if (await uow.get("pollState", at)) await uow.update("pollState", at, { cursor, polledAt: uow.now, error });
    else await uow.insert("pollState", { ...at, cursor, polledAt: uow.now, error });
  });
}

// Which ticket a PR belongs to: the row's link, a ticket with that pr_url, or a Plania: KEY line.
async function linkPr(db: Db, p: Project, pr: Pr, current: { taskId: string | null } | undefined): Promise<Task | undefined> {
  const store = readerOf(db);
  if (current?.taskId) {
    const t = await store.get("tasks", { id: current.taskId });
    if (t) return t;
  }
  const byUrl = await store.get("tasks", { projectId: p.id, prUrl: pr.html_url });
  if (byUrl) return byUrl;
  const m = KEY_LINE.exec(pr.body ?? "");
  if (m) return findTask(db, p.id, m[1]!);
  return undefined;
}

async function trailerKey(deps: GithubDeps, token: string, repo: string, pr: Pr): Promise<string | undefined> {
  const r = await gh(deps, token, `/repos/${repo}/pulls/${pr.number}/commits?per_page=50`);
  if (r.status !== 200) return undefined;
  for (const c of r.data as { commit: { message: string } }[]) {
    const m = KEY_LINE.exec(c.commit.message);
    if (m) return m[1];
  }
  return undefined;
}

// PLA-14: a PR head's CI from its check runs and its commit statuses. failure if any is red, success if every one
// is green, pending while any runs, and none when the head has no check run and no status at all (a repo with no
// CI): that is not "tests running", so it never holds Aprobar. Only a change of state is written; success and
// failure also add a ci result, and a failure on an In review ticket sends it back to Ready.
// PLA-205: a cancelled check run reached no verdict (GitHub found no runner for the job and no step ran, someone
// stopped it, or a newer run replaced it), so it is neither red nor green: the head stays pending until a re-run
// passes or fails, and notRun names the check. A real failure beside it is still red and is the one named.
export type CiState = "pending" | "success" | "failure" | "none";
const RED_CONCLUSIONS = ["failure", "timed_out", "action_required"];
export function ciStateOf(runs: CheckRuns["check_runs"], statuses: NonNullable<CombinedStatus["statuses"]>): {
  state: CiState;
  failed: { name: string; why: string; url: string | null } | null;
  notRun: { name: string; url: string | null } | null;
  url: string | null;
  count: number;
} {
  const count = runs.length + statuses.length;
  if (count === 0) return { state: "none", failed: null, notRun: null, url: null, count };
  const run = runs.find((r) => r.status === "completed" && RED_CONCLUSIONS.includes(r.conclusion ?? ""));
  const status = statuses.find((x) => x.state === "failure" || x.state === "error");
  const failed = run ? { name: run.name, why: run.conclusion ?? "failure", url: run.html_url } : status ? { name: status.context, why: status.state, url: status.target_url } : null;
  const cancelled = failed ? undefined : runs.find((r) => r.status === "completed" && r.conclusion === "cancelled");
  const notRun = cancelled ? { name: cancelled.name, url: cancelled.html_url } : null;
  const green =
    runs.every((r) => r.status === "completed" && ["success", "neutral", "skipped"].includes(r.conclusion ?? "")) && statuses.every((x) => x.state === "success");
  const url = failed?.url ?? notRun?.url ?? runs[0]?.html_url ?? statuses[0]?.target_url ?? null;
  return { state: failed ? "failure" : green ? "success" : "pending", failed, notRun, url, count };
}

/** PLA-187: the step's last move was the red-check bounce (pr.ci_failed, then In review → Ready). */
export async function bouncedByCi(db: Db, taskId: string): Promise<boolean> {
  const last = await readerOf(db).find("events", { taskId, type: ["task.status", "pr.ci_failed"] }, { orderBy: [{ column: "id", desc: true }], limit: 2 });
  const [move, cause] = last;
  return move?.type === "task.status" && move.payload.from === ST.inReview && move.payload.to === ST.ready && cause?.type === "pr.ci_failed";
}

async function pollCi(
  db: Db,
  p: Project,
  deps: GithubDeps,
  token: string,
  pr: { number: number; url: string; sha: string; ref: string },
  task: Task,
  first: boolean,
  summary: Record<string, number>,
): Promise<void> {
  const repo = p.settings.github!.repo;
  const runs = await gh(deps, token, `/repos/${repo}/commits/${pr.sha}/check-runs?per_page=50`);
  if (runs.status !== 200) return;
  const combined = await gh(deps, token, `/repos/${repo}/commits/${pr.sha}/status?per_page=100`);
  const list = (runs.data as CheckRuns).check_runs ?? [];
  const statuses = combined.status === 200 && Array.isArray((combined.data as CombinedStatus).statuses) ? (combined.data as CombinedStatus).statuses! : [];
  const { state: ciState, failed, notRun, url, count } = ciStateOf(list, statuses);
  const where = { projectId: p.id, repo, number: pr.number };
  const row = await readerOf(db).get("pullRequests", where);
  // PLA-205: a check that did not run moves nothing, and the PR may already read pending (the job was queued), so
  // the step's log is where it is said: one note per head and check, replayed by its request id on later ticks.
  if (notRun) {
    await setTask(
      db,
      { project: p.slug, key: task.key, note: `CI did not run on PR #${pr.number} (${notRun.name}: cancelled). Nothing failed: the check needs a re-run` },
      systemCtx(`gh:${repo}#${pr.number}:ci_not_run:${pr.sha}:${notRun.name}`, "jobs.github"),
    );
  }
  if (row?.ciState === ciState && !first) return;
  await write(db, p.id, (uow) => uow.update("pullRequests", where, { ciState, ciUrl: url }));
  if (ciState !== "success" && ciState !== "failure") return;
  await addResult(
    db,
    {
      project: p.slug,
      key: task.key,
      kind: "ci",
      verdict: ciState === "success" ? "pass" : "fail",
      cite: failed ? `${failed.name}: ${failed.why}` : `${count} checks green`,
      url: url ?? undefined,
      commit: pr.sha,
      branch: pr.ref,
    },
    systemCtx(`gh:${repo}#${pr.number}:ci:${pr.sha}:${ciState}`, "jobs.github"),
  );
  summary.ci!++;
  // PLA-187: a step a red check sent back from review returns to it once that PR is green again (a flaky job re-run,
  // or a fix pushed with nobody claiming the step). Only when its last move was that bounce: a step someone sent back
  // for other reasons, or claimed since, stays where it is.
  if (ciState === "success" && task.status === ST.ready && (await bouncedByCi(db, task.id))) {
    await setTask(
      db,
      { project: p.slug, key: task.key, status: ST.inReview, note: `CI green again on PR #${pr.number}; back in review` },
      systemCtx(`gh:${repo}#${pr.number}:ci_green:${pr.sha}:${task.version}`, "jobs.github"),
    );
  }
  if (ciState === "failure" && task.status === "In review") {
    await writeTx(db, p, systemCtx(`gh:${repo}#${pr.number}:ci_failed:${pr.sha}`, "jobs.github"), async (_tx, emit) => {
      await emit("pr.ci_failed", task, { pr: pr.url, sha: pr.sha, url: failed!.url, check: failed!.name });
    });
    await setTask(
      db,
      { project: p.slug, key: task.key, status: "Ready", note: `CI red on PR #${pr.number} (${failed!.name}); back from review` },
      systemCtx(`gh:${repo}#${pr.number}:ci_back:${pr.sha}`, "jobs.github"),
    );
  }
}

export async function pollGithubProject(db: Db, p: Project, deps: GithubDeps): Promise<Record<string, number>> {
  const cfg = p.settings.github;
  if (!cfg?.repo) return {};
  const { token, source } = await githubToken(deps, cfg);
  const summary: Record<string, number> = { prs: 0, linked: 0, merged: 0, released: 0, ci: 0, branches: 0 };
  if (!token) {
    await saveCursor(db, p.id, await cursorOf(db, p.id), source);
    return summary;
  }
  const cursor = await cursorOf(db, p.id);
  try {
    // 1. Pull requests, newest change first.
    const pulls = await gh(deps, token, `/repos/${cfg.repo}/pulls?state=all&sort=updated&direction=desc&per_page=50`, cursor.pulls_etag as string | undefined);
    const seen = new Set<number>();
    if (pulls.status === 200) {
      // PLA-192: the list's new ETag is kept only once every PR in it was stored. Saved before, a pass that threw
      // partway (the catch saves the cursor) made the next reads answer 304, and the PRs after the failure (a merge
      // among them) were never seen until some PR changed the list again.
      for (const pr of pulls.data as Pr[]) {
        const prKey = { projectId: p.id, repo: cfg.repo, number: pr.number };
        const current = await readerOf(db).get("pullRequests", prKey);
        if (current && current.ghUpdatedAt && current.ghUpdatedAt.getTime() >= new Date(pr.updated_at).getTime() && current.taskId) continue;
        let task = await linkPr(db, p, pr, current);
        if (!task && pr.state === "open" && !current) {
          const key = await trailerKey(deps, token, cfg.repo, pr);
          if (key) task = await findTask(db, p.id, key);
        }
        const state = pr.merged_at ? "merged" : pr.state === "open" ? "open" : "closed";
        // 2.11 (PLA-02): an open PR's merge_commit_sha is GitHub's throwaway test merge; kept only once merged.
        const mergeSha = pr.merged_at ? pr.merge_commit_sha : null;
        const fields = {
          title: pr.title,
          taskId: task?.id ?? null,
          state,
          headSha: pr.head.sha,
          headBranch: pr.head.ref,
          baseBranch: pr.base.ref,
          mergedAt: pr.merged_at ? new Date(pr.merged_at) : null,
          mergeSha,
          ghUpdatedAt: new Date(pr.updated_at),
        };
        await write(db, p.id, async (uow) => {
          if (await uow.get("pullRequests", prKey)) await uow.update("pullRequests", prKey, { ...fields, updatedAt: uow.now });
          else await uow.insert("pullRequests", { ...prKey, url: pr.html_url, ...fields });
        });
        summary.prs!++;
        // PLA-I36-10: how many files an open PR changes (the list does not say; the PR does). Only on a change.
        if (state === "open" && task) {
          try {
            const one = await gh(deps, token, `/repos/${cfg.repo}/pulls/${pr.number}`);
            const files = one.status === 200 ? (one.data as { changed_files?: unknown }).changed_files : undefined;
            if (typeof files === "number") await write(db, p.id, (uow) => uow.update("pullRequests", prKey, { changedFiles: files }));
          } catch {
            // The count is a nicety; the poll goes on without it.
          }
        }
        // 2.7: the feed hears a PR open, merge or close once. A first poll that meets an already
        // merged or closed PR says nothing, so history does not flood the digest.
        const prEvent = !current ? (state === "open" ? "pr.opened" : null) : current.state !== state && state !== "open" ? (state === "merged" ? "pr.merged" : "pr.closed") : null;
        if (prEvent) {
          const linked = task ? { id: task.id, key: task.key } : null;
          await writeTx(db, p, systemCtx(`gh:${cfg.repo}#${pr.number}:${state}`, "jobs.github"), async (_tx, emit) => {
            await emit(prEvent, linked, {
              repo: cfg.repo,
              number: pr.number,
              url: pr.html_url,
              title: pr.title,
              head_branch: pr.head.ref,
              base_branch: pr.base.ref,
              task_key: task?.key ?? null,
            });
          });
          summary.pr_events = (summary.pr_events ?? 0) + 1;
        }
        await branchSeen(db, p.id, pr.head.ref, { headSha: pr.head.sha, headAt: new Date(pr.updated_at), prNumber: pr.number, ...(pr.merged_at ? { mergedAt: new Date(pr.merged_at) } : {}) });
        if (!task) continue;
        if (!task.prUrl || task.branch !== pr.head.ref) {
          await setTaskLinks(db, { project: p.slug, key: task.key, pr_url: pr.html_url, ...(task.kind === "ticket" ? { branch: pr.head.ref } : {}) }, systemCtx(`gh:${cfg.repo}#${pr.number}:links:${pr.updated_at}`, "jobs.github"));
          summary.linked!++;
        }
        // A merged PR moves every In review ticket it carries: the linked one and the phases sharing its url.
        if (state === "merged") {
          const sharing = await readerOf(db).find("tasks", { projectId: p.id, prUrl: pr.html_url, status: "In review" }, { orderBy: [{ column: "key" }] });
          const moving = [...(task.status === "In review" ? [task] : []), ...sharing.filter((t) => t.id !== task!.id)];
          for (const t of moving) {
            await setTask(
              db,
              { project: p.slug, key: t.key, status: "Merged", note: `PR #${pr.number} merged into ${pr.base.ref} (${mergeSha?.slice(0, 7)})` },
              systemCtx(`gh:${cfg.repo}#${pr.number}:merged:${mergeSha}${t.id === task.id ? "" : `:${t.key}`}`, "jobs.github"),
            );
            summary.merged!++;
          }
        }
        // PLA-I31-1: a new review asking for changes (or commenting) on an open linked PR is said once
        // (pr.reviewed, keyed by the review id), which wakes Taller on the ticket. Read only when the PR moved.
        if (state === "open") {
          const reviews = await gh(deps, token, `/repos/${cfg.repo}/pulls/${pr.number}/reviews?per_page=50`);
          if (reviews.status === 200 && Array.isArray(reviews.data)) {
            const latest = (reviews.data as Review[])
              .filter((r) => REVIEW_WAKES.includes(r.state) && r.submitted_at)
              .sort((a, b) => b.submitted_at!.localeCompare(a.submitted_at!))[0];
            if (latest) {
              await writeTx(db, p, systemCtx(`gh:${cfg.repo}#${pr.number}:review:${latest.id}`, "jobs.github"), async (_tx, emit) => {
                await emit("pr.reviewed", { id: task!.id, key: task!.key }, { pr: pr.html_url, review_id: latest.id, state: latest.state, submitted_at: latest.submitted_at });
              });
              summary.reviews = (summary.reviews ?? 0) + 1;
            }
          }
        }
        // 2. Check runs on open linked PRs.
        if (state === "open") {
          await pollCi(db, p, deps, token, { number: pr.number, url: pr.html_url, sha: pr.head.sha, ref: pr.head.ref }, task, !current, summary);
          seen.add(pr.number);
        }
      }
      cursor.pulls_etag = pulls.etag;
    }

    // PLA-14: a GitHub check finishing does not touch the PR's updated_at, and the list may answer 304, so an open
    // linked PR still stored as pending (or never checked) is asked again here. A head with no CI at all becomes none.
    const waiting = (await readerOf(db).find("pullRequests", { projectId: p.id, repo: cfg.repo, state: "open" })).filter(
      (pr) => pr.taskId !== null && (pr.ciState === null || pr.ciState === "pending" || pr.ciState === "failure"),
    );
    for (const row of waiting) {
      if (seen.has(row.number) || !row.headSha || !row.headBranch) continue;
      const task = await readerOf(db).get("tasks", { id: row.taskId! });
      if (!task) continue;
      // PLA-187: a re-run that turns a red check green touches neither the PR nor its head, so a red PR is asked
      // again too, but only while its step waits on that bounce (two calls a tick per such PR, none otherwise).
      if (row.ciState === "failure" && !(task.status === ST.ready && (await bouncedByCi(db, task.id)))) continue;
      await pollCi(db, p, deps, token, { number: row.number, url: row.url, sha: row.headSha, ref: row.headBranch }, task, false, summary);
    }

    // 3. Branch heads and deletions for the branches the project knows (the release's two included, and
    // PLA-I56-1 the release branch of a project that may release by branch).
    const release = p.settings.release;
    const wanted = [...(release ? [release.from, release.into] : []), ...(mayReleaseByBranch(p) ? [releaseBranchOf(p)] : [])];
    if (wanted.length) {
      const have = new Set((await readerOf(db).find("branches", { projectId: p.id })).map((b) => b.name));
      for (const name of new Set(wanted)) if (!have.has(name)) await branchSeen(db, p.id, name, {});
    }
    const known = await readerOf(db).find("branches", { projectId: p.id });
    if (known.length) {
      // PLA-46: every page, not only the first hundred (the old single-page etag is dropped).
      delete cursor.branches_etag;
      const { heads: remote, complete } = await remoteBranches(deps, token, cfg.repo);
      if (remote.size > 0 || complete) {
        for (const b of known) {
          const sha = remote.get(b.name);
          if (sha && sha !== b.headSha) {
            await branchSeen(db, p.id, b.name, { headSha: sha, headAt: deps.now ?? new Date(), deletedAt: null });
            summary.branches!++;
          } else if (!sha && complete && !b.deletedAt && (b.headSha || b.prNumber)) {
            await branchSeen(db, p.id, b.name, { deletedAt: deps.now ?? new Date() });
            await writeTx(db, p, systemCtx(`gh:${cfg.repo}:branch_deleted:${b.name}`, "jobs.github"), async (_tx, emit) => {
              await emit("branch.deleted", null, { branch: b.name });
            });
          }
        }
      }
    }

    // 2.10: the release step. Compare into...from once per pair of heads; when into comes to
    // contain from, the step is shipped (release.shipped) and the deploy poller does the rest.
    if (release) summary.release_shipped = await pollRelease(db, p, deps, token, cfg.repo, cursor);

    // PLA-07: a ticket can reach In review after its PR was already read as merged. The loop above
    // skips that PR (same updated_at, or a 304), so move those tickets from the stored rows. PLA-187: also a Ready or
    // Backlog ticket whose PR merged after its last move, and the In review phases of an initiative whose PR merged.
    summary.merged! += await mergeLateReviews(db, p, cfg.repo);
    // PLA-03: a merged PR whose ticket has not reached In review (and that mergeLateReviews did not move, PLA-187) is
    // said once, never moved.
    summary.drift = await flagStatusDrift(db, p, cfg.repo);

    // PLA-I74-8: with the host set and no host token, the host's own commit statuses on the release branch say
    // whether production built, failed or still builds.
    summary.host = await pollHostStatuses(db, p, deps, token, cfg.repo);

    // 4. Merged tickets whose merge commit the release target now contains.
    summary.released = await releaseMerged(db, p, async (merge, env) => {
      const cacheKey = `cmp:${merge}:${env}`;
      const cache = (cursor.compare as Record<string, boolean> | undefined) ?? {};
      if (cacheKey in cache) return cache[cacheKey]!;
      const r = await gh(deps, token, `/repos/${cfg.repo}/compare/${merge}...${env}`);
      const contains = r.status === 200 && ["ahead", "identical"].includes((r.data as Compare).status);
      cursor.compare = { ...cache, [cacheKey]: contains };
      return contains;
    });
    // PLA-I56-1: released code tickets with nothing left open close by the rule.
    summary.closed = await closeReleased(db, p);
    await saveCursor(db, p.id, cursor, null);
  } catch (e) {
    await saveCursor(db, p.id, cursor, e instanceof Error ? e.message : String(e));
    throw e;
  }
  return summary;
}

async function pollRelease(db: Db, p: Project, deps: GithubDeps, token: string, repo: string, cursor: Record<string, unknown>): Promise<number> {
  const r = p.settings.release!;
  const heads = await readerOf(db).find("branches", { projectId: p.id, name: [r.from, r.into] });
  const fromHead = heads.find((b) => b.name === r.from)?.headSha;
  const intoHead = heads.find((b) => b.name === r.into)?.headSha;
  if (!fromHead || !intoHead) return 0;
  const prev = await releaseCompareOf(db, p.id);
  const key = compareKey(fromHead, intoHead);
  if (prev?.key === key) return 0;
  let next: ReleaseCompare;
  if (fromHead === intoHead) next = { key, from_head: fromHead, into_head: intoHead, ahead: 0, behind_by: 0, status: "identical", contains: true, commits: [] };
  else {
    const res = await gh(deps, token, `/repos/${repo}/compare/${intoHead}...${fromHead}`);
    if (res.status !== 200) return 0;
    const c = res.data as Compare;
    next = {
      key,
      from_head: fromHead,
      into_head: intoHead,
      ahead: c.ahead_by ?? 0,
      // PLA-I41-7: kept from the same response, so the brief can tell a diverged into (main has
      // commits from lacks) from a plain ahead. No extra request.
      behind_by: c.behind_by ?? 0,
      status: c.status,
      contains: c.status === "behind" || c.status === "identical",
      commits: (c.commits ?? []).slice(-50).map((x) => x.sha.slice(0, 7)),
      // PLA-82 (F-32): the database migrations the release adds, from the same response (no extra request).
      migration_files: migrationFiles(c.files ?? []),
    };
  }
  // Shipped: the last compare had from ahead, this one finds it inside into.
  const shipped = !!prev && !prev.contains && prev.ahead > 0 && next.contains;
  if (shipped) {
    next.shipped_at = (deps.now ?? new Date()).toISOString();
    const plan = await releasePlan(db, p);
    await writeTx(db, p, systemCtx(`gh:${repo}:release.shipped:${fromHead}:${intoHead}`, "jobs.github"), async (_tx, emit) => {
      await emit("release.shipped", null, { from: { branch: r.from, head_sha: prev.from_head }, into: { branch: r.into, head_sha: intoHead }, env: r.env, tickets: plan?.tickets.map((t) => t.key) ?? [] });
    });
  }
  cursor.release = next;
  // Saved now so releasePlan (and the inbox) read it before the tick ends.
  await saveCursor(db, p.id, cursor, null);
  return shipped ? 1 : 0;
}

// The project's tickets matching `where`, each with every merged PR of the repo that carries it (linked to the
// ticket, or the same pr_url), in key order.
async function withMergedPr(db: Db, p: Project, repo: string, where: Where<"tasks">) {
  const store = readerOf(db);
  const merged = await store.find("pullRequests", { projectId: p.id, repo, state: "merged" });
  const tickets = await store.find("tasks", { ...where, projectId: p.id }, { orderBy: [{ column: "key" }] });
  return tickets.flatMap((t) => merged.filter((pr) => pr.taskId === t.id || (t.prUrl !== null && pr.url === t.prUrl)).map((pr) => ({ t, pr })));
}

// In review tickets whose PR is already stored as merged (linked to the ticket, or the same pr_url)
// move to Merged as the system, with the note the live path writes. No GitHub call.
// PLA-187: two more shapes follow the merge here, so shipped work stops counting as queued:
// - a Ready or Backlog ticket whose PR merged after its last status change (a red check sent it back from review, or
//   it never went through finish). A PR merged before that change is old work the step was reopened from: it stays a
//   drift (flagStatusDrift) and the owner decides;
// - an In review phase with no PR of its own under an initiative whose PR merged (one PR per initiative).
export async function mergeLateReviews(db: Db, p: Project, repo: string): Promise<number> {
  const store = readerOf(db);
  const merged = await store.find("pullRequests", { projectId: p.id, repo, state: "merged" });
  const prsOf = (t: Task) => merged.filter((pr) => pr.taskId === t.id || (t.prUrl !== null && pr.url === t.prUrl));
  const candidates = await store.find("tasks", { projectId: p.id, status: [ST.inReview, ST.ready, ST.backlog, ST.inProgress, ST.needsOwner] }, { orderBy: [{ column: "key" }] });
  // The moves away from Merged, Released or Done of the steps being worked, read once (the old «not exists» subquery).
  const working = candidates.filter((t) => t.kind === "ticket" && (t.status === ST.inProgress || t.status === ST.needsOwner)).map((t) => t.id);
  const shipped: string[] = [ST.merged, ST.released, ST.done];
  const reopened = working.length ? (await store.find("events", { taskId: working, type: "task.status" })).filter((e) => shipped.includes(String(e.payload.from))) : [];
  const own = candidates.flatMap((t) =>
    prsOf(t)
      .filter((pr) => {
        if (t.status === ST.inReview) return true;
        if (t.kind !== "ticket") return false;
        if (t.status === ST.ready || t.status === ST.backlog) return !!pr.mergedAt && pr.mergedAt.getTime() > (t.statusChangedAt ?? t.createdAt).getTime();
        // In progress or Needs owner: not reopened after the merge.
        return !reopened.some((e) => e.taskId === t.id && (!pr.mergedAt || e.createdAt.getTime() > pr.mergedAt.getTime()));
      })
      .map((pr) => ({ t, pr })),
  );
  const initiatives = new Map((await store.find("tasks", { projectId: p.id, kind: "initiative" })).map((i) => [i.id, i]));
  const phases = candidates
    .filter((t) => t.kind === "ticket" && t.status === ST.inReview && t.prUrl === null && t.parentId !== null && initiatives.has(t.parentId))
    .flatMap((t) => prsOf(initiatives.get(t.parentId!)!).map((pr) => ({ t, pr })));
  const seen = new Set<string>();
  for (const { t, pr } of [...own, ...phases]) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    if (t.status === ST.inProgress || t.status === ST.needsOwner) await yieldToMerge(db, p, t, pr.number);
    await setTask(
      db,
      { project: p.slug, key: t.key, status: "Merged", note: `PR #${pr.number} merged into ${pr.baseBranch ?? "?"} (${pr.mergeSha?.slice(0, 7) ?? "?"})` },
      systemCtx(`gh:${repo}#${pr.number}:merged-late:${t.key}:${t.version}`, "jobs.github"),
    );
  }
  return seen.size;
}

// PLA-198: a step still being worked (In progress, its finish refused) or waiting on the owner when its PR merged on
// GitHub: the merge wins. The live run on it is stopped, and its open questions close as answered by the merge, so the
// owner is not asked what to do with work already shipped. The move to Merged (mergeLateReviews) ends the lease.
// A step reopened after that merge (a task.status away from Merged, Released or Done) is old work: it stays a drift.
export const MERGE_ANSWER = "PR merged on GitHub";
async function yieldToMerge(db: Db, p: Project, t: Task, prNumber: number): Promise<void> {
  const live = await readerOf(db).find("agentRuns", { projectId: p.id, taskKey: t.key, status: ["starting", "running"] });
  if (live.length) {
    // Loaded here: the runner's modules import the jobs.
    const { stopRun } = await import("../runner/runner.js");
    const reason = `PR #${prNumber} merged on GitHub`;
    for (const r of live) {
      // A run this process supervises gets its signal; one another process supervises reads stop_requested.
      if (!stopRun(r.id, reason)) await write(db, p.id, (uow) => uow.update("agentRuns", { id: r.id, status: ["starting", "running"] }, { stopRequested: reason }));
    }
  }
  await writeTx(db, p, systemCtx(`gh:pr#${prNumber}:merge-wins:${t.key}:${t.version}`, "jobs.github"), async (tx, emit) => {
    const uow = uowOf(tx);
    const open = await uow.update("questions", { taskId: t.id, answeredAt: null }, { answer: MERGE_ANSWER, answeredBy: { ...SYSTEM_ACTOR, machine: "poller" }, answeredAt: uow.now });
    for (const q of open) await emit("question.answered", { id: t.id, key: t.key }, { question_id: q.id, answer: MERGE_ANSWER, by_merge: true });
    await emit("pr.merge_wins", { id: t.id, key: t.key }, { number: prNumber, from: t.status, stopped_runs: live.map((r) => r.id), closed_questions: open.length });
  });
}

// PLA-207: before the fix, a merged step of a project that releases by branch waited for a deploy that never comes;
// after an hour the watchdog asked the owner to «connect the service that publishes» and the ask moved the step from
// Merged to Needs owner, where the release rule never looks, so even a published step stayed there. On such a project
// every card the system raised on a Merged step was that wrong one: it is withdrawn (closed as answered by the
// system) and the step goes back to Merged, for releaseMerged to release on this same pass. A step that has any other
// open question (a person's, or the system's on another status) is left for the owner.
export const WITHDRAWN_DEPLOY_CARD = "Withdrawn: this project publishes by branch, with no deploy service to wait for";
export async function withdrawDeployCards(db: Db, p: Project): Promise<number> {
  const store = readerOf(db);
  const waiting = await store.find("tasks", { projectId: p.id, kind: "ticket", status: ST.needsOwner }, { orderBy: [{ column: "key" }] });
  const asked = waiting.length ? await store.find("questions", { taskId: waiting.map((t) => t.id), answeredAt: null }) : [];
  // At least one open question, and every open one is the system's, asked while the step was Merged.
  const stuck = waiting.filter((t) => {
    const mine = asked.filter((q) => q.taskId === t.id);
    return mine.length > 0 && mine.every((q) => q.askedBy.session_id === SYSTEM_ACTOR.session_id && q.statusBefore === ST.merged);
  });
  for (const t of stuck) {
    await writeTx(db, p, systemCtx(`deploy-card-withdrawn:${t.key}:${t.version}`, "jobs.release"), async (tx, emit) => {
      const uow = uowOf(tx);
      const open = await uow.update("questions", { taskId: t.id, answeredAt: null }, { answer: WITHDRAWN_DEPLOY_CARD, answeredBy: { ...SYSTEM_ACTOR, machine: "poller" }, answeredAt: uow.now });
      for (const q of open) await emit("question.answered", { id: t.id, key: t.key }, { question_id: q.id, answer: WITHDRAWN_DEPLOY_CARD, withdrawn: true });
    });
    await setTask(
      db,
      { project: p.slug, key: t.key, status: ST.merged, note: "Back to Merged: the no-deploy card was wrong for a project that publishes by branch (PLA-207)." },
      systemCtx(`deploy-card-merged:${t.key}:${t.version}`, "jobs.release"),
    );
  }
  return stuck.length;
}

// PLA-198: the one GitHub read the watchdog makes before it wakes anyone on a step: is the step's PR merged already?
// The poller may be up to a minute behind the owner's merge, and a wake in that minute started a run on shipped work.
// A merged PR is stored and followed here (mergeLateReviews); true when the step is Merged after it.
export async function followMergeNow(db: Db, p: Project, key: string, deps: GithubDeps): Promise<boolean> {
  const repo = p.settings.github?.repo;
  if (!repo) return false;
  const t = await findTask(db, p.id, key);
  if (!t || t.kind !== "ticket") return false;
  const [row] = (await readerOf(db).find("pullRequests", { projectId: p.id, repo }, { orderBy: [{ column: "updatedAt", desc: true }] })).filter(
    (pr) => pr.taskId === t.id || pr.url === (t.prUrl ?? "") || (!!t.branch && pr.headBranch === t.branch),
  );
  const number = row?.number ?? Number(/\/pull\/(\d+)/.exec(t.prUrl ?? "")?.[1] ?? NaN);
  if (!Number.isFinite(number)) return false;
  const { token } = await githubToken(deps, p.settings.github!);
  if (!token) return false;
  const one = await gh(deps, token, `/repos/${repo}/pulls/${number}`);
  const pr = one.status === 200 ? (one.data as Pr) : null;
  if (!pr?.merged_at) return false;
  const mergedAt = new Date(pr.merged_at);
  await write(db, p.id, async (uow) => {
    const at = { projectId: p.id, repo, number };
    const had = await uow.get("pullRequests", at);
    if (had) await uow.update("pullRequests", at, { state: "merged", taskId: had.taskId ?? t.id, mergedAt, mergeSha: pr.merge_commit_sha, headSha: pr.head.sha, updatedAt: uow.now });
    else await uow.insert("pullRequests", { ...at, url: pr.html_url, title: pr.title, taskId: t.id, state: "merged", headSha: pr.head.sha, headBranch: pr.head.ref, baseBranch: pr.base.ref, mergedAt, mergeSha: pr.merge_commit_sha });
  });
  await mergeLateReviews(db, p, repo);
  const after = await findTask(db, p.id, key);
  return after?.status === ST.merged;
}

// PLA-03: one pr.status_drift event per (PR, ticket) when a merged PR's ticket (linked, or the same
// pr_url) is still before In review. The request id makes a later tick replay instead of writing again.
// Returns how many tickets are drifting now (the audit says the same as PR_MERGED_TICKET_OPEN).
export async function flagStatusDrift(db: Db, p: Project, repo: string): Promise<number> {
  const rows = await withMergedPr(db, p, repo, { kind: "ticket", status: DRIFT_STATUSES });
  const seen = new Set<string>();
  for (const { t, pr } of rows) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    await writeTx(db, p, systemCtx(`gh:${repo}#${pr.number}:drift:${t.key}`, "jobs.github"), async (_tx, emit) => {
      await emit("pr.status_drift", { id: t.id, key: t.key }, { repo, number: pr.number, url: pr.url, base_branch: pr.baseBranch, status: t.status });
    });
  }
  return seen.size;
}

// PLA-207: releaseBranchOf, mayReleaseByBranch and releasesByBranch moved to deploy-truth.ts (the turn reads them too).
export { mayReleaseByBranch, releaseBranchOf };

// PLA-I74-8: the commit statuses a host posts to GitHub (Vercel, Netlify, Render…), read when the host is set but
// Plania has no token for it. The release branch's head is the production commit: a red status is a failed
// production build (its description is the excerpt; GitHub carries no log), a green one counts once the production
// URL answers, and then the head becomes the release target's commit so Merged tickets move to Released.
// PLA-170: read for every project with a repo, with no setting: a project that publishes through a host it never
// configured in Plania still gets its failed build as a red card. It stands aside only while the Vercel poller reads
// that project's host fine (or has not run yet): with no key, or a key the host refuses, it reads the statuses.
export const HOST_CONTEXT = /vercel|netlify|render|railway|cloudflare|deploy|fly\.io|heroku/i;
// A host posts its status within minutes of a push. A head with no host status for this long is a project with no
// host (a library, a local app): its statuses are not asked again until the head moves. In memory: a restart asks once.
export const HOST_QUIET_MS = 30 * 60_000;
const noHostSince = new Map<string, { sha: string; at: number }>();
export async function pollHostStatuses(db: Db, p: Project, deps: GithubDeps, token: string, repo: string): Promise<number> {
  if (await vercelTargetOf(db, p)) {
    const vercelPoll = await readerOf(db).get("pollState", { projectId: p.id, source: "vercel" });
    if (!vercelPoll?.error) return 0;
  }
  const branch = releaseBranchOf(p);
  const head = await gh(deps, token, `/repos/${repo}/branches/${encodeURIComponent(branch)}`);
  const sha = head.status === 200 ? (head.data as Branch).commit?.sha?.toLowerCase() : undefined;
  if (!sha) return 0;
  // A settled answer for this very commit is not asked again (no status call per minute for a quiet branch).
  const settled = await readDeployTruth(db, p.id);
  if (settled?.provider === "github" && settled.sha === sha && settled.state === "live") return 0;
  const nowMs = (deps.now ?? new Date()).getTime();
  const quiet = noHostSince.get(p.id);
  if (quiet?.sha === sha && nowMs - quiet.at > HOST_QUIET_MS) return 0;
  const combined = await gh(deps, token, `/repos/${repo}/commits/${sha}/status?per_page=100`);
  type HostStatus = { context: string; state: string; target_url: string | null; description?: string | null; created_at?: string; updated_at?: string };
  const list = combined.status === 200 && Array.isArray((combined.data as CombinedStatus).statuses) ? ((combined.data as CombinedStatus).statuses as HostStatus[]) : [];
  const hosts = list.filter((x) => HOST_CONTEXT.test(x.context) && !/preview/i.test(x.context));
  if (!hosts.length) {
    if (quiet?.sha !== sha) noHostSince.set(p.id, { sha, at: nowMs });
    return 0;
  }
  noHostSince.delete(p.id);
  const failed = hosts.find((x) => x.state === "failure" || x.state === "error");
  const green = hosts.every((x) => x.state === "success");
  const main = failed ?? hosts.find((x) => x.state !== "success") ?? hosts[0]!;
  const id = `${main.context}@${sha}`;
  const before = await readDeployTruth(db, p.id);
  // A settled answer for this very commit is not written again (a failed one keeps the fix step it got).
  if (before?.deployment_id === id && (before.state === "live" || (before.state === "error" && !!failed))) return 0;
  const now = deps.now ?? new Date();
  const base = { provider: "github" as const, deployment_id: id, sha, url: main.target_url, created_at: main.updated_at ?? main.created_at ?? now.toISOString() };
  if (failed) {
    const log = [`${failed.context}: ${failed.state}`, failed.description ?? "", failed.target_url ?? ""].filter(Boolean).join("\n");
    await writeDeployTruth(db, p.id, { ...base, state: "error", probe_url: null, probe_status: null, log }, now);
    return 1;
  }
  if (!green) {
    await writeDeployTruth(db, p.id, { ...base, state: "building", probe_url: null, probe_status: null, log: null }, now);
    return 0;
  }
  const probeUrl = await productionUrlOf(db, p, main.target_url);
  const live = probeUrl ? await probeLive(deps.fetch, probeUrl) : { ok: false, status: null };
  await writeDeployTruth(db, p.id, { ...base, state: live.ok ? "live" : "checking", probe_url: probeUrl, probe_status: live.status, log: null }, now);
  if (!live.ok) return 0;
  await setEnv(
    db,
    { project: p.slug, env: p.settings.release_target ?? "prod", commit: sha, commits: [sha], branch, deployed: { provider: "github-status", deployment_id: id, ...(main.target_url ? { url: main.target_url } : {}) } },
    { actor: { ...SYSTEM_ACTOR, machine: "poller" }, requestId: `host-status:${id}`, tool: "jobs.github" },
  );
  return 1;
}

// Merged → Released once the release target contains the merge commit. env mode: the env's commit is
// the merge commit, env_commits lists it, or contains() says so (GitHub compare). branch mode: the
// release branch head is the merge commit or contains() says so.
export async function releaseMerged(db: Db, p: Project, contains?: (mergeSha: string, targetSha: string) => Promise<boolean>): Promise<number> {
  const env = p.settings.release_target ?? "prod";
  const store = readerOf(db);
  const state = await store.get("envStates", { projectId: p.id, env });
  // PLA-170: once a host has said anything about production (deploy truth), the branch alone no longer counts: a red
  // build on the release branch must not read as «En producción».
  const byBranch = await releasesByBranch(db, p);
  // PLA-207: steps a wrong «no deploy» card pulled into Needs owner go back to Merged first, so this pass releases them.
  if (byBranch) await withdrawDeployCards(db, p);
  let target: { label: string; commit: string };
  if (byBranch) {
    const name = releaseBranchOf(p);
    const b = await store.get("branches", { projectId: p.id, name });
    if (!b?.headSha || b.deletedAt) return 0;
    target = { label: name, commit: b.headSha };
  } else {
    if (!state?.commit) return 0;
    target = { label: env, commit: state.commit };
  }
  const merged = await store.find("tasks", { projectId: p.id, status: "Merged" });
  let released = 0;
  for (const t of merged) {
    const pr = await prRowOf(db, t);
    const merge = pr?.mergedAt ? pr.mergeSha : null;
    if (!merge) continue;
    // One sha a prefix of the other, either way (both are hex, so this is the old pair of LIKEs). Branch mode
    // reads no env commits.
    const known = !byBranch && (await store.find("envCommits", { projectId: p.id, env })).some((c) => c.sha.startsWith(merge) || merge.startsWith(c.sha));
    let ok = known || target.commit.startsWith(merge) || merge.startsWith(target.commit);
    if (!ok && contains) ok = await contains(merge, target.commit);
    if (!ok) continue;
    const sys = { actor: { ...SYSTEM_ACTOR, machine: "poller" }, system: true, requestId: `release:${t.key}:${target.label}:${target.commit}`, tool: "jobs.release" };
    const note = byBranch
      ? `${target.label} (${target.commit.slice(0, 7)}) contains the merge commit ${merge.slice(0, 7)}; with no deploy, on ${target.label} counts as released`
      : `${env} runs ${target.commit.slice(0, 7)}, which contains the merge commit ${merge.slice(0, 7)}`;
    await setTask(db, { project: p.slug, key: t.key, status: "Released", note }, sys);
    await writeTx(db, p, { ...sys, requestId: `${sys.requestId}:record` }, async (tx, emit) => {
      if (!byBranch) await recordRelease(tx, p, env, t.key);
      await emit("release.recorded", { id: t.id, key: t.key }, byBranch ? { branch: target.label, commit: target.commit } : { env, commit: target.commit });
    });
    released++;
  }
  return released;
}

// PLA-I56-1: Released → Done by the rule. A code, bug or debt ticket that is released with every check
// done or waived and no open question has nothing left; closing it was a chore nobody was woken for.
// settings.auto_done false turns it off. Ops and research tickets keep their owners.
const AUTO_DONE_TYPES = ["code", "bug", "debt"];
export async function closeReleased(db: Db, p: Project): Promise<number> {
  if (p.settings.auto_done === false) return 0;
  const store = readerOf(db);
  const released = await store.find("tasks", { projectId: p.id, kind: "ticket", status: "Released" }, { orderBy: [{ column: "key" }] });
  let closed = 0;
  for (const t of released) {
    if (!AUTO_DONE_TYPES.includes(t.workType ?? "code")) continue;
    if (await store.get("checks", { taskId: t.id, done: false, waivedAt: null })) continue;
    if (await store.get("questions", { taskId: t.id, answeredAt: null })) continue;
    await setTask(
      db,
      { project: p.slug, key: t.key, status: "Done", note: "Released with every check closed and no open question: closed by the rule (settings.auto_done)." },
      { actor: { ...SYSTEM_ACTOR, machine: "poller" }, system: true, requestId: `auto-done:${t.key}:${t.version}`, tool: "jobs.release" },
    );
    closed++;
  }
  await settleInitiatives(db, p);
  return closed;
}

// PLA-82 (F-33, F-34): an initiative whose steps are all finished said the old «MIA-I9-3 en revisión… sigue MIA-I9-4»
// and waited ten minutes for «Cerrar iniciativa». Once every step is merged or released its next action says that
// only publishing is left; once every step is Done (the release rule above closed the last one) it closes itself.
// settings.auto_done false keeps both off, as for the tickets.
// PLA-I2-10: both lines in the install's language; the Spanish is unchanged.
export const SETTLE_WORDS = defineWords({
  es: { onlyPublishLeft: "Todos sus pasos están hechos; solo falta publicarlos.", closedByRelease: "Se cerró sola: todos sus pasos están publicados." },
  en: { onlyPublishLeft: "Every step is done; only publishing is left.", closedByRelease: "Closed by itself: every step is published." },
});
/** The Spanish lines, kept for the tests that import them (test/pla82-publicar.test.ts). */
export const ONLY_PUBLISH_LEFT = SETTLE_WORDS.es.onlyPublishLeft;
export const CLOSED_BY_RELEASE = SETTLE_WORDS.es.closedByRelease;
const FINISHED = ["Done", "Won't do", "Cancelled"];
export async function settleInitiatives(db: Db, p: Project): Promise<number> {
  if (p.settings.auto_done === false) return 0;
  const r = readerOf(db);
  const open = (await r.find("tasks", { projectId: p.id, kind: "initiative" }, { orderBy: [{ column: "key" }] })).filter((t) => !["Done", "Won't do", "Cancelled"].includes(t.status));
  let closed = 0;
  for (const ini of open) {
    const kids = await r.find("tasks", { parentId: ini.id, kind: "ticket" });
    if (!kids.length || !kids.some((k) => k.status === "Done" || k.status === "Released" || k.status === "Merged")) continue;
    const sys = (what: string) => ({ actor: { ...SYSTEM_ACTOR, machine: "poller" }, system: true, requestId: `initiative-${what}:${ini.key}:${ini.version}`, tool: "jobs.release" });
    if (kids.every((k) => FINISHED.includes(k.status))) {
      const line = say(SETTLE_WORDS).closedByRelease;
      await setTask(db, { project: p.slug, key: ini.key, status: "Done", next_action: line, note: line } as never, sys("done"));
      closed++;
    } else if (kids.every((k) => FINISHED.includes(k.status) || k.status === "Merged" || k.status === "Released") && ![SETTLE_WORDS.es.onlyPublishLeft, SETTLE_WORDS.en.onlyPublishLeft].includes(ini.nextAction ?? "")) {
      // Either language counts as already said, so a language change does not write the line again.
      await setTask(db, { project: p.slug, key: ini.key, next_action: say(SETTLE_WORDS).onlyPublishLeft } as never, sys("publish-left"));
    }
  }
  return closed;
}

export async function pollGithub(db: Db, deps: GithubDeps): Promise<Record<string, number>> {
  const total: Record<string, number> = {};
  for (const p of await readerOf(db).find("projects")) {
    if (!p.settings.github?.repo) continue;
    try {
      for (const [k, v] of Object.entries(await pollGithubProject(db, p, deps))) total[k] = (total[k] ?? 0) + v;
    } catch (e) {
      total.errors = (total.errors ?? 0) + 1;
      console.error(`[jobs] github ${p.slug}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return total;
}

// PLA-160 (F-35): the Publicar sheet asks for this before it says «nada por publicar». Accepting a delivery merges on
// GitHub, and the release plan only knows what the last poll saw (up to a minute late), so the sheet said the
// project had nothing to publish with the start branch already ahead. One poll of that project, at most once per
// RECHECK_MS per project; a second call inside that window, or while one runs, waits for the same poll.
export const RECHECK_MS = 15_000;
const rechecks = new Map<string, { at: number; run: Promise<void> }>();
export function resetRechecksForTests(): void {
  rechecks.clear();
}

export async function recheckGithubProject(db: Db, slug: string, deps: GithubDeps, nowMs = Date.now()): Promise<{ checked: boolean }> {
  const p = await findProject(db, slug);
  if (!p.settings.github?.repo) return { checked: false };
  const last = rechecks.get(p.id);
  if (last && nowMs - last.at < RECHECK_MS) {
    await last.run;
    return { checked: false };
  }
  const run = pollGithubProject(db, p, deps).then(
    () => undefined,
    (e: unknown) => console.error(`[jobs] github recheck ${p.slug}: ${e instanceof Error ? e.message : String(e)}`),
  );
  rechecks.set(p.id, { at: nowMs, run });
  await run;
  return { checked: true };
}

export const githubJob: Job = {
  name: "github",
  intervalMs: 60 * 1000,
  runOnce: (db, now) => pollGithub(db, { fetch: (url, init) => fetch(url, init), now }),
};
