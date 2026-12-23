# Pensarlo mejor (PLA-I86-5, the fork's PLA-I3-16)

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

For a step that cannot be undone, Plania thinks it through before the owner decides: two or three drafts from clean
runs, each looking from a different side; one critic that saw none of them being written; one judge with a written
rubric whose answer the code checks. The owner gets at most two options, each with its worst case, as one question he
answers. He never sees the drafts, the critic's notes or anything like models arguing. There are no debate rounds.
[ADR 0020](adr/0020-pensarlo-mejor-is-a-procedure-in-code.md) records the decisions.

The procedure is code in `src/runner/deliberate/`; what each run is told is data in `kit/deliberate/`.

| File | What |
|---|---|
| `src/runner/deliberate/procedure.ts` | The order, what each run is given, once per run |
| `src/runner/deliberate/engine.ts` | How one run starts: the run wrapper, a clean context, no tools, no session, the turns budget |
| `src/runner/deliberate/shape.ts` | Each run's answer shape, the checks on the judge's answer, the owner's word rules |
| `src/runner/deliberate/caps.ts` | The two caps and their reasons |
| `src/runner/deliberate/use.ts` | A use in Postgres: who may start it, the level, the caps, the memory check, the record, the question |
| `src/runner/deliberate/kit.ts` | Reads `kit/deliberate/` |
| `kit/deliberate/sides.json` | The sides a draft looks from: `safest`, `simplest`, `easiest_to_undo` (the default, all three) |
| `kit/deliberate/draft.md`, `critic.md`, `judge.md` | Each run's system prompt |
| `kit/deliberate/rubric.md` | The judge's written rubric, with the checks the code runs |
| `ui/src/lib/pensarlo.ts` | The owner's words, and the question he answers (`questionOf`) |

## The order, and what each run is given

The code runs these once each, in this order. Every run is counted against the use's cap (drafts + 2, at most five);
a run past it, or a second run with the same label, throws before it starts. A run that fails is not retried: the use
fails.

| Run | Given | Not given |
|---|---|---|
| Draft A, B, C | The ticket's title and scope, the question, the facts the caller passed, the project's pinned decisions, one side (its title and lens), the owner's language | The other sides, any other draft, the critic, the judge, any file |
| Critic | The same facts, and the finished drafts as A, B, C | The sides, how a draft was written, any run's process |
| Judge | The same facts with each pinned decision under an id (D1, D2…), the drafts, the critic's notes, the rubric | The sides |

Every draft's prompt is built before the first draft starts, from the same facts, so no draft's prompt can hold another
draft's answer. Each run is a **new** `claude -p` started through the run wrapper every runner run uses
(`superviseDetached`, `src/runner/wrapper.mjs`; there is no El motor on this Mac, PLA-I86-5), with the environment every run gets (`runEnv`, so on the plan's sign-in no per-token key
reaches it). Each has:

- a new run id and a new empty temp folder of its own, outside every repo, removed when it ends;
- no tools (`--tools ""`, every tool denied in its settings) and no MCP server (an empty `--strict-mcp-config`);
- no session: `--no-session-persistence`, never `--resume` or `--continue`;
- its answer as validated JSON (`--json-schema`), read from its stream;
- a turns budget Plania keeps: the wrapper's log is tailed, and once the run's live turns (assistant messages by id,
  the count the screen shows) pass four, Plania stops it through the wrapper's process group (SIGINT, then SIGTERM and
  SIGKILL) and the run fails («went past its 4 turns»). `--max-turns 4` is passed too, as a second layer: it is hidden
  in `claude --help`. The time limit is 10 minutes;
- the Mac wall's sandbox in its settings (`thinkSettings`): no folder to read or write, no network, the hidden
  scenarios and Plania's checkout denied. No tool is offered anyway; one rule holds for every run.

On this Mac (8 GB) the drafts run **one after another**, never two `claude` of this feature at once, and a draft that
fails ends the use before the next starts. These runs are not `agent_runs` and do not pass through admission's queue,
so before each run the use checks the machine as admission does (`memoryRoom`): with no room it ends failed («held»)
before that run starts. A use lost to a restart is marked `interrupted` by the next request after an hour, and the run
folders left behind go with it.

