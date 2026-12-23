# Cuándo me pregunta (PLA-I86-10)

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

The owner chooses, per kind of work, how much reaches him. Each kind can earn a lighter level, but only he switches
it. An agent never lands a change: Plania's own server does, on his «Aceptar» or through the automatic accept he turned
on. [ADR 0014](adr/0014-asking-levels-per-kind-of-work.md) records the decision. Built as PLA-I86-10 from
the plan and mockup of PLA-I86-2 (Plania 2, fork PLA-I3-15).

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

`settings.asking = {levels: {<kind>: always | at_end}}`, owner-only like `sealed`.

| Level | Screen | What happens |
|---|---|---|
| `always` | «Siempre» | The default, and what an unset kind means. The delivery flows exactly as before this step. |
| `at_end` | «Al final» | The product owner approves each step on green checks; the owner gets one card when the whole initiative is done (PLA-I108-6, below). |

A third level, `on_failure` («Solo si falla»), let Plania land a change by itself on El mundo's proof. PLA-I93-3
removed it with El mundo: a stored `on_failure` reads as `at_end`, the owner's next switch writes it back as `at_end`,
and `set_project` and the route refuse it as an unknown level.

### How the levels relate to the existing automatic accept

Plania 1 already has three ways a delivery enters the start branch without a per-delivery Aceptar, all in
`src/api/auto-accept.ts`:

- `velocidad.revision: por_modulo` (the default for a project that never set it): a green delivery is accepted on the
  tick and the owner reviews the whole module once, at Publicar. A delivery that touches payments, sign-in or
  destructive SQL (`src/api/riesgo.ts`) still waits for him.
- `auto_accept`: every green delivery from a teammate is accepted.
- `auto_accept_invisible`: only a delivery that does not change the screen is.

`always` adds no way in and removes none, and neither level holds back those switches (`at_end` adds its own way in
since PLA-I108-6, the section below): a store that has one of them set keeps exactly the behaviour it had, and a project with nothing set keeps
the default `por_modulo` review. The four fixed kinds' «Siempre» is enforced on the levels' own path: the parser,
`set_project` and the routes. It does not narrow those older switches (the `por_modulo` one already
holds risky changes back). Folding the switches into the levels is the screen step's decision, once the owner sees both
side by side.

## «Al final»: the product owner approves each step, the owner the whole initiative (PLA-I108-6)

Until this step «Al final» changed nothing: the owner accepted every step and then reviewed the module on top. Now the
level means what its name says. The code is `src/asking/at-end.ts` (the reads), `src/asking/po-duties.ts`,
`src/asking/assumed.ts`, and surgical changes in `src/api/auto-accept.ts`, `src/api/landing.ts` and
`src/api/module-review.ts`.

**Each step.** A delivered step whose kind is at `at_end` is approved in the product owner's name (`step.accepted` and
`change.accepted` carry `by: "po"`; `AcceptBy` is `screen | auto | po`) when all of these hold: every Done-when item is
checked, the checks are green on the step's last commit, the step touches no fixed kind, and no human-only question is
open on it. This approval is mechanical: Plania's server makes it on the automatic accept's tick, with Aceptar's own
code path. No product-owner run is started for it, so a step costs no extra run and no extra minutes. A project with
any kind at `at_end` is swept by the automatic accept even when its older switches are off.

**Green, and still running.** `stepChecks` in `src/asking/at-end.ts` is the one place that says whether a step's checks
are `green`, `running`, `failed` or `missing`. Running checks wait (the step is looked at again on the next tick);
failed or missing ones never approve. Whoever changes when checks run changes this function only.

Since the checks run outside the builder's turn (PLA-I108-8), green is read from the verification of the step's
delivered commit (`commitChecks` in `src/runner/verification-hold.ts`, handed to `stepChecks`): queued or running waits,
a failed run or one the machine could not make never approves, no result where the delivery has a list the lane runs
never approves, a pass is the pass on the last commit. Where the lane is not asked (a project with no verify list, or
one that keeps its checks inside finish) the read is the pass on record on the step's last commit, as before. The card
of a commit still being checked is not offered to anyone, and the accept itself refuses such a commit
(`landingRefusal`).

