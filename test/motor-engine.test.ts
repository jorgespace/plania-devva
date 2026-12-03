// PLA-I3-6: the engine choice and the motor client. A fake motor (a loopback server speaking the motor's protocol and
// writing the run's files) stands in for motor/; the Rust side has its own tests (pnpm motor:test). No claude, no
// store, no real motor. The fake reports this test process's pid as the run's, so follow() sees it alive.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { MotorClient, attachRun, motorDirOf, runIsLive, startRun } from "../src/runner/engine/index.js";
import { WRAPPER_PATH, type DetachedSpawn } from "../src/runner/process.js";

const root = mkdtempSync(path.join(os.tmpdir(), "pla-i3-6-engine-"));
after(() => rmSync(root, { recursive: true, force: true }));

type Req = Record<string, unknown> & { op: string; token: string; run_id?: string };
type FakeRun = { runId: string; logPath: string; pid: number; state: "running" | "exited"; stoppedBy: string | null };

async function fakeMotor(name: string, opts: { protocol?: number; onStart?: (run: FakeRun, req: Req) => void } = {}) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const token = "t".repeat(64);
  const requests: Req[] = [];
  const runs = new Map<string, FakeRun>();
  const view = (r: FakeRun) => ({ run_id: r.runId, pid: r.pid, state: r.state, stopped_by: r.stoppedBy, log_path: r.logPath, turns: 0, plan_tokens: 0, code: null, signal: null, started_at: "", container: null });
  const end = (r: FakeRun, exit: Record<string, unknown>) => {
    r.state = "exited";
    writeFileSync(`${r.logPath}.exit.json`, JSON.stringify({ run_id: r.runId, ...exit }));
  };
  const server = net.createServer((sock) => {
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (chunk: string) => {
      buf += chunk;
      let cut: number;
      while ((cut = buf.indexOf("\n")) >= 0) {
        const req = JSON.parse(buf.slice(0, cut)) as Req;
        buf = buf.slice(cut + 1);
        requests.push(req);
        const reply = (body: Record<string, unknown>) => sock.write(JSON.stringify({ id: req.id, ...body }) + "\n");
        if (req.token !== token) {
          reply({ ok: false, error: { code: "UNAUTHORIZED", message: "bad token" } });
          continue;
        }
        const run = req.run_id ? runs.get(req.run_id) : undefined;
        if (req.op === "hello") reply({ ok: true, protocol: opts.protocol ?? 1, version: "fake", pid: process.pid, runs: runs.size });
        else if (req.op === "start") {
          const r: FakeRun = { runId: req.run_id!, logPath: req.log_path as string, pid: process.pid, state: "running", stoppedBy: null };
          runs.set(r.runId, r);
          writeFileSync(r.logPath, "");
          opts.onStart?.(r, req);
          reply({ ok: true, run: view(r) });
        } else if (req.op === "status") reply(run ? { ok: true, run: view(run) } : { ok: false, error: { code: "RUN_NOT_FOUND", message: "no run" } });
        else if (req.op === "stop" && run) {
          run.stoppedBy = req.reason as string;
          reply({ ok: true, run: { ...view(run), state: "stopping" } });
          setTimeout(() => end(run, { code: null, signal: "SIGINT", stopped_by: run.stoppedBy }), 20);
        } else reply({ ok: false, error: { code: "UNKNOWN_OP", message: req.op } });
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  writeFileSync(path.join(dir, "motor.json"), JSON.stringify({ port, pid: process.pid, protocol: opts.protocol ?? 1, version: "fake" }));
  writeFileSync(path.join(dir, "motor.token"), token);
  after(() => server.close());
  return { dir, requests, runs, end, token };
}

function spawnRecorder() {
  const calls: { command: string; args: string[] }[] = [];
  const spawnDetached: DetachedSpawn = (command, args) => {
    calls.push({ command, args });
    return {};
  };
  return { calls, spawnDetached };
}

const base = (name: string, extra: Partial<Parameters<typeof startRun>[0]> = {}) => {
  const logPath = path.join(root, "logs", `${name}.log`);
  mkdirSync(path.dirname(logPath), { recursive: true });
  return {
    command: "claude",
    args: ["-p", "hello"],
    cwd: root,
    env: { PATH: process.env.PATH ?? "", PLANIA_RUNNER_TOKEN: "run-token-value" },
    logPath,
    timeoutMs: 60_000,
    graceMs: 50,
    pollMs: 20,
    runId: `run-${name}`,
    ...extra,
  };
};

test("the motor is off unless PLANIA_MOTOR_DIR is set", () => {
  assert.equal(motorDirOf({}), null);
  assert.equal(motorDirOf({ PLANIA_MOTOR_DIR: "  " }), null);
  assert.equal(motorDirOf({ PLANIA_MOTOR_DIR: "/var/motor" }), "/var/motor");
});

test("with no motor configured a run goes through the wrapper, as before", async () => {
  const rec = spawnRecorder();
  const proc = await startRun({ ...base("plain"), spawnDetached: rec.spawnDetached, motorDir: null });
  assert.equal(proc.engine, "wrapper");
  assert.equal(rec.calls.length, 1);
  assert.equal(rec.calls[0].command, process.execPath);
  assert.equal(rec.calls[0].args[0], WRAPPER_PATH);
  await proc.done; // no pid: follow() ends it as gone
});

test("a configured motor that is not there falls back to the wrapper", async () => {
  const rec = spawnRecorder();
  const empty = path.join(root, "never-started");
  mkdirSync(empty, { recursive: true });
  const a = await startRun({ ...base("absent"), spawnDetached: rec.spawnDetached, motorDir: empty });
  assert.equal(a.engine, "wrapper");

  // motor.json left behind by a motor that has since stopped: nothing listens on its port.
  const stale = path.join(root, "stale");
  mkdirSync(stale, { recursive: true });
  const closed = net.createServer();
  await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
  const port = (closed.address() as net.AddressInfo).port;
  await new Promise<void>((r) => closed.close(() => r()));
  writeFileSync(path.join(stale, "motor.json"), JSON.stringify({ port, pid: 1, protocol: 1 }));
  writeFileSync(path.join(stale, "motor.token"), "x".repeat(64));
  const b = await startRun({ ...base("stale"), spawnDetached: rec.spawnDetached, motorDir: stale });
  assert.equal(b.engine, "wrapper");
  assert.equal(rec.calls.length, 2);
  await Promise.all([a.done, b.done]);
});

test("a motor on another protocol is not used", async () => {
  const m = await fakeMotor("other-protocol", { protocol: 99 });
  const rec = spawnRecorder();
  const proc = await startRun({ ...base("other"), spawnDetached: rec.spawnDetached, motorDir: m.dir });
  assert.equal(proc.engine, "wrapper");
  assert.ok(!m.requests.some((r) => r.op === "start"));
  await proc.done;
});

test("through the motor: the start carries the run, output is followed, the exit file ends it", async () => {
  const m = await fakeMotor("happy", {
    onStart: (run) => {
      setTimeout(() => appendFileSync(run.logPath, '{"type":"system","subtype":"init"}\n'), 10);
      setTimeout(() => appendFileSync(run.logPath, '{"type":"result","subtype":"success"}\n'), 40);
      setTimeout(() => m.end(run, { code: 0, signal: null, stopped_by: null }), 80);
    },
  });
  const rec = spawnRecorder();
  let out = "";
  const proc = await startRun({ ...base("happy"), spawnDetached: rec.spawnDetached, motorDir: m.dir, budget: { turns: 40, planTokens: 2_000_000 }, onStdout: (c) => (out += c) });
  assert.equal(proc.engine, "motor");
  assert.equal(rec.calls.length, 0, "the wrapper is not started");
  assert.equal(proc.pid, process.pid, "the pid the motor reports");
  const exit = await proc.done;
  assert.deepEqual(exit, { code: 0, signal: null, timedOut: false, stoppedBy: null });
  assert.match(out, /"subtype":"init"/);
  assert.match(out, /"type":"result"/);
  const start = m.requests.find((r) => r.op === "start")!;
  assert.equal(start.token, m.token);
  assert.equal(start.command, "claude");
  assert.deepEqual(start.args, ["-p", "hello"]);
  assert.deepEqual(start.budget, { time_ms: 60_000, turns: 40, plan_tokens: 2_000_000 });
  assert.equal((start.env as Record<string, string>).PLANIA_RUNNER_TOKEN, "run-token-value");
  assert.equal(start.grace_ms, 50);
  assert.equal(start.stdin, false);
});

test("a run survives a restart of this server: a new client finds it, follows it from the start and stops it", async () => {
  const m = await fakeMotor("restart", {
    onStart: (run) => {
      appendFileSync(run.logPath, '{"type":"system","subtype":"init"}\n{"type":"assistant","message":{"id":"m1"}}\n');
    },
  });
  const first = await startRun({ ...base("restart"), motorDir: m.dir });
  assert.equal(first.engine, "motor");
  // The server restarts: the first Supervised is gone with the old process; the new one sweeps for live runs.
  assert.equal(await runIsLive(first.pid!, "run-restart", m.dir), true);
  let seen = "";
  const again = await attachRun({ runId: "run-restart", pid: first.pid, logPath: base("restart").logPath, timeoutMs: 60_000, graceMs: 50, pollMs: 20, motorDir: m.dir, onStdout: (c) => (seen += c) });
  assert.equal(again.engine, "motor");
  await new Promise((r) => setTimeout(r, 80));
  assert.match(seen, /"subtype":"init"/, "the reader sees the whole stream again");
  again.stop("owner");
  const exit = await again.done;
  assert.equal(exit.stoppedBy, "owner");
  assert.equal(exit.signal, "SIGINT");
  const stop = m.requests.find((r) => r.op === "stop")!;
  assert.equal(stop.run_id, "run-restart");
  assert.equal(stop.reason, "owner");
  assert.equal(m.runs.get("run-restart")!.state, "exited");
  await first.done;
  assert.equal(await runIsLive(first.pid!, "run-restart", m.dir), false, "an ended run is not live (and the pid is no wrapper)");
});

test("a run the motor stopped on its time budget reads as a timeout", async () => {
  const m = await fakeMotor("budget", { onStart: (run) => setTimeout(() => m.end(run, { code: null, signal: "SIGINT", stopped_by: "budget:time" }), 30) });
  const proc = await startRun({ ...base("budget"), motorDir: m.dir });
  const exit = await proc.done;
  assert.equal(exit.timedOut, true);
  assert.equal(exit.stoppedBy, "timeout");
});

test("a run the motor does not hold is attached as a wrapper run", async () => {
  const m = await fakeMotor("foreign");
  const logPath = base("foreign").logPath;
  writeFileSync(logPath, "line\n");
  writeFileSync(`${logPath}.exit.json`, JSON.stringify({ run_id: "run-foreign", code: 0, signal: null }));
  const proc = await attachRun({ runId: "run-foreign", pid: null, logPath, timeoutMs: 0, graceMs: 50, pollMs: 20, motorDir: m.dir });
  assert.equal(proc.engine, "wrapper");
  assert.equal((await proc.done).code, 0);
});

test("the client sends messages into a live run and reports the motor's error codes", async () => {
  const m = await fakeMotor("client");
  const c = new MotorClient(m.dir);
  assert.equal(await c.available(), true);
  await assert.rejects(c.status("nope"), (e: Error & { code?: string }) => e.code === "RUN_NOT_FOUND");
  await assert.rejects(c.send("nope", "{}"), (e: Error & { code?: string }) => e.code === "UNKNOWN_OP");
  assert.ok(existsSync(path.join(m.dir, "motor.token")));
  assert.equal(readFileSync(path.join(m.dir, "motor.token"), "utf8"), m.token);
});
