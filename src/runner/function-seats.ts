// PLA-I3-12: a project's function seats, and which seat takes a role's work (docs/functions.md).
//   A function seat is an agent row of the project's team whose role_template is the function's name
//   (planner-<slug>, worker-<slug>, verifier-<slug>, tender-<slug>). The owner switching settings.crew to "functions"
//   makes the missing ones in the same write; switching back leaves them, unused.
//   seatForRole: who takes a role's work in a project. On the ten roles: a seat of that role, never a function seat (as
//   serviceAgent always picked). On the four functions: the function that replaces the role, its seat in the project.
import type { Agent, Project } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import type { UnitOfWork } from "../store/types.js";
import { FUNCTION_NAMES, functionDef, functionFor, functionOf, onFunctions, type FunctionName } from "./functions.js";
import { roleOf, writeVia, type RunnerRole } from "./limits.js";
import { RUNNER_CONFIG } from "./team.js";

export const functionSlug = (name: FunctionName, project: string): string => `${name}-${project}`;

/** The project's seat for a function, made when missing (inside the caller's write when there is one). Null when the
 *  kit does not define the function. */
export async function ensureFunctionSeat(tx: Q, project: Pick<Project, "id" | "slug" | "title">, name: FunctionName): Promise<Agent | null> {
  if (!functionDef(name)) return null;
  return writeVia(tx, (uow) => seatIn(uow, project, name), project.id);
}

/** The same, with the unit of work of a write already open. */
export async function seatIn(uow: UnitOfWork, project: Pick<Project, "id" | "slug" | "title">, name: FunctionName): Promise<Agent | null> {
  const def = functionDef(name);
  if (!def) return null;
  const mine = (await uow.find("agents", { projectId: project.id, roleTemplate: name })).find((a) => a.status !== "retired");
  if (mine) return mine;
  const slug = functionSlug(name, project.slug);
  const taken = await uow.get("agents", { slug });
  if (taken) return taken.projectId === project.id && taken.roleTemplate === name ? taken : null;
  return uow.insert("agents", {
    slug,
    name: `${def.title} ${project.title || project.slug}`.slice(0, 60),
    role: name,
    title: def.title,
    kind: "bot",
    capabilities: [],
    note: "",
    status: "idle",
    adapter: RUNNER_CONFIG.adapter,
    adapterConfig: RUNNER_CONFIG.adapterConfig,
    heartbeatMinutes: null,
    projectId: project.id,
    roleTemplate: name,
  });
}

/** Every function seat of the project, made when missing. */
export async function ensureFunctionSeats(tx: Q, project: Pick<Project, "id" | "slug" | "title">): Promise<Agent[]> {
  const out: Agent[] = [];
  for (const name of FUNCTION_NAMES) {
    const a = await ensureFunctionSeat(tx, project, name);
    if (a) out.push(a);
  }
  return out;
}

/** Who takes a role's work in a project, from the rows given (live runner agents). See the top of the file. */
export function seatForRole(rows: readonly Agent[], role: RunnerRole, project: Pick<Project, "id" | "settings">): Agent | null {
  const fn = onFunctions(project.settings) ? functionFor(role) : null;
  if (fn) return rows.find((a) => a.projectId === project.id && functionOf(a) === fn) ?? null;
  const matching = rows.filter((a) => !functionOf(a) && roleOf(a) === role);
  const team = matching.filter((a) => a.projectId === project.id);
  if (team.length) return team[0]!;
  const shared = matching.filter((a) => !a.projectId);
  return shared.find((a) => a.slug === role) ?? shared[0] ?? null;
}

/** The seat that runs work queued for `agent` in a project on the four functions: the function seat that replaces its
 *  role, made when missing. The agent itself on the ten roles, for a function seat, for a role no function replaces
 *  (Asistente), and for a seat with no runner role. A scheduled wake (the seat's cadence, `scheduled`) is upkeep: it goes
 *  to the tender, whichever role the seat had. */
export async function crewSeatFor(uow: UnitOfWork, agent: Agent, project: Pick<Project, "id" | "slug" | "title" | "settings">, scheduled = false): Promise<Agent> {
  if (!onFunctions(project.settings) || functionOf(agent)) return agent;
  const replaced = functionFor(roleOf(agent));
  if (!replaced) return agent;
  const fn: FunctionName = scheduled ? "tender" : replaced;
  return (await seatIn(uow, project, fn)) ?? agent;
}

