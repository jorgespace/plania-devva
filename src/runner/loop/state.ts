// PLA-I83-5 (fork PLA-I3-4, with PR #20's rule changes): the loop's snapshot of the plan, read from the store.
// Read-only: it writes nothing, so it may run beside admission without changing what it sees. Each field says which rule
// of the wake table (src/runner/events.ts) read the same fact; docs/loop.md has the full map.
//
// PLA-I3-20: a fixed number of table reads whatever the plan's size, never one per ticket: every find walks its whole
// table, so one read per open ticket made a pass on 640 tickets and 4 900 events take a third of a second and held up
// every write that came during it. What the per-ticket facts need is read once and indexed by ticket.
import type { Db } from "../../db/client.js";
import type { Actor, Task } from "../../db/schema.js";
import { DISMISSED_ANSWER } from "../../mcp/questions.js";
import { LEGACY, OWNER } from "../../owner.js";
import { readerOf } from "../../store/port.js";
import { gt, gte, ne, type Row } from "../../store/types.js";
import { SETTLED, ST, isIn } from "../../state/status.js";
import { workableRule } from "../../state/workable.js";
import { parentsOf } from "../../state/started.js";
import { crewOf, functionDefs, functionOf } from "../functions.js";
import { roleOf } from "../limits.js";
import { runPrefixOf } from "../run-session.js";
import { noProgressOf } from "../../state/no-progress.js";
import { failReason } from "../start-failures.js";
import { ACTIVE_RUN, MACHINE_START_FAILURES, markStaleStarts, markStartRetries, resumedPause, type LAgent, type LProject, type LQuestion, type LRun, type LRunStatus, type LTask, type LoopState } from "./model.js";

const RUNNER_ADAPTER = "claude_code";
// Ended runs older than this cannot discharge a want any more: every trigger the state still holds is newer.
const RUN_HISTORY_MS = 14 * 24 * 60 * 60_000;
const OPEN_TICKET = [ST.ready, ST.inProgress, ST.blocked, ST.needsOwner, ST.inReview];
// PLA-188, PR #20: the moves that change a ticket's hands; the newest one decides a hand-back.
const HAND_MOVES = ["task.status", "claim.released", "claim.acquired", "claim.expired"];
// The event types the facts below read, in one read per pass.
const FACT_EVENTS = ["project.runs_resumed", "project.runs_paused", ...HAND_MOVES, "pr.ci_failed", "pr.reviewed", "task.updated", "pedido.construir"];
const ms = (d: Date | null | undefined): number | null => (d ? d.getTime() : null);

