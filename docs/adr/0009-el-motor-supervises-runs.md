# 0009. El motor, a Rust process of its own, supervises runs behind the spawn seam

Status: Accepted
Recorded: 2026-12-03 (PLA-I3-6, Plania 2)

## Context

Plania 1 starts each `claude -p` run through `wrapper.mjs` (PLA-I60-3): a detached Node process that owns the command,
appends its output to a log and writes an exit file, so a run outlives a restart of the server. It has no budgets
but time, no trace of what the run did, no container, and its stop is a signal chain sent from the server. Plania 2
needs runs in containers (PLA-I3-7), a trace per run, budgets of turns and plan, and a way to send a message into a
live run. Those are a supervisor's job, and the design (PLA-I3) places it behind `SpawnFn` in
`src/runner/process.ts`, written in Rust.

## Decision

- **A separate process.** `motor/` is a Rust binary, `plania-motor serve --state-dir <dir>`, standard library only
  (no crates: it builds offline and holds sign-in values with no third-party code). Runs are its children; Node
  connects to it. A restart of the Node server does not touch a run.
- **Off by default.** `PLANIA_MOTOR_DIR` names the motor's state directory. Unset, or no motor answering there on
  the same protocol, a run goes through the wrapper exactly as before. `src/runner/engine/` makes the choice
  (`startRun`, `attachRun`, `runIsLive`); the runner calls it where it called `superviseDetached`,
  `attachDetached` and `isWrapperOf`.
- **Same files as the wrapper.** The motor writes the run's log and `<log>.exit.json` in the wrapper's shape, plus
  `stopped_by`. Node follows a motor run with the same `follow()`, so a run found after a restart is read the same way
  whichever engine owns it. Only the stop differs: Node asks the motor, and the motor stops its own run.
- **The protocol.** Newline-delimited JSON over loopback TCP (`127.0.0.1`), one request and one reply per line.
  `<dir>/motor.json` holds `{port, pid, protocol, version}`; `<dir>/motor.token` (mode 0600) holds a random token every
  request carries. Ops: `hello`, `start`, `status`, `list`, `stop`, `send`, `close_input`. Errors are codes
  (`UNAUTHORIZED`, `BAD_REQUEST`, `UNKNOWN_OP`, `BAD_RUN_ID`, `RUN_EXISTS`, `RUN_NOT_FOUND`, `RUN_NOT_RUNNING`,
  `NO_STDIN`, `SPAWN_FAILED`, `IO_ERROR`). `PROTOCOL` (motor) and `MOTOR_PROTOCOL` (client) are bumped together when
  a request or reply changes meaning; a client never uses a motor on another protocol. Loopback TCP, not a Unix socket
  or a named pipe, so one code path serves Linux, macOS and Windows with the standard library.
- **The trace.** `<log>.trace.jsonl`, one object per line with `t` and `type`: `start` (pid, command name, argument
  count, cwd, environment *names*, budget, container), `stream` (each stream-json event's type and subtype),
  `tool_call` (name and id), `result`, `input` (bytes only), `budget`, `stop_requested`, `stop` (code, signal,
  stopped_by, turns, plan tokens, duration). Never written by the motor: environment values, argument text, tool
  inputs, the text of a message sent in.
- **Budgets.** Time (wall clock), turns (distinct assistant messages) and plan (input, output and cache tokens of
  those messages, as the stream reports them). An overrun writes a `budget` line and stops the run with reason
  `budget:<kind>`. Node reads `budget:time` as a timeout.
- **Stops.** Ask, then terminate, then kill the tree, `grace_ms` apart: SIGINT, SIGTERM, SIGKILL to the run's process
  group on Unix. When the leader exits, the rest of its group is killed, so no process outlives its run. A container
  run is the docker client as the run's process, `docker run --rm --init --name <name> -e NAME…`: the container is
  asked with `docker kill --signal INT` and always removed with `docker rm -f` when the run ends.
- **Platform parts behind one interface** (`ProcessTree` in `motor/src/tree.rs`). The Windows implementation (new
  process group without a window; `taskkill /T` to ask, `taskkill /T /F` to kill) is written but not yet built or run.
- **Tests run in Docker's official `rust` image** (`pnpm motor:test`): nothing is installed on the machine. They use
  a fake engine and a fake docker, never a real `claude` or a real container.

## Consequences

- One more process to keep running for Plania 2. While it is off or down, nothing changes for Plania 1.
- Budgets of turns and plan exist in the motor; the runner passes only time today. Setting turns and plan per run is
  a later step.
- A run can receive messages (`send`, with `stdin: true` at start): the input side of `claude --input-format
  stream-json`. Whether that works on the subscription is documented, not tried (decision on PLA-I3-6).
- A restart of the motor itself ends its runs' pipes; it is not covered. Runs survive Node restarts only.
- On Windows the stop cannot ask (no signals): a run there cannot save its turn the way SIGINT lets it on Unix, as
  with the wrapper (PLA-I2-19). A Job Object would make the tree's end exact; it is not done.

## Where it shows

- `motor/` (`src/run.rs` supervision, trace and budgets; `src/server.rs` protocol; `src/tree.rs` platforms;
  `src/container.rs`), `motor/tests/motor.rs`, `scripts/motor-test.mjs`.
- `src/runner/engine/` (client and choice), `follow()` and its `stopVia` in `src/runner/process.ts`, the three calls
  in `src/runner/runner.ts`.
- `test/motor-engine.test.ts` (fallback, restart, stop, budget, protocol) and the runner's own tests, which run with
  the motor off.
