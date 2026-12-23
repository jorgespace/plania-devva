// PLA-I86-3 (fork PLA-I3-13): the sketch rows the runner and the round share.
import type { Sketch } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { writeVia } from "../runner/limits.js";
import { readerOf } from "../store/port.js";

export const SKETCH_OUTPUT_MAX = 6_000;

export async function sketchById(db: Q, id: string): Promise<Sketch | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return (await readerOf(db).get("sketches", { id })) ?? null;
}

type Patch = Partial<Pick<Sketch, "runId" | "worktreePath" | "status" | "summary" | "output" | "diff" | "endedAt">>;

// A run-bookkeeping write, like the runner's own agent_runs updates: on the handle it is given (the plain Db: a write
// of its own, under the sketch's project; or a write's handle, so the change goes in that write).
export async function setSketch(db: Q, sketch: Pick<Sketch, "id" | "projectId">, patch: Patch): Promise<void> {
  await writeVia(db, (uow) => uow.update("sketches", { id: sketch.id }, { ...patch, ...(patch.summary !== undefined ? { summary: patch.summary.slice(0, 500) } : {}) }), sketch.projectId);
}

/** A run's end as a sketch's status: kept and discarded are the owner's and stay. */
export const sketchStatusOf = (s: "ok" | "fail" | "stopped" | "skipped"): Sketch["status"] => (s === "ok" ? "done" : s === "stopped" ? "stopped" : "failed");
