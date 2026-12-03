// PLA-I3-6: El motor, Plania's run supervisor. It owns the processes (and containers) of runs, keeps each run's input
// and output open, writes one JSONL trace per run, enforces budgets of turns, time and plan, and stops a run cleanly
// (ask, then kill the tree). It is a process of its own, so a restart of the Node server does not touch a run.
// The protocol is newline-delimited JSON over a loopback TCP socket: docs/adr/0009-el-motor-supervises-runs.md.
pub mod container;
pub mod json;
pub mod run;
pub mod server;
pub mod time;
pub mod tree;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// The protocol's version. Bump it when a request or a reply changes meaning; the Node client refuses another one.
pub const PROTOCOL: u64 = 1;
