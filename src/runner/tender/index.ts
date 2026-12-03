// PLA-I3-19 (Mantenimiento, docs/maintenance.md): the tender's own schedule. The tender seat of a project on the four
// functions (tender-<slug>, src/runner/function-seats.ts) is woken on its own cadence, the seat's heartbeat_minutes, which
// is null (no schedule) until someone sets it. The heartbeat (src/jobs/heartbeat.ts) hands a due tender seat to
// wakeTender instead of the generic wake:
//   1. Off unless the project is on the four functions and not paused: a tender seat left behind by a switch back to
//      the ten roles, or with no cadence, starts nothing.
//   2. The cadence is taken in one serialized write, the same rule as every seat's (two ticks never both pass).
//   3. The three jobs (src/runner/tender/jobs.ts) decide what the pass does: twins are refreshed in code, and the
//      documents and tidy-ups found become the run's reason. Each job's outcome is a routine run of the seat
//      (record_routine_run's history: tender.twins, tender.docs, tender.tidy), so list_routine_runs shows what each pass
//      decided and why nothing ran.
//   4. A run is queued only when there is something to propose: one tender run, through insertRun, admitted like any.
// Nothing here edits a file, moves a card, lands or publishes: the run proposes ordinary tickets with create_task.
import type { Agent } from "../../db/schema.js";
import type { Db } from "../../db/client.js";
import { recordRoutineRun } from "../../mcp/delegation.js";
import { readerOf, storeOf } from "../../store/port.js";
import { functionOf, onFunctions } from "../functions.js";
import { COMPANY, roleOf } from "../limits.js";
import { insertRun } from "../queue.js";
import { tenderPlan, tenderReason, type TenderDeps, type TenderPlan } from "./jobs.js";

export { TENDER_MARK, tenderPlan, tenderReason } from "./jobs.js";

const MINUTE = 60_000;

export type TenderWake = { kind: "off" | "cadence" | "nothing" | "queued" | "coalesced"; plan: TenderPlan | null; runId: string | null };

export const isTenderSeat = (a: Pick<Agent, "roleTemplate">): boolean => functionOf(a) === "tender";

/** One due check of a tender seat. See the top of the file. */
export async function wakeTender(db: Db, seat: Agent, now: Date, deps: TenderDeps = {}): Promise<TenderWake> {
  const r = readerOf(db);
  const p = seat.projectId ? await r.get("projects", { id: seat.projectId }) : undefined;
  if (!p || !onFunctions(p.settings) || p.runsPaused || seat.status === "retired" || seat.heartbeatMinutes == null) return { kind: "off", plan: null, runId: null };
  const dueBefore = new Date(now.getTime() - seat.heartbeatMinutes * MINUTE);
  const claimed = await storeOf(db).write(COMPANY, {}, async (uow) => {
    const cur = await uow.get("agents", { id: seat.id });
    if (!cur) return false;
    if (cur.lastHeartbeatAt != null && cur.lastHeartbeatAt.getTime() > dueBefore.getTime()) return false;
    await uow.update("agents", { id: seat.id }, { lastHeartbeatAt: now, updatedAt: uow.now });
    return true;
  });
  if (!claimed) return { kind: "cadence", plan: null, runId: null };

  const plan = await tenderPlan(db, p, now, deps);
  const at = now.toISOString();
  const note = plan.notes.length ? ` ${plan.notes.join(" ")}` : "";
  const record = (routine: string, status: "ok" | "fail" | "skipped", summary: string) =>
    recordRoutineRun(db, { agent: seat.slug, routine, status, started_at: at, ended_at: at, summary: summary.slice(0, 2000) }).catch(() => undefined);
  await record("tender.twins", plan.twins.listed === 0 ? "skipped" : plan.twins.refreshed.every((t) => t.ok) ? "ok" : "fail", plan.twins.note);
  await record("tender.docs", plan.docs.length ? "ok" : "skipped", plan.docs.length ? `Asked to propose ${plan.docs.length}: ${plan.docs.map((f) => f.title).join(" | ")}${plan.skipped.docs ? ` (${plan.skipped.docs} more next time)` : ""}.${note}` : `No document out of date.${note}`);
  await record("tender.tidy", plan.tidy.length ? "ok" : "skipped", plan.tidy.length ? `Asked to propose ${plan.tidy.length}: ${plan.tidy.map((f) => f.title).join(" | ")}.` : "No tidy-up to propose.");

  const reason = tenderReason(plan);
  if (!reason) return { kind: "nothing", plan, runId: null };
  const out = await insertRun(db, {
    agent: seat,
    project: { id: p.id },
    role: roleOf(seat) ?? "product-owner",
    taskKey: null,
    trigger: "cadence",
    reason,
    summary: `Tender: ${plan.docs.length + plan.tidy.length} to propose`,
    queuedAt: now,
  });
  return out.kind === "queued" ? { kind: "queued", plan, runId: out.run.id } : { kind: "coalesced", plan, runId: out.existing.id };
}
