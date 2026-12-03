# Developing Plania

## Stack

- App: Hono on Node, one long-lived process on this machine (`scripts/dev.ts`, run as a service).
- Store: a devva engine on this machine (`deploy/devva/`). Every write is one record in a commit log; the server
  keeps the rows in memory, rebuilt from that log at start (`src/store/devva.ts`). There is no SQL database and there
  are no migrations: `src/db/schema.ts` names the tables, their columns and defaults. Code reads and writes through
  the store port (`src/store/`). `pg` is used only for other projects' Postgres databases (test copies, the Máquina
  inventory).
- Screen: React SPA (Vite, shadcn/ui) in `ui/`, served by the same app; password login (argon2id + `plania_session` cookie).
- Agents: `POST /mcp` with `Authorization: Bearer <token>`: an agent token issued on screen (`/tokens`), or the
  static `MCP_BEARER_TOKEN` / `MCP_READ_TOKEN` from `.env`.
- CI: `POST /hooks/*` with `Authorization: Bearer <PLANIA_CI_TOKEN>`.

## Dev commands

```bash
pnpm dev     # API on 3738 (tsx watch) + Vite on http://localhost:5173 with hot reload
pnpm build   # typecheck server and UI, then build the SPA into dist/ui
pnpm start   # serve API, MCP and the built SPA on http://localhost:3737
pnpm test    # MCP, API, live-event, hooks, seed and backup tests; needs a running devva engine
pnpm test:critical  # only the files in test/critical.txt: the tests a broken change is most likely to trip
```

Port 3737 avoids the 3000 that product repos use. The server only listens on 127.0.0.1.
In dev, Vite proxies `/api` and `/mcp` to the dev API on 3738, so the service on 3737 keeps running.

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

### Scanning a diff for personal data and secrets

`pnpm scan:diff` is a scan you can run on a diff before merging. It reports; it does not block anything. Flags, the JSON report, the local hash file, and the gitleaks pin are in [docs/scan-diff.md](scan-diff.md).

```bash
pnpm scan:diff <repo-path> [base]
pnpm scan:diff --json <repo-path> --base main --head HEAD
```

It prints `file:line` and a rule id. It does not print the matched value. Exit 0 when there are no findings, 1 when there is at least one, 2 when the scan does not finish (usage, git, or gitleaks). The allowlist is `~/.config/plania/scan-allowlist` or `PLANIA_SCAN_ALLOWLIST`: a literal value, `/regex/`, or `path:` entry per line.

## Plania 2: worktrees, a dev instance of its own, pull requests into `plania2`

Plania 2 (initiative `PLA-I3`) is built on the long-lived branch `plania2` while Plania 1 keeps running from `main`
in the main checkout, as the service the owner uses every day. Every Plania 2 ticket follows these rules (PLA-I3-1).

- **One git worktree per ticket**, outside the main checkout (for example under `.claude/worktrees/`), on a branch
  cut from `plania2`, or from the branches of the tickets it builds on. Never check out `plania2` in the main
  checkout, and never install, restart or update anything there: the service deploys from it.

  ```bash
  git fetch origin
  git worktree add ../plania-<ticket> -b jl/<ticket> origin/plania2
  ```

- **Its own install.** Run `pnpm install --frozen-lockfile` inside the worktree before any other `pnpm` command.
  Never point `node_modules` at another checkout's with a junction, a symlink or a copy: a lockfile change on
  `plania2` would then run against Plania 1's packages, and an install in the worktree would rewrite them.
- **Its own `.env`**, written from `.env.example`, never copied from the main checkout's. Two values must differ
  from Plania 1's:
  - `PLANIA_DEVVA_PREFIX`: a lobe prefix of the worktree's own (for example `p2_<ticket>`), never `plania`, so the
    dev instance never reads or writes the owner's store. Tests need no prefix: they use `t_*` lobes of their own.
  - The port: the service holds 3738 on this machine, so never start a dev instance there. Start the API on a port
    of its own instead of `pnpm dev` (whose `dev:api` and Vite proxy are fixed to 3738):

    ```bash
    pnpm build
    node scripts/with-env.mjs PLANIA_JOBS=0 tsx --env-file=.env scripts/dev.ts --port 3748
    ```

    It serves the API, `/mcp` and the built screen on `http://127.0.0.1:3748`. Pick a port no other worktree uses.
- **Pull requests into `plania2`**, one per ticket, with `Plania: <KEY>` in the body. Nothing goes to `main`
  directly, and nobody but the owner merges. Only the owner merges `plania2` into `main`.
- **`plania2` takes `main` in by merge**, never by rebase or a push: on a branch cut from `plania2`, run
  `git merge origin/main`, then open a pull request from that branch into `plania2`.
- **The MCP contract holds.** `test/mcp-contract.test.ts` compares the MCP surface with the committed snapshot
  `test/mcp-contract.json`: every tool name, each tool's input fields with which are required, and every error code.
  It fails when one disappears or when an optional field becomes required. An addition fails too until
  `pnpm mcp-contract --add` writes it into the snapshot, so it shows up as a deliberate line in the diff.
  `pnpm mcp-contract` alone prints what differs and changes nothing; the script never removes an entry.

### El motor (PLA-I3-6)

`motor/` is the Rust run supervisor ([ADR 0009](adr/0009-el-motor-supervises-runs.md)). Nothing Rust is installed on
the machine: `pnpm motor:test` builds and tests the crate inside Docker's official `rust` image (the crate is mounted
read-only, the container is named `pla-i3-6-motor-<pid>` and removed when it ends). `pnpm motor:test -- build
--release` runs any other cargo command the same way. Plania uses the motor only when `PLANIA_MOTOR_DIR` names its
state directory and a motor answers there; otherwise runs go through `wrapper.mjs` as before.

