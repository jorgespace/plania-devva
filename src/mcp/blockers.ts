import { isDeepStrictEqual } from "node:util";
import type { Actor, Task } from "../db/schema.js";
import { readerOf, uowOf } from "../store/port.js";
import type { Reader, Row } from "../store/types.js";
import { ToolError } from "./errors.js";
import { LANDED, ST } from "../state/status.js";
import { isGating } from "./owner-lines.js";
import { SYSTEM_ACTOR, iso, type Emit, type Q } from "./tx.js";
import { neutralAssignee } from "../owner.js";
import { defineWords, say } from "../words.js";

// PLA-I2-10: the note on a chain step that moved to Ready by itself, in the install's language; the Spanish is unchanged.
export const BLOCKER_WORDS = defineWords({
  es: { promoted: (keys: string) => `Pasa a Lista sola: ${keys} ya entró (PLA-54).` },
  en: { promoted: (keys: string) => `Moves to Ready by itself: ${keys} is in (PLA-54).` },
});

// blocked_by: a ticket (a key, or {task}) that must reach In review or later, or a typed blocker
// the server evaluates (R-15):
//   {env, condition, value}            contains_commit <sha> | migration_gte <n> | deployed_after [ISO]
//   {human_action: {assignee, text}}   cleared by the owner from the inbox
//   {env_flag: {env, flag, equals}}    a flag set with set_env
//   {time_after: ISO}                  the clock
//   {metric_gte: {name, value}}        a metric reported with set_metric or on a result
// get_task reports each with satisfied. When every blocker of a Blocked ticket holds, the server
// moves it to Ready on its own (blocker.satisfied).

export const ENV_CONDITIONS = ["contains_commit", "migration_gte", "deployed_after"] as const;
export const BLOCKER_TYPES = ["env", "human_action", "env_flag", "time_after", "metric_gte"] as const;
export const SETTLED_STATUSES = ["In review", "Merged", "Released", "Done"] as const;

export type BlockerInput =
  | string
  | { task: string }
  | { env: string; condition: string; value?: string | number }
  | { human_action: { assignee?: string; text: string; before_release?: boolean; file?: { path: string; append: string } } }
  | { env_flag: { env: string; flag: string; equals: string | number | boolean } }
  | { time_after: string }
  | { metric_gte: { name: string; value: number } };

export type TypedBlocker = { type: (typeof BLOCKER_TYPES)[number]; spec: Record<string, unknown> };

export const ENV_NAME = /^[a-z][a-z0-9_-]{0,29}$/;
export const METRIC_NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const SHA = /^[0-9a-f]{7,40}$/;

function envBlocker(b: { env: string; condition: string; value?: string | number }): TypedBlocker {
  const bad = (hint: string) => new ToolError("INVALID_ENV_CONDITION", { ...b, hint });
  if (!ENV_NAME.test(b.env)) throw bad("env is lowercase, e.g. prod");
  const raw = b.value === undefined ? undefined : String(b.value).trim();
  switch (b.condition) {
    case "contains_commit":
      if (!raw || !SHA.test(raw.toLowerCase())) throw bad("value is a commit sha (7-40 hex)");
      return { type: "env", spec: { env: b.env, condition: b.condition, value: raw.toLowerCase() } };
    case "migration_gte":
      if (!raw || !/^\d{1,6}$/.test(raw)) throw bad("value is a migration number, e.g. 9 or 0009");
      return { type: "env", spec: { env: b.env, condition: b.condition, value: String(Number(raw)) } };
    case "deployed_after": {
      // Without a value: deployed after now, i.e. the next deploy. The server sets the time.
      const at = raw ? new Date(raw) : new Date();
      if (Number.isNaN(at.getTime())) throw bad("value is an ISO-8601 time, or omit it for 'the next deploy'");
      return { type: "env", spec: { env: b.env, condition: b.condition, value: at.toISOString() } };
    }
    default:
      throw bad(`condition is one of ${ENV_CONDITIONS.join(", ")}`);
  }
}

