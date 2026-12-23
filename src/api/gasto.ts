// PLA-I96-3: what a step or an initiative spent, for the screen's «Lo que gastó» (the step's page) and the
// initiative's «Tokens» line (its Resumen). One read, the runs it summed listed alongside, so the figure and its
// breakdown are always the same runs.
//
//   GET /api/company/projects/:slug/gasto/:key
//
// Which runs count is the board's rule (projectTokens, src/api/etapa.ts): a run counts toward the task its task_key
// names (the key or a former key), and only when its work key is task:<KEY>. Tokens are every kind, through the one
// helper (src/lib/run-tokens.ts). The cost is the CLI's list-price figure: on a subscription the owner pays the
// subscription, so every place that shows it says so (words in ui/src/lib/gasto.ts). A run whose cost was not
// recorded (before migration 0098, or a run whose usage nobody could count) leaves the sum's cost partial.
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { withDb } from "../db/client.js";
import { sumTokens, totalOf, type TokenCounts } from "../lib/run-tokens.js";
import { readerOf } from "../store/port.js";
import { projectOf } from "./company-runner.js";

export type Spent = TokenCounts & { total: number };
export type RunSpend = Spent & {
  id: string;
  task_key: string;
  agent: string;
  agent_name: string | null;
  role: string;
  model: string | null;
  status: string;
  started_at: string | null;
  minutes: number | null;
  cost_usd: number | null;
};
// cost_usd sums the runs that recorded one; cost_partial: some run did not (the sum is a floor).
export type SpendSum = Spent & { runs: number; minutes: number; cost_usd: number | null; cost_partial: boolean };
export type StepSpend = SpendSum & { key: string; title: string };
export type Gasto = {
  key: string;
  kind: "ticket" | "initiative";
  title: string;
  sum: SpendSum;
  // Newest first, every run summed.
  runs: RunSpend[];
  // Initiative only: each step's sum (most first, steps that spent nothing left out) and what was spent before
  // building (runs on the initiative's own key and on the ideas promoted to it).
  steps?: StepSpend[];
  before?: SpendSum;
};

function spentOf(t: TokenCounts): Spent {
  return { ...t, total: totalOf(t) };
}

/** The sum of some runs: every kind of token through the helper, the minutes they ran, and their list price. */
export function sumOf(runs: readonly RunSpend[]): SpendSum {
  const tokens = spentOf(sumTokens(runs));
  const priced = runs.filter((r) => r.cost_usd != null);
  const cost = priced.length ? Math.round(priced.reduce((a, r) => a + r.cost_usd!, 0) * 1e6) / 1e6 : null;
  const minutes = Math.round(runs.reduce((a, r) => a + (r.minutes ?? 0), 0) * 10) / 10;
  return { ...tokens, runs: runs.length, minutes, cost_usd: cost, cost_partial: priced.length > 0 && priced.length < runs.length };
}

/** Every run that counts toward the given tasks (by task id), newest first, tagged with the task id it counts for. */
export async function runsOfTasks(db: Db, projectId: string, taskIds: readonly string[]): Promise<(RunSpend & { task_id: string })[]> {
  if (!taskIds.length) return [];
  const r = readerOf(db);
  // Every key these tasks answer to: their own, and their former ones (task_aliases); a live key wins over an alias.
  const idOf = new Map<string, string>();
  for (const a of await r.find("taskAliases", { projectId, taskId: [...taskIds] })) idOf.set(a.alias, a.taskId);
  const wanted = new Set(taskIds);
  for (const t of idOf.size ? await r.find("tasks", { projectId, key: [...idOf.keys()] }) : []) if (!wanted.has(t.id)) idOf.delete(t.key);
  for (const t of await r.find("tasks", { projectId, id: [...taskIds] })) idOf.set(t.key, t.id);
  if (!idOf.size) return [];
  const runs = (await r.find("agentRuns", { projectId, taskKey: [...idOf.keys()] })).filter((x) => x.workKey.startsWith("task:"));
  const seatOf = new Map((runs.length ? await r.find("agents", { id: [...new Set(runs.map((x) => x.agentId))] }) : []).map((a) => [a.id, a]));
  const since = (x: (typeof runs)[number]) => (x.startedAt ?? x.queuedAt).getTime();
  return runs
    .sort((a, b) => since(b) - since(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((x) => {
      const seat = seatOf.get(x.agentId);
      if (!seat) return [];
      const counts = { input: Number(x.inputTokens), output: Number(x.outputTokens), cacheRead: Number(x.cacheReadTokens), cacheCreate: Number(x.cacheCreateTokens) };
      const minutes = x.startedAt && x.endedAt ? Math.max(0, Math.round(((x.endedAt.getTime() - x.startedAt.getTime()) / 60_000) * 10) / 10) : null;
      return [
        {
          ...spentOf(counts),
          id: x.id,
          task_id: idOf.get(x.taskKey!)!,
          task_key: x.taskKey!,
          agent: seat.slug,
          agent_name: seat.name,
          role: x.role,
          model: x.requestedModel,
          status: x.status,
          started_at: x.startedAt?.toISOString() ?? null,
          minutes,
          cost_usd: x.costUsd == null ? null : Number(x.costUsd),
        },
      ];
    });
}

const strip = ({ task_id: _t, ...r }: RunSpend & { task_id: string }): RunSpend => r;

/** What one ticket or one initiative spent; null when the project has no such task (or it is an idea). */
export async function gastoOf(db: Db, projectId: string, key: string): Promise<Gasto | null> {
  const r = readerOf(db);
  // The key, or a former key of the task (task_aliases).
  let task = await r.get("tasks", { projectId, key });
  if (!task) {
    const was = await r.get("taskAliases", { projectId, alias: key });
    if (was) task = await r.get("tasks", { id: was.taskId });
  }
  if (!task || (task.kind !== "ticket" && task.kind !== "initiative")) return null;
  const id = task.id;
  const head = { key: task.key, kind: task.kind as Gasto["kind"], title: task.title };
  if (task.kind === "ticket") {
    const runs = (await runsOfTasks(db, projectId, [id])).map(strip);
    return { ...head, sum: sumOf(runs), runs };
  }
  const steps = await r.find("tasks", { projectId, parentId: id, kind: "ticket" });
  const ideas = await r.find("tasks", { projectId, kind: "idea", promotedTo: head.key });
  const beforeIds = new Set([id, ...ideas.map((x) => x.id)]);
  const all = await runsOfTasks(db, projectId, [...beforeIds, ...steps.map((s) => s.id)]);
  const bySteps = steps
    .map((s) => ({ key: s.key, title: s.title, ...sumOf(all.filter((x) => x.task_id === s.id)) }))
    .filter((s) => s.runs > 0)
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
  return { ...head, sum: sumOf(all), runs: all.map(strip), steps: bySteps, before: sumOf(all.filter((r) => beforeIds.has(r.task_id))) };
}

export const gastoRoutes = new Hono();
gastoRoutes.get("/projects/:slug/gasto/:key", async (c) => {
  const out = await withDb(async (db) => {
    const p = await projectOf(db, c.req.param("slug"));
    return p ? gastoOf(db, p.id, c.req.param("key")) : null;
  });
  return out ? c.json(out) : c.json({ error: "NOT_FOUND" }, 404);
});
