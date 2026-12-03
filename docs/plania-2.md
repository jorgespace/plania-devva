# Plania 2: what it holds, what was measured, what is left

The closing record of Plania 2 (initiative PLA-I3, closed by PLA-I3-20). How to switch each part on is in
[upgrading.md](upgrading.md), "Plania 1 to Plania 2"; what each part does is in README "Plania 2" and the part docs it
links.

## The steps

| Step | What it added | Switch |
|---|---|---|
| 1 | The MCP contract test (`test/mcp-contract.test.ts`, `test/mcp-contract.json`, `pnpm mcp-contract`) | none |
| 2 | The baseline script (`scripts/baseline.ts`, `pnpm baseline`) | none |
| 3 | Domain events and snapshots (`<prefix>_snap`, `PLANIA_DEVVA_SNAPSHOT_EVERY`) | always on |
| 4, 5 | The loop and fencing ([loop.md](loop.md)) | `PLANIA_LOOP` (default on) |
| 6, 7 | El motor and sealed runs ([sealed-runs.md](sealed-runs.md)) | `PLANIA_MOTOR_DIR`, `settings.sealed` |
| 8, 9, 10 | El mundo, walks, proof clips ([world.md](world.md)) | `settings.world` |
| 11 | **Dropped by the owner, not built**: twins of outside services | none |
| 12 | The four functions ([functions.md](functions.md)) | `settings.crew` |
| 13 | Tres borradores, «Qué va a pasar» ([sketches.md](sketches.md)) | none: a button |
| 14 | El turno de noche ([night-shift.md](night-shift.md)) | `settings.night` |
| 15 | Cuándo me pregunta ([asking.md](asking.md)) | `settings.asking` |
| 16 | Pensarlo mejor ([deliberate.md](deliberate.md)) | none: a button |
| 17, 18 | The new screen and Producto ([screen.md](screen.md)) | «Pantalla nueva» |
| 19 | Upkeep, simulated users, prompt trials ([maintenance.md](maintenance.md)) | with `settings.crew` |
| 20 | This closing | none |

## The MCP contract against `main`

`pnpm mcp-contract` compared with `main` (cd0b7c0f): nothing of `main` is missing. `main` has 64 tools and 193 error
codes; Plania 2 has 75 and 213. Added tools: `close_world`, `deliberate`, `list_behaviours`, `open_world`,
`propose_behaviour`, `record_clip`, `record_scenario_result`, `record_simulated_result`, `record_walk_replay`,
`repair_walk_step`, `write_scenario`. Added error codes: `BEHAVIOUR_NOT_APPROVED`, `BEHAVIOUR_NOT_FOUND`,
`CLAIM_FENCED`, `CLIP_INVALID`, `CLIP_NOT_PROOF`, `DELIBERATE_BELOW_ALWAYS`, `DELIBERATE_CAP`, `DELIBERATE_FORBIDDEN`,
`DELIBERATE_OPEN`, `SCENARIO_NOT_FOUND`, `SCENARIO_NOT_PROOF`, `SCENARIO_WRONG_VERSION`, `SIMULATED_USER_ONLY`,
`VERIFIER_ONLY`, `WALK_CLOSED`, `WALK_EMPTY`, `WALK_NOT_FOUND`, `WALK_STEP_INVALID`, `WORLD_OFF`,
`WORLD_UNAVAILABLE`. No existing tool gained an input field. `CLAIM_FENCED` is the only new code an old caller can
meet: a session whose lease was taken over is refused instead of writing over the new holder.

## Starting on a Plania 1 store

`test/fixtures/plania1-store.jsonl` is a commit log written by `main`'s code (cd0b7c0f): 32 commits, 95 rows, one
project of the test seed with an idea, an initiative and tickets in Backlog, Ready, In progress (claimed, with a note and a
comment), In review (with a result), Merged, Needs owner (an open question) and blocked, a standalone ticket, a pinned
decision, a doc, reported tokens, two runs, the owner's display name and a machine row.
`test/fixtures/plania1-store.state.json` holds its counts and keys.