function typedBlocker(b: Exclude<BlockerInput, string | { task: string } | { env: string; condition: string; value?: string | number }>): TypedBlocker {
  const bad = (type: string, hint: string) => new ToolError("INVALID_BLOCKER", { type, hint });
  if ("human_action" in b) {
    const text = b.human_action?.text?.trim();
    if (!text) throw bad("human_action", "text says what the owner has to do");
    // A file the session may not write (e.g. .env.example): the lines go with it, and Compañía commits them to the PR.
    const file = b.human_action.file;
    if (file && (typeof file.path !== "string" || !file.path.trim() || typeof file.append !== "string" || !file.append.trim()))
      throw bad("human_action", "file needs path (inside the repo) and append (the exact lines)");
    return {
      type: "human_action",
      spec: {
        assignee: neutralAssignee(b.human_action.assignee).assignee,
        text,
        ...(b.human_action.before_release ? { before_release: true } : {}),
        ...(file ? { file: { path: file.path.trim(), append: file.append } } : {}),
      },
    };
  }
  if ("env_flag" in b) {
    const f = b.env_flag ?? ({} as { env?: string; flag?: string; equals?: unknown });
    if (!f.env || !ENV_NAME.test(f.env)) throw bad("env_flag", "env is lowercase, e.g. prod");
    if (!f.flag || !/^[a-z][a-z0-9_]{0,59}$/.test(f.flag)) throw bad("env_flag", "flag is a snake_case name");
    if (!["string", "number", "boolean"].includes(typeof f.equals)) throw bad("env_flag", "equals is a string, number or boolean");
    return { type: "env_flag", spec: { env: f.env, flag: f.flag, equals: f.equals } };
  }
  if ("time_after" in b) {
    const at = new Date(b.time_after);
    if (!b.time_after || Number.isNaN(at.getTime())) throw bad("time_after", "an ISO-8601 time");
    return { type: "time_after", spec: { at: at.toISOString() } };
  }
  if ("metric_gte" in b) {
    const m = b.metric_gte ?? ({} as { name?: string; value?: unknown });
    if (!m.name || !METRIC_NAME.test(m.name)) throw bad("metric_gte", "name is lowercase, e.g. pickevent_nights");
    if (typeof m.value !== "number" || !Number.isFinite(m.value)) throw bad("metric_gte", "value is a number");
    return { type: "metric_gte", spec: { name: m.name, value: m.value } };
  }
  throw bad("unknown", "a task key, {task}, {env, condition, value}, {human_action}, {env_flag}, {time_after} or {metric_gte}");
}

export function parseBlockers(inputs: BlockerInput[]): { keys: string[]; typed: TypedBlocker[] } {
  const keys: string[] = [];
  const typed: TypedBlocker[] = [];
  for (const b of inputs) {
    if (typeof b === "string") keys.push(b);
    else if ("task" in b) keys.push(b.task);
    else if ("env" in b && "condition" in b) typed.push(envBlocker(b));
    else typed.push(typedBlocker(b));
  }
  return { keys: [...new Set(keys)], typed };
}

// Maps blocker keys to ids (aliases included). Unknown keys, and a task naming itself, are BLOCKER_NOT_FOUND.
export async function resolveTaskBlockers(db: Q, projectId: string, keys: string[], selfKey: string): Promise<string[]> {
  if (keys.length === 0) return [];
  if (keys.includes(selfKey)) throw new ToolError("BLOCKER_NOT_FOUND", { key: selfKey });
  const r = readerOf(db);
  const byKey = await r.find("tasks", { projectId, key: keys });
  const aliases = await r.find("taskAliases", { projectId, alias: keys });
  const viaAlias = aliases.length ? (await r.find("tasks", { id: [...new Set(aliases.map((a) => a.taskId))] })).filter((t) => t.projectId === projectId) : [];
  const aliased = new Set(viaAlias.map((t) => t.id));
  const matched = [...byKey, ...viaAlias];
  const found = new Set([...matched.map((t) => t.key), ...aliases.filter((a) => aliased.has(a.taskId)).map((a) => a.alias)]);
  const missing = keys.filter((k) => !found.has(k));
  if (missing.length) throw new ToolError("BLOCKER_NOT_FOUND", { keys: missing });
  if (matched.some((t) => t.key === selfKey)) throw new ToolError("BLOCKER_NOT_FOUND", { key: selfKey });
  return [...new Set(matched.map((t) => t.id))];
}

