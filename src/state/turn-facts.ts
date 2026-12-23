// PLA-I74-5: the facts turnOf reads, for every open ticket of one project, in a fixed number of queries: the tickets
// (with the workable rule's parts), live and queued runs, leases and whether the run behind one ended, open
// questions, blockers, and the board's stage of each ticket (projectEtapas, passed in).
import type { Db } from "../db/client.js";
import type { Actor, Agent, Project } from "../db/schema.js";
import { carries } from "../api/deploy-fix.js";
import { readDeployTruth, releasesByBranch } from "../jobs/deploy-truth.js";
import { typedBlockerOpen } from "../mcp/blockers.js";
import { loadSettings, roleOf } from "../runner/limits.js";
import { isRunSession, sessionsOf } from "../runner/run-session.js";
import { agentOfActor, serviceAgent } from "../runner/events.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { CLOSED, ST, SETTLED, isIn } from "./status.js";
import { orderSteps } from "../mcp/order-steps.js";
import { turnOf, type TurnInput, type TurnOrNobody } from "./turn.js";
import { workableRule } from "./workable.js";
import { parentsOf } from "./started.js";
import { seatCapIn } from "../runner/admission.js";
import { noProgressOf } from "./no-progress.js";
import { NO_PROGRESS_TURNS } from "../runner/loop/model.js";

const TALLER_WORK = new Set(["code", "bug", "debt", "ops"]);
export const LIVE_RUN = ["starting", "running"] as const;

// What the board already knows of each ticket (src/api/etapa.ts ProjectTicket), by key.
export type BoardRow = { etapa: { etapa: string; qa: string | null; ci: string | null; lands_with?: string | null }; arranque: { summary: string } | null };

export type ItemTurn = { key: string; id: string; title: string; status: string; statusChangedAt: Date | null; turn: TurnOrNobody; worker: Agent | null };

