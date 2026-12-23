// PLA-I102-5 (PLA-IDEA46): Llegando: what a running stage found so far, and what it is looking at now. Its part of the
// idea's read (company-idea.ts ideaDetail spreads extrasOf's result).
// Real failure: while Research worked on an idea the old screen showed a big empty «Investigación en curso» panel for
// minutes, and the owner could not tell anything was happening. A run now posts its findings as it goes (post_finding,
// src/mcp/findings.ts: events stage.finding and stage.searching) and the desk shows them as they arrive. Each event
// names its task, so the write's live change refreshes the open idea (lib/refresco.ts liveKeys ["idea", slug, key]).
//   findings      every stage.finding of the idea, oldest first: {stop, line, source, url, by (the seat), at}
//   searching     the newest stage.searching of the stop it sits on, while a run works it and nothing was delivered
//                 on that stage since; else null
//   usual_ms      per stop, the median time from reaching the stage to delivering it, over the project's last 20
//                 deliveries of that stage (a stop with fewer than 3 such deliveries is left out)
//   working_since when the run working on it now started (null when none runs)
//   skeleton_failed (PLA-350) the early skeleton's run could not start and nothing is trying any more: the failed
//                 run's summary, how many starts were tried and when the last one failed; else null
import { ST } from "../state/status.js";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { Actor, Task } from "../db/schema.js";
import { DELIVERED } from "../mcp/stage-docs.js";
import { skeletonIdeaOf } from "../runner/skeleton-step.js";
import { failReason } from "../runner/start-failures.js";
import { whoOf } from "./company-pedido.js";
import type { PedidoStop } from "./company-pedidos.js";
import { readerOf } from "../store/port.js";

export const FINDING = "stage.finding";
export const SEARCHING = "stage.searching";

/** The stop a running stage fills: the idea stage writes Entendido (the PO's reading), and so on. Ready has none. */
export const FINDING_STOP: Record<string, PedidoStop> = { idea: "entendido", research: "investigacion", design: "diseno", planning: "plan" };

/** How many of the project's newest deliveries of a stage the usual time looks at, and how many it needs. */
export const USUAL_LAST = 20;
export const USUAL_MIN = 3;

export type IdeaFindingView = { stop: PedidoStop; line: string; source: string | null; url: string | null; by: string; at: string };
export type IdeaSearching = { stop: PedidoStop; line: string; at: string };
export type IdeaLlegandoRead = {
  findings?: IdeaFindingView[];
  searching?: IdeaSearching | null;
  usual_ms?: Partial<Record<PedidoStop, number>>;
  working_since?: string | null;
  skeleton_failed?: { summary: string; tries: number; at: string } | null;
};

/** PLA-350: the idea's early skeleton could not start and its retries ran out (src/runner/start-retry.ts): the newest
 *  of its runs is a failed start and none waits or runs. Null once the idea is built or closed. */