export async function replaceBlockers(tx: Q, taskId: string, blockerIds: string[], typed: TypedBlocker[]): Promise<void> {
  const uow = uowOf(tx);
  await uow.delete("taskBlockers", { taskId });
  // A human action already cleared stays cleared when the same list is written again.
  // 2.10: blockers parsed from an "Owner:" line belong to their text, not to blocked_by: they stay, and
  // a human action in the list with the same text as one of them is not written twice.
  const existing = await uow.find("blockers", { taskId });
  const parsedTexts = new Set(existing.filter((e) => e.spec.source === "parsed").map((e) => String(e.spec.text)));
  const dropped = existing.filter((e) => e.spec.source !== "parsed").map((e) => e.id);
  if (dropped.length) await uow.delete("blockers", { id: dropped });
  for (const blockerId of blockerIds) await uow.insert("taskBlockers", { taskId, blockerId });
  typed = typed.filter((b) => !(b.type === "human_action" && parsedTexts.has(String(b.spec.text))));
  for (const b of typed) {
    const same = existing.find((e) => e.type === b.type && JSON.stringify(e.spec) === JSON.stringify(b.spec));
    await uow.insert("blockers", { taskId, type: b.type, spec: b.spec, satisfiedAt: same?.satisfiedAt ?? null, satisfiedBy: same?.satisfiedBy ?? null });
  }
}

// The blocker rows of some tasks: ticket links and typed blockers.
type BlockerRows = { links: Row<"taskBlockers">[]; typed: Row<"blockers">[] };

async function blockerRowsOf(r: Reader, taskIds: string[]): Promise<BlockerRows> {
  if (!taskIds.length) return { links: [], typed: [] };
  return { links: await r.find("taskBlockers", { taskId: taskIds }), typed: await r.find("blockers", { taskId: taskIds }) };
}

// Whether one typed blocker holds at `now`, against the project's environments, commits and metrics
// (read once, on first need). A condition that cannot be evaluated does not hold.
export function typedHolds(r: Reader, projectId: string, now: Date) {
  let envs: Promise<Map<string, Row<"envStates">>> | undefined;
  let metrics: Promise<Map<string, number>> | undefined;
  const commits = new Map<string, Promise<string[]>>();
  const envOf = async (env: unknown) => {
    envs ??= r.find("envStates", { projectId }).then((rows) => new Map(rows.map((e) => [e.env, e])));
    return env == null ? undefined : (await envs).get(String(env));
  };
  const commitsOf = (env: string) => {
    let hit = commits.get(env);
    if (!hit) commits.set(env, (hit = r.find("envCommits", { projectId, env }).then((rows) => rows.map((c) => c.sha))));
    return hit;
  };
  const metricOf = async (name: unknown) => {
    metrics ??= r.find("projectMetrics", { projectId }).then((rows) => new Map(rows.map((m) => [m.name, m.value])));
    return name == null ? undefined : (await metrics).get(String(name));
  };
  return async (b: Row<"blockers">): Promise<boolean> => {
    const spec = b.spec;
    switch (b.type) {
      case "env": {
        const es = await envOf(spec.env);
        if (spec.condition === "migration_gte") return es?.migrationsApplied != null && es.migrationsApplied >= Number(spec.value);
        if (spec.condition === "deployed_after") return !!es?.deployedAt && spec.value != null && es.deployedAt > new Date(String(spec.value));
        if (spec.condition === "contains_commit") {
          if (spec.env == null || spec.value == null) return false;
          const prefix = String(spec.value);
          return (await commitsOf(String(spec.env))).some((sha) => sha.startsWith(prefix));
        }
        return false;
      }
      case "human_action":
        return b.satisfiedAt !== null;
      case "env_flag": {
        // jsonb equality between the flag's value and the expected one.
        const flags = (await envOf(spec.env))?.flags;
        if (!flags || spec.flag == null || !Object.hasOwn(flags, String(spec.flag)) || spec.equals === undefined) return false;
        return isDeepStrictEqual(flags[String(spec.flag)], spec.equals);
      }
      case "time_after":
        return spec.at != null && now >= new Date(String(spec.at));
      case "metric_gte": {
        const value = await metricOf(spec.name);
        return value !== undefined && value >= Number(spec.value);
      }
      default:
        return false;
    }
  };
}

