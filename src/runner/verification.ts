// PLA-I108-8: the commit-keyed verification result. The project's verify list used to run inside finish, in the
// builder's turn, then again in the QA lane, then again at the close. Now one result is kept per project, commit and
// scope (table verifications), and everyone who needs to know whether a commit passed its checks reads
// it here: the QA lane, the close, a redelivery of the same commit, the delivery card and the landing.
//
// The read other modules call:
//   verificationOf(db, projectId, commit, { scope?, commands? }) -> { state: none | queued | running | pass | fail | error, ... }
// scope "step" (the default) is a delivery's list; "full" is the whole list and the build (the close of an initiative).
// A full pass answers a step question too (it ran more). commands narrows a pass to one that covers those commands.
//
// This module only stores and reads; it runs nothing (src/runner/verification-lane.ts does), so any module may import it.
import type { Verification, VerificationCheck, VerificationItem, VerificationScope } from "../db/schema.js";
import { isInstallStep } from "../captures/install-lock.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { ne, type NewRow, type UnitOfWork } from "../store/types.js";
import { writeVia } from "./limits.js";

export type VerificationState = "none" | "queued" | "running" | "pass" | "fail" | "error";
export type VerificationRead = {
  state: VerificationState;
  /** The row's id, null when there is none. */
  id: string | null;
  /** The commit the result is of: the asked one, or the newer commit of the same branch that replaced it in the queue. */
  commit: string;
  scope: VerificationScope | null;
  /** lane: a local run. github: a green run on GitHub that covers the same commands. close: the initiative's close. */
  source: "lane" | "github" | "close" | null;
  checks: VerificationCheck[];
  /** The failing check and its last lines, when state is fail. */
  failed: { name: string; command: string; exit_code: number | null; output: string } | null;
  /** Why the machine could not run it (state error), or why it waits. */
  hold: string | null;
  ended_at: string | null;
};

const NONE = (commit: string): VerificationRead => ({ state: "none", id: null, commit, scope: null, source: null, checks: [], failed: null, hold: null, ended_at: null });

export const sameSha = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

function readOf(row: Verification): VerificationRead {
  const bad = row.status === "fail" ? (row.checks.find((c) => !c.ok) ?? null) : null;
  return {
    state: row.status === "replaced" ? "none" : row.status,
    id: row.id,
    commit: row.commit,
    scope: row.scope,
    source: row.source ?? null,
    checks: row.checks,
    failed: bad ? { name: bad.name, command: bad.command, exit_code: bad.exit_code, output: row.output ?? bad.tail } : null,
    hold: row.hold,
    ended_at: row.endedAt ? row.endedAt.toISOString() : null,
  };
}

/** The commands a list asks about: an install proves nothing about the commit, so it is never part of the question. */
export const askedCommands = (items: { name?: string | null; command: string }[]): string[] => items.filter((v) => !isInstallStep(v)).map((v) => v.command);

/** Whether a passed row ran every one of these commands (a row a green GitHub run or a skipped check answered counts). */
export function covers(row: Pick<Verification, "checks" | "items">, commands: string[]): boolean {
  const ran = new Set([...row.checks.filter((c) => c.ok).map((c) => c.command), ...(row.checks.length ? [] : row.items.map((i) => i.command))]);
  return commands.every((c) => ran.has(c));
}

async function rowOf(db: Q, projectId: string, commit: string, scope: VerificationScope): Promise<Verification | null> {
  const rows = await readerOf(db).find("verifications", { projectId, scope }, { orderBy: [{ column: "createdAt", desc: true }] });
  return rows.find((v) => sameSha(v.commit, commit)) ?? null;
}

/**
 * The result for commit X of project P.
 * - scope "step" (default): the delivery's own list; a "full" pass on the same commit answers it too. "full": the whole
 *   list and the build.
 * - commands: only a pass that ran every one of these commands is a pass; any other pass reads as none (the caller's
 *   list changed since, so it runs its own).
 * - A row replaced in the queue by a newer commit of the same branch (latest wins) is read through to that commit.
 */
export async function verificationOf(db: Q, projectId: string, commit: string | null | undefined, opts: { scope?: VerificationScope; commands?: string[] } = {}): Promise<VerificationRead> {
  if (!commit) return NONE("");
  const scope = opts.scope ?? "step";
  const narrowed = (row: Verification | null): VerificationRead | null => {
    if (!row) return null;
    if (row.status === "pass" && opts.commands && !covers(row, opts.commands)) return null;
    return readOf(row);
  };
  if (scope === "step") {
    const full = await rowOf(db, projectId, commit, "full");
    if (full?.status === "pass") {
      const r = narrowed(full);
      if (r) return r;
    }
  }
  let row = await rowOf(db, projectId, commit, scope);
  // Latest wins: a queued run a newer commit replaced is answered by that commit's run (a few hops at most).
  for (let hops = 0; row?.status === "replaced" && row.replacedBy && hops < 8; hops++) row = await rowOf(db, projectId, row.replacedBy, scope);
  return narrowed(row) ?? NONE(commit);
}

/** Whether a verification of this commit is still to come (queued or running): its readers wait instead of running the list. */
export async function verificationPending(db: Q, projectId: string, commit: string | null | undefined, scope: VerificationScope = "step"): Promise<boolean> {
  const r = await verificationOf(db, projectId, commit, { scope });
  return r.state === "queued" || r.state === "running";
}

/** What finish asks the lane to verify once the delivery is written. */
export type VerificationQueue = { commit: string; items: VerificationItem[]; branch: string | null; rangeFrom: string | null };

