// PLA-I92-6 (guided test 7): admission counts swap, and the screen says when the machine is overloaded.
//   1. admission refuses a new run when swap use or memory pressure crosses the limit, with the reason where the screen
//      reads it (the queued run's held_detail, Motores' and Plomería's words, the plumbing's load);
//   2. the screen shows a plain overload line when write stalls pass a threshold (ui/src/lib/maquina-lenta.ts);
//   3. the idea's ficha answers within a bound (the last good one) under a stalled server (src/lib/bounded-read.ts).
// Every outside call is injected: the machine readings (deps.machine, a fake sysctl), the clock and timers, no claude.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_MAX_SWAP_PCT, machineLoadNow, machineRoom, maxSwapPctOf, memoryLoad, overloadOf, parsePressure, parseSwapUsage } from "../src/runner/admission.js";
import { boundedReader } from "../src/lib/bounded-read.js";
import { noteWriteStall, recentStall, resetStalls } from "../src/mcp/tx.js";
import { heldText, machineLine } from "../ui/src/lib/a-la-vez.js";
import { SLOW_WAIT_MS, SLOW_WRITE_MS, machineSlow, slowLine } from "../ui/src/lib/maquina-lenta.js";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

// ---- 1. the readings and the rule

test("PLA-I92-6 #1: sysctl's swap and pressure are read; heavy swap or critical pressure is an overload", () => {
  assert.deepEqual(parseSwapUsage("total = 6144.00M  used = 5530.25M  free = 613.75M  (encrypted)"), { usedMb: 5530.25, totalMb: 6144 });
  assert.deepEqual(parseSwapUsage("total = 2.00G  used = 512.00M  free = 1.50G"), { usedMb: 512, totalMb: 2048 });
  assert.equal(parseSwapUsage("nonsense"), null);
  assert.equal(parsePressure("4\n"), "critical");
  assert.equal(parsePressure("2"), "warn");
  assert.equal(parsePressure("1"), "normal");
  assert.equal(parsePressure("x"), null);

  assert.equal(overloadOf({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "warn" })?.reason, "swap", "90 % of 6 GB under pressure warn");
  assert.equal(overloadOf({ swapUsedMb: 3000, swapTotalMb: 6144, pressure: "warn" }), null, "half is not heavy");
  assert.equal(overloadOf({ swapUsedMb: 900, swapTotalMb: 1000, pressure: "warn" }), null, "under a GB of swap in all says nothing");
  assert.equal(overloadOf({ pressure: "critical" })?.reason, "pressure");
  assert.equal(overloadOf({ pressure: "warn", swapUsedMb: 100, swapTotalMb: 2048 }), null);
  assert.equal(overloadOf({ swapUsedMb: 3500, swapTotalMb: 6144, pressure: "warn" }, 50)?.reason, "swap", "the limit is a setting");
  // PLA-I92-6 (review): macOS keeps swap allocated after a spike: heavy swap alone, with free memory, is no overload.
  assert.equal(overloadOf({ swapUsedMb: 5530, swapTotalMb: 6144 }), null, "swap alone, nothing else read");
  assert.equal(overloadOf({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "normal", freeMb: 4000 }, 80, 1500), null, "swap alone with plenty free");
  assert.equal(overloadOf({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "normal", freeMb: 1700 }, 80, 1500)?.reason, "swap", "swap with low free memory");
  assert.equal(maxSwapPctOf({ PLANIA_MAX_SWAP_PCT: "60" }), 60);
  assert.equal(maxSwapPctOf({ PLANIA_MAX_SWAP_PCT: "nope" }), DEFAULT_MAX_SWAP_PCT);

  // Motores' room says why: overloaded, even with free memory (the kernel's free level reads fine while it pages out).
  const room = machineRoom({ freeMb: 3000, freeDiskGb: 50, swapUsedMb: 5530, swapTotalMb: 6144, pressure: "warn" }, 1, 8, 1536, 10);
  assert.equal(room.short, "swap");
  assert.equal(room.swap_used_mb, 5530);
  assert.equal(room.holds, 1, "what is live stays; nothing more");
});

