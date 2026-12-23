// PLA-I99-7: how many runs in a row one seat ended holding a step without moving it (the rules are at the top of
// src/runner/held-turns.ts, which records each such turn). Read here, apart from the write, so the loop's snapshot
// (src/runner/loop/state.ts) and the screen's turn facts (src/state/turn-facts.ts) share one read and this module
// depends on nothing that depends on them.
import type { Db } from "../db/client.js";
import { isRunSession } from "../runner/run-session.js";
import { readerOf } from "../store/port.js";
import type { Row } from "../store/types.js";
import { ST } from "./status.js";

export const HELD_TURN = "turn.ended_holding";
// The agent name Plania's own jobs write as (SYSTEM_ACTOR and the loop's actor in src/mcp/tx.ts and src/runner/loop/act.ts).
const PLANIA = "plania";
const WORKING = [ST.ready, ST.inProgress, ST.needsOwner] as const;

// since: when the first turn of the row ended (PLA-I107-1: the step ficha says how long it has stood still).
export type NoProgress = { agentId: string; agent: string; turns: number; said: string | null; runId: string | null; since: string | null };

// An event that starts the count over: an answer, a status move out of the working states, or any write by someone who is
// neither Plania nor a run.
const startsOver = (e: Row<"events">): boolean => {
  if (e.type === HELD_TURN) return false;
  if (e.type === "question.answered") return true;
  const to = typeof e.payload?.to === "string" ? e.payload.to : "";
  if (e.type === "task.status" && !(WORKING as readonly string[]).includes(to)) return true;
  return (e.actor?.agent ?? "").toLowerCase() !== PLANIA && !isRunSession(e.actor?.session_id);
};

/**
 * For each of these tickets, the seat whose runs ended holding it without moving it, and how many did in a row since
 * the step last changed (the rules at the top of this file). Tickets with none are absent. Two reads.
 */
export async function noProgressOf(db: Db, taskIds: readonly string[]): Promise<Map<string, NoProgress>> {
  const out = new Map<string, NoProgress>();
  if (!taskIds.length) return out;
  const r = readerOf(db);
  // Most tickets have no such turn: only those that do are read in full.
  const held = await r.find("events", { taskId: [...taskIds], type: HELD_TURN }, { orderBy: [{ column: "id" }] });
  if (!held.length) return out;
  const last = new Map<string, number>();
  for (const e of await r.find("events", { taskId: [...new Set(held.map((h) => h.taskId!))] })) {
    if (startsOver(e) && e.id > (last.get(e.taskId!) ?? 0)) last.set(e.taskId!, e.id);
  }
  for (const h of held) {
    const taskId = h.taskId!;
    if (h.id <= (last.get(taskId) ?? 0)) continue;
    const p: Record<string, unknown> = h.payload ?? {};
    const agentId = typeof p.agent_id === "string" ? p.agent_id : null;
    // A run that moved the step ends the row of no-progress turns before it.
    if (!agentId || p.moved === true) {
      out.delete(taskId);
      continue;
    }
    const said = typeof p.said === "string" && p.said.trim() ? p.said : null;
    const runId = typeof p.run_id === "string" ? p.run_id : null;
    const agent = typeof p.agent === "string" ? p.agent : "";
    const at = h.createdAt.toISOString();
    const cur = out.get(taskId);
    if (cur && cur.agentId === agentId) out.set(taskId, { ...cur, turns: cur.turns + 1, said, runId });
    else out.set(taskId, { agentId, agent, turns: 1, said, runId, since: at });
  }
  return out;
}
