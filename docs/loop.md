# The loop (PLA-I83-5, PLA-I85-1; the fork's PLA-I3-4 and PLA-I3-5)

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

Plania 1 woke agents from a **wake table**: `src/runner/events.ts` read each event a write emitted and, when a rule
matched, queued one run (`queueWake`, logged as `wake.queued`). A wake that was lost (a coalesced run, a crash between a
run's end and the wake after it, an event no rule read) was lost for good; the watchdog (`src/jobs/turns.ts`) and the
cadence picked some of it up later.

Plania 2 replaces the table with **one loop**: from the plan as it is now, work out the runs that should exist, compare
them with the runs there are, and close the difference. Nothing is remembered between passes, so a lost event, a crash
or a restart costs one pass, not a run.

«Plania 2 · Cimientos» (PLA-I83-5) built the loop and ran it in shadow beside the table. «Plania 2 · El bucle manda»
(PLA-I85-1) made it the **only source of state-driven wakes**: the table is gone, and `PLANIA_LOOP` unset means `on`.
Explicit requests (the screen's «Que empiece ya», `wake_agent`, the QA lane, the Morning brief, consultas, retries)
still queue their run straight, through `enqueueWake`. The owner dropped the planned week of shadow before the switch
(2026-12-04); the decision is ADR 0013.

The model carries the fork's PR #20 rule changes already (a company-wide PO found by its capabilities, questions read
before tickets so an answer wins a slot an idea's stage also wants, a resumed project's PO not wanted a second time,
PR #20's blocker hold time and hand-back reading), so what shadow records is the loop that will be switched on, not
an older one.

## The parts

| Part | Where | What |
|---|---|---|
| `desired(state)` | `src/runner/loop/model.ts` | The runs that should exist: one *want* per (agent, project, work key), each naming the rule (state condition) that wants it and the time since when |
| `diff(desired, runs)` | same | `missing`: a want no active run meets (the loop would queue it, nothing did). `extra`: a run queued with trigger `event`, still queued, that nothing wants |
| `checkInvariants(state, landings)` | same | The three invariants, below |
| `turnOf(state, ticket)` | same | Whose turn an open step is, from the facts (a run, the owner, another step), apart from `desired` |
| `loadLoopState(db, now)` | `src/runner/loop/state.ts` | The snapshot `desired` reads, from Postgres: one read-only repeatable-read transaction, a fixed number of queries (about 15) whatever the plan's size, each bounded by status, a 14-day window or a set of ids |
| `loopPass(db, now)` | `src/runner/loop/act.ts` | One pass in `on`: read, compute, queue every missing want (below) |
| `shadowPass(db, now)` | `src/runner/loop/shadow.ts` | One pass in shadow: read, compute, record each new difference as `loop.diff` |
| The simulation | `src/runner/loop/sim.ts`, `test/loop-sim-pr.test.ts`, `test/loop-sim.test.ts` | Seeded histories over an in-memory world, played with production's `planPass` and admission core: random writes, lost nudges, crashes |

A want is **met** by any active run (queued, starting, running) on its slot, whoever queued it. It is **answered** once
a run of that agent on that work, queued at or after the want's time, ended having had its turn: `ok`, `skipped`, or a
`fail`/`stopped` that was not a crash (`start_lost`, `worker_lost`, `orphaned`). A crashed run answers nothing, so the
want comes back on the next pass. That is how the loop gets past lost wakes and crashes without remembering anything.

## `PLANIA_LOOP`

| Value | What happens |
|---|---|
| unset, `on`, anything else | The loop wakes agents: a pass at every admission, on a 60 s timer, after a write that changes what the plan wants, after a run ends and when another process's write commits. Each pass queues the runs that are missing. Nothing is queued while wakes are off (`PLANIA_JOBS=0` without `PLANIA_EVENT_WAKES=1`: dev servers and tests), the same switch the wake table had |
| `shadow` | Each pass records the differences as `loop.diff` and **queues nothing**. With the table gone nothing state-driven wakes: a diagnostic mode, not a way back |
| `off` | Nothing: no pass, no timer, nothing read or written. **Nothing state-driven wakes**; only explicit requests start runs |

The way back is reverting the PR, not a value of this variable (ADR 0013, and [upgrading.md](upgrading.md)). A pass that
fails is swallowed: it never fails admission or the write that nudged it. «Que empiece ya» (an admission for one run,
`admit(..., { only })`) runs no pass. A server started in `shadow` with wakes on logs that nothing state-driven wakes,
so a live env file left on `shadow` shows in the log.

## When a pass runs and what it writes (PLA-I85-1)

A pass runs:

- **at admission**, before it takes any run (`admit` in `src/runner/runner.ts`);
- **on its own timer**, every 60 s (`startLoopTimer`, from `startAdmissionLoop`). This is the floor: whatever else is
  lost, a want is queued within one tick;
- **after a write** whose `writeTx` emitted a type the wants read (`LOOP_NUDGE_TYPES`: task, question, idea, PR, thread
  and project-switch events; a note or a comment nudges nothing). `nudgeLoop` starts it once the writes pause for
  `WRITE_PASS_DELAY_MS` (100 ms), and never later than `WRITE_PASS_MAX_WAIT_MS` (1 s) after the first of them: the
  write answers first, every write until then shares the one pending pass, and a burst of writes gets one pass after
  it (or one a second while it lasts) instead of one beside each write;
- **after a run ends** (`finishRun`), so the next want of that slot is queued at once;

The nudges are only for speed. The pass reads the state, not the event that nudged it, so a dropped nudge or
notification costs at most one timer tick, never a run (`test/loop-on.test.ts`, `test/loop-notify.test.ts`).

Per missing want, one transaction under `writeTx`'s global advisory lock (`WRITE_LOCK`):

1. the ticket is read again, and the want dropped if a write since the read already met it;
2. **`held-by-ended-run`** releases the hold an ended run left (In progress → Ready, `claim.released` by
   `{agent: "plania", session_id: "loop"}`), as the watchdog's heal did (PLA-167), so the woken run can claim it;
3. **`po-scoped-code`** hands the ticket to Taller (`task.assigned`), as PLA-211's rule did. A step the PO's run
   still holds, or left waiting on the owner, is handed over when the run ends instead (PLA-334,
   `handPoCodeToTaller`): typed code with a scope and Done when, or with changed files in its copy (then with the
   copy's branch). A product owner's work run cannot edit the app's files, commit, push or open a PR (deny group
   `producto`);
4. `enqueueWake` queues the run, trigger `event`, its reason from `reasonOf` (the switches and the one active run per
   slot are checked there);
5. the `run.wanted` domain event;
6. a `wake.queued` row in the events log with `from_event: "loop"`, the `rule`, the `source` (`admission`, `timer`,
   `write`, `run.ended`, `notify`) and the `run_id`.

At most 50 runs a pass; the rest are still missing on the next one. A slot whose runs crashed twice since its want began
(`CRASH_RETRIES`) is left to the owner: the step's card says the run could not start. These rows do not go through
`writeTx`, whose `emit` would fence and nudge; the loop's own writes must do neither.

The loop **never ends a run**. A run something else queued meets a want on its slot, and a run nothing wants is still
started (in shadow it is recorded as `extra`).

### A seat that keeps ending without moving its step (PLA-I99-7)

Each claim moves a step's status time, so a run that ended holding its step never answered the `held-by-ended-run` want
that follows it (it was queued before the claim). A seat whose runs kept ending that way was woken again without limit:
22 runs on one step in 55 minutes, none of which moved it. The count that stops it:

- When a run ends `ok` and its session still holds its ticket In progress, `finishRun` records one
  `turn.ended_holding` event on the ticket (`recordHeldTurn`, `src/runner/held-turns.ts`): the seat, the run, its
  closing lines, and `moved`. A run moved its step when it left a result or a question of its own on it, or a commit
  on its branch made since it started. Anything else is a **no-progress turn**. Failed and stopped runs are not
  counted here: `src/runner/failed.ts` owns those.
- `noProgressOf` counts the no-progress turns one seat had in a row since the step last changed. The loop's snapshot
  carries it as `LTask.noProgress`. After `NO_PROGRESS_TURNS` (2), `desired()` wants no run of that seat on the step,
  by any rule: not while the ended run still holds it, and not once its lease lapsed and the reaper set it Ready.
- The step is then the owner's. `turnOf` in `model.ts` says `owner: no_progress`; the screen's turn
  (`src/state/turn.ts`) says `nobody: no_progress` with no heal, and the watchdog raises its card at once, quoting the
  last run's closing lines once: «… tomó «…» dos veces seguidas y terminó sin moverlo. Lo último que dijo: «…»».
- The count starts again when the step changes: a question on it is answered; it moves to a status other than Ready,
  In progress or Needs owner; anyone other than Plania's own jobs and runs writes on it (the owner on screen, a
  person's own session); or a run of that seat ends holding it and did move it. A run's own claims and notes, the
  loop's release, a lapsed lease and the watchdog's card are not changes. After a change the seat is woken once, and
  has two turns again.
- A step that stalls again after the owner answered its card gets a new card, which opens with «Otra vez»: the
  watchdog's one-card-per-window rule holds only while the last card is unanswered, and its own card is never refused
  as a repeat of an answered question (`ask`'s `again`). Before, the second card was refused
  (`QUESTION_ALREADY_ANSWERED`) and the step stayed Ready with nobody's turn.

**In tests**, `test/helpers.ts` sets `PLANIA_LOOP_WAIT=1`: the write awaits its pass, so a test that writes and then reads
the queue sees what the loop queued. `loopSettled()` waits for a pending pass; call it in `beforeEach` and `after`
before deleting rows. A test that deletes a run gives that turn back (the loop wants it again); end a run instead (status
`ok`) when the test means "it had its turn".

## Heavy work and lanes (PLA-I99-8)

The machine has one heavy-work queue: `heavySlots` slots (one per 3 GB above 4 GB, so one on an 8 GB machine;
`PLANIA_HEAVY_SLOTS` overrides it), kept as folders under `<worktrees>/.plania-heavy/slots` (`src/runner/heavy.ts`).
Everything heavy waits there for a slot:

- a builder run's own `npm`, `npx`, `pnpm` and `yarn` test, type-check and build commands (the wrapper on its `PATH`,
  `src/runner/heavy-shim.mjs`);
- the verification lane (PLA-I108-8, `src/runner/verification-lane.ts`): one verification at a time, and a slot **per
  command**, released between two commands, so a builder's look or a photo pass never waits behind a whole list;
- the verify list inside `finish` (only with `verify_on_finish: true`), the QA lane's checks and the close's
  (`inHeavyLane`, `src/runner/verify.ts`), after the one in-process lane that keeps two lists from running together;
- a photo pass, from its copies' start to its last picture (`src/captures/probador.ts`), taken after its wait for QA
  so the two never hold each other; its card says it waits.

The time a run's own command waits for a slot is noted by the wrapper in `slots/waits/<run id>/` and the run's limit
timer adds it, like the time inside `finish` (PLA-I99-6): waiting for the machine never ends a run.

Build lanes follow the machine: unless the owner set the project's caps by hand in Motores, a project runs
`min(velocidad.carriles, heavySlots)` work runs at once (`lanesOf`, `src/runner/admission.ts`), so a one-slot machine
builds one step at a time instead of two steps each waiting for the other's build.

## After a resume (PLA-I92-5)

Guided test 7: «Reanudar» queued nine wakes at once (eight PO «question answered» on old initiatives, Research on an old
idea), the owner's request a minute later waited 26 minutes behind them, and the old idea went on to a 26-minute early
skeleton. `settleResume` (in `model.ts`) now reads the project's last `project.runs_paused` (`pausedAt`) beside its last
resume:

- A want whose `since` is older than the pause is **stale**. It is queued with `not_before` = resume +
  `RESUME_GRACE_MS` (2 min) and trigger `event`.
- The owner's own request (his «Constrúyelo», or the PO's first turn on a request or idea he made on screen, origin
  `owner`) is queued with trigger `owner`; admission orders owner runs before event runs, so it goes first. The screen's
  Pedir, «Constrúyelo» and Reenviar queue their wake with trigger `owner` too.
- Stale notices (`answer-waiting`, `po-question`, `idea-stage`, `build-asked`) are collapsed to one per seat per
  initiative (a ticket's parent, else the key): the newest is kept, and once a run of that seat on that initiative was
  queued since the resume the rest are answered.
- An idea made before the pause that the owner has not written on since (`ideaUntouchedSince`) is not walked to its next
  stage, and `deliver_stage` starts no early skeleton for it.
- Ticket work (a Ready step, a red CI, a hold an ended run left) is delayed, never dropped: a Ready step must stay
  someone's turn.

## What PLA-I85-1 removed, and what replaced it

| Removed | Replaced by |
|---|---|
| The wake table in `src/runner/events.ts` (`onWriteEvent` and its rules, `wakePoIfWaiting`, `wakeTallerIfWaiting`, `freedBy`, `handToTaller`): about 400 lines | The loop's wants (table below). `events.ts` keeps `enqueueWake`, `eventWakesEnabled` and the helpers explicit requests use |
| `src/runner/stalled.ts`, the sweep that re-woke an idea's stage owner when nothing moved it | `idea-stage` and `build-asked`, every pass |
| The turn watchdog's wake (`src/jobs/turns.ts`) | The loop queues the step; the watchdog only logs `turn.healed` with `heal: "loop"`, `woke: false`, `skipped: "the loop queues it"`, and the owner's card says «Plania lo intentó» when the step is still stuck. One exception (PLA-350): a Ready step no run was queued for since it became Ready and that the loop wants a run on is queued by the watchdog after its two minutes (`heal: "wake"`, `woke: true`, the run's id and rule), once. It goes through the loop's own write (`queueStepNow` in `src/runner/loop/act.ts`: the loop's seat, rule and hand-over; `wake.queued` says `source: "watchdog"`), and a want of a Ready rule is skipped while another seat's run is queued on the step, so a step never has two queued runs whichever asks first. A step the loop wants nothing on (a test ticket, one it gave up on) is not queued |
| The early skeleton's run (`src/mcp/stage-docs.ts`) | Not a want of the loop: Plania queues it once when the plan arrives. A start of it that fails for a cause on the machine is queued again by `afterStartFailure` (`src/runner/start-retry.ts`) within a step's limits (three retries, 5 s, 20 s, 60 s; event `esqueleto.reintento`), while the idea is open and not yet an initiative. When they run out the idea's read carries `skeleton_failed` and its sheet says why (PLA-350) |
| The wake after a failed run's release (`src/runner/failed.ts`), after a project's resume (`src/api/company-runs.ts`), after the Morning brief's actions (`src/brief/actions.ts`) and after a stage move (`src/runner/stages.ts`) | The writes stay; the loop reads the state they leave. `failed.ts` and the screen's «Seguir» mark their first write `noNudge` so a two-write step starts one pass |

## `loop.diff`: where it goes and why

`loop.diff` rows go in the **events log** (the `events` table), one per difference, written by Plania (actor
`{agent: "plania", session_id: "loop"}`) in one multi-row insert per pass under `writeTx`'s global advisory lock
(`WRITE_LOCK`, so event ids still commit in order across projects, as `list_events` promises), with no task id (the
task key is kept):

```json
{"kind": "missing", "mode": "shadow", "source": "admission", "agent": "taller", "role": "taller", "task_key": "ZIG-12", "rule": "ready-taller", "since": "…"}
{"kind": "extra", "mode": "shadow", "source": "timer", "agent": "taller", "role": "taller", "task_key": "ZIG-9", "run_id": "…", "trigger": "event", "queued_at": "…"}
```

Why the events log and not a domain event (`src/store/domain-events.ts`):

- Domain events are the facts the loop *reads*. A record of what the loop itself thought is not a fact about the plan,
  and putting it among them would feed the loop its own output.
- What it is compared with, `wake.queued`, is already in the events log: both read side by side with `list_events`.
- It is inserted straight, not through `writeTx` (whose `emit` fences and nudges the loop), so it neither fences nor
  starts another pass, and no want reads it. It adds no domain-event type, no table and no column, so there is nothing to migrate.
- It is not activity: the screen's feeds and activity bars, Compañía's «last activity», `get_resume`'s recent list and
  readiness's quiet check leave it out (`src/state/activity.ts`). Turning shadow on changes nothing the owner sees.

A difference is recorded once while it lasts (the pass keeps the ones it recorded in memory) and again if it goes away
and comes back; a restart records the ones still there once more. At most 50 rows per pass.

## The invariants

| Invariant | As code |
|---|---|
| At most one writer per workspace | No two live (starting, running) work runs on the same ticket's worktree, or on the same agent's scratch folder of a project; and no two active runs on one (agent, project, work key) slot |
| Every open step is someone's turn | Every ticket in Ready, In progress, Blocked, Needs owner or In review has a turn (`turnOf`): a run on it, the owner (a delivery, a question, Needs owner, a person's step, a paused project, a plan not started, a step handed back, a step its seat stalled on twice in a row, a run that already had its turn), or another step it waits on. Checked right after the loop acts: between a lost wake and the next pass a step may be nobody's, and that gap is what the loop closes |
| Nothing lands above its level | Every landing was the owner's, or Plania's automatic accept where the project's level allowed what it needed (level 0 nothing, 1 what the screen does not show, 2 everything). An agent never lands |

## The simulation

`runHistory(seed)` plays one history: two projects (a PO and a Taller each), a company Asistente, a few tickets, some
chained, then 120 random steps, `STEP_MS` (15 s) apart. Each step is one atomic write: the owner's (move to Ready, a
request of his own, answer, accept, send back, CI red, park a handed-back step, a level, a pause or resume, a message),
Plania's automatic accept, admission, an agent run's (claim, deliver, ask, hand back, hand to Taller, fail), or a fault:

- a **lost nudge**: the write lands, the loop pass it asks for does not (one write in five);
- a **crash in the middle of a write**: the write is worked out and never commits, then the process dies;
- a **crash between a run's end and its pass** (`finishRun` and its nudge): the end lands, the pass does not;
- a **process crash**: live runs end `fail` with stop reason `crash`; nothing in memory survives the restart;
- **a run claims and ends without moving** (PLA-I99-7): a Taller run ends `ok` and leaves its step held, nothing done
  (one hold in four). A run that takes over such a hold claims it again, which moves the step's status time as in
  production, so only the count of no-progress turns stops the next wake. A third such turn in a row by one seat is
  the violation `no_progress_bounded`; the owner may answer a stalled step's card, which starts the count again.
  `runHistory(seed, { countless: true })` hides the count from the loop: the test uses it to show the check catches a
  seat woken a third time.

PLA-I98-9: the simulation plays **production's decisions**, not copies. A pass queues what `planPass` (`model.ts`, the
function `loopPass` runs) says, with its trigger and `not_before`; a pass runs after a nudging write, after a run ends,
at admission and on the timer, as in production. Admission is `admission.ts`'s pure core, the pieces `admit` in
`runner.ts` runs: `admissionOrder` (not before `not_before`; questions, then the owner's own requests, then priority,
then age; round-robin over projects), `ceilingFull`, `capHold`, `countersFrom` and `bump`, `lockKeysOf`, and
preflight's verdict (`agentHold`: a paused project's run ends skipped). A pause stops the project's live runs as
`setProjectPaused` does. Its own oldest-first admission and its model of Plania 1's wake table are gone: they ignored
the owner trigger and `not_before`, which is how the PLA-I92-5 resume bug got past it.