export type VerificationAsk = {
  projectId: string;
  commit: string;
  scope: VerificationScope;
  items: VerificationItem[];
  task?: { id: string; key: string } | null;
  branch?: string | null;
  /** On an initiative's one branch: where the step's own commits start (its changed files are rangeFrom..commit). */
  rangeFrom?: string | null;
};

type RowPatch = Partial<NewRow<"verifications">>;
/** The one place a verification row is changed. onlyIf: only while the row still has that status (a claim). */
export async function setVerification(db: Q, id: string | string[], patch: RowPatch, onlyIf?: Verification["status"]): Promise<Verification[]> {
  const ids = Array.isArray(id) ? id : [id];
  if (!ids.length) return [];
  // oxlint-disable-next-line plania/write-through-writetx -- machine state of the verification lane (like qa_lanes): the step hears through the lane's own events
  return writeVia(db, (uow) => uow.update("verifications", { id: ids, ...(onlyIf ? { status: onlyIf } : {}) }, patch));
}
/** The one place a verification row is made (or taken over, when the commit already has one for the scope). */
async function putVerification(uow: UnitOfWork, key: { projectId: string; commit: string; scope: VerificationScope }, values: RowPatch): Promise<Verification> {
  const [had] = await uow.update("verifications", key, values);
  return had ?? uow.insert("verifications", { ...key, ...values });
}

/**
 * Asks for the verification of a commit. One row per project, commit and scope:
 * - a pass that covers the asked commands is returned as it is (a redelivery of the same commit runs nothing);
 * - a queued or running one is returned as it is;
 * - a fail, an error, a replaced one, or a pass of another list is put back in the queue with the asked list;
 * - a queued run of an older commit of the same branch is replaced by this one (latest wins), and this one inherits
 *   its rangeFrom, so the quick part still covers the files of the step it replaced.
 */
export async function requestVerification(db: Q, ask: VerificationAsk): Promise<VerificationRead> {
  return writeVia(db, (uow) => requestIn(uow, ask), ask.projectId);
}

async function requestIn(uow: UnitOfWork, ask: VerificationAsk): Promise<VerificationRead> {
  const now = uow.now;
  const existing = await rowOf(uow.sql, ask.projectId, ask.commit, ask.scope);
  if (existing) {
    const reusable = existing.status === "queued" || existing.status === "running" || (existing.status === "pass" && covers(existing, askedCommands(ask.items)));
    if (reusable) return readOf(existing);
  }
  let rangeFrom = ask.rangeFrom ?? null;
  if (ask.branch) {
    const older = await uow.find("verifications", { projectId: ask.projectId, scope: ask.scope, branch: ask.branch, status: "queued", commit: ne(ask.commit) }, { orderBy: [{ column: "createdAt" }] });
    if (older.length) {
      // The oldest queued run's start is the widest range.
      if (ask.rangeFrom && older[0]!.rangeFrom) rangeFrom = older[0]!.rangeFrom;
      await setVerification(uow.sql, older.map((o) => o.id), { status: "replaced", replacedBy: ask.commit, endedAt: now });
    }
  }
  const values = {
    status: "queued" as const,
    source: null,
    taskId: ask.task?.id ?? null,
    taskKey: ask.task?.key ?? null,
    branch: ask.branch ?? null,
    rangeFrom,
    items: ask.items,
    checks: [] as VerificationCheck[],
    output: null,
    hold: null,
    tries: 0,
    replacedBy: null,
    retryAt: null,
    createdAt: now,
    startedAt: null,
    endedAt: null,
  };
  if (existing) return readOf((await setVerification(uow.sql, existing.id, values))[0]!);
  return readOf(await putVerification(uow, { projectId: ask.projectId, commit: ask.commit, scope: ask.scope }, values));
}

/**
 * Stores a result someone else produced for a commit (the close's run of the whole list, a green GitHub run), so the
 * next reader does not run the list again. ok false with no failing check is refused: a failure must say what failed.
 */
export async function recordVerification(
  db: Q,
  input: { projectId: string; commit: string; scope: VerificationScope; source: "lane" | "github" | "close"; ok: boolean; items: VerificationItem[]; checks: VerificationCheck[]; output?: string | null; task?: { id: string; key: string } | null; branch?: string | null },
): Promise<VerificationRead> {
  const now = new Date();
  const values = {
    status: input.ok ? ("pass" as const) : ("fail" as const),
    source: input.source,
    taskId: input.task?.id ?? null,
    taskKey: input.task?.key ?? null,
    branch: input.branch ?? null,
    items: input.items,
    checks: input.checks,
    output: input.output ?? null,
    hold: null,
    replacedBy: null,
    retryAt: null,
    endedAt: now,
  };
  return readOf(await writeVia(db, (uow) => putVerification(uow, { projectId: input.projectId, commit: input.commit, scope: input.scope }, { startedAt: now, ...values }), input.projectId));
}

/** For the QA lane's reuse: this ticket's project has a pass on this commit that ran every command of `list`, none of
 *  them flaky. Whoever asked for it (this ticket's finish, another step on the same commit, the close, GitHub). */
export async function passedVerification(db: Q, taskId: string, head: string, list: { name?: string | null; command: string }[]): Promise<{ id: string } | null> {
  const asked = askedCommands(list);
  if (!head || asked.length === 0) return null;
  const t = await readerOf(db).get("tasks", { id: taskId });
  if (!t) return null;
  const r = await verificationOf(db, t.projectId, head, { commands: asked });
  if (r.state !== "pass" || !r.id || r.checks.some((c) => c.flaky)) return null;
  return { id: r.id };
}
