#!/usr/bin/env node
// PLA-I3-6: build and test motor/ inside Docker's official rust image, so nothing is installed on the machine.
//   pnpm motor:test               cargo test
//   pnpm motor:test -- clippy     any other cargo subcommand and its arguments
// The crate is mounted read-only and copied inside, so the build never writes into the checkout. The container is
// named pla-i3-6-motor-<pid>, removed when it ends (--rm), and runs with --init so orphaned test processes are reaped.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE = process.env.PLANIA_MOTOR_RUST_IMAGE ?? "rust:1-slim-bookworm";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const crate = path.join(root, "motor");
const cargoArgs = process.argv.slice(2).filter((a) => a !== "--");
const cargo = cargoArgs.length ? cargoArgs : ["test"];
const quoted = cargo.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");

const r = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--init",
    "--name",
    // PLA-I3-7: PLANIA_MOTOR_TEST_PREFIX names the container after the ticket running the tests.
    `${process.env.PLANIA_MOTOR_TEST_PREFIX ?? "pla-i3-6-motor"}-${process.pid}`,
    "--network",
    "none",
    "-v",
    `${crate}:/src:ro`,
    IMAGE,
    "sh",
    "-c",
    `cp -r /src /work && cd /work && CARGO_TARGET_DIR=/tmp/target cargo ${quoted}`,
  ],
  { stdio: "inherit", windowsHide: true },
);
process.exit(r.status ?? 1);
