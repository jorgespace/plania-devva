# Upgrading an existing install

Notes for databases and servers set up before each release. A new install needs none of this.

Plania now keeps its data in a devva store ([deploy/devva/README.md](../deploy/devva/README.md)), which has no
migrations: a new version takes its tables, columns and defaults from `src/db/schema.ts` and adds the rows every store
starts with when it opens. Updating a packaged install is `pnpm update:plania`, which backs up the store and swaps the
program files with no migration step (README, Updating). The notes below are the history of the releases made while the
data was in Postgres: the steps that take a `pg_dump` or apply a migration with `psql` or `pnpm db:migrate` are for a
Plania database in Postgres only. On the store there is nothing to apply; the rest of each note (settings, tokens, the
protocol, restarts) still holds.

## Plania 1 to Plania 2

Plania 2 is the `plania2` branch (initiative PLA-I3). What it adds is in the README, "Plania 2", and in
[plania-2.md](plania-2.md). It starts on a Plania 1 store as it is: no data step, no migration, and every MCP tool,
input field and error code of Plania 1 keeps working (`test/mcp-contract.test.ts`). `test/plania1-store.test.ts`
proves the start on a store written by main's code.

### Back up first: there is no going back without the backup

1. **Take a backup before the first start on Plania 2's code**, with the service stopped or quiet: the nightly backup
   job's file, or a dump of the store's log (README, "Restoring a backup"). Keep it until you are sure you stay on
   Plania 2.
