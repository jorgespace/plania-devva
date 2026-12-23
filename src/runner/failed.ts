// PLA-16: a runner run that ended in fail still holds its ticket. The ticket stayed In progress until the
// lease ran out and nothing continued it. Each heartbeat tick this frees those tickets:
//   first failure in a row    the ticket goes back to Ready and the same agent is queued on it once more
//                             (the run resumes its session in the same worktree, so it keeps what it did)
//   second failure in a row   the ticket goes to Blocked with a line for the owner (a step in his inbox); when he
//                             marks it done the ticket returns to Ready and the event hook wakes the role
// "In a row" counts this agent's finished runs on the ticket, newest first, up to the first that did not
// fail. Odd: retry. Even: ask. So each time the owner lets it go on, the agent gets two attempts again.
// A stopped run is not a failure (the owner or a switch stopped it). A run that ended ok without closing its
// ticket is left to the lease: the reaper wakes the role when it runs out (src/runner/events.ts).
// The retry waits while the agent is busy or a switch is off: the ticket is freed only once its wake is queued.
//
// PLA-18: a run that a limit stopped (a budget at 100 %, a switch turned off) held its ticket the same way,
// and nothing restarted the work when the limit opened. Two more sweeps on each tick:
//   sweepStoppedRuns   a stopped run that still holds its ticket: the ticket goes back to Ready with a note
//                      that says why. No wake: the limit is still closed.
//   requeueHeld        a Ready ticket whose newest run was stopped or dropped by a limit (budget, switch,
//                      plan guard, a server restart that dropped the queue) is queued again for the same
//                      agent once the runner's own checks say it would start. Once: the queued run is then
//                      the newest. The owner's Detener is not a limit; Seguir is his.
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Agent, AgentRun, Project, Task } from "../db/schema.js";
import { unsatisfiedBlockers } from "../mcp/blockers.js";
import { ToolError } from "../mcp/errors.js";
import { SYSTEM_ACTOR, writeTx, type Ctx, type Emit, type Q } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { readerOf, uowOf } from "../store/port.js";
import { queueWake } from "./events.js";
import { sessionsOf } from "./run-session.js";
import { REFUSAL_STOP } from "./stream.js";
import { canStart, type RunnerDeps } from "./runner.js";
import { OWNER_LINE_PREFIX } from "../owner.js";
import { defineWords, say } from "../words.js";
import { ST } from "../state/status.js";

// Plania itself, as a plain writer: the system flag is for the pollers, whose moves stop at Merged and
// Released (SYSTEM_MOVES in src/mcp/lifecycle.ts), and Ready → Blocked is an ordinary ticket move.
const ctx = (): Ctx => ({ actor: { ...SYSTEM_ACTOR, machine: hostname() }, tool: "runner.failed_run" });

// "fail: error_max_turns (41 turns, session 491bc14d)" → "error_max_turns (41 turns)"
export const failureWords = (summary: string): string =>
  summary
    .replace(/^fail:\s*/i, "")
    .replace(/,?\s*session [0-9a-z-]+/gi, "")
    .replace(/\(\s*\)/g, "")
    .trim() || say(FAILED_WORDS).noDetail;

type Held = { task_id: string; key: string; project_id: string; run_id: string; agent_id: string; summary: string; stop_reason?: string | null } & Record<string, unknown>;

