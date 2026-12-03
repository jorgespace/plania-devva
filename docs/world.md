# El mundo: preview, data copy and hidden scenarios (PLA-I3-8)

Step 8 of Plania 2. For a product whose owner turns it on, each change gets:

- a **preview**: the product at the version before the change and at the change's head, as two throwaway worktrees;
- a **data copy**: a database of its own, filled with invented people (the app's real data only if the owner says so);
- **hidden scenarios**: tests a verifier writes from the owner's approved behaviours before any worker starts. The
  worker never reads them, and the ticket reaches In review only when each one failed on the old version and passed
  on the new one.

Code: `src/world/` (records, people, template, settings, admission, the world itself), `src/mcp/world.ts` (tools),
`src/api/world.ts` (the owner's routes). Tests: `test/world.test.ts`.

## The setting

`settings.world`, in the settings registry like `sealed`. Owner-only as a whole: an agent's `set_project` with any
`world` value, `null` included, gets `INVALID_FILTER`.

| Key | Default | Meaning |
|---|---|---|
| `on` | off | Off (or unset): the project flows exactly as before. No ticket is held, no gate applies, no data step is needed. |
| `real_data` | off | Off: the data copy is filled from the template with invented people and the app's database is never opened. On: the copy is a dump of the app's local database. |
| `people` | 12 | How many invented people (1 to 200). |
| `seed` | the ticket's key | The seed of the invented people. The same seed always gives the same people. |
| `template` | `DEFAULT_TEMPLATE` | The data template (below), up to 20 000 characters. |

## Records

Three tables in `src/db/schema.ts`, each linked to its ticket (deleting a project or ticket removes them through
`FOREIGN_KEYS` in `src/mcp/project.ts`). An existing store needs no data step: the tables start empty.

| Table | Written by | Holds |
|---|---|---|
| `behaviours` | The owner's screen (approved as he writes them), or an agent recording his words (`proposed` until he approves) | `text`, `state` (proposed, approved, retired), who recorded it, when it was approved |
| `scenarios` | A verifier run only | `behaviour_id`, `steps` (intent, plain lines), `check` (one fixed command that exits 0 when the behaviour holds), the run |
| `scenario_results` | A verifier run only | `scenario_id`, `version` (old or new), `commit`, `passed`, `note`, the run |

A scenario is never edited. To change one, the verifier writes a new one.

## Who may do what

The server decides who the caller is (`callerOf` in `src/world/records.ts`). It never trusts the actor a caller sends.

- **Owner**: the screen's cookie (`/api/projects/:slug/world/:key`). Reads everything, the hidden parts included.
  Adds behaviours, which are approved as he writes them, and approves or retires the ones an agent recorded.
- **Verifier**: an MCP connection whose run token (`run:<id>`, `src/auth/run-tokens.ts`) names a live run of role
  `qa`, on the work lane, not a trial, on this project, and on this ticket when the run has one. The
  `x-plania-run` header is not used, because anyone can send it.
- **Worker**: everyone else. That includes agent tokens, static tokens and other runs.
  - `write_scenario` and `record_scenario_result` answer `VERIFIER_ONLY`.
  - `propose_behaviour` records a behaviour as `proposed`. No agent can approve one.

## The order: scenarios before any worker

Two pieces express the order as a state condition. Neither uses the wake table.

- **Admission** (`worldHolds` in `src/world/admission.ts`, called from `admit` in `src/runner/runner.ts`).
  - It holds a work-lane run on a ticket with held code `scenarios`, as long as the project has the world on and the
    ticket has an approved behaviour without a scenario.
  - The roles qa, product-owner and asistente are never held.
  - On the first hold it queues the project's verifier seat (role qa) for the ticket. It queues it only once for each
    approval, so a verifier that ended without writing becomes a card for the owner instead of looping.
  - Once every approved behaviour has a scenario, the worker is admitted as before.
- **The loop's model** (`src/runner/loop/model.ts`, rule `scenarios-first`).
  - A workable ticket with pending scenarios wants the verifier instead of its worker.
  - `turnOf` makes it the verifier's turn. After the verifier has run without writing, it is the owner's turn.

## The proof gate

- **Versions.** "Old" is the commit the change branched from: the merge base of the ticket's branch with
  `origin/<start branch>`, or with `<start branch>` when there is no remote. "New" is the head of the ticket's
  branch, read from `origin/<branch>` first. Both come from `changeRefs` in `src/runner/trial.ts`, the same reading a
  skill trial uses.
- **Recording a result.** `record_scenario_result` checks that the commit is the named version's
  (`SCENARIO_WRONG_VERSION`), and answers `WORLD_UNAVAILABLE` when the versions cannot be read. It stores the result and
  emits the domain event `scenario.passed` or `scenario.failed` in the same write. The event payload holds ids only.
- **Proof.** A scenario proves its behaviour when its latest old result failed and its latest new result passed.
  - A scenario that passes on the old version is answered `rejected: "passes_on_old"` and never counts.
  - A ticket with approved behaviours cannot move to In review by an agent (`finish`, `set_task`, `batch`) until each
    approved behaviour has a proven scenario: `SCENARIO_NOT_PROOF`.
  - That error names each behaviour, by id and the owner's text, and says where it stands. It never names a step.
  - The owner's own moves are not gated, as with evidence.

## Hiding

A scenario's steps, check and result notes leave the server only to the verifier and to the owner's screen.

- **Tools.** `list_behaviours` gives a worker each behaviour's text, state and status (waiting_owner,
  waiting_scenarios, unproven, failing, not_proof, proven, retired) and how many scenarios it has, nothing more.
- **Prompts.** A worker's run prompt gets the same: when a scenario failed on its branch, which behaviour failed.
- **Events.** Event and domain-event payloads carry ids, versions and pass/fail only.
- **Other reads.** Export, search, digest, context and resume read none of the new tables.
- **Screen routes.** The owner's route sits behind the session cookie, which a Bearer never opens.
- **The test.** `test/world.test.ts` puts a marker string in a scenario's steps, check and note. It then reads
  everything a worker can, with a run token and with a static token, and checks the marker appears nowhere:
  - every read-only MCP tool;
  - `start`, `get_context`, `list_events` and `get_digest`;
  - the worker's prompt block;
  - every event and domain event;
  - the `/bot/v1` routes, the export routes and the owner's route with a Bearer.

## The preview and the data copy

`open_world {project, key}` (any agent working the change) and `close_world`.

- **Preview.** Two detached worktrees under the runner's worktree root: `<slug>/_mundo-<key>-antes` at the old
  version and `<slug>/_mundo-<key>-nuevo` at the new one. They are made with `addTrialCopy`, like a skill trial's copy.
  They are never the owner's checkout and never the ticket's own worktree.
- **Data copy.** Made when `settings.capture.database` names the app's database variable.
  - Name: the app's local database name plus `_mundo_<key>` on the same local Postgres.
  - Refused, with `WORLD_UNAVAILABLE` and reason `not_local`, when that database is not local Postgres or is named
    `plania`.
  - Without real data, it is created empty from the server's `postgres` database (the app's database is never
    opened). The new version's `migrate_command` then runs with the variable pointing at the copy, and the filled
    template is loaded in one transaction.
  - With `real_data` on, it is a `pg_dump` of the app's local database instead.