// A typed blocker that counts (it is gating) and does not hold at `now`. The predicate reads the project's
// environments, commits and metrics once, on first need. Takes rows of one project.
export function typedBlockerOpen(r: Reader, projectId: string, now: Date): (b: Row<"blockers">) => Promise<boolean> {
  const holds = typedHolds(r, projectId, now);
  return async (b) => isGating(b.spec) && !(await holds(b));
}

async function unsatisfiedAmong(r: Reader, projectId: string, rows: BlockerRows, now: Date): Promise<Set<string>> {
  const out = new Set<string>();
  if (rows.links.length) {
    const status = new Map((await r.find("tasks", { id: [...new Set(rows.links.map((l) => l.blockerId))] })).map((t) => [t.id, t.status]));
    for (const l of rows.links) {
      const s = status.get(l.blockerId);
      if (s !== undefined && !(SETTLED_STATUSES as readonly string[]).includes(s)) out.add(l.taskId);
    }
  }
  const open = typedBlockerOpen(r, projectId, now);
  for (const b of rows.typed) {
    if (out.has(b.taskId)) continue;
    if (await open(b)) out.add(b.taskId);
  }
  return out;
}

// The tasks among taskIds (all of one project) with a blocker that does not hold at `now`: a blocking
// ticket not yet In review or later, or a gating typed blocker whose condition is false.
export async function blockedTaskIds(r: Reader, projectId: string, taskIds: string[], now: Date): Promise<Set<string>> {
  return unsatisfiedAmong(r, projectId, await blockerRowsOf(r, taskIds), now);
}

export type BlockerView =
  | { type: "task"; task: string; status: string; satisfied: boolean }
  | { type: "env"; env: string; condition: string; value: string; current: unknown; satisfied: boolean }
  | { type: "human_action"; id: string; assignee: string; text: string; satisfied: boolean; satisfied_at: string | null; source?: "parsed"; field?: string; gating?: boolean }
  | { type: "env_flag"; env: string; flag: string; equals: unknown; current: unknown; satisfied: boolean }
  | { type: "time_after"; at: string; satisfied: boolean }
  | { type: "metric_gte"; name: string; value: number; current: number | null; satisfied: boolean };

// Every blocker of a task with whether it holds now.
export async function blockerList(db: Q, t: Pick<Task, "id" | "projectId">): Promise<BlockerView[]> {
  const r = readerOf(db);
  const links = await r.find("taskBlockers", { taskId: t.id });
  // The blocking tickets in key order, sorted by the store so text order stays the database's.
  const taskRows = links.length ? await r.find("tasks", { id: links.map((l) => l.blockerId) }, { orderBy: [{ column: "key" }] }) : [];
  const out: BlockerView[] = taskRows.map((b) => ({ type: "task", task: b.key, status: b.status, satisfied: (SETTLED_STATUSES as readonly string[]).includes(b.status) }));
  const rows = await r.find("blockers", { taskId: t.id }, { orderBy: [{ column: "type" }, { column: "createdAt" }] });
  // A spec without an env matches no environment (the port would read a missing value as "any").
  const envOf = async (env: string | undefined) => (env === undefined ? undefined : await r.get("envStates", { projectId: t.projectId, env }));
  for (const b of rows) {
    const spec = b.spec as Record<string, string>;
    if (b.type === "env") {
      const s = await envOf(spec.env);
      let current: unknown = null;
      let satisfied = false;
      if (spec.condition === "migration_gte") {
        current = s?.migrationsApplied ?? null;
        satisfied = s?.migrationsApplied != null && s.migrationsApplied >= Number(spec.value);
      } else if (spec.condition === "deployed_after") {
        current = iso(s?.deployedAt ?? null);
        satisfied = !!s?.deployedAt && s.deployedAt > new Date(spec.value!);
      } else {
        current = s?.commit ?? null;
        // A commit the environment is known to contain, named by any prefix of its sha.
        const known = spec.env === undefined || spec.value == null ? [] : await r.find("envCommits", { projectId: t.projectId, env: spec.env });
        satisfied = known.some((c) => c.sha.startsWith(spec.value!));
      }
      out.push({ type: "env", env: spec.env!, condition: spec.condition!, value: spec.value!, current, satisfied });
    } else if (b.type === "human_action") {
      const parsed = spec.source === "parsed" ? { source: "parsed" as const, field: spec.field!, gating: isGating(b.spec) } : {};
      out.push({ type: "human_action", id: b.id, assignee: spec.assignee!, text: spec.text!, satisfied: !!b.satisfiedAt, satisfied_at: iso(b.satisfiedAt), ...parsed });
    } else if (b.type === "env_flag") {
      const s = await envOf(spec.env);
      const current = s?.flags?.[spec.flag!] ?? null;
      out.push({ type: "env_flag", env: spec.env!, flag: spec.flag!, equals: b.spec.equals, current, satisfied: current !== null && current === b.spec.equals });
    } else if (b.type === "time_after") {
      out.push({ type: "time_after", at: spec.at!, satisfied: new Date(spec.at!) <= new Date() });
    } else {
      const m = spec.name === undefined ? undefined : await r.get("projectMetrics", { projectId: t.projectId, name: spec.name });
      const current = m?.value ?? null;
      out.push({ type: "metric_gte", name: spec.name!, value: Number(b.spec.value), current, satisfied: current !== null && current >= Number(b.spec.value) });
    }
  }
  return out;
}

