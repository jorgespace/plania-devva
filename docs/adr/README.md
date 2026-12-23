# Decision records

Short records of decisions that shape Plania and that someone might otherwise undo by accident. Each
one says what was decided, why, and where the code shows it.

These are decisions about **Plania itself**. Decisions about a product live in that project's decision
log in Plania (`add_decision`), not here.

## Format

One file per decision, `NNNN-short-title.md`, numbered in the order recorded. At most one page.

```markdown
# NNNN. The decision, as a sentence

Status: Accepted | Superseded by NNNN
Recorded: YYYY-MM-DD

## Context
What made a decision necessary. Two to five sentences.

## Decision
What we do. Stated so that a change can be checked against it.

## Consequences
What this costs and what it rules out, as well as what it buys.

## Where it shows
The files, rules and tests that hold the decision in place.
```

## Rules

- Record a decision when it was **made**, or when it is found in the code and not written down. The
  first five were found: they were already visible in the code on the day they were recorded.
- A record is not edited to change the decision. Write a new one and mark the old one
  `Superseded by NNNN`. Fixing a path that moved is fine.
- No record for something a test or a type already makes impossible to get wrong, or for a choice
  nobody would be tempted to reverse.
- Before changing code that a record names under "Where it shows", read the record.

## Index

| No. | Decision |
|---|---|
| [0001](0001-the-plan-lives-in-plania.md) | The plan lives in Plania, not in product repos |
| [0002](0002-product-repos-carry-no-agent-files.md) | Product repos carry no agent files |
| [0003](0003-runs-never-touch-main-and-never-merge.md) | Runs never touch main and never merge |
| [0004](0004-qa-reviews-in-a-fresh-session.md) | QA reviews in a fresh session |
| [0005](0005-the-kit-lives-in-git-and-runs-are-stamped.md) | The agents' kit lives in git, and every run is stamped with its version |
| [0006](0006-owner-written-knowledge-lives-in-versioned-data.md) | What the owner writes for an agent lives in versioned data, and runs are stamped with it |
| [0007](0007-teams-are-data-and-travel-in-the-open-layout.md) | Teams are data, and a company travels as text in the open agent-companies layout |
| [0008](0008-one-pedir-per-project-one-palette-for-the-app.md) | One Pedir bar inside a project, one Pedir palette for the app |
| [0009](0009-domain-events-are-rows-written-with-the-rows-they-explain.md) | Domain events are rows written in the same transaction as the rows they explain |
| [0010](0010-sealed-runs-on-the-mac-are-the-sandbox-and-deny-rules.md) | Sealed runs on the Mac are Claude Code's sandbox and deny rules |
| [0011](0011-a-writer-that-lost-its-lease-is-fenced.md) | A writer that lost its lease is fenced |
| [0012](0012-functions-are-seats-the-runner-already-knows.md) | The four functions are seats the runner already knows, and the server, not the offer, keeps the worker from judging |
| [0013](0013-the-loop-wakes-agents.md) | The loop wakes agents; the wake table is gone |
| [0014](0014-asking-levels-per-kind-of-work.md) | How much reaches the owner is a level per kind of work, and only he switches it |
| [0016](0016-night-missions-are-a-code-cycle-inside-a-share.md) | Night missions are a cycle in code, inside a weekly share the owner sets, with the MacBook kept awake only while one works (superseded by PLA-I93) |
| [0017](0017-sketches-are-a-lane-of-their-own-that-touches-nothing-real.md) | Sketches are a lane of their own, and a sketch run is built to touch nothing real |
| [0018](0018-the-product-map-is-a-read-over-scenario-results.md) | The product map is a read over Plania's own scenario results, and a part is an initiative (superseded by PLA-I93) |
| [0019](0019-the-new-screen-is-a-switch-over-the-same-data.md) | The new screen is a switch over the same data, and «Parar todo» is one route |
| [0020](0020-pensarlo-mejor-is-a-procedure-in-code.md) | «Pensarlo mejor» is a procedure in code, with caps the owner does not raise |
| [0021](0021-upkeep-proposes-and-counts-it-never-lands-or-judges.md) | Upkeep proposes and counts: the tender's fixes are ordinary tickets, simulated users never prove, a kit change is proven by a trial a person starts |
| [0022](0022-an-initiative-is-one-branch-and-one-pull-request.md) | An initiative the runner builds is one branch and one pull request; a step is a run of commits, accepting it merges nothing |
| [0023](0023-the-builder-sees-the-screen-it-changes.md) | The builder sees the screen it changes (`look`, its own browser); a visual item closes with photos and never stops a step |
| [0024](0024-independent-steps-of-an-initiative-are-built-side-by-side.md) | The steps of an initiative that do not depend on each other are built side by side, each in its own folder, and Plania joins each onto the initiative's one branch at delivery (amends 0022) |
| [0901](0901-el-motor-supervises-runs.md) | This fork: El motor supervises runs |
| [0902](0902-one-serialized-writer.md) | This fork: one serialized writer over a commit log, with snapshots |
| [0903](0903-sealed-runs-are-containers-the-motor-starts.md) | This fork: where El motor is set up, sealed runs are containers it starts |

Records of the devva fork only are numbered from 0901, so they never collide with the next one that comes in from
upstream. Upstream's records speak of Postgres transactions and migrations; [devva-fork.md](../devva-fork.md) says what
stands in their place here.