### Sealed runs (PLA-I3-7)

`settings.sealed` puts a project's runs into containers that El motor starts: the QA lane's review first
(`verifiers`), then every work-lane run (`all`). Off by default. [docs/sealed-runs.md](sealed-runs.md) covers the
setting, the product image (`deploy/sealed/Dockerfile`), the sign-in variable, the scenarios volume and moving a repo
into WSL2; [ADR 0011](adr/0011-sealed-runs-are-containers-the-motor-starts.md) the decision. `test/sealed-runs.test.ts`
uses a fake motor, and one real container from the local `rust:1-slim-bookworm` image (skipped when Docker or that
image is absent; never pulled). `PLANIA_MOTOR_TEST_PREFIX` names the container `pnpm motor:test` makes.

### El mundo (PLA-I3-8)

`settings.world` (owner-only, off by default) gives each change a preview, a data copy of invented people, and hidden
scenarios that a verifier writes from the owner's approved behaviours before any worker starts.
[world.md](world.md) covers the records, who may write what, the proof rule, the template format and how hiding is
enforced. `test/world.test.ts` uses a fake git and shell, plus one real data copy on the local Postgres (skipped when
none answers).

### Video de prueba (PLA-I3-10)

With the world on, the verifier records a clip under 30 seconds per behaviour (`record_clip`), shown on the delivery
card: paired PNG frames (old | new) with timings, stored in the capture folder, because no video encoder is on the
machine. [world.md](world.md) "Video de prueba" covers the format, who may record it, and how it is checked.
`test/world-clip.test.ts` builds frames from bytes (no browser); `test/video-prueba-ui.test.ts` covers the card's block.
### El turno de noche (PLA-I3-14)

`settings.night` (owner-only, default share 0: off) lets approved changes run overnight as missions inside a weekly
share of the plan. [docs/night-shift.md](night-shift.md) covers the mission, its cycle, the scheduler, what the machine
needs and the owner's routes; [ADR 0015](adr/0015-night-missions-are-a-code-cycle-inside-a-share.md) the decision.
`test/night-shift.test.ts` drives missions through the runner's fake engine with fake git; the clock is the test's.

### Cuándo me pregunta (PLA-I3-15)

`settings.asking` (owner-only, every kind «Siempre» by default) sets per kind of work how much reaches the owner.
Under «Solo si falla», with the world on, Plania's heartbeat lands a proven delivery itself through Aceptar's own code
path; no tool or agent route can. [asking.md](asking.md) covers the kinds, the levels, how they relate to the existing
automatic accept, the offer, the proof rule, the sample and reel routes and the price of each check layer.
`test/asking.test.ts` and `test/asking-no-agent-lands.test.ts` fake gh, git and the random source.

### Pensarlo mejor (PLA-I3-16)

For a ticket at «Siempre», the owner (a route) or a planner's run on its own ticket (the `deliberate` tool) starts a
use: two or three tool-less, session-less drafts from different sides, one critic, one judge, ordered and checked in
`src/runner/deliberate/`, with the sides and rubric in `kit/deliberate/`. The result reaches the owner as one
human-only question of at most two options. [deliberate.md](deliberate.md) covers what each run is given, the checks,
the caps and who may start a use. `test/deliberate.test.ts` uses fake engines.

### Tu uso es la ley: walks (PLA-I3-9)

With the world on, the owner walks through a change's preview opened through Plania: a loopback proxy per walk
(`src/world/walk-proxy.ts`) injects the recorder (`src/world/recorder.ts`) and stores what he does as intent steps.
«Así está bien» makes the walk the behaviour's scenario; a verifier replays and repairs it. [world.md](world.md)
"Walks" covers the records, the secret-field rules, «sin revisar» and repairs. `test/walks.test.ts` runs the
recorder's own script in `node:vm` with fake elements and a fake preview on a loopback port; no browser.

### The loop (PLA-I3-4, PLA-I3-5)

`src/runner/loop/` works out the runs that should exist from the plan's state and queues the ones no run meets
(`act.ts`); the event-to-wake table is gone. `PLANIA_LOOP` is `on` by default (it queues when wakes are on);
`shadow` records each difference as a `loop.diff` event and starts nothing; `off` does nothing. A test that wants a
run woken writes the state and calls `loopPass` (or writes through `writeTx` with `PLANIA_EVENT_WAKES=1`, which nudges a
pass; `useTestEnv` sets `PLANIA_LOOP_WAIT=1` so the write waits for it, which the service's writes do not, and
`loopSettled()` is the explicit await); `test/loop-on.test.ts` covers every rule and fencing (`CLAIM_FENCED`). [loop.md](loop.md) maps every wake rule to the state condition that replaces it, and
describes the invariants and the seeded simulation (`test/loop-sim.test.ts`).

### Mantenimiento y usuarios simulados (PLA-I3-19)

The tender's scheduled pass is `src/runner/tender/` (its jobs decide what the run is asked; git is injected), simulated
users are `src/world/simulated.ts` and `src/runner/night/people.ts`, and the prompt trial is `scripts/kit-trial.ts`
(`pnpm kit-trial`, started by a person, with an injectable engine and git). `test/maintenance.test.ts` covers the tender,
a tidy-up held like any change, when a walk may start and the number on the tile; `test/kit-trial.test.ts` covers the
replay set's prompt cases and the trial's verdict with fake engines only. A test never starts a real `claude`.
[maintenance.md](maintenance.md)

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
