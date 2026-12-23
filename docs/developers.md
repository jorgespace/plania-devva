# Developing Plania

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

## Stack

- App: Hono on Node, one long-lived process on this machine (`scripts/dev.ts`, run as a service).
- DB: local Postgres, Drizzle over `pg`, one shared pool per process (`src/db/client.ts`).
- Screen: React SPA (Vite, shadcn/ui) in `ui/`, served by the same app; password login (argon2id + `plania_session` cookie).
- Agents: `POST /mcp` with `Authorization: Bearer <token>`: an agent token issued on screen (`/tokens`), or the
  static `MCP_BEARER_TOKEN` / `MCP_READ_TOKEN` from `.env`.
- CI: `POST /hooks/*` with `Authorization: Bearer <PLANIA_CI_TOKEN>`.

## Dev commands

```bash
pnpm dev     # API on 3738 (tsx watch) + Vite on http://localhost:5173 with hot reload
pnpm build   # typecheck server and UI, then build the SPA into dist/ui
pnpm start   # serve API, MCP and the built SPA on http://localhost:3737
pnpm test    # MCP, API, live-event, hooks, seed and backup tests; rebuilds this checkout's local plania_test_<hash> database each run
pnpm test:critical  # only the files in test/critical.txt, what CI requires on a pull request
pnpm test:exits     # each test file on its own without --test-force-exit; names any file that never exits
```

Running test files by hand, pass the package's flags: `node --import tsx --test --test-concurrency=1
--test-force-exit --test-timeout=300000 <files>`. Without `--test-force-exit`, a file that leaves a socket, pool or
timer open keeps its process alive after its last test, and the whole run waits on it for good (PLA-332:
`test/i52-vivo.test.ts` held a run for 72 minutes). `pnpm test:exits [files…]` finds such a file and names what is
still open; run it after adding a test that opens a server, a pool or a timer, and close what it names where it was
opened rather than leaning on force-exit.

### What CI runs, and what runs only here

PLA-210: CI is a short check, not the full suite. Run `pnpm test` on this machine before merging anything bigger than
a one-line fix; CI no longer does it for you.

| Where | What | When | About |
|---|---|---|---|
| `ci.yml` · Build and tests (ubuntu-latest) | `pnpm build` (both type-checks, the screen) + `pnpm test:critical` | every pull request; required | 2 min |
| `ci.yml` · Canary (ubuntu-latest) | `test/canary.test.ts`, beside the job above | every pull request; required | 2 min |
| `install.yml` | the real installer on clean Linux, macOS and Windows runners | pull requests that touch the installers, by hand, before a release | 6 min |
| `full.yml` · Full suite | every test file | by hand (Actions → Full suite → Run workflow), before a release | 15 min |
| this machine | `pnpm test`, every test file, including the macOS-only ones (`lsof`, keychain, file modes) | before a merge | 15 min |

The "Protect main" ruleset requires exactly two checks: `Build and tests (ubuntu-latest)` and `Canary (ubuntu-latest)`.

`test/critical.txt` holds the tests a broken change is most likely to trip and that a bad merge would hurt most. Keep
it short: a file earns its place by guarding something that breaks every project at once, and the whole list should
run in about a minute on a runner.

Port 3737 avoids the 3000 that product repos use. The server only listens on 127.0.0.1.
In dev, Vite proxies `/api` and `/mcp` to the dev API on 3738, so the service on 3737 keeps running.

Each checkout and worktree gets its own test database, `plania_test_` plus a six-character hash of the repo's absolute path,
so test runs in different worktrees can run at the same time. Tests only ever drop databases named `plania_test_*`, never `plania`.
Databases from deleted worktrees stay behind. To list and remove them:

```bash
psql -l | grep plania_test_
```

```bash
dropdb plania_test_3f9a2c
```

### Scanning a diff for personal data and secrets

`pnpm scan:diff` is a scan you can run on a diff before merging. It reports; it does not block anything. Flags, the JSON report, the local hash file, and the gitleaks pin are in [docs/scan-diff.md](scan-diff.md).

```bash
pnpm scan:diff <repo-path> [base]
pnpm scan:diff --json <repo-path> --base main --head HEAD
```

It prints `file:line` and a rule id. It does not print the matched value. Exit 0 when there are no findings, 1 when there is at least one, 2 when the scan does not finish (usage, git, or gitleaks). The allowlist is `~/.config/plania/scan-allowlist` or `PLANIA_SCAN_ALLOWLIST`: a literal value, `/regex/`, or `path:` entry per line.

## Lint, dead code and the seeded tests (PLA-I98)

- `pnpm lint` runs oxlint type-aware (`.oxlintrc.json`) and knip in production mode (`knip.json`) and compares what
  they find, per file and rule, with `config/lint-baseline.json`. More than the baseline fails, here and in the
  pull-request job; fewer passes, and `pnpm lint --update` locks the smaller counts in (it refuses a count that grew).
  A deliberate case says why: `// oxlint-disable-next-line <rule> -- <why>`.