**No wait that is not the step's (PLA-348).** Measured on a five-step initiative, the approval came 4 to 8 minutes after
a step's checks had passed. Two causes, both removed. The pull request of an initiative on one branch is checked at the
branch's newest commit, so each sibling's delivery set its checks to pending again and every waiting step waited with
it: a step on one branch whose own commit the lane passed no longer waits for them (`stepChecks` with `oneBranch`, and
`workEvidence` writes no «siguen corriendo» hold for it). A failed run of the pull request's checks still holds, and
the landing still waits for them. And the approval only ran on the heartbeat's tick, up to a minute later: the lane now
asks for a sweep when a commit passes (`kickAutoAccept`, wired in `src/jobs/index.ts`); sweeps run one at a time.

**The one before and after.** An initiative on one branch is photographed once, at its close (PLA-I108-3). The owner's
final card carries that pass (`finalBeforeAfter` in `src/api/module-review.ts` reads `initiativePhotosRead`) and draws
it: the initiative's screens, Antes beside Después. Its states are none, tomando, lista and stale (a step was delivered
again after the pass). A step of such an initiative carries no photo note and no photo wait of its own.

**A step's own files.** On an initiative's one branch the step is classified from its own commit range
(`step.commits`), not from everything the branch adds over the start branch (`classifyTask` takes a `range`;
`stepAsking` in `src/api/auto-accept.ts` passes it). A step that touches sign-in waits for the owner; the steps after
it that do not touch it go on. The same reading fixes `touched` (`src/runner/touched.ts`): a step's changed files are
counted from where the step started on the branch.

**What still waits for the owner.** A step of a fixed kind (payments, deleting data, sign-in, releases), a step with a
human-only question open, and Publicar. Nothing else in an «Al final» initiative reaches him before the end.

**The product owner's other two duties** are real runs, spent only where judgement is needed:

- A question the team asks on an «Al final» step that is not human-only goes to the product owner, once
  (`routeQuestionsToPo`, on the heartbeat; event `at_end.question_to_po`). It leaves the owner's list while it is open
  and the step shows that the product owner answers it. The answer is read by the owner at the end.
  PLA-362: once a run of that product owner has ended on the step with the question still open, the question comes
  back to the owner (`returnUnansweredToOwner`, at the end of the run and on the heartbeat; event
  `at_end.question_back`): it is in his list again and the step is «te toca». When the product owner asks the owner a
  question of its own on that step instead of answering, the owner's answer to it also answers the team's question.
- A step that failed twice goes to the product owner before it goes to the owner (`rescueByPo`, from
  `src/runner/failed.ts`; event `at_end.step_to_po`), once per step: re-plan it or send it back with a note.

**The end.** When every step has landed the owner gets one card: the module review, which now also carries what was
assumed for him (`Decision.final`: «Lo que asumí», from the plan's assumptions and from the questions an agent
answered while it was built), the one before and after of the whole initiative (`finalBeforeAfter` in
`src/api/module-review.ts`), and «Aprobar y publicar», which answers the card and opens the release sheet. Publishing
is never done by that click: it stays his, on the sheet.

**Never both.** `landingDecision` asks for one thing: if the owner accepted every step himself on the screen
(«Siempre»), the initiative lands with no module review on top; if any step went in without him, he gets the one
review and no per-step accepts.

**The reason is kept.** Every time the automatic accept stops on a step the reason is recorded on the step
(`accept.held`, once per reason and delivery) and the step's read returns it (`accept_holds`, newest first); the
step's page shows the newest one.

**The prediction.** Once the plan is delivered the ficha's read carries `prevision` (`predictAsks`): either «this one
will not need you until the end», or which steps will ask and why (a fixed kind found in the step's title, scope or
files, or a kind he keeps at «Siempre»). It is a prediction from the plan's words; what a step really touches decides.

## Who may change a level

Only the owner, on the screen.

- From an agent, `set_project` refuses `settings.asking` with `INVALID_FILTER`, as an unknown key, like every
  owner-only setting. That holds for an agent token and for a run's token.
- From the screen (`set_project` with `human: true`), a fixed kind below `always` is refused with `INVALID_FILTER`
  (`settings.asking.levels.<kind>`), and so is an unknown kind or level.
