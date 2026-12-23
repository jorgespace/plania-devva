# 0022. An initiative the runner builds is one branch and one pull request; a step is a run of commits

Status: Accepted
Recorded: 2026-12-11 (PLA-I99-9; the owner chose the shape the same day)

## Context

Run logs from 27 Nov to 11 Dec 2026: 74 of 151 builder runs were returns to a step already worked, 39% of builder
hours. On one five-step initiative the owner asked for one change on step 2; steps 3, 4 and 5, delivered hours before,
went back to the builder five times only to merge the start branch and pass the whole delivery again. Every step also
started in a new worktree with a cold install and build.

The cause is the shape. Each step of an initiative gets its own branch (`branchFor`, `src/runner/worktree.ts`), its
own worktree (`<root>/<project>/<STEP KEY>`) and its own pull request into the start branch. A chained step is cut
from the branch of the step under it (`src/runner/stack.ts`), may only be accepted after it (`stackHold`, refusal
`STACK_ORDER`), and after every accept the other open deliveries are checked for conflicts and sent back
(`bounceConflicting`, `src/api/thread-actions.ts`). A delivery that clashes with the start branch is refused at
`finish` (`BRANCH_CONFLICTS_BASE`, `baseConflictCheck` in `src/mcp/agent-surface.ts`) and at Aceptar (`MERGE_CONFLICT`,
`conflictBack`). Every one of those is a return.

An initiative already has an integration branch (`tasks.branch` on the initiative, set through `integration_branch`,
registered in `branches` by `registerIntegrationBranch`, `src/mcp/branches.ts`). Sessions that build by hand use it:
`claim` defaults a phase's workspace to it, `open_pr` accepts it as the head of every phase (PLA-256), `finish`'s
migration check counts a sibling phase's migrations (PLA-254), and both pollers already move every In review ticket
that shares a merged pull request's `pr_url` to Merged (`src/jobs/github.ts`, `mergedNow` in
`src/api/thread-actions.ts`). The runner never reads it.

## Decision

An initiative the runner builds has **one branch, one worktree and one pull request**. A step is a run of commits on
that branch. Accepting a step merges nothing. A change the owner asks for is a new commit on top. The pull request
lands once, after the initiative's close (PLA-I99-3, PLA-I99-12). A standalone ticket keeps its own branch and pull
request, exactly as today.

### Which initiatives: the setting, and the marker

- **The setting** is `settings.velocidad.una_rama` (boolean), beside the other speed switches (`src/runner/velocidad.ts`,
  `checkVelocidad`, the settings registry). It is read only when an initiative's first step is admitted.
- **Default: on** since PLA-I99-12 (the one pull request lands after the close; it shipped off in PLA-I99-10). A project
  turns it off with `set_project` or on the screen (Ajustes, Avanzado, «Cómo entra una iniciativa a la copia de
  prueba»), owner-only like the rest of `velocidad`. A project with no repository on GitHub (or with no code) never gets
  the marker, whatever the setting: nothing could land its pull request.
- **The marker.** When the runner admits a step of an initiative, the project's setting is on and no step of that
  initiative has started in the old shape, the initiative is put on one branch, once, in the admission's transaction
  (under `ADMIT_LOCK`, so two lanes cannot decide it twice): its integration branch is set and registered as today
  (`registerIntegrationBranch`), and one `initiative.one_branch` event `{branch, from}` is written on it. **That event is
  the marker**: every later read (admission, the worktree, `finish`, `open_pr`, Aceptar, the chaining rule, the photo
  pass, the screen) asks whether the step's initiative has it. No migration: the event and the `branch` column already
  exist.
- **Started in the old shape** means any step of the initiative records a branch, a pull request, or a claim workspace
  on a branch other than the initiative's. Such an initiative never gets the marker.