`test/plania1-store.test.ts` writes that log into a `t_*` lobe and starts Plania 2's store on it. It proves: the store
opens without rewriting anything (same commits, same fingerprint, same dump, `verify` finds nothing); the only column
with a default that old rows lack is `tasks.fence`, read as 0; the new tables start empty; the old screen's routes
(projects, a project, a ticket, the inbox, the screen setting) answer; MCP reads (`get_resume`, `get_task`,
`list_tasks`, `get_memory`, `list_events`) see the old plan; MCP writes (`set_task`, `create_task`, `start`, `finish`)
work on it, the first claim gets fence 1, and the first 32 commits stay as they were.

What it cannot prove: the owner's own store is larger and older than the fixture; the fixture covers the shapes, not
every row an old version ever wrote.

To make it again, from a checkout of `main` with a test engine: copy `test/fixtures/plania1-store.gen.ts` into
`test/`, run it with `node --import tsx test/plania1-store.gen.ts`, move the two outputs into `test/fixtures/` of this
branch, and delete the copy. It writes only to its own `t_*` lobes and empties them.

Going back does not work: `main`'s code cannot open a log that Plania 2 has written to (it fails on the first
`domain_events` row; tried while building this). Hence the backup step in upgrading.md.

## Dead code removed, and what looks dead but stays

Removed, each with no caller left on this branch (the type-checks of the server and the screen stay clean):

| What | Why it was dead |
|---|---|
| `STAGE_OWNER`, `stageOwner` in `src/runner/stages.ts` | Only the wake table read them, and it went in step 5; the loop keeps its own stage owners in `src/runner/loop/model.ts` |
| `ui/src/components/arc/action-button/` (two files) | No file imports it; dead on `main` too |
| `ui/src/components/delegation/rutinas-tab.tsx` | No file imports it; dead on `main` too |
| `ui/src/components/plan/glide.tsx` | No file imports it; dead on `main` too |
| `ui/src/lib/legs.ts` | No file imports it; dead on `main` too |
| `ui/src/lib/use-task-patch.ts` | No file imports it; dead on `main` too |

Looks like Compañía-only or unused, and stays:

| What | Why it stays |
|---|---|
| Compañía's pages, routes and jobs | The old screen is the home until the owner turns on «Pantalla nueva», and the way back after |
| The ten role prompts in `kit/roles/`, the role runner | They do the work until `settings.crew` is on for a product |
| `src/mcp/po-checklist.ts`, `ui/src/components/dashboard/ceo-v2.tsx`, `ui/src/components/team/usage-card.tsx`, `ui/src/lib/coalesce.ts` | Only tests import them; removing them means removing tests, which is the owner's call |
| `ui/src/lib/cuando-pregunta.ts`, `ui/src/lib/turno-noche.ts` | The words of pages not built yet (asking and night have no page) |
| `src/runner/loop/sim.ts` | The loop's simulation, used by its tests |
| `wakeOf` and the wake column in `src/state/transitions.ts` | The transitions table and its test still read them |
| The routines methods of the screen's API client | The routes still exist |
| Every MCP tool, table and column | The contract, stored rows and the old screen depend on them |

## MCP tools nobody used during the build

The build ran from 2026-12-02 to 2026-12-03. The evidence is the live event log, read through `list_events`: 414
events in that window (ids 1127 to 1540; 299 in plania, 115 in devva-fleet), plus `list_heartbeat_runs` (none) and
`usage_summary` (nothing reported in weeks 48 and 49). Every agent write in the window came from Claude Code sessions;
no runner run happened.

What this evidence can show: that a write tool wrote, through the event types it writes.

What it cannot show:

- **Reads.** A read writes no event. A read tool with no evidence may be in daily use.
- **Tools that share an event type.** `open_pr` writes `task.updated` as `set_task` does; `propose` writes
  `thread.message` as `thread_post` does; `batch` writes its operations' events. Use of these cannot be told apart.
