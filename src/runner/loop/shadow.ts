// PLA-I3-4: the loop in shadow. With PLANIA_LOOP=shadow, admission and the loop's timer (act.ts loopPass) call
// shadowPass: it reads the plan (loadLoopState), works out the runs that should exist (desired), compares them with the
// runs there are (diff) and records each new difference as a loop.diff event. It starts nothing, queues nothing and
// changes no run. PLA-I3-5: with the wake table gone nothing else queues the plan's wakes either, so shadow is for
// diagnosis only (what the loop would queue); on, the default, queues them (act.ts). Off: it returns at once.
//
// Where loop.diff goes: the events log (the events table), beside the wake.queued rows it is compared with, not a
// domain event. Domain events (src/store/domain-events.ts) are the facts the loop reads; a record of what the loop
// itself thought would feed it its own output, and it is an observation for the owner's sessions to read with
// list_events, not a fact about the plan. Like wake.queued it is inserted directly, so no wake rule ever reads it.
import type { Db } from "../../db/client.js";
import { COMPANY, writeVia } from "../limits.js";
import { desired, diff, diffKey, loopMode, type LoopDiff, type LoopMode, type LoopState } from "./model.js";
import { loadLoopState } from "./state.js";

export const LOOP_DIFF_EVENT = "loop.diff";
// At most this many loop.diff rows in one pass; the rest wait for the next one (they are still differences then).
const MAX_PER_PASS = 50;

// The differences already recorded and still there: each is logged once while it lasts, again if it comes back.
const recorded = new Set<string>();
export function resetShadowForTests(): void {
  recorded.clear();
}

export type ShadowPass = { mode: LoopMode; differences: LoopDiff[]; recorded: LoopDiff[] };

function payloadOf(d: LoopDiff, state: LoopState, mode: LoopMode, source: string): { projectId: string; taskKey: string | null; payload: Record<string, unknown> } {
  const slug = (id: string) => state.agents.find((a) => a.id === id)?.slug ?? id;
  const role = (id: string) => state.agents.find((a) => a.id === id)?.role ?? null;
  if (d.kind === "missing") {
    const w = d.want;
    return {
      projectId: w.projectId,
      taskKey: w.taskKey,
      payload: { kind: "missing", mode, source, agent: slug(w.agentId), role: role(w.agentId), task_key: w.taskKey, rule: w.rule, since: new Date(w.since).toISOString() },
    };
  }
  const run = d.run;
  return {
    projectId: run.projectId,
    taskKey: run.taskKey,
    payload: { kind: "extra", mode, source, agent: slug(run.agentId), role: role(run.agentId), task_key: run.taskKey, run_id: run.id, trigger: run.trigger, queued_at: new Date(run.queuedAt).toISOString() },
  };
}

// One pass. Called outside any write (it reads committed state, then makes one write of its own for the events).
export async function shadowPass(db: Db, now: Date, opts: { env?: NodeJS.ProcessEnv; source?: "admission" | "timer" } = {}): Promise<ShadowPass> {
  const mode = loopMode(opts.env ?? process.env);
  if (mode === "off") return { mode, differences: [], recorded: [] };
  const state = await loadLoopState(db, now);
  const differences = diff(desired(state), state.runs);
  const keys = new Set(differences.map(diffKey));
  for (const k of [...recorded]) if (!keys.has(k)) recorded.delete(k);
  const fresh = differences.filter((d) => !recorded.has(diffKey(d))).slice(0, MAX_PER_PASS);
  if (!fresh.length) return { mode, differences, recorded: [] };
  const projectIds = new Set(state.projects.map((p) => p.id));
  // A write that belongs to no project: writeVia with COMPANY (PLA-I3-5, the review of PLA-I3-4).
  await writeVia(db, async (uow) => {
    for (const d of fresh) {
      const row = payloadOf(d, state, mode, opts.source ?? "admission");
      if (!projectIds.has(row.projectId)) continue;
      await uow.insert("events", { projectId: row.projectId, taskId: null, taskKey: row.taskKey, type: LOOP_DIFF_EVENT, actor: { agent: "plania", session_id: "loop" }, payload: row.payload });
    }
  }, COMPANY);
  for (const d of fresh) recorded.add(diffKey(d));
  return { mode, differences, recorded: fresh };
}
