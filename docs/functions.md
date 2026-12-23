# Four functions instead of ten seats

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

PLA-I86-1 (Plania 2, fork PLA-I3-12). A project works either with the ten roles (product owner, Research, Artist, Taller, QA, Seguridad, Copy,
Marketing, Data, and the company's Asistente) or with four functions. The owner chooses per project; the default is
the ten roles, and a project left on them behaves exactly as before. Why it is built this way: [ADR 0012](adr/0012-functions-are-seats-the-runner-already-knows.md).

| Function | Does | Never | Replaces | Runs as |
|---|---|---|---|---|
| planner | turns the owner's ask into small cards, each with checks that say when it is done, split so one worker delivers each | codes, opens a pull request | product owner, Research, Artist, Copy, Marketing, Data | `product-owner` |
| worker | builds one card from clean context, in its own workspace, to its checks | judges its own work | Taller | `taller` |
| verifier | reviews the delivery from the outside | saw the build | QA, Seguridad | `qa` |
| tender | the scheduled upkeep: stale cards, audit findings, footprints, out-of-date documents and tidy-ups proposed as ordinary tickets ([maintenance.md](maintenance.md)) | codes, claims a card, lands its own proposal | nothing (a seat's cadence) | `product-owner` |

Asistente stays the company's: no function replaces it, in either mode.

## Where they live

`kit/functions/functions.json` holds the data, `kit/functions/<name>.md` each prompt (see `kit/README.md`). The runner
reads them the way it reads the rest of the kit (`src/runner/functions.ts`), and stamps a function run's prompt
version as `git:<sha>` of the file, as for a kit role prompt.

## The setting

`settings.crew`, in Ajustes › Avanzado, «Quién trabaja en el proyecto»: `roles` («Los diez puestos», the default; an
unset value means it) or `functions` («Cuatro funciones»). It is **owner-only**: it decides who works on the project and
which tools each run is offered, so an agent's `set_project` gets `INVALID_FILTER`, like `sealed` and
`asking`. A bad value is `INVALID_FILTER` too.

Switching to `functions` makes the project's four function seats in the same write (`planner-<slug>`,
`worker-<slug>`, `verifier-<slug>`, `tender-<slug>`, agent rows with `role_template` set to the function,
`src/runner/function-seats.ts`). Switching back leaves them, unused: on the ten roles no function seat is picked or
wanted. The role seats are never removed, so switching back needs no data step.

## Who takes the work

A function seat runs as the role in its `runs_as` (`roleOf` in `src/runner/limits.ts`), so the runner's role mechanics
apply unchanged: the worker gets Taller's worktree, holds and test database; the planner and the tender run read-only
like the PO; the verifier gets QA's review brief. On a sealed project (`settings.sealed.runs`, the Mac wall of
[sealed-runs.md](sealed-runs.md)) the function, not the role, says whether a run is walled: every function's run is walled under `all`; under
`verifiers` only the verifier is walled (the wall itself is the same for both since PLA-I93-5) (`sealedKindOf` in `src/runner/sealed.ts`). Each run records the function it plays in `agent_runs.function` (null on the ten roles).

On the four functions:

- **The loop** (El bucle manda, `src/runner/loop/model.ts`) wants functions: `crewAgentOf` maps every want of a role
  seat to the function that replaces it, so the planner is wanted where the PO was,, the worker where Taller was, the
  verifier where QA was. Asistente keeps its seat, except for a planner's question, which
  goes to the owner. On the ten roles the loop reads the function seats (`LAgent.fn`) and never wants one.
- **Every way in** (the screen's buttons, the brief, consultas, the QA lane, the heartbeat, the loop) goes through
  `insertRun`, which hands work queued for a role seat to the function that replaces it, making the seat if it is
  missing. A seat's cadence wake is upkeep and goes to the tender. A skill trial stays on the seat it tries.
  `serviceAgent` picks the function seat directly (`seatForRole`), so the QA lane's seat is the verifier's.
- **On the ten roles** a function seat is never picked: `seatForRole` leaves them out, and so do the PO pickers
  (`isFunctionSeat` in `src/runner/limits.ts`), so a project switched back finds its PO, never the planner whose slug
  sorts first.

## What a run is offered

Each function's run is offered its allow-list from `functions.json`, and only that, of Plania's tools:

| Function | Tools |
|---|---|
| planner | `start`, `get_task`, `list_tasks`, `create_task`, `set_task`, `propose`, `deliver_stage`, `ask`, `deliberate` |
| worker | `start`, `claim`, `get_task`, `add_result`, `open_pr`, `finish`, `ask` |
| verifier | `get_task`, `get_context`, `get_project`, `get_memory`, `list_tasks`, `list_events` (all reads) |
| tender | `get_resume`, `audit`, `list_tasks`, `get_task`, `list_events`, `create_task`, `set_task`, `comment`, `release_footprint` |

The planner has no code or pull-request tool, the worker none of the verifier's, and nobody a tool that lands or
releases (no agent tool does either). The runner passes the list to the Claude process as `--allowedTools`, and every
other registered Plania tool as `--disallowedTools` (read from the server's own tool list, `planiaToolNames`). If that
list cannot be read the run fails before it starts. Claude's own tools (files, shell) are left as the role has them. A
tool on the allow-list the server does not register is left out of the offer. A Preguntar run (consulta) keeps the read-only lane it always had and is offered every tool: the planner's list
has no `answer_consulta`, which that run must call.

The server still serves every tool to every connection; the offer only narrows what a run is shown. Sessions outside
Compañía, and runs on the ten roles, are offered everything as before.

## Why the worker cannot judge

The offer is a convenience; the server is the control. `src/runner/judge.ts` holds the rule: a run judges as the
verifier only when it plays the verifier function, or is a QA run with no function (`judgesAsVerifier`); and never the
run whose session holds the card's claim, the one building it (`judgeRefusal`, reason `built_by_this_run`). Both
spellings of a run's session count (`isSessionOf`), so a claim taken under the older 8-hex session is caught too.

Today the QA lane uses it: a review run the rule refuses ends the lane with no verdict («La revisión la hizo quien
construyó la entrega o alguien que no comprueba, y no cuenta», `driveReview` in `src/runner/qa.ts`).

## Hooks into the loop

The loop's hooks are in too (El bucle manda, PLA-I85): `loadLoopState` reads each seat's function (`fn`), each
project's crew and the role → function map from the kit; `serviceAgentOf`, `poOf`, `asistenteOf`, `workerOf` and every
want go through `crewAgentOf`. `test/functions.test.ts` proves it.

El mundo's hooks (hidden scenarios, the verifier's writes, scenarios first) went with El mundo in PLA-I93.

## Tests

`test/functions.test.ts` checks the kit, the owner-only switch and its four seats, the loop's wants on the four functions, that every role seat's work goes to
a function with no run of the ten roles, each function run's flags against its allow-list and the server's tool list
against a plain connection's, the judge rule and the QA lane's refusal, sealed kinds, and the switch back to the ten
roles. It also lists the tools with a database that throws on any query, which proves the tool list needs none. The Claude process,
git and the clock are fakes there, as everywhere.