export async function loadLoopState(db: Db, now: Date): Promise<LoopState> {
  const r = readerOf(db);
  const since = new Date(now.getTime() - RUN_HISTORY_MS);

  // 1. The company switch.
  const settings = await r.get("runnerSettings", { id: 1 });

  // The events, newest first: by ticket for the per-ticket facts, by project for its switches.
  const eventsOf = new Map<string, Row<"events">[]>();
  const resumed = new Map<string, number>();
  const pausedAtOf = new Map<string, number>();
  for (const e of await r.find("events", { type: FACT_EVENTS }, { orderBy: [{ column: "id", desc: true }] })) {
    // 3. When each project was last resumed (project.runs_resumed). PLA-I92-5: and last paused (project.runs_paused), so a
    // resume's leftovers are told from new work.
    const last = e.type === "project.runs_resumed" ? resumed : e.type === "project.runs_paused" ? pausedAtOf : null;
    if (last) last.set(e.projectId, Math.max(last.get(e.projectId) ?? 0, e.createdAt.getTime()));
    else if (e.taskId) {
      const list = eventsOf.get(e.taskId);
      if (list) list.push(e);
      else eventsOf.set(e.taskId, [e]);
    }
  }
  const newestOf = (taskId: string, type: string): number | null => ms(eventsOf.get(taskId)?.find((e) => e.type === type)?.createdAt);

  // 2. Projects (a small table).
  const projectRows = await r.find("projects");
  // PLA-258: when each project's newest active goal was set.
  const goalAt = new Map<string, number>();
  for (const g of await r.find("goals", { status: "active" })) if (g.projectId) goalAt.set(g.projectId, Math.max(goalAt.get(g.projectId) ?? 0, g.updatedAt.getTime()));
  const projects: LProject[] = projectRows.map((p) => ({
    id: p.id,
    slug: p.slug,
    paused: !!p.runsPaused,
    level: p.settings.auto_accept ? 2 : p.settings.auto_accept_invisible ? 1 : 0,
    resumedAt: resumed.get(p.id) ?? null,
    nextFirst: p.settings.next_first ?? null,
    crew: crewOf(p.settings),
    goalAt: goalAt.get(p.id) ?? null,
    pausedAt: pausedAtOf.get(p.id) ?? null,
  }));

  // 4. The runner seats (role by roleOf, as admission reads it).
  const agentRows = await r.find("agents", { adapter: RUNNER_ADAPTER, status: ne("retired") });
  const agents: LAgent[] = [];
  for (const a of agentRows) {
    const role = roleOf(a);
    // PLA-I86-1: function seats come in with fn set; the model wants them only in a project on the four functions.
    if (role) agents.push({ id: a.id, slug: a.slug, role, projectId: a.projectId ?? null, paused: !!a.pausedAt, capabilities: a.capabilities ?? [], fn: functionOf(a) });
  }
  const runnerIds = new Set(agents.map((a) => a.id));

  // 5. Runs: every active one, and the ended ones recent enough to discharge a want; a run both reads return counts once.
  const runRows = [...new Map([...(await r.find("agentRuns", { status: [...ACTIVE_RUN] })), ...(await r.find("agentRuns", { queuedAt: gt(since) }))].map((x) => [x.id, x])).values()];
  const runs: LRun[] = runRows.map((x) => ({ id: x.id, agentId: x.agentId, projectId: x.projectId, taskKey: x.taskKey, workKey: x.workKey, status: x.status as LRunStatus, trigger: x.trigger, lane: x.lane, queuedAt: x.queuedAt.getTime(), stopReason: x.stopReason ?? null, ...(x.status === "skipped" && x.summary === "skipped: no goal" ? { noGoal: true } : {}), ...(x.status === "fail" && MACHINE_START_FAILURES.has(failReason(x.summary ?? "") ?? "") ? { machineStart: true } : {}) }));
  // PLA-342: a machine start failure a later started run proves stale is no turn had.
  markStaleStarts(runs);
  // PLA-I108-1: nor is one whose slot still has start retries left.
  markStartRetries(runs);
  // A runner session names its run by the first hex of the run id (src/runner/run-session.ts); the newest wins a tie.
  const byQueued = [...runs].sort((a, b) => b.queuedAt - a.queuedAt).map((run) => ({ run, hex: run.id.replace(/-/g, "") }));
  const runOfSession = (sessionId: string | null | undefined): LRun | null => {
    const prefix = runPrefixOf(sessionId);
    return prefix ? (byQueued.find((x) => x.hex.startsWith(prefix))?.run ?? null) : null;
  };
  const agentOfActor = (actor: Actor | null | undefined): string | null => {
    if (!actor) return null;
    const run = runOfSession(actor.session_id);
    if (run) return runnerIds.has(run.agentId) ? run.agentId : null;
    const slug = (actor.agent ?? "").trim().toLowerCase();
    return agents.find((a) => a.slug === slug)?.id ?? null;
  };

  // 6. Open tickets, and the workable rule's parts for each (src/state/workable.ts).
  const ticketRows = await r.find("tasks", { kind: "ticket", status: OPEN_TICKET });
  const rule = await workableRule(r, ticketRows, now);
  const readyIds = new Set(ticketRows.filter((t) => t.status === ST.ready).map((t) => t.id));
  const parentIds = [...new Set(ticketRows.map((t) => t.parentId).filter((x): x is string => !!x))];

  // 7. Parents, and whether each started (PLA-164's «Constrúyelo», PLA-301's one rule: src/state/started.ts).
  const parents = await parentsOf(db, parentIds);

  // 8. Ready tickets' blockers, and each blocker's status moves, newest first (PR #20: when it began to hold).
  const blockerLinks = readyIds.size ? (await r.find("taskBlockers")).filter((b) => readyIds.has(b.taskId)) : [];
  const blockers = new Map(blockerLinks.length ? (await r.find("tasks", { id: [...new Set(blockerLinks.map((b) => b.blockerId))] })).map((b) => [b.id, b]) : []);
  // The moment a blocker began to hold: its oldest move in the newest run of holding statuses, so a landed blocker moving
  // on (Merged, Released, Done) does not make the ticket wanted again.
  const heldSince = (b: Pick<Task, "id" | "statusChangedAt" | "createdAt">): number => {
    let at = (b.statusChangedAt ?? b.createdAt).getTime();
    for (const e of eventsOf.get(b.id) ?? []) {
      if (e.type !== "task.status") continue;
      if (!isIn(SETTLED, e.payload.to as string)) break;
      at = e.createdAt.getTime();
    }
    return at;
  };
  const unblockedAtOf = new Map<string, number>();
  for (const link of blockerLinks) {
    const b = blockers.get(link.blockerId);
    if (b) unblockedAtOf.set(link.taskId, Math.max(unblockedAtOf.get(link.taskId) ?? 0, heldSince(b)));
  }

  // 9. Hand-back (PLA-188, PR #20): each Ready ticket's newest change of hands. A release a status move writes beside it
  // (reason "status") is part of that move, not a change of its own.
  const handedBackOf = new Map<string, string | null>();
  for (const id of readyIds) {
    const h = eventsOf.get(id)?.find((e) => HAND_MOVES.includes(e.type) && !(e.type === "claim.released" && e.payload.reason === "status"));
    if (h && (h.type === "task.status" || h.type === "claim.released") && h.payload.to === ST.ready) handedBackOf.set(id, runOfSession(h.actor?.session_id)?.agentId ?? null);
  }

  // 10b. PLA-I99-7: Ready and In progress tickets whose seat ended holding them without moving them, and how many times
  // in a row (src/runner/held-turns.ts). One read for all of them.
  const stalls = await noProgressOf(db, ticketRows.filter((t) => t.status === ST.ready || t.status === ST.inProgress).map((t) => t.id));

  const tasksOut: LTask[] = [];
  for (const t of ticketRows) {
    const parent = t.parentId ? parents.get(t.parentId) : undefined;
    const owner = t.ownerAgent && runnerIds.has(t.ownerAgent) ? t.ownerAgent : null;
    const leaseLive = !rule.noLiveLease(t);
    let heldByEndedRun: string | null = null;
    if (t.status === ST.inProgress) {
      // PLA-16, PLA-167: held by a runner run that is no longer live, or whose lease lapsed. PR #20: not a run that failed
      // or was stopped holding it (src/runner/failed.ts owns those).
      const run = runOfSession(t.owner?.session_id);
      if (run && !["fail", "stopped"].includes(run.status) && (!leaseLive || !["starting", "running"].includes(run.status))) heldByEndedRun = run.agentId;
    }
    tasksOut.push({
      id: t.id,
      key: t.key,
      projectId: t.projectId,
      kind: "ticket",
      status: t.status,
      owner,
      workType: t.workType,
      priority: t.priority,
      origin: t.origin,
      parentKey: parent?.key ?? null,
      prueba: t.title.includes("[PRUEBA]"),
      blocked: !rule.unblocked(t),
      leaseLive,
      personOwned: !rule.notPersonOwned(t),
      parentHeld: !rule.parentNotOnHold(t),
      parentStarted: parent ? parent.started : null,
      statusAt: (t.statusChangedAt ?? t.createdAt).getTime(),
      unblockedAt: t.status === ST.ready ? (unblockedAtOf.get(t.id) ?? null) : null,
      handedBackBy: t.status === ST.ready ? (handedBackOf.get(t.id) ?? null) : null,
      heldByEndedRun,
      noProgress: stalls.has(t.id) ? { agentId: stalls.get(t.id)!.agentId, turns: stalls.get(t.id)!.turns } : null,
      // In review: the newest red CI and the newest review on its PR.
      ciRedAt: t.status === ST.inReview ? newestOf(t.id, "pr.ci_failed") : null,
      reviewAt: t.status === ST.inReview ? newestOf(t.id, "pr.reviewed") : null,
    });
  }

  // 11. Open ideas, each with its newest stage change (task.updated whose changes.stage is a pair) and newest
  // «Constrúyelo» (pedido.construir).
  const ideaRows = await r.find("tasks", { kind: "idea", status: ST.open });
  const stageAtOf = (id: string): number | null =>
    ms(eventsOf.get(id)?.find((e) => e.type === "task.updated" && Array.isArray((e.payload.changes as Record<string, unknown> | undefined)?.stage))?.createdAt);
  // PLA-I92-5: the owner's newest write on each (an old idea he has not touched since a pause stays put). Read only for
  // the projects resumed after a pause, from the oldest of those pauses on: nothing else asks (ideaUntouchedSince).
  const pausedAt = new Map(projects.flatMap((p) => {
    const at = resumedPause(p);
    return at == null ? [] : [[p.id, at] as const];
  }));
  const resumedIdeas = ideaRows.filter((t) => pausedAt.has(t.projectId));
  const ownerAt = new Map<string, number>();
  if (resumedIdeas.length) {
    const from = new Date(Math.min(...resumedIdeas.map((t) => pausedAt.get(t.projectId)!)));
    for (const e of await r.find("events", { createdAt: gte(from), projectId: [...new Set(resumedIdeas.map((t) => t.projectId))], taskId: resumedIdeas.map((t) => t.id) }, { orderBy: [{ column: "id" }] })) {
      if ([OWNER, LEGACY.agent].includes((e.actor?.agent ?? "").toLowerCase())) ownerAt.set(e.taskId!, e.createdAt.getTime());
    }
  }
  for (const t of ideaRows) {
    const createdAt = t.createdAt.getTime();
    tasksOut.push({
      id: t.id,
      key: t.key,
      projectId: t.projectId,
      kind: "idea",
      status: t.status,
      owner: t.ownerAgent && runnerIds.has(t.ownerAgent) ? t.ownerAgent : null,
      workType: t.workType,
      prueba: t.title.includes("[PRUEBA]"),
      blocked: false,
      leaseLive: false,
      personOwned: false,
      parentHeld: false,
      parentStarted: null,
      statusAt: createdAt,
      createdAt,
      handedBackBy: null,
      heldByEndedRun: null,
      ciRedAt: null,
      reviewAt: null,
      stage: t.stage,
      route: t.route,
      stageAt: stageAtOf(t.id) ?? createdAt,
      origin: t.origin,
      promotedTo: t.promotedTo,
      buildAskedAt: newestOf(t.id, "pedido.construir"),
      ownerTouchedAt: ownerAt.get(t.id) ?? null,
    });
  }

  // 12. Questions still open, and the ones answered recently enough to be waiting for their asker.
  const questionRows = [...(await r.find("questions", { answeredAt: null })), ...(await r.find("questions", { answeredAt: gt(since) }))];
  const keyOf = new Map(questionRows.length ? (await r.find("tasks", { id: [...new Set(questionRows.map((x) => x.taskId))] })).map((t) => [t.id, t.key]) : []);
  const questions: LQuestion[] = questionRows.filter((x) => keyOf.has(x.taskId)).map((x) => ({
    id: x.id,
    projectId: x.projectId,
    taskKey: keyOf.get(x.taskId)!,
    askedBy: agentOfActor(x.askedBy),
    humanOnly: x.humanOnly,
    state: x.answeredAt == null ? "open" : x.answer === DISMISSED_ANSWER ? "dismissed" : "answered",
    askedAt: x.askedAt.getTime(),
    answeredAt: ms(x.answeredAt),
  }));

  // 13. The owner's newest message in the company thread.
  const msg = (await r.find("events", { type: "thread.message", createdAt: gt(since) }, { orderBy: [{ column: "id", desc: true }] })).find((e) => e.payload.thread_kind === "company" && e.payload.author === "owner");
  const ownerMessage = msg ? { projectId: msg.projectId, at: msg.createdAt.getTime() } : null;

  // PLA-I86-1: role → the function that replaces it (kit/functions/functions.json).
  const crewMap: Record<string, string> = {};
  for (const def of Object.values(functionDefs())) for (const role of def!.replaces) crewMap[role] ??= def!.name;
  return { companyPaused: !!settings?.companyPaused, projects, agents, tasks: tasksOut, runs, questions, ownerMessage, crewMap };
}
