# 0009. Domain events are rows written in the same transaction as the rows they explain

Status: Accepted
Recorded: 2026-12-03 (Plania 2 Cimientos, PLA-I83-4; the fork's PLA-I3-3)

## Context

Plania 1 has one record of activity, `events`: one row per tool call or screen action, read by the screen, the digest
and `list_events`. Plania 2 also needs facts about the product's work from one typed list (a run started or ended, a
change was delivered, accepted or landed, a scenario passed), which its loop, its world and its asking levels read.
A reader must never see a fact that disagrees with the rows: the fact and its rows commit together or not at all.

The fork had one store whose every write passed through one place that saw each row before and after. Here there is no
such place. `writeTx` serializes its writers with one advisory lock (`WRITE_LOCK`), but many writes to `agent_runs`
happen outside it: the end of a run and orphan recovery in `runner.ts` (`db.transaction`), admission under its own
`ADMIT_LOCK`, bare `db.update` calls, bulk reaps that end many runs in one statement.

## Decision

- Domain events are rows of `domain_events` (`src/db/schema.ts`, migration `0080_domain_events.sql`), from the nine
  types in `src/store/domain-events.ts`. A type check in the table enforces the list.
- The four facts a row change already says (`run.started`, `run.ended`, `change.delivered`, `change.landed`) are
  written by **row triggers** on `agent_runs` and `tasks`, in the writer's own transaction. Every writer is covered,
  in or out of `writeTx`, without remembering. These are the schema's first triggers: the migration is their only home,
  and `src/store/domain-events.ts` and the schema comment point at it.
- Facts only a writer knows (`change.accepted` from Aceptar, later `run.wanted` and `scenario.*`) go through
  `emitDomainEvent(tx, ...)` inside the writer's `writeTx`.
- Every row carries the `xid8` of the transaction that wrote it. A reader that resumes from a cursor uses
  `readDomainEventsSince`: it reads only rows below the safe horizon (`xid < pg_snapshot_xmin(pg_current_snapshot())`)
  and orders and resumes by `(xid, seq)`. Because the triggers write from transactions that do not take `WRITE_LOCK`,
  `seq` is not handed out in commit order, and a `seq` cursor (even behind the horizon) can pass a lower `seq` that
  commits later. `readDomainEvents` stays for reads by type or project only.

## Consequences

- No snapshots: Postgres does not replay a log at boot, so the fork's snapshot records do not apply.
- Triggers judge per statement, not per write: a ticket moved In review → Ready → In review in one transaction gives two
  `change.delivered`, where the fork gave none.
- A long-open transaction (idle in transaction) holds the horizon back: a cursor reader lags, it never skips.
- A data-only load into an existing schema fires the triggers: use `--disable-triggers` (or
  `session_replication_role = replica`). A whole `pg_dump` restore creates the triggers after the data and is unaffected.
- Plania 1 code on a migrated database keeps writing derived facts. It never reads them, so the record stays whole.
- A new type needs a migration that replaces the type check.

## Ruled out

- **Explicit calls at every write site** (18 `agent_runs` updates in 7 files, 32 `tasks` updates in 25 files, several
  outside `writeTx`, bulk updates needing per-row handling): a site that forgets loses facts silently.
- **Taking `WRITE_LOCK` inside the trigger**, to make `seq` commit-ordered: the trigger runs after the row lock, so it
  deadlocks against a `writeTx` that holds the advisory lock and waits for the same row.
- **Events in a log of their own** beside `events`: they would not commit with the rows they explain.

## Where it shows

- `drizzle/migrations/0080_domain_events.sql`: the table, `domain_events_from_run()`, `domain_events_from_task()`.
- `src/store/domain-events.ts`: the types, `emitDomainEvent`, `readDomainEvents`, `readDomainEventsSince`.
- `src/api/thread-actions.ts` `merge()`: `change.accepted` in the same `writeTx` as `pr.merged`.
- `test/domain-events.test.ts`.
