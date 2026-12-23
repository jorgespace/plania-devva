# Upgrading an existing install

Notes for databases and servers set up before each release. A new install needs none of this.

Plania now keeps its data in a devva store ([deploy/devva/README.md](../deploy/devva/README.md)), which has no
migrations: a new version takes its tables, columns and defaults from `src/db/schema.ts` and adds the rows every store
starts with when it opens. Updating a packaged install is `pnpm update:plania`, which backs up the store and swaps the
program files with no migration step (README, Updating). The notes below are the history of the releases made while the
data was in Postgres: the steps that take a `pg_dump` or apply a migration with `psql` or `pnpm db:migrate` are for a
Plania database in Postgres only. On the store there is nothing to apply; the rest of each note (settings, tokens, the
protocol, restarts) still holds.

## This fork: taking in upstream's Plania 2 (upstream PR #559)

Upstream's Plania 2 replaces this fork's own.

1. **Take a backup before the first start** (README, "Restoring a backup"). The new code writes rows of tables the old
   code does not know, so the old code cannot start on the store afterwards: going back means restoring that backup.
2. **El mundo, the night shift, simulated users and «Solo si falla» are gone.** Their rows stay in the commit log and
   are skipped at start; nothing shows or uses them. A project that still stores `settings.world` or `settings.night`
   keeps working; both are ignored.
3. **The new screen is the only one**, and Progreso is back, as upstream has them.
4. **`pnpm devva:stored-fixes`**, once, with the server stopped and the backup taken: upstream's migrations `0105` and
   `0111` as a data step. It deletes the stills of the old before-and-after photo pass and gives back the «se ve» mark a
   step lost when it was delivered twice at one commit. Safe to run twice; the server works without it.

## Machine trouble in sight (PLA-I100)

- Apply migration `0101_run_env_failures.sql` before starting the new server: every run's end writes
  `agent_runs.env_failures`.
- `pnpm machine:check` now lists «Programas que usan las corridas»: npm, npx, psql and createdb must be findable (beside
  Node and beside pg_dump, or in `PLANIA_PG_BIN`). A missing one is named and counts as required.
- Runs start with those folders appended to their PATH. Nothing to set: no machine's folders are written anywhere.

## What a run receives (PLA-I95)

