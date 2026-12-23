// PLA-I31-1, PLA-I85-1 (fork PLA-I3-5): queuing a wake, and the helpers that name who works what. Until PLA-I85-1 this
// file also held the event-to-wake table: a hook inside writeTx read every event and queued the role it named (a ticket
// moved to Ready woke Taller, an answer woke whoever asked, a landing woke the step it freed...), a run that ended well
// woke its agent's next waiting ticket (wakePoIfWaiting), and the heartbeat swept ideas stalled at a stage
// (src/runner/stalled.ts). A wake the table lost was lost for good. That table is gone: the loop
// (src/runner/loop/act.ts) queues the runs the plan's state wants, every pass, and docs/loop.md maps each old rule to the
// state condition that replaced it.
// What stays here is what everything else uses to queue one run on purpose: enqueueWake (the switches and the one
// active run per slot, PLA-I60-1) and queueWake (the same, logged as wake.queued). The screen, the QA lane, the brief,
// consultas, retries and the loop call them; none of them is a wake rule.
// Off unless wakes are on (eventWakesEnabled: the heartbeat job runs, PLANIA_JOBS=1), so nothing waits in a queue
// nobody drains.
import type { Actor, Agent, AgentRun, RunTrigger } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { loadSettings, roleOf, writeVia, type RunnerRole } from "./limits.js";
import { insertRun, kickQueue } from "./queue.js";
import { seatForRole } from "./function-seats.js";
import { runPrefixOf } from "./run-session.js";
import { wakesOn } from "../install-state.js";

export const EVENT_SUMMARY = "queued: event";
const RUNNER_ADAPTER = "claude_code";

// PLA-I2-2: wakesOn is PLANIA_JOBS=1, or PLANIA_JOBS unset on an install made by the first-start screen.
export const eventWakesEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => wakesOn(env) || env.PLANIA_EVENT_WAKES === "1";

// A runner run writes as session run-<first 8 of its agent_runs id> (see userPrompt in runner.ts).
export { isRunSession } from "./run-session.js";

export type EventWake =
  | { kind: "queued"; runId: string; agent: string; role: RunnerRole; taskKey: string | null; reason: string }
  | { kind: "none"; reason: string; existingRunId?: string };

type ProjectRef = { id: string; slug: string };
type TaskRef = { id: string; key: string } | null;

// The runner's agents that are not retired, by slug.
async function runnerAgents(tx: Q): Promise<Agent[]> {
  return (await readerOf(tx).find("agents", { adapter: RUNNER_ADAPTER }, { orderBy: [{ column: "slug" }] })).filter((a) => a.status !== "retired");
}

// The run behind a runner session; null for any other session. PLA-I60-1: 16 hex (dashes removed) for runs since
// 0060, 8 for older ones; the newest run wins an 8-hex tie.
export async function runOfSession(tx: Q, sessionId: string | null | undefined): Promise<AgentRun | null> {
  const prefix = runPrefixOf(sessionId);
  if (!prefix) return null;
  const runs = await readerOf(tx).find("agentRuns", {}, { orderBy: [{ column: "queuedAt", desc: true }] });
  return runs.find((r) => r.id.replace(/-/g, "").startsWith(prefix)) ?? null;
}

// PLA-I32-5: the runner agent for a role in a project is that project's team member (project_id). Only when
// the project has no such member does a company-level row (no project, before 0041) take it: the one named
// after the role first, else the first by slug. A member of another project's team never does.
// PLA-I3-12 (PLA-I86-1): a project on the four functions (settings.crew) gets the function seat that replaces the role
// instead; a project on the ten roles never gets a function seat (seatForRole, src/runner/function-seats.ts).
export async function serviceAgent(tx: Q, role: RunnerRole, project: ProjectRef): Promise<Agent | null> {
  const rows = await runnerAgents(tx);
  const p = await readerOf(tx).get("projects", { id: project.id });
  return seatForRole(rows, role, { id: project.id, settings: p?.settings ?? {} });
}

// Who asked: a runner session names its run (runOfSession, see userPrompt); otherwise the actor's agent may be
// a roster slug.
export async function agentOfActor(tx: Q, actor: Actor | null | undefined): Promise<Agent | null> {
  if (!actor) return null;
  const r = readerOf(tx);
  const run = await runOfSession(tx, actor.session_id);
  if (run) {
    const row = await r.get("agents", { id: run.agentId });
    if (row) return row;
  }
  const slug = (actor.agent ?? "").trim().toLowerCase();
  if (!slug) return null;
  return (await r.get("agents", { slug })) ?? null;
}