export async function unsatisfiedBlockers(db: Q, t: Pick<Task, "id" | "projectId">) {
  // A line parsed from free text (outside blocked_note) reaches the inbox but never holds a claim.
  return (await blockerList(db, t)).filter((b) => !b.satisfied && !(b.type === "human_action" && b.gating === false));
}

// Blocked tickets that have blockers and none left unsatisfied go back to Ready, by the server.
// Runs at the end of writes that may have satisfied one (set_env, set_metric, a status change,
// a human action resolved) and from the blockers job for time_after.
export async function promoteUnblocked(tx: Q, emit: Emit, projectId: string): Promise<string[]> {
  const uow = uowOf(tx);
  const blocked = await uow.find("tasks", { projectId, status: "Blocked" });
  const rows = await blockerRowsOf(uow, blocked.map((t) => t.id));
  // Only a ticket held by something (a ticket, or a typed blocker that holds claims) is let go.
  const held = new Set([...rows.links.map((l) => l.taskId), ...rows.typed.filter((b) => isGating(b.spec)).map((b) => b.taskId)]);
  const unsatisfied = await unsatisfiedAmong(uow, projectId, rows, uow.now);
  const promoted: string[] = [];
  for (const r of blocked) {
    if (!held.has(r.id) || unsatisfied.has(r.id)) continue;
    // Read again: an earlier promotion in this loop may have moved it.
    const cur = await uow.get("tasks", { id: r.id });
    if (!cur || cur.status !== "Blocked") continue;
    const [u] = await uow.update(
      "tasks",
      { id: r.id, status: "Blocked", version: cur.version },
      { status: "Ready", blockedNote: null, statusChangedAt: uow.now, version: cur.version + 1, updatedAt: uow.now },
    );
    if (!u) continue;
    const satisfied = await blockerList(tx, { id: r.id, projectId });
    await emit("blocker.satisfied", u, { blockers: satisfied }, SYSTEM_ACTOR);
    await emit("task.status", u, { from: "Blocked", to: "Ready" }, SYSTEM_ACTOR);
    promoted.push(u.key);
  }
  promoted.push(...(await promoteChained(tx, emit, projectId)));
  return promoted;
}