export async function projectTurns(db: Db, p: Pick<Project, "id" | "slug" | "runsPaused" | "settings">, board: Map<string, BoardRow>, now = new Date()): Promise<ItemTurn[]> {
  const r = readerOf(db);
  const open = (await r.find("tasks", { projectId: p.id, kind: "ticket" })).filter((t) => t.status !== ST.done && t.status !== ST.wontDo);
  if (open.length === 0) return [];
  const rule = await workableRule(r, open, now);
  const rows = open.map((t) => ({ ...t, workable: rule.workable(t), onHold: !rule.parentNotOnHold(t), personOwned: !rule.notPersonOwned(t) }));
  const ids = rows.map((t) => t.id);
  const byId = new Map(rows.map((t) => [t.id, t]));

  // Every run has its agent (the foreign key cascades), so a run without one is left out, as the join did.
  const projectRuns = await r.find("agentRuns", { projectId: p.id, status: ["queued", ...LIVE_RUN] });
  const slugOf = new Map((projectRuns.length ? await r.find("agents", { id: [...new Set(projectRuns.map((x) => x.agentId))] }) : []).map((a) => [a.id, a.slug]));
  const runs = projectRuns.filter((x) => slugOf.has(x.agentId)).map((x) => ({ id: x.id, status: x.status, taskKey: x.taskKey, startedAt: x.startedAt, agentId: x.agentId, slug: slugOf.get(x.agentId)! }));
  // Agents busy anywhere (a teammate shared across projects runs one thing at a time), and the sessions live runs write as.
  const busyRows = await r.find("agentRuns", { status: [...LIVE_RUN] });
  // PLA-301: live runs per agent; the agent is busy only once they fill its seat (seatCapIn, the cap admission applies).
  const liveOf = new Map<string, number>();
  for (const x of busyRows) liveOf.set(x.agentId, (liveOf.get(x.agentId) ?? 0) + 1);
  const full = (a: Agent) => (liveOf.get(a.id) ?? 0) >= seatCapIn({ maxParallel: a.maxParallel, projectId: a.projectId, role: roleOf(a) ?? "" }, p.settings);
  // PLA-301: whether each Ready step's initiative started (the loop's own rule).
  const parentFacts = await parentsOf(db, [...new Set(rows.filter((t) => t.status === ST.ready && t.parentId).map((t) => t.parentId!))]);
  const liveSessions = new Set(busyRows.flatMap((x) => sessionsOf(x.id)));
  const asked = new Set((await r.find("questions", { projectId: p.id, answeredAt: null, taskId: ids })).map((q) => q.taskId));
  // The open typed blockers, oldest first.
  const isOpen = typedBlockerOpen(r, p.id, now);
  const typed: { task_id: string; type: string; spec: Record<string, unknown> }[] = [];
  for (const b of await r.find("blockers", { taskId: ids }, { orderBy: [{ column: "createdAt" }] })) {
    if (await isOpen(b)) typed.push({ task_id: b.taskId, type: b.type, spec: b.spec });
  }
  // The ticket steps each one waits on that have not landed (a Backlog step also waits on one In review), by phase
  // (none last), then key.
  const links = await r.find("taskBlockers", { taskId: ids });
  const blockerRows = new Map((links.length ? await r.find("tasks", { id: [...new Set(links.map((l) => l.blockerId))] }) : []).map((t) => [t.id, t]));
  const waits = links
    .flatMap((l) => {
      const b = blockerRows.get(l.blockerId);
      const w = byId.get(l.taskId);
      if (!b || !w) return [];
      return !isIn(SETTLED, b.status) || (w.status === ST.backlog && b.status === ST.inReview) ? [{ task_id: l.taskId, title: b.title, phase: b.phase, key: b.key }] : [];
    })
    .sort((a, b) => (a.phase ?? Number.MAX_SAFE_INTEGER) - (b.phase ?? Number.MAX_SAFE_INTEGER) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  // PLA-I87-14: an owner's request in review with no PR of its own waits on the build step it was split into; the
  // watchdog read it as stuck and asked the owner «Nadie mueve» while Taller rebuilt that step.
  const orderStepBy = new Map<string, string>();
  for (const t of rows.filter((x) => x.status === ST.inReview && x.origin === "owner" && !x.prUrl)) {
    const steps = (await orderSteps(db, t)).filter((s) => !isIn(CLOSED, s.status));
    if (steps[0]) orderStepBy.set(t.id, steps[0].title);
  }
  const ownerIds = [...new Set(rows.map((t) => t.ownerAgent).filter((x): x is string => !!x))];
  const owners = new Map((ownerIds.length ? await r.find("agents", { id: ownerIds }) : []).map((a) => [a.id, a]));
  const taller = await serviceAgent(db, "taller", p);
  const po = await serviceAgent(db, "product-owner", p);
  const paused = p.runsPaused || (await loadSettings(db)).companyPaused;
  // PLA-170: the failed production build each Merged step's merge rides on, and the title of its fix step.
  const failedOf = new Map<string, { fix: string | null }>();
  const merged = rows.filter((t) => t.status === ST.merged);
  const truth = merged.length ? await readDeployTruth(db, p.id) : null;
  // PLA-207: how a merged step of this project gets released (TurnInput.release).
  const release: TurnInput["release"] = !merged.length || !(await releasesByBranch(db, p)) ? "deploy" : p.settings.release?.from ? "publish" : "branch";
  if (truth?.state === "error") {
    const prs = (await r.find("pullRequests", { taskId: merged.map((x) => x.id), mergedAt: notNull() })).map((x) => ({ taskId: x.taskId, sha: x.mergeSha, at: x.mergedAt }));
    const fix = truth.fix_key ? await r.get("tasks", { projectId: p.id, key: truth.fix_key }) : undefined;
    for (const m of merged) {
      const mine = prs.filter((x) => x.taskId === m.id && x.sha && x.at).map((x) => ({ sha: x.sha!.toLowerCase(), at: x.at! }));
      if (carries(truth, mine)) failedOf.set(m.id, { fix: truth.fix_key ? (fix?.title ?? truth.fix_key) : null });
    }
  }

  // PLA-188: Ready steps a run handed back: the move that made the current Ready (a status write, a claim release, or the
  // lease reaper's) was written by a runner run's session, and that run's agent is the one that works the step (a PO
  // making a step Ready for Taller is not a hand-back). What it said: its newest warn/fail result on the step, written
  // by that same session. A run still live on it wins in turnOf; a later move (the owner's, a heal's) is not a hand-back.
  const handedBack = new Map<string, { agent: string; text: string | null }>();
  const ready = rows.filter((t) => t.status === ST.ready);
  if (ready.length) {
    const readyIds = ready.map((t) => t.id);
    const readySet = new Set(readyIds);
    const sessionOf = (actor: unknown): string | null => {
      const v = (actor as { session_id?: unknown } | null)?.session_id;
      return typeof v === "string" ? v : null;
    };
    // The newest Ready move of each step (the store has no "distinct on": newest first, first per step wins).
    const readyMoves = (await r.find("events", { taskId: readyIds, type: ["task.status", "claim.released", "claim.expired"] }))
      .filter((e) => e.payload?.to === ST.ready)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || y.id - x.id);
    const newestMove = new Map<string, { task_id: string; session: string | null; at: Date }>();
    for (const e of readyMoves) if (e.taskId && !newestMove.has(e.taskId)) newestMove.set(e.taskId, { task_id: e.taskId, session: sessionOf(e.actor), at: e.createdAt });
    const moves = [...newestMove.values()].filter((m) => {
      // The move that made the current Ready (a reaper's or a heal's is the system's, never a run's).
      const changed = ready.find((t) => t.id === String(m.task_id))?.statusChangedAt;
      return isRunSession(m.session) && !!changed && new Date(m.at).getTime() >= changed.getTime() - 5_000;
    });
    if (moves.length) {
      const movedBy = new Set(moves.map((m) => m.session!));
      // Each step's and session's newest warn/fail result.
      const said: { task_id: string; session: string; cite: string }[] = [];
      const seen = new Set<string>();
      for (const x of (await r.find("results", { taskId: readyIds, verdict: ["warn", "fail"] })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())) {
        const session = sessionOf(x.actor);
        if (!session || !movedBy.has(session) || !readySet.has(x.taskId)) continue;
        const k = `${x.taskId} ${session}`;
        if (seen.has(k)) continue;
        seen.add(k);
        said.push({ task_id: x.taskId, session, cite: x.cite });
      }
      const keyOf = new Map(ready.map((r) => [r.id, r.key]));
      for (const m of moves) {
        const agent = await agentOfActor(db, { agent: "", session_id: m.session! } as Actor);
        const key = keyOf.get(String(m.task_id));
        if (!agent || !key) continue;
        const text = said.find((x) => String(x.task_id) === String(m.task_id) && x.session === m.session)?.cite.trim() || null;
        handedBack.set(key, { agent: agent.slug, text });
      }
    }
  }

  // PLA-I99-7: steps whose seat ended runs holding them without moving them, in a row since the step last changed.
  const stalls = await noProgressOf(db, rows.filter((r) => r.status === ST.ready || r.status === ST.inProgress).map((r) => r.id));

  const live = new Map<string, (typeof runs)[number]>();
  const queued = new Map<string, (typeof runs)[number]>();
  for (const x of runs) {
    if (!x.taskKey) continue;
    if ((LIVE_RUN as readonly string[]).includes(x.status)) live.set(x.taskKey, x);
    else if (!queued.has(x.taskKey)) queued.set(x.taskKey, x);
  }
  const typedBy = new Map<string, (typeof typed)[number]>();
  for (const b of typed) if (!typedBy.has(String(b.task_id))) typedBy.set(String(b.task_id), b);
  const waitBy = new Map<string, string>();
  for (const w of waits) if (!waitBy.has(String(w.task_id))) waitBy.set(String(w.task_id), String(w.title));

  return rows.flatMap((t): ItemTurn[] => {
    const ownerAgent = t.ownerAgent ? owners.get(t.ownerAgent) : undefined;
    const runnerOwner = ownerAgent && ownerAgent.kind !== "human" && ownerAgent.slug !== "ceo" && !!roleOf(ownerAgent) ? ownerAgent : null;
    const worker = runnerOwner ?? (TALLER_WORK.has(t.workType ?? "code") ? taller : po);
    const actor = t.owner as Actor | null;
    const leaseLive = !!actor && !!t.leaseUntil && t.leaseUntil.getTime() > now.getTime();
    const runner = isRunSession(actor?.session_id);
    const b = board.get(t.key);
    const tb = typedBy.get(t.id);
    const run = live.get(t.key);
    const q = queued.get(t.key);
    // In progress: the seat that held it. Ready (its hold lapsed since): only while that seat is still the one that works it.
    const stall = stalls.get(t.id);
    const stalled = !!stall && stall.turns >= NO_PROGRESS_TURNS && (t.status === ST.inProgress || worker?.id === stall.agentId);
    const input: TurnInput = {
      key: t.key,
      status: t.status,
      statusChangedAt: t.statusChangedAt ?? t.createdAt,
      paused,
      liveRun: run ? { id: run.id, agent: run.slug, since: run.startedAt } : null,
      queuedRun: q ? { id: q.id, agent: q.slug } : null,
      lease: leaseLive ? { agent: actor?.agent ?? null, runner, runnerEnded: runner && !liveSessions.has(actor!.session_id), since: t.claimedAt } : null,
      question: asked.has(t.id),
      couldNotStart: b?.arranque?.summary ?? null,
      onHold: !!t.onHold,
      personOwned: !!t.personOwned,
      workable: !!t.workable,
      waitsOnStep: waitBy.get(t.id) ?? null,
      orderStep: orderStepBy.get(t.id) ?? null,
      typed: tb ? { type: String(tb.type), at: typeof tb.spec?.at === "string" ? tb.spec.at : null, text: typeof tb.spec?.text === "string" ? tb.spec.text : null } : null,
      etapa: b?.etapa.etapa ?? null,
      landsWith: b?.etapa.lands_with ?? null,
      qa: b?.etapa.qa ?? null,
      ci: b?.etapa.ci ?? null,
      worker: worker?.slug ?? null,
      workerBusy: !!worker && full(worker),
      planNotStarted: t.status === ST.ready && !!t.parentId && parentFacts.get(t.parentId)?.started === false,
      deployFailed: failedOf.get(t.id) ?? null,
      handedBack: worker && handedBack.get(t.key)?.agent === worker.slug ? handedBack.get(t.key)! : null,
      stalled: stalled ? { agent: stall.agent, text: stall.said } : null,
      release,
    };
    const turn = turnOf(input, now);
    return turn ? [{ key: t.key, id: t.id, title: t.title, status: t.status, statusChangedAt: input.statusChangedAt, turn, worker }] : [];
  });
}