- **The branch.** The integration branch already set on the initiative (by hand) is kept; else, when the early skeleton
  was built (`earlyBaseOf`), the idea's branch becomes the initiative's (the skeleton's commits are already on it);
  else `branchFor(<initiative key>, <project pattern>)`, cut from `origin/<start branch>`.

### Each place that assumed a pull request per step, and what it becomes

| Where | Today | On one branch |
|---|---|---|
| The worktree and branch a step gets (`start`/`startRun`, `prewarmQueued` and admission's lock keys in `src/runner/runner.ts`; `ensureWorktree`) | `<root>/<project>/<STEP KEY>` on the step's branch, cut from the start branch, the step under it (stacked) or the idea's skeleton branch | `<root>/<project>/<INITIATIVE KEY>` on the initiative's branch. The first step makes it; every later step runs in the same folder and starts where the last one ended. Its install and build caches stay from step to step. It is torn down with the initiative (its footprint names the initiative) |
| One writer (`lockKeysOf`, `src/runner/admission.ts`; the loop's `one_writer` invariant, `src/runner/loop/model.ts`) | One run per step's worktree and branch | The lock keys are the initiative's folder and branch, so admission holds a second step of the same initiative while one runs. Lanes (`carriles`) only split different initiatives and standalone tickets. The invariant counts writers per initiative's folder |
| Chaining (`linkedChained`, `phaseChained` in `src/mcp/blockers.ts`) | A step waits until the step under it landed (Merged, Released, Done), or is In review with a branch when `apilar` is on | A sibling step it waits on counts once it is **delivered** (In review or later), whatever `apilar` says: accepting merges nothing, so waiting for a merge would wait for the close |
| Stacked steps (`stackBaseOf`, `stackHold`, `stackedOn`, `src/runner/stack.ts`; `STACK_ORDER` at Aceptar) | Cut from the step under it; accepted only after it | Do not apply: there is one branch and nothing to accept in order. Kept for standalone chains and old-shape initiatives |
| `open_pr` (`src/mcp/open-pr.ts`) | Opens the step's pull request from its branch | Opens the initiative's pull request the first time (title: the initiative's, body ending `Plania: <INITIATIVE KEY>` so the poller links it to the initiative) and hands back the same one after that (`created: false`). The step records that `pr_url` |
| `finish` (`src/mcp/agent-surface.ts`) | Records the result and moves the step to In review; refuses a branch that clashes with its pull request's base (`BRANCH_CONFLICTS_BASE`) | Records the step's **commit range** on the branch: `from`, the branch head the step's run started on; `to`, the commit its result names (event `step.commits {from, to, branch}`). Its evidence names `to`. The base-conflict check does not run: the initiative's branch is brought up to date once, at the close |
| Evidence at the head (`staleFor`, `passOnHead`, `EVIDENCE_STALE`) | A pass on an older commit than the branch head is stale | A step's pass is judged at its own last commit (`to`), not the branch head: later steps' commits on top never make an earlier step's evidence stale |
| The photo pass (`src/captures/probador.ts`, «antes» on the start branch's copy, «después» on the delivery's copy at its head) | Before: the start branch. After: the step's branch head | Before: the commit before the step (`from`). After: the step's last commit (`to`) |
| Aceptar and the automatic accept (`accept`/`merge`, `src/api/thread-actions.ts`; `src/api/auto-accept.ts`) | `gh pr merge` of the step's pull request into the start branch, `pr.merged`, the step to Merged, the start copy refreshed, siblings checked for conflicts | **Merges nothing.** The step is marked accepted at its last commit (event `step.accepted {commit, by}`, domain event `change.accepted {by, commit, lands_with}`), the card records `{accepted: true, merged: false, commit, initiative}`, and the step stays In review until the initiative's pull request merges. No conflict check, no `STACK_ORDER`, no start-copy refresh, no `bounceConflicting`. The next step does not wait for it |
| «Pedir cambios» (`changes`, same file) | The step back to Ready; its builder fixes it on its own branch, often after merging the start branch | The step back to Ready; its builder is woken on the **same** branch and worktree (after any step running there ends: one writer). Its fix is a new commit on top, and its next `finish` records the new range. Steps delivered after it are not sent back. Their pictures are taken again only for the views the fix's own muestra names (the same view path) |
| The conflict send-back (`conflictBack`, `bounceConflicting`, `conflictWake`; the runner's `conflictBackOf`) | After every accept, open siblings that now clash with the start branch go back to Taller | Never runs for an initiative's steps: they share one branch, so they cannot clash with each other, and the branch meets the start branch once, at the close |
| The pollers (`src/jobs/github.ts`; `mergedNow`) | One merged pull request moves its ticket, and every In review ticket with the same `pr_url`, to Merged | Unchanged: the initiative's pull request merging moves every step that carries its `pr_url` to Merged in one pass, and Released follows per step as today |
| The diffs `finish` reads (`muestraCheck`, `secretCheck`: `base...branch`) | The step's whole branch against its base | The step's own range, `from..to`: a step answers for its commits, not for the steps before it |
| A red CI or a review on the pull request (`pollCi`, `pr.reviewed` in `src/jobs/github.ts`; the loop's `pr-feedback` want) | Goes to the one ticket the pull request is linked to | The pull request is the initiative's: a red CI or a review goes to the newest delivered step (the one whose range ends at the head), which fixes it with a commit on top |
| The QA lane (`src/runner/qa.ts`: `prHead`, `openLanes`, the diff `origin/<start>...HEAD`) | Reviews the step's pull request head, in a worktree keyed by the step | Reviews the step's last commit (`to`) and the diff `from..to`; the per-initiative review at the close is PLA-I99-1..3's |
| The stage's pull request facts (`projectEtapas`, `src/api/etapa.ts`, PR row per `task_id`; `entrega-rota.ts`, `file-step.ts`) | One PR row per step | Read by the step's `pr_url`, which every step of the initiative shares |
| The early skeleton (`EARLY_EVENT`, `earlyBaseOf`) | Step 1's branch is cut from the idea's branch | The idea's branch **is** the initiative's branch |
| The screen (`src/api/etapa.ts`, `src/state/turn.ts`, `ui/src/lib/`) | An accepted step is Merged at once | An accepted step stays In review with its card closed; its stage reads accepted and its card says, in plain Spanish, that it lands with its initiative. Its turn is nobody's to take: it waits on the initiative's close |
| What the builder is told (`kit/`, `src/mcp/protocol.ts`, the stacked-step and conflict lines of the run prompt, `conflictBackOf` in `src/runner/runner.ts`) | Open your step's PR; if it clashes, merge the start branch; a stacked step rebases onto the step under it | On an initiative's branch: commit on top of what is there, never merge or rebase the start branch, `open_pr` returns the initiative's PR. `PROTOCOL_VERSION` is bumped where `open_pr` and `finish` change meaning |

### The code that goes away

For an initiative on one branch none of these run: `stackBaseOf`/`stackHold`/`stackedOn`, the `STACK_ORDER` refusal, the
`apilar` rule's role in chaining, `bounceConflicting`, `conflictBack` and its wake, `baseConflictCheck`
(`BRANCH_CONFLICTS_BASE`), the per-step `gh pr merge`, and `refreshAfterMerge` after an accept. They stay in the code for
standalone tickets and for initiatives in the old shape. Once PLA-I99-12 turned the default on and no old-shape
initiative is open, a debt ticket removes what only old-shape initiatives used.

### The landing (PLA-I99-12)

`src/api/landing.ts`, swept by the heartbeat. An initiative on one branch lands when every step is accepted at its last
commit (a `step.accepted` newer than its newest `step.commits`), the close passed after the last delivery
(`closeCleared`) and its pull request's checks are not red or running.

- **Who lands it.** Under one review per module (`velocidad.revision` `por_modulo`, the default) the owner is asked once,
  on the module review card (every step's photos, the close's photo set, QA's findings), before anything merges; his
  «Se ve bien» lands the pull request, and any other answer wakes the product owner as before. Where every step is
  reviewed by itself (`por_paso`) each step already has its accept, the owner's or the project's own switch's under its
  rules, so Plania lands the pull request itself (never while the project's or the company's runs are paused, unless
  the owner accepted every step himself). Nothing else lands it: no agent, no tool.
- **One merge.** `mergePr` (shared with Aceptar: only into the start branch, Camino's required checks, the head it read),
  one `pr.merged` on the initiative `{by, steps, question_id}`, and every step In review moves to Merged; the pollers do
  the same from the merge alone, and Released follows per step.
- **A clash with the start branch** is read once before the owner is asked and again by the merge itself. The newest
  delivered step (its range ends the branch) goes back to Ready with the reason, alone; its builder merges the start
  branch in with one commit on top (the one time that is allowed), and its next delivery is accepted and closed like any
  other. `landing.conflict` on the initiative names the step.
- **A later delivery** makes an open review stale: it is withdrawn and a new one is asked once the module is ready again.
- **A red check or a review** on the pull request goes to the newest delivered step (`feedbackStepOf`); a head past every
  delivery is the work of the step being built.
- **A step's own range** is what `finish`'s muestra and secret checks read (`pendingRange`), and what the QA lane checks:
  a copy of the step's own at its last commit with no branch checked out, and the diff `from..to`.

## In flight, and the way back

- **When the change ships**, nothing moves. An initiative with any step started keeps a branch and a pull request per
  step and finishes that way. Only an initiative whose first step is admitted after the project's setting is on gets
  the marker.
- **Turning the setting off** affects only initiatives that have not started: an initiative already on one branch
  finishes on it (its steps' commits live on one branch; splitting them back is not attempted).
- **Going back in the code** is reverting the pull requests, after letting the one-branch initiatives finish (setting
  off, wait for them to close). Nothing needs undoing in the data: the `initiative.one_branch`, `step.commits` and
  `step.accepted` events are ignored by the old code, and the initiative's branch is an integration branch like the ones
  sessions set by hand.

## Consequences

- A step costs one worktree for its whole initiative: no cold install per step, no start-branch merge per step.
- Two steps of one initiative never run at once. An initiative with independent steps loses that parallelism; lanes go
  to other initiatives and standalone tickets instead. The measurements say the returns cost more than the parallelism
  bought.
- A conflict with the start branch is met once per initiative, at the close, instead of once per step and per accept.
- The owner's accept of a step is a judgement, not a merge: what lands is the whole initiative, once (PLA-I99-12).
