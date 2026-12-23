import { loadavg } from "node:os";
import type { Db } from "../db/client.js";
import type { Actor, Project } from "../db/schema.js";
import { bus, type PlaniaEvent } from "../events.js";
import { storeOf, uowOf } from "../store/port.js";
import { gt, lt, RequestIdReused } from "../store/types.js";
import { loopWaits, nudgeLoop } from "../runner/loop/act.js";
import { ToolError } from "./errors.js";

// A Db or an open transaction. Reads that run inside writeTx must use the transaction.
export type Q = Db;

// Who is writing and through which channel. human is true only for the owner's screen (cookie),
// never inferred from the actor value. requestId + tool make a retry replay the first response.
// verbose: writes return the full task besides the compact {key, status, version, changed} reply.
// system: a poller acting on GitHub or deploy data (moves In review → Merged → Released).
// An app-repo code ticket still needs a scan pass before Merged.
// noNudge (PLA-I85-1): the first write of a two-write step (src/runner/failed.ts, the screen's Seguir) does not nudge the
// loop, so no pass acts on its middle state; the second write nudges.
// clock (PLA-I98-8): the time leases are measured against. Unset (production) it is the write's own clock
// reading (uow.now), or new Date() outside a write. A test sets it to move time forward and watch leases expire.
export type Ctx = { actor: Actor; human?: boolean; system?: boolean; requestId?: string; tool?: string; verbose?: boolean; tokenId?: string; runSession?: string; noNudge?: boolean; clock?: () => Date };

// PLA-I98-8: "now" for lease expiry.
// oxlint-disable-next-line plania/server-dates -- the one place a test clock stands in for this process's clock
export const leaseNow = (ctx: Pick<Ctx, "clock">): Date => ctx.clock?.() ?? new Date();

const REQUEST_TTL_MS = 30 * 24 * 3_600_000;

export const WEB_ACTOR: Actor = { agent: "owner", session_id: "web", machine: "screen" };

// A screen-session answer counts only when this actor stored it. The screen route sets it from the session
// cookie. human on the context is never inferred from an actor a caller sent.
export function isScreenActor(actor: { agent?: string; session_id?: string; machine?: string } | null | undefined): boolean {
  return !!actor && actor.agent === WEB_ACTOR.agent && actor.session_id === WEB_ACTOR.session_id && actor.machine === WEB_ACTOR.machine;
}
// Writes made by Plania itself, e.g. releasing expired leases.
export const SYSTEM_ACTOR: Actor = { agent: "plania", session_id: "system" };
export const webCtx: Ctx = { actor: WEB_ACTOR, human: true };

// actor: the system actor for moves the server makes inside an agent's write (a blocker satisfied).
export type Emit = (
  type: string,
  task: { id: string; key: string } | null,
  payload?: Record<string, unknown>,
  actor?: Actor,
) => Promise<void>;

