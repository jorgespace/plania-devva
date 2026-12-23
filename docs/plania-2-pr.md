# Plania 2: El resto, and the close of Plania 2

`plania2-resto` → `main`. The last of the four Plania 2 PRs: Cimientos, El mundo (#385) and El bucle manda (#383)
are already on `main`. This one brings the rest of the parts, each one off (or changing nothing) until the owner turns
it on for a project, plus the closing: the numbers, dead code out, the docs and the proof that going back works.

Plania: PLA-I86-9

## What is in it

| Part | Ticket | What the owner gets | Switch |
|---|---|---|---|
| Cuatro funciones | PLA-I86-1 | A planner, a worker, a verifier and a tender instead of the ten seats; the worker never judges its own work; Equipo shows only those four | Ajustes › Avanzado, «Quién trabaja en el proyecto» |
| Cuándo me pregunta | PLA-I86-10 (build of I86-2) | One level per kind of decision: «Siempre», «Al final», «Solo si falla»; every kind starts at «Siempre», which is how Plania asks today | Ajustes |
| Tres borradores, «Qué va a pasar» | PLA-I86-3 | Up to three throwaway sketches of a new idea, one after another when memory is short; a plain account of what a risky change with no screen will do | none: started per idea |
| Turno de noche | PLA-I86-4 | Approved changes run overnight inside a weekly share; the Mac stays awake while one runs, never on battery, nothing published at night; the morning brief says what happened | Ajustes |
| Pensarlo mejor | PLA-I86-5 | For a step that cannot be undone: independent drafts, a critic and a judge; at most two options with their worst case | none: started per step |
| Pantalla nueva | PLA-I86-11 (build of I86-6) | A second screen, Te toca · Pedir · Producto · Compañía, on the same data; «Parar todo» stops the night shift and «Pensarlo mejor» too | header «…» menu |
| Producto: el mapa | PLA-I86-7 | One tile per part of the product, from the scenarios that pass | none |
| Mantenimiento y usuarios simulados | PLA-I86-8 | The tender's schedule and simulated users walking the product on spare plan, never when the Mac is short of memory; they propose, never land | the tender's cadence in Equipo |
| Closing | PLA-I86-9 | Docs, numbers, dead code, the two-way proof | none |

Seven additive migrations: `0083_agent_run_function`, `0088_level_landings`, `0089_night_missions`, `0090_sketches`,
`0091_owner_screen`, `0092_deliberations`, `0093_simulated_users`. Two new MCP tools (`deliberate`,
`record_simulated_result`) and five error codes; the surface is 74 tools and 212 codes, nothing of `main`'s missing,
no old tool with a new required input. Protocol text unchanged in meaning.

Not built, and why (docs/plania-2.md): El motor (no Rust on the MacBook; «Trabajo encerrado» is the wall), the
container path (no Docker), twins (dropped by the owner).

## Going live: the owner's steps

All of these are the owner's; no agent runs them. The full text is `docs/upgrading.md`, «Upgrading to Plania 2: El
resto».

1. Back up: `pg_dump -Fc plania > ~/plania-backups/plania-pre-resto-$(date +%Y%m%d-%H%M).dump`.
2. Merge this PR, pull `main`, `pnpm install --frozen-lockfile`, `pnpm build`.
3. `pnpm db:migrate`: it applies the seven files above and nothing else. The server will not start until they are in.
4. Leave `PLANIA_LOOP=on` (or unset).
5. `pnpm server:restart`. The plan flows exactly as before: every part is off.
6. Switch on, one project at a time, only what you want: «Cuándo me pregunta», then «Cuatro funciones», then «Turno
   de noche» (needs El mundo on), then the tender's cadence and simulated users, and «Pantalla nueva» whenever you like.
7. Optional, for the numbers: `pnpm baseline --database <copy>` on a backup from before Cimientos restored into a
   throwaway database, and `pnpm baseline --database plania` today; or today and again in a few weeks.

## Going back

`git revert -m 1 <merge commit>`, `pnpm build`, `pnpm server:restart`. The seven migrations stay applied; nothing in
the database needs undoing. Proven, not assumed: `test/plania1-db.test.ts` applies every Plania 2 migration on a
database `main`'s code filled, checks nothing it wrote changed, then writes one row of each kind only Plania 2 writes
(function runs, the sketch lane, simulated users, a night mission, a deliberation, a landing, the new screen).
`test/fixtures/plania1-back.check.ts` then runs under `main`'s code (075b369a) on that database: 9/9 checks pass. Main
reads and writes past every new row; a queued sketch run is never started (main marks it skipped).

## How it was tested

On the MacBook, against the checkout's own `plania_test_*` database:

- Full suite (`pnpm test`, one process, nothing else running, 2 h 6 min): 3307 tests, 3297 pass, 6 fail, 3 skipped.
  Two failures were El resto's and are fixed (the phone-section CSS guard, the full-bleed paths guard); their files pass.
  Three (two Chrome stills in `captures`, `gh-process`'s process group) were load on the Mac: they pass alone here and
  on `main`. `canary` stalled once under that load; alone its 19 tests pass on this branch (the stalled test also
  passes alone on `main` and here). After the fixes: the touched files 133/133, `test:critical` 237/237, `pnpm build`.
- Two-way test `test/plania1-db.test.ts`: 10/10; back check under `main`'s code: 9/9.
- `pnpm test:critical` 237/237; both type-checks clean; `pnpm mcp-table` and `pnpm error-catalog` give no diff.
- Each part was checked in a real browser (Playwright + axe) at 1440×800 by its own ticket; Equipo on the four
  functions shows four cards, Planificador, Constructor, Verificador, Cuidador, under the owner.
- MCP write latency, median of three rounds, 500 tickets, loop on: at most 1.16× Plania 1's at p50 (0.3 ms), at most
  1.14× today's `main`. The bar for «clearly slower» is 1.5× and 5 ms; nothing is near it. Tables in
  docs/plania-2.md.

Not tested: a real overnight mission on the Mac's power and sleep (the tests inject `caffeinate` and `pmset`), a real
`claude` run of «Pensarlo mejor» or of a sketch (the runs are injected), and the baseline on the real database.

## Questions for the owner (nothing was removed or decided for him)

1. Eight MCP tools have no caller in Plania's own code or kit: `check_in`, `list_goals`, `list_heartbeat_runs`,
   `release_resource`, `retire_decision`, `set_agent`, `set_env`, `usage_summary`. Keep them all, or remove some?
2. The action button (`ui/src/components/arc/action-button/`) is kept as the plan says, though nothing imports it now.
3. The mockups of «Cuándo me pregunta» (PLA-I86-2) and «Pantalla nueva» (PLA-I86-6) still wait for your yes; their
   builds (I86-10, I86-11) follow mockup pass 1 and sit behind their switches until then.

## Risk

Low while every switch stays off: the plan flows through the same loop as on `main` today. The one shared change is
the seven migrations, all additive and safe to run twice. The new parts start Claude runs only when you turn them on.
