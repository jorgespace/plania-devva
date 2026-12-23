// PLA-I99-8: heavy work runs one at a time for real, and lanes follow the machine.
// 1. The machine's heavy-work queue (the slots folder a run's npm and pnpm wait in) also holds Plania's own work:
//    finish's verify list and the QA lane's checks (inHeavyLane) wait for a slot, with an injected queue and with the
//    real folder queue. The photo pass is covered in test/i52-pares.test.ts (PLA-I99-8 there).
// 2. With one heavy slot a project runs one build lane; a cap the owner set by hand in Motores still wins.
// 3. The time a run's own command waits for a slot is noted by the wrapper and not counted against the run's limit:
//    a run that waits ten minutes is not stopped at 45 (mocked clock), and the real wrapper writes the note.
// No database, no real build: every command is fake.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, mock, test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const heavy = await import("../src/runner/heavy.js");
const { runVerifyList, inHeavyLane } = await import("../src/runner/verify.js");
const { effectiveLimits, seatCapIn, capHold, lanesOf } = await import("../src/runner/admission.js");
const { supervise } = await import("../src/runner/process.js");

const MIN = 60_000;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i99-8-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A queue that hands out slots only when the test says so. */
function gatedQueue() {
  const waiting: (() => void)[] = [];
  const log: string[] = [];
  const q = {
    log,
    give: () => waiting.shift()?.(),
    acquire: async (onWait?: () => void) => {
      onWait?.();
      log.push("wait");
      await new Promise<void>((r) => waiting.push(r));
      log.push("take");
      return () => {
        log.push("free");
      };
    },
  };
  return q;
}

test("PLA-I99-8 #1: finish's verify list waits for a heavy slot before its first command, and gives it back", async () => {
  const q = gatedQueue();
  {
    const ran: string[] = [];
    const list = runVerifyList("/tmp", [{ name: "test", command: "pnpm test" }], async (c) => (ran.push(c), { code: 0, stdout: "", stderr: "" }), { load: () => 0, exists: () => true, queue: q });
    await sleep(20);
    assert.deepEqual(ran, [], "nothing runs while another heavy job holds the slot");
    q.give();
    const out = await list;
    assert.equal(out[0]?.ok, true);
    assert.deepEqual(ran, ["pnpm test"]);
    assert.deepEqual(q.log, ["wait", "take", "free"]);
  }
});

test("PLA-I99-8 #1: the QA lane's checks (inHeavyLane) take the same slot; a failing body still frees it", async () => {
  const q = gatedQueue();
  {
    let inside = false;
    const lane = inHeavyLane(async () => {
      inside = true;
      throw new Error("check failed");
    }, q);
    await sleep(20);
    assert.equal(inside, false);
    q.give();
    await assert.rejects(lane, /check failed/);
    assert.deepEqual(q.log, ["wait", "take", "free"]);
  }
});

test("PLA-I99-8 #1: the folder queue is the wrapper's: one slot means the second job waits; a dead holder's slot is freed", async () => {
  const dir = path.join(scratch, "slots");
  const q = heavy.fileQueue(dir, 1, { pollMs: 5 });
  const freeA = await q.acquire();
  assert.equal(readFileSync(path.join(dir, "slot-1", "pid"), "utf8"), String(process.pid), "same layout as the wrapper's");
  let waited = 0;
  let gotB = false;
  const b = q.acquire(() => {
    waited++;
  }).then((free) => ((gotB = true), free));
  await sleep(30);
  assert.equal(gotB, false);
  assert.equal(waited, 1, "told once that it waits");
  freeA();
  const freeB = await b;
  freeB();
  assert.equal(existsSync(path.join(dir, "slot-1")), false);
  // A slot whose holder is gone (a crashed process) does not block the queue.
  mkdirSync(path.join(dir, "slot-1"));
  writeFileSync(path.join(dir, "slot-1", "pid"), "999999");
  const freeC = await q.acquire();
  assert.equal(readFileSync(path.join(dir, "slot-1", "pid"), "utf8"), String(process.pid));
  freeC();
});

test("PLA-I99-8 #1: the machine's queue is off where the wrapper is off", async () => {
  const off = heavy.heavyQueue({ PLANIA_HEAVY_QUEUE: "0" }, "darwin");
  const free = await off.acquire();
  free();
  const win = heavy.heavyQueue({}, "win32");
  (await win.acquire())();
});

