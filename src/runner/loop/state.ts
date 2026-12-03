// PLA-I3-4: the loop's snapshot of the plan, read from the store. Read-only: it writes nothing, so it may run beside
// admission without changing what it sees. Each field says which rule of the old wake table (src/runner/events.ts until
// PLA-I3-5) read the same fact (docs/loop.md has the full map).
import type { Actor } from "../../db/schema.js";
import type { Q } from "../../mcp/tx.js";
import { DISMISSED_ANSWER } from "../../mcp/questions.js";
import { SETTLED, ST, isIn } from "../../state/status.js";
import { workableRule } from "../../state/workable.js";
import { readerOf } from "../../store/port.js";
import { gt } from "../../store/types.js";
import { scenariosPending } from "../../world/records.js";
import { roleOf } from "../limits.js";
import { runPrefixOf } from "../run-session.js";
import { crewOf, functionDefs, functionOf } from "../functions.js";
import type { LAgent, LProject, LQuestion, LRun, LRunStatus, LTask, LoopState } from "./model.js";

const RUNNER_ADAPTER = "claude_code";
// Ended runs older than this cannot discharge a want any more: every trigger the state still holds is newer.
const RUN_HISTORY_MS = 14 * 24 * 60 * 60_000;
const OPEN_TICKET = [ST.ready, ST.inProgress, ST.blocked, ST.needsOwner, ST.inReview];
const ms = (d: Date | null | undefined): number | null => (d ? d.getTime() : null);
// The event types the per-ticket facts read (one read per pass, grouped by ticket).
const PER_TASK_TYPES = ["task.status", "claim.released", "claim.acquired", "claim.expired", "pr.ci_failed", "pr.reviewed", "task.updated", "pedido.construir"] as const;