- **The roles' tools.** No runner run happened in the window, so a tool only the ten roles or the four functions call
  shows no use. That is a fact about the window, not about the tool.
- **Plania 2's own tools.** All eleven need a part the owner has not switched on; none could have been used.
- **Use before the window.** The log goes back to 2026-11-24; a tool used then is noted as "before the build".

"Who names it" is a search of `kit/roles/`, the rest of `kit/` (skills, function prompts, templates), the
functions' allow-lists (`kit/functions/functions.json`), the protocol text and the runner's code.

| Tool | Kind | Last evidence of use | Who names it in the kit |
|---|---|---|---|
| `add_decision` | write | 2026-12-03 06:05 (`decision.added`) | kit: skill grilling, skill handoff, skill preguntas-antes-de-construir; protocol text |
| `add_result` | write | 2026-12-03 12:41 (`result.added`; `finish` also records one) | roles: qa, seguridad, taller; functions: worker; kit: worker, skill codebase-facts, skill diagnosing-bugs, skill handoff…; protocol text |
| `answer` | write | 2026-12-02 17:31 (`question.answered`) | roles: product-owner; kit: draft, judge, rubric, planner…; protocol text; runner code |
| `answer_consulta` | write | none found | runner code |
| `answer_delegated` | write | none found | protocol text |
| `ask` | write | 2026-12-03 11:31 (`question.asked`) | roles: all ten; functions: planner, worker; kit: planner, worker, skill diagnosing-bugs, skill grilling…; protocol text; runner code |
| `assign` | write | none found | kit: skill handoff, skill triage; runner code |
| `attach_doc` | write | 2026-12-03 05:10 (`doc.put`) | roles: artist, copy, data, marketing, research, seguridad; kit: skill cited-research, skill codebase-facts, skill design-it-twice, skill grilling…; protocol text; runner code |
| `attach_frames` | write | none found | kit: skill design-it-twice; runner code |
| `audit` | read | none possible: a read leaves no event | functions: tender; kit: tender, README, skill app-walkthrough, skill cited-research…; protocol text; runner code |
| `batch` | write | none of its own: it writes its operations' events | protocol text; runner code |
| `check_in` | write | none found (no heartbeat run at all) | nobody |
| `claim` | write | 2026-12-03 12:49 (`claim.acquired`, `start` writes the same); `claim.workspace` 2026-12-02 20:35 | roles: qa, research, taller; functions: worker; kit: tender, verifier, worker, skill cited-research…; protocol text; runner code |
| `close_world` | write | none found (Plania 2, off) | functions: worker, verifier; kit: verifier, worker |
| `comment` | write | 2026-12-02 21:00 (`task.commented`) | functions: tender; kit: tender, skill codebase-facts, skill handoff, skill triage; runner code |
| `consume` | write | none found | kit: skill prototype |
| `create_company_project` | write | before the build: 2026-11-25 (`project.created`) | runner code |
| `create_task` | write | 2026-12-03 05:09 (`task.created`, `branch.registered`) | roles: seguridad; functions: planner, tender; kit: planner, tender, skill diagnosing-bugs, skill security-review…; runner code |
| `deliberate` | write | none found (Plania 2, off) | functions: planner; runner code |
| `deliver_marks` | write | none found | roles: artist; runner code |
| `deliver_stage` | write | none found | roles: product-owner; functions: planner; kit: planner; protocol text; runner code |
| `finish` | write | 2026-12-03 12:41 (`task.status` to In review with `claim.released`, 24 in the window) | roles: product-owner, qa, taller; functions: worker; kit: worker, README, skill cited-research, skill codebase-facts…; protocol text; runner code |
| `get_context` | read | none possible | protocol text |
| `get_digest` | read | none possible | roles: asistente; kit: skill triage; protocol text |
| `get_doc` | read | none possible | kit: skill cited-research, skill codebase-facts, skill design-it-twice, skill prototype…; runner code |
| `get_inbox` | read | none possible | kit: skill triage; runner code |
| `get_memory` | read | none possible | kit: skill cited-research, skill design-it-twice, skill grilling; protocol text; runner code |
| `get_next` | read | none possible | protocol text; runner code |
| `get_project` | read | none possible | roles: qa; kit: skill app-walkthrough, skill grilling, skill retro, skill tdd…; protocol text; runner code |
| `get_resume` | read | none possible | roles: asistente, product-owner; functions: tender; kit: tender, skill grilling, skill triage; protocol text; runner code |
| `get_running` | read | none possible | kit: skill triage; protocol text |
| `get_task` | read | called while closing (2026-12-03); a read leaves no event | roles: qa; functions: all four; kit: planner, tender, verifier, skill app-walkthrough…; protocol text; runner code |
| `handoff` | write | none found (no `claim.handoff` event in the whole log) | kit: kits, skill handoff, skill verify-before-done, minimo…; protocol text; runner code |
| `lease_resource` | write | none found | kit: skill app-walkthrough, skill prototype; protocol text |
| `list_agents` | read | none possible | kit: skill triage; runner code |
| `list_behaviours` | read | none possible (Plania 2, off) | functions: planner, worker, verifier; kit: verifier, worker; runner code |
| `list_events` | read | called while closing (2026-12-03); a read leaves no event | functions: tender; kit: tender, skill retro; runner code |
| `list_goals` | read | none possible | nobody |
| `list_heartbeat_runs` | read | called while closing (2026-12-03); a read leaves no event | nobody |
| `list_projects` | read | none possible | kit: skill triage; protocol text; runner code |
| `list_routine_runs` | read | none possible | runner code |
| `list_tasks` | read | none possible | functions: planner, tender; kit: planner, tender; runner code |
| `open_pr` | write | cannot be told apart: it writes `task.updated`, as `set_task` does | roles: taller; functions: worker; kit: worker, skill pr; protocol text; runner code |
| `open_world` | write | none found (Plania 2, off) | functions: worker, verifier; kit: verifier, worker; runner code |
| `propose` | write | cannot be told apart: its `thread.message` is `thread_post`'s | roles: asistente, data, product-owner; functions: planner; kit: planner, README, role, skill grilling…; protocol text; runner code |
| `propose_behaviour` | write | none found (Plania 2, off) | functions: planner; kit: planner |
| `propose_seat` | write | none found | protocol text; runner code |
| `record_clip` | write | none found (Plania 2, off) | functions: verifier; kit: verifier |
| `record_routine_run` | write | none found | runner code |
| `record_scenario_result` | write | none found (Plania 2, off) | functions: verifier; kit: verifier; runner code |
| `record_simulated_result` | write | none found (Plania 2, off) | runner code |
| `record_walk_replay` | write | none found (Plania 2, off) | functions: verifier; kit: verifier |
| `register_footprint` | write | before the build: 2026-11-25 (`footprint.declared`) | kit: skill app-walkthrough, skill prototype; protocol text; runner code |
| `release_footprint` | write | before the build: 2026-11-25 (`footprint.released`) | functions: tender; kit: tender, skill app-walkthrough, skill handoff, skill prototype; protocol text |
| `release_resource` | write | none found | nobody |
| `repair_walk_step` | write | none found (Plania 2, off) | functions: verifier; kit: verifier |
| `report_tokens` | write | none found (no reported tokens at all) | runner code |
| `request_connection` | write | none found | runner code |
| `reserve_sequence` | write | 2026-12-02 18:23 (`sequence.reserved`) | kit: skill pr; protocol text |
| `retire_decision` | write | none found | nobody |
| `search` | read | none possible | kit: skill cited-research, skill codebase-facts, skill diagnosing-bugs; runner code |
| `set_agent` | write | none found | nobody |
| `set_check` | write | 2026-12-02 20:09 (`check.set`) | kit: skill verify-before-done |
| `set_env` | write | none found | nobody |
| `set_goal` | write | before the build: 2026-11-25 (`goal.set`) | runner code |
| `set_metric` | write | none found | roles: data |
| `set_project` | write | 2026-12-02 19:28 (`project.updated`) | protocol text; runner code |
| `set_task` | write | 2026-12-03 12:49 (`task.updated`, `note`, `blocker.parsed`) | roles: product-owner, qa; functions: planner, tender; kit: planner, tender, skill cited-research, skill design-it-twice…; protocol text; runner code |
| `start` | write | 2026-12-03 12:49 (`claim.acquired`, `claim` writes the same) | roles: all ten; functions: planner, worker; kit: planner, worker, skill app-walkthrough, skill cited-research…; protocol text; runner code |
| `thread_post` | write | 2026-12-03 12:41 (`thread.message`, which `propose` also writes) | roles: all ten; kit: skill cited-research, skill codebase-facts, skill design-it-twice, skill handoff…; runner code |
| `thread_read` | read | none possible | roles: asistente, product-owner; kit: skill grilling, skill retro, skill triage; runner code |
| `usage_summary` | read | called while closing (2026-12-03); a read leaves no event | nobody |
| `waive_check` | write | before the build: 2026-11-25 (`check.waived`) | roles: taller; kit: skill verify-before-done; protocol text |
| `wake_agent` | write | none found | roles: asistente, product-owner; kit: skill triage; runner code |
| `write_scenario` | write | none found (Plania 2, off) | functions: verifier; kit: verifier |