test("PLA-I92-6 #1: memoryLoad reads vm.swapusage and the pressure level on macOS, nothing elsewhere", async () => {
  const asked: string[] = [];
  const read = async (name: string) => (asked.push(name), name === "vm.swapusage" ? "total = 6144.00M  used = 5530.25M  free = 613.75M" : "4");
  assert.deepEqual(await memoryLoad(read, "darwin"), { swapUsedMb: 5530.25, swapTotalMb: 6144, pressure: "critical" });
  assert.deepEqual(asked.sort(), ["kern.memorystatus_vm_pressure_level", "vm.swapusage"]);
  assert.deepEqual(await memoryLoad(read, "linux"), {});
  const load = await machineLoadNow({}, async () => ({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "warn" }));
  assert.equal(load.overload?.reason, "swap");
  assert.equal((await machineLoadNow({}, async () => ({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "normal", freeMb: 4000 }))).overload, null, "PLA-I92-6 (review): leftover swap with free memory is not slow");
  assert.equal((await machineLoadNow({}, async () => ({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "normal", freeMb: 800 }))).overload?.reason, "swap");
});

test("PLA-I92-6 #1: the queue's words say the machine is slow, not short of memory or disk", () => {
  assert.match(heldText("machine", { overload: "swap", swap_used_mb: 5530, swap_total_mb: 6144 }, "Taller", "es"), /La máquina va lenta/);
  assert.match(heldText("machine", { free_mb: 900 }, "Taller", "es"), /corta de memoria o disco/);
  const m = { holds: 1, live: 1, capacity: 8, free_mb: 3000, min_free_mb: 1536, free_disk_gb: 50, min_free_disk_gb: 10, short: "swap" as const, swap_used_mb: 5530, swap_total_mb: 6144 };
  assert.equal(machineLine({ machine: m }, "es"), "La máquina va lenta: usa 5,4 de 6 GB de memoria de intercambio; no arranca trabajo nuevo hasta que baje.");
});

// ---- 2. the screen's line

test("PLA-I92-6 #2: the screen says «La máquina va lenta» when writes stall past the threshold, and only then", () => {
  const stall = (write_ms: number, lag_ms = 0) => ({ stall: { write_ms, lag_ms, at: "2026-12-07T10:00:00.000Z" }, overload: null });
  assert.equal(slowLine(null), null);
  assert.equal(slowLine({ stall: null, overload: null }), null);
  assert.equal(slowLine(stall(SLOW_WRITE_MS - 1)), null, "a write under the threshold is not slow");
  assert.deepEqual(slowLine(stall(6_700), { language: "es" }), { label: "La máquina va lenta", text: "lo que hagas puede tardar unos segundos en verse." });
  assert.ok(machineSlow(stall(0, 2_500)), "a stalled event loop is slow too");
  // Overloaded: says why, in plain words.
  const over = { stall: null, overload: { reason: "pressure" as const, swap_used_mb: null, swap_total_mb: null, pressure: "critical" } };
  assert.equal(slowLine(over, { language: "es" })?.text, "la memoria está al límite; no arranca trabajo nuevo hasta que se libere.");
  // A first read still pending: said after SLOW_WAIT_MS, not before.
  assert.equal(slowLine(undefined, { waitedMs: SLOW_WAIT_MS - 1 }), null);
  assert.equal(slowLine(undefined, { waitedMs: SLOW_WAIT_MS, language: "es" })?.text, "la ficha tarda en llegar; aparece en cuanto responda.");
  // The last good ficha, sent because the new read was late.
  const cached = { stall: null, overload: null, cached_at: "2026-12-07T10:00:00.000Z" };
  assert.equal(slowLine(cached, { now: Date.parse("2026-12-07T10:03:30.000Z"), language: "es" })?.text, "muestra la ficha de hace 3 min; se pone al día en cuanto responda.");
  assert.equal(slowLine(stall(6_700), { language: "en" })?.label, "The machine is slow");
});

test("PLA-I92-6 #2: the server keeps the slowest write of the last two minutes for the screen", () => {
  resetStalls();
  const t0 = Date.now();
  noteWriteStall(400, t0);
  assert.equal(recentStall(t0)?.write_ms ?? 0, 0, "under a second is not noted");
  noteWriteStall(6_700, t0);
  noteWriteStall(5_100, t0 + 1_000);
  assert.equal(recentStall(t0 + 2_000)?.write_ms, 6_700);
  assert.equal(recentStall(t0 + 3 * 60_000)?.write_ms ?? 0, 0, "gone after the window");
  resetStalls();
});

// ---- 3. the bounded read