So the runs think and change nothing. They wait while the company or the project is paused or the plan guard stops runs
(`stopped`): the use then fails before its first run and does not count against the week.

## The checks on the judge's answer

`checkJudge` in `shape.ts`. Any failure ends the use as failed with that reason; nothing is shown.

| Reason | Check |
|---|---|
| `too_many_options`, `no_options` | One or two options, never more |
| `unknown_draft` | Each option names a draft that exists: the judge adds no way of its own |
| `no_worst_case` | Each option names its worst case |
| `no_undo` | Each option says how to undo it, or says it cannot be undone (`can_undo` and `undo`) |
| `pinned_unanswered` | The judge answered for every pinned decision it was given |
| `pinned_conflict` | No option contradicts a pinned decision |
| `bad_pick`, `why_not_one_sentence` | The pick is one of the options; the reason is one sentence |
| `owner_words` | Every text the owner reads keeps the screen's word rules: no ticket keys, branch words, commands, code in backticks, env variables, check numbers, file names or the word sandbox, and more of the owner's language than of the other (`ownerWordProblems`, built on the `ask` check in `src/mcp/ask-guard.ts`) |

A draft or the critic that answers out of shape fails the use too (`draft_invalid`, `critic_invalid`); a run that
errors is `draft_failed`, `critic_failed` or `judge_failed`.

## The result, and how it reaches the owner

One `deliberations` row per use (status `queued`, `running`, `done` or `failed`, with the reason) and one
`deliberation_runs` row per run: its step, label, side, the system prompt's version (hash), the exact prompt it was
given, its answer, tokens when known. Both go with their project and ticket when either is deleted.

A use that passes keeps `result`: the options without their draft letter (title, what, worst case, whether and how it
can be undone), the pick, and why. Then Plania's server asks the existing question with options on the ticket
(`ask`, as the system actor, `human_only: true`, urgency `soon`): the ticket goes to Needs owner, and the question reads

> Lo pensamos mejor antes de un paso que no se puede deshacer: «…». Opción 1: … Lo peor que puede pasar: … Cómo se
> deshace: … (or «No se puede deshacer: …»). Opción 2: … Yo tomaría la opción 1: …

with the options «Opción 1: …» and «Opción 2: …». It is human-only, so no agent answers it; the one exception is the
owner's own messenger (`answer_delegated`, which needs his quoted message), as for every human-only question with named
options. No new kind of card.

The route for the screen returns each use's status and, once done, its result and question id: never the runs, the
drafts, the critic's notes or a side.

## Caps

| Cap | Number | Where |
|---|---|---|
| Runs per use | 5 (two or three drafts, one critic, one judge) | `RUNS_PER_USE` |

A use over it is refused with `DELIBERATE_CAP` (`cap: runs_per_use` with `asked`) before anything is written and
before any run starts. Asking for four sides (six runs) is refused this way.

There is no weekly cap (PLA-284). There used to be one, three uses a week for the whole company and not a setting
(ADR 0020); it refused work the owner asked for, and the company's plan-usage guard already holds every run when the
plan is near its limit. `uses_this_week` is still returned, as a count only.

One use at a time per ticket: while one is queued or running, or its question still waits for the owner,
another is `DELIBERATE_OPEN`.

## Only work at «Siempre»

The caller is a ticket. Its kind comes from `classifyTask` and its level from `effectiveLevel` (`src/asking/`); a
ticket whose effective level is lighter than «Siempre» is refused with `DELIBERATE_BELOW_ALWAYS` (`kind`, `level`).
The four fixed kinds (payments, deleting data, sign-in, releases) and any change whose files are not yet known are
always «Siempre», so they may use it; a research ticket the owner set to «Al final» may not. An initiative is refused
the same way.

## Who may start a use