// PLA-54: the steps of a plan wait in Backlog on the step before (a PO's plan is never filed Ready), and the
// landing wake (PLA-15) only looks at Ready tickets, so step 2 waited forever once step 1 landed. A step goes
// to Ready by the server when it was filed in Backlog and never moved since (one someone put back in Backlog
// stays put), its initiative is building (Active or Shipping), it waits on at least one ticket, every ticket it
// waits on has landed (Merged, Released or Done: its code is in the branch), and no other blocker holds.
// The move to Ready wakes Taller like any move (src/runner/events.ts).
// PLA-I73-2 (stacked steps): with settings.velocidad.apilar on (the default), one blocker that is In review with a
// branch counts too. The step then starts on top of that branch (src/runner/stack.ts), so Taller builds while the
// previous step waits for its photos and the owner; it is accepted only after the one under it (stackHold).
const CHAIN_LANDED: readonly string[] = LANDED;
// apilar is on unless the project's settings say false (a missing project or setting is the default, on).
const apilarOn = (p: { settings: { velocidad?: { apilar?: unknown } } } | undefined) => String(p?.settings?.velocidad?.apilar ?? "true") !== "false";
// PLA-I99-10 (ADR 0022): a step of an initiative on one branch (its `initiative.one_branch` marker) counts a sibling it
// waits on once that sibling is delivered (In review), whatever apilar says: accepting a step merges nothing, so waiting
// for a merge would wait for the initiative's close. The name is spelled here: the runner's module loads after this one.
const ONE_BRANCH = "initiative.one_branch";
// oneBranch: the ids of the initiatives that carry that marker.
const oneBranchSibling = (t: Task, b: Task, oneBranch: ReadonlySet<string>) =>
  b.status === ST.inReview && b.parentId !== null && b.parentId === t.parentId && oneBranch.has(b.parentId);

// PLA-214 (guided test 4): an initiative is building once it is Active or Shipping, or, still in Planning, once the
// owner said «Constrúyelo» to the idea it came from (PLA-164's rule): a PO that never moved it to Active left every
// step after the first in Backlog. Returns the ids of the initiatives among parents that are building.
async function buildingInitiatives(r: Reader, parents: Task[]): Promise<Set<string>> {
  const out = new Set(parents.filter((i) => i.status === ST.active || i.status === ST.shipping).map((i) => i.id));
  const planning = parents.filter((i) => i.status === ST.planning);
  if (!planning.length) return out;
  const ideas = (await r.find("tasks", { kind: "idea", projectId: [...new Set(planning.map((i) => i.projectId))] })).filter((x) => x.promotedTo !== null);
  for (const i of planning) {
    const mine = ideas.filter((x) => x.projectId === i.projectId && x.promotedTo === i.key);
    if (mine.length && (await r.find("events", { taskId: mine.map((x) => x.id), type: "pedido.construir" }, { limit: 1 })).length) out.add(i.id);
  }
  return out;
}

// PLA-I82-7 (guided test 4): a chain of loose steps (no initiative) waited in Backlog step by step until the owner
// pressed «Pasar a Lista» on each. The owner starting the first step starts the chain: a loose step filed in Backlog
// that never moved goes Ready once every step it waits on has landed and one of them was started by the owner (moved
// to Ready from the screen: WEB_ACTOR's session, spelled here because tx.js loads after this module) or went Ready by
// this same rule. A loose step nobody started keeps its chain in Backlog.
async function chainStarted(r: Reader, blocker: Task): Promise<boolean> {
  const moves = await r.find("events", { taskId: blocker.id, type: "task.status" });
  return moves.some((e) => {
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    return payload.to === ST.ready && ((e.actor as Actor | null)?.session_id === "web" || "unblocked_by" in payload);
  });
}

