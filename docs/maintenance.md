# Mantenimiento y usuarios simulados (PLA-I3-19)

Three pieces of upkeep, each off or inert until someone switches it on, and none of them lands, releases or publishes
anything:

- **The tender on a schedule**: refresh twins, keep documents true, and propose tidy-ups as ordinary changes.
- **Simulated users**: goals in the owner's words that walk the product's test copy on nights with plan left over. The
  share that reach their goal is a number on each part of the Producto map.
- **Prompt trials**: one change to `kit/` at a time, run against a replay set of real misses, proven only at 10 of 10
  with the change and at most 4 of 10 without. A person merges.

Why it is built this way: [ADR 0020](adr/0020-upkeep-proposes-and-counts-it-never-lands-or-judges.md).

## The tender on a schedule

The tender is the fourth function ([functions.md](functions.md)). Before this step it ran only when another seat's
cadence wake was redirected to it, with a free prompt. Now it has a schedule of its own:

- **The schedule is the tender seat's cadence**: `heartbeat_minutes` on `tender-<slug>` (1 to 1440, `set_agent` or the
  team page). The seat is made with none, so nothing changes until it is set.
- **Off unless the project is on the four functions** (`settings.crew` = `functions`) and its runs are not paused. A
  tender seat left behind by a switch back to the ten roles starts nothing, cadence or not.
- The heartbeat hands a due tender seat to `wakeTender` (`src/runner/tender/index.ts`) instead of the generic wake. The
  cadence is taken in one serialized write, the same rule as every seat's.

### Its three jobs

Each job is a small piece of code (`src/runner/tender/jobs.ts`) that decides what the pass does and what the run is
asked. None is a free prompt.

| Job | What decides it | What happens |
|---|---|---|
| Refresh twins | The twin directory (`src/sketches/twins.ts`): `twinsOf(project)` lists the project's twins, `refresh(twin)` refreshes one | Done in code, never by the run. Twins are not built (step 11 was dropped), so the directory lists none: the job does nothing and says so («No twins listed: nothing to refresh.») |
| Keep documents true | A document of the plan (the `docs` records, not the runner's prompt docs) that names a card that does not exist or was dropped (Won't do); a Markdown file of the product's repo, read at its start branch with git, that names a file (in backticks or as a relative link) the repo no longer has | Each finding becomes one item of the run's work list: propose the correction as a ticket. At most 3 per pass |
| Propose tidy-ups | An area (`tasks.areas`) with 3 or more bug tickets created in the last 30 days and no open debt ticket of its own | Each one becomes one item: propose one tidy-up there that changes no behaviour. At most 2 per pass |

An item whose ticket is already open (the same title) is not asked again. Titles are in the owner's language, with no
card key.

Each job's outcome is recorded as a routine run of the seat (`list_routine_runs`, routines `tender.twins`,
`tender.docs` and `tender.tidy`, status `ok` or `skipped`), so the history says what each pass decided and why nothing
ran. A run is queued only when there is something to propose: one tender run (`insertRun`, trigger `cadence`, no ticket)
whose reason starts with `[tender]` and lists the items with the exact titles to use.

### A tidy-up is an ordinary change

