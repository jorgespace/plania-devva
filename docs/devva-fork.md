# What this fork does differently

This repository is the devva fork of Plania. Upstream (https://github.com/Jorg3L3on/plania) keeps its data in Postgres; here a devva
engine is the only store. The other docs come from upstream and are kept as they are so a merge stays easy: **where they
name a migration, `pnpm db:migrate`, `psql`, `pg_dump` of the `plania` database, a row trigger, an advisory lock or
`NOTIFY`, read this page instead.**

| Upstream | Here |
|---|---|
| Migrations `0080` to `0111` | None. `src/db/schema.ts` names the tables, columns and defaults; the store reads it at start |
| Migrations that change stored rows (`0105`, `0111`) | `pnpm devva:stored-fixes`, run by the owner ([upgrading.md](upgrading.md)) |
| A column added to old rows | Filled on read with its literal default, else null (`completeStored`, `src/store/defaults.ts`) |
| A table dropped by a migration | Listed in `RETIRED_TABLES` (`src/store/devva.ts`): its rows stay in the log and are skipped at start |
| Row triggers that write `domain_events` | `deriveDomainEvents` (`src/store/domain-events.ts`), in the same commit |
| The write transaction and its advisory lock | One serialized writer ([ADR 0902](adr/0902-one-serialized-writer.md)) |
| `NOTIFY plania_loop` | Not needed: one process writes, and `nudgeLoop` runs in it |
| Sealed runs: Claude Code's sandbox on the Mac | The same on a Mac; a container through El motor where `PLANIA_MOTOR_DIR` is set; with neither, a run that must be sealed does not start ([sealed-containers.md](sealed-containers.md)) |
| CI workflows | None: tests run by hand |

A product's own Postgres (test copies, each initiative's test database, Camino) is still Postgres, as upstream.

## Tests

Tests use the devva engine that `DEVVA_HOST`, `DEVVA_PORT` and `DEVVA_TOKEN_FILE` name (the same defaults as the
server: `127.0.0.1:2505`, `~/.config/plania/devva-token`). Each test file writes to lobes of its own, named `t_` plus a
hash of the checkout's path and the file, and empties them before and after (`test/helpers.ts` `resetTestStore`), so
test runs in different worktrees can run at the same time and never touch the `plania` lobes. Tests of the install,
the restore and the uninstall use throwaway prefixes of their own and empty them too. The engine cannot drop a lobe,
so empty lobes stay behind: use a throwaway engine for tests (its own compose project and volume, another
`DEVVA_PORT` and token file) if they bother you in the real one. With `SEXTANT_URL` set, one search test uses real
embeddings. One crash test restarts the engine and runs only when `DEVVA_TEST_CONTAINER` names its container.

Tests of another project's Postgres database (a product's test copy, the Máquina inventory) still need a local
Postgres, and skip with their reason when none answers.

Upstream's tests arrange and read rows with SQL. `resetTestDb` (`test/helpers.ts`) runs that SQL on an in-process Postgres
(PGlite, `test/pg-bridge.ts`) that mirrors the test store, and writes what a statement changed back to the store, so a
test merged from upstream needs only its types changed: `pg.Client` becomes `TestDb`, a Drizzle query on the handle goes
through `sqlDb()`, and `db.transaction(fn)` is `inTx(fn)`. New tests here use `resetTestStore`.

### Scanning a diff for personal data and secrets

`pnpm scan:diff` is a scan you can run on a diff before merging. It reports; it does not block anything. Flags, the JSON report, the local hash file, and the gitleaks pin are in [docs/scan-diff.md](scan-diff.md).

```bash
pnpm scan:diff <repo-path> [base]
pnpm scan:diff --json <repo-path> --base main --head HEAD
```

It prints `file:line` and a rule id. It does not print the matched value. Exit 0 when there are no findings, 1 when there is at least one, 2 when the scan does not finish (usage, git, or gitleaks). The allowlist is `~/.config/plania/scan-allowlist` or `PLANIA_SCAN_ALLOWLIST`: a literal value, `/regex/`, or `path:` entry per line.


### El motor (PLA-I3-6)

`motor/` is the Rust run supervisor ([ADR 0901](adr/0901-el-motor-supervises-runs.md)). Nothing Rust is installed on
the machine: `pnpm motor:test` builds and tests the crate inside Docker's official `rust` image (the crate is mounted
read-only, the container is named `pla-i3-6-motor-<pid>` and removed when it ends). `pnpm motor:test -- build
--release` runs any other cargo command the same way. Plania uses the motor only when `PLANIA_MOTOR_DIR` names its
state directory and a motor answers there; otherwise runs go through `wrapper.mjs` as before.


## The baseline: measuring Plania 1

`scripts/baseline.ts` (PLA-I3-2) measures Plania 1 from a store's own records, so what Plania 2 changes is measured
against numbers, not claimed. It opens the store read-only and reads through the store port: it adds no commit, and
leaves the projection and its watermark as they are (`test/baseline.test.ts` proves it on `t_*` stores). Per project
and overall it reports:

| Measure | What it counts |
|---|---|
| Accepted | Tickets that landed: status Merged, Released or Done |
| Runs per accepted | Agent runs that started, per accepted ticket; also the runs on the accepted tickets alone |
| Sent back | Share of deliveries (each move into In review) sent back: out of In review to Ready, In progress or Backlog, or returned by El Probador or QA |
| Idea to first delivery | From an idea's creation to the first delivery of what it was promoted to: median, mean, and ideas still waiting |
| Owner per accepted | The owner's approvals, answers and accepts on screen (`owner.click`), per accepted ticket; send-backs and requests are listed apart. A project with no `owner.click` events is counted from the screen's own writes and marked estimated (`*`) |
| Tokens per accepted | Reported tokens (`token_usage`, input + output + cache) on the accepted tickets, per accepted ticket; also all reported tokens per accepted ticket |
| Max live | The most runs live at the same moment, and when |

**Running it on the real store is the owner's step; an agent never does.** From the main checkout, with the `.env`
the service uses (it names `PLANIA_DEVVA_PREFIX` and the engine), and the service left running:

```bash
pnpm baseline                      # every project
pnpm baseline --project plania     # one project
pnpm baseline --out C:\baselines\plania1.json
pnpm baseline --json > plania1.json
```

Where the output goes:

- The terminal gets a short table: one row per project, then the overall row.
- The full JSON (`generated_at`, `overall`, and `projects`, each with every measure) is written to `--out`, by
  default `baseline-<YYYY-MM-DD>.json` in the folder you run it from. The file is git-ignored; keep it outside the
  repo if it should outlive the checkout.
- `--json` prints the JSON to the terminal instead and writes no file.
- `--prefix <prefix>` reads another store than the one `.env` names. A prefix with no lobes or no commits is refused.

The script opens the store read-only (`readOnly` in `DevvaOptions`): it replays the commit log into memory and writes
nothing to the engine, neither a commit nor the projection or its watermark, even when the projection lags the log
(a normal start would bring it level). It reads the whole log, so on a large store it takes a few seconds; the
service keeps running meanwhile. A prefix with no lobes is refused, never created.