- **Footprints.** Each worktree and the database are registered footprints, with their teardown, and released by
  `close_world`. Worktree footprints need a POSIX path, so on Windows they are reported as warnings instead.

## The data template

Plain SQL, run on the migrated copy in one transaction.

```sql
create table if not exists clientes_demo (id text primary key, nombre text, correo text);
-- plania:each person
insert into clientes_demo values ('{{person.id}}', '{{person.name}}', '{{person.email}}');
-- plania:end
select {{people.count}};
```

- A block between a line `-- plania:each person` and a line `-- plania:end` is written once per person.
- Inside a block, `{{person.FIELD}}` is that person's value with single quotes doubled, so it goes between quotes.
  FIELD is one of `n`, `id`, `first`, `last`, `name`, `email`, `phone`, `birthdate` (YYYY-MM-DD) and `city`.
- Anywhere in the template, `{{people.count}}` is the number of people and `{{seed}}` is the seed.
- Any other `{{…}}` is refused (`template_invalid`), so a typo never reaches the database.
- With no template, `DEFAULT_TEMPLATE` creates and fills a table of its own, `plania_people`.

Invented people (`src/world/people.ts`) are made on the machine with no network:

- Names and cities are built from syllables, so they belong to nobody.
- Emails are at `example.com`, phones are in `555-01xx` and birthdates fall between 1950 and 2005.
- A seeded generator (mulberry32 over a SHA-256 of the seed) gives the same people in the same order on every
  machine.

## Video de prueba: the verifier's clip (PLA-I3-10)