Named by nobody (no role, skill, function, protocol line or runner code): `check_in`, `list_goals`,
`list_heartbeat_runs`, `release_resource`, `retire_decision`, `set_agent`, `set_env`, `usage_summary`. They are the
first to look at; whether to remove any is the owner's decision, and the contract test would have to be told.

## The baseline, side by side

`scripts/baseline.ts` (`readBaseline`) run on the same plan built twice, once by `main`'s code (cd0b7c0f) and once by
Plania 2's, with `scripts/measure-writes.ts --tickets 500`: four projects, 640 tickets, about 4 910 events, on this
Windows machine's devva test engine (port 2511), `t_*` lobes, no runner, no real `claude`.

| Number | `main` | Plania 2 |
|---|---|---|
| Accepted deliveries | 200 | 200 |
| Deliveries (total, sent back, open) | 390, 50, 140 | 390, 50, 140 |
| Sent back share | 0.13 | 0.13 |
| Runs (total, per accepted) | 0, 0 | 0, 0 (100 queued by the loop, none run) |
| Idea to delivery | none (no idea in the plan) | none |
| Owner's clicks per accepted | 0 (estimated) | 0 (estimated) |
| Reported tokens | 0 | 0 |
| Most runs at once | 0 | 0 |

The plan is the same, so the numbers are the same; what this shows is that the baseline reads both stores alike. The
numbers that matter, the owner's own Plania 1 store over a real month, were not taken: reading that store is the
owner's step (`pnpm baseline` against his store), never an agent's.