// tasks: the candidates (any projects). Returns each one that should move, with the keys it waited on in key order
// (PLA-214: a step chained by phase names the steps before it, by phase then key).
async function chainedReady(r: Reader, candidates: Task[], now: Date): Promise<{ task: Task; waited: string[] }[]> {
  const steps = candidates.filter((t) => t.kind === "ticket" && t.status === ST.backlog && t.statusChangedAt === null);
  if (!steps.length) return [];
  const parentIds = [...new Set(steps.filter((t) => t.parentId !== null).map((t) => t.parentId!))];
  const building = await buildingInitiatives(r, parentIds.length ? await r.find("tasks", { id: parentIds }) : []);
  const isBuilding = (t: Task) => t.parentId !== null && building.has(t.parentId);
  const oneBranch = new Set(building.size ? (await r.find("events", { taskId: [...building], type: ONE_BRANCH })).map((e) => e.taskId!) : []);
  const loose = (t: Task) => t.parentId === null;
  const considered = steps.filter((t) => isBuilding(t) || loose(t));
  if (!considered.length) return [];
  const links = await r.find("taskBlockers", { taskId: considered.map((t) => t.id) });
  const blockerTask = new Map((links.length ? await r.find("tasks", { id: [...new Set(links.map((l) => l.blockerId))] }, { orderBy: [{ column: "key" }] }) : []).map((b) => [b.id, b]));
  const projectRows = new Map((await r.find("projects", { id: [...new Set(considered.map((t) => t.projectId))] })).map((p) => [p.id, p]));
  // PLA-214: the tickets of each building initiative that has a step waiting on nothing, by phase then key.
  const phased = considered.filter((t) => isBuilding(t) && t.phase !== null && !links.some((l) => l.taskId === t.id));
  const phaseParents = [...new Set(phased.map((t) => t.parentId!))];
  const siblings = phaseParents.length ? await r.find("tasks", { parentId: phaseParents, kind: "ticket" }, { orderBy: [{ column: "phase" }, { column: "key" }] }) : [];
  const out: { task: Task; waited: string[] }[] = [];
  const unsatisfied = new Map<string, Set<string>>();
  const freeOfBlockers = async (t: Task) => {
    if (!unsatisfied.has(t.projectId)) {
      unsatisfied.set(t.projectId, await blockedTaskIds(r, t.projectId, considered.filter((x) => x.projectId === t.projectId).map((x) => x.id), now));
    }
    return !unsatisfied.get(t.projectId)!.has(t.id);
  };
  for (const t of considered) {
    const on = links.filter((l) => l.taskId === t.id).map((l) => blockerTask.get(l.blockerId));
    if (on.some((b) => !b)) continue;
    // blockerTask is in key order, so the keys come out sorted.
    const mine = new Set(on.map((b) => b!.id));
    const waitedKeys = () => [...blockerTask.values()].filter((b) => mine.has(b.id)).map((b) => b.key);
    if (isBuilding(t) && on.length) {
      // At most one blocker that has not landed, and that one In review with a branch while apilar is on. A delivered
      // sibling on the initiative's one branch holds nothing.
      const pending = on.filter((b) => !CHAIN_LANDED.includes(b!.status) && !oneBranchSibling(t, b!, oneBranch));
      if (pending.length > 1) continue;
      if (pending.some((b) => !(b!.status === ST.inReview && b!.branch !== null && apilarOn(projectRows.get(t.projectId))))) continue;
      if (!(await freeOfBlockers(t))) continue;
      out.push({ task: t, waited: waitedKeys() });
    } else if (isBuilding(t) && t.phase !== null && !on.length) {
      // PLA-214: a plan step filed with no «waits for» at all (the PO skipped the plan's depends_on) waits on the steps
      // before it by phase: it goes Ready once every lower-phase step of its initiative has landed.
      const before = siblings.filter((s) => s.parentId === t.parentId && s.phase !== null && s.phase < t.phase!);
      if (!before.length) continue;
      if (before.some((s) => !CHAIN_LANDED.includes(s.status) && s.status !== ST.wontDo && !oneBranchSibling(t, s, oneBranch))) continue;
      if (!(await freeOfBlockers(t))) continue;
      out.push({ task: t, waited: before.map((s) => s.key) });
    } else if (loose(t) && on.length) {
      if (on.some((b) => !CHAIN_LANDED.includes(b!.status))) continue;
      let started = false;
      for (const b of on) {
        if (b!.parentId === null && (await chainStarted(r, b!))) {
          started = true;
          break;
        }
      }
      if (!started) continue;
      if (!(await freeOfBlockers(t))) continue;
      out.push({ task: t, waited: waitedKeys() });
    }
  }
  return out;
}

export async function promoteChained(tx: Q, emit: Emit, projectId: string): Promise<string[]> {
  const uow = uowOf(tx);
  const promoted: string[] = [];
  for (const { task, waited } of await chainedReady(uow, await uow.find("tasks", { projectId, status: "Backlog" }), uow.now)) {
    const cur = await uow.get("tasks", { id: task.id });
    if (!cur || cur.status !== "Backlog") continue;
    const [u] = await uow.update("tasks", { id: task.id, status: "Backlog" }, { status: "Ready", statusChangedAt: uow.now, version: cur.version + 1, updatedAt: uow.now });
    if (!u) continue;
    await emit("task.status", u, { from: "Backlog", to: "Ready", unblocked_by: waited }, SYSTEM_ACTOR);
    await emit("note", u, { text: say(BLOCKER_WORDS).promoted(waited.join(", ")) }, SYSTEM_ACTOR);
    promoted.push(u.key);
  }
  return promoted;
}

