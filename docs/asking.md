# Cuándo me pregunta (PLA-I3-15)

The owner chooses, per kind of work, how much reaches him. Each kind can earn a lighter level, but only he switches
it. An agent never lands a change: Plania's own server does, on his «Aceptar» or under «Solo si falla» where he turned
it on. [ADR 0016](adr/0016-asking-levels-per-kind-of-work.md) records the decision.

## Kinds of work

One short fixed list, defined once in `src/asking/levels.ts`; `src/asking/kinds.ts` says which kind a change is.

| Kind | What it is | Level |
|---|---|---|
| `screen` | Code that changes what the owner sees (`cambio` se_ve, or unknown) | any |
| `behaviour` | Code that changes what the app does without a screen of its own (`cambio` se_comporta) | any |
| `internal` | Code that changes nothing seen (`cambio` no_se_ve) | any |
| `research` | Work types `research` and `decision-needed` | any |
| `payments` | Payments, charges, billing, refunds | «Siempre», fixed |
| `deleting_data` | Dropping, deleting or rewriting stored rows | «Siempre», fixed |
| `sign_in` | Login, sessions, passwords, tokens, OAuth | «Siempre», fixed |
| `releases` | Work type `ops`, deploy and release files, publishing | «Siempre», fixed |

The four fixed kinds are found conservatively: when in doubt, a change counts as one of them.

- A changed file whose name has a payments, sign-in, deleting or deploy word as a whole path segment (camelCase names
  are split first, so `PaymentForm.tsx` counts).
- A SQL file that drops, deletes or rewrites rows (Camino's own reading, `sqlChanges`, plus row rewrites), and any SQL
  file that could not be read. A migration that is not plain SQL counts as deleting data.
- The ticket's title or scope naming one of them, in Spanish or English.
- Work type `ops` counts as releases.

A code change whose touched files were never recorded is *unsure*: it keeps «Siempre» whatever its kind. A change that
counts as several fixed kinds is named after the first (payments, deleting data, sign-in, releases) and keeps all of
them.

## Levels

`settings.asking = {levels: {<kind>: always | at_end | on_failure}}`, owner-only like `sealed` and `world`.

| Level | Screen | What happens |
|---|---|---|
| `always` | «Siempre» | The default, and what an unset kind means. The delivery flows exactly as before this step. |
| `at_end` | «Al final» | The finished delivery reaches the owner and lands on his Aceptar. The step before `on_failure`; nothing asked before the build changes. |
| `on_failure` | «Solo si falla» | Plania's server lands the delivery itself when its proof holds; otherwise it reaches the owner as always. Offered, and in force, only with the world on (`settings.world.on`); without it the level behaves as `at_end`. |

### How the levels relate to the existing automatic accept

Plania 1 already has three ways a delivery enters the start branch without a per-delivery Aceptar, all in
`src/api/auto-accept.ts` and all unchanged by this step:

- `velocidad.revision: por_modulo` (the default for a project that never set it): a green delivery is accepted on the
  tick and the owner reviews the whole module once, at Publicar. A delivery that touches payments, sign-in or
  destructive SQL (`src/api/riesgo.ts`) still waits for him.
- `auto_accept`: every green delivery from a teammate is accepted.
- `auto_accept_invisible`: only a delivery that does not change the screen is.

The levels add one way in (`on_failure`, with proof) and remove none. `always` and `at_end` do not hold back those
switches: a store that has one of them set keeps exactly the behaviour it had, and a project with nothing set keeps
the default `por_modulo` review. The four fixed kinds' «Siempre» is enforced on the levels' own path: the parser,
`set_project`, the routes and the landing check. It does not narrow those older switches (the `por_modulo` one already
holds risky changes back). Folding the switches into the levels is the screen step's decision, once the owner sees both
side by side.

## Who may change a level

Only the owner, on the screen.

- From an agent, `set_project` refuses `settings.asking` with `INVALID_FILTER`, as an unknown key, like every
  owner-only setting. That holds for an agent token and for a run's token.
- From the screen (`set_project` with `human: true`), a fixed kind below `always` is refused with `INVALID_FILTER`
  (`settings.asking.levels.<kind>`), and so is an unknown kind or level.
- `PUT /api/projects/:slug/asking/:kind {level}` (cookie only) answers `FIXED_KIND` (409) for a fixed kind, `NEEDS_WORLD`
  (409) for `on_failure` without the world, `UNKNOWN_KIND` and `INVALID_LEVEL` (400). It saves through `set_project`,
  which checks it again.
- «Avanzado» has no field for it.

### The offer

After `OFFER_AFTER` = 10 deliveries of a kind in a row that the owner accepted on the screen without asking for
changes (`change.accepted` with `by: "screen"`, on tickets that never had an owner send-back), the screen's data carries
an offer of the next lighter level (`always` → `at_end` → `on_failure`, the last only with the world on). The count
starts at the later of the kind's last send-back and its last level switch, so a send-back of that kind withdraws the
offer and counts from zero. Accepts by the automatic switch or by a level do not count: he did not watch them.

Why ten: the lighter level skips his look. A kind he sends back one time in three would reach ten clean ones by luck
under 3% of the time (0.7^10), and at a few deliveries a day ten is still reachable in two or three weeks.

Accepting the offer is the same `PUT` route. Nothing else changes a level: not time, not an agent, not a tool, not the
sweep. `src/asking/offers.ts` writes nothing.

## What must hold before a change lands by itself

`src/asking/landing-check.ts`, checked by the sweep and again inside Aceptar's code path at the moment of landing:

1. A code ticket In review with its PR, a teammate's delivery card that nothing holds (CI, an open check).
2. The level that holds for its kind is `on_failure`: not a fixed kind, its kind sure, the world on. A stored level
   below «Siempre» for a fixed kind (one written past every parser) is ignored here and reported once per ticket and
   stored value as an `asking.level_ignored` event; the screen's data shows it as `ignored: "fixed_kind"`.
3. El mundo's proof rule holds for every approved behaviour (each has a hidden scenario that failed on the old version
   and passed on the new), and there is at least one.
