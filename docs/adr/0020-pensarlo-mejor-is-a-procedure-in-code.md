# 0020. «Pensarlo mejor» is a procedure in code, with caps the owner does not raise

Status: Accepted
Recorded: 2026-12-03 (the fork's PLA-I3-16); ported 2026-12-04 (PLA-I86-5)

## Context

Some steps cannot be undone: deleting data, moving money, changing how people sign in, a release. For those Plania 2
wants a better answer than one run's first idea. Letting models argue in rounds costs many runs of the one plan, tends
to converge on whoever spoke last, and gives the owner a transcript to read instead of a choice. A prompt that says
"draft, critique, judge" can be skipped, shortened or repeated by the model running it.

## Decision

- **The order is code** (`src/runner/deliberate/procedure.ts`): two or three drafts, one critic, one judge, once each.
  The code builds each prompt and passes exactly what that run may see; each run is a new tool-less, session-less run
  in a folder of its own, through the run wrapper (on this Mac there is no El motor: Plania keeps the turns budget by
  reading the wrapper's log and stopping the run through its process group). No debate rounds and no retries: every run is counted against the
  use's cap and a run past it throws before it starts.
- **What the runs are told is data in `kit/`**: the sides, the three system prompts and the rubric, so they change
  with a diff like the rest of the kit.
- **The judge's answer is checked by code**, not trusted: at most two options, each from a real draft, with its worst
  case and its way back (or that it has none), no pinned decision contradicted and every one answered for, a one
  sentence reason, and plain words in the owner's language. A failed check ends the use with nothing shown.
- **It reaches the owner as the existing human-only question with options**, not a new card: he answers it like any
  other, and no agent can.
- **Only work at «Siempre» may use it**, as `src/asking/` reads the ticket; only the owner's screen or a planner's run
  on its own ticket may start it, and the planner's tool only queues it.
- **Caps in code**: five runs per use; three uses a week for the whole company. The weekly cap is a constant, **not an
  owner setting**: its worth is that the procedure stays kept for the few steps that need it, each use already reaches
  him as a question, and a number he would raise the first time it stops him guards nothing. Changing it is a code
  change with its reason beside it.

## Consequences

- A use costs at most five plan runs and at most fifteen a week, all visible as `deliberation_runs` records with
  exactly what each run was given, for audit; the screen's route never returns them.
- A judge that writes a ticket key, a command or English text to a Spanish-speaking owner wastes the use; the rule is
  deliberately strict, since the alternative is showing him words he cannot act on.
- A use runs in the server's process. A restart loses it; the next request ends it as failed (`interrupted`) after an
  hour, so it neither blocks its ticket nor counts as running forever.
- The weekly cap is company-wide because the plan is: one project's uses leave fewer for the others that week.

## On this Mac (PLA-I86-5)

- No El motor: every run goes through `wrapper.mjs` like every runner run; Plania stops a run past four turns, and
  `--max-turns` stays as a second layer.
- The drafts run one after another (8 GB), and a memory check before each run is their admission.
- The owner starts a use from the step ficha's «Pensarlo mejor» button, which knows before a click whether a use may
  start and why not.

## Amendment 2026-12-04 (PLA-284): the weekly cap is removed

The owner asked for no fixed limits that stop work he ordered. The three-uses-a-week cap is gone; five runs per use
stays, because it is the shape of one use, not a quota. What protects the shared plan now is the company's plan-usage
guard (`plan_guard_pct`), which holds every run, a use's included, when the plan is near its limit. The parts of this
record above that rely on the weekly cap no longer hold.
