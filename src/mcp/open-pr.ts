// PLA-212 (guided test 4): a builder's run starts in auto mode, and the auto-mode classifier refused its own
// `gh pr create` («Destructive or Unwanted Actions») for some builds and allowed it for others. An allow rule does not
// help in auto mode. So Plania opens the PR from the server, the way Publicar already runs gh (release-ship.ts):
// open_pr {key, title, body} for the ticket the caller holds. The server decides what may be opened:
//   - the caller's session holds the ticket's live claim;
//   - the head is the ticket's own work branch (its workspace or recorded branch, else the project's pattern for the
//     key), never a protected branch and never a branch another open ticket records;
//   - the base is the project's start branch (never protected);
//   - GitHub has the head and it is ahead of the base (gh api compare).
// An open PR from the same head is returned as is (created: false). The body always ends «Plania: <KEY>», so the
// poller links it. The ticket's pr_url is recorded in the same call.
import type { Db } from "../db/client.js";
import type { Workspace } from "../db/schema.js";
import { workPatternOf } from "../camino/store.js";
import { PROTECTED_BRANCHES } from "../runner/deny.js";
import { startBranchOf } from "../runner/start-branch.js";
import { branchFor } from "../runner/worktree.js";
import { CLOSED } from "../state/status.js";
import { readerOf, uowOf } from "../store/port.js";
import { ne } from "../store/types.js";
import { ToolError, findProject, requireTask } from "./queries.js";
import { releaseGh, type GhRun } from "./release-ship.js";
import { writeTx, type Ctx } from "./tx.js";

export type OpenPrInput = { project: string; key: string; title: string; body?: string };
export type OpenPrResult = { key: string; url: string; number: number | null; head: string; base: string; created: boolean };

const isProtected = (b: string) => (PROTECTED_BRANCHES as readonly string[]).includes(b.replace(/^origin\//, ""));
const numberOf = (url: string): number | null => {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? Number(m[1]) : null;
};
const refuse = (reason: string, extra: Record<string, unknown> = {}) => new ToolError("OPEN_PR_REFUSED", { reason, ...extra });

async function gh(run: GhRun, step: string, args: string[]): Promise<string> {
  const r = await run(args);
  if (!r.ok) throw new ToolError("OPEN_PR_FAILED", { step, output: r.stderr.slice(0, 500) });
  return r.stdout.trim();
}

export async function openPr(db: Db, input: OpenPrInput, ctx: Ctx, deps: { gh?: GhRun } = {}): Promise<OpenPrResult> {
  const run = deps.gh ?? releaseGh.run;
  const title = input.title.trim();
  if (!title) throw refuse("no_title");
  const p = await findProject(db, input.project);
  const repo = p.settings?.github?.repo;
  if (!repo) throw refuse("no_repo");
  const t = await requireTask(db, p.id, input.key);
  const lease = t.leaseUntil ? new Date(t.leaseUntil).getTime() : 0;
  if (!t.owner || t.owner.session_id !== ctx.actor.session_id || lease <= Date.now()) throw refuse("not_your_ticket");

  const ws = t.workspace as Workspace | null;
  const head = (ws?.branch?.trim() || t.branch?.trim() || branchFor(t.key, await workPatternOf(db, p.id))).replace(/^origin\//, "");
  if (isProtected(head)) throw refuse("protected_head", { head });
  const base = startBranchOf(p.settings);
  if (isProtected(base)) throw refuse("protected_base", { base });
  const other = (await readerOf(db).find("tasks", { projectId: p.id, branch: head, id: ne(t.id) })).find(
    (x) => !(CLOSED as readonly string[]).includes(x.status),
  );
  if (other) throw refuse("branch_of_other_ticket", { head, other: other.key });

  // An open PR from this head already: hand it back.
  const listed = await gh(run, "list", ["pr", "list", "--repo", repo, "--head", head, "--state", "open", "--json", "url,number,baseRefName", "--limit", "1"]);
  const open = (JSON.parse(listed || "[]") as { url: string; number: number; baseRefName: string }[])[0];
  let url: string;
  let created = false;
  if (open) url = open.url;
  else {
    const cmp = await run(["api", `repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, "--jq", ".ahead_by"]);
    if (!cmp.ok) throw refuse("not_pushed", { head });
    if (!(Number(cmp.stdout.trim()) > 0)) throw refuse("not_ahead", { head, base });
    const body = `${(input.body ?? "").trim()}\n\nPlania: ${t.key}`.trim();
    const out = await gh(run, "create", ["pr", "create", "--repo", repo, "--base", base, "--head", head, "--title", title, "--body", body]);
    url = out.split("\n").pop()!.trim();
    if (!/^https:\/\/github\.com\/.+\/pull\/\d+$/.test(url)) throw new ToolError("OPEN_PR_FAILED", { step: "create", output: out.slice(0, 500) });
    created = true;
  }

  if (t.prUrl !== url) {
    await writeTx(db, p, ctx, async (tx, emit) => {
      const uow = uowOf(tx);
      const cur = await uow.get("tasks", { id: t.id });
      if (!cur) return;
      await uow.update("tasks", { id: t.id }, { prUrl: url, branch: cur.branch ?? head, version: cur.version + 1, updatedAt: uow.now });
      await emit("task.updated", { id: t.id, key: t.key }, { changes: { pr_url: [t.prUrl ?? null, url] }, via: "open_pr" });
    });
  }
  return { key: t.key, url, number: numberOf(url), head, base, created };
}