// Every write runs here: one transaction per call, serialized across the whole server, with its
// events committed or rolled back together with the change. Once it commits, live screens hear about it
// (one change per task touched), whether the write came from an agent, CI or the screen.
export async function writeTx<T>(
  db: Db,
  project: Pick<Project, "id" | "slug">,
  ctx: Ctx,
  fn: (tx: Q, emit: Emit) => Promise<T>,
): Promise<T> {
  const changes = new Map<string, PlaniaEvent>();
  const touched = (type: string, taskKey: string | null) => {
    const change: PlaniaEvent = taskKey
      ? { type: "task", project: project.slug, key: taskKey }
      : { type: type.startsWith("decision.") ? "decision" : "project", project: project.slug };
    changes.set(JSON.stringify(change), change);
  };
  // PLA-I3-5: the event types this write emitted; after it commits, one of the loop's types nudges a pass.
  const emitted = new Set<string>();
  let result: T;
  const asked = performance.now();
  let lockedAt = 0;
  let bodyDoneAt = 0;
  watchLoopLag();
  try {
    // The store serializes the write, replays a retried request id, and commits everything fn did together.
    result = await storeOf(db).write(project.id, { requestId: ctx.requestId, tool: ctx.tool }, async (uow) => {
      lockedAt = performance.now();
      const tx = uow.sql;
      // PLA-I98-8: the caller's clock, read once, is the time leases expire against in this write (uow.now without one).
      const leaseAt = ctx.clock?.();
      for (const key of await reapExpiredLeases(tx, project.id, leaseAt)) {
        touched("claim.expired", key);
        emitted.add("claim.expired");
      }
      // PLA-I83-6: tickets whose fence this write already passed (only passes are kept: a refusal aborts the write).
      const fenced = new Set<string>();
      const emit: Emit = async (type, task, payload = {}, actor = ctx.actor) => {
        // PLA-I3-5: fencing. A session that lost its lease on this ticket to another session is refused (CLAIM_FENCED).
        if (task && actor === ctx.actor && !ctx.human && !ctx.system && !fenced.has(task.id)) {
          await assertFence(tx, task.id, ctx.actor.session_id, leaseAt);
          fenced.add(task.id);
        }
        touched(type, task?.key ?? null);
        emitted.add(type);
        await uow.insert("events", {
          projectId: project.id,
          taskId: task?.id ?? null,
          taskKey: task?.key ?? null,
          type,
          actor,
          tokenId: actor === ctx.actor ? (ctx.tokenId ?? null) : null,
          payload,
        });
      };
      const done = await fn(tx, emit);
      bodyDoneAt = performance.now();
      return done;
    });
  } catch (err) {
    if (err instanceof RequestIdReused) throw new ToolError("REQUEST_ID_REUSED", { tool: err.tool });
    throw err;
  }
  // The store's write queue is the lock: the wait is the time in the queue, the hold the time to run and commit.
  if (lockedAt) {
    const waitMs = lockedAt - asked;
    const doneAt = performance.now();
    const holdMs = doneAt - lockedAt;
    noteWriteLock(waitMs, holdMs, ctx.tool ?? "write");
    noteWriteStall(Math.max(waitMs, holdMs));
    // PLA-I73-1: in guided test 3 two release_footprint calls took 90 s each, yet the tool does a few rows of work:
    // they waited on the one write lock behind something else. A slow wait or hold now names its tool in the log,
    // so the next one points at the writer that held everyone up.
    // PLA-I87-1: and says when (ISO time, to match an agent's reported timeout) and where the hold went: the write's
    // own work, the commit, how long this process's event loop was stalled meanwhile (another job's synchronous work
    // stretches every open transaction), and the machine's load. On 2026-12-04 empty writes held 7 s at load 20.
    if (waitMs > SLOW_WRITE_MS || holdMs > SLOW_WRITE_MS) console.log(slowWriteLine(new Date(), ctx.tool ?? "write", project.slug, { waitMs, holdMs, bodyMs: (bodyDoneAt || doneAt) - lockedAt, commitMs: bodyDoneAt ? doneAt - bodyDoneAt : 0, lagMs: loopLagSince(lockedAt), load: loadavg()[0] ?? 0 }));
  }
  for (const change of changes.values()) bus.publish(change);
  // PLA-I3-5: the event-to-wake hook that ran here is gone. A write whose events change what the plan wants nudges one
  // loop pass, now that it committed; the pass reads the state, so a nudge that is lost costs one timer pass, not a run.
  // Never from inside another write (a caller that handed writeTx an open write's handle).
  // PLA-I3-20: the writer does not wait for that pass (writers share one pending pass, nudgeLoop); tests do (loopWaits).
  if (emitted.size && !ctx.noNudge && !insideWrite(db)) {
    const pass = nudgeLoop(db, emitted);
    if (loopWaits()) await pass;
  }
  return result;
}

const insideWrite = (db: Db): boolean => {
  try {
    uowOf(db);
    return true;
  } catch {
    return false;
  }
};

// PLA-I98-6: one event written on its own, outside any other write (a refused finish's record, a screen mark, a job's
// marker). It used to be a bare insert, so live screens and the loop never heard it until some other write came by.
// It goes through writeTx: the write lock, the bus once it commits, the loop's nudge. ctx is a fresh one (no request id,
// so nothing replays); pass system or human so a fenced session's record is still kept.
export async function recordEvent(
  db: Db,
  project: Pick<Project, "id" | "slug">,
  ctx: Ctx,
  type: string,
  task: { id: string; key: string } | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await writeTx(db, project, ctx, (_tx, emit) => emit(type, task, payload));
}

