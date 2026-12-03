#!/usr/bin/env node
// PLA-I76-1: starts one connection's local MCP server with its keys, so the keys never sit in the run's own
// environment (where every Bash call of the agent would inherit them and `env` would print them).
//
//   node mcp-key-launch.mjs <key file> <command> [args...]
//
// The key file is {"env": {"VAR": "value"}}, written 0600 by the runner in the run's temp folder. It is read and
// deleted before the server starts, so by the time the agent can act there is nothing left to read. The server gets
// the values in its own environment only. Signals pass through; the exit code is the server's.
import { readFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";

const [file, command, ...args] = process.argv.slice(2);
if (!file || !command) {
  process.stderr.write("plania: mcp-key-launch needs a key file and a command\n");
  process.exit(2);
}

let values = {};
try {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (parsed && typeof parsed.env === "object") {
    for (const [k, v] of Object.entries(parsed.env)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === "string") values[k] = v;
  }
} catch {
  // A second start (the run reconnected) finds no file: the server starts without its keys and says so itself.
  process.stderr.write("plania: this connection's keys were already used; it starts without them\n");
}
rmSync(file, { force: true });

const child = spawn(command, args, { stdio: "inherit", env: { ...process.env, ...values }, shell: process.platform === "win32" });
values = null;
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => child.kill(sig));
child.on("error", (e) => {
  process.stderr.write(`plania: could not start ${command}: ${e.message}\n`);
  process.exit(127);
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
