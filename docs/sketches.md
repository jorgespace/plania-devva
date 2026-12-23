# Sketches («Tres borradores») and «Qué va a pasar»

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

PLA-I86-3 (the fork's PLA-I3-13). Before an idea is planned, the owner can ask for up to three throwaway versions of it, built
at once, and keep the one closest to what he means, with pins that say what is wrong with it. Work that has no screen,
and every risky kind, gets no sketch: it gets a «Qué va a pasar» record instead. The lane is off until the owner starts
it for one idea; nothing in it starts on its own. Decision: [ADR 0017](adr/0017-sketches-are-a-lane-of-their-own-that-touches-nothing-real.md).

## Starting a round

Only the owner starts one, from his session cookie (an MCP Bearer or a run's token is refused, as for every route under
`/api/projects`):

| Route | What it does |
|---|---|
| `POST /api/projects/:slug/ideas/:key/sketches` `{count?: 1..3, screen?: bool}` | A round of `count` sketches (default 3), or «Qué va a pasar» instead (below) |
| `GET /api/projects/:slug/ideas/:key/sketches` | The idea's rounds and their sketches |
| `POST /api/projects/:slug/sketches/:round/keep` `{sketch, pins?}` | Keep one finished sketch; pins are a list or text, one per line |
| `POST /api/projects/:slug/sketches/:round/discard` | Discard every sketch of the round (also the kept one, once its plan is written) |
| `GET /api/projects/:slug/ideas/:key/what-happens` | The latest «Qué va a pasar» record, or `null` |
| `POST /api/projects/:slug/ideas/:key/what-happens` | A fresh record; the dry run runs again |

Refusals are JSON codes with their status: `NOT_AN_IDEA`, `INVALID_BODY`, `PROJECT_PAUSED`, `NO_BUILDER`,
`ROUND_OPEN` (one open round per idea), `NO_ROUND`, `ROUND_CLOSED`, `NO_SKETCH`, `SKETCH_NOT_READY`. No MCP tool or
error code was added: an agent never starts, keeps or discards a sketch.

A round writes, in one `writeTx`, a `sketch_rounds` row, one `sketches` row per sketch (its number, its angle: «Lo
más simple», «Otra forma», «La más atrevida», and its branch `borrador/<key>-<n>`) and one queued run per sketch.

## How a sketch run is marked and admitted

- The run goes to the builder seat: Taller on the ten roles; on the four functions `insertRun` hands it to the worker,
  as it does any Taller work.
- The row is marked: `lane = 'sketch'`, `work_key = 'sketch:<sketch id>'`, `trigger = 'owner'`, no `task_key`. With
  no task key there is no task lock and no stage hold, so the three sketches of one idea run side by side.
- Admission (`admit` in `src/runner/runner.ts`) gives the sketch lane `SKETCH_SLOTS = 3` live runs per project
  (`src/runner/hold.ts`), on top of the project's `runner.max_concurrent`. A sketch counts against neither that
  limit, the company ceiling nor the seat's own cap, and ordinary work never counts against the sketch slots. The plan
  guard, the start rate and the machine's capacity still hold a sketch. A fourth sketch waits as `project_cap` with
  `{lane: "sketch"}`.
- Sketches run on a cheaper model: `SKETCH_MODEL = "haiku"` in `src/runner/motor.ts`, picked first by `resolveMotor`
  (source `sketch`).
- Each sketch is built in its own fresh git worktree `<worktree root>/<project>/_borrador-<id>`, on its own local
  branch cut from `origin/<base>` (`src/runner/sketch-run.ts`). It is never resumed.

## What keeps a sketch from real keys and data

By how the run is built, in `start`:

- **No Plania.** The MCP config is empty (`{"mcpServers": {}}`, with `--strict-mcp-config`), no run token is issued,
  no Plania tool is offered. A sketch cannot open a PR, finish a ticket or write the plan.
- **No connections.** None are added to its config.
- **No keys in its environment.** The env is the plain allow-list (`childEnv(env, {}, [])`): none of the project's
  `runner.env` names, no test database, no Taller database, no heavy-queue values. Before the process starts,
  `sketchEnvProblem` checks the result on the server and fails the run if it holds a Plania key, a variable the project
  names, a test-env name or any value of the app's env file.
- **No env file.** The copy is a fresh worktree, so the app's `.env*` files are not in it; deny rules refuse reading
  `**/.env*` and any file of the owner's checkout.
- **No real data, nothing lands.** `SKETCH_DENY_RULES` (the `probar` group plus the new `borrador` group) refuse
  commit, push, `gh`, env dumps, `psql`, `pg_dump`, migrations and anything naming `DATABASE_URL`. The prompt says the
  same. The branch is never pushed.

Tested in `test/sketches.test.ts` on what the fake process was started with: its args (`--model haiku`, the strict
MCP config, no `--allowedTools`), the MCP config file read while the run was live, its environment (no
`PLANIA_RUNNER_TOKEN`, `DATABASE_URL`, project variable or test variable, none of their values), its deny rules
against `open_pr`, `git push`, `cat ../app/.env.local`, `psql` and a migration, and no env file in its folder. An
ordinary run started in the same test gets all of them, for contrast.

## Keep and discard

- **Keep** takes one finished sketch and the pins. The other sketches' queued runs are ended, their rows marked
  `discarded`, and their copies go through the existing teardown: `stopRun` for a live one, `removeBuildFolder` for
  the copy, `git branch -D` for the branch, and the footprint released. The round becomes `kept`.
- A planner run (the product owner on the ten roles, the planner on the functions) is queued on the idea with a reason
  that holds the kept sketch's branch, its answer and the pins, and asks for the idea's plan with `propose` (PLA-I93-5;
  it asked for El mundo's behaviours before). The idea's stage is not touched.
- **Discard** ends and tears down every sketch of a round, also the kept one when the owner is done with it.

## «Qué va a pasar»

`laneOf` (`src/sketches/round.ts`) runs `classify` (`src/asking/kinds.ts`) on the idea. It gets a record instead of a
sketch when any fixed kind applies (payments, deleting data, sign-in, releases), or when the kind is `internal` or
`behaviour`, or when the owner says the work has no screen (`screen: false`). A request to sketch never turns a risky
kind into a sketch.

The record (`what_happens` table, read by its route) is written by the server from the kind and the facts, in plain
Spanish: what changes, the worst case, how to undo it, and the fixed kinds involved. Two parts are added when they
apply:

- **Data work** (deleting data among the fixed kinds) adds a dry run (`src/sketches/dry-run.ts`): on a local copy
  `<db>_ensayo` made from the app's database (create, then `pg_dump` into it), the rows of every table are counted,
  the change's migrations run in its own worktree with the app's database variable pointed at the copy, and the rows
  are counted again. The copy is dropped at the end. URLs travel in the commands' environment, never on a command
  line. A project with no copy settings, a remote database or no change yet gets a record that says so.
- **Service work** (a named outside service) adds a «conexión de prueba» against its twin.

## The twin seam

Twins do not exist yet (step 11). `src/sketches/twins.ts` holds the seam: a `TwinDirectory` with `twinOf` and
`tryConnection`, set with `setTwinDirectory`, defaulting to `NO_TWINS`. Until one is set, the record says plainly that
the service has no twin yet and nothing was tried.

## The screen

No page uses this yet. The words and pure logic are in `ui/src/lib/borradores.ts` (tested in
`test/sketches-words.test.ts`): «Borrador» in front of any run, branch or copy of a sketch (`sketchMark`,
`runLabel`), the sketch titles and statuses, the keep rule, pins, and the «Qué va a pasar» sections. The runner card
already marks a queued sketch «Borrador», and its preview (`ui/src/lib/a-la-vez.ts`) holds a sketch only on the
sketch slots and the plan. The runner view gains `live.sketch` and `sketches`.

## Tables

`sketch_rounds`, `sketches`, `what_happens` in `src/db/schema.ts`; deleted with their project or idea
(`src/mcp/project.ts`). The run lane check now allows `sketch`. No setting or environment variable was added.

## On the MacBook

On a machine with little memory (8 GB) the three sketches of a round do not start together. The first starts; each
next one waits, held `machine` with `lane: "sketch"` in its detail, while another sketch of the project is live,
unless the measured free memory leaves room for one more run over the floor (`min_free_mb`). When the reading is off
there is no room, so they go one at a time. Only the sketch waits: other work in the queue keeps its own rules. Every
sketch run is sealed as a worker (docs/sealed-runs.md): the sandbox is on, with Plania's own checkout unreadable, and it needs the subscription sign-in.
