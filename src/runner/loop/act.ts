// PLA-I3-5: the loop takes the wakes. One pass reads the plan (loadLoopState), works out the runs that should exist
// (desired), and queues every one that no active run meets (diff's missing). Nothing is remembered between passes: a
// write whose nudge was lost, a crash or a restart costs one pass, never a run. It replaces the event-to-wake table that
// src/runner/events.ts held (docs/loop.md maps every rule).
//
// When a pass runs:
//   - at admission, before it takes any run (admit in src/runner/runner.ts);
//   - on its own timer, every LOOP_INTERVAL_MS (startLoopTimer, from startAdmissionLoop);
//   - after a write that emitted an event the plan's wants read (nudgeLoop from writeTx, LOOP_NUDGE_TYPES), and after a
//     run ends (finishRun). Those two are only for speed: the pass reads the state, not the event.
//
// What it writes, per want, in one write of the want's project: the queued run (enqueueWake: the switches and the one
// active run per slot are checked there), the run.wanted domain event, and a wake.queued row in the events log with
// from_event "loop" and the rule. Two wants also carry the write the wake table used to make beside its wake:
//   - po-scoped-code hands the ticket to Taller (task.assigned), as PLA-211 did;
//   - held-by-ended-run takes the hold an ended run left off (In progress → Ready, claim.released), as the watchdog's
//     heal did (PLA-167), so the woken run can claim it.
// The loop never ends a run. Runs queued by anything else (wake_agent, the screen, the QA lane, the brief, consultas,
// retries) are requests it leaves alone: they meet a want on their slot, and a run nothing wants is still started.
//
// PLANIA_LOOP (loopMode): on, the default, does the above when wakes are on (eventWakesEnabled: PLANIA_JOBS=1, the
// first-start install, or PLANIA_EVENT_WAKES=1, the same switch the wake table had, so a dev instance with jobs off
// queues nothing nobody drains). shadow records loop.diff and queues nothing (shadow.ts); off does nothing.
import type { Db } from "../../db/client.js";
import { bus, type PlaniaEvent } from "../../events.js";
import { emitDomainEvent } from "../../store/domain-events.js";
import { readerOf } from "../../store/port.js";
import { ST } from "../../state/status.js";
import { buildReason } from "../../api/company-pedido.js";
import { enqueueWake, eventWakesEnabled } from "../events.js";
import { writeVia } from "../limits.js";
import { STAGE_REASON, type IdeaStage } from "../stages.js";
import { CRASH_STOPS, desired, diff, loopMode, workKeyOfWant, type LoopMode, type LoopState, type RuleId, type Want } from "./model.js";
import { shadowPass } from "./shadow.js";
import { loadLoopState } from "./state.js";

export const LOOP_INTERVAL_MS = 60_000;
// At most this many runs queued in one pass; the rest are still missing on the next one.
const MAX_PER_PASS = 50;
// A slot whose runs crashed this many times since its want began is left to the owner (the step's card says the run
// could not start): queuing it again every pass would only crash again.
export const CRASH_RETRIES = 2;

// The event types after which a write nudges the loop: the ones whose facts desired() reads. Any other write changes no
// want; a missed nudge costs one timer pass.
export const LOOP_NUDGE_TYPES = new Set([
  "task.created",
  "task.status",
  "task.updated",
  "task.assigned",
  "pr.ci_failed",
  "pr.reviewed",
  "question.asked",
  "question.answered",
  "project.runs_resumed",
  "thread.message",
  "claim.expired",
  "claim.released",
  "pedido.construir",
]);

export type LoopQueued = { runId: string; agent: string; role: string; taskKey: string | null; rule: RuleId; reason: string };
export type LoopPass = { mode: LoopMode; acted: boolean; missing: number; queued: LoopQueued[] };

// The words a queued run carries for each rule (its prompt reads them; the queue shows them). The first words are the
// wake table's, so the screen's queue and the prompts read as before.
function reasonOf(want: Want, state: LoopState): string {
  const t = want.taskKey ? state.tasks.find((x) => x.projectId === want.projectId && x.key === want.taskKey) : undefined;
  switch (want.rule) {
    case "ready-taller":
    case "ready-owner":
    case "po-scoped-code":
      return t?.unblockedAt != null && t.unblockedAt >= t.statusAt ? "ticket ready (unblocked)" : "ticket ready";
    case "held-by-ended-run":
      return "its run ended holding it";
    case "answer-waiting":
      return "question answered";
    case "po-question": {
      const q = state.questions.find((x) => x.projectId === want.projectId && x.taskKey === want.taskKey && x.state === "open");
      const asker = q?.askedBy ? state.agents.find((a) => a.id === q.askedBy)?.slug : null;
      return asker ? `question from ${asker}` : "question from the PO";
    }
    case "pr-feedback":
      return t && (t.ciRedAt ?? -1) >= (t.reviewAt ?? -1) ? "ci red" : "pr review";
    case "idea-stage":
      return STAGE_REASON[(t?.stage ?? "idea") as IdeaStage] || `idea stage ${t?.stage ?? ""}`;
    case "build-asked":
      return buildReason();
    case "project-resumed":
      return "project resumed";
    case "owner-message":
      return "message from the owner";
    case "scenarios-first":
      return "hidden scenarios first";
  }
}

