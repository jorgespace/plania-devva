// PLA-I97-8: the Plania tools a role's run is offered, as data in the kit (kit/tools.json): a base every role keeps and
// what each role adds. Built from the tools runs called (26 of 65 in 391 runs) and the ones each role's prompt and the
// protocol name. A run is offered its list (pre-approved) and every other registered tool is named as disallowed, so
// it is not in the run's context, as functions already are (PLA-I3-12). The server still serves and checks every tool.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { kitRoot } from "./kit.js";
import { RUNNER_ROLES, type RunnerRole } from "./limits.js";

const TOOL = /^[a-z][a-z_]{1,40}$/;
type Lists = Partial<Record<RunnerRole, string[]>> & { consulta?: string[] };
const cache = new Map<string, { mtime: number; lists: Lists }>();

/** Each role's tool list from kit/tools.json, read once per change of the file. A missing or broken file means no
 *  list: the run is offered every tool, as before. */
export function roleToolLists(env: NodeJS.ProcessEnv = process.env): Lists {
  const file = path.join(kitRoot(env), "tools.json");
  let mtime = -1;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    // no file: no lists
  }
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.lists;
  const lists: Lists = {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { base?: unknown; roles?: Record<string, unknown>; consulta?: unknown };
    const names = (v: unknown) => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string" && TOOL.test(t)) : []);
    const base = names(raw.base);
    for (const role of RUNNER_ROLES) {
      const own = raw.roles?.[role];
      if (own === undefined) continue;
      lists[role] = [...new Set([...base, ...names(own)])];
    }
    // PLA-I103-3 (H-4): a Preguntar run's own list, whole (no base): reads and answer_consulta.
    if (raw.consulta !== undefined) lists.consulta = [...new Set(names(raw.consulta))];
  } catch {
    // not JSON: no lists
  }
  cache.set(file, { mtime, lists });
  return lists;
}

export const roleTools = (role: RunnerRole, env: NodeJS.ProcessEnv = process.env): string[] | null => roleToolLists(env)[role] ?? null;

/** PLA-I103-3 (H-4): what a Preguntar (consulta) run is offered, whoever's seat answers it: the read tools and
 *  answer_consulta, nothing that writes the plan. No list in the kit: every tool, as before. */
export const consultaTools = (env: NodeJS.ProcessEnv = process.env): string[] | null => roleToolLists(env).consulta ?? null;

/** The list without the Plania tools the run's settings deny (`mcp__plania__<tool>` rules, e.g. the QA lane's start,
 *  finish and thread_post), so a run is never pre-approved a tool its own settings refuse; those go to disallowed. */
export function withoutDenied(list: readonly string[], denyRules: readonly string[]): string[] {
  const denied = new Set(denyRules.map((r) => /^mcp__plania__([a-z_]+)$/.exec(r)?.[1]).filter((t): t is string => !!t));
  return list.filter((t) => !denied.has(t));
}