test("PLA-I92-6 #3: under a stalled server the ficha answers within the bound with the last good one", async () => {
  let clock = 1_000;
  const timers: (() => void)[] = [];
  const read = boundedReader<{ v: number } | { error: string }>({ boundMs: 4_000, keep: (v) => !("error" in v), now: () => clock, wait: () => new Promise<void>((r) => timers.push(r)) });
  // The first read has nothing kept: it waits for the read itself.
  assert.deepEqual(await read("a", async () => ({ v: 1 })), { value: { v: 1 }, cachedAt: null });
  // A fast read answers fresh.
  clock = 2_000;
  assert.deepEqual(await read("a", async () => ({ v: 2 })), { value: { v: 2 }, cachedAt: null });
  // A stalled read: the bound passes first, the last good ficha goes out, and the read refreshes it later.
  let finish!: (v: { v: number }) => void;
  const slow = new Promise<{ v: number }>((r) => (finish = r));
  const calls: string[] = [];
  const pending = read("a", () => (calls.push("read"), slow));
  // While it is in flight a second poll shares it instead of asking again.
  const pending2 = read("a", async () => (calls.push("second"), { v: 99 }));
  await new Promise((r) => setImmediate(r));
  for (const t of timers.splice(0)) t();
  assert.deepEqual(await pending, { value: { v: 2 }, cachedAt: 2_000 });
  assert.deepEqual(await pending2, { value: { v: 2 }, cachedAt: 2_000 });
  assert.deepEqual(calls, ["read"]);
  clock = 9_000;
  finish({ v: 3 });
  await slow;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await read("a", async () => ({ v: 4 })), { value: { v: 4 }, cachedAt: null });
  // A refusal is not kept.
  assert.deepEqual(await read("b", async () => ({ error: "PEDIDO_NOT_FOUND" })), { value: { error: "PEDIDO_NOT_FOUND" }, cachedAt: null });
});

// ---- 1. admission, against Postgres

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { agentRuns, agents, docs, planReadings, projects, runnerSettings, tasks } = await import("../src/db/schema.js");
const { loopSettled } = await import("../src/runner/loop/act.js");
const { plumbing } = await import("../src/api/company-org.js");
const runner = await import("../src/runner/runner.js");

let raw: TestDb;
let pid: string;
let dbi: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const db = () => dbi;
let taller = "";
let scratch = "";

before(async () => {
  raw = await resetTestDb();
  ({ db: dbi, close: closeDb } = makeDb());
  pid = (await raw.query(`select id from projects where slug = 'zigzag'`)).rows[0].id;
});
after(async () => {
  await runner.waitForAllRuns();
  await loopSettled();
  await closeDb?.();
  await raw?.end();
});
beforeEach(async () => {
  await loopSettled();
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (id <> $1)`, [pid]);
  await raw.query(`delete from run_locks`);
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from tasks where project_id = $1`, [pid]);
  await raw.query(`delete from agents where slug = 'i926-taller'`);
  await raw.query(`update agents set adapter = 'none' where adapter = 'claude_code'`);
  const [a] = await sqlDb()
    .insert(agents)
    .values({ slug: "i926-taller", name: "i926-taller", role: "taller", kind: "coder", adapter: "claude_code", projectId: pid, roleTemplate: "taller", maxParallel: 5 } as never)
    .returning();
  taller = a!.id;
  scratch = mkdtempSync(path.join(tmpdir(), "plania-i92-6-"));
  const repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await sqlDb()
    .update(projects)
    .set({ settings: sql`${projects.settings} || ${JSON.stringify({ local: { repo_path: repo }, runner: { max_concurrent: 5 } })}::jsonb` } as never)
    .where(eq(projects.id, pid));
  await sqlDb().update(runnerSettings).set({ maxConcurrent: 10, cooldownMinutes: 0, maxStartsPerMinute: 100 } as never);
  await raw.query(`delete from docs where project_id = $1 and title = 'Prompt: Taller'`, [pid]);
  await sqlDb()
    .insert(docs)
    .values({ projectId: pid, title: "Prompt: Taller", markdown: "# Prompt: Taller", actor: { agent: "test", session_id: "s" } } as never);
  await raw.query(`delete from plan_readings`);
  await sqlDb()
    .insert(planReadings)
    .values({ at: new Date(), source: "stream", status: "allowed", fiveHourPct: 10, fiveHourResetsAt: new Date(Date.now() + 3 * 3_600_000) } as never);
});