export async function skeletonFailedOf(db: Db, t: Pick<Task, "projectId" | "key" | "kind" | "status" | "promotedTo">): Promise<IdeaLlegandoRead["skeleton_failed"]> {
  if (t.kind !== "idea" || t.status !== ST.open || t.promotedTo) return null;
  const rows = await readerOf(db).find("agentRuns", { projectId: t.projectId, taskKey: t.key }, { orderBy: [{ column: "queuedAt", desc: true }], limit: 12 });
  const own = rows.filter((r) => skeletonIdeaOf(r.reason) === t.key);
  const last = own[0];
  if (!last || last.status !== "fail" || !failReason(last.summary ?? "")) return null;
  let tries = 0;
  for (const r of own) {
    if (r.status !== "fail") break;
    tries += 1;
  }
  return { summary: last.summary ?? "", tries, at: (last.endedAt ?? last.queuedAt).toISOString() };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const isStop = (v: unknown): v is PedidoStop => typeof v === "string" && Object.values(FINDING_STOP).includes(v as PedidoStop);

/** The median of a list of numbers (the mean of the middle two for an even count). */
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

/** This feature's fields on the idea's read. */
export async function llegandoOf(db: Db, _slug: string, t: Task): Promise<IdeaLlegandoRead> {
  const r = readerOf(db);
  const evs = (await r.find("events", { taskId: t.id, type: [FINDING, SEARCHING, DELIVERED] }, { orderBy: [{ column: "id" }] })).map((e) => ({ type: e.type, payload: e.payload, actor: e.actor, at: e.createdAt }));
  const cache = new Map<string, string>();
  const findings: IdeaFindingView[] = [];
  for (const e of evs) {
    if (e.type !== FINDING) continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const line = str(p.line);
    if (!line || !isStop(p.stop)) continue;
    findings.push({ stop: p.stop, line, source: str(p.source), url: str(p.url), by: await whoOf(db, e.actor as Actor, cache), at: e.at.toISOString() });
  }
  // Who works on it now, and since when.
  const [run] = await r.find("agentRuns", { projectId: t.projectId, taskKey: t.key, status: ["starting", "running"] }, { orderBy: [{ column: "queuedAt", desc: true }], limit: 1 });
  const working = !!run && t.status === ST.open && !t.promotedTo;
  const stage = t.stage ?? "idea";
  const stop = FINDING_STOP[stage] ?? null;
  let searching: IdeaSearching | null = null;
  if (working && stop) {
    const lastDelivery = evs.findLast((e) => e.type === DELIVERED && (e.payload as { stage?: string }).stage === stage)?.at ?? null;
    const s = evs.findLast((e) => e.type === SEARCHING && (e.payload as { stop?: string }).stop === stop);
    const line = s ? str((s.payload as { line?: unknown }).line) : null;
    if (s && line && (!lastDelivery || s.at > lastDelivery)) searching = { stop, line, at: s.at.toISOString() };
  }
  return { findings, searching, usual_ms: await usualOf(db, t.projectId), working_since: working && run ? (run.startedAt ?? run.queuedAt).toISOString() : null, skeleton_failed: await skeletonFailedOf(db, t) };
}

export type Delivery = { taskId: string; stage: string; at: Date };
export type Reach = { taskId: string; stage: string; at: Date };

/** Per stop, the median ms from reaching a stage to delivering it. Each delivery counts from the newest time its idea
 *  reached that stage before it (an idea is on the idea stage from its creation); a delivery with no such moment is
 *  not counted. The newest USUAL_LAST counted deliveries of each stage, USUAL_MIN of them at least. Pure. */
export function usualFrom(deliveries: Delivery[], reaches: Reach[]): Partial<Record<PedidoStop, number>> {
  const out: Partial<Record<PedidoStop, number>> = {};
  const newestFirst = [...deliveries].sort((a, b) => b.at.getTime() - a.at.getTime());
  for (const [stage, stop] of Object.entries(FINDING_STOP)) {
    const spans: number[] = [];
    for (const d of newestFirst) {
      if (d.stage !== stage) continue;
      let from: Date | null = null;
      for (const r of reaches) if (r.taskId === d.taskId && r.stage === stage && r.at <= d.at && (!from || r.at > from)) from = r.at;
      if (!from) continue;
      spans.push(d.at.getTime() - from.getTime());
      if (spans.length >= USUAL_LAST) break;
    }
    if (spans.length >= USUAL_MIN) out[stop] = median(spans);
  }
  return out;
}

/** The project's usual time per stop, from its events: stage.delivered, and the stage moves (task.updated whose
 *  changes.stage is a pair, the same read as the loop's, src/runner/loop/state.ts). */
export async function usualOf(db: Db, projectId: string): Promise<Partial<Record<PedidoStop, number>>> {
  // The newest deliveries of each stage (twice as many as needed: one with no reach before it is not counted).
  const r = readerOf(db);
  const deliveries: Delivery[] = [];
  const kept = new Map<string, number>();
  for (const e of await r.find("events", { projectId, type: DELIVERED }, { orderBy: [{ column: "id", desc: true }] })) {
    const stage = (e.payload as { stage?: unknown } | null)?.stage;
    if (!e.taskId || typeof stage !== "string") continue;
    const n = (kept.get(stage) ?? 0) + 1;
    kept.set(stage, n);
    if (n <= USUAL_LAST * 2) deliveries.push({ taskId: e.taskId, stage, at: e.createdAt });
  }
  if (!deliveries.length) return {};
  const ids = [...new Set(deliveries.map((d) => d.taskId))];
  const moves = (await r.find("events", { taskId: ids, type: "task.updated" })).map((e) => {
    const stage = (e.payload as { changes?: { stage?: unknown } } | null)?.changes?.stage;
    return { taskId: e.taskId, to: Array.isArray(stage) && stage[1] != null ? String(stage[1]) : null, at: e.createdAt };
  });
  const born = await r.find("tasks", { id: ids });
  const reaches: Reach[] = [
    ...moves.filter((m) => m.taskId && m.to).map((m) => ({ taskId: m.taskId!, stage: m.to!, at: m.at })),
    ...born.map((b) => ({ taskId: b.id, stage: "idea", at: b.createdAt })),
  ];
  return usualFrom(deliveries, reaches);
}

// No route: the findings arrive over MCP (post_finding) and are read with the idea.
export const ideaLlegandoRoutes = new Hono();
