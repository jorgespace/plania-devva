// PLA-I108-1: the turn watchdog's part for work that stopped at its start. The loop retries a start that failed for a
// cause on the machine by itself, quickly, a few times (src/runner/loop/model.ts markStartRetries). When those tries run
// out the step's newest run is the failed one: its turn is «failed», the initiative shows under «Te toca» with the reason
// and its retry, and before this nothing looked at it again. Every sweep (a minute), per project:
//   - the open steps are grouped by initiative (a loose ticket is its own group);
//   - a group with a Ready step that could not start, or a run waiting in the queue, and no run live on any of its
//     steps, is idle; one that stays idle for IDLE_GRACE_MS (two minutes) is acted on:
//       * its first step (by phase) whose newest run failed at start for a machine cause is queued again, at most once
//         per START_RETRY_WINDOW_MS, and a turn.start_retried event on the step says so;
//       * a run of it that only waits in the queue gets admission woken (no event: it costs one admission pass).
// A Ready step no run ever reached is the loop's and the older watchdog's (turn «nobody», src/jobs/turns.ts). Nothing
// here raises a card or a notification: the step's own «No pudo arrancar» card is already the owner's.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import type { ProjectTicket } from "../api/etapa.js";
import { recordEvent, SYSTEM_ACTOR } from "../mcp/tx.js";
import { kickQueue, notifyQueue } from "../runner/queue.js";
import { isMachineStartFailure, retryFailedStart } from "../runner/start-retry.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { gte } from "../store/types.js";

export const IDLE_GRACE_MS = 2 * 60_000;
export const START_RETRY_WINDOW_MS = 10 * 60_000;
export const START_RETRIED_EVENT = "turn.start_retried";

// When each group was first seen idle. In memory: after a restart the two minutes start again.
const firstIdle = new Map<string, number>();
export const resetStartWatchForTests = () => firstIdle.clear();

type Row = Pick<ProjectTicket, "key" | "status" | "phase" | "parent_key" | "arranque" | "turn">;

/** The steps of an idle group that could not start for a machine cause, first by phase; and whether a run of the
 *  group waits in the queue. Null when the group is not idle (a run is live on it, or nothing of it waits to start). */
export function idleGroup(rows: Row[]): { failed: Row[]; queued: boolean } | null {
  if (rows.some((r) => r.turn?.turn === "agent_working")) return null;
  const failed = rows
    .filter((r) => r.status === ST.ready && r.turn?.turn === "failed" && isMachineStartFailure(r.arranque?.summary))
    .sort((a, b) => (a.phase ?? 999) - (b.phase ?? 999) || a.key.localeCompare(b.key));
  const queued = rows.some((r) => r.turn?.turn === "agent_queued" && r.turn.reason === "run_queued");
  return failed.length || queued ? { failed, queued } : null;
}

/** One project's pass. planHolds: the plan guard holds every new run, so nothing is retried. Returns the runs queued. */
export async function sweepFailedStarts(db: Db, p: Pick<Project, "id" | "slug">, rows: Row[], now: Date, planHolds = false): Promise<number> {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.turn) continue;
    const g = r.parent_key ?? r.key;
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  let retried = 0;
  let kick = false;
  const prefix = `${p.id}:`;
  const seen = new Set<string>();
  for (const [g, list] of groups) {
    const idle = idleGroup(list);
    if (!idle) continue;
    const mark = `${prefix}${g}`;
    seen.add(mark);
    const first = firstIdle.get(mark) ?? now.getTime();
    firstIdle.set(mark, first);
    if (now.getTime() - first < IDLE_GRACE_MS || planHolds) continue;
    if (idle.queued) kick = true;
    const step = idle.failed[0];
    if (!step) continue;
    const t = await readerOf(db).get("tasks", { projectId: p.id, key: step.key });
    if (!t) continue;
    const [before] = await readerOf(db).find("events", { taskId: t.id, type: START_RETRIED_EVENT, createdAt: gte(new Date(now.getTime() - START_RETRY_WINDOW_MS)) }, { limit: 1 });
    if (before) continue;
    const run = await retryFailedStart(db, p, step.key, now);
    if (!run) continue;
    await recordEvent(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "turn.watchdog" }, START_RETRIED_EVENT, { id: t.id, key: step.key }, { run_id: run.runId, agent: run.agent, group: g, idle_ms: now.getTime() - first });
    retried += 1;
  }
  for (const k of firstIdle.keys()) if (k.startsWith(prefix) && !seen.has(k)) firstIdle.delete(k);
  if (kick || retried) {
    await notifyQueue(db);
    kickQueue();
  }
  return retried;
}
