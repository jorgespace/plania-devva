# Plania 2: the closing record

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

Plania 2 was built on the MacBook as four initiatives, each merged to `main` on its own PR, from the fork's 20 steps
(`plania2-postgres`) translated to Postgres. This file records what was built, what was not and why, the numbers
beside Plania 1, and how to go back. PLA-I86-9 closes it.

## What was built

| Initiative | Parts | PR to `main` |
|---|---|---|
| Cimientos (PLA-I83) | Domain events and their triggers, the fence, the loop in shadow, sealed runs («Trabajo encerrado»), the baseline script, the MCP contract | merged |
| El mundo (PLA-I84) | Behaviours and hidden scenarios, old and new on the copies, Plania runs the checks, the owner's walks, Video de prueba (all removed by PLA-I93) | #385, merged |
| El bucle manda (PLA-I85) | The loop is the only source of state-driven wakes; the wake table, the stalled-idea sweep and the watchdog's wake are gone | #383, merged |
| El resto (PLA-I86) | Cuatro funciones, Cuándo me pregunta, Tres borradores and «Qué va a pasar», Turno de noche (removed by PLA-I93), Pensarlo mejor, Pantalla nueva, Producto: el mapa, Mantenimiento y usuarios simulados | this PR |

Each part is off, or changes nothing, until the owner turns it on for a project (README, «Plania 2: …» sections).

## What was not built, and why

- **El motor** (the fork's step 6, a Rust supervisor): there is no Rust on the MacBook. «Trabajo encerrado» (Claude
  Code's sandbox and deny rules, ADR 0010) is the Mac's wall, and every part that needs a wall uses it. «Pensarlo
  mejor»'s runs go through the run wrapper with a turns budget instead of the motor's.
- **The container path of step 7**: no Docker on the MacBook. El mundo ran its copies on the copies Plania already
  made, one at a time, until PLA-I93 removed it.
- **Twins** (step 11): dropped by the owner. The tender's «refresh twins» job finds none and says so.

## The MCP surface

`test/mcp-contract.json` holds **74 tools and 212 error codes**, the fork's count at its last step with nothing
dropped. El resto adds `deliberate` and `record_simulated_result`, and `DELIBERATE_BELOW_ALWAYS`, `DELIBERATE_CAP`,
`DELIBERATE_FORBIDDEN`, `DELIBERATE_OPEN`, `SIMULATED_USER_ONLY`. No tool was removed and no old tool gained a required
input. PLA-I93 later removed El mundo's nine tools and `record_simulated_result`, with their error codes (protocol
2.33, migration `0097_drop_world`).

## Going back

`test/plania1-db.test.ts` builds the schema `main` had before Plania 2 (from its own migration files), loads the rows
`main`'s code wrote (`test/fixtures/plania1-db.sql`), applies every Plania 2 migration on top and checks that nothing
`main` wrote changed, that the new tables start empty and the new columns at their defaults, and that the screen and
the tools read and write that data. It then writes one row of each kind only Plania 2 writes: El mundo's behaviours,
scenarios, results, walks and clip; the loop's queued runs, `run.wanted`, `wake.queued` and healed turn; El resto's
function runs, sketch lane and round, simulated user, night mission, deliberation, landing and the new screen.
`test/fixtures/plania1-back.check.ts`, run under `main`'s code on that database, passes its start-up check, reads the
plan through the screen and the tools, starts and finishes a ticket, sweeps the watchdog, admits a run the loop queued,
never starts a queued sketch run (it marks it skipped), and writes past every El resto row. Each initiative's «Going back» is in
[upgrading.md](upgrading.md).

## The numbers

### MCP write latency, `main` against Plania 2

`scripts/measure-writes.ts --tickets 500 --samples 40`, wakes on (`MEASURE_WAKES=1`), `PLANIA_LOOP=on`, each side in its
own checkout's throwaway test database on the MacBook, three interleaved rounds per side, back to back with nothing
else running; the table holds the medians of the rounds (2026-12-04). The bar: «clearly slower» is a median at least
1.5× `main`'s and 5 ms more.

Plania 1 (`main` at fc513ea4, before Cimientos) against Plania 2 (`plania2-resto`):

| Tool | Plania 1 p50 / p95 ms | Plania 2 p50 / p95 ms | p50 |
|---|---|---|---|
| `set_task` (title) | 1.9 / 3.3 | 2.2 / 5.1 | 1.16× |
| `set_task` (note) | 1.8 / 3.1 | 2.0 / 4.3 | 1.11× |
| `create_task` | 3.0 / 5.4 | 3.2 / 6.4 | 1.07× |
| `finish` | 17.0 / 29.4 | 17.2 / 28.4 | 1.01× |

On the same plan Plania 1's wake table queued no run; the loop queued 100 (the Ready tickets it wants worked), so Plania
2 does more per pass and is still at most 0.3 ms slower at the median.

El resto alone (`main` at 075b369a, with Cimientos, El mundo and El bucle manda, against `plania2-resto`):

| Tool | `main` p50 / p95 ms | Plania 2 p50 / p95 ms | p50 |
|---|---|---|---|
| `set_task` (title) | 2.2 / 5.6 | 2.5 / 5.2 | 1.14× |
| `set_task` (note) | 2.1 / 5.2 | 2.2 / 6.6 | 1.05× |
| `create_task` | 3.4 / 6.2 | 3.5 / 10.0 | 1.03× |
| `finish` | 18.5 / 30.3 | 19.6 / 37.3 | 1.06× |

No write is clearly slower. The p95 moves by a few milliseconds between rounds on this machine; the medians are the
comparison.

### Plania 1's baseline, before and after

The «before» is `pnpm baseline --database plania` on the owner's real database; the «after» is the same command now
that Plania 2 is live. Both are the owner's runs: an agent never reads the `plania` database.

Taken 2026-12-04 on the real database, right before the restart that put Plania 2 live, into
`~/baselines/plania1.json`: 1638 accepted tickets, 4% of deliveries sent back, 1.4 h median from an idea to its first
delivery. It ran after `pnpm db:migrate`, which changes no number (additive migrations, no Plania 2 run had happened
yet). On that day the script still failed before the migrations (it asked for `tasks.fence`); since PLA-268 it reads
only Plania 1's columns and runs either side of them. The «after» is the same command a few weeks into Plania 2.

## Dead code removed

Only what nothing in the repo imports (`git grep`, both type-checks clean): `stageOwner` in `src/runner/stages.ts`
(`STAGE_OWNER` stays: the loop's model reads it), `ui/src/components/delegation/rutinas-tab.tsx`,
`ui/src/components/plan/glide.tsx`, `ui/src/lib/legs.ts`, `ui/src/lib/use-task-patch.ts`. The action button
(`ui/src/components/arc/action-button/`) stays because the plan says so (upstream's first-delivery guide imported it),
though no file here imports it today; whether it goes is the owner's call. The closing also gave the three
sketch start-up failures («no such sketch», «sketch branch», «sketch copy») their place in
`src/runner/start-failures.ts` and their words in `ui/src/lib/arranque.ts`.

## Tools no caller names

Eight tools have no caller in Plania's own code or kit: `check_in`, `list_goals`, `list_heartbeat_runs`,
`release_resource`, `retire_decision`, `set_agent`, `set_env`, `usage_summary`. Some are used by the owner's own
sessions (`list_goals`, `list_heartbeat_runs` at least). Nothing was removed; whether any should go is the owner's
question.