let seq = 0;
const queueStep = async () => {
  seq += 1;
  const key = `ZIG-OV${seq}`;
  await sqlDb()
    .insert(tasks)
    .values({ projectId: pid, kind: "ticket", key, title: `Paso ${seq}`, status: "Ready", workType: "code", ownerAgent: taller } as never);
  const [r] = await sqlDb()
    .insert(agentRuns)
    .values({ agentId: taller, projectId: pid, taskKey: key, workKey: `task:${key}`, role: "taller", status: "queued", trigger: "event", queuedAt: new Date() } as never)
    .returning();
  return r!;
};
const liveRun = async () => {
  seq += 1;
  await sqlDb()
    .insert(agentRuns)
    .values({ agentId: taller, projectId: pid, taskKey: `ZIG-LIVE${seq}`, workKey: `task:ZIG-LIVE${seq}`, role: "taller", status: "running", trigger: "event", queuedAt: new Date(), startedAt: new Date(), workerId: "test:main", leaseUntil: new Date(Date.now() + 600_000) } as never);
};
const depsWith = (machine: Record<string, unknown>) => {
  return {
    env: { PLANIA_LOOP: "off", HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "zigzag", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_WORKER_ID: "test:main", PLANIA_WORKER_MAX_RUNS: "50", PLANIA_MIN_FREE_MB: "0" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "worktrees"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async () => ({ code: 0, stdout: "", stderr: "" }),
    spawn: () => {
      const c = Object.assign(new EventEmitter(), { pid: 91_002, stdout: new PassThrough(), stderr: new PassThrough() });
      setImmediate(() => {
        c.stdout.end();
        c.emit("exit", 0, null);
      });
      return c;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999, ...machine }),
  };
};
const heldOf = async (id: string) => (await sqlDb().select().from(agentRuns).where(eq(agentRuns.id, id)))[0]!;

test("PLA-I92-6 #1: with a run live, heavy swap holds a new run (machine, overload swap); with room it starts", async () => {
  await liveRun();
  const r = await queueStep();
  const out = await runner.admit(db(), new Date(), depsWith({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "warn" }) as never);
  assert.equal(out.started, 0);
  const held = await heldOf(r.id);
  assert.equal(held.status, "queued");
  assert.equal(held.heldCode, "machine");
  assert.equal((held.heldDetail as Record<string, unknown>).overload, "swap");
  assert.equal((held.heldDetail as Record<string, unknown>).swap_used_mb, 5530);
  // The screen's words for it (Motores' queue, Plomería's line).
  assert.match(heldText("machine", held.heldDetail as Record<string, unknown>, "Taller", "es"), /La máquina va lenta/);

  // Swap back to normal: it starts.
  const ok = await runner.admit(db(), new Date(), depsWith({ swapUsedMb: 500, swapTotalMb: 6144, pressure: "normal" }) as never);
  await runner.waitForAllRuns();
  assert.equal(ok.started, 1, JSON.stringify([...ok.outcomes]));
});

test("PLA-I92-6 (review): memory pressure critical holds a new run while one is live, never the first; leftover swap with free memory holds nothing", async () => {
  await liveRun();
  const r = await queueStep();
  const out = await runner.admit(db(), new Date(), depsWith({ pressure: "critical" }) as never);
  assert.equal(out.started, 0);
  assert.equal((await heldOf(r.id)).heldCode, "machine");
  assert.equal(((await heldOf(r.id)).heldDetail as Record<string, unknown>).overload, "pressure");
  // Swap allocated from an old spike, pressure normal, plenty free: the second run starts.
  const leftover = await runner.admit(db(), new Date(), depsWith({ swapUsedMb: 5530, swapTotalMb: 6144, pressure: "normal" }) as never);
  await runner.waitForAllRuns();
  assert.equal(leftover.started, 1, JSON.stringify([...leftover.outcomes]));
  // Nothing live: critical pressure does not hold the first run.
  await raw.query(`delete from agent_runs`);
  await queueStep();
  const first = await runner.admit(db(), new Date(), depsWith({ pressure: "critical" }) as never);
  await runner.waitForAllRuns();
  assert.equal(first.started, 1, "admission never holds the first run");
});

test("PLA-I92-6 #1: Plomería's plumbing carries the machine's load", async () => {
  resetStalls();
  noteWriteStall(6_700);
  const p = await plumbing(db());
  assert.equal(p.load.stall?.write_ms, 6_700);
  assert.equal(p.load.overload, null, "the machine reading is off in tests");
  assert.ok(slowLine(p.load));
  resetStalls();
});
