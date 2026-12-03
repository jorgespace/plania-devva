// PLA-I3-8 (El mundo): the order "a verifier writes the hidden scenarios before any worker starts", as a state
// condition admission checks (src/runner/runner.ts admit) and the loop's model states (src/runner/loop/model.ts,
// rule scenarios-first). It does not read or change the wake table.
//
// A worker run on a ticket of a project with the world on is held (held code scenarios) while the ticket has an approved
// behaviour with no scenario. The verifier (the QA lane's seat, role qa) is queued for the ticket then, unless one was
// already queued since the newest approval, so a held worker never waits on nothing and a verifier that ended without
// writing is not queued again for the same approval (its card says so; the owner decides).
import type { AgentRun, Project } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { roleOf } from "../runner/limits.js";
import { functionFor, functionOf, onFunctions } from "../runner/functions.js";
import { insertRun } from "../runner/queue.js";
import { readerOf, uowOf } from "../store/port.js";
import { gte } from "../store/types.js";
import { scenariosPending } from "./records.js";
import { worldOn } from "./settings.js";

// Roles that never wait: the verifier itself, and the planner and assistant, who do not build.
const NEVER_HELD = new Set(["qa", "product-owner", "asistente"]);

export const SCENARIOS_REASON = "Hidden scenarios first: write one for each behaviour the owner approved on this ticket, before the build starts (PLA-I3-8).";

/** The project's verifier seat: a team member of role qa, else a company one. Null when there is none.
 *  PLA-I3-12: a project on the four functions has its verifier function's seat; on the ten roles a function seat is
 *  never picked. */
export async function verifierAgent(tx: Q, projectId: string) {
  const live = (await readerOf(tx).find("agents")).filter((a) => a.status !== "retired");
  const p = await readerOf(tx).get("projects", { id: projectId });
  if (onFunctions(p?.settings)) {
    const fn = functionFor("qa");
    return live.find((a) => a.projectId === projectId && !!fn && functionOf(a) === fn) ?? null;
  }
  const rows = live.filter((a) => !functionOf(a) && roleOf(a) === "qa").sort((a, b) => a.slug.localeCompare(b.slug));
  return rows.find((a) => a.projectId === projectId) ?? rows.find((a) => !a.projectId) ?? null;
}

/** Whether admission holds this run for the hidden scenarios; queues the verifier when it does. Inside the admission
 * write. False for every run of a project without the world, and for every ticket without approved behaviours. */
export async function worldHolds(tx: Q, project: Pick<Project, "id" | "settings">, run: Pick<AgentRun, "lane" | "taskKey" | "trigger" | "role">): Promise<boolean> {
  if (!worldOn(project.settings) || run.lane !== "work" || !run.taskKey || run.trigger === "trial" || NEVER_HELD.has(run.role)) return false;
  const r = readerOf(tx);
  const t = await r.get("tasks", { projectId: project.id, key: run.taskKey });
  if (!t || !(await scenariosPending(tx, project, t.id))) return false;
  const verifier = await verifierAgent(tx, project.id);
  if (verifier) {
    const approved = await r.find("behaviours", { taskId: t.id, state: "approved" });
    const since = approved.reduce((m, b) => Math.max(m, (b.approvedAt ?? b.createdAt).getTime()), 0);
    const asked = await r.count("agentRuns", { agentId: verifier.id, projectId: project.id, workKey: `task:${t.key}`, queuedAt: gte(new Date(since)) });
    if (!asked) {
      await insertRun(tx, { agent: verifier, project, role: "qa", taskKey: t.key, trigger: "qa", reason: SCENARIOS_REASON, summary: "queued: hidden scenarios", queuedAt: uowOf(tx).now });
    }
  }
  return true;
}