4. A verifier's clip shows every approved behaviour, citing its latest proof.
5. Nothing is failing: the latest result passes with no failures, CI is not failing or still running, no check was
   waived, El Probador's photos were not taken on the wrong page.
6. The PR is open into the project's start branch, a pass stands on its head, and no step under it waits.

## Landing, the sample and the reel

`sweepLevels` (`src/asking/land.ts`) runs on the heartbeat tick, right after the existing automatic accept, for
projects with some kind stored at `on_failure`. A delivery that passes the check is landed by `threadAction` with
`by: "level"`: the same code as «Aceptar», as the system actor (`pr.merged` and `change.accepted` say `by: "level"`).
No MCP tool and no agent route calls it; `test/asking-no-agent-lands.test.ts` walks every tool and route to show it.

Each landing is one `level_landings` row. The server draws the sample with an injectable random source: a share
`SAMPLE_RATE` = 0.2 is `sampled` and reaches the owner one by one until he marks it seen; the rest are in the day's
reel (the server's local day) with their clips.

| Route (cookie only) | What |
|---|---|
| `GET /api/projects/:slug/asking` | Every kind: level, what is stored, why it is ignored, the choices, the streak and the offer, plan used per accepted change |
| `PUT /api/projects/:slug/asking/:kind` | `{level}`: the owner's switch |
| `GET /api/projects/:slug/asking/sample` | The sampled landings he has not seen yet, oldest first, with clips |
| `POST /api/projects/:slug/asking/sample/:id/seen` | He has looked at one |
| `GET /api/projects/:slug/asking/reel?day=YYYY-MM-DD` | The day's other landings, with clips (default today) |

The words for all of it are in `ui/src/lib/cuando-pregunta.ts`. No page uses them yet.

## The price of each check layer

`src/asking/price.ts` puts every run on an accepted change's ticket, started before its first accept, in one layer:

| Layer | Runs |
|---|---|
| `build` | Not the verifier's, before the ticket's first delivery (`change.delivered`, or an owner send-back on an older store) |
| `scenarios` | The verifier writing the hidden scenarios (its reason is `SCENARIOS_REASON`) |
| `verify` | Every other verifier run: replays, clips, QA's review |
| `redo` | Not the verifier's, after the first delivery: the work a send-back asked for |

A run's plan used is its recorded `tokens_total` when its usage is known and it has ended; otherwise it is counted as
unknown, never as a number. Tokens an agent reported by hand (`token_usage` rows that no runner run wrote) count in
`build` or `redo` by their time. Per kind the read gives the sums, the known tokens per accepted change per layer
(`null` when none was known) and how many runs were unknown. It is computed from the store's records each time it is
read, so it cannot drift from them. Accepts recorded before PLA-I3-3's domain events have no `change.accepted` and are
not priced.

## Tests

- `test/asking-kinds.test.ts`: the classifier, the parser, the level that holds, the offer from facts, the layers, the
  screen's words. Pure.
- `test/asking.test.ts`: on a throwaway store, checks 1, 2, 3 and 5, landing with and without proof, the sample and
  the reel. gh, git and the random source are faked.
- `test/asking-no-agent-lands.test.ts`: check 4.