The run proposes each item with `create_task` (now on the tender's allow-list): work type debt, status Backlog, origin
discovered. The ticket carries no mark of its own, and nothing in the server treats it differently:

- It reaches Ready only by the owner or the planner, like any proposal.
- With the world on, the owner's approved behaviours hold it: its worker run is held for the hidden scenarios and the
  verifier is queued (`worldHolds`), and no agent moves it to In review without a proven scenario for each behaviour
  (`SCENARIO_NOT_PROOF`).
- The tender is never the verifier: `callerOf` counts only verifier runs, so every verifier write of a tender run is
  `VERIFIER_ONLY`. Its allow-list has no tool that builds, opens a pull request, finishes, claims, judges or lands, and
  no agent tool lands or releases anyway.
- It lands only on the owner's Aceptar or under a level he switched on, as every change.

`test/maintenance.test.ts` proves it end to end: the tender's run creates the ticket, the owner approves a behaviour,
the build is held and the verifier queued, the tender is refused `write_scenario`, `record_scenario_result`, In review
(`NOT_OWNER` while a worker holds it, `SCENARIO_NOT_PROOF` with a passing result of its own) and `finish`, and only a
verifier run proves it.

## Simulated users

A simulated user is a small record (`simulated_users`): a goal in the owner's plain words, the part of the product it
belongs to (an initiative or a ticket with no initiative, or a goal: the parts of the Producto map) and the steps it may
take, one plain line each. The owner writes them; no agent does and no MCP tool can.

| Route (cookie only) | What |
|---|---|
| `GET /api/projects/:slug/simulated-users` | Every simulated user, its part, goal, steps, state and last walk |
| `POST /api/projects/:slug/simulated-users` | `{part_id, goal, steps}`: a new one. `INVALID_BODY` (goal 1-300 characters, 1-12 steps of up to 200), `NO_PART` (not a part of the project's map), `TOO_MANY` (50 active per project) |
| `POST /api/projects/:slug/simulated-users/:id/retire` | It walks no more and leaves the count |

No page uses them yet: the map shows their number on each tile.

### When one may start

From the heartbeat, after the night's own tick, `peopleTick` (`src/runner/night/people.ts`). It starts a walk only
when the night scheduler reports plan left over for the project (`planLeftOver`):

1. The project has a night share (`settings.night.share_pct` above 0). No share: nothing, ever.
2. It is night by the project's hours, its weekly share is not used up, and the window is neither at its limit nor
   unknown: `nightStop`, the same reading missions use, with the screen's override ignored.
3. No mission could still use the plan: none active anywhere (missions run one at a time, company-wide) and none
   waiting or resumable that could start now.

Then, one walk at a time company-wide: the project's active simulated user that walked least recently, and not in the
last 12 hours (one walk a night). The test copy must answer at a loopback address: Máquinas' «inicio» copy, the app
from the branch where accepted work lands. No copy answering, or one that is not local, and nothing starts: a walk
never reaches production.

The plan a walk uses counts against the project's night share (`nightBudget` adds the project's walks to its night
work).

### The walk

One run on the verifier's seat (the verifier function on the four functions, the QA seat on the ten roles), with work
key `simuser:<id>`, no ticket, trigger `event`. Its reason starts with `[simulated user]` and says only the goal, the
steps it may take, the copy's address, and how to report.

- **Tool-limited.** Of Plania's tools it is offered `record_simulated_result` only, on either crew; every other one is
  named disallowed. It runs read-only like every QA run.
- **Clean.** It never resumes a session.
- **Never a judge.** `callerOf` never counts a `simuser:` run as the verifier, though it runs on the verifier's seat:
  its verifier writes are `VERIFIER_ONLY`.

`record_simulated_result {project, reached, note?}` is accepted only from the live run Plania started for that
simulated user, by its own run token (`SIMULATED_USER_ONLY` for anyone else, an ended walk included). One result per
run; a second call replaces it. The event `simulated_user.walked` carries the user's id and the outcome only.

### The number on the tile

Per part: of its active simulated users with a walk, how many reached their goal in their latest one
(`peopleByPart`, `src/world/simulated.ts`). The Producto map (`productMap`) puts it on the part as `people`
`{reached, total}`, and the tile shows it in words (`TileView.people`, `ui/src/lib/producto-words.ts`): «7 de 10
personas lo logran», «7 of 10 people make it». No walk yet: nothing is shown.

A simulated user's result never counts as proof of a behaviour and never changes a tile's colour: the colour is the
behaviours' scenario results alone, as before. A part with simulated users but no approved behaviour is not on the map
yet, so its number shows once the part is.

## Prompt trials

A runner the owner or a session starts, never a job that runs by itself:

```bash
pnpm kit-trial --change <ref> [--base <ref>] [--case <id>]... [--model <m>] [--max-turns <n>]
```

1. **One change at a time.** The change is the diff between `--base` (default `HEAD`) and `--change` in this repo. It
   must touch exactly one file, under `kit/`. Two kit files, any file outside `kit/`, or none: refused (exit 2).
2. **Two kits.** In the system temp folder, «without» is `kit/` at the base, «with» is the same plus the one changed
   file. The repo's `kit/` is never written.
3. **The cases.** Those of the replay set whose `kit_file` is the changed file (or the ones `--case` names). Each runs
   ten times with the change and ten times without, through the engine: a fresh `claude -p` in an empty folder with the
   case's kit file appended as its role prompt, no MCP server and none of Plania's env. With no Plania server, the run is
   told to write each call it would make as `CALL <tool> <json>` and each command as `RUN <command>`. Each run's output
   is judged by the case's own check; a run that errors fails.
4. **The verdict.** Proven only when every case passes 10 of 10 with the change and at most 4 of 10 without. Anything
   else is not proven, with the counts (exit 1); no case for the file is not proven either. Proven exits 0.

It changes nothing in `kit/`, opens no pull request and merges nothing: a person reads the verdict and merges. The
report is printed and written to `replay/results/kit-trial-<stamp>.json` (not committed). A real trial spends plan:
cases × 20 runs.

**When to run it**: after a model upgrade (run it on the last kit changes to see they still hold), once a quarter, and
before merging a change to `kit/` that a case exercises.

`test/kit-trial.test.ts` covers the verdict for every count, the runner with fake engines and a fake git (proven,
9 of 10, 5 of 10 without, errors, a case of the same file that is not proven, two kit files refused, a file outside
`kit/` refused, no case), and that the script only reads git and starts nothing from a job.

## The replay set's prompt cases

`replay/cases/*.json` holds two kinds of case. Code cases are what `scripts/replay.ts` runs ([replay/README.md](../replay/README.md));
prompt cases (`"kind": "prompt"`) are the prompt trial's, and `scripts/replay.ts` skips them. A prompt case is a real
miss of one of Plania's agents, written in our own words:

| Field | What |
|---|---|
| `id` | lowercase, the file's name |
| `kind` | `"prompt"` |
| `source` | the ticket that explains the miss (`PLA-…` or `AUDIT-…`), and `commit`, the commit that answered it |
| `kit_file` | the kit file whose wording governs the behaviour (the file a change is trialled on) |
| `role` | the role the agent played |
| `asked`, `wrong`, `right` | what the agent was asked, what it did wrong, what right looks like |
| `prompt` | the situation the trial's run is given |
| `check` | `must` and `must_not`: regular expressions (`pattern`, `flags`, `why`) run on the run's output |
| `examples` | `right` and `wrong`: an output the check passes and one it fails |

The set today:

| Case | Source | Kit file | The miss |
|---|---|---|---|
| `pla-188-taller-asks-instead-of-handing-back` | PLA-188 | `kit/roles/taller.md` | Taller set a step it could not finish back to Ready instead of asking for what it lacked |
| `pla-158-taller-sample-rows-from-the-key` | PLA-158 | `kit/roles/taller.md` | Taller's sample rows reused a fixed token another step also used, and the copies showed impossible states |
| `pla-i73-3-taller-full-checks-once` | PLA-I73-3 | `kit/roles/taller.md` | Taller ran the whole database suite after every edit |
| `pla-150-po-neutral-spanish` | PLA-150 | `kit/roles/product-owner.md` | A Mexican project's plan came out in voseo |
| `pla-155-po-never-codes` | PLA-155 | `kit/roles/product-owner.md` | The product owner coded a «Hacerlo ya» itself and left it stranded |

### Adding a case

1. Start from a real run that went wrong and the ticket that explains it (a comment, a commit, an ADR, the plan's
   events). Not an invented failure, and not one a check in code already catches.
2. Write `asked`, `wrong` and `right` in your own words: no secrets, tokens, env values, personal data or a product's
   private code. Addresses are at `example.com`.
3. Write the `prompt` as the situation, and a `check` a script can run on the output (`CALL …` and `RUN …` lines, or
   stream-json tool uses). Give one `right` and one `wrong` example.
4. Run `node --import tsx --test test/kit-trial.test.ts`: it checks every case's fields and runs each check on its
   examples (the right passes, the wrong fails, an empty run fails).
