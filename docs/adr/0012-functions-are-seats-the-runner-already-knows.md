# 0012. The four functions are seats the runner already knows, and the server, not the offer, keeps the worker from judging

Status: Accepted; amended by PLA-I93 (2026-12-08): El mundo's verifier tools and the scenarios-first rule are gone; the verifier reviews from the outside with read tools only (docs/functions.md).
Recorded: 2026-12-04 (Plania 2 El resto, PLA-I86-1; the fork's PLA-I3-12)

## Context

Plania 2 asks for four functions (planner, worker, verifier, tender) in place of the ten roles, chosen per project,
each run offered about eight tools, with the server still serving every tool. The runner's role mechanics (worktrees,
read-only runs, deny rules, holds, the test database, the QA lane, the Mac wall) are keyed on the role, and every
way work is queued (the loop, the screen, the brief, consultas, the QA lane, the heartbeat) names a role seat. A second
set of mechanics per function, or a change to each of those callers, would be a large and fragile change.

## Decision

- **A function is a seat.** Each function seat is an agent row of the project's team with `role_template` set to the
  function's name; `roleOf` answers the function's `runs_as` role from `kit/functions/functions.json`, so every role
  mechanic applies unchanged. The run records the function it plays in `agent_runs.function`.
- **One place redirects the work.** `insertRun`, which every way in already goes through, hands work queued for a role
  seat in a project on the four functions to the function that replaces it, and a seat's cadence wake to the tender.
  The loop maps its wants the same way so it never wants a role seat there. On the ten roles nothing is redirected and
  a function seat is never picked.
- **The setting is owner-only** (`settings.crew`, default `roles`), like `sealed` and `world`: it decides who works and
  what each run is offered.
- **The offer is flags; the server is the control.** The runner passes the allow-list as `--allowedTools` and every
  other registered Plania tool as `--disallowedTools`, failing the run when it cannot read the tool list. The server
  serves every tool to every connection. Who may judge is one rule (`src/runner/judge.ts`): a run that is not the
  verifier, or whose session holds the card (either spelling of a run's session), never judges. The QA lane ends with
  no verdict for such a run, and every verifier write refuses it with the existing `VERIFIER_ONLY`.
- **On this Mac the verifier does not give the scenario verdict** (00-macbook M3): Plania measures each scenario on the
  old and new versions itself; the verifier writes and repairs scenarios, and its own result is a note.

## Consequences

- Switching a project costs no data step either way: the function seats are made when it switches, and the role seats
  stay. A seat's own skills and prompt override still apply, since it is an ordinary agent row.
- A function's mechanics are its `runs_as` role's: the tender runs read-only like the PO; a function needing mechanics
  no role has would need a new role first.
- The offer narrows only Plania's tools; Claude's own tools stay as the role has them. A run that reached a tool not
  offered to it gets no more than the server allows any caller.

- Pickers that want one of the ten roles' own seats (the project's PO) leave function seats out (`isFunctionSeat`),
  because a function seat's role is its `runs_as`.

## Where it shows

`kit/functions/`, `src/runner/functions.ts`, `src/runner/function-seats.ts`, `src/runner/judge.ts`, `insertRun` in
`src/runner/queue.ts`, `serviceAgent` in `src/runner/events.ts`, `claudeArgs` and `start` in `src/runner/runner.ts`,
`sealedKindOf` in `src/runner/sealed.ts`, `driveReview` in `src/runner/qa.ts`, `test/functions.test.ts`,
[docs/functions.md](../functions.md). With El mundo and the loop: `callerOf` / `verifierFor` in
`src/world/records.ts`, `verifierAgent` in `src/world/admission.ts`, `crewAgentOf` in `src/runner/loop/model.ts`.