- `PUT /api/projects/:slug/asking/:kind {level}` (cookie only) answers `FIXED_KIND` (409) for a fixed kind,
  `UNKNOWN_KIND` and `INVALID_LEVEL` (400). It saves through `set_project`, which checks it again.
- «Avanzado» has no field for it.

### The offer

After `OFFER_AFTER` = 10 deliveries of a kind in a row that the owner accepted on the screen without asking for
changes (`change.accepted` with `by: "screen"`, on tickets that never had an owner send-back), the screen's data carries
an offer of the next lighter level (`always` → `at_end`). The count starts at the later of the kind's last send-back
and its last level switch, so a send-back of that kind withdraws the offer and counts from zero. Accepts by the
automatic switch do not count: he did not watch them.

Why ten: the lighter level skips his look. A kind he sends back one time in three would reach ten clean ones by luck
under 3% of the time (0.7^10), and at a few deliveries a day ten is still reachable in two or three weeks.

Accepting the offer is the same `PUT` route. Nothing else changes a level: not time, not an agent, not a tool.
`src/asking/offers.ts` writes nothing.

## Routes

| Route (cookie only) | What |
|---|---|
| `GET /api/projects/:slug/asking` | Every kind: level, what is stored, why it is ignored, the choices, the streak and the offer, plan used per accepted change |
| `PUT /api/projects/:slug/asking/:kind` | `{level}`: the owner's switch |

The routes refuse a Bearer token: alone it gets 401 (they sit after the session check), and the write answers 403
`HUMAN_ONLY` to any request that carries one, even with a cookie.

## The page

Ajustes › «Cuándo me pregunta» (`ui/src/components/corriente/cuando-pregunta.tsx`, anchor `#ajustes-pregunta`),
across both columns between «Planes» and «Cómo arranca la app». Its words and pure shaping are in
`ui/src/lib/cuando-pregunta.ts`.

- One lane per free kind: its streak (ten beads), a channel from the team to the app whose amber diamonds are where a
  delivery stops for the owner, the two levels as a radio group, «ver costo» (the price per layer behind a click),
  and the chosen level's line or the offer with its button.
- The four fixed kinds as padlocked chips; touching one only says why.
- «Forma rápida»: «Todo me pregunta» and «Al final» set the four free kinds at once.
- «Modo experto»: the same setting as editable `settings.asking` text, checked as the server checks it, in a side
  column that opens with the switch.
- Every write is the owner's click and saves at once («Guardado.»).

## The price of each check layer

`src/asking/price.ts` puts every run on an accepted change's ticket, started before its first accept, in one layer:

| Layer | Runs |
|---|---|
| `build` | Not the verifier's, before the ticket's first delivery (`change.delivered`, or an owner send-back on an older store) |
| `verify` | Every verifier run: QA's review |
| `redo` | Not the verifier's, after the first delivery: the work a send-back asked for |

A run's plan used is its recorded `tokens_total` when its usage is known and it has ended; otherwise it is counted as
unknown, never as a number. Tokens an agent reported by hand (`token_usage` rows that no runner run wrote) count in
`build` or `redo` by their time. Per kind the read gives the sums, the known tokens per accepted change per layer
(`null` when none was known) and how many runs were unknown. It is computed from the store's records each time it is
read, so it cannot drift from them. Accepts recorded before Cimientos' domain events (PLA-I83) have no `change.accepted` and are
not priced.

## Tests

- `test/asking-kinds.test.ts`: the classifier, the parser, the level that holds, the offer from facts, the layers, the
  screen's words. Pure.
- `test/asking.test.ts`: on the test database, checks 1, 2, 3 and 5, a stored value no parser allows (a fixed kind
  below «Siempre», an old `on_failure`), the routes' auth and refusals. gh and git are faked.
- `test/cuando-pregunta-ui.test.ts`: the page's words and pure helpers, and where the section is mounted.
- `test/pla-i108-6-al-final.test.ts`: «Al final» on the test database: the product owner's approval per step and
  nothing for the owner until the end, the one card, a fixed-kind step that waits while the others go on, a step's own
  files, never both under «Siempre», the prediction, the recorded reasons, the product owner's other duties and the
  four states of a step's checks. gh and git are faked.
- `test/pla-i108-6-al-final-ui.test.ts`: the screen's words and pure helpers for the prediction, «Lo que asumí» and
  a step's hold.
