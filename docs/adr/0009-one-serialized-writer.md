# 0009. The store has one serialized writer, and domain events and snapshots ride on it

Status: Accepted
Recorded: 2026-12-03 (PLA-I3-3)

## Context

Plania 2 adds a loop that works out which agent runs should exist (PLA-I3-4), and it reads facts such as "a run
ended" or "a change landed". Those facts must never disagree with the rows they describe, or the loop would start or
stop runs on a state that never existed. Boot also replays the whole commit log into memory, which grows with every
write. Both could be solved with more writers, a second log or a background compactor. Each of those brings back the
races the store was built to avoid.

## Decision

- **One writer.** Every change to a store goes through `DevvaStore.write` (or `replicate` / `restore`, which apply
  commits another store already made), one at a time in one process, behind the in-process queue (`chain`). The log's
  commit id anchor refuses a second process that writes the same commit. No code writes the log or the projection
  any other way.
- **Domain events are rows written by that writer.** A domain event is a row of `domain_events`, inserted through the
  write's unit of work, so it is in the same log commit as the rows it explains: one insert, all or nothing. The types
  are one typed list in `src/store/domain-events.ts`. The write derives the facts a row change already says (a run's
  `startedAt` set, its status ended, a ticket moved to In review or Merged) before it commits. A writer emits the
  facts only it knows (the owner's Aceptar) with `emitDomainEvent`. Readers use `readDomainEvents` through the store
  port, resuming from the last `seq` they handled.
- **Snapshots are taken by that writer.** A snapshot is the in-memory state as of one commit, in `<prefix>_snap`. It is
  taken inside the write queue, after a write once `PLANIA_DEVVA_SNAPSHOT_EVERY` commits (default 1000) have passed the
  last one, and at boot when the replay was that long. Its parts are written first and its head record last, so a
  crash leaves the previous snapshot or none. Boot uses the newest one only while the log's commit at its seq has the
  nonce it recorded. Otherwise, or with `PLANIA_DEVVA_VERIFY=1`, boot replays the whole log. The log stays the only
  source of truth, and `verify()` still compares the whole projection.

## Consequences

- An event and its rows cannot be split by a crash. A reader that sees an event can read the rows it explains.
- Writes wait for each other. The queue is the one place a slow write shows (`writeLockStats`). Throughput is that of
  one writer, which is what one owner's plan needs.
- Boot reads one snapshot and the commits after it. A store with no snapshot or no domain events boots as before, and
  nothing fills events in for the past.
- A snapshot is never trusted over the log. One that does not match is ignored, at the cost of a full replay.
- Ruled out: a second process writing the same store, events in a log of their own, and compacting the log. The log
  stays whole: `dump()` and the backups still read all of it.

## Where it shows

- `src/store/devva.ts`: `write`, `replicate`, `recover`, `loadSnapshot`, `snapshot`.
- `src/store/domain-events.ts`: the type list, `emitDomainEvent`, `readDomainEvents`, `deriveDomainEvents`.
- `src/db/schema.ts`: `domainEvents`, and the description of the `<prefix>_snap` records.
- `test/store-devva-snapshots.test.ts`, `test/store-devva-domain-events.test.ts`.