- Plania's own rules are a JS plugin, `config/oxlint-plania.mjs`: writes through `writeTx`, only `ToolError` in tools,
  the server's clock in tools, no ticket keys, branch names or "sandbox" in words files.
- Import layers and `import/no-cycle` are lint rules too; `node scripts/import-loop.mjs` measures the loop, and
  [import-layers.md](import-layers.md) is the plan for pulling mcp and the runner apart.
- Generated-case tests print their seed and replay it: `PLANIA_FC_SEED` (loop properties, the lease model),
  `PLANIA_SIM_SEED` / `PLANIA_SIM_SEEDS` (the loop simulation), `PLANIA_LOAD_SEED` (the runner load test).

## Plania 2 on the MacBook: worktrees, a dev instance of its own, numbers

Plania 2 lands in four initiatives, not one long branch: `plania2-cimientos`, `plania2-mundo`, `plania2-bucle` and
`plania2-resto` (PLA-I83 to PLA-I86). Each has one integration branch cut from `main` and one pull request to `main`,
merged by the owner. Its tickets commit onto that branch (or onto a short ticket branch merged into it); there is no
pull request per ticket. Plania 1 keeps running from the main checkout as the service the owner uses every day, so
every Plania 2 ticket follows these rules (PLA-I83-1).

- **One git worktree per initiative or ticket**, outside the main checkout, for example
  `~/Developer/Projects/plania-wt-<name>`. Never check out an integration branch in the main checkout, and never
  install, build, restart or update anything there: the launchd service deploys from it.

  ```bash
  git -C ~/Developer/Projects/plania fetch origin
  git -C ~/Developer/Projects/plania worktree add ~/Developer/Projects/plania-wt-<name> -b jl/<name> origin/plania2-cimientos
  ```

- **The fork, read-only.** The Plania 2 design was first built on a fork. Its code is read from a remote named
  `devva` (`git remote add devva <the fork's URL, in the initiative's docs in Plania> && git fetch devva`). Remotes are
  shared by every worktree of the repository; that is fine, because nobody pushes to it.
- **Its own install.** Run `pnpm install --frozen-lockfile` inside the worktree before any other `pnpm` command.
  Never point `node_modules` at another checkout's with a symlink or a copy: a lockfile change on the branch would then
  run against Plania 1's packages, and an install in the worktree would rewrite them.
- **Its own `.env`**, written from `.env.example`, never copied from the main checkout's. `DATABASE_URL` names a
  database of the worktree's own, `plania_p2_<name>`, never `plania`. Create and migrate it once:

  ```bash
  createdb plania_p2_<name>
  pnpm db:migrate --database plania_p2_<name>
  ```

  Tests need nothing: each checkout already gets `plania_test_<hash of its path>` from `test/helpers.ts`.
