# 0011. Sealed runs are containers El motor starts, and only verifiers see the scenarios

Status: Accepted
Recorded: 2026-12-03 (PLA-I3-7)

## Context

Plania 2 checks a delivery against hidden scenarios taken from real use. The builder must never read them, or it
builds to the test. Today a run is a `claude -p` process on the owner's machine, held back by deny rules
(`src/runner/deny.ts`). Deny rules are policy: they name what a run should not do, and a shell command can get around
a rule's text. The machine also holds the owner's other projects, Plania's store and Claude's login, which any run can
reach. El motor ([ADR 0009](0009-el-motor-supervises-runs.md)) already knows how to start a run in a container.

## Decision

- **A sealed run is a container El motor starts**, from the product's own image (`deploy/sealed/Dockerfile`), behind a
  per-project, owner-only setting, `settings.sealed.runs`: `off` (default), `verifiers`, `all`. Verifiers first: the
  QA lane's review run is the verifier today. `all` adds every work-lane run. A question from Preguntar and a skill
  trial are never sealed.
- **The container is the wall, the deny rules stay as policy.** The run sees its worktree at `/work`, its run folder
  read-only at `/plania/run`, Plania's hook scripts read-only at `/plania/hooks`, and nothing else of the machine.
  Claude Code's own sandbox is switched on inside.
- **Only verifier containers mount the scenarios volume**, read-only at `/scenarios`. The mount list is built in one
  function (`sealedContainer`), and a worker spec naming the volume is refused there.
- **A sealed run never runs unsealed.** With no motor, or no sign-in for the container, it fails before any process
  starts. It never falls back to the wrapper.
- **The sign-in is a variable**, `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` in Plania's environment, or any
  sign-in Claude Code reads from its environment. The motor hands it to docker as `-e NAME`, so the value is never on a
  command line, and the motor traces names only. The loop is still Claude Code on the owner's subscription.
- **A container stopped from outside reads as stopped.** The motor marks a container run that ends with 143/130 (or
  by TERM/INT) without its own stop request as `stopped_by: "container"`, and the runner ends it as stopped.

## Consequences

- With the setting off, which is the default, nothing changes: the same command, arguments and environment, through the
  motor or the wrapper as before. An existing store needs no data step: an unset key means off.
- A sealed run is never resumed (its session lives in the container) and carries no Conexiones yet (their key
  launchers live on the machine).
- Each product needs an image built by the owner, and the repo should live inside WSL2 on Windows for speed
  (`docs/sealed-runs.md`).
- A KILL (137) still reads as a failure: the out-of-memory killer ends a container the same way, and the two cannot be
  told apart from the exit status.

## Where it shows

`src/runner/sealed.ts`, the sealed branch of `start` in `src/runner/runner.ts`, `startRun` in
`src/runner/engine/index.ts`, `stopped_from_outside` in `motor/src/container.rs`, `test/sealed-runs.test.ts`,
`docs/sealed-runs.md`.
