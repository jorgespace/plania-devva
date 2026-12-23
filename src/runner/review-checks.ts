// PLA-I104: what keeps coming back becomes a check («Revisiones» on the screen, Equipo › Revisiones).
// A check is data (review_checks): what it checks in plain words, where it runs (product_test, an
// ordinary test in the product that Taller writes; plania_step, a command Plania runs in finish; photo, which holds
// only the automatic accept), the message the agent gets when caught, and the lesson and seat it came from. Each run
// of a check on a step is a catch row (caught | passed). Only the owner's screen makes a check active.
import type { Project, ReviewCatch, ReviewCheck, ReviewCheckState, ReviewFix, ReviewRunsOn } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { gt } from "../store/types.js";

// not_useful.by: "owner", or the role of the agent the check caught (PLA-I104-5). task_title: the step, in its own words.
export type ReviewCatchView = { id: string; task_key: string | null; task_title: string | null; outcome: "caught" | "passed"; detail: string | null; not_useful: { by: string; at: string } | null; at: string };
// PLA-I104-5: the page's three numbers (frame B1). reached_you: corrections the owner still had to make this month on
// a lesson whose check was already on.
export type ReviewTotals = { caught_month: number; reached_you: number; off: number };
export const NOISY_MIN = 10;
export const NOISY_SHARE = 0.1;
/** Of a check's last NOISY_MIN catches since it was (last) put on: how many were marked not useful, and whether that
 *  is more than 1 in 10 over a full window. Newest first in, any order out. */
export function noiseOf(caught: { notUsefulAt: Date | null }[]): { window: number; not_useful: number; noisy: boolean } {
  const last = caught.slice(0, NOISY_MIN);
  const bad = last.filter((c) => c.notUsefulAt).length;
  return { window: last.length, not_useful: bad, noisy: last.length >= NOISY_MIN && bad / last.length > NOISY_SHARE };
}
export type ReviewCheckView = {
  id: string;
  name: string;
  what: string;
  runs_on: ReviewRunsOn;
  command: string | null;
  test_file: string | null;
  message: string;
  state: ReviewCheckState;
  timeout_s: number;
  lesson: { id: string; text: string; state: string } | null;
  seat: string | null;
  seat_role: string | null;
  task_key: string | null;
  why: string | null;
  off_reason: "noisy" | "owner" | null;
  fix: ReviewFix | null;
  // PLA-I104-5: the PO was asked for a fix and has not answered; when it went off; its noise over its last catches.
  fix_asked: boolean;
  off_at: string | null;
  noise: { window: number; not_useful: number };
  postponed: boolean;
  counts: { caught: number; passed: number; not_useful: number; caught_month: number };
  last: ReviewCatchView[];
  created_at: string;
  approved_at: string | null;
};

export async function projectBySlug(db: Q, slug: string): Promise<Project> {
  const p = slug ? await readerOf(db).get("projects", { slug }) : undefined;
  if (!p) throw new ToolError("PROJECT_NOT_FOUND", { project: slug });
  return p;
}

const MONTH_MS = 30 * 86_400_000;
export const FIX_STALE_MS = 45 * 60_000;
export const LAST_CATCHES = 8;

export const catchView = (c: ReviewCatch, title: string | null = null): ReviewCatchView => ({
  id: c.id,
  task_key: c.taskKey,
  task_title: title,
  outcome: c.outcome,
  detail: c.detail,
  not_useful: c.notUsefulAt ? { by: c.notUsefulBy ?? "owner", at: c.notUsefulAt.toISOString() } : null,
  at: c.createdAt.toISOString(),
});