- **Its own port**, never 3737 (the launchd service) nor 3738 (`pnpm dev:api` behind Vite). `scripts/dev.ts` rebuilds
  `dist/ui` only for 3737, so build first:

  ```bash
  pnpm build
  pnpm exec node scripts/with-env.mjs PLANIA_JOBS=0 tsx --env-file=.env scripts/dev.ts --port 3748
  ```

  It serves the API, `/mcp` and the built screen on `http://127.0.0.1:3748`. Pick a port no other worktree uses.
  Register the database and the server with `register_footprint` while they live, and release them once gone.
- **Memory.** The MacBook has 8 GB. Run one dev instance at a time, one test suite at a time, and stop the instance
  when you are done.
- **Numbers.** A ticket that writes a migration or an ADR reserves its number in Plania before writing the file:
  `reserve_sequence` with `name: "migration"` or `name: "adr"` and `task_key` the ticket. The first `adr` reservation
  passes `at_least: 9`, because the ADRs in `docs/adr/` stop at 0008 and the sequence knows nothing of the files.
- **`main` comes in by merge**, on the integration branch, never by rebase and never by a force-push.
- **The MCP contract holds.** `test/mcp-contract.test.ts` compares the MCP surface with the committed snapshot
  `test/mcp-contract.json`: every tool name, each tool's input fields with which are required, and every error code.
  It fails when one disappears, when an optional field becomes required, or when a tool that existed gains a required
  field. An addition fails too until `pnpm mcp-contract --add` writes it into the snapshot, so it shows up as a
  deliberate line in the diff. `pnpm mcp-contract` alone prints what differs and changes nothing; the script never
  removes an entry. When `main` is merged in and brings a new tool or code, the test fails until `--add` records it:
  that is intended. Never regenerate the snapshot from scratch on a branch that already carries Plania 2 code.

## Sealed runs on the Mac (PLA-I83-7)

`settings.sealed.runs` (`off` / `verifiers` / `all`) walls a run in with Claude Code's sandbox and deny rules, written
into its `--settings` file (`src/runner/sealed.ts`, `macWall`). The how-to, the exact block, the gaps and the owner's
password rule for the `plania` database are in [sealed-runs.md](sealed-runs.md); the decision is ADR 0010.

- With the setting off a run's settings file must stay byte for byte the same (`test/runner.test.ts`, "I83-7 check 7").
- After a major Claude Code update, re-run PLA-I83-2's `r2` and `r4c` before trusting the wall.

## Fencing (PLA-I83-6)

`tasks.fence` (migration 0081) counts the claims that gave a ticket to a holder: `claimInTx` bumps it on every
new-holder claim, the same session claiming again after its lease lapsed included, and the `claim.acquired` event
records the value. `writeTx`'s `emit` calls `assertFence` (`src/mcp/tx.ts`) before it writes a task event: a session
that held the ticket, never gave it up itself (no release, handoff or status move of its own since its claim), and lost
it to another session that holds a live lease now, gets `CLAIM_FENCED` and the whole write rolls back. It lost the
ticket when its claim's number is below the ticket's or when its claim is not the newest one, so claims written without
a number still fence by claim order. Never fenced: the owner's screen (`human`), system writes, a session that never
claimed the ticket, one whose lapsed lease nobody took, and one that let the ticket go itself. Only writes that emit an
event are checked; a heartbeat from a fenced session already gets `CLAIM_HELD`. The decision is ADR 0011; the tests are
`test/fencing.test.ts`, in `test/critical.txt`.

## The loop (PLA-I83-5, PLA-I85-1)

`src/runner/loop/` works out the runs that should exist from the plan's state and queues the missing ones
(`loopPass`, `src/runner/loop/act.ts`). It is the only source of state-driven wakes: the wake table is gone.
`PLANIA_LOOP` unset or `on` wakes; `shadow` records each difference as a `loop.diff` event and wakes nobody; `off` does
nothing. Nothing is queued while wakes are off (`PLANIA_JOBS=0`, unless `PLANIA_EVENT_WAKES=1`). [loop.md](loop.md) maps
every old wake rule to the state condition that replaces it, says when a pass runs and what it writes, and describes
the invariants and the seeded simulation (`test/loop-sim.test.ts`).