// The slot's runs crashed CRASH_RETRIES times since the want began.
function crashedOut(state: LoopState, want: Want): boolean {
  const wk = workKeyOfWant(want.taskKey);
  return state.runs.filter((r) => r.agentId === want.agentId && r.projectId === want.projectId && r.workKey === wk && r.queuedAt >= want.since && r.status === "fail" && CRASH_STOPS.has(r.stopReason ?? "")).length >= CRASH_RETRIES;
}

const READY_RULES = new Set<RuleId>(["ready-taller", "ready-owner", "po-scoped-code"]);
class Skip extends Error {}

// Queue one want, in one write of its project. The ticket is read again inside the write: a want worked out from a
// snapshot that moved since (claimed, moved on) is skipped, and the next pass works it out again.
async function queueWant(db: Db, state: LoopState, want: Want, now: Date, source: string): Promise<LoopQueued | null> {
  const r = readerOf(db);
  const agent = await r.get("agents", { id: want.agentId });
  const project = state.projects.find((p) => p.id === want.projectId);
  if (!agent || !project) return null;
  const ref = { id: project.id, slug: project.slug };
  const reason = reasonOf(want, state);
  try {
    return await writeVia(
      db,
      async (uow) => {
        let taskId: string | null = null;
        if (want.taskKey) {
          const t = await uow.get("tasks", { projectId: want.projectId, key: want.taskKey });
          if (!t) throw new Skip();
          taskId = t.id;
          const leaseLive = !!t.leaseUntil && t.leaseUntil.getTime() > uow.now.getTime();
          if (READY_RULES.has(want.rule) && (t.status !== ST.ready || leaseLive)) throw new Skip();
          if (want.rule === "pr-feedback" && t.status !== ST.inReview) throw new Skip();
          if (want.rule === "held-by-ended-run") {
            if (t.status !== ST.inProgress) throw new Skip();
            // PLA-167 (the watchdog's heal, now here): the hold an ended run left comes off so the new run can claim it.
            if (t.owner) {
              const [u] = await uow.update(
                "tasks",
                { id: t.id, status: ST.inProgress, version: t.version },
                { owner: null, claimedAt: null, leaseUntil: null, expiringWarnedAt: null, status: ST.ready, statusChangedAt: uow.now, version: t.version + 1, updatedAt: uow.now },
              );
              if (!u) throw new Skip();
              await uow.insert("events", { projectId: ref.id, taskId: t.id, taskKey: t.key, type: "claim.released", actor: { agent: "plania", session_id: "loop" }, payload: { owner: t.owner, from: ST.inProgress, to: ST.ready, reason } });
            }
          }
          if (want.rule === "po-scoped-code" && t.ownerAgent !== agent.id) {
            // PLA-211: code the PO scoped is Taller's: the ticket is handed over in the write that wakes Taller.
            const from = t.ownerAgent ? await uow.get("agents", { id: t.ownerAgent }) : undefined;
            await uow.update("tasks", { id: t.id }, { ownerAgent: agent.id, version: t.version + 1, updatedAt: uow.now });
            await uow.insert("events", { projectId: ref.id, taskId: t.id, taskKey: t.key, type: "task.assigned", actor: { agent: "plania", session_id: "system" }, payload: { from_agent: from?.slug ?? null, to_agent: agent.slug, reason: "scoped by the PO as code" } });
          }
        }
        const out = await enqueueWake(uow.sql, { agent, project: ref, taskKey: want.taskKey, reason, now: uow.now, trigger: "event" });
        if (out.kind !== "queued") throw new Skip();
        await emitDomainEvent(uow, { type: "run.wanted", projectId: ref.id, taskKey: want.taskKey, runId: out.runId, payload: { rule: want.rule, agent_id: agent.id, role: out.role, since: new Date(want.since).toISOString(), source } });
        await uow.insert("events", {
          projectId: ref.id,
          taskId,
          taskKey: want.taskKey,
          type: "wake.queued",
          actor: { agent: "plania", session_id: "loop" },
          payload: { agent: out.agent, role: out.role, reason, run_id: out.runId, from_event: "loop", rule: want.rule, source },
        });
        return { runId: out.runId, agent: out.agent, role: out.role, taskKey: want.taskKey, rule: want.rule, reason };
      },
      want.projectId,
    );
  } catch (e) {
    if (e instanceof Skip) return null;
    throw e;
  }
}

// Wakes are on: the switch the wake table read, from the process's environment (the table always read process.env), or
// from the environment the caller passed (a runner's deps.env).
const wakesOn = (env: NodeJS.ProcessEnv): boolean => eventWakesEnabled(env) || eventWakesEnabled(process.env);

// One pass, run alone: passes asked for while one runs wait for it, then the next reads what it wrote.
let chain: Promise<unknown> = Promise.resolve();

