# 0016. Night missions are a cycle in code, inside a weekly share the owner sets

Status: Superseded by PLA-I93 (the owner removed El mundo and the night shift with it, 2026-12-08)
Recorded: 2026-12-04 (PLA-I86-4, Plania 2 on the MacBook; from the fork's PLA-I3-14)

## Context

Plania 2 wants approved changes to keep moving while the owner sleeps: a change with behaviours he approved and hidden
scenarios can be worked, checked and redone without him, because the scenarios, not he, judge it. Three risks come with
it: a long agent session that keeps its dead ends, a night that spends the plan the day needs, and something landing
or being published with nobody watching. The pinned decisions hold: an agent never lands or publishes; payments,
deleting data, sign-in and releases always ask; Plania 2 runs on the subscription only.

## Decision

- **A mission is a record** (`night_missions`): one ticket, its budget (attempts, plan used), its attempts, its state
  (waiting, working, verifying, passed, failed, stopped) and why it ended. The store holds the whole state, so a sleep or
  a restart costs a boundary, never the mission.
- **The cycle is code, not a prompt.** `src/runner/night/missions.ts` queues a worker run, then runs Plania's own check pass
  (`src/world/checks.ts`) on the old and the new version, reads the proof itself, and on a failing pass queues a new
  worker run. The measured result is the verdict: no verifier run judges a mission (00-macbook M3). It uses the runs
  and seats that exist (`insertRun`, admission, the engine port); there is no second runner.
- **Each attempt starts clean.** A mission run carries a mark in its reason and the runner never resumes its earlier
  session. The new worker is told the ticket, the behaviours and which behaviours still fail, in the owner's words,
  never the scenarios. A fresh context is the point of an attempt; carrying the last one's reasoning is what the
  restart is for avoiding.
- **The night owns the ticket while it works it.** The loop wants nothing for a ticket in a working or verifying
  mission, and the failed-run sweep leaves it alone, so exactly one thing queues its runs.
- **A share of the week, set by the owner, per project.** `settings.night.share_pct` (owner-only, default 0: no night
  work). Night use is measured in points of the plan's seven-day window, from `planReadings` and the runs' recorded
  usage. Night work also stops at the window's limit as `planView` reads it, ignoring the screen's override.
- **Order by value per plan used**, one mission at a time: priority and the owner's requests (as `get_next` orders
  them) over the median plan used of similar runs.
- **The MacBook stays awake only while a mission works** (00-macbook M6): one `caffeinate -i -s -w <pid>`, released
  when nothing of a mission is at work. Nothing starts off AC power (`pmset -g ps`), and a sleep in the middle of a
  mission is recorded on it and told in the morning. The screen says to leave the MacBook open and plugged in.
- **Nothing is published at night**, and a night mission lands nothing itself: a passed change goes on through the
  owner's Aceptar or «Solo si falla» with its landing check, which refuses the four fixed kinds.
- **A failed mission raises exactly one card** and leaves the branch and the records as they are.

## Consequences

- Per-project shares can add up past what the owner meant for the whole plan; the scheduler runs one mission at a time
  and every project's share is checked against its own runs. A company-wide share would need a company setting the
  registry does not have yet.
- One mission at a time is slow when many changes are waiting; it keeps the night's plan use predictable. Raising
  `NIGHT_PARALLEL` is a later decision.
- A worker run's claim is not released between attempts (an ended run's lease is free to claim, PLA-198). When a
  mission stops, the ticket goes back to the day's flow as an ended run left it.
- The night depends on the MacBook staying open and plugged in. Plania holds the power assertion itself, but cannot
  stop a closed lid from sleeping the Mac; a battery night starts nothing and is told in the morning.

## Where it shows

`src/runner/night/` (settings, plan, missions, power, the tick), migration 0089, `night_missions` in `src/db/schema.ts`, `settings.night` in
`src/mcp/settings-registry.ts`, the mark read in `src/runner/runner.ts`, `inMission` in `src/runner/loop/`, the skip in
`src/runner/failed.ts`, the tick in `src/jobs/heartbeat.ts`, `src/api/night.ts`, the night fact in `src/brief/facts.ts`,
`ui/src/components/corriente/turno-noche.tsx`, `ui/src/lib/turno-noche.ts`,
`docs/night-shift.md`, `test/night-shift.test.ts`, `test/night-words.test.ts`.
