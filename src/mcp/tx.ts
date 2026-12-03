import type { Db } from "../db/client.js";
import type * as schema from "../db/schema.js";
import type { Actor, Project } from "../db/schema.js";
import { bus, type PlaniaEvent } from "../events.js";
import { storeOf, uowOf } from "../store/port.js";
import { gt, RequestIdReused, type UnitOfWork } from "../store/types.js";
import { ToolError } from "./errors.js";
import { loopWaits, nudgeLoop } from "../runner/loop/act.js";

// A Db or an open transaction. Reads that run inside writeTx must use the transaction.
export type Q = Db;

// Who is writing and through which channel. human is true only for the owner's screen (cookie),
// never inferred from the actor value. requestId + tool make a retry replay the first response.
// verbose: writes return the full task besides the compact {key, status, version, changed} reply.
// system: a poller acting on GitHub or deploy data (moves In review → Merged → Released).
// An app-repo code ticket still needs a scan pass before Merged.
// noNudge (PLA-I3-5): the first write of a step made of two, whose middle state the loop must not act on; the second
// write nudges the pass.
export type Ctx = { actor: Actor; human?: boolean; system?: boolean; requestId?: string; tool?: string; verbose?: boolean; tokenId?: string; runSession?: string; noNudge?: boolean };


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
  try {
    // The store serializes the write, replays a retried request id, and commits everything fn did together.
    result = await storeOf(db).write(project.id, { requestId: ctx.requestId, tool: ctx.tool }, async (uow) => {
      lockedAt = performance.now();
      const tx = uow.sql;
      for (const key of await reapExpiredLeases(tx, project.id, project.slug)) {
        touched("claim.expired", key);
        emitted.add("claim.expired");
      }
      const emit: Emit = async (type, task, payload = {}, actor = ctx.actor) => {
        // PLA-I3-5: fencing. A session that lost its lease on this ticket to another session is refused (CLAIM_FENCED).
        if (task && actor === ctx.actor && !ctx.human && !ctx.system) await assertFence(uow, task.id, ctx.actor.session_id);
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
      return fn(tx, emit);
    });
  } catch (err) {
    if (err instanceof RequestIdReused) throw new ToolError("REQUEST_ID_REUSED", { tool: err.tool });
    throw err;
  }
  // The store's write queue is the lock: the wait is the time in the queue, the hold the time to run and commit.
  if (lockedAt) {
    const waitMs = lockedAt - asked;
    const holdMs = performance.now() - lockedAt;
    noteWriteLock(waitMs, holdMs);
    // PLA-I73-1: in guided test 3 two release_footprint calls took 90 s each, yet the tool does a few rows of work:
    // they waited on the one write lock behind something else. A slow wait or hold now names its tool in the log,
    // so the next one points at the writer that held everyone up.
    if (waitMs > SLOW_WRITE_MS || holdMs > SLOW_WRITE_MS) console.log(`[write] ${ctx.tool ?? "write"} on ${project.slug}: waited ${Math.round(waitMs / 100) / 10}s, held ${Math.round(holdMs / 100) / 10}s`);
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

// PLA-I3-5: fencing. Every claim that gives a ticket to a new session bumps tasks.fence and records the value in its
// claim.acquired event. A write by a session that held the ticket, never gave it up itself (no release, no handoff, no status move
// of its own since), and whose fence is older than the ticket's while another session holds a live lease, lost its
// lease and was taken over: it is refused. A session that holds its live claim writes exactly as before; so does any
// session that never claimed the ticket, or that let it go itself.
export async function assertFence(uow: UnitOfWork, taskId: string, sessionId: string | undefined): Promise<void> {
  if (!sessionId) return;
  const t = await uow.get("tasks", { id: taskId });
  if (!t || !t.owner || !t.leaseUntil || t.leaseUntil.getTime() <= uow.now.getTime()) return;
  if (t.owner.session_id === sessionId) return;
  const claims = await uow.find("events", { taskId, type: "claim.acquired" }, { orderBy: [{ column: "id", desc: true }] });
  const mine = claims.find((e) => e.actor?.session_id === sessionId);
  if (!mine) return;
  const since = await uow.find("events", { taskId, type: ["claim.released", "claim.handoff", "task.status"], id: gt(mine.id) });
  if (since.some((e) => e.actor?.session_id === sessionId)) return;
  const fence = t.fence ?? 0;
  const yours = typeof mine.payload?.fence === "number" ? mine.payload.fence : null;
  // A claim from before fencing carries no number: the claim order says the same.
  const lost = yours !== null ? yours < fence : claims[0]!.id !== mine.id;
  if (lost) throw new ToolError("CLAIM_FENCED", { owner: t.owner, lease_until: iso(t.leaseUntil), fence, your_fence: yours });
}

// PLA-I60-6: how long writes wait for the global write lock and hold it, over the last 2 000 writes. The load test
// reads it; the heartbeat job keeps it in machine_state (runner.writelock) for Máquina's diagnostics line.
const WINDOW = 2000;
const waits: number[] = [];
const holds: number[] = [];
const SLOW_WRITE_MS = 5_000;
function noteWriteLock(wait: number, hold: number): void {
  waits.push(wait);
  holds.push(hold);
  if (waits.length > WINDOW) waits.shift();
  if (holds.length > WINDOW) holds.shift();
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
};

// Leases expire lazily: reads treat lease_until < now() as free, and the first write in the project
// afterwards clears the owner (In progress goes back to Ready) and logs claim.expired. The leases
// job runs an empty writeTx on projects with an expired lease, so this fires within a minute even
// when nobody writes. The workspace stays, so whoever claims next knows where the code is.
// PLA-16: a runner run's ticket that falls back to Ready is wanted again by the loop (PLA-I3-5: the Ready rules read
// the state; claim.expired nudges a pass). slug is kept for callers; it no longer changes anything here.
// It runs inside the serialized write, so the rows it reads cannot change before it updates them.
export async function reapExpiredLeases(tx: Q, projectId: string, slug?: string): Promise<string[]> {
  const uow = uowOf(tx);
  const leased = (await uow.find("tasks", { projectId })).filter((t) => t.leaseUntil !== null && t.leaseUntil < uow.now);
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