// onStart: called when the pass starts reading (after the passes ahead of it); with it, the pass reads the plan as of
// that moment instead of `now`.
export async function loopPass(
  db: Db,
  now: Date,
  opts: { env?: NodeJS.ProcessEnv; source?: "admission" | "timer" | "write" | "run.ended" | "test"; onStart?: () => void } = {},
): Promise<LoopPass> {
  const env = opts.env ?? process.env;
  const mode = loopMode(env);
  if (mode === "off") return { mode, acted: false, missing: 0, queued: [] };
  if (mode === "shadow") {
    const s = await shadowPass(db, now, { env, source: opts.source === "timer" ? "timer" : "admission" });
    return { mode, acted: false, missing: s.differences.filter((d) => d.kind === "missing").length, queued: [] };
  }
  if (!wakesOn(env)) return { mode, acted: false, missing: 0, queued: [] };
  const run = async (): Promise<LoopPass> => {
    if (opts.onStart) {
      opts.onStart();
      now = new Date();
    }
    const state = await loadLoopState(db, now);
    const missing = diff(desired(state), state.runs).flatMap((d) => (d.kind === "missing" ? [d.want] : []));
    const queued: LoopQueued[] = [];
    const changes = new Map<string, PlaniaEvent>();
    for (const want of missing.slice(0, MAX_PER_PASS)) {
      if (crashedOut(state, want)) continue;
      // PLA-I3-8: the verifier's run for hidden scenarios is queued by admission (src/world/admission.ts, trigger qa,
      // once per approval); the loop leaves that rule to it.
      if (want.rule === "scenarios-first") continue;
      const q = await queueWant(db, state, want, now, opts.source ?? "admission");
      if (!q) continue;
      queued.push(q);
      const slug = state.projects.find((p) => p.id === want.projectId)?.slug ?? "";
      const change: PlaniaEvent = want.taskKey ? { type: "task", project: slug, key: want.taskKey } : { type: "project", project: slug };
      changes.set(JSON.stringify(change), change);
    }
    for (const c of changes.values()) bus.publish(c);
    return { mode, acted: true, missing: missing.length, queued };
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

// After a write: one pass, its failure swallowed (a write never fails because the loop did). Only types in
// LOOP_NUDGE_TYPES nudge it.
// PLA-I3-20: writers share one pending pass. A nudge while a pass is queued and not yet started joins it (that pass
// reads the plan when it starts, so it sees this write too); a nudge while a pass is reading queues one more. On a store
// of 640 tickets and 4 900 events, awaiting a pass of its own made set_task, create_task and finish six to ten times
// slower than on main (docs/plania-2.md), so writeTx does not wait for it (loopWaits). The promise settles when
// the shared pass ends; it never rejects.
let pendingWrite: Promise<void> | null = null;
export const WRITE_PASS_DELAY_MS = 100;
export function nudgeLoop(db: Db, types: Iterable<string>, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  let any = false;
  for (const t of types) if (LOOP_NUDGE_TYPES.has(t)) any = true;
  if (!any || loopMode(env) !== "on" || !wakesOn(env)) return Promise.resolve();
  if (pendingWrite) return pendingWrite;
  let mine: Promise<void> | null = null;
  const clear = () => {
    if (pendingWrite === mine) pendingWrite = null;
  };
  // On the service the pass starts WRITE_PASS_DELAY_MS later: the write's answer leaves first (a pass started at once ran
  // on the same thread before the answer was sent), and the writes of that moment share the pass.
  const delay = loopWaits() ? 0 : WRITE_PASS_DELAY_MS;
  mine = new Promise<void>((resolve) => {
    if (delay) setTimeout(resolve, delay);
    else resolve();
  })
    .then(() => loopPass(db, new Date(), { env, source: "write", onStart: clear }))
    .then(
      () => undefined,
      (e: unknown) => console.log(`[loop] pass after a write failed: ${e instanceof Error ? e.message : String(e)}`),
    )
    .finally(clear);
  pendingWrite = mine;
  return mine;
}

// Whether a write waits for the pass its nudge asked for. Off on the service: the write returns once it committed, and
// its pass follows. Tests set PLANIA_LOOP_WAIT=1 (test/helpers.ts useTestEnv), so a test that writes and then reads the
// queue sees what the pass queued, as when every write awaited its pass.
export const loopWaits = (env: NodeJS.ProcessEnv = process.env): boolean => env.PLANIA_LOOP_WAIT === "1";

// Resolves once every pass asked for so far has ended (a test's explicit await).
export async function loopSettled(): Promise<void> {
  await pendingWrite;
  await chain;
}

// The loop's own timer, beside admission's. shadow records on it; off has none.
export function startLoopTimer(db: Db, env: NodeJS.ProcessEnv, log: (line: string) => void = () => {}): () => void {
  if (loopMode(env) === "off") return () => {};
  const t = setInterval(() => {
    void loopPass(db, new Date(), { env, source: "timer" }).then(
      (r) => r.queued.length && log(`[loop] queued ${r.queued.length} run(s)`),
      (e: unknown) => log(`[loop] pass failed: ${e instanceof Error ? e.message : String(e)}`),
    );
  }, LOOP_INTERVAL_MS);
  t.unref?.();
  return () => clearInterval(t);
}