// PLA-I83-6 (fork PLA-I3-5): fencing. Every claim that gives a ticket to a holder bumps tasks.fence and records the
// value in its claim.acquired event. A write by a session that held the ticket, never gave it up itself (no release,
// no handoff, no status move of its own since), and lost it to another session that now holds a live lease, is
// refused. It lost the ticket when its claim's number is below the ticket's, or when its claim is not the newest one:
// claims written by code without fencing carry no number and do not bump it, so both are read (a mixed history still
// fences). A session that holds its live claim writes exactly as before; so does any session that never claimed the
// ticket, or that let it go itself.
export async function assertFence(tx: Q, taskId: string, sessionId: string | undefined, at?: Date): Promise<void> {
  if (!sessionId) return;
  const uow = uowOf(tx);
  const t = await uow.get("tasks", { id: taskId });
  if (!t || !t.owner || !t.leaseUntil || t.leaseUntil.getTime() <= (at ?? uow.now).getTime()) return;
  if (t.owner.session_id === sessionId) return;
  const claims = await uow.find("events", { taskId, type: "claim.acquired" }, { orderBy: [{ column: "id", desc: true }] });
  const mine = claims.find((e) => e.actor?.session_id === sessionId);
  if (!mine) return;
  const since = await uow.find("events", { taskId, type: ["claim.released", "claim.handoff", "task.status"], id: gt(mine.id) });
  if (since.some((e) => e.actor?.session_id === sessionId)) return;
  const fence = t.fence ?? 0;
  const yours = typeof mine.payload?.fence === "number" ? mine.payload.fence : null;
  const lost = (yours !== null && yours < fence) || claims[0]!.id !== mine.id;
  if (lost) throw new ToolError("CLAIM_FENCED", { owner: t.owner, lease_until: iso(t.leaseUntil), fence, your_fence: yours });
}

// PLA-I60-6: how long writes wait for the global write lock and hold it, over the last 2 000 writes. The load test
// reads it; the heartbeat job keeps it in machine_state (runner.writelock) for Máquina's diagnostics line.
const WINDOW = 2000;
const waits: number[] = [];
const holds: number[] = [];
// PLA-I87-1: the same writes with their tool, so a test can say which writer held the lock and for how long.
const recent: { tool: string; wait_ms: number; hold_ms: number }[] = [];
const SLOW_WRITE_MS = 5_000;
function noteWriteLock(wait: number, hold: number, tool: string): void {
  waits.push(wait);
  holds.push(hold);
  recent.push({ tool, wait_ms: wait, hold_ms: hold });
  if (waits.length > WINDOW) waits.shift();
  if (holds.length > WINDOW) holds.shift();
  if (recent.length > WINDOW) recent.shift();
}
export const recentWriteLocks = (): { tool: string; wait_ms: number; hold_ms: number }[] => [...recent];

const secs = (ms: number) => `${Math.round(ms / 100) / 10}s`;
export function slowWriteLine(at: Date, tool: string, slug: string, m: { waitMs: number; holdMs: number; bodyMs: number; commitMs: number; lagMs: number; load: number }): string {
  return `[write] ${at.toISOString()} ${tool} on ${slug}: waited ${secs(m.waitMs)}, held ${secs(m.holdMs)} (work ${secs(m.bodyMs)}, commit ${secs(m.commitMs)}, loop stalled ${secs(m.lagMs)}, load ${Math.round(m.load * 10) / 10})`;
}

// PLA-I87-1: a timer that should fire every LAG_TICK_MS; whatever it fires late is time this process's event loop spent
// stuck in synchronous work. The worst stall per tick is kept for a minute, so a slow write can say how much of its hold
// was the loop and not its own queries. Started by the first write; unref'd, so it never keeps the process alive.
const LAG_TICK_MS = 100;
const lags: { at: number; ms: number }[] = [];
let lagTimer: NodeJS.Timeout | null = null;
function watchLoopLag(): void {
  if (lagTimer) return;
  let expected = performance.now() + LAG_TICK_MS;
  lagTimer = setInterval(() => {
    const now = performance.now();
    const late = now - expected;
    expected = now + LAG_TICK_MS;
    if (late > 50) lags.push({ at: now, ms: late });
    while (lags.length && lags[0]!.at < now - 60_000) lags.shift();
  }, LAG_TICK_MS);
  lagTimer.unref();
}
function loopLagSince(t0: number): number {
  return lags.reduce((n, l) => (l.at >= t0 ? n + l.ms : n), 0);
}