export async function loadLoopState(db: Q, now: Date): Promise<LoopState> {
  const r = readerOf(db);
  const settings = await r.get("runnerSettings", { id: 1 });
  const projectRows = await r.find("projects");

  const agentRows = (await r.find("agents", { adapter: RUNNER_ADAPTER })).filter((a) => a.status !== "retired");
  const agents: LAgent[] = [];
  for (const a of agentRows) {
    const role = roleOf(a);
    if (role) agents.push({ id: a.id, slug: a.slug, role, projectId: a.projectId ?? null, paused: !!a.pausedAt, capabilities: a.capabilities ?? [], fn: functionOf(a) });
  }
  const runnerIds = new Set(agents.map((a) => a.id));

  // Runs: every active one, and the ended ones recent enough to discharge a want.
  const since = new Date(now.getTime() - RUN_HISTORY_MS);
  const runRows = [...(await r.find("agentRuns", { status: ["queued", "starting", "running"] })), ...(await r.find("agentRuns", { queuedAt: gt(since) }))];
  const seenRuns = new Set<string>();
  const runs: LRun[] = [];
  for (const x of runRows) {
    if (seenRuns.has(x.id)) continue;
    seenRuns.add(x.id);
    runs.push({ id: x.id, agentId: x.agentId, projectId: x.projectId, taskKey: x.taskKey, workKey: x.workKey, status: x.status as LRunStatus, trigger: x.trigger, lane: x.lane, queuedAt: x.queuedAt.getTime(), stopReason: x.stopReason ?? null });
  }
  // A runner session names its run by the first hex of the run id (src/runner/run-session.ts); the newest wins a tie.
  const byQueued = [...runs].sort((a, b) => b.queuedAt - a.queuedAt);
  const runOfSession = (sessionId: string | null | undefined): LRun | null => {
    const prefix = runPrefixOf(sessionId);
    return prefix ? (byQueued.find((x) => x.id.replace(/-/g, "").startsWith(prefix)) ?? null) : null;
  };
  const agentOfActor = (actor: Actor | null | undefined): string | null => {
    if (!actor) return null;
    const run = runOfSession(actor.session_id);
    if (run) return runnerIds.has(run.agentId) ? run.agentId : null;
    const slug = (actor.agent ?? "").trim().toLowerCase();
    return agents.find((a) => a.slug === slug)?.id ?? null;
  };

  // project.runs_resumed: the newest per project.
  const resumed = new Map<string, number>();
  for (const e of await r.find("events", { type: "project.runs_resumed" })) resumed.set(e.projectId, Math.max(resumed.get(e.projectId) ?? 0, e.createdAt.getTime()));
  const projects: LProject[] = projectRows.map((p) => ({
    id: p.id,
    slug: p.slug,
    paused: !!p.runsPaused,
    level: p.settings.auto_accept ? 2 : p.settings.auto_accept_invisible ? 1 : 0,
    resumedAt: resumed.get(p.id) ?? null,
    nextFirst: (p.settings.next_first as string | undefined) ?? null,
    crew: crewOf(p.settings),
  }));

  // PLA-I3-20: the events the per-ticket facts below read, in one read, grouped by ticket, newest first. One read per
  // ticket copied the whole events table each time: on 640 tickets and 4 900 events a pass took about a third of a
  // second and held up every write that came during it (docs/plania-2.md).
  const taskEventRows = await r.find("events", { type: [...PER_TASK_TYPES] }, { orderBy: [{ column: "id", desc: true }] });
  const eventsOf = new Map<string, typeof taskEventRows>();
  for (const e of taskEventRows) {
    if (!e.taskId) continue;
    const list = eventsOf.get(e.taskId);
    if (list) list.push(e);
    else eventsOf.set(e.taskId, [e]);
  }
  const taskEvents = (taskId: string, types: readonly string[]) => (eventsOf.get(taskId) ?? []).filter((e) => types.includes(e.type));

  // Tickets that are open steps, and open ideas.
  const ticketRows = await r.find("tasks", { kind: "ticket", status: OPEN_TICKET });
  const ideaRows = await r.find("tasks", { kind: "idea", status: ST.open });
  const rule = await workableRule(r, ticketRows, now);
  const parentIds = [...new Set(ticketRows.map((t) => t.parentId).filter((x): x is string => !!x))];
  // PLA-I3-20: every task and every blocker row in one read each, for the same reason as the events above.
  const allTasks = await r.find("tasks");
  const taskById = new Map(allTasks.map((t) => [t.id, t]));
  const blockersOf = new Map<string, string[]>();
  for (const b of await r.find("taskBlockers")) blockersOf.set(b.taskId, [...(blockersOf.get(b.taskId) ?? []), b.blockerId]);
  const parents = new Map(parentIds.flatMap((id) => (taskById.has(id) ? [[id, taskById.get(id)!] as const] : [])));
  // PLA-164: an initiative built from an idea the owner said «Constrúyelo» to has started, whatever its status says.
  const builtByOwner = new Set<string>();
  for (const p of parents.values()) {
    for (const idea of allTasks.filter((x) => x.projectId === p.projectId && x.kind === "idea" && x.promotedTo === p.key)) {
      if (taskEvents(idea.id, ["pedido.construir"]).length > 0) builtByOwner.add(p.id);
    }
  }
  const newest = (taskId: string, type: string) => taskEvents(taskId, [type])[0] ?? null;

  // PLA-I3-14: tickets a night mission is working or verifying.
  const inMission = new Set((await r.find("nightMissions", { state: ["working", "verifying"] })).map((m) => m.taskId));
  const tasks: LTask[] = [];
  for (const t of ticketRows) {
    const parent = t.parentId ? parents.get(t.parentId) : undefined;
    const owner = t.ownerAgent && runnerIds.has(t.ownerAgent) ? t.ownerAgent : null;
    const leaseLive = !rule.noLiveLease(t);
    let handedBackBy: string | null = null;
    let unblockedAt: number | null = null;
    if (t.status === ST.ready) {
      // When its last blocker moved (landed, for an unblocked ticket): the landing that freed it (PLA-15).
      const blockerIds = blockersOf.get(t.id) ?? [];
      // PLA-I3-5: the moment each blocker began to hold (its oldest move in the newest run of holding statuses), so a
      // landed blocker moving on (Merged, Released, Done) does not make the ticket wanted again.
      for (const b of blockerIds.flatMap((id) => taskById.get(id) ?? [])) {
        let heldSince = (b.statusChangedAt ?? b.createdAt).getTime();
        for (const e of taskEvents(b.id, ["task.status"])) {
          if (!isIn(SETTLED, e.payload.to as string)) break;
          heldSince = e.createdAt.getTime();
        }
        unblockedAt = Math.max(unblockedAt ?? 0, heldSince);
      }
      // PLA-188: the newest change of hands is a move to Ready (a status move, or a release to Ready) by a runner run:
      // that run's agent handed it back. PLA-I3-5: a claim or an expired lease after it is newer, so a lease that ran
      // out (PLA-16) is not a hand-back.
      // The release a status move writes beside it (reason "status") is part of that move, not a change of its own.
      const moves = taskEvents(t.id, ["task.status", "claim.released", "claim.acquired", "claim.expired"]).slice(0, 4);
      const move = moves.find((e) => !(e.type === "claim.released" && e.payload.reason === "status"));
      if (move && (move.type === "task.status" || move.type === "claim.released") && move.payload.to === ST.ready) handedBackBy = runOfSession(move.actor.session_id)?.agentId ?? null;
    }
    // PLA-I3-8: the hidden scenarios come first (rule scenarios-first). Always false for a project without the world.
    const proj = projectRows.find((p) => p.id === t.projectId);
    const pendingScenarios = t.status === ST.ready && !!proj && (await scenariosPending(db, proj, t.id));
    let heldByEndedRun: string | null = null;
    if (t.status === ST.inProgress) {
      // PLA-16, PLA-167: held by a runner run that is no longer live, or whose lease lapsed.
      // PLA-I3-5: not a run that failed or was stopped holding it: src/runner/failed.ts owns those (one retry, then the
      // owner; a stop by a limit is freed with a note and queued again when the limit opens).
      const run = runOfSession(t.owner?.session_id);
      if (run && !["fail", "stopped"].includes(run.status) && (!leaseLive || !["starting", "running"].includes(run.status))) heldByEndedRun = run.agentId;
    }
    let ciRedAt: number | null = null;
    let reviewAt: number | null = null;
    if (t.status === ST.inReview) {
      ciRedAt = ms(newest(t.id, "pr.ci_failed")?.createdAt);
      reviewAt = ms(newest(t.id, "pr.reviewed")?.createdAt);
    }
    tasks.push({
      id: t.id,
      key: t.key,
      projectId: t.projectId,
      kind: "ticket",
      status: t.status,
      owner,
      workType: t.workType,
      priority: t.priority,
      prueba: t.title.includes("[PRUEBA]"),
      blocked: !rule.unblocked(t),
      leaseLive,
      personOwned: !rule.notPersonOwned(t),
      parentHeld: !rule.parentNotOnHold(t),
      parentStarted: parent ? parent.status === ST.active || (parent.status !== ST.onHold && builtByOwner.has(parent.id)) : null,
      statusAt: (t.statusChangedAt ?? t.createdAt).getTime(),
      unblockedAt,
      handedBackBy,
      heldByEndedRun,
      ciRedAt,
      reviewAt,
      ...(pendingScenarios ? { scenariosPending: true } : {}),
      ...(inMission.has(t.id) ? { inMission: true } : {}),
    });
  }
  for (const t of ideaRows) {
    const owner = t.ownerAgent && runnerIds.has(t.ownerAgent) ? t.ownerAgent : null;
    // The newest stage change (task.updated with changes.stage), else the idea's creation.
    let stageAt: number | null = null;
    for (const e of taskEvents(t.id, ["task.updated"])) {
      if (Array.isArray((e.payload.changes as Record<string, unknown> | undefined)?.stage)) {
        stageAt = e.createdAt.getTime();
        break;
      }
    }
    const build = taskEvents(t.id, ["pedido.construir"]);
    tasks.push({
      id: t.id,
      key: t.key,
      projectId: t.projectId,
      kind: "idea",
      status: t.status,
      owner,
      workType: t.workType,
      prueba: t.title.includes("[PRUEBA]"),
      blocked: false,
      leaseLive: false,
      personOwned: false,
      parentHeld: false,
      parentStarted: null,
      statusAt: t.createdAt.getTime(),
      handedBackBy: null,
      heldByEndedRun: null,
      ciRedAt: null,
      reviewAt: null,
      stage: t.stage,
      stageAt: stageAt ?? t.createdAt.getTime(),
      origin: t.origin,
      promotedTo: t.promotedTo,
      buildAskedAt: build[0] ? build[0].createdAt.getTime() : null,
    });
  }

  // Questions still open, and the ones answered recently enough to be waiting for their asker.
  const keyOf = new Map<string, string>();
  const questionRows = [...(await r.find("questions", { answeredAt: null })), ...(await r.find("questions", { answeredAt: gt(since) }))];
  const missingTasks = [...new Set(questionRows.map((q) => q.taskId))];
  for (const id of missingTasks) {
    const t = taskById.get(id);
    if (t) keyOf.set(t.id, t.key);
  }
  const questions: LQuestion[] = [];
  for (const q of questionRows) {
    const key = keyOf.get(q.taskId);
    if (!key) continue;
    const state: LQuestion["state"] = q.answeredAt == null ? "open" : q.answer === DISMISSED_ANSWER ? "dismissed" : "answered";
    questions.push({ id: q.id, projectId: q.projectId, taskKey: key, askedBy: agentOfActor(q.askedBy), humanOnly: q.humanOnly, state, askedAt: q.askedAt.getTime(), answeredAt: ms(q.answeredAt) });
  }

  // The owner's newest message in the company thread.
  let ownerMessage: LoopState["ownerMessage"] = null;
  for (const e of await r.find("events", { type: "thread.message", createdAt: gt(since) })) {
    if (e.payload.thread_kind !== "company" || e.payload.author !== "owner") continue;
    if (!ownerMessage || e.createdAt.getTime() > ownerMessage.at) ownerMessage = { projectId: e.projectId, at: e.createdAt.getTime() };
  }

  // PLA-I3-12: role → the function that replaces it (kit/functions/functions.json).
  const crewMap: Record<string, string> = {};
  for (const def of Object.values(functionDefs())) for (const role of def!.replaces) crewMap[role] ??= def!.name;
  return { companyPaused: !!settings?.companyPaused, projects, agents, tasks, runs, questions, ownerMessage, crewMap };
}
