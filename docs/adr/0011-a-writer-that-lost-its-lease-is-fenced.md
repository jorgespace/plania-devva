# 0011. A writer that lost its lease is fenced

Status: Accepted
Recorded: 2026-12-04 (Plania 2 Cimientos, PLA-I83-6; the fencing part of the fork's PLA-I3-5)

## Context

A claim gives a session a lease on a ticket. When the lease lapses (a session that stalled, a laptop that slept, a run
that worked past its time), another session may claim the ticket. The first session does not know: when it wakes it
keeps writing notes, results and events over the new holder's work. Leases alone do not stop it, because some writes
need no lease (notes are always allowed) and the old session's view of who holds the ticket is stale.

The fork solved this inside its loop change (its ADR 0012 covers the loop and fencing together). Fencing reaches `main`
long before the loop does, so it gets its own record here; the loop's ADR cites this one.

## Decision

- `tasks.fence` (migration `0081_task_fence.sql`) counts the claims that gave the ticket to a holder. `claimInTx` bumps
  it on every new-holder claim, including the same session claiming again after its lease lapsed. A heartbeat, a
  repeated claim by the holder, a release and a handoff do not bump it. The `claim.acquired` event records the value.
- `writeTx`'s `emit` calls `assertFence` before writing an event about a ticket. It refuses the write with
  `CLAIM_FENCED` (409, detail: owner, lease_until, fence, your_fence) when the writing session:
  - holds no live lease on the ticket, while another session does;
  - claimed the ticket before, and has not released it, handed it off or moved its status itself since;
  - lost it: its claim's number is below the ticket's, **or** its claim is not the newest `claim.acquired`.
- The throw rolls back the whole `writeTx`: no event, no task change, no `write_requests` row.
- One check per ticket per write; only passes are remembered within the write.
- Never fenced: the owner's screen (`human`), system writes, a session that never claimed the ticket, an old holder
  whose lapsed lease nobody took, and one that gave the ticket up itself.
- `PROTOCOL_VERSION` does not change: the protocol text says nothing new, and the error's own text tells the agent to
  read the ticket again.

## Consequences

- A session that keeps its lease writes exactly as before. The common case costs one indexed select per ticket per
  write (the holder is this session); the worst case three.
- Claims recorded before the migration, or by code that does not bump the number, carry no `fence` and are judged by
  claim order. Reading both the number and the order keeps a mixed history fenced: a numbered claim, then an
  unnumbered claim by another session, still fences the first.
- Only writes that emit an event are checked. A heartbeat from a fenced session already fails with `CLAIM_HELD`, and the
  runner's direct `db.update(tasks)` calls are system writes.
- A lease left by a dead runner run still counts as held, so the old session stays fenced; a dead run never writes.
- If agents mishandle `CLAIM_FENCED` in real runs, the agents' kit gets a ticket then, not before (repo rule 10).
