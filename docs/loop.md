# The loop (PLA-I3-4, PLA-I3-5)

Plania 1 wakes agents from a **wake table**: `src/runner/events.ts` reads each event a write emits and, when a rule
matches, queues one run (`queueWake`, logged as `wake.queued`). A wake that is lost (a coalesced run, a crash between a
run's end and the wake after it, an event no rule reads) is lost for good; the watchdog (`src/jobs/turns.ts`) and the
cadence pick some of it up later.

Plania 2 replaces the table with **one loop**: from the plan as it is now, work out the runs that should exist, compare
them with the runs there are, and close the difference. Nothing is remembered between passes, so a lost event, a crash
or a restart costs one pass, not a run.

PLA-I3-4 built the loop and ran it **in shadow** beside the wake table. **PLA-I3-5 made it the default and removed the
wake table**: on `plania2` every wake that comes from the plan's state is queued by the loop (`src/runner/loop/act.ts`).
What it replaced, rule by rule, is in "What PLA-I3-5 removed, and what replaced it" below.

## The parts

| Part | Where | What |
|---|---|---|
| `desired(state)` | `src/runner/loop/model.ts` | The runs that should exist: one *want* per (agent, project, work key), each naming the rule (state condition) that wants it and the time since when |
| `diff(desired, runs)` | same | `missing`: a want no active run meets (the loop would queue it, nothing did). `extra`: a run queued with trigger `event` (by the wake table before PLA-I3-5; by the screen or a job now), still queued, that nothing wants |
| `checkInvariants(state, landings)` | same | The three invariants, below |
| `turnOf(state, ticket)` | same | Whose turn an open step is, from the facts (a run, the owner, another step), apart from `desired` |
| `loadLoopState(db, now)` | `src/runner/loop/state.ts` | The snapshot `desired` reads, from the store. Read-only |
| `loopPass(db, now)` | `src/runner/loop/act.ts` | One pass: read, compute, queue every missing want (PLA-I3-5) |
| `nudgeLoop`, `startLoopTimer` | same | When a pass runs besides admission: after a write, and every 60 s |
| `shadowPass(db, now)` | `src/runner/loop/shadow.ts` | One pass in shadow: read, compute, record each new difference as `loop.diff` |
| The simulation | `src/runner/loop/sim.ts`, `test/loop-sim.test.ts` | Seeded histories over an in-memory model: random writes, lost wakes, crashes |

A want is **met** by any active run (queued, starting, running) on its slot, whoever queued it. It is **answered** once
a run of that agent on that work, queued at or after the want's time, ended having had its turn: `ok`, `skipped`, or a
`fail`/`stopped` that was not a crash (`start_lost`, `worker_lost`, `orphaned`). A crashed run answers nothing, so the
want comes back on the next pass. That is how the loop gets past lost wakes and crashes without remembering anything.

## When a pass runs and what it writes (PLA-I3-5)

A pass runs:

- at **admission**, before it takes any run (`admit` in `src/runner/runner.ts`), so everything wanted is queued before
  the queue is read;
- on the loop's **timer**, every 60 s (`startLoopTimer`, started with `startAdmissionLoop`);
- after a **write** whose events change what is wanted (`nudgeLoop` from `writeTx`, the types in `LOOP_NUDGE_TYPES`),
  once it committed. Writers share one pending pass: a nudge while a pass is queued and not yet started joins it
  (it reads the plan when it starts, so it sees every write that joined), and a nudge while a pass is reading queues
  one more. The write does not wait for that pass, and the pass starts 100 ms later (`WRITE_PASS_DELAY_MS`), so the
  write's answer leaves first and the writes of that moment share it (PLA-I3-20): on a store of 640 tickets and
  4 900 events, awaiting a pass made `set_task`, `create_task` and `finish` six to ten times slower than on main
  ([plania-2.md](plania-2.md)). A pass reads the events, tasks and blocker rows once each (`loadLoopState`), not once
  per open ticket. Tests set `PLANIA_LOOP_WAIT=1` (`useTestEnv`), so their writes
  wait for the pass as the wake table's did; `loopSettled()` waits for every pass asked for so far;
- after a **run ends** (`finishRun`), in place of `wakePoIfWaiting`.

A step Plania makes in two writes, whose middle state must not be acted on, marks the first with `noNudge` on its
context (`Ctx` in `src/mcp/tx.ts`): a second failure freeing a ticket before moving it to Blocked, and Seguir releasing a
stopped run's ticket before waking its agent. The second write nudges the pass.

The last two are for speed only. The pass reads the state, not the event: a nudge that never comes (a write made
straight on the store, a crash after the commit) costs one timer or admission pass, not a run. Passes in one process
run one at a time; two at once in two processes are safe, since the queued run's slot is checked in its write.

For each missing want (at most 50 per pass), one write of the want's project holds:

- the queued run (`enqueueWake`: company and project switches, one active run per slot), trigger `event`, its reason
  the rule's words (`ticket ready`, `question answered`, `ci red`, the idea stage's words, `project resumed`...);
