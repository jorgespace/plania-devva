# El turno de noche (PLA-I3-14)

At night, approved changes run as long missions against their hidden scenarios, inside a weekly share of the plan
the owner sets. Nothing is published at night and nothing of an always-ask kind lands. A mission that fails lands
nothing and leaves one card. Why it is built this way: [ADR 0015](adr/0015-night-missions-are-a-code-cycle-inside-a-share.md).

## The setting

`settings.night`, per project, owner-only (an agent's `set_project` gets `INVALID_FILTER`, like `world` and `crew`),
in Ajustes › Avanzado, «Turno de noche»:

| Field | Values | Default | What it does |
|---|---|---|---|
| `share_pct` | 0..100 | 0 | The share of the plan's seven-day window this project's night missions may use each week. 0 is no night work: nothing changes for a project that never set it. |
| `from_hour`, `to_hour` | 0..23 | 23, 7 | The night, on the screen's clock (`PLANIA_TZ`, UTC when unset). A night that crosses midnight wraps; equal hours are a night of no hours. |
| `attempts` | 1..10 | 3 | A mission's budget of attempts. |
| `plan_tokens` | 10 000..50 000 000 | 2 000 000 | A mission's budget of plan used: input and output tokens of all its runs. |

A mission copies `attempts` and `plan_tokens` when it is made; changing them later applies to new missions.

## A mission

A record of its own (`night_missions`, `src/db/schema.ts`): the ticket, its budget, its attempts, its state and why it
ended.

- **Which tickets.** A code ticket (work type code, bug or debt), Ready and free (no live lease, every blocker landed),
  in a project with the world on, with at least one behaviour the owner approved, a hidden scenario for each, and at
  least one not proven yet. At night, in a project with a share, each such ticket gets a waiting mission. A ticket
  with a failed mission gets no new one until the owner acts on the card.
- **States.** `waiting` (made, not started) → `working` (its worker run) → `verifying` (its verifier run) → back to
  `working` for the next attempt, or `passed` (every approved behaviour has a proof), `failed` (the budget ended or it
  cannot go on) or `stopped` (at a boundary).
- **Why it ended** (`end_reason`): `proven`; failed with `attempts`, `plan`, `no_seat` (no Taller or verifier seat),
  `world_off`, `no_behaviours`; stopped with `day`, `share`, `window`, `unknown` (the plan's use cannot be read),
  `held` (the runner did not start its run), `owner`, `moved_on` (the ticket went In review, landed or closed
  meanwhile). A mission stopped for `day`, `share`, `window`, `unknown` or `held` is picked again on a later night;
  `owner` and `moved_on` are final.

### The cycle

Orchestrated in code (`src/runner/night/missions.ts`), not by a prompt, with the runs and seats that exist. Every run
is queued through `insertRun` and started by admission like any other run (its plan check, its locks, its engine); the
night code starts no process.

1. **Work.** A worker run: the project's Taller seat, or the worker function on the four functions.
2. **Verify.** A verifier run that never saw the build: the verifier function, or the QA seat on the ten roles. It is
   a different run from every worker run, and a verifier run holding the ticket would be refused every verifier write
   (`VERIFIER_ONLY`, `built_by_this_run`). It runs each hidden scenario on the old and the new version and records the
   results with `record_scenario_result`.
3. **Judge.** The mission reads the behaviours as a worker may (`listBehaviours` without the hidden part): every
   approved behaviour proven is `passed`; otherwise the attempt is `failing`, with the behaviours not proven yet.
4. **Restart clean.** The next attempt is a new worker run. Every mission run's reason starts with
   `[night mission]`, and the runner never resumes such a run's earlier Claude session, even when the folder and the
   session match (`isMissionRun` in `src/runner/runner.ts`). The new worker is told only the ticket (its prompt), the
   behaviours (the world's block every worker run gets) and which of them the verifier left failing, in the owner's
   words. Never a scenario's steps, its check, or the verifier's notes.
5. **Repeat** until every approved behaviour has a passing proof or the budget ends: `attempts` reached, or the plan
   its runs used at or over `plan_tokens`.
6. **Deliver.** On `passed`, one more fresh worker run opens the pull request if there is none and finishes the ticket
   (In review). From there the delivery is the levels' or the owner's: Plania's server lands it only under «Solo si
   falla» with its landing check (`src/asking/`), which refuses payments, deleting data, sign-in and releases. The
   mission never lands, merges or publishes anything.

While a mission is working or verifying a ticket, the loop wants nothing for it (`inMission`, `src/runner/loop/`) and
the failed-run sweep leaves it alone (`src/runner/failed.ts`): the mission queues every run the ticket gets. A worker
run's claim is left as the run left it; an ended run's lease is free to claim, so the next attempt's run takes it.

## The scheduler

`nightTick` (`src/runner/night/index.ts`), from the heartbeat, every minute. It reads nothing more while no project
has a share above 0.

- **Order: value per plan used.** Value = the ticket's priority (P0 8, P1 4, P2 2, P3 or none 1) × 1.5 when it is the
  owner's own request (origin owner): above every ticket of its priority, below the priority above, the order
  `get_next` uses. Plan used = one attempt as similar runs cost it: the median plan used (input + output tokens) of
  the worker runs (role taller) plus the median of the verifier runs (role qa) of the work lane (never a sketch round's
  runs or the owner's questions) that ended with known usage on a ticket in the last 30 days in the project, else across the company, else 200 000 tokens per run. Score = value ÷ (that
  estimate in millions of tokens); ties go to the older mission.
- **One mission at a time**, company-wide (`NIGHT_PARALLEL`).
- **The week's share.** Read from `planReadings` (`src/runner/limits.ts`). The plan's week is the seven days before
  the last reading's seven-day reset, else Monday 00:00. One point of the seven-day window is worth the week's plan used
  by all runs (`weekUsage`) ÷ `seven_day_pct`. Night used = the plan used by this project's mission runs started this
  week, in points (night tokens × `seven_day_pct` ÷ week tokens). No night tokens yet is 0; night tokens with no
  reading, or a reading at 0, is unknown, and unknown starts nothing.
- **The window.** `planView` over the last reading with the company's guard (`plan_guard_pct`, default 70%), with the
  screen's override ignored: a stopped or unknown window starts nothing at night, whatever the switch says.
- **Stops.** Between any two runs of a mission is a boundary. Past the night's hours, at the share, at the window's
  limit or on the owner's stop, the mission stops there: nothing new starts, and a running run is never killed; it
  ends on its own and the next one is not queued. Admission still applies its own plan check to every run.
- **Plan left over.** After the night's tick, `peopleTick` may start one simulated user's walk, only when this
  scheduler's readings say the project has plan left over: night, share and window not at their stop, and no mission
  that could still run (`planLeftOver`, `src/runner/night/people.ts`). Walks count in the project's night share
  ([maintenance.md](maintenance.md)).

## Nothing is published at night

- The night code imports nothing that releases, deploys, merges or lands (`test/night-shift.test.ts` reads its
  imports), and writes only its own records and the runs it queues.
- Every mission run is told not to merge, release, deploy or publish, and none of its seats has a tool that does (no
  agent tool lands or releases; the worker function's allow-list has none).
- A passed change reaches the start branch only through the existing paths: the owner's Aceptar, or «Solo si falla»
  under its landing check, which never lands a payments, deleting-data, sign-in or release change. No agent lands or
  releases, at night or by day.
- The test walks every night path (scheduler, start, each step, delivery, failure and its card, every stop, the
  owner's routes) and finds no release, deploy, merge or accept event, no level landing, no ticket Merged or Released,
  and no git merge, push or tag.

## A failed mission

It lands nothing, leaves its branch and every record (runs, results, attempts) as they are, and raises exactly one
card: a question only the owner answers, in plain Spanish, saying how many times it was tried, why it stopped, which
behaviours still fail (his words), that nothing went in, and what he can do (make what he asked clearer, try it in the
test copy, or leave it for the day). The ticket waits in Needs owner. The mission keeps the question's id; running the
failed path again raises nothing, and a card the night already asked on the ticket since the mission ended is adopted
rather than asked twice.

## The owner's routes

Cookie only, under `/api/projects` (src/api/night.ts); the words are in `ui/src/lib/turno-noche.ts`. No page uses them
yet.

| Route | What |
|---|---|
| `GET /api/projects/:slug/night` | The setting, whether it is night now, the week's share used, the window, the attempt estimate, every mission with its attempts, and tonight's order |
| `POST /api/projects/:slug/night/missions/:id/stop` | The owner stops a mission at its next boundary (final) |

## What the machine needs

The night shift runs on the owner's machine, so the machine must be up and able to run all night. Plania changes none
of this itself; the owner sets it once.

- **Kept awake.** Sleep stops every run. On Windows: Settings › System › Power › «When plugged in, put my device to
  sleep after»: Never (or `powercfg /change standby-timeout-ac 0` in an administrator terminal), and keep it plugged
  in. On macOS: System Settings › Battery › Options › «Prevent automatic sleeping on power adapter when the display is
  off», or `caffeinate -s` while it runs. A closed laptop lid sleeps unless the lid action is set to do nothing.
- **Windows updates moved to the day.** Settings › Windows Update › Advanced options › Active hours: set them to cover
  the night hours of `settings.night` (Windows does not restart for updates inside active hours), or pause updates for
  the weeks night work matters. An update restart at night ends the night's run.
- **Docker starting by itself after a reboot.** The devva engine is a container, and the store is Plania's only
  store. Docker Desktop › Settings › General › «Start Docker Desktop when you sign in to your computer», and Windows
  signing in by itself after a restart (or the engine run as a service), with the engine container on
  `restart: unless-stopped` (deploy/devva/). El motor, when used, must start too.
- **Plania itself** runs as the service that starts at sign-in (README "Running locally as a service").

### When the machine sleeps or restarts mid-mission

A mission's state is in the store, never only in memory. On the next start:

- A run that was live is found by the runner as any run is: reattached if its process still runs, otherwise ended by
  the orphan sweep. Either way it ends, and the next tick takes the mission's next step from the record.
- If it is still night and the share and the window allow it, the mission goes on from where it was (the verification
  after a build, or the next attempt). If the night is over, it stops at that boundary (`day`) and picks up the next
  night. A run admission did not start (`skipped`) stops the mission (`held`) and it picks up the next night.
- If the ticket moved on meanwhile (In review, landed, closed), the mission stops (`moved_on`). If it can no longer go
  on (the world turned off, no seat), it fails cleanly: one card, nothing landed.

## Tests

`test/night-shift.test.ts`, against a throwaway store with the runner's fake engine (a fake Claude process behind the
spawn seam), fake git and the clock read from the test: the setting; the scheduler's order; check 1 (a failed
verification restarts with a new worker run that does not resume the earlier session, though one is there, told only
what still fails; it stops when every behaviour passes, and when attempts or plan run out); check 2 (the share, the
window with the override on, and the day each stop it: nothing new starts and a running mission stops at its next
boundary, and it resumes the next night); check 3 (one card, however often the failed path runs; nothing landed; the
branch and the records kept); check 4 (no night path publishes, and the night code imports nothing that does). The
verifier's results are written into the store as the verifier tool writes them; the tool itself is covered by
`test/world.test.ts`.
