// PLA-301: one rule for «this initiative has started», read by the loop (src/runner/loop/state.ts, which wants no run
// on a step of an initiative that has not) and by the screen's turn (src/state/turn-facts.ts, which then shows the step
// as the owner's: the initiative waits for his go). Before, the loop knew the plan had not started while the screen
// said «Taller la toma al terminar lo que hace» and the watchdog asked the owner «Nadie mueve», which nothing answered.
// Started: Active or Shipping, or (not On hold) built from an idea the owner said «Constrúyelo» to (PLA-164). The
// owner's other go on an initiative in Planning is «Empezar» (src/api/company-empezar.ts), which makes it Active.
// «Despertar» on an idea is not a go (decision recorded on PLA-301): it wakes the stage's owner and nothing more.
import type { Db } from "../db/client.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { ST } from "./status.js";

export const initiativeStarted = (status: string, builtByOwner: boolean): boolean =>
  status === ST.active || status === ST.shipping || (status !== ST.onHold && builtByOwner);

export type ParentFacts = { id: string; key: string; status: string; built_by_owner: boolean; started: boolean };

/** Each parent by id, with whether the owner said «Constrúyelo» to the idea it came from, and whether it started. */
export async function parentsOf(q: Db, parentIds: readonly string[]): Promise<Map<string, ParentFacts>> {
  if (parentIds.length === 0) return new Map();
  const r = readerOf(q);
  const parents = await r.find("tasks", { id: [...parentIds] });
  if (!parents.length) return new Map();
  const promoted = (await r.find("tasks", { projectId: [...new Set(parents.map((p) => p.projectId))], kind: "idea", promotedTo: notNull() })).filter((i) =>
    parents.some((p) => p.projectId === i.projectId && p.key === i.promotedTo),
  );
  const said = new Set(promoted.length ? (await r.find("events", { taskId: promoted.map((i) => i.id), type: "pedido.construir" })).map((e) => e.taskId) : []);
  const built = new Set(promoted.filter((i) => said.has(i.id)).map((i) => `${i.projectId} ${i.promotedTo}`));
  return new Map(
    parents.map((p) => {
      const byOwner = built.has(`${p.projectId} ${p.key}`);
      return [p.id, { id: p.id, key: p.key, status: p.status, built_by_owner: byOwner, started: initiativeStarted(p.status, byOwner) }];
    }),
  );
}
