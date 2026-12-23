# 0024. The steps of an initiative that do not depend on each other are built side by side and joined onto its one branch

Status: Accepted
Recorded: 2026-12-13 (PLA-I108-12). Amends [0022](0022-an-initiative-is-one-branch-and-one-pull-request.md).

## Context

ADR 0022 gave an initiative the runner builds one branch, one worktree and one pull request, and made its steps take
turns: admission's lock keys are the initiative's folder and branch (`lockKeysOf`, `placeOf`), so a second step of the
same initiative waits while one runs. 0022 said so in its consequences: «An initiative with independent steps loses
that parallelism… The measurements say the returns cost more than the parallelism bought.»

The returns are gone (one branch, no per-step merge), and what is left is the waiting. Measured on a small initiative
whose plan said three steps could go together (each needed only the skeleton): they ran one after another, and one of
them sat queued for 19 minutes with a free lane beside it. `carriles` only splits different initiatives. The same run
showed why joining them later would have hurt: all three steps appended to the same two files.

## Decision

An initiative still has **one branch and one pull request**, and a step is still a run of commits on that branch with
a recorded range. What changes is where a step is *built*: a step that does not depend on a sibling being built gets
**a folder and a branch of its own**, and Plania **joins** its commits onto the initiative's branch when it is delivered.

### Which steps, decided at admission

`decideStepPlace` (`src/runner/parallel-steps.ts`), in admission's transaction under `ADMIT_LOCK`, for a builder's step
of an initiative on one branch. The step gets its own folder when all of these hold:

- the project's `settings.velocidad.pasos_a_la_vez` is on (the default; owner-only like the rest of `velocidad`);
- more than one builder fits: `builderRoom` is the smallest of the project's lanes (`effectiveLimits`: `carriles`, never
  more than the machine's heavy slots unless the owner set the caps by hand), the builder seat's own cap (`seatCapIn`)
  and the company's `max_concurrent`. **With one lane nothing changes**: every step is built in the initiative's folder,
  as 0022 had it, with no extra worktree;