Beside the invariants, admission is checked against PLA-I92-5's rule (`owner_first`): a resume's leftover never starts
within `RESUME_GRACE_MS` of the resume, nor ahead of the owner's own request in its project. In `on` the faults and the
owner then stop and the history must converge within 200 rounds: no live or queued run, nothing left for a pass to
queue, every open step someone's turn (a slot that crashed out, `CRASH_RETRIES`, is the owner's card, as the turn
watchdog gives it). In `shadow` every pass must leave the world unchanged. In `off` (no loop) the same faults leave
steps nobody's: the test shows the checks catch them. One seed always plays the same history.

| File | Seeds | When |
|---|---|---|
| `test/loop-sim-pr.test.ts` | 200 in `on`, about one second | every pull request (`test/critical.txt`) |
| `test/loop-sim.test.ts` | 1,000 in `on`, 1,000 in `shadow` and 1,000 without the no-progress count, about eight seconds | the full suite |

`PLANIA_SIM_SEEDS=<n>` plays seeds 1..n instead (`PLANIA_SIM_SEEDS=1000` on the PR file is the full run);
`PLANIA_SIM_SEED=<n>` replays one seed. A failure lists the seeds that failed, their first violations and the command
that replays each.

## Every wake rule and the state condition that replaces it

Rules of `src/runner/events.ts`, in the order of its header, then the ones its code adds. *Rule* is the `RuleId` in
`model.ts` that `loop.diff` names.

