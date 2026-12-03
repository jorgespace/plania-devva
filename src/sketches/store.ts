// PLA-I3-13: the sketch rows, read and written through the store port only (the runner and the round share them).
import type { Sketch } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { writeVia } from "../runner/limits.js";

export const SKETCH_OUTPUT_MAX = 6_000;

export async function sketchById(db: Q, id: string): Promise<Sketch | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return (await readerOf(db).get("sketches", { id })) ?? null;
}

type Patch = Partial<Pick<Sketch, "runId" | "worktreePath" | "status" | "summary" | "output" | "diff" | "endedAt">>;

// db: the plain Db (a write of its own, under the sketch's project) or a write's handle (the change goes in that write).
export async function setSketch(db: Q, sketch: Pick<Sketch, "id" | "projectId">, patch: Patch): Promise<void> {
  await writeVia(db, (uow) => uow.update("sketches", { id: sketch.id }, { ...patch, ...(patch.summary !== undefined ? { summary: patch.summary.slice(0, 500) } : {}) }), sketch.projectId);
}

/** A run's end as a sketch's status: kept and discarded are the owner's and stay. */
export const sketchStatusOf = (s: "ok" | "fail" | "stopped" | "skipped"): Sketch["status"] => (s === "ok" ? "done" : s === "stopped" ? "stopped" : "failed");
