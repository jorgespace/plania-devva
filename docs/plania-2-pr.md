# Plania 2: el mundo del producto

The text for the pull request `plania2` → `main`. Plania: PLA-I3

## What Plania 2 is

Plania 1 plans the work and wakes ten roles from a table of events. Plania 2 keeps all of that and adds, per product
and only when the owner switches it on:

- **a sealed world per change**: a preview of the app before and after, a data copy of invented people, and hidden
  scenarios a verifier writes from the owner's own words before anyone builds; a change reaches review only when each
  scenario failed before it and passes after it;
- **one loop instead of the wake table**: each pass reads the plan and queues the runs it wants; a lost event costs a
  pass, never a run; a session that lost its lease is refused;
- **fewer clicks for the owner**: asking levels per kind of work, a night shift inside a share of the plan he sets,
  «Pensarlo mejor» before a step that cannot be undone, three sketches of an idea, and a new screen (Te toca, Pedir,
  Producto) behind one switch.

It starts on a Plania 1 store as it is, and every MCP tool, input field and error code of `main` keeps working.

## The steps

| Step | What it added |
|---|---|
| 1 | The MCP contract test: no tool, field or error code of `main` may disappear (`test/mcp-contract.test.ts`) |
| 2 | The baseline script: Plania 1's numbers from a store's records (`pnpm baseline`) |
| 3 | Domain events and snapshots of the store (`<prefix>_snap`, `PLANIA_DEVVA_SNAPSHOT_EVERY`) |
| 4, 5 | The loop (shadow first, then in charge) and fencing (`CLAIM_FENCED`) |
| 6 | El motor, a Rust run supervisor (`motor/`, `PLANIA_MOTOR_DIR`) |
| 7 | Sealed runs in containers El motor starts (`settings.sealed`) |
| 8 | El mundo: preview, data copy, behaviours and hidden scenarios (`settings.world`) |
| 9 | Walks: the owner's own use recorded as a scenario |
| 10 | Proof clips on the delivery card |
| 11 | **Not built**: twins of outside services. The owner has not named the first service; only the place where one would plug in exists |
| 12 | The four functions (planner, worker, verifier, tender) instead of the ten roles (`settings.crew`) |
| 13 | Tres borradores and «Qué va a pasar» |
| 14 | El turno de noche (`settings.night`) |
| 15 | Cuándo me pregunta: asking levels per kind of work (`settings.asking`) |
| 16 | Pensarlo mejor |
| 17 | The new screen behind one switch («Pantalla nueva») |
| 18 | Producto, the map of each product |
| 19 | Upkeep (the tender's schedule), simulated users and prompt trials |
| 20 | Closing: dead code removed, the start on a Plania 1 store proven, the numbers, the docs, writes no longer wait for the loop |

## What is off by default

Everything except the loop. With nothing switched on, Plania 2 behaves as Plania 1: the old screen (Compañía) is the
home, the ten roles do the work, nothing runs in a container, no ticket is held for scenarios, nothing runs at night,
every kind of work asks the owner. The order to switch things on is in `docs/upgrading.md`, "Plania 1 to Plania 2".

## Before merging and before the first start: back up

Once Plania 2's code has written to a store, Plania 1's code can no longer start on it (the log then holds rows of
tables `main`'s schema does not know; this was tried). Take a backup before the first start; going back means
restoring it.

## How it was tested

- The full test suite, file by file, on Windows against a devva test engine (`t_*` lobes only); the files that fail
  there and why are listed in the closing ticket's result.
- `test/mcp-contract.test.ts`: `main`'s 64 tools, their input fields and 193 error codes are all still there; Plania 2
  adds 11 tools and 20 error codes and no input field to an existing tool.
- `test/plania1-store.test.ts`: a store written by `main`'s code (a committed commit log) boots on Plania 2's code,
  nothing is rewritten or lost, the old screen's reads and the MCP reads and writes work on it.
- MCP write latency measured on a store of 640 tickets and 4 900 events against `main`'s code: awaiting a loop pass
  made writes six to ten times slower. Now a write no longer waits for its pass, a pass reads each table once and
  starts 100 ms after the write: a write that comes alone is as fast as on `main`; writes back to back are still 1.6 to
  1.9 times slower (`docs/plania-2.md`).

## What was not tested

- No real `claude`, no real browser and no real container stop: all are injected fakes. No page of the new screen or
  of Producto has been seen in a browser. El motor's Windows code path was never compiled.
- `test/canary.test.ts` was not run after the loop replaced the wake table.
- A night mission's delivery run, a simulated user's real walk and a real prompt trial have never run end to end.
- The rest of the known limits are in `docs/upgrading.md`.

## An open question for the owner: MCP tools nobody used during the build

Removing any is the owner's decision; none was removed. The table, with what the evidence can and cannot show, is in
`docs/plania-2.md`, "MCP tools nobody used during the build". In short: the event log of 2026-12-02 to 2026-12-03
shows writes from a dozen tools; reads leave no event, so a read tool with no evidence may still be in use; and no
runner run happened in that window, so tools only the ten roles call show no use either.
