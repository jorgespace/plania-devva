# 0017. Sketches are a lane of their own, and a sketch run is built to touch nothing real

Status: Accepted; amended by PLA-I93-5 (2026-12-08): keeping a sketch queues the planner for the idea's plan, not El mundo's behaviours (docs/sketches.md).
Recorded: 2026-12-04 (PLA-I86-3, from the fork's PLA-I3-13)

## Context

Plania 2 asks for up to three throwaway versions of an idea, built at once, before its behaviours are written. They
must not slow ordinary work, must not wait for each other, must be cheap, and must never reach a real key, the real
data or anything that lands. The runner already has one lane beside work (consultas) and one throwaway run (skill
trials) that runs with no Plania and no keys.

## Decision

- **A third lane.** A sketch run is `lane = 'sketch'`, `work_key = 'sketch:<id>'`, with no task key, so no task lock
  or stage hold applies. Admission gives the lane `SKETCH_SLOTS = 3` per project, outside the project's limit, the
  company ceiling and the seat's cap; the plan guard, start rate and machine capacity still hold it.
- **The builder seat runs it**, on a cheaper model named once (`SKETCH_MODEL`).
- **On a small machine, one after another.** A sketch waits (held `machine`) while another sketch of its project is
  live, unless the measured memory has room for one more; an unread machine is no room. Only that sketch waits.
- **Sealed as a worker**, whatever the project's sealed setting says: Claude Code's sandbox with the scenarios folder
  and Plania's checkout unreadable (ADR 0010).
- **Built like a skill trial, checked by the server.** Empty MCP config, no run token, no connections, the plain env
  allow-list, a fresh worktree, deny rules for landing, keys and databases; `sketchEnvProblem` fails the run before
  it starts if any project or app value reached its env.
- **Only the owner's routes start, keep or discard**; no MCP tool. Keeping queues the planner on the idea with the pins;
  behaviours and stages are unchanged.
- **Risky kinds and work with no screen get a record, not a sketch**, written by the server from templates and facts,
  never by an agent.

## Consequences

- Three sketches of one idea can run while the project is at its limit; the cost is bounded by the slots and the plan
  guard.
- A sketch cannot be turned into delivered work: its branch is local and is deleted on discard. What the owner keeps
  is context for the planner, not code to merge.
- The dry run and the twin connection run only from the owner's route; twins plug in through `setTwinDirectory`.

## Where it shows

`src/runner/sketch-run.ts`, `start` and `admit` in `src/runner/runner.ts`, `SKETCH_SLOTS` in `src/runner/hold.ts`,
`SKETCH_MODEL` in `src/runner/motor.ts`, `SKETCH_DENY_RULES` in `src/runner/deny.ts`, `src/sketches/`,
`src/api/sketches.ts`, `ui/src/lib/borradores.ts`, `test/sketches.test.ts`, [docs/sketches.md](../sketches.md).