- the **`run.wanted`** domain event, with the run id, the rule, the agent and the want's time;
- a `wake.queued` row in the events log, `from_event: "loop"` and the rule, beside the ones other wakes write;
- for `po-scoped-code`, the hand-over of the ticket to Taller (`task.assigned`, PLA-211), which the wake table did;
- for `held-by-ended-run`, taking the hold off (In progress to Ready, `claim.released`), which the watchdog's heal did,
  so the new run can claim it.

The ticket is read again inside that write: a want worked out from a snapshot that moved since (claimed, moved on) is
skipped and worked out again next pass. A slot whose runs crashed twice since its want began (`CRASH_RETRIES`) is left
to the owner (the step reads as a run that could not start) instead of being queued every minute.

The loop **never ends a run**. Runs queued by anything else are requests it leaves alone: `wake_agent`, the screen's
buttons, the QA lane, the brief, consultas, retries of failed or held runs. They meet a want on their slot when there
is one, and are started like any other when there is none.

## `PLANIA_LOOP`

| Value | What happens |
|---|---|
| unset, empty, `on`, anything else | **The default.** Each pass queues what is missing, when wakes are on (`PLANIA_JOBS=1`, an install made by the first-start screen, or `PLANIA_EVENT_WAKES=1`: the switch the wake table had, so a dev instance with jobs off queues nothing nobody drains) |
| `shadow` | Each pass records the differences as `loop.diff` (below) and queues nothing. With the wake table gone **nothing queues the plan's wakes**: for diagnosis and tests only, never a setting to leave on |
| `off` | No pass at all: nothing read, nothing written, nothing queued. The same caveat: for tests and maintenance only |

An unknown value means `on`, so a typo never stops the work silently. A pass that fails is swallowed: it never fails
admission or the write that nudged it.

## `loop.diff`: where it goes and why

`loop.diff` rows go in the **events log** (the `events` table), one per difference, written by Plania (actor
`{agent: "plania", session_id: "loop"}`) in one write per pass, with no task id (the task key is kept):

```json
{"kind": "missing", "mode": "shadow", "source": "admission", "agent": "taller", "role": "taller", "task_key": "ZIG-12", "rule": "ready-taller", "since": "…"}
{"kind": "extra", "mode": "shadow", "source": "timer", "agent": "taller", "role": "taller", "task_key": "ZIG-9", "run_id": "…", "trigger": "event", "queued_at": "…"}
```

Why the events log and not a domain event (`src/store/domain-events.ts`):

- Domain events are the facts the loop *reads*. A record of what the loop itself thought is not a fact about the plan,
  and putting it among them would feed the loop its own output.
- What it is compared with, `wake.queued`, is already in the events log: both read side by side with `list_events`.
- Like `wake.queued` it is inserted straight into the write, so it never passes through the wake hook and no rule reads
  it. It adds no stored type to the domain-event list, no table and no column, so there is nothing to migrate.

A difference is recorded once while it lasts (the pass keeps the ones it recorded in memory) and again if it goes away
and comes back; a restart records the ones still there once more. At most 50 rows per pass.

## The invariants

| Invariant | As code |
|---|---|
| At most one writer per workspace | No two live (starting, running) work runs on the same ticket's worktree, or on the same agent's scratch folder of a project; and no two active runs on one (agent, project, work key) slot |
| Every open step is someone's turn | Every ticket in Ready, In progress, Blocked, Needs owner or In review has a turn (`turnOf`): a run on it, the owner (a delivery, a question, Needs owner, a person's step, a paused project, a plan not started, a step handed back, a run that already had its turn), or another step it waits on. Checked right after the loop acts: between a lost wake and the next pass a step may be nobody's, and that gap is what the loop closes |
| Nothing lands above its level | Every landing was the owner's, or Plania's automatic accept where the project's level allowed what it needed (level 0 nothing, 1 what the screen does not show, 2 everything). An agent never lands |

