// PLA-356: an idea whose newest run failed says so where the screen said «Quieta» (an idea woken while Claude was
// signed out looked like nobody had tried). Steps carry the same as `arranque` (src/api/etapa.ts). A run still queued
// or going, or one that ended well or was stopped, is no failure; a skipped wake did nothing, so it is not read.
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import type { Row } from "../store/types.js";

/** summary: the run's own line ("fail: signed out (1 turns)"); the screen words it (ui/src/lib/fallo.ts). */
export type IdeaFallo = { summary: string; at: string | null };

export async function fallosOf(db: Q, projectId: string, keys: string[]): Promise<Map<string, IdeaFallo>> {
  if (!keys.length) return new Map();
  const newest = new Map<string, Row<"agentRuns">>();
  for (const r of await readerOf(db).find("agentRuns", { projectId, taskKey: [...keys] }, { orderBy: [{ column: "queuedAt" }] })) {
    if (r.status !== "skipped" && r.lane !== "consulta") newest.set(r.taskKey!, r);
  }
  return new Map([...newest].filter(([, r]) => r.status === "fail").map(([key, r]) => [key, { summary: r.summary, at: r.endedAt?.toISOString() ?? null }]));
}
