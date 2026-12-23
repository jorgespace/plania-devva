// Upstream's migrations that change rows already stored, as data steps for the devva store (it has no migrations):
//   oldStills        0105_fotos_viejas (PLA-I109-5): deletes the stills of the old before-and-after photo pass (side
//                    «antes» and «despues»). Their files go with the capture store's own prune.
//   sameCommitMark   0111_same_commit_mark (PLA-377): a step delivered twice at one commit, named short and then whole,
//                    recorded the empty range short..whole and lost its «se ve» mark; this gives it back.
// Both are safe to run twice: the second run finds nothing. The owner runs them (scripts/devva-stored-fixes.ts), with a
// backup first; no agent applies them to a real store.
import type { Row, UnitOfWork } from "./types.js";

export async function oldStills(uow: UnitOfWork): Promise<number> {
  return (await uow.delete("captureStills", { side: ["antes", "despues"] as never })).length;
}

type Range = { from?: string | null; to?: string | null };
type Reach = { real?: string; files?: unknown };

// Only a step whose newest delivery is such an empty range, after a real one that ended at the same commit, whose newest
// reading had no files and whose reading before it did reach a screen.
export function lostItsMark(events: readonly Row<"events">[]): boolean {
  const newestFirst = [...events].sort((a, b) => Number(b.id) - Number(a.id));
  const [last, ...earlier] = newestFirst.filter((e) => e.type === "step.commits").map((e) => e.payload as Range);
  if (!last?.from || !last.to || !(last.from.startsWith(last.to) || last.to.startsWith(last.from))) return false;
  if (!earlier.some((e) => e.to === last.from && e.from !== last.from)) return false;
  const [now, before] = newestFirst.filter((e) => e.type === "step.reach").map((e) => e.payload as Reach);
  return now?.real === "no_se_ve" && Array.isArray(now.files) && now.files.length === 0 && before?.real === "se_ve";
}

export async function sameCommitMark(uow: UnitOfWork): Promise<string[]> {
  const steps = await uow.find("tasks", { cambio: "no_se_ve" });
  const byTask = new Map<string, Row<"events">[]>();
  for (const e of await uow.find("events", { type: ["step.commits", "step.reach"] })) if (e.taskId) byTask.set(e.taskId, [...(byTask.get(e.taskId) ?? []), e]);
  const fixed: string[] = [];
  for (const t of steps) {
    if (!lostItsMark(byTask.get(t.id) ?? [])) continue;
    await uow.update("tasks", { id: t.id }, { seVe: true, cambio: "se_ve" });
    fixed.push(t.key);
  }
  return fixed;
}