## MCP write latency with the loop on

Same machine, same engine, same plan as above, 40 samples of each write after the plan was built, wakes on as the
service has them (`PLANIA_EVENT_WAKES=1`).

The check: Plania 2 is "clearly slower" when a write's median is at least 1.5 times `main`'s and at least 5 ms more.

Before the fix, `writeTx` awaited a loop pass after every write that changes the plan:

| Write (p50 / p95 ms) | `main` | Plania 2, loop on, write waits | loop off | wakes off |
|---|---|---|---|---|
| `set_task` title | 38.5 / 47.2 | 376.7 / 479.3 | 38.5 / 51.0 | 38.2 / 58.9 |
| `set_task` note | 38.4 / 49.0 | 42.3 / 49.4 | 40.9 / 54.8 | 38.9 / 45.6 |
| `create_task` | 55.9 / 72.3 | 399.1 / 575.1 | 57.8 / 80.1 | 55.5 / 68.5 |
| `finish` | 142.8 / 182.5 | 849.1 / 1018.8 | 153.2 / 358.3 | 152.2 / 180.1 |

Ten, seven and six times slower: one loop pass reads the whole plan, about a third of a second on 640 tickets. A note
does not nudge the loop, so it was not slower. With the loop off or wakes off, Plania 2 is as fast as `main`.