// PLA-I92-6 (guided test 7): on an 8 GB Mac deep in swap every write held 5-9 s and the idea page sat on «Leyendo la
// ficha» for 25 minutes with no word of why. The slowest write (wait or hold) of the last STALL_WINDOW_MS and the worst
// event-loop stall of the last minute go out with the reads the screen polls (the idea's ficha, Plomería), so the screen
// can say «La máquina va lenta». Raw numbers here; the threshold is the screen's (ui/src/lib/maquina-lenta.ts).
export const STALL_WINDOW_MS = 120_000;
const STALL_NOTED_MS = 1_000;
const stalls: { at: number; ms: number }[] = [];
export function noteWriteStall(ms: number, at = Date.now()): void {
  if (ms < STALL_NOTED_MS) return;
  stalls.push({ at, ms });
  while (stalls.length && (stalls[0]!.at < at - STALL_WINDOW_MS || stalls.length > 200)) stalls.shift();
}
export type WriteStall = { write_ms: number; lag_ms: number; at: string | null };
/** The slowest write and the worst loop stall lately, null when both were under a second. */
export function recentStall(now = Date.now()): WriteStall | null {
  const recent = stalls.filter((x) => x.at >= now - STALL_WINDOW_MS);
  const worst = recent.reduce<{ at: number; ms: number } | null>((m, x) => (!m || x.ms >= m.ms ? x : m), null);
  const lag = lags.reduce((m, l) => Math.max(m, l.ms), 0);
  if (!worst && lag < STALL_NOTED_MS) return null;
  return { write_ms: Math.round(worst?.ms ?? 0), lag_ms: Math.round(lag), at: worst ? new Date(worst.at).toISOString() : null };
}
export const resetStalls = (): void => {
  stalls.length = 0;
};

// PLA-I87-1: request ids are kept REQUEST_TTL so a retry replays its first answer. Trimming them ran inside every
// writeTx that carried one; the leases job now trims once a minute, outside the write lock (index: migration 0095).
export async function trimWriteRequests(db: Q): Promise<number> {
  const old = lt(new Date(Date.now() - REQUEST_TTL_MS));
  // Most minutes there is nothing to trim: looking first keeps the job out of the write queue.
  if (!(await storeOf(db).read((r) => r.count("writeRequests", { createdAt: old })))) return 0;
  return storeOf(db).write("", {}, async (uow) => (await uow.delete("writeRequests", { createdAt: old })).length);
}
const pct = (xs: number[], p: number): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};
export function writeLockStats(): { n: number; wait_p50_ms: number; wait_p95_ms: number; hold_p50_ms: number; hold_p95_ms: number } {
  return { n: waits.length, wait_p50_ms: pct(waits, 50), wait_p95_ms: pct(waits, 95), hold_p50_ms: pct(holds, 50), hold_p95_ms: pct(holds, 95) };
}
export const resetWriteLockStats = (): void => {
  waits.length = 0;
  holds.length = 0;
  recent.length = 0;
};

// Leases expire lazily: reads treat lease_until < now() as free, and the first write in the project
// afterwards clears the owner (In progress goes back to Ready) and logs claim.expired. The leases
// job runs an empty writeTx on projects with an expired lease, so this fires within a minute even
// when nobody writes. The workspace stays, so whoever claims next knows where the code is.
// PLA-16: a runner run's ticket that falls back to Ready is wanted again by the loop (PLA-I3-5: the Ready rules read
// the state; claim.expired nudges a pass).
// PLA-I98-8: at is the time leases expire against; without it the write's own clock, as before.
// It runs inside the serialized write, so the rows it reads cannot change before it updates them.
export async function reapExpiredLeases(tx: Q, projectId: string, at?: Date): Promise<string[]> {
  const uow = uowOf(tx);
  const now = at ?? uow.now;
  const leased = (await uow.find("tasks", { projectId })).filter((t) => t.leaseUntil !== null && t.leaseUntil < now);
  const expired: { id: string; key: string; owner: Actor | null; from: string; to: string; lease_until: Date }[] = [];
  for (const e of leased) {
    const working = e.status === "In progress";
    const [t] = await uow.update(
      "tasks",
      { id: e.id, version: e.version },
      {
        owner: null,
        claimedAt: null,
        leaseUntil: null,
        status: working ? "Ready" : e.status,
        ...(working ? { statusChangedAt: uow.now } : {}),
        expiringWarnedAt: null,
        version: e.version + 1,
        updatedAt: uow.now,
      },
    );
    if (t) expired.push({ id: t.id, key: t.key, owner: e.owner, from: e.status, to: t.status, lease_until: e.leaseUntil! });
  }
  for (const r of expired) {
    const payload = { owner: r.owner, from: r.from, to: r.to, lease_until: iso(r.lease_until) };
    await uow.insert("events", { projectId, taskId: r.id, taskKey: r.key, type: "claim.expired", actor: SYSTEM_ACTOR, payload });
  }
  return expired.map((r) => r.key);
}

// Every timestamp leaves the server as ISO-8601 UTC.
export function iso(d: Date): string;
export function iso(d: Date | null): string | null;
export function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}