- Check run isolation: `pnpm machine:check` now lists «Corridas aisladas». An install made before the setting has
  `PLANIA_RUN_ISOLATION` unset, so every run loads your personal Claude skills, plugins, hooks and memory. Write
  `PLANIA_RUN_ISOLATION=project` in `.env` and restart Plania. `bare` is no longer read (it skipped Plania's hooks).
- Optional: `PLANIA_RUN_MEMORY=off` turns Claude Code's auto-memory off for runs. Leave it unset for now.
- Protocol 2.35: the server's instructions are a short form; the whole protocol rides in each run's system prompt.
  Other clients read it with `get_memory {protocol: true}`. Nothing to migrate.

## Removing El mundo (PLA-I93)

The owner removed El mundo, Producto, the simulated users, the night shift and «Solo si falla». No project had any of
them on.

1. **Backup** as for any upgrade.
2. **Migrate**: `pnpm db:migrate` applies `0097_drop_world`. It is destructive on purpose and safe to run twice: it drops
   `behaviours`, `scenarios`, `scenario_results`, `walks`, `walk_replays`, `walk_repairs`, `scenario_clips`,
   `level_landings`, `night_missions`, `simulated_users` and `simulated_user_results`, and takes `scenario.passed` and
   `scenario.failed` out of `domain_events`' type check.
3. **Restart**: `pnpm server:restart`. Protocol 2.33: `propose_behaviour`, `list_behaviours`, `write_scenario`,
   `record_scenario_result`, `record_walk_replay`, `repair_walk_step`, `record_clip`, `open_world`, `close_world` and
   `record_simulated_result` are gone, with their error codes.

What is left as it was: a stored `settings.world` or `settings.night` is an unknown key nobody reads; a stored
`asking` level `on_failure` reads as `at_end`. Outside the database, `~/.plania/scenarios/` and a capture's
`<slug>/clips/` folders are not deleted; the owner may remove them by hand. Sealed runs keep their wall on Plania's
checkout and every other Plania place; the scenarios folder is no longer part of it.

**Going back.** The old build expects the dropped tables: restore the dump taken in step 1.

## Upgrading to Plania 2: El resto

El resto brings seven additive migrations, `0083_agent_run_function`, `0088_level_landings`, `0089_night_missions`,
`0090_sketches`, `0091_owner_screen`, `0092_deliberations` and `0093_simulated_users`; two MCP tools (`deliberate`,
`record_simulated_result`) and five error codes. Every part is off, or changes nothing, until the owner turns it on for
a project, so the plan flows as before after the restart. There is no El motor to switch on: «Trabajo encerrado»
(`settings.sealed.runs`, Cimientos) is the Mac's wall, and nothing here asks for anything else. Cimientos, El mundo and
El bucle manda must be in first (the sections below). Every step is the owner's.

1. **Back up**: `pg_dump -Fc plania > ~/plania-backups/plania-pre-resto-$(date +%Y%m%d-%H%M).dump`.
2. **Update the code**: pull `main`, then `pnpm install --frozen-lockfile` and `pnpm build`.
3. **Migrate**: `pnpm db:migrate`. It applies the seven files above and nothing else; the server refuses to start until
   they are applied. Each is safe to run twice.
4. **Leave `PLANIA_LOOP=on`** (or unset), as El bucle manda set it.
5. **Restart**: `pnpm server:restart`.
6. **Switch on, if and when wanted, one project at a time**, each from the screen and each the owner's alone (an agent
   is refused):
   1. «Cuándo me pregunta» (Ajustes): every kind starts at «Siempre», which is how Plania asked before.
   2. «Quién trabaja en el proyecto» (Ajustes › Avanzado): «Cuatro funciones» makes the planner, worker, verifier and
      tender seats; back to «Los diez puestos» gives the work to the role seats again.
   3. The tender's cadence (Equipo, on the four functions) and simulated users (from the owner's routes): upkeep that
      proposes, never lands.
   4. «Pantalla nueva»: since PLA-373 it is the only screen and has no switch; nothing to turn on.

   «Tres borradores» and «Pensarlo mejor» have no switch: the owner starts each one for one idea or one step.

**Going back.** Revert the merge on `main` (`git revert -m 1 <merge commit>`), `pnpm build`, `pnpm server:restart`. The
seven migrations stay applied and main's start-up check passes on them. Main's code reads and writes the plan past
every row El resto wrote: a run with a function, a sketch-lane run and its round, a `simuser:` run, a night mission, a
deliberation, a landing, the new screen (`test/plania1-db.test.ts` writes them; `test/fixtures/plania1-back.check.ts`
reads and writes past them under main's code, and checks that main's admission never starts a queued sketch run: it marks it skipped).
Nothing to undo in the database; the new tables can stay.

## Upgrading to Plania 2: El bucle manda

The loop adds no migration, tool, error code or setting. What changes is who wakes agents: the loop queues every
state-driven run, and the wake table is gone (ADR 0013, [loop.md](loop.md)). Cimientos and El mundo must be in first
(`0080`, `0081`, `0085`, and El mundo's `0082`, `0084`, `0086`, `0087` applied: the section below). Every step is the
owner's.

1. **Back up**: `pg_dump -Fc plania > ~/plania-backups/plania-pre-bucle-$(date +%Y%m%d-%H%M).dump`.
2. **Update the code**: pull `main`, then `pnpm install --frozen-lockfile` and `pnpm build`.
3. **Migrate**: `pnpm db:migrate`. With Cimientos and El mundo applied it has nothing to apply; the server refuses to
   start while any of theirs is missing.
4. **Before restarting, set `PLANIA_LOOP=on`** in the service's env file (the one with `DATABASE_URL`), or remove the
   line. Cimientos' notes left it on `off` or `shadow`; with this build either one means **nothing state-driven
   wakes**: no Taller on a Ready ticket, no product owner after an answer. A server started on `shadow` says so in its
   log (`[loop] PLANIA_LOOP=shadow: no state-driven wakes`).
5. **The example env file**: replace the Cimientos line in `.env.example` (agents cannot write that file) with:

   ```
   # PLANIA_LOOP: unset or on = the loop wakes agents; shadow = records loop.diff only, wakes nobody; off = nothing
   PLANIA_LOOP=on
   ```

6. **Restart**: `pnpm server:restart`. To see it work, move a ticket to Ready: within a second Taller's run is queued,
   and `list_events {types: ["wake.queued"]}` shows it with `from_event: "loop"` and the rule.

**Going back.** Revert the merge on `main` (`git revert -m 1 <merge commit>`), `pnpm build`, `pnpm server:restart`. Leave
`PLANIA_LOOP` as it is: Cimientos' code reads `on` as `shadow`, and its wake table wakes again. Nothing to undo in the
database: the loop's rows (`wake.queued` with `from_event: "loop"`, `run.wanted`, `turn.healed` with `heal: "loop"`, a
`claim.released` by `plania/loop`) are ordinary rows the older code reads (`test/plania1-db.test.ts`).