## The simulation

`runHistory(seed)` plays one history: two projects (a PO and a Taller each), a company Asistente, a few tickets, some
chained, then 120 random steps. Each step is one atomic write: the owner's (move to Ready, answer, accept, send back,
CI red, park a handed-back step, a level, a pause or resume, a message), Plania's automatic accept, admission (one live
writer per workspace), an agent run's (claim, deliver, ask, hand back, hand to Taller, fail), or a fault:

- a **lost wake**: the write lands, its wake does not (one write in five);
- a **crash in the middle of a write**: the write is worked out and never commits, then the process dies;
- a **crash between a run's end and its wake** (`finishRun` and `wakePoIfWaiting` are two writes): the end lands, the
  wake does not;
- a **process crash**: live runs end `fail` with stop reason `crash`; nothing in memory survives the restart.

The wake table queues as `events.ts` does; the loop ticks now and then. In `on` the loop queues what is missing and
ends queued runs nobody wants (stop reason `not_wanted`, which answers no want). Then the faults and the owner stop and
the history must converge within 200 rounds: no live run, nothing queued outside a paused project, `diff` empty, every
open step someone's turn. In `shadow` every tick must leave the world unchanged. In `off` (no loop) the same faults leave
steps nobody's: the test shows the checks catch them. The time is the step number; one seed always plays the same
history. `test/loop-sim.test.ts` runs 1,000 seeds in `on` and 1,000 in `shadow`, in about three seconds.

## Every wake rule and the state condition that replaces it

Rules of `src/runner/events.ts`, in the order of its header, then the ones its code adds. *Rule* is the `RuleId` in
`model.ts` that `loop.diff` names.

