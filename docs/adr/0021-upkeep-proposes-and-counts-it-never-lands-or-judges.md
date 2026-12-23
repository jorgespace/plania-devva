# 0021. Upkeep proposes and counts; it never lands or judges

Status: Accepted; amended by PLA-I93 (2026-12-08): the simulated users and El mundo's proof were removed; the tender's proposals still go through the same review and landing as any change.
Recorded: 2026-12-04 (PLA-I86-8; the fork's ADR 0020, renumbered: 0020 here is «Pensarlo mejor»)

## Context

Step 19 of Plania 2 (PLA-I86-8) adds three kinds of upkeep: the tender on a schedule, simulated users that walk the product, and a
way to prove a change to what agents know. Each one could easily become a back door: a tender that "just fixes" a
document or tidies code would skip the scenarios and the verifier; a simulated user's result could be read as proof or
turn a tile green; a prompt change judged on one good run would ship a guess into every future run.

## Decision

- **The tender proposes, as ordinary tickets.** Its schedule is its seat's existing cadence (`heartbeat_minutes`),
  null by default and ignored unless the project is on the four functions. Each of its three jobs is code that decides
  what is found and what the run is asked (`src/runner/tender/`); the run only calls `create_task` for each item. The
  ticket carries no mark, so the same holds, verifier and landing rules apply to it as to any change, and the server
  already refuses a tender run every verifier write. Twins are refreshed in code through the `TwinDirectory` seam; it
  lists none until step 11.
- **Simulated users count; they never prove.** They are owner records (`simulated_users`), walked at night only when
  the night scheduler's own readings say plan is left over after missions, on the local test copy, by a run offered one
  tool (`record_simulated_result`) that only that run may call. Their number is a separate field of the map's tile,
  read on every request; no behaviour, scenario or colour reads it.
- **A kit change is proven by a script a person starts, never by a job.** `pnpm kit-trial` takes one change to one kit
  file and runs every replay case of that file ten times with and ten without. Proven only at 10 of 10 with and at most
  4 of 10 without; otherwise not proven, with the counts. It writes nothing to `kit/`, opens no pull request and merges
  nothing. Its cases are real misses with their source ticket, next to the replay set's code cases, told apart by
  `kind`.

## Consequences

- With no cadence, no simulated user and no night share, nothing new runs.
- On the MacBook a walk is optional work: it is not queued, and a queued one waits in admission, while memory or disk
  is short; it never starts a test copy. A prompt trial refuses to start under the same floor.
- A tender that finds the same thing twice does not ask twice while the first ticket is open; it may ask again once the
  owner drops it.
- The simulated users' number can disagree with the colour. That is intended: the colour is proof, the number is how
  people fare.
- A trial is expensive (cases × 20 runs) and noisy by design; the 10/10 and 4/10 bounds keep a lucky or useless change
  from passing. Running it after a model upgrade or once a quarter is a habit, not a schedule in Plania.
