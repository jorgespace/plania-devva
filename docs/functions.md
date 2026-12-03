# Four functions instead of ten seats

PLA-I3-12. A project works either with the ten roles (product owner, Research, Artist, Taller, QA, Seguridad, Copy,
Marketing, Data, and the company's Asistente) or with four functions. The owner chooses per project; the default is
the ten roles, and a project left on them behaves exactly as before. Why it is built this way: [ADR 0013](adr/0013-functions-are-seats-the-runner-already-knows.md).

| Function | Does | Never | Replaces | Runs as |
|---|---|---|---|---|
| planner | turns the owner's ask into small cards, at most three behaviours each in his words, split so one worker delivers each | codes, opens a pull request, writes a scenario | product owner, Research, Artist, Copy, Marketing, Data | `product-owner` |
| worker | builds one card from clean context, in its own workspace, to the behaviours | judges its own work | Taller | `taller` |
| verifier | writes and runs the hidden scenarios, records the proof, reviews the delivery | saw the build | QA, Seguridad | `qa` |
| tender | the scheduled upkeep: stale cards, audit findings, footprints, out-of-date documents and tidy-ups proposed as ordinary tickets ([maintenance.md](maintenance.md)) | codes, claims a card, lands its own proposal | nothing (a seat's cadence) | `product-owner` |

Asistente stays the company's: no function replaces it, in either mode.

## Where they live

`kit/functions/functions.json` holds the data, `kit/functions/<name>.md` each prompt (see `kit/README.md`). The runner
reads them the way it reads the rest of the kit (`src/runner/functions.ts`), and stamps a function run's prompt
version as `git:<sha>` of the file, as for a kit role prompt.

## The setting

`settings.crew`, in Ajustes › Avanzado, «Quién trabaja en el proyecto»: `roles` («Los diez puestos», the default; an
unset value means it) or `functions` («Cuatro funciones»). It is **owner-only**: it decides who works on the project and
which tools each run is offered, so an agent's `set_project` gets `INVALID_FILTER`, like `sealed`, `world` and
`asking`. A bad value is `INVALID_FILTER` too.

Switching to `functions` makes the project's four function seats in the same write (`planner-<slug>`,
`worker-<slug>`, `verifier-<slug>`, `tender-<slug>`, agent rows with `role_template` set to the function,
`src/runner/function-seats.ts`). Switching back leaves them, unused: on the ten roles no function seat is picked or
wanted. The role seats are never removed, so switching back needs no data step.

## Who takes the work

A function seat runs as the role in its `runs_as` (`roleOf` in `src/runner/limits.ts`), so the runner's role mechanics
apply unchanged: the worker gets Taller's worktree, holds and test database; the planner and the tender run read-only
like the PO; the verifier gets QA's review brief and, on a sealed project, the verifier's container with the scenarios
mounted. Each run records the function it plays in `agent_runs.function` (null on the ten roles).

On the four functions:

- **The loop** wants functions: every want of a role seat maps to the function that replaces it (`crewAgentOf` in
  `src/runner/loop/model.ts`), so the planner is wanted where the PO was (ideas, the owner's requests, questions to
  plan), the worker where Taller was (Ready code cards, a returned delivery), the verifier where QA was. Asistente is not woken to answer
  a question asked in the project, as it is for a PO's: the planner's questions wait for the owner.
- **Scenarios first**: as before, admission holds a worker run on a card with approved behaviours and no scenario,
  and queues the verifier for it (`verifierAgent` in `src/world/admission.ts`).
- **Every other way in** (the screen's buttons, the brief, consultas, the QA lane, the heartbeat) goes through
  `insertRun`, which hands work queued for a role seat to the function that replaces it, making the seat if it is
  missing. A seat's cadence wake is upkeep and goes to the tender. A skill trial stays on the seat it tries.

## What a run is offered

Each function's run is offered its allow-list from `functions.json`, and only that, of Plania's tools:

| Function | Tools |
|---|---|
| planner | `start`, `get_task`, `list_tasks`, `create_task`, `set_task`, `propose_behaviour`, `list_behaviours`, `propose`, `deliver_stage`, `ask`, `deliberate` |
| worker | `start`, `claim`, `get_task`, `list_behaviours`, `open_world`, `close_world`, `add_result`, `open_pr`, `finish`, `ask` |
| verifier | `get_task`, `list_behaviours`, `open_world`, `close_world`, `write_scenario`, `record_scenario_result`, `record_clip`, `record_walk_replay`, `repair_walk_step` |
| tender | `get_resume`, `audit`, `list_tasks`, `get_task`, `list_events`, `create_task`, `set_task`, `comment`, `release_footprint` |

The planner has no code or pull-request tool, the worker none of the verifier's, and nobody a tool that lands or
releases (no agent tool does either). The runner passes the list to the Claude process as `--allowedTools`, and every
other registered Plania tool as `--disallowedTools` (read from the server's own tool list, `planiaToolNames`). If that
list cannot be read the run fails before it starts. Claude's own tools (files, shell) are left as the role has them.

The server still serves every tool to every connection; the offer only narrows what a run is shown. Sessions outside
Compañía, and runs on the ten roles, are offered everything as before.

## Why the worker cannot judge

The offer is a convenience; the server is the control. On every verifier write (`write_scenario`,
`record_scenario_result`, `record_clip`, `record_walk_replay`, `repair_walk_step`) `callerOf` in
`src/world/records.ts` counts a run as the verifier only when it plays the verifier function (or is a QA run with no
function), so a worker's run gets `VERIFIER_ONLY`. A verifier run that holds the card's claim, the one that built it,
gets `VERIFIER_ONLY` with reason `built_by_this_run`. The QA lane's review run ends with no verdict for the same two
reasons (`judgeRefusal`, `src/runner/qa.ts`). No new error code.

## Tests

`test/functions.test.ts` walks a project from behaviours to delivery on the four functions with no run of the ten
roles, compares each function run's flags with its allow-list and the server's tool list with a plain connection's,
refuses the worker every verifier write, checks sealed kinds, and switches back to the ten roles. The Claude process,
git and the clock are fakes there, as everywhere.