Three changes, each small:

1. **A write does not wait for its pass** (`nudgeLoop` in `src/runner/loop/act.ts`, `writeTx` in `src/mcp/tx.ts`). A
   nudge while a pass is queued and not yet started joins that pass, which reads the plan when it starts; writes that
   come close together share one pass. The loop still runs after every plan-changing write. Tests keep the old order
   (`PLANIA_LOOP_WAIT=1`, set by `useTestEnv`); `loopSettled()` awaits the pending pass.
2. **A pass reads each table once** (`loadLoopState` in `src/runner/loop/state.ts`). It read the events, the tasks and
   the blocker rows again for every open ticket, and each read copied the whole table. It now reads the events it needs
   (eight types), all tasks and all blocker rows once, and looks each ticket up in memory.
3. **The pass starts 100 ms after the write** (`WRITE_PASS_DELAY_MS`, not in tests). Started at once, it ran on the
   same Node thread before the write's answer was sent, so the write still paid for it.

The loop's tests (`loop-on`, `loop-model`, `loop-shadow`, `loop-sim`) and the wake and heartbeat tests pass
unchanged after each.

| Write (p50 / p95 ms) | `main` (again) | 1 only | 1 and 2 | 1, 2 and 3, back to back | 1, 2 and 3, each write alone |
|---|---|---|---|---|---|
| `set_task` title | 37.9 / 47.1 | 90.6 / 402.7 | 72.9 / 91.8 | 69.6 / 81.4 | 41.8 / 47.4 |
| `set_task` note | 38.2 / 57.0 | 350.8 / 394.1 | 75.8 / 107.8 | 74.4 / 90.3 | 41.9 / 46.6 |
| `create_task` | 55.6 / 76.7 | 89.2 / 112.6 | 94.0 / 112.6 | 90.8 / 111.7 | 56.6 / 60.9 |
| `finish` | 138.3 / 178.7 | 782.7 / 907.9 | 220.3 / 270.9 | 208.7 / 300.4 | 143.8 / 163.1 |

"Back to back": the 160 timed writes follow each other with no pause, so each meets the pass the one before asked for
("1 and 2" is back to back too). "Each write alone": before each timed write the pending pass has ended
(`MEASURE_SETTLE=1`), as when writes come seconds apart, which is how agents write.

Where it stands: a write that comes alone is as fast as on `main` (within 10 %, under the check). Writes that come
back to back on a store this size are still 1.6 to 1.9 times slower, because the passes they ask for (one per 100 ms at
most) take the same thread; the check is not met there. Making a pass cheaper still (reading only what changed since
the last one) is the next step and was not done here. With the loop off, Plania 2 is as fast as `main` in both cases.

To measure again: `node --import tsx scripts/measure-writes.ts --tickets 500 --samples 40 --label <name>` with
`DEVVA_PORT` and `DEVVA_TOKEN_FILE` naming a test engine; `MEASURE_WAKES=1` turns wakes on for the timed writes,
`PLANIA_LOOP=on|off` picks the loop, `MEASURE_WAIT=1` makes writes wait for their pass as before, `MEASURE_SETTLE=1` lets the pending pass end before each
timed write. The script copies
into a checkout of `main` as it is (with `scripts/baseline.ts`) to take `main`'s numbers. It writes only to its own
`t_*` lobes and empties them at the end. Building the plan takes about four minutes.

## Not done

- Step 11, twins of outside services: dropped by the owner on 2026-12-03 (no twin for payments or for email sending).
- The owner's real Plania 1 numbers (above).
- `test/canary.test.ts` was not rerun after the loop replaced the wake table.
- No page of the new screen or of Producto has been looked at in a browser; El motor's Windows code path has never
  been compiled; no real container stop, real `claude` or real browser ran. The full list of known limits is in
  upgrading.md.
