// PLA-I108-6: «Lo que asumí», for the owner's one card at the end of an initiative (src/asking/at-end.ts has the whole
// picture). A leaf: the store and the stage data only.
import type { Actor } from "../db/schema.js";
import { deliveredFor } from "../mcp/stage-docs.js";
import { SYSTEM_ACTOR, isScreenActor, type Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";

export type Assumed = { question: string; answer: string; step: string | null; from: "plan" | "build" };

const byAgent = (a: Actor | null | undefined): boolean => !!a && !isScreenActor(a) && a.agent !== "owner" && a.agent !== SYSTEM_ACTOR.agent;

/**
 * «Lo que asumí»: the open decisions somebody other than the owner closed on this initiative. from "plan": what the
 * plan relied on (the planning stage's assumptions of the idea it came from). from "build": the team's questions an
 * agent answered while it was built (under «Al final», the product owner).
 */
export async function assumedOf(db: Q, projectId: string, initiative: { id: string; key: string }): Promise<Assumed[]> {
  const r = readerOf(db);
  const out: Assumed[] = [];
  const idea = await r.get("tasks", { projectId, kind: "idea", promotedTo: initiative.key });
  if (idea) {
    const planned = (await deliveredFor(db, idea.id)).stages.planning?.assumptions ?? [];
    for (const a of planned) if (a.question && a.answer) out.push({ question: a.question, answer: a.answer, step: null, from: "plan" });
  }
  const steps = await r.find("tasks", { parentId: initiative.id, kind: "ticket" });
  const ids = [initiative.id, ...steps.map((s) => s.id)];
  const qs = await r.find("questions", { taskId: ids, humanOnly: false, answeredAt: notNull() }, { orderBy: [{ column: "answeredAt" }] });
  for (const q of qs) {
    if (!byAgent(q.answeredBy as Actor | null) || !q.answer) continue;
    out.push({ question: q.question, answer: q.answer, step: steps.find((s) => s.id === q.taskId)?.title ?? null, from: "build" });
  }
  return out;
}
