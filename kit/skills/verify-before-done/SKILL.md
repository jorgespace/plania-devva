---
name: verify-before-done
description: Requires fresh proof before a delivery is declared finished, meaning the project's checks run once at the final commit, by Plania after finish where the project has a verify list, with their output read. Use when Taller is about to call finish, tick a Done when item, or write that something works, passes or is fixed, on every delivery however small, and whenever a result comes from a subagent, an earlier run or another agent.
---

# Verify before done

No claim without output. "Done", "passes", "fixed" and "works" each need a command that ran in this
run, at the commit you deliver, whose output you read. Anything else is a hope.

## Plania tools

- `get_task`: the `checks` (Done when), each with its `n` and whether it is done.
- `get_project`: `settings.qa.verify`, the project's own list of checks (`name`, `command`). It is the
  list Plania runs on the commit you deliver, after `finish` records it; the run's prompt names it under
  «Checks Plania runs on your delivery».
- `look`: stills of your own worktree's app, one per view and size, each with a file to open. The only
  proof a visual item takes.
- `add_result`: evidence on its own. `set_check`: tick one item. `waive_check`: an item that will not
  be done, with the reason.
- `finish`: the result and the move to In review, together or not at all, in seconds. The full run of
  the verify list comes after it, outside your run, on a clean checkout of the commit you deliver; its
  answer says so (`verification {state, commit, checks}`).
  A project that keeps its checks inside `finish` says so in the run's prompt: there `finish` is the run.
- `create_task`: breakage you found that is not yours.

## Steps

1. **Find the checks.** The verify list is the one the run's prompt names (`settings.qa.verify`, plus
   the host's build). Anything else the project has (its context's commands, the manifest's scripts:
   test, type check, lint, build) and the list lacks is yours to run.
2. **Commit first.** `git status` is clean, and `git rev-parse HEAD` is the commit you will name. Proof
   for uncommitted code is proof for something you are not delivering.
3. **While building, the tests next to your change and the type check were enough.** Do not run the
   whole verify list yourself now: Plania makes that run, whole, once, on the commit you deliver, after
   `finish`. A filtered subset or watch mode never stands in for it.
4. **Run whole, once, what the list does not cover.** With no verify list at all, that is every check
   the project has. Read the end of each output: the exit code, the counts, the names of what failed.
   A long output is not a pass. Cut-off output or a timeout is not a pass.
5. **Go through the Done when items one by one.** For each, name the output that proves it. An item
   nothing proves is open: do the work, or `waive_check` with the real reason.
6. **Something a person sees on a screen is proved by looking.** After the commit, call
   `look {key, views}`: `dirty` must be false and `commit` the one you deliver. Open each still's file
   and check the item against it, at every size it names. Then `add_result` kind `visual`, verdict
   `pass`, `commit`, `attachments` the stills' `image_url`, `check_ns` the items those stills prove,
   and a `cite` that says what each still shows. A unit test or a type check never ticks a visual item
   (`VISUAL_NEEDS_PHOTO`). Never start the app or make a database by hand to look.
   If `look` fails (`LOOK_FAILED`), do not stop and do not ask the owner: call `finish`. The visual
   items wait for Plania's photos of the delivery, which tick them or send the step back.
7. **Call `finish`** with `result: {kind, verdict: "pass", cite, commit, command, exit_code, counts,
   check_ns}`, plus `pr_url`, `branch`, and `muestra` when the change touches the screen. `cite` says
   what you ran and what it showed, with the real numbers: the related tests and the type check, never
   a full run you did not make. Plania adds its own record of the list when it has run.
8. **When a check fails after `finish`**, the step comes back to you in Ready with the failing lines in
   its note (inside `finish`, where the project keeps its checks there: `VERIFY_FAILED`). Read them, fix,
   commit, and call `finish` again. Everything runs again: the earlier passes belonged to an older commit.

## What is not evidence

- What you remember from earlier in this run, before the last change.
- A subagent's or another agent's "all tests pass". Run it yourself.
- A handoff note or a previous session's result.
- A pass by QA or CI on another commit.
- "It should work", "the change is trivial", "only the comments changed".
- A check that ran but whose output you did not read.

## When something fails that you did not break

Show it: run the same command on the base commit and see it fail there too. Say so in a separate
`add_result` with verdict `warn`, naming the command. Never hide it, never delete or skip the test, and
do not repair unrelated breakage inside this ticket: `create_task` for it.

## What `finish` may answer

| Error | Meaning | What to do |
|---|---|---|
| `CHECKS_OPEN` | Done when items still open, listed by `n` | Prove them (`check_ns`), or `waive_check` with a reason |
| `VISUAL_NEEDS_PHOTO` | Visual items are open and this run never called `look` | Call `look`, tick them with a `visual` result that carries the stills; if `look` fails, call `finish` again and they wait for Plania's photos |
| `EVIDENCE_STALE` | Your pass names a commit that is no longer the branch head | Run the checks again at the head |
| `VERIFY_FAILED` | Only where the project keeps its checks inside `finish`: Plania ran the verify list in your worktree and one failed | Read the failing lines, fix, commit, call `finish` again |
| `REVIEW_CHECK_CAUGHT` | One of the owner's own checks, run after the verify list, caught something (`caught [{name, message, lines}]`) | Do what each `message` says, commit, call `finish` again. Never skip it. A catch that is plainly a false alarm: say so with `catch_not_useful {catch}`; the check still has to pass |
| `MUESTRA_REQUIRED` | The diff touches the screen and no `muestra` came with it | Pass `muestra {frase, vistas, pasos}`, in plain words in the owner's language |
| `MUESTRA_PATH` | A view's `path` is a placeholder (`<id>`, `[id]`, `:id`), or answers 404 / the «not found» page on the delivery copy | Use the route's real segments and a real value (seeded in `datos`), or `path_command` for a value only the copy can make (see `pr`) |
| `TASK_MISSING_PR_URL` | A code ticket with no pull request | Open it (see `pr`), or `no_pr_reason` |

Never answer a refusal by weakening the check, waiving an item that was simply not done, or reporting
a pass you did not see.

## Say it as it is

In the result and in the thread, write what ran: «Pasa: 142 de 142 en `abc1234`». Not «debería
funcionar». When part of it is not verified, say which part.

## Done when

- Every check the project has ran whole at the commit you deliver: the verify list by Plania (after
  `finish`, or inside it), the rest by you, and you read the end of each output, of the refusal, or of
  the note a failed check sent back.
- Every Done when item is ticked by evidence, or waived with its reason; a visual one by stills you
  opened, or left waiting for Plania's photos after a `look` that failed.
- The result's `commit` is the branch head, and its `cite` has the real counts.
- `finish` was accepted.

Origin: seed skill from the audit of 2026-11-17 (AUDIT-1, AUDIT-4). It prevents a delivery that reaches review on a pass the builder reported but never ran, so the failure is found a run later by QA and costs a second build. Changed 2026-12-11 (PLA-I99-6) from a month of deliveries: builders ran the whole list themselves (a median of 188 and 236 seconds on the two projects with a real list), `finish` ran it again (161 and 228), and 71 of 158 deliveries had run the full suite twice or more before `finish`; test commands were 30% of a delivering run's time and `finish` another 18%. Changed 2026-12-12 (PLA-I105) after a build run on a screen step could not see its own work: it tried to make a database copy by hand, the machine refused, the visual items could neither be proved nor waived, and it asked the owner to accept them unmeasured. `look` gives the builder its own stills, and a visual item no longer stops a delivery.