| # | Wake rule (event → who) | State condition that replaces it | Rule |
|---|---|---|---|
| 1 | Ticket moved to Ready → Taller, on it (Taller's own, or unowned code/bug/debt/ops; never `[PRUEBA]`) | A ticket is Ready and workable (no live lease, unblocked, its initiative not On hold, not a person's), not `[PRUEBA]`, its worker is Taller, its plan has started, and Taller has had no turn on it since it became workable | `ready-taller` |
| 2 | Ticket Ready owned by a PO, moved or created Ready → that PO (PLA-I30-6) | The same, its worker the PO that owns it | `ready-owner` |
| 3 | …and once the PO has run on it, a code/bug/debt ticket goes to Taller (PLA-211; the rule also reassigns it) | The same, the PO has a live or ok run on it and its work type is code/bug/debt: Taller is wanted. The loop hands the ticket to Taller in the write that queues Taller's run | `po-scoped-code` |
| 4 | Question answered → whoever asked it (not when the owner dismissed it, PLA-197) | A question is answered (not dismissed), its asker is a runner agent, and the asker has had no turn on that ticket since the answer | `answer-waiting` |
| 5 | `pr.reviewed` / `pr.ci_failed` → Taller, on the PR's ticket | A ticket is In review with a red CI or a review newer than Taller's last turn on it | `pr-feedback` |
| 6 | Idea stage moved → the stage's owner: research → Research, design → Artist, idea/planning → the PO (PLA-I60-4) | An open, unpromoted idea is in a stage with an owner, and that owner (the idea's PO for a PO stage) has had no turn on it since the stage was set. Stage idea only for an owner's idea its PO owns (see 17) | `idea-stage` |
| 7 | Project's runs resumed → its PO (a new project's first wake) | The project was resumed (the newest `project.runs_resumed`) and its PO has had no run in the project since, nor another want there (that run answers it: one PO run on resume, as before) | `project-resumed` |
| 7b | …and the Artist or Research who own a Ready owner's request there, once each (PLA-I49-6) | Rule 2: a Ready ticket an Artist or Research owns wants its owner | `ready-owner` |
| 8 | Question asked by a PO, not human-only → Asistente, on that ticket (PLA-I32-5) | A question is open, not human-only, asked by a PO, and Asistente has had no turn on that ticket since it was asked | `po-question` |
| 9 | Owner's message in the company thread → Asistente (PLA-I32-3) | The owner's newest company-thread message is newer than Asistente's last turn there. (A project-thread message makes a Ready PO ticket: rule 2) | `owner-message` |
| 10 | Ticket landed (Merged) → Taller, on the first Ready ticket it freed (PLA-15) | Rule 1 on every ticket it freed: a ticket's want starts when its last blocker began to hold (the oldest move of its newest run of In review, Merged, Released, Done), so a run that found it still blocked does not answer it, and the blocker moving on from Merged wants nothing new. **Difference, now behaviour:** a blocker In review holds by the blocker rule, so the step is queued then; the wake table waited for the landing and left the step to the watchdog. The order among several is admission's (questions, the owner's asks, priority, age), not the wake's | `ready-taller` |
| 11 | A runner run's lease expired (reaper) → Taller or the PO that owns it, on that ticket (PLA-16) | A ticket is In progress held by a runner run that is no longer live (it ended, or its lease lapsed), and that agent has had no turn on it since it was claimed: the loop takes the hold off and queues it in one write. A run that ended in `fail` or `stopped` holding it is left to `src/runner/failed.ts` (one retry, then the owner; a limit's stop is freed with a note and queued again when the limit opens). Once the reaper cleared the lease and it is Ready, rule 1 or 2 (an expired lease is newer than any hand-back, so not rule 12) | `held-by-ended-run` |
| 12 | A run moving its own ticket back to Ready wakes nobody (PLA-188) | Rules 1-3 skip a ticket whose newest change of hands (status move, claim, release, expiry) was a move or release to Ready by a run of its worker (it handed it back); it is the owner's turn (a card) | none |
| 13 | Initiative moved to Active → Taller, on its first Ready unblocked step (PLA-151) | Rule 1: a step's plan has started once its initiative is Active | `ready-taller` |
| 14 | Idea's `promoted_to` set after «Constrúyelo» → Taller, on the initiative's first step (PLA-164) | Rule 1: a step's plan has started once its initiative was built from an idea the owner said «Constrúyelo» to (and is not On hold) | `ready-taller` |
| 15 | Ticket created Ready: a standalone one given to Taller (PLA-103), a step of a started plan (PLA-151, PLA-164), or an unowned code ticket a PO run made (PLA-I82-35) → Taller | Rule 1, whoever created it: the state does not say how a ticket became Ready. **Difference, now behaviour:** an unowned Ready ticket of Taller work (code, bug, debt, ops) that someone other than a PO run created gets Taller too; the wake table left it to the watchdog | `ready-taller` |
| 16 | Run ended well → the PO's oldest other workable ticket, else a «Constrúyelo» idea still waiting (PLA-I54-4), else an owner's idea to shape that no run took (PLA-I54-1); code it scoped goes to Taller (`wakePoIfWaiting`, PLA-I40-6, PLA-211) | Rules 2, 3; `build-asked` (an open idea its PO owns, unpromoted, with a «Constrúyelo» newer than the PO's last turn on it); `idea-stage` on stage idea. Every ticket waiting, not only the oldest; a coalesced wake has nothing to lose | `ready-owner`, `po-scoped-code`, `build-asked`, `idea-stage` |
| 17 | Run ended well → Taller's oldest other workable ticket it owns (`wakeTallerIfWaiting`, PLA-104) | Rule 1 | `ready-taller` |
| 18 | A switch that is off queues nothing: the company's, a project's for all but Asistente | `desired` wants nothing under a switch that is off, with the same exception | (all) |
| 19 | One active run per (agent, project, work key); a second wake coalesces (PLA-I60-1) | One want per slot, the first rule that wants it naming it; a want is met by any active run on the slot | (all) |
| 20 | No wake rule: admission holds a worker (held code `scenarios`) and queues the verifier (PLA-I3-8, `src/world/admission.ts`) | A workable ticket of a project with the world on has an approved behaviour with no hidden scenario: the verifier (role qa) is wanted on it instead of its worker; once it ran without writing, it is the owner's turn. The loop does not queue this one (PLA-I3-5): admission does, with trigger `qa` | `scenarios-first` |

`test/loop-on.test.ts` has one test per row (rules 1-19) on a real throwaway store, with the wake table gone: one loop
pass queues the right run and nothing else, and admission starts a run the loop queued.

Not wake rules, and left as they are:

- `src/runner/failed.ts` sweeps runs that ended in `fail` holding their ticket. In the loop a non-crash fail is a turn
  had; the step becomes the owner's (a card), as `src/state/turn.ts` reads it.
- Wakes queued on purpose, not by the old table: the Morning brief's plan (`src/brief/plan.ts`), Asistente's job
  (`src/runner/asistente.ts`), the screen's buttons, the QA lane, El Probador, consultas, `wake_agent`. They call
  `enqueueWake`/`queueWake` (`src/runner/events.ts`), which stay.

## What PLA-I3-5 removed, and what replaced it

| Removed | What it did | Replaced by (rule) |
|---|---|---|
| `onWriteEvent` and `targetOf` in `src/runner/events.ts`, called from `writeTx`'s emit and from `reapExpiredLeases` | The event-to-wake table: rules 1-15 above | The rules of the table: `ready-taller`, `ready-owner`, `po-scoped-code`, `answer-waiting`, `pr-feedback`, `idea-stage`, `project-resumed`, `po-question`, `owner-message`, `held-by-ended-run`. `writeTx` only nudges a pass |
| `wakeReadyOwners` (rule 7b) | On resume, the Artist or Research owning a Ready owner's request | `ready-owner` |
| `freedBy`, `firstStepFor`, `builtByOwner`, `initiativeBuiltByOwner` (rules 10, 13, 14) | The first freed or first started step | `ready-taller` (every freed or started step) |
| `handToTaller`, `poRanOn` (rule 3) | Hand a PO's scoped code ticket to Taller | `po-scoped-code`, which hands over in the same write |
| `wakePoIfWaiting`, `wakeTallerIfWaiting` (rules 16, 17), called by `finishRun` | After a good run, the agent's next waiting ticket or idea | `ready-owner`, `ready-taller`, `po-scoped-code`, `build-asked`, `idea-stage`; `finishRun` runs a pass |
| `src/runner/stalled.ts` (`sweepStalledIdeas`, PLA-I60-4's stage sweep, from the heartbeat job) | One retry for an idea in a stage its owner had no run in | `idea-stage` (and `build-asked`) |
| The turn watchdog's wake heals (`healStep` from `src/jobs/turns.ts`) | Wake (and release) a step nobody's for two minutes | `ready-taller`, `ready-owner`, `held-by-ended-run`, `pr-feedback`. The watchdog still logs the gap (`turn.healed`, heal `loop`, never woke), asks for a failed deploy's fix (PLA-170), follows a merge seen on GitHub (PLA-198) and raises the owner's card. `healStep` stays for the screen's own button |

Kept, as the watchers of the world outside the plan: the GitHub poller (`src/jobs/github.ts`), deploy truth
(`src/jobs/deploy-truth.ts`), the lease reaper and leases job (`reapExpiredLeases`, `src/jobs/leases.ts`), stuck
sessions (`src/jobs/stuck.ts`), the machine (`src/jobs/machine/`), test copies (`src/jobs/copias.ts`).

## Fencing (PLA-I3-5)

A writer that lost its lease must not keep writing over the session that took the ticket. `tasks.fence` is a counter
bumped by every claim that gives the ticket to a new session; that claim's `claim.acquired` event records the value.
In `writeTx`, every event a write emits on a ticket under the writer's own actor is checked (`assertFence`): the write
is refused with **`CLAIM_FENCED`** (409, nothing written) when the ticket is held by another session's live lease, the
writer held it before (its newest `claim.acquired` there), never gave it up itself since (no release, no status move
of its own), and its fence is older than the ticket's. A session holding its live claim writes exactly as before; so
do the owner's screen, Plania's own writes, any session that never claimed the ticket, and one that let it go itself.
A row stored before the counter reads 0, and a claim recorded before it carries no number: the order of the claims
says the same.

## What shadow showed (PLA-I3-4)

Expected differences, by design, before anyone reads the numbers: rule 15's unowned tickets (`missing`), every freed
ticket after a landing instead of the first (`missing`), and wakes on a ticket that is not workable when the wake table
queued it (a move to Ready of a blocked ticket: `extra`). Anything else in `loop.diff` is a gap one of the two has, and
the input to PLA-I3-5.