## Upgrading to Plania 2: El mundo

Four migrations, all additive and safe to run twice: `0082_world` (`behaviours`, `scenarios`, `scenario_results`),
`0084_world_checks` (who ran a result, its outcome, exit code, duration, tail and lane), `0086_walks` (`walks`,
`walk_replays`, `walk_repairs`) and `0087_scenario_clips` (`scenario_clips`). Every table starts empty and no row is
rewritten. Every step is the owner's; an agent never runs them on the live database.

1. **Back up**: `pg_dump -Fc plania > ~/plania-backups/plania-pre-mundo-$(date +%Y%m%d-%H%M).dump`.
2. **Update the code**: pull `main`, then `pnpm install --frozen-lockfile` (it brings `@anthropic-ai/sandbox-runtime`,
   the wall the hidden checks run in) and `pnpm build`.
3. **Migrate**: `pnpm db:migrate`. It applies `0082`, `0084`, `0086` and `0087`; the server refuses to start until they
   are applied.
4. **Restart**: `pnpm server:restart`. No project has the world on, so Plania behaves as before.
5. **Before turning it on for a product**: the password rule for the `plania` database
   ([sealed-runs.md](sealed-runs.md#the-owners-optional-password-rule-for-the-plania-database)). The wall around a check
   cannot tell the copy's database from Plania's on the same Postgres; that rule is what keeps a check out of the plan.
6. **Turn it on, per product, in this order**: Ajustes › Avanzado, first «Trabajo encerrado» for every run
   (`settings.sealed.runs: all`), then «Pruebas ocultas de cada cambio» (`settings.world.on`). The second is refused
   without the first. The product needs a database of its own for its copies (`settings.capture.database`), or no
   behaviour can be proven.

**Going back.** Main's code from before El mundo runs on a database El mundo migrated and wrote to: its start-up check
passes, its `pnpm db:migrate` has nothing to apply, the screen and the tools read and write the plan, `settings.world`
is kept as an unknown key, and deleting a project removes El mundo's rows with it (`test/plania1-db.test.ts` and
`test/fixtures/plania1-back.check.ts` prove it). Restore the old build and restart; leave the database as it is.

- The old build does not hold In review on hidden scenarios: a world-on ticket moves as any other. Turn the world off
  for each product before going back if you want the screen to say so.
- The old build cannot change `settings.world` (it refuses the unknown key); other settings save as before.
- The four tables stay, unread. Restoring the pre-El mundo dump instead loses every write made since.

## Upgrading to Plania 2: Cimientos

Three migrations, all additive and safe to run twice: `0080_domain_events` (the `domain_events` table and two row
triggers, `tasks_domain_events` and `agent_runs_domain_events`), `0081_task_fence` (`tasks.fence`, default 0) and
`0085_events_type_index` (`events_type_created_at_idx`). No row is rewritten; the triggers fire on writes after the
migration. Every step is the owner's; an agent never runs them on the live database.

1. **Take the baseline first**, on the build from before Cimientos, so the numbers are Plania 1's:
   `pnpm baseline --database plania --out ~/baselines/plania1.json` (details in
   [developers.md](developers.md#the-baseline-measuring-plania-1-pla-i83-3)). It reads only columns a Plania 1
   database already has, so it works with the new code before step 4 as well as after (PLA-268). What matters is that
   it runs before the restart in step 6: the migrations are additive and change no number, Plania 2's own runs do.
2. **Back up**: `pg_dump -Fc plania > ~/plania-backups/plania-pre-cimientos-$(date +%Y%m%d-%H%M).dump`.
3. **Update the code**: pull `main`, then `pnpm install --frozen-lockfile` and `pnpm build`.
4. **Migrate**: `pnpm db:migrate`. It applies `0080`, `0081` and `0085` and nothing else; the server refuses to start
   until they are applied.
5. **The example env file**: add this line to `.env.example` (agents cannot write that file), under the runner's
   variables:

   ```
   # PLA-I83-5: the loop in shadow. off (default) does nothing; shadow records loop.diff events and starts nothing.
   PLANIA_LOOP=off
   ```

6. **Restart**: `pnpm server:restart`. With `PLANIA_LOOP` unset Plania behaves as before; the triggers and the fence are
   the only change, and neither changes what the screen or an agent sees.
7. **Turn the loop on in shadow** when you want it: `PLANIA_LOOP=shadow` in the service's env file (the one with
   `DATABASE_URL`), then `pnpm server:restart`. There is no week of shadow to wait out: «Plania 2 · El bucle manda»
   follows straight away and reads `loop.diff` while it is built ([loop.md](loop.md#reading-loopdiff-after-cimientos-goes-live)).
8. **Optional, before turning on sealed runs**: the password rule for the `plania` database, so a run cannot reach it
   over TCP ([sealed-runs.md](sealed-runs.md#the-owners-optional-password-rule-for-the-plania-database)). Sealed runs
   stay off until a project's `settings.sealed.runs` says `verifiers` or `all`.

**Going back.** Main's code from before Cimientos runs on a database Cimientos migrated: its start-up check passes, its
`pnpm db:migrate` has nothing to apply, and the screen and the tools work (`test/fixtures/plania1-back.check.ts` proves
it). Restore the old build and restart; leave the database as it is. Two things to know:

- The triggers keep writing `domain_events` under the old code. Nothing reads them there; the table grows by one row per
  run start, run end and delivery. To stop them, run once in `psql plania`:

  ```sql
  drop trigger if exists tasks_domain_events on tasks;
  drop trigger if exists agent_runs_domain_events on agent_runs;
  ```

  Coming forward again, `pnpm db:migrate` does not recreate them (the migration is recorded as applied): run
  `psql plania -f drizzle/migrations/0080_domain_events.sql` once, which is safe to run twice.
- `tasks.fence` stays at the value it had; the old code never reads or moves it. `domain_events`, `tasks.fence` and the
  index are not in the old code's schema and need no removal. Restoring the pre-Cimientos dump instead loses every
  write made since.

## Upgrading to 2.3 (audit, context, handoff)

Migration `0018` adds `audit_runs`, `releases`, `tasks.state_note` / `state_note_at` / `handoff` and `checks.derived_from`.
Nothing to backfill. The audit job starts with the server; `audit(project)` runs it on demand.

## Upgrading to 2.2 (branches, typed blockers, pollers)

Migration `0017` adds `projects.settings`, the typed `blockers` table (the old `env_blockers` rows are copied in),
`branches`, `resources`, `quota_usage`, `pull_requests`, `poll_state`, `project_metrics`, the structured result
columns, env `flags`/`migrations`/`deploy_source`, and the bug and debt fields. Then, per project, set what the
pollers need (`set_project settings`): `github: {repo}`, `vercel: {project_id, team_id?}`, `release_target`,
`branch_pattern` (e.g. `^feat/[a-z0-9][a-z0-9-]*$`), `claim_from`. `GITHUB_TOKEN` in `.env` still wins when it is
set; otherwise the poller reads `~/.config/plania/github-token` (one line, mode `0600`, see GitHub token file). Put `VERCEL_TOKEN`
in `.env`. The settings only name the variables.

## Upgrading to 2.1 (keys, approvals, tokens)

Migrations `0015` and `0016` add the key counters and aliases (and set each project's `key_prefix`), agent tokens,
approvals, check waivers, decision retirement, the headline and `events.token_id`; `0016` also copies the old
single `supersedes_id` into `decision_supersessions`. Then move the keys of a
project to the 2.1 scheme once (initiatives `FIL-I1`, phases `FIL-I1-1`, standalone tickets unchanged); every old key
stays as an alias and each rename is a `task.rekeyed` event:

```bash
pnpm rekey --project tienda            # dry run: prints the plan
pnpm rekey --project tienda --apply    # writes it, in one transaction
```

## Upgrading to 2.9 (backups, v1 cleanup)

Migration `0022` adds `machine_state` (the nightly backup's record), copies every non-empty v1 `tasks.body` into a
task doc titled "v1 body", then drops `tasks.body`, the four `projects.resume_*` columns, `design_pages`,
`env_blockers` and `decisions.supersedes_id`. Take a `plania-pre-0022-*` dump first.

Upgrading a v1 database: the backfill that did it (`scripts/backfill-v2.ts`) is in the git history before 2.9.

## Upgrading to 2.11 (derived truth)

Migration `0024` (there is no `0023`: 2.10 needed none) renames `projects.headline`, `headline_version`,
`headline_at` and `headline_stale` to `headline_note*`, data kept: the headline is generated now and what
`set_project headline` writes is its note. Take a `plania-pre-0024-*` dump first. The 2.11 server reads only the new
names and the old one only the old, so apply the migration right before the restart.

## Upgrading to 2.12 (intent and the day)

Migration `0025` adds `push_subscriptions`; nothing else changes shape (the owner's requests reuse `tasks.origin` with the
new value `owner`). Take a `plania-pre-0025-*` dump first. The 2.12 server's push job and `/api/push/*` read the table,
so apply it before the restart. Push also needs the VAPID trio in `.env` (`pnpm vapid` prints a pair); without it push
stays off and everything else works. Phone access over Tailscale and turning push on: [docs/phone-access.md](phone-access.md).

## Upgrading to 2.13 (agent surface)

Restart with `pnpm server:restart`: it lists what a restart would cut (a running agent, a QA check, El Probador's pictures, a Máquinas test run) and refuses while there is any; `--check` only lists, `--force` restarts anyway.

No migration. `pnpm build`, then restart the service; agents get the `start` / `finish` tools on their
next `initialize`. That release served protocol 2.12. PLA-I8-3 moved the protocol to 2.13: those questions were answered only on the screen (that step was removed in 2.17). Shipping a release from the screen is off until a project asks for it: add `mode: "merge"` to its
`settings.release` (on screen in the project's Ajustes, «Fusionar desde Plania», or `set_project settings {release: {from, into, env, mode: "merge"}}`) and keep
`settings.github.repo` set. The merge runs `gh` with `GH_TOKEN` from `~/.config/plania/github-release-token`, or from
`~/.config/plania/github-token` when that file has no token. The token needs write access to the repo. Without `mode`
the release row keeps the command to copy.

## Upgrading to 2.14 (screen click)

Migration `0028` drops `gate_challenges` and deletes the `machine_state` row the old screen step stored. Take a dump first. Apply `0028`, `pnpm build`, then restart `com.plania.server`. The protocol moved to 2.14: human-only questions were answered by a click on the owner's screen (that step was removed in 2.17).

## Upgrading to 2.15 (delegated answers)

Migration `0029` adds `delegated_answers`. Take a dump first. Apply `0029`, `pnpm build`, then restart `com.plania.server`. The protocol moves to 2.15. The kill switch defaults on. It is the `machine_state` key `delegation` (`{enabled: true|false}`). The screen toggles it. Nothing else can.

## Upgrading to 2.16 (readiness)

No migration and no schema change. `pnpm build`, then restart the service. `get_resume`, `list_projects`, `get_digest` and `GET /api/projects` gain `readiness` (`state`, `reasons`, `line`). Existing fields keep their shape. The protocol moves to 2.16.

## Upgrading to 2.17 (stage docs only)

The old screen step is gone (PLA-I18). An idea moves idea → research → design → planning → ready by `set_task stage` alone; the only check left is the stage doc and its headings (`STAGE_REQUIREMENTS_MISSING`). A promoted initiative goes Active like any other. `ask` that still sends the removed field ignores it and the reply includes a hint, so a bot still on 2.16 stores the question. `GATE_NOT_PASSED`, `GATE_OPEN`, `GATE_ANSWERED_BY_AGENT` and `STAGE_DOC_STALE` no longer exist; `GATE_ANSWERED_DELEGATED` is now `DELEGATED_ANSWER`. The Bandeja has no section for that old step.

Old question rows stay as read-only history: the letter column, its check constraint and every `delegated_answers` row are kept, and nothing is dropped. Migration `0030_close_gates` (PLA-I18-5) closes the rows of that kind that are still open:

1. Take a dump first: `pg_dump --no-owner "$DATABASE_URL" | gzip > ~/plania-backups/plania-pre-0030-$(date +%Y%m%d).sql.gz`.
2. Apply `drizzle/migrations/0030_close_gates.sql` (`psql "$DATABASE_URL" -f …`). It only updates those open rows and is safe to run twice.
3. `pnpm build`, then restart `com.plania.server`.

Until `0030` runs, an open old row stays out of the inbox and can only be closed on the screen; it moves nothing. The protocol moves to 2.17.

## Upgrading to 2.18 (direct moves)

Migration `0032_drop_gates_approvals` copies old approval rows and lettered questions into events, then drops the approval table, the letter column and its check. Take a dump first. The protocol moves to 2.18.

`request_approval` is gone. Won't do and reopening a closed task are a direct `set_task`: a `reason`, and an agent also sends `delegated_by_owner` `{message_id, quote}` (the same evidence as `answer_delegated`). The screen session needs only the reason. The move is logged (`task.delegated_move`) and, when an agent sent a quote, listed in the inbox delegated list. `waive_check` takes the reason alone, at every status. `lease_resource` ignores `needs_approval`. An `approval_id` on those calls is accepted and ignored, and the reply includes a hint, for one release. A Won't do with no screen actor, no delegated evidence and no archived granted row is the audit finding `WONT_DO_WITHOUT_EVIDENCE`.

1. Take a dump first: `pg_dump --no-owner "$DATABASE_URL" | gzip > ~/plania-backups/plania-pre-0032-$(date +%Y%m%d).sql.gz`.
2. Apply `drizzle/migrations/0032_drop_gates_approvals.sql` (`psql "$DATABASE_URL" -f …`). It copies those rows into `approval.archived` and `question.archived`, then drops them. A second run copies nothing and drops nothing.
3. `pnpm build`, then restart `com.plania.server`.

## Upgrading to the agents' kit (audit 2026-11)

Migration `0061_run_kit` adds `agent_runs.prompt_version`, `skills`, `skills_used` and `context_tokens`; nothing else changes shape, and it is safe to run twice. On Postgres: take a `plania-pre-0061-*` dump first and apply `drizzle/migrations/0061_run_kit.sql`; on the devva store there is nothing to apply. Then `pnpm build` and restart the service. The protocol moves to 2.23 (`deliver_stage`).

Then, once, on the server: `pnpm kit:export` writes the live role prompts into `kit/roles/` (commit them), and `pnpm kit:status` should read `same` for every role. What changes for runs is in [The agents' kit](agents-kit.md). Two things are on from the first run and can be turned off: a seat with no packs carries its role's default skills (`PLANIA_DEFAULT_KITS=0`), and a session that failed, was sent back by QA or grew long starts fresh instead of resuming (`PLANIA_RETRY_FRESH=0`). `finish` runs a project's checks only when it has a `settings.qa.verify` list.

## The migration record

On Postgres, main's server refused to start on a database without the migration record (`plania_migrations`), marked
once with `pnpm db:migrate --database plania --baseline 0061_run_kit.sql`. The devva store has neither migrations nor
a record, and there is no `pnpm db:migrate`: at start the server checks only that the devva engine answers with its
token, and says in one sentence what to fix when it does not.

## The GitHub token file

No migration. `pnpm build`, then restart the service (`pnpm server:restart`). What the poller reads is in the README, GitHub token file.