async function viewsOf(db: Q, rows: ReviewCheck[], now: Date): Promise<ReviewCheckView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const q = readerOf(db);
  const catches = await q.find("reviewCatches", { checkId: ids }, { orderBy: [{ column: "createdAt", desc: true }] });
  const lessonIds = rows.map((r) => r.lessonId).filter((x): x is string => !!x);
  const ls = lessonIds.length ? await q.find("lessons", { id: lessonIds }) : [];
  const seatIds = rows.map((r) => r.agentId).filter((x): x is string => !!x);
  const seats = seatIds.length ? await q.find("agents", { id: seatIds }) : [];
  const keys = [...new Set(catches.filter((c) => c.outcome === "caught" && c.taskKey).map((c) => c.taskKey!))];
  const titles = keys.length ? await q.find("tasks", { projectId: rows[0]!.projectId, key: keys }) : [];
  const asked = await q.find("reviewRequests", { checkId: ids, kind: "fix", state: "open" });
  return rows.map((r) => {
    const mine = catches.filter((c) => c.checkId === r.id);
    const since = mine.filter((c) => c.outcome === "caught" && (!r.approvedAt || c.createdAt >= r.approvedAt));
    const noise = noiseOf(since);
    const l = ls.find((x) => x.id === r.lessonId);
    return {
      id: r.id,
      name: r.name,
      what: r.what,
      runs_on: r.runsOn,
      command: r.command,
      test_file: r.testFile,
      message: r.message,
      state: r.state,
      timeout_s: r.timeoutS,
      lesson: l ? { id: l.id, text: l.text, state: l.state } : null,
      seat: seats.find((s) => s.id === r.agentId)?.slug ?? null,
      seat_role: seats.find((s) => s.id === r.agentId)?.roleTemplate ?? null,
      task_key: r.taskKey,
      why: r.why ?? null,
      off_reason: r.offReason ?? null,
      fix: r.fix ?? null,
      fix_asked: !r.fix && asked.some((a) => a.checkId === r.id && now.getTime() - a.createdAt.getTime() < FIX_STALE_MS),
      off_at: r.state === "off" ? (r.decidedAt?.toISOString() ?? null) : null,
      noise: { window: noise.window, not_useful: noise.not_useful },
      postponed: !!r.postponedAt,
      counts: {
        caught: mine.filter((c) => c.outcome === "caught").length,
        passed: mine.filter((c) => c.outcome === "passed").length,
        not_useful: mine.filter((c) => c.notUsefulAt).length,
        caught_month: mine.filter((c) => c.outcome === "caught" && now.getTime() - c.createdAt.getTime() < MONTH_MS).length,
      },
      last: mine.filter((c) => c.outcome === "caught").slice(0, LAST_CATCHES).map((c) => catchView(c, titles.find((t) => t.key === c.taskKey)?.title ?? null)),
      created_at: r.createdAt.toISOString(),
      approved_at: r.approvedAt?.toISOString() ?? null,
    };
  });
}

/** Every check of one project, newest first within each state; retired ones last. */
export async function checksOf(db: Q, slug: string, now: Date = new Date()): Promise<ReviewCheckView[]> {
  const p = await projectBySlug(db, slug);
  const rows = await readerOf(db).find("reviewChecks", { projectId: p.id }, { orderBy: [{ column: "createdAt" }] });
  const order: Record<ReviewCheckState, number> = { proposed: 0, active: 1, off: 2, retired: 3 };
  return (await viewsOf(db, rows, now)).sort((a, b) => order[a.state] - order[b.state]);
}

/** One check, only under the project it belongs to: another project's id is REVIEW_CHECK_NOT_FOUND. */
export async function checkRow(db: Q, slug: string, id: string): Promise<{ p: Project; c: ReviewCheck }> {
  const p = await projectBySlug(db, slug);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ToolError("REVIEW_CHECK_NOT_FOUND", { check: id });
  const c = await readerOf(db).get("reviewChecks", { id, projectId: p.id });
  if (!c) throw new ToolError("REVIEW_CHECK_NOT_FOUND", { check: id });
  return { p, c };
}

export async function checkOf(db: Q, slug: string, id: string, now: Date = new Date()): Promise<ReviewCheckView> {
  const { c } = await checkRow(db, slug, id);
  return (await viewsOf(db, [c], now))[0]!;
}

/** PLA-I104-5: the page's numbers. */
export async function totalsOf(db: Q, slug: string, checks: ReviewCheckView[], now: Date = new Date()): Promise<ReviewTotals> {
  await projectBySlug(db, slug);
  const on = checks.filter((c) => c.state === "active" && c.lesson && c.approved_at);
  let reached = 0;
  if (on.length) {
    const month = new Date(now.getTime() - MONTH_MS);
    const r = readerOf(db);
    const reps = await r.find("lessonRepeats", { confirmed: true, lessonId: on.map((c) => c.lesson!.id), createdAt: gt(month) });
    const from = new Map((await r.find("feedbackEvents", { id: reps.map((x) => x.feedbackId).filter((x): x is string => !!x) })).map((f) => [f.id, f.kind]));
    // QA's send-backs never reached the owner; only what came after the check was put on counts against it.
    reached = reps.filter((x) => from.get(x.feedbackId ?? "") !== "qa" && on.some((c) => c.lesson!.id === x.lessonId && x.createdAt.toISOString() > c.approved_at!)).length;
  }
  return { caught_month: checks.filter((c) => c.state !== "retired").reduce((a, c) => a + c.counts.caught_month, 0), reached_you: reached, off: checks.filter((c) => c.state === "off").length };
}