Per approved behaviour, a clip under 30 seconds that the owner watches on the delivery card: the old version failing
on the left, the new one passing on the right, the behaviour's text as caption, «Lo revisó otro agente, no el que lo
construyó», and «Nada más cambió: N de N siguen bien». Code: `src/world/clips.ts` (rules and the owner's read),
`src/captures/clip.ts` (format and storage), `src/mcp/clip.ts` (`record_clip`), `ui/src/lib/video-prueba.ts` (the
card's block and words), `ui/src/components/corriente/video-prueba.tsx` (the player). Tests: `test/world-clip.test.ts`,
`test/video-prueba-ui.test.ts`.

**The stored form: paired frames, not a video file.** The machine has no video encoder (no `ffmpeg` on the path, no
encoder package in the repo) and Plania adds no dependency, so a clip is an ordered set of frames. Each frame is two
PNGs, the old version and the new one at the same moment, and how long it stays on screen (`ms`). The manifest is the
`frames` column of the `scenario_clips` row: `[{ms, old: {file, width, height, bytes}, new: {…}}]`. The PNGs are stored
like stills: in the capture folder (`PLANIA_CAPTURES_DIR`), under `<slug>/clips/`, named by their sha256. The stills'
prune only touches PNGs at the top of `<slug>/`, so it never removes a clip's frames. The card plays the frames in
order with their timings.

**Who records it.** `record_clip {project, key, behaviour_id, old_result_id, new_result_id, frames}`, enforced by the
server:

- Only a verifier: the run token rule of `callerOf` (a live run of role qa, on the work lane, not a trial, on this
  project and this ticket). Anyone else, an agent token or a worker run included, gets `VERIFIER_ONLY`.
- Never the run working the change: a verifier whose run session holds the ticket's claim gets `VERIFIER_ONLY` with
  reason `built_by_this_run`.
- It cites the proof it shows: `old_result_id` and `new_result_id` must be results of one scenario of that behaviour,
  the old one failing and the new one passing, each the latest of its version (the proof rule above). Otherwise
  `CLIP_NOT_PROOF` with the reason (`result_not_found`, `different_scenarios`, `other_behaviour`, `old_not_failing`,
  `new_not_passing`, `not_latest`).
- The behaviour must be approved and of the ticket (`BEHAVIOUR_NOT_FOUND`, `BEHAVIOUR_NOT_APPROVED`).
- Refused with `CLIP_INVALID` and reason `real_data` when the project's world copies the app's real data: a clip shows
  invented people only.

**The format, checked on upload** (`checkClip`, from the bytes and timings; `CLIP_INVALID` with the reason):

| Rule | Reason when broken |
|---|---|
| 1 to 60 frames | `no_frames`, `too_many` |
| Every frame has an old side and a new side, each a PNG file in the change's video folder | `one_sided`, `not_png` |
| Each side at most 3 MB | `too_big` |
| Each frame 100 to 10 000 ms, a whole number | `timing` |
| Under 30 seconds in all (30 000 ms is refused) | `too_long` |
| Not the same picture on both sides in every frame | `one_sided` |

The verifier saves the frames, taken from the change's preview (`open_world`) with its invented people, as PNG files in
the change's video folder, `<worktrees root>/<slug>/_mundo-<KEY>-video/`, and names them relative to it. A path outside
that folder is not read. The caption is never sent: the card shows the behaviour's own text.

**«Nada más cambió: N de N».** Counted when the owner's screen reads the clip, over the ticket's other approved
behaviours (not the clip's own): every scenario of theirs whose latest old result failed and that has a new result
counts in the total; it counts as fine when its latest new result passed. When fewer than all are fine, the card says
«Ojo: solo N de M siguen bien». When there is nothing to count, the line is not shown.

**Reading it.** Only the owner's screen, behind the cookie:

- `GET /api/projects/:slug/world/:key/clips` gives `{on, clips}`: per approved behaviour its latest clip, with the
  caption, frames (image links), duration, `current` (the cited results are still its proof) and `others` (the count
  above, or null). Without the world it gives `{on: false, clips: []}`.
- `GET /api/projects/:slug/world/:key/clips/:id/:n/:side.png` gives one frame's `old` or `new` PNG.

The card shows only clips that are current. No MCP tool reads a clip. The `clip.recorded` event names the behaviour
and the clip's id only, so a worker learns that a clip exists and nothing more. `test/world-clip.test.ts` repeats the
hiding scan with a marker inside every frame's bytes and in the scenario's steps, check and note: every read-only tool
with a worker run token and with an agent token, `start`, `get_context`, `list_events`, `get_digest`, the worker's
prompt block, every event and domain event, and the `/bot/v1` and export routes. The owner's clip routes refuse a
Bearer.

Nothing changes without the world: the card asks for the clips, gets none, and shows no clip block. An existing store
needs no data step, since `scenario_clips` starts empty. Stills, El Probador's before and after, and Pedir ajuste are
unchanged.

## Not covered yet

- The verifier is the project's QA seat, started as a work-lane run with trigger `qa` and its own reason. Its prompt
  carries the world's instructions. No real `claude` run has written a scenario yet; the tests use fakes.
- Running a scenario's check against the preview is the verifier's job, from its shell. Plania records the results it
  reports and checks their commits, but does not run the check itself.
- No screen page uses the owner's routes yet. They are the routes a later page will call.
- A worktree footprint on Windows is a warning, as with every worktree footprint there.
- No real verifier run has recorded a clip yet. The tests build frames from bytes and launch no browser. Taking the
  frames (a headless browser on the two previews) is the verifier's job, from its shell. The change's video folder is
  not removed by `close_world`; the frames it holds are copies, since the clip's frames live in the capture store.
- A delivery is not held back for a missing clip: the proof gate above is what holds In review.
