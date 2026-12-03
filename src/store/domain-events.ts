// PLA-I3-3: domain events, the one list of facts Plania 2's loop reads, and how they are written and read.
//
// A domain event is a row of domain_events (src/db/schema.ts). It is inserted through the write's unit of work, so it
// lands in the same log commit as the rows it explains: both are there after a crash, or neither is.
//
// Two ways in:
//   - emitDomainEvent(uow, ...) inside a write, for a fact only the writer knows (the owner's Aceptar);
//   - deriveDomainEvents, which the store runs on every write before it commits, for facts a row change already
//     says (a run's startedAt was set, a ticket moved to In review). Every writer of those rows is covered without
//     each one having to remember, and a copy or a restore (replicate, restore) derives nothing: it replays commits
//     that already hold their events.
// The types with no writer yet (change.approved, run.wanted, scenario.*) are in the list so readers can be written
// against it; nothing emits them until the step that owns them does.
import type { DomainEventRow } from "../db/schema.js";
import { ST } from "../state/status.js";
import { gt } from "./types.js";
import type { Change, Reader, UnitOfWork } from "./types.js";

export const DOMAIN_EVENT_TYPES = [
  // The owner approved a change to be built (a plan, a request). No writer yet.
  "change.approved",
  // Something decided an agent run should exist. No writer yet: PLA-I3-4's loop.
  "run.wanted",
  // A run was started: its startedAt was set. payload {role, agent_id, trigger}.
  "run.started",
  // A run that existed ended (ok, fail, skipped, stopped). payload {status, started, stop_reason}.
  "run.ended",
  // A hidden scenario passed or failed against a change. payload {scenario_id, behaviour_id, version, commit}: ids only,
  // never a step (PLA-I3-8, recordScenarioResult in src/world/records.ts).
  "scenario.passed",
  "scenario.failed",
  // A ticket moved to In review: its work was delivered. payload {from, pr_url, branch}.
  "change.delivered",
  // The owner's Aceptar (or the automatic accept) merged a delivery. payload {by, pr, url, merge_sha}.
  "change.accepted",
  // A ticket moved to Merged: its change landed on the project's start branch. payload {from, pr_url}.
  "change.landed",
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export type DomainEvent = {
  type: DomainEventType;
  // The project the fact belongs to; null for one that belongs to none.
  projectId: string | null;
  taskKey?: string | null;
  runId?: string | null;
  payload?: Record<string, unknown>;
};

export async function emitDomainEvent(uow: UnitOfWork, event: DomainEvent): Promise<DomainEventRow> {
  if (!(DOMAIN_EVENT_TYPES as readonly string[]).includes(event.type)) throw new Error(`store: unknown domain event ${event.type}`);
  return uow.insert("domainEvents", { projectId: event.projectId, type: event.type, taskKey: event.taskKey ?? null, runId: event.runId ?? null, payload: event.payload ?? {} });
}

// Events after a cursor (seq), oldest first. A reader keeps the last seq it handled and passes it back.
export async function readDomainEvents(r: Reader, opts: { after?: number; projectId?: string; types?: DomainEventType[]; limit?: number } = {}): Promise<DomainEventRow[]> {
  return r.find(
    "domainEvents",
    { seq: opts.after !== undefined ? gt(opts.after) : undefined, projectId: opts.projectId, type: opts.types },
    { orderBy: [{ column: "seq" }], limit: opts.limit },
  );
}

const ENDED = new Set(["ok", "fail", "skipped", "stopped"]);
type AnyRow = Record<string, unknown>;

// The facts a write set says, from each touched row's committed image (before) and its image at the end of the write
// (the last change to it). A row inserted and changed in one write counts as inserted; a deleted row says nothing.
export function deriveDomainEvents(changes: readonly Change[], before: (table: Change["table"], key: Record<string, unknown>) => AnyRow | undefined): DomainEvent[] {
  const last = new Map<string, Change>();
  for (const ch of changes) if (ch.table === "agentRuns" || ch.table === "tasks") last.set(`${ch.table}:${JSON.stringify(ch.key)}`, ch);
  const out: DomainEvent[] = [];
  for (const ch of last.values()) {
    if (ch.op !== "put" || !ch.row) continue;
    const was = before(ch.table, ch.key);
    const now = ch.row;
    if (ch.table === "agentRuns") {
      const base = { projectId: (now.projectId as string | null) ?? null, taskKey: (now.taskKey as string | null) ?? null, runId: now.id as string };
      if (now.startedAt != null && was?.startedAt == null) out.push({ ...base, type: "run.started", payload: { role: now.role, agent_id: now.agentId, trigger: now.trigger ?? null } });
      const ended = ENDED.has(String(now.status));
      if (ended && (was ? !ENDED.has(String(was.status)) : now.startedAt != null)) {
        out.push({ ...base, type: "run.ended", payload: { status: now.status, started: now.startedAt != null, stop_reason: now.stopReason ?? null } });
      }
    } else if (was && was.status !== now.status) {
      const base = { projectId: (now.projectId as string | null) ?? null, taskKey: (now.key as string | null) ?? null };
      if (now.status === ST.inReview) out.push({ ...base, type: "change.delivered", payload: { from: was.status, pr_url: now.prUrl ?? null, branch: now.branch ?? null } });
      if (now.status === ST.merged) out.push({ ...base, type: "change.landed", payload: { from: was.status, pr_url: now.prUrl ?? null } });
    }
  }
  return out;
}
