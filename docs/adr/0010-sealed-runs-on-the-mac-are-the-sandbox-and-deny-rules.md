# 0010. Sealed runs on the Mac are Claude Code's sandbox and deny rules

Status: Accepted; amended by PLA-I93-5 (2026-12-08): the hidden scenarios folder went with El mundo, so the wall is Plania's checkout and its other places, the same for a verifier and a worker (docs/sealed-runs.md).
Recorded: 2026-12-04 (PLA-I83-7, on PLA-I83-2's measurements)

## Context

Plania 2 checks a builder's work against hidden scenarios. A builder that can read them can pass the check without
doing the work, and every run can read Plania's own `.env`. The deny rules every run carries are rules Claude follows,
not a wall: a command written another way gets through. The fork that first built Plania 2 sealed runs in Docker
containers started by a motor. On the owner's MacBook (8 GB, no Docker, nothing paid) that is not available.

PLA-I83-2 measured Claude Code's own sandbox (Seatbelt on macOS) under `claude -p` with the runner's real flags: it held
for every process the run's shell started (node, python, perl, a script the run wrote, hard links), with run isolation
too; the deny rules held for Claude's Read tool, also through a symlink; a verifier could read only its own folder. It
did not separate databases on one Postgres over TCP, and it does not cover hooks, MCP servers or the keychain.

## Decision

A per-project, owner-only setting `settings.sealed.runs` (`off`, `verifiers`, `all`). A sealed run's `--settings` file
carries Claude Code's `sandbox` block (`denyRead` on `~/.plania/scenarios` and Plania's checkout,
`failIfUnavailable`, no unsandboxed commands) and deny rules for the same paths. A verifier (QA's review) may read its
own project's folder. Every sealed run also carries the live-database rules, no Conexiones, is never resumed and signs
in with the subscription only. The live database itself is walled by the owner's password rule, not by the sandbox.
With the setting off, nothing a run gets changes.

This replaces, on this Mac, the fork's container design (its ADR 0011): no image, no volume, no motor.

## Consequences

- No install and no cost: the wall is a settings block.
- The wall rests on behaviour Claude Code does not document in detail; PLA-I83-2's runs are re-run after a major
  Claude Code update.
- Sealed runs cannot use `gh` (keychain login) or reach domains outside the allowed list; PRs go through `open_pr`.
- Hooks (a project's after-edit command) and the keychain stay outside the wall. docs/sealed-runs.md lists the gaps.
- The limits page now says that, for sealed projects, the Mac does shut the door on the agent's commands.

## Where it shows

`src/runner/sealed.ts`, `src/runner/deny.ts` (`sealedDenyRules`), `src/runner/runner.ts` `start()`, Ajustes ›
Avanzado «Trabajo encerrado», the limits page, docs/sealed-runs.md.
