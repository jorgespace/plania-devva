// PLA-I3-12 (PLA-I86-1): a project's function seats, and which seat takes a role's work (docs/functions.md).
//   A function seat is an agent row of the project's team whose role_template is the function's name
//   (planner-<slug>, worker-<slug>, verifier-<slug>, tender-<slug>). The owner switching settings.crew to "functions"
//   makes the missing ones in the same write; switching back leaves them, unused.
//   seatForRole: who takes a role's work in a project. On the ten roles: a seat of that role, never a function seat (as
//   serviceAgent always picked). On the four functions: the function that replaces the role, its seat in the project.
import type { Agent, Project } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { ne } from "../store/types.js";
import { FUNCTION_NAMES, functionDef, functionFor, functionOf, onFunctions, type FunctionName } from "./functions.js";
import { roleOf, writeVia, type RunnerRole } from "./limits.js";
import { RUNNER_CONFIG } from "./team.js";

type SeatProject = Pick<Project, "id" | "slug" | "title">;

export const functionSlug = (name: FunctionName, project: string): string => `${name}-${project}`;

/** The project's seat for a function, made when missing, inside the caller's write (as ensureMember does). Null
 *  when the kit does not define the function, or when its slug is held by a row that is not this project's seat for it
 *  (the work then stays on the role seat). */
export async function seatIn(tx: Q, project: SeatProject, name: FunctionName): Promise<Agent | null> {
  const def = functionDef(name);
  if (!def) return null;
  return writeVia(tx, async (uow) => {
    const mine = await uow.get("agents", { projectId: project.id, roleTemplate: name, status: ne("retired") });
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
  }, project.id);
}

/** The project's seat for one function, made when missing. */
export const ensureFunctionSeat = (tx: Q, project: SeatProject, name: FunctionName): Promise<Agent | null> => seatIn(tx, project, name);

/** Every function seat of the project, made when missing. */
export async function ensureFunctionSeats(tx: Q, project: SeatProject): Promise<Agent[]> {
  const out: Agent[] = [];
  for (const name of FUNCTION_NAMES) {
    const a = await seatIn(tx, project, name);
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
 *  (Asistente), and for a seat with no runner role. A scheduled wake (the seat's cadence) is upkeep: it goes to the
 *  tender, whichever role the seat had. */
export async function crewSeatFor(tx: Q, agent: Agent, project: SeatProject & Pick<Project, "settings">, scheduled = false): Promise<Agent> {
  if (!onFunctions(project.settings) || functionOf(agent)) return agent;
  const replaced = functionFor(roleOf(agent));
  if (!replaced) return agent;
  const fn: FunctionName = scheduled ? "tender" : replaced;
  return (await seatIn(tx, project, fn)) ?? agent;
}
