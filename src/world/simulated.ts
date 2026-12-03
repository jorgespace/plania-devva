// PLA-I3-19 (usuarios simulados, docs/maintenance.md): simulated users and their results.
//   user    a goal in the owner's plain words, the part of the product it belongs to (an initiative or a ticket with no
//           initiative, or a goal: the parts of the Producto map) and the steps it may take. The owner writes them
//           (his screen's cookie routes, src/api/simulated.ts); no agent does.
//   result  whether one walk reached the goal, written only by the run that walked (record_simulated_result, its own
//           run token: a live run whose work key is simuser:<that user>). One per run.
//   number  per part: of its active users with a result, how many reached their goal in their latest walk. Read by the
//           Producto map into the tile's «7 de 10 personas lo logran». It never proves a behaviour (callerOf never
//           counts a walk as the verifier) and never changes a tile's colour (the colour is scenario results only).
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import type { SimulatedUser, SimulatedUserResult } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { findProject } from "../mcp/queries.js";
import { writeTx, type Ctx, type Q } from "../mcp/tx.js";
import { writeVia } from "../runner/limits.js";
import { simulatedUserOfRun } from "../runner/queue.js";
import { readerOf, uowOf } from "../store/port.js";

export const SIM_GOAL_MAX = 300;
export const SIM_STEPS_MAX = 12;
export const SIM_STEP_MAX = 200;
export const SIM_NOTE_MAX = 300;
export const SIM_USERS_MAX = 50; // per project
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The part a user belongs to, as the map names parts: the task's id, or the goal's. */
export const partOfUser = (u: Pick<SimulatedUser, "taskId" | "goalId">): string | null => u.taskId ?? u.goalId ?? null;

export type SimulatedUserView = { id: string; part_id: string | null; goal: string; steps: string[]; state: string; last: { reached: boolean; at: string } | null };

// ---- The owner's records

export type NewSimulatedUser = { part_id?: unknown; goal?: unknown; steps?: unknown };
type Refusal = { error: "INVALID_BODY"; field: string; hint: string } | { error: "NO_PART" } | { error: "TOO_MANY" };

/** Checks the owner's body; the part must be one of the project's map parts: an initiative or a ticket with none, or a goal. */
export async function createSimulatedUser(db: Db, projectId: string, body: NewSimulatedUser): Promise<{ ok: true; user: SimulatedUser } | ({ ok: false } & Refusal)> {
  const goal = typeof body.goal === "string" ? body.goal.trim() : "";
  if (!goal || goal.length > SIM_GOAL_MAX) return { ok: false, error: "INVALID_BODY", field: "goal", hint: `1 to ${SIM_GOAL_MAX} characters` };
  const steps = Array.isArray(body.steps) ? body.steps.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean) : [];
  if (!Array.isArray(body.steps) || !steps.length || steps.length > SIM_STEPS_MAX || steps.some((s) => s.length > SIM_STEP_MAX)) return { ok: false, error: "INVALID_BODY", field: "steps", hint: `1 to ${SIM_STEPS_MAX} lines of up to ${SIM_STEP_MAX} characters` };
  const partId = typeof body.part_id === "string" && UUID.test(body.part_id) ? body.part_id : null;
  if (!partId) return { ok: false, error: "INVALID_BODY", field: "part_id", hint: "the id of a part of the map" };
  const r = readerOf(db);
  const task = await r.get("tasks", { id: partId, projectId });
  const isPart = !!task && (task.kind === "initiative" || (task.kind === "ticket" && !task.parentId));
  const goalRow = isPart ? undefined : await r.get("goals", { id: partId, projectId });
  if (!isPart && !goalRow) return { ok: false, error: "NO_PART" };
  if ((await r.count("simulatedUsers", { projectId, state: "active" })) >= SIM_USERS_MAX) return { ok: false, error: "TOO_MANY" };
  const user = await writeVia(db, (uow) => uow.insert("simulatedUsers", { projectId, taskId: isPart ? partId : null, goalId: goalRow ? partId : null, goal, steps }), projectId);
  return { ok: true, user };
}