2. **Once Plania 2's code has written to a store, Plania 1's code can no longer start on it.** Plania 2 writes rows of
   tables Plania 1 does not know into the same commit log: `domain_events` as soon as a run starts or ends or the loop
   queues one, and the others as each part is used. Plania 1's start fails on the first commit that names a table its
   schema does not have (tried on PLA-I3-20: a log with one `domain_events` row stops main's code at start). Going
   back to Plania 1 therefore means restoring that backup, and losing what was written since.
3. Start the service on Plania 2's code (`pnpm build`, then restart the service as for any update). The first start
   replays the whole log, as before, and takes the first snapshot.

### What is new on the store

- **A new lobe, `<prefix>_snap`**, beside `<prefix>_log` and `<prefix>_ent`. It holds snapshots of the store's state:
  start-up loads the newest one and replays only the commits after it. `PLANIA_DEVVA_SNAPSHOT_EVERY` sets how many
  commits pass between two snapshots (default 1000; `0` takes none). A store with no `_snap` lobe, or an empty one,
  starts by replaying the whole log. A snapshot never touches the log; a backup of the log is still the whole store.
  `PLANIA_DEVVA_VERIFY=1` replays the whole log and ignores the snapshot.
- **New tables**, empty until a part is used: `domain_events`, `behaviours`, `scenarios`, `scenario_results`, `walks`,
  `walk_replays`, `walk_repairs`, `scenario_clips`, `level_landings`, `sketch_rounds`, `sketches`, `what_happens`,
  `deliberations`, `deliberation_runs`, `night_missions`, `simulated_users`, `simulated_user_results`.
- **New columns**: `tasks.fence` (default 0), `agent_runs.function`, `owner_profile.screen`. The store fills a default
  when a row is written, never when an old row is read: a row Plania 1 wrote has no value for these, and each reader
  takes the missing value as the default (fence 0, a run of the ten roles, the old screen). No table or column of
  Plania 1 is removed or changed.

### Everything new is off until you switch it on

With nothing switched on, Plania 2 behaves as Plania 1 does, with one difference you cannot switch off: agents are
woken by **the loop** (each pass reads the plan and queues the runs it wants) instead of the table of events
(`PLANIA_LOOP=on` by default; `shadow` and `off` are for diagnosis, and nothing wakes agents with `off`). A write
nudges a pass and does not wait for it.

Switch the parts on in this order, one product at a time, checking each before the next:

1. **La pantalla nueva** (the «…» menu, «Pantalla nueva»): the new home, Te toca with Pedir and Producto. Any time;
   off again puts every page back.
2. **El motor**, only if you want sealed runs: build `motor/` (`pnpm motor:test -- build --release` builds it inside
   Docker's `rust` image), run `plania-motor serve --state-dir <dir>` on the machine, set `PLANIA_MOTOR_DIR=<dir>` in
   `.env`, restart. Without it runs start through the wrapper as before. The image built that way is a Linux binary;
   the Windows build of the motor has never been compiled.
3. **Corridas selladas** (`settings.sealed`, Ajustes › Avanzado): build the product's image from
   `deploy/sealed/Dockerfile`, create its scenarios volume, then `verifiers` first and `all` later
   ([sealed-runs.md](sealed-runs.md)). Needs El motor.
4. **El mundo** (`settings.world.on`, Ajustes › Avanzado) for one product, once its behaviours are written in your
   words ([world.md](world.md)). The preview, the data copy (invented people; `real_data` only if you want your app's
   own data copied), hidden scenarios, proof clips and walks all hang from it, and so do the next steps.
5. **Cuatro funciones** (`settings.crew = functions`, Ajustes › Avanzado) for that product: planner, worker, verifier
   and tender instead of the ten roles ([functions.md](functions.md)). Switching back needs no data step.
6. **Cuándo me pregunta** (`settings.asking`, `PUT /api/projects/:slug/asking/:kind`): a lighter level per kind of work;
   «Solo si falla» needs the world on. Payments, deleting data, sign-in and releases stay «Siempre»
   ([asking.md](asking.md)). There is no page for it yet: the route is the way.
7. **Turno de noche** (`settings.night.share_pct` above 0, Ajustes › Avanzado): needs the world on and approved
   behaviours with hidden scenarios ([night-shift.md](night-shift.md)).
8. **Mantenimiento** (a cadence on the product's tender seat, on the four functions only) and **usuarios simulados**
   (`/api/projects/:slug/simulated-users`, with the world on and night plan left over) ([maintenance.md](maintenance.md)).

«Pensarlo mejor» and «Tres borradores» need no switch: they are started per ticket or per idea, and touch nothing
unless started ([deliberate.md](deliberate.md), [sketches.md](sketches.md)).

### What is not built

- **Step 11, twins of outside services (gemelos)**, is not built: the owner has not named the first service yet.
  Sketches and the tender's upkeep have the place where a twin would plug in (`src/sketches/twins.ts`), and both say
  plainly that there is none.

### Known limits

- No test runs a real `claude`, a real browser or El motor stopping a real container: all are injected fakes. The
  only real container is one in `test/sealed-runs.test.ts` (from the local `rust:1-slim-bookworm` image, skipped
  without it) and the only real data copy one in `test/world.test.ts` (on the local Postgres, skipped without it).
  No page of the new screen or of the Producto map has been checked in a browser. El motor's Windows code path
  (`#[cfg(windows)]` in `motor/src/`) has never been compiled.
- `test/canary.test.ts` was not run again after the loop replaced the table of events.
- The tender's allow-list and a function's allow-list narrow Plania's own tools only (`mcp__plania__*`), not the
  model's built-in tools. `propose_behaviour` does not cap a ticket's proposals at three on the server; the planner's
  prompt does.
- «Pensarlo mejor»'s uses in flight are lost on a server restart: the next use marks one failed once it is an hour
  old. Its runs are rows of `deliberation_runs`, not `agent_runs`, so Máquina and the usage pages do not count them.
- A night mission's delivery run, a simulated user's real walk and a real prompt trial have never run end to end.
- Simulated users have routes but no page. A part with simulated users and no approved behaviour does not show on the
  map. «Cuándo me pregunta», the night shift's missions, walks and starting «Pensarlo mejor» from the screen have
  routes and words (`ui/src/lib/`) but no page either.
- `finish` cannot scan a worktree branch's diff for secrets on this machine: it answers with the warning «secrets not
  checked» and goes on.
- With the screen switch off there is still one new entry in the «…» menu («Pantalla nueva») and one extra request
  (`GET /api/screen/setting`) before the home page draws.
- A loop pass still reads the whole plan after plan-changing writes (at most one pass per 100 ms). On a store of 640
  tickets and 4 900 events a write that comes alone is as fast as on Plania 1, but writes that come back to back are
  1.6 to 1.9 times slower ([plania-2.md](plania-2.md), "MCP write latency with the loop on").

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
