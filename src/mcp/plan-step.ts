// PLA-I73-3/5/6: the idea's plan step behind a ticket. The PO turns the plan into tickets after «Constrúyelo»; the
// step keeps what the plan said about it (its «Pruébalo» views, the steps it needs, the files it touches, its effort)
// and Plania reads it from the idea's planning delivery by the ticket's phase.
import { ST } from "../state/status.js";
import { readerOf, uowOf } from "../store/port.js";
import { cambioOfStep, deliveredFor, type PlanCambio, type PlanStep } from "./stage-docs.js";
import type { Emit, Q } from "./tx.js";

/** The plan steps of the idea promoted to this initiative, in order; null when there is none. */
export async function planOfInitiative(db: Q, projectId: string, initiativeKey: string): Promise<PlanStep[] | null> {
  // The most recently updated idea promoted to it.
  const [idea] = await readerOf(db).find("tasks", { projectId, kind: "idea", promotedTo: initiativeKey }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 });
  if (!idea) return null;
  const { stages } = await deliveredFor(db, idea.id);
  return stages.planning?.steps ?? null;
}

/** The plan step a ticket is: its initiative's plan, step number = phase. */
export async function planStepFor(db: Q, t: { projectId: string; parentId: string | null; phase: number | null }): Promise<PlanStep | null> {
  if (!t.parentId || !t.phase) return null;
  const init = await readerOf(db).get("tasks", { id: t.parentId });
  if (!init) return null;
  const steps = await planOfInitiative(db, t.projectId, init.key);
  return steps?.[t.phase - 1] ?? null;
}

/**
 * PLA-I82-5 (guided test 4): the PO filed an initiative's steps before the idea's promoted_to named it, so planDefaults
 * found no plan and every step was filed with no links (PLA-214 then chained them by phase: safe, but one at a time).
 * Once the plan is reachable (a step is filed, or the idea's promoted_to lands), every step still waiting its turn
 * (Backlog, never moved) gets the blockers its plan's depends_on names, among the steps already filed. Links are only
 * added: what a PO linked by hand stays. Steps that depend on the same parent then go Ready together once it lands
 * (promoteChained). Returns the keys that got new links.
 */
export async function linkPlanSteps(tx: Q, emit: Emit, projectId: string, initiative: { id: string; key: string }): Promise<string[]> {
  const steps = await planOfInitiative(tx, projectId, initiative.key);
  if (!steps?.some((s) => s.depends_on?.length)) return [];
  const uow = uowOf(tx);
  const siblings = (await uow.find("tasks", { projectId, parentId: initiative.id, kind: "ticket" })).map((t) => ({
    id: t.id,
    key: t.key,
    phase: t.phase,
    status: t.status,
    moved: t.statusChangedAt,
  }));
  const linked: string[] = [];
  for (const s of siblings) {
    if (!s.phase || s.status !== ST.backlog || s.moved) continue;
    const want = (steps[s.phase - 1]?.depends_on ?? []).flatMap((i) => siblings.filter((o) => o.phase === i + 1 && o.id !== s.id));
    if (!want.length) continue;
    const have = new Set((await uow.find("taskBlockers", { taskId: s.id })).map((r) => r.blockerId));
    // One link per blocker (the plan may name a step twice); the store refuses a repeated key.
    const add = [...new Map(want.filter((o) => !have.has(o.id)).map((o) => [o.id, o])).values()];
    if (!add.length) continue;
    for (const o of add) await uow.insert("taskBlockers", { taskId: s.id, blockerId: o.id });
    const cur = await uow.get("tasks", { id: s.id });
    if (cur) await uow.update("tasks", { id: s.id }, { version: cur.version + 1, updatedAt: uow.now });
    await emit("task.updated", { id: s.id, key: s.key }, { changes: { blocked_by: [null, add.map((o) => o.key).sort()] }, from_plan: true });
    linked.push(s.key);
  }
  return linked;
}

/** The blocked_by keys and areas a new step gets from its plan when the PO gave none: the tickets of the steps it
 * depends on (already filed, by phase) and the files it touches. */
export async function planDefaults(db: Q, projectId: string, parent: { id: string; key: string }, phase: number): Promise<{ blockers: string[]; areas: string[]; se_ve?: boolean; cambio?: PlanCambio } | null> {
  const steps = await planOfInitiative(db, projectId, parent.key);
  const step = steps?.[phase - 1];
  if (!step) return null;
  // PLA-I109-2: the plan's mark travels to the ticket. PLA-I111-3: so does its kind of change, until finish reads the diff.
  const cambio = cambioOfStep(step);
  const marks = { ...(typeof step.se_ve === "boolean" ? { se_ve: step.se_ve } : {}), ...(cambio ? { cambio } : {}) };
  if (!steps!.some((s) => s.depends_on || s.files || s.esqueleto)) return Object.keys(marks).length ? { blockers: [], areas: [], ...marks } : null;
  const siblings = await readerOf(db).find("tasks", { projectId, parentId: parent.id });
  const blockers = (step.depends_on ?? []).flatMap((i) => siblings.filter((s) => s.phase === i + 1).map((s) => s.key));
  return { blockers, areas: step.files ?? [], ...marks };
}
