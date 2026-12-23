# 0013. The loop wakes agents

Status: Accepted
Recorded: 2026-12-04 (Plania 2 El bucle manda, PLA-I85-1 and PLA-I85-2; the loop part of the fork's PLA-I3-5 and its
ADR 0012, whose fencing part is ADR 0011 here)

## Context

Plania 1 woke agents from a wake table: `src/runner/events.ts` read each event a write emitted and, when one of about
twenty rules matched, queued a run inside that write. A wake was an edge: if it was lost, the work waited. Wakes were
lost in ways the table could not see: a second wake coalesced into a run that then did something else, a crash between
a run's end and the wake that should follow it, a move whose event no rule read, a ticket that became workable because
something else landed. The turn watchdog (`src/jobs/turns.ts`) and the stalled-idea sweep (`src/runner/stalled.ts`)
existed to find those steps afterwards and wake someone, minutes later; the owner saw their cards.

«Plania 2 · Cimientos» (PLA-I83-5) built the loop beside the table, in shadow: from the plan as it is, work out the runs
that should exist and compare them with the runs there are. It covers every rule of the table with a state condition
(docs/loop.md), and a seeded simulation of lost wakes and crashes converges with it and does not without it. The plan
was a week of shadow on the live plan before switching; the owner dropped that week (2026-12-04).

## Decision

- **The loop is the only source of state-driven wakes.** A pass (`loopPass`, `src/runner/loop/act.ts`) reads the plan
  (`loadLoopState`), works out the wants (`desired`) and queues every want no active run meets, one transaction per
  want under `writeTx`'s global lock: the run (`enqueueWake`), the `run.wanted` domain event and a `wake.queued` row
  with `from_event: "loop"` and the rule. The two writes the table made beside its wakes move with them: the hold an
  ended run left is released (`held-by-ended-run`), and code a PO scoped is handed to Taller (`po-scoped-code`).
- **The table goes**: `onWriteEvent` and its rules, `wakePoIfWaiting`, `wakeTallerIfWaiting`, the stalled-idea sweep
  and the watchdog's wake. The watchdog keeps finding stuck steps and logs them (`heal: "loop"`); it wakes nobody.
- **Explicit requests keep queuing their run straight** through `enqueueWake`: the screen's «Que empiece ya»,
  `wake_agent`, the QA lane, the Morning brief, consultas and retries. A request is not a state; the loop counts its
  run as meeting the want on its slot and never ends it.
- **When a pass runs**: at every admission; on a 60 s timer, the floor; after a write that emitted a type the wants
  read, once the writes pause for 100 ms and at most 1 s after the first (writes until then share one pass); after a
  run ends; and when another process's write commits. Nothing between passes is remembered: a lost nudge costs one tick, never a run.
- **The Postgres part**: `writeTx` sends `NOTIFY plania_loop` with its process's token inside the transaction, so it is
  delivered only after the commit and a rollback sends nothing. The admission loop's `LISTEN` client runs a pass for
  another process's token and skips its own (that write already nudged in process), so one write starts one pass.
- **`PLANIA_LOOP`**: unset or `on` is the default and wakes; `shadow` records `loop.diff` and wakes nobody; `off` does
  nothing. Neither `shadow` nor `off` brings the table back.

## Consequences

- A step that should move moves within one pass of becoming wanted, however its event was lost; the watchdog's cards
  for «nobody took it» should go quiet. Every ticket a landing frees is wanted at once, not the first only, and an
  unowned Ready ticket of Taller work is wanted whoever made it.
- A write does not wait for its pass on the service: the pass starts after the answer. What a write costs with the loop
  on, against `main`, is measured in docs/loop.md («Write latency»); a pass itself costs about 43 ms at twice the live
  plan (PLA-I83-5).
- **The deploy has one silent way to go wrong**: a live env file left on `PLANIA_LOOP=shadow` or `off` from Cimientos
  wakes nothing state-driven. The upgrade notes put the change before the restart, and a server started on `shadow`
  says so in its log.
- Tests see the loop's runs: a write awaits its pass under `PLANIA_LOOP_WAIT=1`, and a deleted run is a turn not had, so
  tests end runs instead of deleting them.
- A new state-driven wake is a want, a rule id, a `loop-on` test and a row in docs/loop.md; never a write hook.

## The way back

Revert the merge on `main` and restart. No migration was added and no row needs undoing: the loop's rows are ordinary
`agent_runs`, `domain_events` and `events` rows that the older code reads (`test/plania1-db.test.ts`). Cimientos' code
reads `PLANIA_LOOP=on` as `shadow`, so the env file can stay as it is and its wake table wakes again.