/** PLA-I97-4: the project of the run behind a call (its session id, else the run its token or connection names), or null. */
export async function runProjectOfCtx(tx: Q, ctx: { actor: Actor | null | undefined; runSession?: string }): Promise<string | null> {
  for (const session of [ctx.actor?.session_id, ctx.runSession]) {
    const run = await runOfSession(tx, session);
    if (run?.projectId) return run.projectId;
  }
  return null;
}

/** PLA-82 (F-12): the roster agent behind a write: its actor, else the run the runner named for the connection. */
export async function agentOfCtx(tx: Q, ctx: { actor: Actor | null | undefined; runSession?: string }): Promise<Agent | null> {
  return (await agentOfActor(tx, ctx.actor)) ?? (ctx.runSession ? agentOfActor(tx, { agent: "", session_id: ctx.runSession } as Actor) : null);
}

// PLA-I32-3: the chief of staff on the runner (role_template asistente, else the old rules).
export async function asistenteAgent(tx: Q): Promise<Agent | null> {
  const rows = await runnerAgents(tx);
  const matching = rows.filter((a) => roleOf(a) === "asistente");
  return matching.find((a) => a.slug === "asistente") ?? matching[0] ?? null;
}

// Queue one wake, or say why not. Never spawns. PLA-I60-1: one active run per (agent, project, work key), checked by
// insertRun in the write that queues; a wake for work the agent already has coalesces into that run.
export async function enqueueWake(
  tx: Q,
  input: { agent: Agent | null; project: ProjectRef; taskKey: string | null; reason: string; now?: Date; trigger?: RunTrigger; consultaId?: string | null; notBefore?: Date | null; appendReason?: boolean },
): Promise<EventWake> {
  const { agent, project } = input;
  if (!agent) return { kind: "none", reason: "no agent" };
  if (agent.adapter !== RUNNER_ADAPTER) return { kind: "none", reason: "not a runner agent" };
  const role = roleOf(agent);
  if (!role) return { kind: "none", reason: "no runner role" };
  const settings = await loadSettings(tx);
  if (settings.companyPaused) return { kind: "none", reason: "company paused" };
  // Asistente works for the company: its home project's switch does not hold it (the company switch does).
  const p = await readerOf(tx).get("projects", { id: project.id });
  if (!p || (p.runsPaused && role !== "asistente")) return { kind: "none", reason: `project ${project.slug} paused` };
  // Inside the caller's write; a caller outside any write (a screen action) gets a write of its own (insertRun).
  const out = await insertRun(tx, {
    agent,
    project,
    role,
    taskKey: input.taskKey,
    consultaId: input.consultaId ?? null,
    trigger: input.trigger ?? "event",
    reason: input.reason,
    summary: `${EVENT_SUMMARY} ${input.reason}`,
    queuedAt: input.now ?? new Date(),
    reserveTokens: settings.reserveTokens,
    notBefore: input.notBefore ?? null,
    appendReason: input.appendReason,
  });
  if (out.kind === "coalesced") return { kind: "none", reason: "coalesced", existingRunId: out.existing.id };
  kickQueue();
  return { kind: "queued", runId: out.run.id, agent: agent.slug, role, taskKey: input.taskKey, reason: input.reason };
}

// Queue one wake and log it as wake.queued (inserted directly, so it is never itself an event that nudges the loop).
// Inside the caller's write; a caller outside any write (a run that just ended) gets one write for both.
export async function queueWake(
  tx: Q,
  project: ProjectRef,
  task: TaskRef,
  target: { agent: Agent | null; taskKey: string | null; reason: string },
  fromEvent: string,
  // PLA-I92-5: owner, a wake for the owner's own request (Pedir, «Constrúyelo», Reenviar): admission takes it first.
  trigger: RunTrigger = "event",
): Promise<EventWake> {
  return writeVia(
    tx,
    async (uow) => {
      const out = await enqueueWake(uow.sql, { ...target, project, trigger });
      if (out.kind === "queued") {
        await uow.insert("events", {
          projectId: project.id,
          taskId: task?.id ?? null,
          taskKey: task?.key ?? null,
          type: "wake.queued",
          actor: { agent: "plania", session_id: "system" },
          payload: { agent: out.agent, role: out.role, reason: out.reason, run_id: out.runId, from_event: fromEvent },
        });
      }
      return out;
    },
    project.id,
  );
}
