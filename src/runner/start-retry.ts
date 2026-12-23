// PLA-I108-1: what follows a run that failed before its process started. Before this, such a run wrote no event, ran
// no loop pass and woke no queue: a start that failed for a cause on the machine (`git worktree add`, the branch open
// in another folder) was counted as the step's turn, and nothing tried again. Measured: 58 minutes with nothing
// running after the owner's build order.
//
//   afterStartFailure(db, ...)   called by runner.ts start() when a run ends before its process: writes one
//                                run.start_failed event on the step, and for a machine cause runs a loop pass (which
//                                queues the retry with its wait, src/runner/loop/model.ts retryNotBefore) and wakes the
//                                queue now and again when that wait ends.
//   retryFailedStart(db, ...)    the turn watchdog's slow retry (src/jobs/turns.ts) once the quick ones ran out.
//
// The retry rule itself is the loop's (model.ts markStartRetries): nothing is remembered here.
import type { Db } from "../db/client.js";
import type { AgentRun } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import { enqueueWake } from "./events.js";
import { MACHINE_START_BACKOFF_MS, MACHINE_START_FAILURES, MACHINE_START_RETRIES, startFailureRound, type LRunStatus } from "./loop/model.js";
import { kickQueue, notifyQueue } from "./queue.js";
import { failReason } from "./start-failures.js";
import { skeletonIdeaOf } from "./skeleton-step.js";
import { ST } from "../state/status.js";

export const START_FAILED_EVENT = "run.start_failed";
const ACTOR = { agent: "plania", session_id: "plania-runner" };
// How many of the slot's newest runs the round is read from (a round is at most MACHINE_START_RETRIES + 1 long).
const ROUND_READ = 12;

export const isMachineStartFailure = (summary: string | null | undefined): boolean => MACHINE_START_FAILURES.has(failReason(summary ?? "") ?? "");

export type StartRound = { attempt: number; retry: boolean; waitMs: number | null };

/** Where the slot's round of machine start failures stands: how many in a row, whether the loop retries by itself, and
 *  the wait before that retry. */
export async function startRoundOf(db: Db, run: Pick<AgentRun, "agentId" | "projectId" | "workKey">): Promise<StartRound> {
  const rows = await readerOf(db).find("agentRuns", { agentId: run.agentId, projectId: run.projectId, workKey: run.workKey }, { orderBy: [{ column: "queuedAt", desc: true }], limit: ROUND_READ });
  const round = startFailureRound(rows.map((r) => ({ status: r.status as LRunStatus, queuedAt: r.queuedAt.getTime(), trigger: r.trigger, machineStart: r.status === "fail" && isMachineStartFailure(r.summary) })));
  const attempt = round.length;
  const retry = attempt > 0 && attempt <= MACHINE_START_RETRIES;
  return { attempt, retry, waitMs: retry ? MACHINE_START_BACKOFF_MS[Math.min(attempt, MACHINE_START_BACKOFF_MS.length) - 1]! : null };
}

/** After a run ended before its process started (runner.ts start's fail). Never throws: the failure is already recorded. */
export async function afterStartFailure(db: Db, input: { run: AgentRun; project: { id: string; slug: string }; summary: string; env: NodeJS.ProcessEnv }): Promise<void> {
  const { run, project, summary } = input;
  try {
    const machine = isMachineStartFailure(summary);
    const round: StartRound = machine ? await startRoundOf(db, run) : { attempt: 0, retry: false, waitMs: null };
    const r = readerOf(db);
    const t = run.taskKey ? await r.get("tasks", { projectId: project.id, key: run.taskKey }) : undefined;
    const a = await r.get("agents", { id: run.agentId });
    // Imported here, as the loop's act module below: both reach the runner, which imports this file.
    const { recordEvent } = await import("../mcp/tx.js");
    await recordEvent(
      db,
      project,
      { actor: ACTOR, system: true, tool: "runner.start" },
      START_FAILED_EVENT,
      t && run.taskKey ? { id: t.id, key: run.taskKey } : null,
      { run_id: run.id, agent: a?.slug ?? null, reason: failReason(summary), machine, ...(machine ? { attempt: round.attempt, retry: round.retry, retry_in_ms: round.waitMs } : {}) },
    );
    if (!machine) return;
    // PLA-350: the early skeleton's run is no want of the loop (Plania queues it once, when the plan arrives:
    // src/mcp/stage-docs.ts), so no pass queued its retry and a start that failed left the idea with no skeleton.
    // It is queued again here, within the same limits and waits as a step's.
    const ideaKey = run.taskKey && skeletonIdeaOf(run.reason) === run.taskKey ? run.taskKey : null;
    if (ideaKey && round.retry && t && (await skeletonStillWanted(db, t.id))) {
      const agent = await readerOf(db).get("agents", { id: run.agentId });
      const at = new Date();
      const out = agent ? await enqueueWake(db, { agent, project, taskKey: ideaKey, reason: run.reason ?? "", now: at, trigger: "event", notBefore: new Date(at.getTime() + (round.waitMs ?? 0)) }) : null;
      if (out?.kind === "queued") await recordEvent(db, project, { actor: ACTOR, system: true, tool: "runner.start" }, SKELETON_RETRY_EVENT, { id: t.id, key: ideaKey }, { run_id: out.runId, after: run.id, attempt: round.attempt, retry_in_ms: round.waitMs });
    }
    // The pass queues the retry (with its wait) while the round has tries left; the same pass a run's end asks for.
    const { loopPass } = await import("./loop/act.js");
    await loopPass(db, new Date(), { env: input.env, source: "run.ended" }).catch(() => null);
    await notifyQueue(db);
    if (round.waitMs != null) {
      // Admission takes no run before its not_before and has no timer of its own under a minute: wake it then.
      const timer = setTimeout(kickQueue, round.waitMs + 300);
      timer.unref?.();
    }
  } catch (e) {
    console.warn(`[runner] run ${run.id}: the failed start was not followed up (${e instanceof Error ? e.message : String(e)})`);
  }
}

export const SKELETON_RETRY_EVENT = "esqueleto.reintento";

/** PLA-350: the idea still waits for its skeleton: open, and not yet an initiative (after the build order step 1
 *  builds it, src/runner/skeleton-step.ts). */
async function skeletonStillWanted(db: Db, ideaId: string): Promise<boolean> {
  const i = await readerOf(db).get("tasks", { id: ideaId });
  return !!i && i.kind === "idea" && i.status === ST.open && !i.promotedTo;
}

export const WATCHDOG_RETRY_REASON = "retry after a failed start";

/** The watchdog's retry of a step whose newest run failed at start for a machine cause and that nothing is trying any
 *  more: one queued run for the seat that failed. Returns the run's id, or null when nothing was queued (a run is
 *  already there, the seat is gone, the switches are off). */
export async function retryFailedStart(db: Db, project: { id: string; slug: string }, taskKey: string, now: Date): Promise<{ runId: string; agent: string } | null> {
  const r = readerOf(db);
  const [last] = await r.find("agentRuns", { projectId: project.id, taskKey }, { orderBy: [{ column: "queuedAt", desc: true }], limit: 1 });
  if (!last || last.status !== "fail" || !isMachineStartFailure(last.summary)) return null;
  const agent = await r.get("agents", { id: last.agentId });
  if (!agent) return null;
  const out = await enqueueWake(db, { agent, project, taskKey, reason: WATCHDOG_RETRY_REASON, now, trigger: "event" });
  return out.kind === "queued" ? { runId: out.runId, agent: out.agent } : null;
}