test("PLA-I99-8 #2: with one heavy slot a project runs one build lane, unless the owner set its cap by hand", () => {
  const def = {};
  assert.equal(lanesOf(def, 1), 1);
  assert.equal(lanesOf(def, 4), 2, "carriles still caps a big machine");
  assert.equal(lanesOf({ velocidad: { carriles: 3 } }, 2), 2);
  assert.equal(effectiveLimits(def, 1).maxConcurrent, 1);
  assert.equal(effectiveLimits(def, 4).maxConcurrent, 2);
  const taller = { maxParallel: null, projectId: "p", role: "taller" };
  assert.equal(seatCapIn(taller, def, 1), 1);
  assert.equal(seatCapIn(taller, def, 4), 2);
  // Set by hand in Motores: the owner's number wins over the machine.
  const byHand = { runner: { max_concurrent: 3, max_per_agent: 3 } };
  assert.equal(effectiveLimits(byHand, 1).maxConcurrent, 3);
  assert.equal(seatCapIn(taller, byHand, 1), 3);
  assert.equal(seatCapIn({ ...taller, maxParallel: 2 }, def, 1), 2, "a seat's own value too");
  // Admission: a second Taller step waits on a one-slot machine, starts on a bigger one.
  const run = { projectId: "p", lane: "work", role: "taller" };
  const agent = { id: "a", projectId: "p", maxParallel: null };
  const oneLive = { byProjectLane: new Map([["p:work", 1]]), byAgent: new Map([["a", 1]]) };
  assert.equal(capHold(run, agent, def, oneLive, 1, 1)?.code, "project_cap");
  assert.equal(capHold(run, agent, def, oneLive, 1, 4), null);
  assert.equal(capHold(run, agent, byHand, oneLive, 1, 1), null);
});

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
}

test("PLA-I99-8 #3: a run that waits ten minutes for a slot is not stopped by its 45-minute limit", () => {
  const waits = path.join(scratch, "waits-run");
  mkdirSync(waits, { recursive: true });
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    const stopped: Record<string, string[]> = { plain: [], credited: [] };
    const start = (name: "plain" | "credited", extraMs?: () => number) =>
      supervise({ command: "claude", args: [], cwd: "/", env: {}, logPath: null, timeoutMs: 45 * MIN, extraMs, graceMs: 10 * MIN, spawn: () => new FakeChild(name === "plain" ? 11 : 22) as never, kill: (_pid, signal) => void stopped[name]!.push(signal) });
    const advance = (minutes: number) => {
      for (let i = 0; i < Math.round(minutes * 60); i++) mock.timers.tick(1_000);
    };
    start("plain");
    start("credited", () => heavy.heavyWaitMs(waits));
    advance(20);
    // Minute 20: the run's pnpm test finds the slot taken and the wrapper notes when it started waiting.
    const note = path.join(waits, String(process.pid));
    writeFileSync(note, String(Date.now()));
    advance(10);
    // Minute 30: it gets the slot.
    writeFileSync(note, `${20 * MIN} ${Date.now()}`);
    assert.equal(heavy.heavyWaitMs(waits), 10 * MIN);
    advance(15.5);
    assert.deepEqual(stopped, { plain: ["SIGINT"], credited: [] }, "minute 45 and a half: only the run that never waited is stopped");
    advance(9);
    assert.deepEqual(stopped.credited, [], "minute 54 and a half: still inside its own 45 plus the 10 it waited");
    advance(1);
    assert.deepEqual(stopped.credited, ["SIGINT"], "stopped at minute 55");
  } finally {
    mock.timers.reset();
  }
  heavy.dropHeavyWaits(waits);
  assert.equal(existsSync(waits), false, "dropped with the run");
});

test("PLA-I99-8 #3: waits that overlap count once; a wait still going counts up to now", () => {
  const dir = path.join(scratch, "waits-overlap");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "101"), `${1_000} ${5_000}`);
  writeFileSync(path.join(dir, "102"), `${3_000} ${8_000}`);
  writeFileSync(path.join(dir, String(process.pid)), `${10_000}`);
  assert.equal(heavy.heavyWaitMs(dir, () => 12_000), 7_000 + 2_000);
  assert.equal(heavy.heavyWaitMs(path.join(scratch, "none")), 0);
});

test("PLA-I99-8 #3: the run's wrapper notes the time it waited for a slot", { skip: process.platform === "win32" ? "POSIX shell wrappers" : false }, async () => {
  const root = mkdtempSync(path.join(scratch, "run-"));
  const real = path.join(root, "real");
  mkdirSync(real);
  writeFileSync(path.join(real, "npm"), "#!/bin/sh\nexit 0\n");
  chmodSync(path.join(real, "npm"), 0o755);
  const env = heavy.heavyEnv(root, { PATH: `${real}:${process.env.PATH}`, PLANIA_HEAVY_SLOTS: "1" }, "darwin", "run-1");
  assert.equal(env.PLANIA_HEAVY_WAITS, heavy.waitsDir(root, "run-1"));
  // Another job holds the only slot.
  const q = heavy.fileQueue(env.PLANIA_HEAVY_DIR!, 1);
  const free = await q.acquire();
  const child = spawn(path.join(root, ".plania-heavy", "bin", "npm"), ["test"], { env: { ...process.env, ...env }, stdio: "ignore" });
  const exited = new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  const waits = env.PLANIA_HEAVY_WAITS!;
  for (let i = 0; i < 100 && !(existsSync(waits) && readdirSync(waits).length); i++) await sleep(50);
  assert.ok(heavy.heavyWaitMs(waits) >= 0);
  const [file] = readdirSync(waits);
  assert.equal(readFileSync(path.join(waits, file!), "utf8").trim().split(" ").length, 1, "an open wait: its start only");
  await sleep(300);
  free();
  assert.equal(await exited, 0);
  const [a, b] = readFileSync(path.join(waits, file!), "utf8").trim().split(" ").map(Number);
  assert.ok(a! > 0 && b! >= a! + 300, `closed with its end (${a} ${b})`);
  assert.ok(heavy.heavyWaitMs(waits) >= 300);
});