| # | Wake rule (event → who) | State condition that replaces it | Rule |
|---|---|---|---|
| 1 | Ticket moved to Ready → Taller, on it (Taller's own, or unowned code/bug/debt/ops; never `[PRUEBA]`) | A ticket is Ready and workable (no live lease, unblocked, its initiative not On hold, not a person's), not `[PRUEBA]`, its worker is Taller, its plan has started, and Taller has had no turn on it since it became workable | `ready-taller` |
| 2 | Ticket Ready owned by a PO, moved or created Ready → that PO (PLA-I30-6) | The same, its worker the PO that owns it | `ready-owner` |
| 3 | …and once the PO has run on it, a code/bug/debt ticket goes to Taller (PLA-211; the rule also reassigns it) | The same, the PO has a live or ok run on it and its work type is code/bug/debt: Taller is wanted, and the pass that queues it hands the ticket to Taller (`task.assigned`) | `po-scoped-code` |
| 4 | Question answered → whoever asked it (not when the owner dismissed it, PLA-197) | A question is answered (not dismissed), its asker is a runner agent, and the asker has had no turn on that ticket since the answer | `answer-waiting` |
| 5 | `pr.reviewed` / `pr.ci_failed` → Taller, on the PR's ticket | A ticket is In review with a red CI or a review newer than Taller's last turn on it | `pr-feedback` |
| 6 | Idea stage moved → the stage's owner: research → Research, design → Artist, idea/planning → the PO (PLA-I60-4) | An open, unpromoted idea is in a stage with an owner, and that owner (the idea's PO for a PO stage) has had no turn on it since the stage was set. Stage idea only for an owner's idea its PO owns (see 17) | `idea-stage` |
| 7 | Project's runs resumed → its PO (a new project's first wake) | The project was resumed (the newest `project.runs_resumed`) and its PO has had no run in the project since | `project-resumed` |
| 7b | …and the Artist or Research who own a Ready owner's request there, once each (PLA-I49-6) | Rule 2: a Ready ticket an Artist or Research owns wants its owner | `ready-owner` |
| 8 | Question asked by a PO, not human-only → Asistente, on that ticket (PLA-I32-5) | A question is open, not human-only, asked by a PO, and Asistente has had no turn on that ticket since it was asked | `po-question` |
| 9 | Owner's message in the company thread → Asistente (PLA-I32-3) | The owner's newest company-thread message is newer than Asistente's last turn there. (A project-thread message makes a Ready PO ticket: rule 2) | `owner-message` |
| 10 | Ticket landed (Merged, Released or Done, once) → Taller, on the first Ready ticket it freed (PLA-15); a chain step the landing moved from Backlog to Ready wakes as a move to Ready (PLA-54) | Rule 1 on every ticket it freed: a ticket's want starts when its last blocker landed, so a run that found it still blocked does not answer it. The order among several is admission's (questions, the owner's asks, priority, age), not the wake's | `ready-taller` |
| 11 | A runner run's lease expired (reaper) → Taller or the PO that owns it, on that ticket (PLA-16) | A ticket is In progress held by a runner run that is no longer live (it ended, or its lease lapsed), and that agent has had no turn on it since it was claimed; the pass that queues it releases the hold first (In progress → Ready) | `held-by-ended-run` |
| 12 | A run moving its own ticket back to Ready wakes nobody (PLA-188) | Rules 1-3 skip a ticket whose newest move to Ready was a run of its worker (it handed it back); it is the owner's turn (a card) | none |
| 13 | Initiative moved to Active → Taller, on its first Ready unblocked step (PLA-151) | Rule 1: a step's plan has started once its initiative is Active | `ready-taller` |
| 14 | Idea's `promoted_to` set after «Constrúyelo» → Taller, on the initiative's first step (PLA-164) | Rule 1: a step's plan has started once its initiative was built from an idea the owner said «Constrúyelo» to (and is not On hold) | `ready-taller` |
| 15 | Ticket created Ready: a standalone one given to Taller (PLA-103), a step of a started plan (PLA-151, PLA-164), or an unowned code ticket a PO run made (PLA-I82-35) → Taller | Rule 1, whoever created it: the state does not say how a ticket became Ready. **Difference:** an unowned Ready ticket of Taller work that someone other than a PO run created is wanted too; the wake table left it to the watchdog | `ready-taller` |
| 16 | Run ended well → the PO's oldest other workable ticket, else a «Constrúyelo» idea still waiting (PLA-I54-4), else an owner's idea to shape that no run took (PLA-I54-1); code it scoped goes to Taller (`wakePoIfWaiting`, PLA-I40-6, PLA-211) | Rules 2, 3; `build-asked` (an open idea its PO owns, unpromoted, with a «Constrúyelo» newer than the PO's last turn on it); `idea-stage` on stage idea. Every ticket waiting, not only the oldest; a coalesced wake has nothing to lose | `ready-owner`, `po-scoped-code`, `build-asked`, `idea-stage` |
| 17 | Run ended well → Taller's oldest other workable ticket it owns (`wakeTallerIfWaiting`, PLA-104) | Rule 1 | `ready-taller` |
| 18 | A switch that is off queues nothing: the company's, a project's for all but Asistente | `desired` wants nothing under a switch that is off, with the same exception | (all) |
| 19 | One active run per (agent, project, work key); a second wake coalesces (PLA-I60-1) | One want per slot, the first rule that wants it naming it; a want is met by any active run on the slot | (all) |

Not wake rules:

- `src/runner/failed.ts` sweeps runs that ended in `fail` holding their ticket. In the loop a non-crash fail is a turn
  had; the step becomes the owner's (a card), as `src/state/turn.ts` reads it.
- `src/jobs/turns.ts`, the watchdog, heals steps that are nobody's. Rules 1, 2, 5 and 11 are its state conditions; since
  PLA-I85-1 it leaves those to the loop and only logs them (`heal: "loop"`).
- Wakes queued by jobs, not by `events.ts`: the Morning brief's plan (`src/brief/plan.ts`) and Asistente's job
  (`src/runner/asistente.ts`). Their runs are not trigger `event`, so `diff` never calls them extra.

## Reading `loop.diff` (`PLANIA_LOOP=shadow`)

Shadow is a diagnostic: with the table gone, a server in shadow wakes nothing state-driven, so use it on a copy, not on
the live service. Read it with MCP:

```
list_events {project: "all", types: ["loop"]}           # "loop" matches loop.diff by prefix
list_events {project: "all", types: ["loop"], since: <the last id you read>}
```

Page with `since` (the highest `id` already read).

| Field | Meaning |
|---|---|
| `kind` | `missing`: a want no active run meets (in `on` the loop would queue it). `extra`: a run queued with trigger `event`, still queued, that nothing wants |
| `mode`, `source` | `shadow`; `admission` (the pass before an admission) or `timer` (the 60 s pass) |
| `agent`, `role` | The runner seat (slug) and its role |
| `task_key` | The ticket or idea, or null for a general run (a project resumed, the owner's message) |
| `rule`, `since` | `missing` only: the `RuleId` that wants the run (table above) and since when it is wanted |
| `run_id`, `trigger`, `queued_at` | `extra` only: the queued run nothing wants |

A difference is logged once while it lasts, again when it comes back, and once more after a restart, so a count of rows
is a count of appearances, not of passes.

**What the shadow week would have shown.** The owner dropped it (2026-12-04), so no `loop.diff` from the live plan was
read before the switch. What was compared instead, against the wake table's tests on `main`: every rule of the table
above has a `loop-on` test (`test/loop-on.test.ts`; the scenarios-first cases went with El mundo in PLA-I93), and every test of the old table that still describes a
wake was ported to the loop's wording (`test/i31-events.test.ts` and the others the PR lists). The differences found,
all by design:

- rule 15's unowned Ready tickets are wanted (the table left them to the watchdog);
- every ticket a landing freed is wanted, not only the first;
- a move to Ready of a ticket that is not workable (blocked, its initiative not started) wakes nobody;
- a run a request queued (`wake_agent`, «Que empiece ya») meets the want on its slot, so the loop does not queue a
  second one beside it.

**What a pass costs** (measured on the MacBook, `pnpm exec tsx scripts/loop-measure.ts`, a `plania_test_*` copy seeded
at twice the live plan: 12 projects, 3,900 tasks with 600 open tickets, 84,000 events, 6,000 runs, 300 questions; 3
warm-ups, 30 passes; 2026-12-04):

| | p50 | p95 | max |
|---|---|---|---|
| First build | 194 ms | 259 ms | 285 ms |
| With `events_type_created_at_idx` (migration 0085) | 99 ms | 115 ms | 117 ms |
| And two quadratic loops in `loadLoopState` made linear | 43 ms | 51 ms | 60 ms |

17 queries a pass (begin and commit included), whatever the number of tickets. Of the last 43 ms, about 27 are the
statements, 15 are building the state in memory, and under 2 are the model (`desired` and `diff`). Before the index,
the reads by event type across every project (`project.runs_resumed`, `pedido.construir`, the owner's company
`thread.message`) each scanned the whole events table (about 17 ms each); with it each takes under 0.5 ms. The script
prints the split and the slowest statements, so a later regression shows where it is. With the loop on, a pass also runs
after a nudging write and after a run ends; writes that come together share one pass.

**What a write costs with the loop on** (PLA-I85-1): see «Write latency» below.

## Write latency (PLA-I85-1)

Measured on the MacBook (`scripts/measure-writes.ts`, the checkout's `plania_test_*` database: 4 projects, 400 tickets
in every state, 40 samples per tool through the MCP server), wakes on as on the service, writes back to back, three
interleaved rounds of `main` (Cimientos, `beb02524`) and this branch with `PLANIA_LOOP=on`, 2026-12-04. Medians of the
three rounds, in ms:

| Tool | `main` p50 / p95 | loop on p50 / p95 | p50 |
|---|---|---|---|
| `set_task` (title) | 2.1 / 3.6 | 2.1 / 6.2 | 1.00×, +0.0 |
| `set_task` (note) | 2.0 / 2.5 | 2.0 / 4.7 | 1.00×, +0.0 |
| `create_task` | 3.1 / 5.6 | 3.2 / 7.4 | 1.03×, +0.1 |
| `finish` | 17.1 / 29.7 | 17.4 / 30.7 | 1.02×, +0.3 |

The owner's bar (at most 1.2 times `main` or 2 ms more) holds at p50. The p95 is up to 2.6 ms higher: the one pass a
second that a long burst still gets runs on the same Node thread as the writes. The first build started a pass 100 ms
after the first write of a burst, whatever came next, and writes then took about twice as long, even each started on an
idle server (`MEASURE_SETTLE=1`: p50 `set_task` 5.7 ms, `finish` 44 ms, against 3.0 and 27.5 on `main` in the same
session). Waiting for the writes to pause
(`WRITE_PASS_DELAY_MS`) with a cap (`WRITE_PASS_MAX_WAIT_MS`) took that away. The same writes with `PLANIA_LOOP=off`
cost what `main`'s do.

```
MEASURE_WAKES=1 PLANIA_LOOP=on node --import tsx scripts/measure-writes.ts --label loop   # this checkout
MEASURE_WAKES=1 node --import tsx scripts/measure-writes.ts --label main                  # a main checkout, the file copied in
```

`MEASURE_SETTLE=1` starts each write on an idle server and `MEASURE_GAP=<ms>` idles longer first; `MEASURE_WAIT=1` makes
each write await its pass, as tests do. Numbers move a lot with what else the Mac runs: interleave the two sides and
take several rounds.

### One branch per initiative (PLA-I99-10, ADR 0022)

With `settings.velocidad.una_rama` on (the default since PLA-I99-12, for a project with a repository on GitHub), the first builder step of an initiative that
admission takes puts the initiative on one branch, once, inside admission's transaction (`decideOneBranch`,
`src/runner/one-branch.ts`): the initiative's branch is set and registered, and one `initiative.one_branch` event is
written on it. An initiative any of whose steps already recorded a branch, a pull request or a workspace branch of its
own stays in the old shape. From then on:

- every step of it works in `<root>/<project>/<INITIATIVE KEY>` on that branch (`placeOf`), starting where the step
  before it ended; the folder, its modules and its build caches are kept between steps, and no step is stacked or cut
  from the skeleton (the skeleton's idea branch already is the initiative's);
- the run's lock keys are that folder and branch, so admission holds a second step of the initiative while one runs
  (`held_code` `lock`) and lanes go to other initiatives and standalone tickets. The loop's `one_writer` invariant
  counts writers per initiative folder (`LTask.workspace`); the simulation plays the first three tickets of one project
  as such an initiative, and with per-step locks (`stepLocks`) the check finds two writers;
- a step waiting on a sibling counts it once it is delivered (In review), whatever `apilar` says (`blockers.ts`).

### Steps built side by side (PLA-I108-12, ADR 0024)

With `settings.velocidad.pasos_a_la_vez` on (the default), a builder's step of an initiative on one branch that does
not depend on a sibling being built gets a folder and a branch of its own, so both are built at once
(`decideStepPlace`, `src/runner/parallel-steps.ts`, in admission's transaction):

- the folder is `<root>/<project>/<INITIATIVE KEY>--<STEP KEY>` and the branch `<initiative branch>--<step key>`, cut
  from the initiative's branch as it stands; the run's lock keys are that folder and branch, so siblings do not hold
  each other. The place is kept until the step delivers (`step.place` event on the step);
- it needs room for more than one builder (`builderRoom`: the lanes, the seat's cap, the company's ceiling), the
  initiative's pull request (a delivered step) and nobody's unfinished work in the initiative's folder. With one lane
  every step is built in the initiative's folder, as before;
- a step that takes the initiative's folder waits (`held_code` `lock`) while a sibling has unfinished work in a folder
  of its own, so the initiative's branch never moves under a live builder;
- `finish` joins the step onto the initiative's branch (`joinAtFinish`, `src/runner/integrate-step.ts`): the branch
  moves forward, or gets a merge commit (first parent the branch's tip), and is pushed; one delivery per initiative at
  a time. A clash is refused in that same `finish` (`STEP_NOT_INTEGRATED`, with the files) and the builder merges the
  initiative's branch into its own and delivers again. The delivery recorded is the joined commit, so the verification
  lane's quick checks run on it, and the step's range (`step.commits`) runs from the tip its join found to the joined
  commit (`step.integrated`);
- the `one_writer` invariant counts such a step per step; the simulation plays the same decision and also checks that
  no builder is in the initiative's folder while a sibling is built in its own (`serialSteps` plays the rule off).

## The verification lane (PLA-I108-8)

Delivering takes seconds. The order of a code delivery is now:

1. `finish` runs its fast checks (open Done-when items, a clash with the base, secrets, migration numbers, the
   muestra, the owner's own «revisiones»), records the delivery (In review) and answers with
   `verification: {state, commit}`. The next step of the chain starts.
2. The heartbeat's `sweepVerifications` (and a kick right after the `finish` call) runs the delivery's list in the
   lane's own folder, `<worktrees>/<project>/_verificacion`, checked out clean at exactly the delivered commit. The
   builder's worktree is never used: the next step may already be writing in it.
3. The result is stored once per project, commit and scope (table `verifications`, migration 0103) and read with
   `verificationOf(db, projectId, commit, { scope?, commands? })`: `none | queued | running | pass | fail | error`.
   The QA lane waits for it and reuses it (`finishVerifyAt`), a redelivery of the same commit runs nothing, the
   delivery's card stays hidden while it is queued or running (`verificationGate`) and the merge refuses
   (`landingRefusal`, `CHECKS_NOT_PASSED`): nothing lands on a commit that has not passed.
4. **Latest wins**: a newer commit of the same branch replaces a run still queued; the older commit reads the newer
   one's result.
5. **GitHub**: when the repository's workflows (`.github/workflows/*.yml`) run every command of the list (the same
   command text, install steps aside), a green run on that commit is the result: the local run is skipped, or stopped
   before its next command. While GitHub is still running on the commit a queued run waits up to ten minutes for it.
6. **A failing check** sends the step back (In review → Ready) with a note that names the check, its command and its
   last lines (`verify.failed`, `lane: true`). The builder's session is resumed: nothing failed in its run and QA did
   not send it back.
7. **The machine's failures** (no repository, no checkout, a failed install, a vanished folder) retry 2, 10 and 30
   minutes later (`verification.retry`), then end as `error` with their reason; the card then says so.
8. **A restart**: a row left `running` by an earlier server goes back to `queued` at the next sweep.

`settings.qa.verify_on_finish: true` keeps the list inside `finish`, exactly as before; `false` asks nothing at
`finish` and leaves the list to the QA lane.

PLA-I108-9: the install is skipped when the lockfile did not change since the folder's last install (a mark inside
`node_modules`, `src/runner/install-skip.ts`), in this lane, the QA lane and the close; a new lane folder borrows the
project checkout's `node_modules` as a clone instead of installing. A step of an initiative on one branch runs the
quick part of the list (`step_command`, `src/runner/delivery-list.ts`); the whole list and the build run once, at the
close.

## The close of an initiative (PLA-I99-3)

The close is not a want: it starts no agent run (PLA-I99-4 adds the one QA run it queues), so the loop does not model
it. The heartbeat's `sweepCloses` (`src/runner/close.ts`) runs it once per delivery of an initiative's last step:

- **Due** when every step of an open initiative (On hold excluded, Won't do steps ignored) is In review or landed, at
  least one is not published yet, the project has close work (a verify entry marked `close`, or a photo set), and no
  close ended (`close.passed`, `close.failed`, `close.error`) after the last time any step moved into In review.
- **Where**: a working copy of the initiative's integration branch, else of the branch of the step delivered last.
- **What**: the `close` entries in the heavy lane, then every page of the photo set on a `_cierre` copy of the app's
  database; one result on the initiative. PLA-I108-9: on an initiative built on one branch the close runs the **whole
  list and the build** once, on the final commit (its steps ran only the quick part), stores that result for the
  commit (scope `full`) and reuses it when it is already there.
- **Failing entry**: the step whose commits touched the files the failing lines name (a tie or none: the step delivered
  last) goes back to Ready with the output, and nobody is asked. Its next delivery makes the close due again.
- **Machine failure**: `close.retry` (hidden from the history), tried again 2, 10 and 30 minutes later
  (`LANE_RETRY_MS`), then `close.error` on the initiative. No card, nothing on a step.
- **The owner**: the module review (`src/api/module-review.ts`) asks only once `closeCleared` says the close passed
  after the last delivery, or that the project has no close.

### The landing of an initiative on one branch (PLA-I99-12, ADR 0022)

Not a want either: no agent run lands anything. The heartbeat's `sweepLandings` (`src/api/landing.ts`) reads each open
initiative that carries the one-branch marker and decides with `landingDecision`, a pure function:

- **Waits** while a step is not accepted at its last commit, the close has not passed after the last delivery, the pull
  request is unknown, or its checks are red or running.
- **Asks** the owner's one module review (por_modulo) before anything merges; an open review waits, «Se ve bien» lands,
  any other answer leaves it with the product owner. A review older than a later delivery is withdrawn.
- **Lands** the pull request: by the owner's review, or by Plania on the accepts already given where every step is
  reviewed by itself (never while runs are paused unless the owner accepted every step). One merge, one `pr.merged` on
  the initiative, every step to Merged.
- **A clash with the start branch** sends back the newest delivered step only, once (`landing.conflict`).

The simulation plays it for its one-branch initiative: a step is accepted without landing, and the initiative lands each
step as it was accepted. With `landUnaccepted` (land on deliveries alone) the `level` invariant finds steps landed above
their project's level.

## What a builder sees while it builds (PLA-I105, ADR 0023)

A builder's run on a project with capture settings has two things a run did not have before: the `look` tool and a
browser held to this machine.

| Moment | What happens | Where |
|---|---|---|
| The run edits a screen | `look {key, views}` starts the app from the run's own worktree with a copy database `<db>_mira_<session>`, in a heavy slot, and answers one still per view and size | `src/captures/look.ts` |
| The run looks again | The running copy is reused; stills of uncommitted edits are marked `dirty` | the same |
| The run proves a visual item | `add_result` kind `visual` with the stills' links ticks it; any other result leaves it open | `src/mcp/visual-proof.ts` |
| `look` cannot start | `LOOK_FAILED` names the step, a `look.failed` event is written; the run goes on to `finish` | `src/captures/look.ts` |
| `finish` with visual items open | They wait for photos (`checks.waiting_photos_at`); the step reaches In review | `src/mcp/agent-surface.ts` |
| The photo pass ends | Clean: the waiting items are ticked by its stills. Sent back: they are open again | `src/captures/probador.ts` |
| The run ends, or 20 idle minutes pass | The copy's process, port footprint and database are removed | `endLooks`, `sweepLooks` |
| The server starts | Copies left by a server that died are removed | `reapLooks`, `scripts/dev.ts` |

No wake rule changes: a look is work inside a run, not a run. A waiting item is never a reason to wake a seat or to
hold the owner's Aceptar.