export async function retireSimulatedUser(db: Db, projectId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  return writeVia(
    db,
    async (uow) => {
      const u = await uow.get("simulatedUsers", { id, projectId });
      if (!u) return false;
      await uow.update("simulatedUsers", { id }, { state: "retired", updatedAt: uow.now });
      return true;
    },
    projectId,
  );
}

export async function listSimulatedUsers(db: Q, projectId: string): Promise<SimulatedUserView[]> {
  const r = readerOf(db);
  const users = await r.find("simulatedUsers", { projectId }, { orderBy: [{ column: "createdAt" }] });
  const results = await r.find("simulatedUserResults", { projectId });
  return users.map((u) => {
    const last = latestOf(results, u.id);
    return { id: u.id, part_id: partOfUser(u), goal: u.goal, steps: u.steps, state: u.state, last: last ? { reached: last.reached, at: last.at.toISOString() } : null };
  });
}

const latestOf = (results: SimulatedUserResult[], userId: string): SimulatedUserResult | undefined =>
  results.filter((x) => x.userId === userId).sort((a, b) => b.at.getTime() - a.at.getTime())[0];

// ---- The number per part

export type PeopleCount = { reached: number; total: number };

/** Per part: of its active users with a result, how many reached their goal in their latest walk. Pure. */
export function peopleByPart(users: Pick<SimulatedUser, "id" | "taskId" | "goalId" | "state">[], results: SimulatedUserResult[]): Map<string, PeopleCount> {
  const out = new Map<string, PeopleCount>();
  for (const u of users) {
    const part = partOfUser(u);
    if (!part || u.state !== "active") continue;
    const last = latestOf(results, u.id);
    if (!last) continue;
    const c = out.get(part) ?? { reached: 0, total: 0 };
    c.total += 1;
    if (last.reached) c.reached += 1;
    out.set(part, c);
  }
  return out;
}

export async function projectPeople(db: Q, projectId: string): Promise<Map<string, PeopleCount>> {
  const r = readerOf(db);
  const users = await r.find("simulatedUsers", { projectId, state: "active" });
  if (!users.length) return new Map();
  return peopleByPart(users, await r.find("simulatedUserResults", { projectId }));
}

// ---- The walk's own result (record_simulated_result)

export type SimulatedResultInput = { project: string; reached: boolean; note?: string };

/** Only the live run that walks for a simulated user, by its own run token, records that walk's result. */
export async function recordSimulatedResult(db: Db, input: SimulatedResultInput, identity: Pick<Identity, "runId"> | null | undefined, ctx: Ctx) {
  const p = await findProject(db, input.project);
  const runId = identity?.runId;
  const run = runId && UUID.test(runId) ? await readerOf(db).get("agentRuns", { id: runId }) : undefined;
  const userId = run ? simulatedUserOfRun(run) : null;
  if (!run || !userId || run.projectId !== p.id || !["starting", "running"].includes(run.status)) {
    throw new ToolError("SIMULATED_USER_ONLY", { hint: "only the run Plania started for a simulated user records its walk" });
  }
  if (typeof input.reached !== "boolean") throw new ToolError("INVALID_FILTER", { field: "reached", hint: "true or false" });
  const note = (input.note ?? "").trim().slice(0, SIM_NOTE_MAX);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const user = await uow.get("simulatedUsers", { id: userId, projectId: p.id });
    if (!user) throw new ToolError("SIMULATED_USER_ONLY", { hint: "the simulated user is gone" });
    const had = await uow.get("simulatedUserResults", { runId: run.id });
    const row = had ? (await uow.update("simulatedUserResults", { id: had.id }, { reached: input.reached, note, at: uow.now }))[0]! : await uow.insert("simulatedUserResults", { projectId: p.id, userId, runId: run.id, reached: input.reached, note });
    // The log names ids and the outcome only.
    await emit("simulated_user.walked", null, { user_id: userId, reached: input.reached });
    return { simulated_user: userId, reached: row.reached };
  });
}