- the initiative already has its pull request, that is, a step was delivered (the skeleton), and the repository is on
  this machine (a run on a remote worker keeps the initiative's folder);
- nobody has unfinished work in the initiative's folder;
- a sibling that neither waits on this step nor is waited on by it (through `task_blockers`, any depth) is being built or
  could start now, or a sibling already has unfinished work in a folder of its own.

Otherwise the step works in the initiative's folder on the initiative's branch. Such a step **waits** (held `lock`)
while a sibling has unfinished work in a folder of its own: joining that work moves the initiative's branch, and it must
never move under a live builder. So at any moment an initiative has either one builder in its folder or builders in
folders of their own, never both.

A step **keeps the place it started in until it delivers**: its uncommitted work is there. The marker is one
`step.place {own, branch, folder, why}` event on the step, written when the run is really admitted; every later read
(the run's folder in `start`, `finish`) asks for the newest. No migration.

The folder is `<worktrees>/<project>/<INITIATIVE KEY>--<STEP KEY>`, the branch `<initiative branch>--<step key>`, cut
from the initiative's branch as it stands (`ensureWorktree` with `fromLocal`: this machine's branch, which the joins keep
current, else origin's). Everything the step waits on is already joined there, so «the commit it depends on» is the
branch's tip. A machine failure making it (`git worktree add`) goes through `start`'s one failure path and is retried by
itself (PLA-I108-1). Its footprint names the initiative, so it is torn down with it.

Dependent steps stay in order by the rule 0022 already has: a step goes Ready once the siblings it waits on are
delivered, and a step delivered from its own folder is delivered only once it is joined (below).

### The join, at delivery, by Plania

`finish` joins the step (`joinAtFinish`, `integrateCommit` in `src/runner/integrate-step.ts`), in the server, before it
records anything. The model never checks out, pushes or merges into the initiative's branch.

- **A real merge, not a rebase.** When the initiative's branch has not moved since the step was cut, or the builder
  already merged it in, the branch moves forward to the step's commit. Otherwise Plania makes a merge commit whose first
  parent is the branch's tip and whose second is the step's commit, with no checkout (`git merge-tree --write-tree`,
  `git commit-tree`). A rebase would give the step's commits new ids after the builder photographed and tested them;
  a merge keeps them, and keeps the range simple.
- **The branch and its folder.** The folder that has the branch checked out (the initiative's, when a step was built
  there) is moved with it (`git merge --ff-only`); with no such folder the ref is moved (`git update-ref`, compare and
  swap). What is uncommitted in that folder is nobody's work in progress (the rule above), so when it is in the way it
  is put aside with `git stash`, never deleted. The branch is pushed: the pull request's head is the join.
- **One at a time.** The deliveries of one initiative's steps from their own folders run one after another
  (`deliverInTurn`), so each join, and the range it gives, is recorded in the order it was made and
  `branchEndOf`/`newestDeliveredStep` keep naming the branch's real tip.
- **A clash** changes nothing and is refused inside the builder's own `finish`: `STEP_NOT_INTEGRATED {reason:
  "conflict", files, hint}`. The step is not sent back and no new run starts: **the same builder, in the same run and
  session**, merges the initiative's branch into its own branch, resolves the files named, commits and calls `finish`
  again; that commit holds the branch's tip, so the join is a move forward.
- **The quick checks run on the result.** From the join on, the delivery `finish` records *is* the joined commit: the
  evidence, the range's `to`, and the verification `finish` asks the lane for (`queueAfterFinish`, PLA-I108-8) all name
  it, so the lane checks out exactly the joined tree and runs the quick list on the files of the step's own range. No
  second runner. Where a project still runs its list inside `finish` (`verify_on_finish` true), the list ran in the
  step's folder and a join that made a merge commit is verified by the lane all the same.

### The range, in the non-linear shape

`step.commits {from, to, branch}` keeps its meaning, read along the branch's first-parent line. Each join leaves
`step.integrated {own, commit, onto, mode, branch, step_branch}` on the step; the range `finish` records is from the
`onto` of the step's first join since its last delivery to the `commit` of its last (`integratedStartOf`,
`nextStepRange`, `pendingRange` in `src/runner/one-branch.ts`). So `from..to` lists the step's own commits and the merge
commit and nothing a sibling did, and its diff is exactly what the step changed: the muestra and secret checks, the
quick list's `{files}`, the QA lane's diff, `classifyTask`'s range, the step's approval and the photo refs read it
unchanged. A step built in the initiative's folder records its range as before.

The loop's `one_writer` invariant counts a step built beside its siblings per step (its own worktree) and the
initiative's folder still holds one writer at most; the simulation plays the same decision (`placeDecision`) and also
checks that no builder is in the initiative's folder while a sibling is built in its own.

### What the earlier parts of the initiative do with it

- **One pull request** (0022): unchanged. `open_pr` from a step's own folder hands back the initiative's pull request
  (it exists: a folder of its own is only given once it does).
- **One session** (PLA-I108-11): a step in its own folder has a session of its own and does not become the initiative's
  shared session; the steps built one after another in the initiative's folder keep sharing it.
- **Photos once** (PLA-I108-3) and `isOneBranch`: a step in its own folder is still a step of an initiative on one
  branch; it gets no photo pass of its own. Its builder's `look` photos are of its own commit, and `finish` matches them
  against that commit, not the merge commit.
- **The warm look copy** (PLA-I108-10) is one per initiative: builders in different folders take turns on it (the
  database is kept, the server restarts in the asking folder). That is serial, not a deadlock: a look holds the copy
  only while it runs and waits on nothing a sibling holds.
- **The close and the landing** work on the branch's tip and only start when every step is delivered; a step from its
  own folder is delivered only when joined, so the tip then holds every step.
- **Heavy work** still goes through the heavy slot, per command, and the number of builders is never above the lanes
  (`capHold`), the seat's cap, the company's ceiling and the memory admission; `serialize_areas` still holds two steps
  whose files overlap.

### The planner

Joining only works when steps stay out of each other's lines. The planner's kit (`kit/roles/product-owner.md`,
`kit/functions/planner.md`) asks the skeleton to lay out **one file or one seam per later step**, and says that two steps
that must edit the same file are not independent. The builder's kit and run prompt say what a step in its own folder
may touch and what to do on `STEP_NOT_INTEGRATED`.

## Alternatives not taken

- **Rebase the step onto the branch.** Linear history, but new commit ids for work already photographed and tested, a
  force-push of the step's branch, and a rewrite the builder's session does not know about.
- **Send a clashing step back to Ready.** A new run, a cold session, and a wait in the queue for something the builder
  can fix in a minute while it still holds the whole context.
- **Always a folder per step.** A cold install per step again, which 0022 removed; and nothing gained with one lane.
- **Join in the background after `finish`.** `finish` would record a commit that is not on the branch, and every reader
  of the range would need a second state.

## In flight, and the way back

- Nothing moves when this ships: a step being built keeps its place (a step with no marker that is In progress counts
  as work in the initiative's folder, so its siblings wait as before).
- Turning `pasos_a_la_vez` off affects steps admitted after: a step already in its own folder finishes there and is
  joined; steps admitted meanwhile wait for it, then go one at a time in the initiative's folder.
- Going back in the code is reverting the change after the steps in their own folders delivered. `step.place` and
  `step.integrated` are ignored by older code; a range recorded from a join is an ordinary range.

## Consequences

- Independent steps of an initiative use the lanes the machine has; on a one-lane machine nothing changes.
- A step in its own folder pays a new worktree (modules cloned from the checkout when the lockfile matches) and a
  session of its own. The decision gives one only when another builder can really run beside it.
- A clash between siblings is met at delivery, by the builder that caused it, in the same run. The skeleton's seams are
  what keeps that rare.
- The initiative's branch gets merge commits. Its first-parent line is what Plania reads.
- Not done here: the queue's prewarm does not make a step's own folder ahead of admission; a step's own branch is left
  on origin when the builder pushed it; a run on a remote worker never gets a folder of its own.