| Who | How | |
|---|---|---|
| The owner | `POST /api/projects/:slug/tasks/:key/pensarlo` from the screen (cookie only) | Yes |
| A planner's run on its own ticket | The MCP tool `deliberate`, by its own run token: a live run of the planner function, or the product owner on the ten roles, whose ticket is this one | Yes; it only queues the use |
| A worker, a verifier, the tender, a planner on another ticket, an ended run, an agent token | | `DELIBERATE_FORBIDDEN` |

The tool is on the planner's allow-list (`kit/functions/functions.json`). Who is calling comes from the connection's
run token, never from the actor sent. The tool's reply is the use's id and how many runs it will take; the agent never
sees or picks the options.

| Route (cookie only) | What |
|---|---|
| `POST /api/projects/:slug/tasks/:key/pensarlo` | `{question, facts?, sides?}`: start a use; 202 with its id |
| `GET /api/projects/:slug/tasks/:key/pensarlo` | The ticket's uses (status, result once done, question id), the week's count and the cap, and whether a use may start now (`allowed`, and `why` not: `below_always`, `open`, `cap`) |

The POST also refuses a request that carries a Bearer token even with the cookie (403), as the release route does.

**The button** (PLA-I86-5): in the step ficha (`ver=paso`), «Pensarlo mejor» is a lever in «Ahora» while the step is
not Done. It is off, with the reason as its title, below «Siempre» and past the week's cap; with a use open it opens
the panel to show where the use is. The panel (`ui/src/components/corriente/pensarlo.tsx`) holds the question
(prefilled with the step's title), the facts (one per line, twelve at most) and the sides (two or three), and
«Empezar». After that it shows the use's status, read again every 15 s while it is queued or running, and once done a
link to «Te toca», where the question is. Its words are in `ui/src/lib/pensarlo.ts`; Mando's menu has no entry yet.

## Errors

| Code | When |
|---|---|
| `DELIBERATE_BELOW_ALWAYS` (409) | The ticket's work is lighter than «Siempre», or it is not a ticket |
| `DELIBERATE_CAP` (409) | Runs per use or uses per week |
| `DELIBERATE_FORBIDDEN` (403) | Not the owner's screen and not a planner's run on its own ticket |
| `DELIBERATE_OPEN` (409) | A use on the ticket is queued, running, or its question waits |

An unknown side, or fewer than two, is `INVALID_FILTER` (`field: sides`); an empty question is `INVALID_QUESTION`.

## Tests

`test/deliberate.test.ts`, on the throwaway test database, with fake engines: no real `claude` runs.

- Check 1: a fake `ThinkEngine` records every call: each draft has the same facts and only its own side, never another
  draft's side or answer; the critic gets the finished drafts without the sides; the judge gets the rubric, the notes
  and the pinned ids; five runs in order, once each, never two at a time. `claudeThink` with a fake start: a new folder and run id per
  run, nothing else in the folder, removed after, no tools, no MCP server, no session flags, only its own prompt.
- Check 2: `checkJudge`'s refusals, a full use from the route that ends as one human-only question with two options
  and their worst cases in Spanish, the route returning no run, an agent refused the answer; three options, a missing
  worst case or English text end the use as failed with no question.
- Check 3: four sides refused as six runs; the fourth use of the week refused from the route and the tool, with no run
  started; a held use not counted.
- Check 4: a research ticket and a screen ticket at «Al final» refused; a payments change allowed; a worker, a verifier,
  the worker function, the tender, a planner on another ticket, an ended run and an agent token refused; the planner
  function on its own ticket queues a use.
- On this Mac: a fake wrapper writes six assistant turns to the log and no exit file, and Plania stops it (SIGINT to the
  wrapper's pid), the run fails «went past its 4 turns», the use ends `draft_failed` with one run kept and no question;
  two turns and a result pass, the folder is gone and the settings carry the wall; no room in memory holds a use before
  its first run, uncounted; the GET's `allowed`/`why` for below «Siempre», an open use and the cap; a Bearer alone gets
  401 and a Bearer with the cookie 403.