// Projects with a chain step that should already be Ready: what the blockers job sweeps (a step whose blocker
// landed before PLA-54, or through a write that did not run promoteUnblocked).
export async function projectsWithChainedReady(tx: Q, now = new Date()): Promise<{ projectId: string; slug: string }[]> {
  const r = readerOf(tx);
  const ids = [...new Set((await chainedReady(r, await r.find("tasks", { status: "Backlog" }), now)).map((c) => c.task.projectId))];
  return ids.length ? (await r.find("projects", { id: ids })).map((p) => ({ projectId: p.id, slug: p.slug })) : [];
}

// A row id as Postgres prints it. Ids were matched as text, so only this canonical lowercase form names
// a row, and anything else is "not found" rather than a uuid parse error.
export const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The owner resolves a human action (the inbox); the ticket may move to Ready right away.
export async function resolveHumanAction(tx: Q, emit: Emit, projectId: string, blockerId: string, by: Actor, note?: string) {
  const uow = uowOf(tx);
  const row = typeof blockerId === "string" && UUID_TEXT.test(blockerId) ? await uow.get("blockers", { id: blockerId, type: "human_action" }) : undefined;
  const task = row ? await uow.get("tasks", { id: row.taskId }) : undefined;
  if (!row || !task || task.projectId !== projectId) throw new ToolError("BLOCKER_NOT_FOUND", { blocker_id: blockerId });
  const b = { b: row, taskKey: task.key, taskId: task.id };
  if (!b.b.satisfiedAt) {
    await uow.update("blockers", { id: b.b.id }, { satisfiedAt: uow.now, satisfiedBy: by });
    await emit("blocker.resolved", { id: b.taskId, key: b.taskKey }, { blocker_id: b.b.id, text: (b.b.spec as { text: string }).text });
  }
  // 2.10: what the owner says about it lands in the ticket's log as his note.
  if (note?.trim()) await emit("note", { id: b.taskId, key: b.taskKey }, { text: note.trim(), blocker_id: b.b.id }, by);
  await promoteUnblocked(tx, emit, projectId);
  return { blocker_id: b.b.id, key: b.taskKey };
}

// Human actions waiting on the owner, for the inbox.
export async function openHumanActions(db: Q, projectId: string) {
  const r = readerOf(db);
  const open = new Map((await r.find("tasks", { projectId })).filter((t) => t.status !== "Done" && t.status !== "Won't do").map((t) => [t.id, t]));
  if (!open.size) return [];
  const rows = await r.find("blockers", { taskId: [...open.keys()], type: "human_action", satisfiedAt: null }, { orderBy: [{ column: "createdAt" }] });
  return rows.map((b) => ({ b, t: open.get(b.taskId)! }));
}

export async function setMetricInTx(tx: Q, emit: Emit, projectId: string, name: string, value: number, by: Actor) {
  if (!METRIC_NAME.test(name)) throw new ToolError("INVALID_METRIC", { field: "name" });
  if (!Number.isInteger(value)) throw new ToolError("INVALID_METRIC", { field: "value" });
  const uow = uowOf(tx);
  if (await uow.get("projectMetrics", { projectId, name })) await uow.update("projectMetrics", { projectId, name }, { value, by, updatedAt: uow.now });
  else await uow.insert("projectMetrics", { projectId, name, value, by });
  await emit("metric.set", null, { name, value });
  await promoteUnblocked(tx, emit, projectId);
  return { name, value };
}

export async function projectMetricsOf(db: Q, projectId: string) {
  const rows = await readerOf(db).find("projectMetrics", { projectId }, { orderBy: [{ column: "name" }] });
  return Object.fromEntries(rows.map((m) => [m.name, { value: m.value, by: m.by, updated_at: iso(m.updatedAt) }]));
}