- **Tests.** `useTestEnv` sets `PLANIA_LOOP_WAIT=1`: a write awaits the pass it started, so read the queue right after.
  Call `loopSettled()` (from `src/runner/loop/act.ts`) in `beforeEach` and `after` before deleting rows, so a pending
  pass does not write into the next test. A deleted run is a turn never had and the loop wants it again: to say "it had
  its turn", end the run (`status = 'ok'`). A test that must choose when a pass runs sets
  `PLANIA_LOOP=off` in its process and calls `loopPass(db, now, { env })` itself with an env that has the loop on
  (`test/i60-a-la-vez.test.ts`). The loop's own tests are `test/loop-on.test.ts` (one per rule) and
  `test/loop-notify.test.ts` (the `NOTIFY plania_loop` path).
- **A new state-driven wake** is a want in `desired()` (`src/runner/loop/model.ts`), a `RuleId`, a `loop-on` test and a
  row in loop.md's rule table. If it reads a new event type, add the type to `LOOP_NUDGE_TYPES` so a write starts a
  pass. Never queue from a write hook again.
- **Write latency.** `scripts/measure-writes.ts` times `set_task`, `create_task` and `finish` through the MCP server on
  this checkout's test database (`MEASURE_WAKES=1` turns wakes on, `MEASURE_SETTLE=1` starts each write on an idle
  server). Copy it into a `main` checkout to compare; loop.md has the numbers.
- `loadLoopState` (`src/runner/loop/state.ts`) is one read-only repeatable-read transaction with a fixed number of
  queries; `test/loop-state.test.ts` fails if a larger plan makes more queries. Keep every new read bounded by status, a
  time window or a set of ids, and write a query that embeds `src/state/workable.ts`'s fragments in plain SQL: a Drizzle
  select list drops the table name, and an unqualified column inside the fragments' subqueries binds to the wrong table.
- `loop.diff` is not activity (`src/state/activity.ts`): a new feed, activity count or "last activity" read leaves it
  out with `isActivity`.
- `scripts/loop-measure.ts` measures a pass on its own `plania_test_*_loop` database, seeded at twice the live plan, and
  drops it after.

## The baseline: measuring Plania 1 (PLA-I83-3)

`scripts/baseline.ts` measures Plania 1 from the plan's own records, so what Plania 2 changes is measured against
numbers, not claimed. The definitions at the top of the script are the contract: they are the fork's word for word, so
a baseline taken here and one taken on the fork mean the same thing. Per project and overall it reports:

| Measure | What it counts |
|---|---|
| Accepted | Tickets that landed: status Merged, Released or Done |
| Runs per accepted | Agent runs that started, per accepted ticket; also the runs on the accepted tickets alone |
| Sent back | Share of deliveries (each move into In review) sent back: out of In review to Ready, In progress or Backlog, or returned by El Probador or QA |
| Idea to first delivery | From an idea's creation to the first delivery of what it was promoted to: median, mean, and ideas still waiting |
| Owner per accepted | The owner's approvals, answers and accepts on screen (`owner.click`), per accepted ticket; send-backs and requests are listed apart. A project with no `owner.click` events is counted from the screen's own writes and marked estimated (`*`) |
| Tokens per accepted | Reported tokens (`token_usage`, input + output + cache) on the accepted tickets, per accepted ticket; also all reported tokens per accepted ticket |
| Max live | The most runs live at the same moment, and when |

**Running it on the real database is the owner's step; an agent never does.** Take it before Cimientos merges, so the
numbers are Plania 1's. From the Cimientos worktree, with the service left running:

```bash
pnpm baseline --database plania                        # every project, DATABASE_URL from .env pointed at plania
pnpm baseline --database plania --project plania       # one project
pnpm baseline --database plania --out ~/baselines/plania1.json
pnpm baseline --database plania --json > plania1.json
```

A worktree has no `.env` of its own. The script reads `.env` from the checkout it runs in when there is one; without
it, give the whole address instead of `--database`: `pnpm baseline --url postgres://<user>@localhost:5432/plania`.

Where the output goes:

- The terminal gets a short table: one row per project, then the overall row.
- The full JSON (`generated_at`, `overall`, and `projects`, each with every measure) is written to `--out`, by
  default `baseline-<YYYY-MM-DD>.json` in the folder you run it from. The file is git-ignored; keep it outside the
  repo if it should outlive the checkout.
- `--json` prints the JSON to the terminal instead and writes no file.
- `--database <name>` reads another database on the server `DATABASE_URL` names (the same flag `pnpm db:migrate`
  takes); `--url` reads any address.

How it stays harmless: it opens its own connection (not the service's pool), read-only at the session
(`default_transaction_read_only=on`), so any insert, update, delete or DDL on it fails with SQLSTATE `25006`. It reads
everything in one repeatable-read, read-only transaction, so the five reads see one moment even while the service
writes, and a read-only snapshot blocks no writer. A database with no migration record or no project is refused; a
missing one is a connection error, and the script never creates a database. `test/baseline.test.ts` proves all of it
on test databases: every table's fingerprint is unchanged after the script runs, its connection refuses a write with
`25006`, and a missing or bare database is refused and left as it was. It reads whole tables for the chosen projects,
with no paging; for one owner's plan that is a few seconds at most.

## Measuring a kit change: replay and compare (PLA-I96-6, PLA-I96-7)

A change to `kit/` (a role prompt, a skill, a context template) is measured before it ships: the same past tickets
are built again with the kit at two commits, and the two results are compared. Nothing here touches the real plan.

**The cases.** Each case is one past delivery: the repo, the commit the work started on, the ticket's title, scope
and checks, the role, and the commands that prove it (`verify`). Real cases come from real products, so they never go
into this repo: keep them in a folder of their own (for example `~/.plania/replay/cases`) and pass it with
`--cases-dir`. `scripts/replay-capture.ts` writes one from a delivered ticket. A case is good when every verify
command passes on its own delivered commit and it holds no secret or customer data; check it with the diff scanner
(`docs/scan-diff.md`) before using it.

**One replay** (`pnpm replay`) starts each run as the runner does: the runner's own `claudeArgs`, its system prompt
from `kit/roles/<role>.md`, the role's default skills as a plugin, the deny settings and isolation. Its Plania is a
fake MCP server (`scripts/replay-plania.ts`) with the real server's tools and instructions: it answers from the case
(`plania.answers` replaces an answer), records every call, and touches no database. Tokens are counted by the same
helper as the runner (`src/lib/run-tokens.ts`): every kind, the run's own. The result is a JSON file in
`replay/results/` (git-ignored).

```bash
pnpm replay --cases-dir ~/.plania/replay/cases --trials 3 --dry-run       # print the commands, start nothing
pnpm replay --cases-dir ~/.plania/replay/cases --case <id> --trials 1     # one case end to end
pnpm replay --cases-dir ~/.plania/replay/cases --kit-dir /path/to/kit      # another kit/ tree
```

**The compare** (`pnpm kit:compare`) runs the replay set once per commit, each against this repo's `kit/` as it was
at that commit (written to a temp folder with `git archive`), three trials per case by default:

```bash
pnpm kit:compare <commit a> <commit b> --cases-dir ~/.plania/replay/cases
pnpm kit:compare <commit a> <commit b> --cases-dir ~/.plania/replay/cases --case <id> --trials 3 --model sonnet
pnpm kit:compare --from replay/results/<a>.json replay/results/<b>.json   # two results already on disk
```

The report puts both side by side: pass rate, pass^k (cases that passed every trial), turns, every token kind
(input, output, cache read, cache write and their total), list-price cost and minutes, each as a mean per trial ±
its standard deviation. The verdict:

| Case | Verdict |
|---|---|
| The pass-rate gap is larger than the noise floor, 1/√(cases × trials) (about 12 points for 25 × 3) | The higher pass rate wins |
| Same score (gap inside the floor), and one side used fewer tokens by more than twice the standard error | That side wins: the same score with fewer tokens |
| Anything else | No difference seen |

The report is markdown, written next to the results (or `--out`). Attach it to the ticket as a Plania doc
(`attach_doc`): the numbers live in the plan, not on one machine. Every trial is a real `claude -p` run: 25 cases ×
3 trials × 2 commits is 150 runs, a large share of a plan's week, so start with a few cases and say what you ran.
`test/i96-kit-compare.test.ts` checks the verdict on made-up results, among them a shorter prompt with the same pass
rate winning on tokens.

## Pensarlo mejor (PLA-I86-5)

For a ticket at «Siempre», the owner (the step ficha's button, through a route) or a planner's run on its own ticket
(the `deliberate` tool) starts a use: two or three tool-less, session-less drafts from different sides, run one after
another, one critic, one judge, ordered and checked in `src/runner/deliberate/`, with the sides and rubric in
`kit/deliberate/`. Every run goes through the run wrapper; Plania stops one past four turns, and a memory check comes
before each. The result reaches the owner as one human-only question of at most two options.
[deliberate.md](deliberate.md) covers what each run is given, the checks, the caps and who may start a use.
`test/deliberate.test.ts` uses fake engines and a fake wrapper.

## Cuándo me pregunta (PLA-I86-10)

`settings.asking` is the owner's level per kind of work, «Siempre» or «Al final». Everything is in
[asking.md](asking.md).

- Tests inject git with `setAskingDeps`.

## Mantenimiento (PLA-I86-8)

The tender's scheduled pass is `src/runner/tender/` (its jobs decide what the run is asked; git is injected), and the
prompt trial is `scripts/kit-trial.ts` (`pnpm kit-trial`, started by a person, with an injectable engine and git).
Everything is in [maintenance.md](maintenance.md).

- `test/maintenance.test.ts` covers the tender and a tidy-up held like any change; `test/kit-trial.test.ts` covers the
  replay set's prompt cases and the trial's verdict with fake engines only, with `PLANIA_MACHINE_CHECK=0`. A test never
  starts a real `claude`.

## Runner workers on other machines (PLA-I60-8)

The runner can start runs on a second machine. The worker there has no database connection: admission stays the
server's one transaction (src/runner/runner.ts `admit` with `opts.remote`), so run locks, caps and the one-active-run
index hold exactly as they do on one machine. Code: `src/runner/remote.ts` (server), `src/runner/remote-worker.ts`
(worker), `src/runner/remote-hosting.ts` (which runs may go there), `src/api/runner-remote.ts` (the routes).

1. Apply migration 0096 (runner_workers gets `remote`, `projects`, `token_hash`, `root`, `serving`) **before** the code
   that reads it: every admission reads those columns, also with no remote worker, and fails without them.
2. On the server, set `PLANIA_REMOTE_MCP_URL` to the LAN MCP address the other machine reaches (e.g. the LAN HTTPS
   endpoint, `https://<host>:8443/mcp`). Without it the admit route answers 503 `REMOTE_MCP_URL_MISSING`; plain http
   (except to localhost) answers 503 `REMOTE_MCP_URL_NOT_HTTPS`, because each launch carries the run's own token. The
   worker refuses a `PLANIA_SERVER_URL` that is not https for the same reason.
3. Issue the worker's token (shown once; the server keeps its sha256):
   `pnpm worker:token mini:main --machine mini.local --project tienda [--project …] [--capacity 2]`.
   `pnpm worker:token mini:main --revoke` takes it back.
4. On the other machine, with this repo checked out and the hosted projects cloned:
   `PLANIA_SERVER_URL=https://<host>:8443 PLANIA_WORKER_ID=mini:main PLANIA_WORKER_TOKEN=plw_… PLANIA_WORKER_REPOS=tienda=/path/to/tienda pnpm worker`.
   Optional: `PLANIA_WORKER_MAX_RUNS` (default 2), `PLANIA_WORKTREES_ROOT` (default `~/plania-worktrees`), `CLAUDE_CODE_BIN`.

The routes, each behind the worker's own token (`Authorization: Bearer plw_…`; no other token opens them):

| Route | Body | Answer |
|---|---|---|
| `POST /api/runner/admit` | `worker, capacity, projects, free_mb, free_disk_gb, root, home` | `launches` (copy to make, run files, command, args, the run's own token) and `ended` |
| `POST /api/runner/heartbeat` | `worker, live: [{run_id, pid, log_path}]` | `stop` (asked from the screen), `gone` (reaped here) |
| `POST /api/runner/finish` | `worker, run_id, exit, log` or `worker, run_id, failed` | `finished`; a second call writes nothing |

While the worker is fresh (seen in the last 2 minutes) the runs of its projects that can run there are its own, and this
server's admission leaves them queued. Runs that need this machine stay here: QA, sketches, skill trials, sealed
runs, delivery questions and logo marks. A remote run carries Plania's MCP only (no seat connections,
whose keys stay here), and a build there uses that machine's own env files and database (no Taller copy database, no
test variables, no heavy-work queue). A worker that stops calling loses its runs as `worker lost` after its leases run
out, and its projects come back to this server.

What the worker serves, and its limits:

- It serves the projects it names in each admit (`PLANIA_WORKER_REPOS`) that its token allows (`serving`). A project the
  token allows but the worker has no copy of stays this server's. The capacity is the one set with the token; the worker
  can ask for fewer runs, never more.
- Memory is read the way the server reads its own (`availableMemoryMb`). Leases are renewed on a 30-second timer, also
  for an admitted run whose copy is still being made, and after `stop()` until every live run has finished. A finish the
  server did not take (network error, 5xx) is sent again with backoff.
- Run files travel inside the launch: text with two marks the worker fills (`{{PLANIA_RUN_TMP}}`, its temp folder, and
  `{{PLANIA_ROOT}}`, its own Plania checkout, where the hook scripts live), anything else as base64. Files over 2 MB
  are left out. Images attached to a ticket are not sent: a remote run reads them only if the same path exists there.
- Hook scripts run with that machine's `node` and `gitleaks`: install them there as on the server.
- Only an admit marks the worker as seen. A worker whose admits fail, or that was stopped and is only finishing its
  last runs, goes stale after 2 minutes and its projects' runs come back to this server.
- The company and project switches and deleting a project reach remote runs through `stop_requested`; the worker's
  next heartbeat stops them, and a stop asked while a run's copy is made means it never starts. Deleting a project
  waits for their end.
- A worker restart does not reattach runs it had started: their processes keep going but nobody heartbeats them, and
  they end as worker lost on the server, which also revokes their MCP token. A revoked worker token (401 on the
  heartbeat) stops every run the worker has.
- The worker's log path is never stored here: at finish the server keeps its own copy of the stream in its run log
  folder, which the screen reads (the Preguntar trail).
- A session is resumed only on the machine that has it: a remote run's session is recorded as `<worker>:<folder>`.
- What a remote run does not get, by design: a Taller build uses that machine's own env files and database (no
  `_taller` copy database, no test variables, no heavy-work queue), so point that machine's env files at a
  development database. The finish checks that read the run's git copy (a kit pack left in the diff, a product
  owner's uncommitted code handed to Taller) do not run, because the copy is not on this machine.

Tests: `test/i60-remote.test.ts`; the load test (`PLANIA_LOAD=1 … test/runner-load.test.ts`) runs one remote-mode
worker next to four local admitters.