// PLA-I103-8: "fail: model refusal (category cyber, 3 turns, session 491bc14d)" → "cyber"; null when it names none.
export const refusalCategory = (summary: string): string | null => {
  const c = /\(category ([a-z][a-z0-9_-]*)/i.exec(summary)?.[1] ?? null;
  return c && c !== "none" ? c : null;
};

const atOf = (r: AgentRun) => (r.endedAt ?? r.queuedAt).getTime();
// Newest first: when it ended (or was queued, if it never did), then when it was queued.
const newestFirst = (a: AgentRun, b: AgentRun) => atOf(b) - atOf(a) || b.queuedAt.getTime() - a.queuedAt.getTime();
// Oldest end first, never-ended last, then by id (order by ended_at, id).
const byEnd = (a: AgentRun, b: AgentRun) => (a.endedAt?.getTime() ?? Infinity) - (b.endedAt?.getTime() ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// How many of this agent's finished runs on the ticket failed in a row, newest first.
export async function failStreak(db: Q, agentId: string, projectId: string, key: string): Promise<number> {
  const runs = (await readerOf(db).find("agentRuns", { agentId, projectId, taskKey: key, status: ["ok", "fail", "stopped"] })).sort(newestFirst).slice(0, 50);
  let n = 0;
  for (const r of runs) {
    if (r.status !== "fail") break;
    n += 1;
  }
  return n;
}

// The dead run's lease comes off and the ticket goes back to Ready, only if that run still holds it.
async function free(tx: Q, emit: Emit, row: Held, reason: string): Promise<Task | null> {
  const uow = uowOf(tx);
  const before = await uow.get("tasks", { id: row.task_id });
  if (!before || before.status !== ST.inProgress || !sessionsOf(row.run_id).includes(before.owner?.session_id ?? "")) return null;
  const [u] = await uow.update(
    "tasks",
    { id: before.id, status: ST.inProgress, version: before.version },
    { owner: null, claimedAt: null, leaseUntil: null, expiringWarnedAt: null, status: ST.ready, statusChangedAt: uow.now, version: before.version + 1, updatedAt: uow.now },
  );
  if (!u) return null;
  await emit("claim.released", u, { owner: before.owner ?? null, from: ST.inProgress, to: ST.ready, reason });
  return u;
}

async function retry(db: Db, p: Project, agent: Agent, row: Held): Promise<boolean> {
  return writeTx(db, p, ctx(), async (tx, emit) => {
    const t = await uowOf(tx).get("tasks", { id: row.task_id });
    // The lease may have run out inside this write: the reaper already freed the ticket and woke its role.
    if (!t || t.status !== ST.inProgress) return false;
    const task = { id: row.task_id, key: row.key };
    const out = await queueWake(tx, p, task, { agent, taskKey: row.key, reason: "retry after a failed run" }, "run.failed");
    if (out.kind !== "queued") return false;
    const u = await free(tx, emit, row, "run failed");
    if (!u) throw new Error(`PLA-16: ${row.key} changed hands inside the retry`);
    await emit("note", u, { text: say(FAILED_WORDS).retry(agent.name, failureWords(row.summary), retriesFresh(process.env)) });
    return true;
  });
}

async function hold(db: Db, p: Project, agent: Agent, row: Held, refused = false): Promise<boolean> {
  // PLA-I85-1: freed and Blocked are two writes; the loop must not queue the agent on the Ready ticket in between.
  const freed = await writeTx(db, p, { ...ctx(), noNudge: true }, (tx, emit) => free(tx, emit, row, refused ? "model refusal" : "run failed twice"));
  if (!freed) return false;
  // PLA-I108-6: under «Al final» a step that failed twice is the product owner's first (re-plan it or send it back),
  // once per step; a refusal, or a second time, is the owner's as before.
  const { rescueByPo } = await import("../asking/po-duties.js");
  const po = !refused && (await rescueByPo(db, p, freed, failureWords(row.summary)).catch(() => false));
  try {
    await setTask(
      db,
      {
        project: p.slug,
        key: row.key,
        status: ST.blocked,
        version: freed.version,
        note: po
          ? say(FAILED_WORDS).twicePo(agent.name, failureWords(row.summary))
          : `${OWNER_LINE_PREFIX} ${refused ? say(FAILED_WORDS).refused(agent.name, refusalCategory(row.summary)) : say(FAILED_WORDS).twice(agent.name, failureWords(row.summary))}`,
      } as never,
      ctx(),
    );
  } catch (error) {
    // Someone took or changed the freed ticket in between: it is theirs now. Anything else is a defect and
    // must be loud, or the ticket would sit in Ready with nobody told.
    if (!(error instanceof ToolError) || !["STALE_VERSION", "NOT_OWNER"].includes(error.code)) throw error;
    return false;
  }
  return true;
}

// Tickets In progress whose lease a run of this status holds (the owner's session is that run's), with the
// run; oldest end first.
// PLA-95 (guided test PLA-86, F-18): runs write as run-<16 hex> since PLA-I60-1 (run-session.ts), but both sweeps
// still joined on the 8-hex form, so a failed or stopped run never let go of its ticket. MIA-I10-2 hit Taller's turn
// limit and stayed In progress under the dead run's lease for two hours. Both spellings are matched now.
async function heldByRuns(db: Db, status: "fail" | "stopped"): Promise<(Held & { stop_reason: string | null; run: AgentRun })[]> {
  const r = readerOf(db);
  const pairs: { t: Task; run: AgentRun }[] = [];
  for (const t of await r.find("tasks", { kind: "ticket", status: ST.inProgress })) {
    for (const run of await r.find("agentRuns", { projectId: t.projectId, taskKey: t.key, status })) {
      if (sessionsOf(run.id).includes(t.owner?.session_id ?? "")) pairs.push({ t, run });
    }
  }
  return pairs
    .sort((a, b) => byEnd(a.run, b.run))
    .map(({ t, run }) => ({ task_id: t.id, key: t.key, project_id: t.projectId, run_id: run.id, agent_id: run.agentId, summary: run.summary, stop_reason: run.stopReason, run }));
}

export async function sweepFailedRuns(db: Db): Promise<{ retried: number; held: number }> {
  const r = readerOf(db);
  const out = { retried: 0, held: 0 };
  for (const row of await heldByRuns(db, "fail")) {
    const p = await r.get("projects", { id: row.project_id });
    const agent = await r.get("agents", { id: row.agent_id });
    if (!p || !agent) continue;
    const streak = await failStreak(db, row.agent_id, row.project_id, row.key);
    // A newer run of this agent on the ticket did not fail: the old lease is left to run out.
    if (streak === 0) continue;
    // PLA-I103-8 (H-8): the model declined this step. The same run again would be declined again: no blind retry,
    // the step goes to the owner at once, with the category.
    if (row.stop_reason === REFUSAL_STOP) {
      out.held += Number(await hold(db, p, agent, row, true));
      continue;
    }
    if (streak % 2 === 1) out.retried += Number(await retry(db, p, agent, row));
    else out.held += Number(await hold(db, p, agent, row));
  }
  return out;
}

// ---- PLA-18: runs a limit stopped, and work a limit held

// The limit that stopped a run or dropped a wake, when it is one that opens again (by itself or by the owner).
// "budget" is only read from runs made before PLA-21 removed the budgets: those requeue on the next tick.
export type Limit = "budget" | "switch" | "plan" | "restart";
export function limitOf(status: string, summary: string, stopReason: string | null): Limit | null {
  const text = status === "stopped" ? (stopReason ?? "") : status === "skipped" ? summary.replace(/^skipped:\s*/i, "") : "";
  if (text.startsWith("BUDGET_STOPPED")) return "budget";
  if (text === "company paused" || /^project \S+ paused$/.test(text)) return "switch";
  if (status === "skipped" && text.startsWith("plan guard")) return "plan";
  if (status === "skipped" && text === "server restarted") return "restart";
  return null;
}

// PLA-I2-10: the notes in the install's language; the Spanish is unchanged.
/** PLA-I95-4: whether a retry after a failed run starts a fresh session (freshReason: PLANIA_RETRY_FRESH, default "1"). */
export const retriesFresh = (env: NodeJS.ProcessEnv): boolean => (env.PLANIA_RETRY_FRESH ?? "1") !== "0";

export const FAILED_WORDS = defineWords({
  es: {
    noDetail: "sin detalle",
    // PLA-I95-4: a retry is a fresh session unless PLANIA_RETRY_FRESH=0 (freshReason in runner.ts).
    retry: (agent: string, why: string, fresh = true) => `La corrida de ${agent} terminó con error (${why}). Plania liberó el ticket y lo reintenta una vez, ${fresh ? "en una sesión nueva que lee el ticket y el trabajo ya hecho" : "en la misma sesión"}.`,
    twice: (agent: string, why: string) => `${agent} falló dos veces seguidas en este paso (${why}). Revisa qué lo detiene; cuando marques esto como hecho, lo retoma.`,
    // PLA-I108-6: under «Al final» the product owner looks first.
    twicePo: (agent: string, why: string) => `${agent} falló dos veces seguidas en este paso (${why}). PO lo revisa: lo replantea o lo devuelve con indicaciones. Todavía no te necesita.`,
    // PLA-I103-8: the model declined the step; it is not retried by itself.
    refused: (agent: string, category: string | null) => `El modelo de ${agent} se negó a seguir con este paso${category ? ` (categoría: ${category})` : ""}. Plania no lo reintenta solo, porque se negaría otra vez. Revisa cómo está escrito el paso o cambia el modelo del puesto; cuando marques esto como hecho, lo retoma.`,
    stopped: { budget: ["se acabó el presupuesto semanal", "se retoma enseguida: ya no hay límite semanal"], switch: ["el proyecto o la compañía se pusieron en pausa", "se retoma al reanudar"] } as Record<string, [string, string]>,
    resumable: "queda listo para retomarse",
    stoppedNote: (agent: string, why: string, then: string) => `La corrida de ${agent} se detuvo: ${why}. Plania liberó el ticket; ${then}.`,
  },
  en: {
    noDetail: "no detail",
    retry: (agent: string, why: string, fresh = true) => `${agent}'s run ended with an error (${why}). Plania freed the ticket and retries it once, ${fresh ? "in a fresh session that reads the ticket and the work already done" : "in the same session"}.`,
    twice: (agent: string, why: string) => `${agent} failed twice in a row on this step (${why}). Check what stops it; when you mark this done, it picks it up again.`,
    twicePo: (agent: string, why: string) => `${agent} failed twice in a row on this step (${why}). The product owner is looking at it: re-planning it or sending it back with directions. It does not need you yet.`,
    refused: (agent: string, category: string | null) => `${agent}'s model declined to go on with this step${category ? ` (category: ${category})` : ""}. Plania does not retry it by itself, because it would decline again. Check how the step is written or change the seat's model; when you mark this done, it picks it up again.`,
    stopped: { budget: ["the weekly budget ran out", "it picks up again right away: there is no weekly limit any more"], switch: ["the project or the company was paused", "it picks up again on resume"] } as Record<string, [string, string]>,
    resumable: "it is ready to pick up again",
    stoppedNote: (agent: string, why: string, then: string) => `${agent}'s run stopped: ${why}. Plania freed the ticket; ${then}.`,
  },
});
const REQUEUE_REASON: Record<Limit, string> = { budget: "budget open again", switch: "runs resumed", plan: "plan has room again", restart: "server restarted" };

export async function sweepStoppedRuns(db: Db): Promise<{ freed: number }> {
  const r = readerOf(db);
  let freed = 0;
  for (const row of await heldByRuns(db, "stopped")) {
    const p = await r.get("projects", { id: row.project_id });
    const agent = await r.get("agents", { id: row.agent_id });
    if (!p || !agent) continue;
    const limit = limitOf("stopped", row.summary, row.stop_reason);
    const w = say(FAILED_WORDS);
    const [why, then] = (limit && w.stopped[limit]) ?? [row.stop_reason?.trim() || w.noDetail, w.resumable];
    freed += Number(
      await writeTx(db, p, ctx(), async (tx, emit) => {
        const u = await free(tx, emit, row, "run stopped");
        if (!u) return false;
        await emit("note", u, { text: w.stoppedNote(agent.name, why, then) });
        return true;
      }),
    );
  }
  return { freed };
}

type HeldWork = { task_id: string; key: string; project_id: string; agent_id: string; status: string; summary: string; stop_reason: string | null; at: number };

const HELD_DAYS = 8;

export async function requeueHeld(db: Db, now = new Date(), deps: RunnerDeps = {}): Promise<{ requeued: number }> {
  // Each Ready, free, unblocked ticket with its newest run of any status; a queued or running one is not held.
  // PLA-48: an open idea too (Darle forma, a stage's Research or Artist, «Constrúyelo»): its wake can be dropped
  // the same way, most often by a deploy restarting the server while it waited out the PO's rest. Nothing else
  // queues it again: the loop's idea-stage rule is answered by the dropped run's turn (PLA-I85-1).
  // The window is the wall clock's, as it was in SQL, not the tick's now.
  const r = readerOf(db);
  const since = Date.now() - HELD_DAYS * 86_400_000;
  const found: HeldWork[] = [];
  const candidates = [
    ...(await r.find("tasks", { kind: "ticket", status: ST.ready, owner: null })),
    ...(await r.find("tasks", { kind: "idea", status: ST.open, owner: null, promotedTo: null })),
  ];
  for (const t of candidates) {
    const [newest] = (await r.find("agentRuns", { projectId: t.projectId, taskKey: t.key })).sort(newestFirst);
    if (!newest || !["stopped", "skipped"].includes(newest.status) || atOf(newest) <= since) continue;
    if ((await unsatisfiedBlockers(db, t)).length > 0) continue;
    found.push({ task_id: t.id, key: t.key, project_id: t.projectId, agent_id: newest.agentId, status: newest.status, summary: newest.summary, stop_reason: newest.stopReason, at: atOf(newest) });
  }
  found.sort((a, b) => a.at - b.at);
  let requeued = 0;
  for (const row of found) {
    const limit = limitOf(row.status, row.summary, row.stop_reason);
    if (!limit) continue;
    const p = await r.get("projects", { id: row.project_id });
    const agent = await r.get("agents", { id: row.agent_id });
    // Only the ticket's own team (or a company-level agent) takes it up again.
    if (!p || !agent || agent.status === "retired" || (agent.projectId && agent.projectId !== p.id)) continue;
    if (!(await canStart(db, agent, p.id, row.key, now, deps)).ok) continue;
    const out = await writeTx(db, p, ctx(), (tx) => queueWake(tx, p, { id: row.task_id, key: row.key }, { agent, taskKey: row.key, reason: REQUEUE_REASON[limit] }, "run.held"));
    requeued += Number(out.kind === "queued");
  }
  return { requeued };
}
