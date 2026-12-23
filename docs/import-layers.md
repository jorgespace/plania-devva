# Import layers and the mcp ↔ runner loop (PLA-I98-3)

## The layers, as lint enforces them

`pnpm lint` (`.oxlintrc.json`) holds these, with today's breaks in `config/lint-baseline.json`, which may only shrink.
Type-only imports are always allowed: they vanish at build time.

| Layer | May import at runtime | Rule |
|---|---|---|
| `src/db`, `src/lib` (bottom) | each other, node, packages | `no-restricted-imports`: no `runner`, `mcp`, `api` |
| `src/mcp`, `src/runner` | the bottom layer, each other (for now) | `no-restricted-imports`: no `api` |
| `src/api` (top) | anything in `src` | |
| `ui/src` (apart) | the server's types only | `no-restricted-imports`: no runtime import of `src/` |
| all of `src` | | `import/no-cycle` (types ignored): a new import that closes a loop fails |

`src/db/install.ts` no longer imports the runner: `newInstallSettings` moved to `src/lib/install-settings.ts`
(`src/runner/isolation.ts` re-exports it).

## How big the loop is

Measured on 2026-12-11 with `node scripts/import-loop.mjs` (runtime `import`/`export … from`, relative paths, types
left out, dynamic `import()` left out):

- **86 files in one loop**: mcp 31, api 18, runner 14, brand 7, jobs 5, and 2 or fewer each from state, camino,
  captures, pedidos, auth, maquinas.
- Two small ones: brief ↔ runner (6 files) and three files inside mcp.
- `import/no-cycle` reports 317 imports that sit on a loop; they are the baseline.

The research's 137 counted every import between the areas, dynamic ones included; this count is the loop itself.
Re-run the script after each step below and record the new number on the ticket.

## Why api is in the loop at all

`api` is the top layer, yet ten runtime imports reach it from below, and each one pulls all of `api` into the loop:

| From | Imports from `src/api` |
|---|---|
| `src/mcp/inbox-turns.ts` | `etapa`, `company-decisions`, `auto-accept` |
| `src/mcp/audit.ts` | `etapa` |
| `src/mcp/findings.ts` | `idea-llegando` |
| `src/mcp/register.ts` | `company-runner` |
| `src/runner/lessons.ts`, `teams.ts`, `company-package.ts` | `scoreboard` |
| `src/runner/loop/act.ts` | `company-pedido` |

## The plan, in order (each step its own ticket, each shrinks the baseline)

1. **Move what lower layers borrow from `api` down.** `etapa`, `scoreboard`, `idea-llegando` and the pieces of
   `company-decisions`, `auto-accept` and `company-pedido` that mcp and the runner call are reads and rules, not
   routes: move them to `src/state/` (reads) or the module that owns the rule, and leave the route files as thin
   Hono handlers. `register.ts`'s use of `company-runner` becomes a function the runner exports. Expected: `api`
   leaves the loop (about 18 files) and the ten `no-restricted-imports` entries leave the baseline.
2. **Name the seam between mcp and runner.** The runner calls mcp for writes (20 imports, mostly `tx`, `writes`,
   `errors`, `status`), and mcp calls the runner for a few facts (3). Move `tx.ts`, `errors.ts` and the status
   machine into a `src/core/` layer below both; the runner then depends on core, not on the tool surface.
3. **Turn mcp's three runner imports around.** mcp asks the runner for limits and run state; pass those in from
   `src/app.ts` (the composition root) as functions, as the tests already inject them.
4. **jobs.** The pollers import mcp (13) and the runner (5); once 2 and 3 land they import `core` and the runner only.
5. **Then raise the rule**: `src/runner` may not import `src/mcp` at runtime (and the reverse), enforced by
   `no-restricted-imports` with an empty baseline for that pair.

Not in this ticket: any of the moves above. PLA-I98-3 stops the loop growing (no-cycle and the layer rules) and
writes this plan.
