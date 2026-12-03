# 0012. The loop wakes agents from the plan's state, and a writer that lost its lease is fenced

Status: Accepted
Recorded: 2026-12-03 (PLA-I3-5)

## Context

Plania 1 woke agents from a table of events: a hook inside every write read the events it emitted and queued the role
a rule named. A wake that was coalesced, dropped by a crash between two writes, or never matched by a rule was lost for
good, so three sweeps grew around it to pick lost work up later: the stage sweep for ideas (`src/runner/stalled.ts`),
the watchdog's wake heals (`src/jobs/turns.ts`), and the "next waiting ticket" wakes after a run ended. PLA-I3-4 built
a loop that works out from the plan's state which runs should exist, and showed in shadow that it covers every rule.

Separately, two sessions can believe they hold the same ticket: one whose lease lapsed (a stalled process, a laptop
asleep) and the one that claimed it after. The first kept writing over the second.

## Decision

- **The loop is the only source of state-driven wakes.** `loopPass` (`src/runner/loop/act.ts`) reads the plan, works
  out the wanted runs (`desired`), and queues every one no active run meets, at admission, every minute, and after a
  write or a run end that may change what is wanted. Each queued run, its `run.wanted` domain event and its
  `wake.queued` log row are one write. The event table and the sweeps that compensated for it are deleted; the
  watchers of the world outside the plan (GitHub, deploys, leases, the machine, test copies) stay.
- **Explicit requests stay requests.** `wake_agent`, the screen's buttons, the QA lane, the brief, consultas and
  retries still queue runs through `enqueueWake`. The loop never ends a run.
- **`PLANIA_LOOP=on` is the default**; `shadow` and `off` remain for tests and diagnosis only, and an unknown value is
  `on`. The loop acts only when wakes are on, the switch the event table had.
- **Fencing.** `tasks.fence` counts the claims that gave a ticket to a new session. `writeTx` refuses a task event
  written by a session that held the ticket, did not give it up itself, and whose claim's fence is older than the
  ticket's while another session holds a live lease: `CLAIM_FENCED`. Nothing else changes for MCP clients.

## Consequences

- A lost event, a crash or a restart costs one pass, never a run. Every freed step, every waiting ticket of an agent,
  and an unowned Ready ticket of Taller work made by anyone are wanted, where the table woke only the first or left
  them to the watchdog.
- A write that changes what is wanted pays for one pass after it commits (a read of the open plan). The pass is
  serialized in the process and swallowed on failure; its cost on a large store is not measured yet.
- The watchdog no longer wakes anyone. It logs the gap and raises the owner's card when a step stays nobody's.
- A session that lost its ticket learns it on its next write instead of overwriting the new holder's work. Old claims
  without a fence number are judged by claim order.
