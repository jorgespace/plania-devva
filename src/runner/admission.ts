// PLA-I60-2: the pieces of admission that are not the runner's own process work. The decision itself runs in
// runner.ts (admit), in one serialized store write, so two admissions never both take the last slot:
//   limits     a project's «Agentes a la vez», «Preguntas a la vez» and «Por agente» (Motores), and a seat's own
//              «a la vez» (agents.max_parallel). The company's max_concurrent is the ceiling over every project.
//   counters   what is live now, grouped the ways the limits need, read once per admission.
//   lock keys  one live run per folder, branch and ticket (run_locks primary key).
//   weights    each run's share of the 5-hour plan, from the motor it starts with, so admission can stop before
//              the guard instead of after it.
//   machine    free memory and disk on this machine; a worker with a live run starts no more when either is low.
import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import { freemem, hostname, platform, totalmem } from "node:os";
import type { ProjectRunnerSettings, ProjectSettings } from "../db/schema.js";
import { recentStall, type Q, type WriteStall } from "../mcp/tx.js";
import { readerOf, uowOf } from "../store/port.js";
import { gt, lt, ne, notNull } from "../store/types.js";
import { writeVia } from "./limits.js";
import { defineWords, say } from "../words.js";
import { velocidadOf } from "./velocidad.js";
import { heavySlots } from "./heavy.js";
import { revokeRunToken } from "../auth/run-tokens.js";

export const LIVE = ["starting", "running"] as const;

// PLA-I71-3: seat_paused, the owner paused the seat (agents.paused_at); its runs wait until it is resumed.
export type HeldCode = "project_cap" | "agent_cap" | "ceiling" | "machine" | "start_rate" | "plan" | "rest" | "lock" | "areas" | "seat_paused";

export type Limits = { maxConcurrent: number; consultaSlots: number; maxPerAgent: number; serializeAreas: boolean };

export const projectLimits = (s: ProjectRunnerSettings | null | undefined): Limits => ({
  maxConcurrent: s?.max_concurrent ?? 1,
  consultaSlots: s?.consulta_slots ?? 1,
  maxPerAgent: s?.max_per_agent ?? 1,
  serializeAreas: s?.serialize_areas ?? true,
});

// A seat's own value, else its project's «por agente». Company agents (no team project) default to 1.
export const agentCapOf = (agent: { maxParallel: number | null; projectId: string | null }, limits: Limits): number =>
  agent.maxParallel ?? (agent.projectId ? limits.maxPerAgent : 1);

// PLA-I89-4: the limits admission really applies, one source for the runner, the Motores screen and get_project.
// PLA-I73-5 lanes: unless the owner set the project's cap by hand, a project runs settings.velocidad.carriles work runs
// at once, and its Taller seat (no own value, no project «por agente») that many steps. Reading only settings.runner
// reported 1 and 1 while admission let more through.
// PLA-I99-8: never more lanes than the machine has heavy slots: on an 8 GB machine (one slot) two steps built side by
// side, each waiting for the other's build, and runs hit their time limit. A cap set by hand in Motores still wins.
type CapSettings = Pick<ProjectSettings, "runner" | "velocidad"> | null | undefined;
export const lanesOf = (s: CapSettings, slots: number = heavySlots()): number => Math.max(1, Math.min(velocidadOf(s).carriles, slots));
export const effectiveLimits = (s: CapSettings, slots: number = heavySlots()): Limits => {
  const lim = projectLimits(s?.runner);
  return { ...lim, maxConcurrent: s?.runner?.max_concurrent ?? Math.max(lim.maxConcurrent, lanesOf(s, slots)) };
};
export const seatCapIn = (agent: { maxParallel: number | null; projectId: string | null; role: string }, s: CapSettings, slots: number = heavySlots()): number => {
  const own = agentCapOf(agent, projectLimits(s?.runner));
  return agent.role === "taller" && agent.maxParallel == null && s?.runner?.max_per_agent == null ? Math.max(own, lanesOf(s, slots)) : own;
};

// PLA-I108-12 (ADR 0024): how many builders of a project fit at once: its lanes (never more than the machine's heavy
// slots, unless the owner set the caps by hand), the builder seat's own cap and the company's ceiling. One: the steps
// of an initiative are built one at a time in its folder (src/runner/parallel-steps.ts).
export function builderRoom(settings: CapSettings, agent: { maxParallel: number | null; projectId: string | null }, companyMax: number, slots: number = heavySlots()): number {
  return Math.max(1, Math.min(effectiveLimits(settings, slots).maxConcurrent, seatCapIn({ ...agent, role: "taller" }, settings, slots), companyMax));
}

// ---- plan weights (spec 6.7): est_pct_per_run is an Opus run at «Medio»; other motors scale from it.
const MODEL_FACTOR: Record<string, number> = { haiku: 0.33, sonnet: 0.66, opus: 1, fable: 1.33 };
const EFFORT_FACTOR: Record<string, number> = { low: 0.6, medium: 1, high: 1.4, xhigh: 1.8, max: 2.4 };

export function planWeight(model: string | null | undefined, effort: string | null | undefined, estPct: number): number {
  const m = (model ?? "").toLowerCase();
  const family = Object.keys(MODEL_FACTOR).find((f) => m === f || m.startsWith(`claude-${f}`));
  const mf = family ? MODEL_FACTOR[family]! : 1;
  const ef = effort ? (EFFORT_FACTOR[effort] ?? 1) : 1;
  return Math.round(estPct * mf * ef * 100) / 100;
}

// ---- lock keys (spec 6.3)
export function lockKeysOf(input: { projectId: string; taskKey: string | null; branch: string | null; cwd: string | null }): string[] {
  const keys: string[] = [];
  if (input.cwd) keys.push(`cwd:${input.cwd}`);
  if (input.branch) keys.push(`branch:${input.projectId}:${input.branch}`);
  if (input.taskKey) keys.push(`task:${input.projectId}:${input.taskKey}`);
  return keys;
}

// All keys or none: a run that cannot take every key takes none. Inside the admission write: on main the primary key's
// "on conflict do nothing" found the taken keys; here they are read, and the keys inserted, in that same write.
export async function takeLocks(tx: Q, runId: string, keys: string[]): Promise<{ ok: true } | { ok: false; held: string[] }> {
  if (keys.length === 0) return { ok: true };
  const uow = uowOf(tx);
  const held: string[] = [];
  for (const lockKey of keys) if (await uow.get("runLocks", { lockKey })) held.push(lockKey);
  if (held.length) return { ok: false, held };
  for (const lockKey of keys) await uow.insert("runLocks", { lockKey, runId, acquiredAt: uow.now });
  return { ok: true };
}

// Inside the caller's write when it is in one (the end of a run and its release are one write).
export const releaseLocks = (tx: Q, runId: string): Promise<unknown> => writeVia(tx, (uow) => uow.delete("runLocks", { runId }));

// ---- counters
export type Counters = {
  total: number;
  // Live work-lane runs: what the company ceiling counts (questions have their own slots, PLA-50).
  work: number;
  byProjectLane: Map<string, number>;
  byAgent: Map<string, number>;
  byWorker: Map<string, number>;
  startsLastMinute: number;
  reserved: number;
  weightSince: (at: Date | null) => number;
};

export type LiveRow = { project_id: string; lane: string; agent_id: string; worker_id: string | null; started_at: Date | null; plan_weight: number | null; team: boolean };

export async function readCounters(tx: Q, now: Date, extraReserved = 0): Promise<Counters> {
  const uow = uowOf(tx);
  // The live runs whose agent still exists, with whether that agent is on a project's team.
  const rows: LiveRow[] = [];
  const runs = await uow.find("agentRuns", { status: [...LIVE] });
  const agents = new Map((runs.length ? await uow.find("agents", { id: [...new Set(runs.map((r) => r.agentId))] }) : []).map((a) => [a.id, a]));
  for (const r of runs) {
    const a = agents.get(r.agentId);
    if (!a) continue;
    rows.push({ project_id: r.projectId, lane: r.lane, agent_id: r.agentId, worker_id: r.workerId, started_at: r.startedAt, plan_weight: r.planWeight, team: a.projectId !== null });
  }
  const reserved = (await uow.find("runnerReservations", { expiresAt: gt(now) })).reduce((a, x) => a + x.slots, 0);
  return countersFrom(rows, now, Math.max(reserved, extraReserved));
}

// PLA-I98-9: the counters from the live rows, pure, so the loop's simulation (src/runner/loop/sim.ts) counts what admission
// counts.
export function countersFrom(rows: LiveRow[], now: Date, reserved: number): Counters {
  const byProjectLane = new Map<string, number>();
  const byAgent = new Map<string, number>();
  const byWorker = new Map<string, number>();
  let starts = 0;
  for (const r of rows) {
    // PLA-I86-3: the sketch lane is counted per project like the question lane, whoever's seat runs it.
    if (r.team || r.lane !== "work") byProjectLane.set(`${r.project_id}:${r.lane}`, (byProjectLane.get(`${r.project_id}:${r.lane}`) ?? 0) + 1);
    if (r.lane === "work") byAgent.set(r.agent_id, (byAgent.get(r.agent_id) ?? 0) + 1);
    if (r.worker_id) byWorker.set(r.worker_id, (byWorker.get(r.worker_id) ?? 0) + 1);
    if (r.started_at && new Date(r.started_at).getTime() >= now.getTime() - 60_000) starts += 1;
  }
  return {
    total: rows.length,
    work: rows.filter((r) => r.lane === "work").length,
    byProjectLane,
    byAgent,
    byWorker,
    startsLastMinute: starts,
    reserved,
    weightSince: (at) => rows.filter((r) => !at || (r.started_at && new Date(r.started_at).getTime() >= at.getTime())).reduce((a, r) => a + (r.plan_weight ?? 0), 0),
  };
}

export const bump = (c: Counters, run: { projectId: string; lane: string; agentId: string; team: boolean; weight: number }, worker: string, now: Date): void => {
  c.total += 1;
  if (run.lane === "work") c.work += 1;
  if (run.team || run.lane !== "work") c.byProjectLane.set(`${run.projectId}:${run.lane}`, (c.byProjectLane.get(`${run.projectId}:${run.lane}`) ?? 0) + 1);
  if (run.lane === "work") c.byAgent.set(run.agentId, (c.byAgent.get(run.agentId) ?? 0) + 1);
  c.byWorker.set(worker, (c.byWorker.get(worker) ?? 0) + 1);
  c.startsLastMinute += 1;
  const prev = c.weightSince;
  c.weightSince = (at) => prev(at) + (!at || now.getTime() >= at.getTime() ? run.weight : 0);
};

// ---- PLA-I98-9: admission's decisions that need no database, one copy for runner.ts admit and the loop's simulation
// (src/runner/loop/sim.ts), so the simulation plays the admission production runs.

// A queued run as the order reads it. Times are epoch milliseconds.
export type AdmitCandidate = { projectId: string; project: string; lane: string; trigger: string; priority: string | null; queuedAt: number; notBefore: number | null };

const PRIORITY_RANK = ["P0", "P1", "P2", "P3"];
const priorityRank = (p: string | null): number => {
  const i = p ? PRIORITY_RANK.indexOf(p) : -1;
  return i < 0 ? 9 : i + 1;
};

/** The order admission considers queued runs in: none before its not_before; questions first, then the owner's own
 * requests (trigger owner, PLA-I92-5: a resume's leftovers never go ahead of them), then priority, then the oldest.
 * Then round-robin over projects, in the order of their first candidate, the project admitted last (lastProject) at the
 * end, so a busy project never starves the others. Stable: runs equal on every key keep the order they came in. */
export function admissionOrder<T>(rows: readonly T[], view: (row: T) => AdmitCandidate, now: number, lastProject: string): T[] {
  const ready = rows
    .map((row) => ({ row, v: view(row) }))
    .filter(({ v }) => v.notBefore == null || v.notBefore <= now)
    .sort(
      (a, b) =>
        Number(b.v.lane === "consulta") - Number(a.v.lane === "consulta") ||
        Number(b.v.trigger === "owner") - Number(a.v.trigger === "owner") ||
        priorityRank(a.v.priority) - priorityRank(b.v.priority) ||
        a.v.queuedAt - b.v.queuedAt,
    );
  const byProject = new Map<string, T[]>();
  for (const { row, v } of ready) byProject.set(v.project, [...(byProject.get(v.project) ?? []), row]);
  const order = [...byProject.keys()];
  const rotated = order.includes(lastProject) ? [...order.filter((x) => x !== lastProject), lastProject] : order;
  const out: T[] = [];
  for (let round = 0; out.length < ready.length; round++) for (const p of rotated) { const r = byProject.get(p)![round]; if (r) out.push(r); }
  return out;
}

/** The company ceiling is full for this run: work runs count against max_concurrent less the reserved slots. */
export const ceilingFull = (lane: string, c: Pick<Counters, "work" | "reserved">, maxConcurrent: number): boolean => lane === "work" && c.work >= maxConcurrent - c.reserved;

/** The project's lane cap and the seat's own cap (PLA-I73-5 lanes, PLA-I86-3 sketch slots, PLA-50 question slots). */
export function capHold(
  run: { projectId: string; lane: string; role: string },
  agent: { id: string; projectId: string | null; maxParallel: number | null },
  settings: CapSettings,
  c: Pick<Counters, "byProjectLane" | "byAgent">,
  sketchSlots: number,
  slots: number = heavySlots(),
): { code: "project_cap" | "agent_cap"; detail: Record<string, unknown> } | null {
  const lim = effectiveLimits(settings, slots);
  if (run.lane !== "work" || agent.projectId) {
    const used = c.byProjectLane.get(`${run.projectId}:${run.lane}`) ?? 0;
    const cap = run.lane === "consulta" ? lim.consultaSlots : run.lane === "sketch" ? sketchSlots : lim.maxConcurrent;
    if (used >= cap) return { code: "project_cap", detail: { running: used, cap, lane: run.lane } };
  }
  if (run.lane === "work") {
    const used = c.byAgent.get(agent.id) ?? 0;
    const cap = seatCapIn({ maxParallel: agent.maxParallel, projectId: agent.projectId, role: run.role }, settings, slots);
    if (used >= cap) return { code: "agent_cap", detail: { running: used, cap } };
  }
  return null;
}

// ---- this worker and machine
export const workerId = (env: NodeJS.ProcessEnv = process.env): string => env.PLANIA_WORKER_ID?.trim() || `${hostname()}:main`;

export const workerCapacity = (env: NodeJS.ProcessEnv = process.env): number => {
  const n = Number(env.PLANIA_WORKER_MAX_RUNS);
  if (Number.isInteger(n) && n > 0) return n;
  return Math.max(1, Math.floor((totalmem() / 1048576 - 3072) / 400));
};

// runMb (PLA-I82-1 follow-up): what one live run on this worker uses now, its process tree's resident memory,
// averaged over the live runs; absent when nothing is live or it could not be read (RUN_MB stands in).
// PLA-I92-6: swap in use and macOS memory pressure, read where the OS gives them (darwin); absent elsewhere.
export type MemoryPressure = "normal" | "warn" | "critical";
export type MachineFacts = { freeMb: number; freeDiskGb: number; runMb?: number; swapUsedMb?: number; swapTotalMb?: number; pressure?: MemoryPressure };

// PLA-I82-1 (guided test 4): an 8 GB Mac ran builds one at a time for hours under the memory floor while Motores said
// «8 a la vez». What this machine holds now, from the same rule admission uses (runner.ts admit): with a run live,
// one more starts only if, after it takes a run's share, the floor (min_free_mb) is still free, and free disk is over
// its floor. The share is measured from the live runs' process trees (runFootprintMb); RUN_MB stands in when nothing
// is live (the same figure workerCapacity uses).
export const RUN_MB = 400;
export type MachineRoom = {
  /** How many runs at once this machine holds now (live ones included), never above its capacity. */
  holds: number;
  live: number;
  capacity: number;
  free_mb: number;
  min_free_mb: number;
  /** What one run takes here: measured from the live runs, else RUN_MB. */
  run_mb: number;
  free_disk_gb: number;
  min_free_disk_gb: number;
  /** What is short now, if anything. PLA-I92-6: swap and pressure, the machine is overloaded (overloadOf). */
  short: "memory" | "disk" | "swap" | "pressure" | null;
  /** PLA-I92-6: swap in use and its size (MB), and macOS memory pressure, when read. */
  swap_used_mb?: number;
  swap_total_mb?: number;
  pressure?: MemoryPressure;
};
/** What one more run is expected to take: the measured share of the live ones, else RUN_MB. */
export const runShareMb = (f: MachineFacts): number => (f.runMb && f.runMb > 0 ? f.runMb : RUN_MB);
/** PLA-I82-1 follow-up: whether one more run fits: after it takes its share, the floor is still free. */
export const memoryRoom = (f: MachineFacts, minFreeMb: number, startedNow = 0): boolean => f.freeMb - runShareMb(f) * (startedNow + 1) >= minFreeMb;

export function machineRoom(f: MachineFacts, live: number, capacity: number, minFreeMb: number, minFreeDiskGb: number, maxSwapPct = DEFAULT_MAX_SWAP_PCT): MachineRoom {
  const share = runShareMb(f);
  const fits = Number.isFinite(f.freeMb) ? Math.max(0, Math.floor((f.freeMb - minFreeMb) / share)) : capacity;
  const over = overloadOf(f, maxSwapPct, minFreeMb);
  const short = f.freeDiskGb < minFreeDiskGb ? "disk" : over ? over.reason : fits === 0 ? "memory" : null;
  // Short: what is live stays, and one may start when nothing is live (admission never holds the first run).
  // Room: as many more as fit with their measured share while the floor stays free.
  const extra = short ? (live === 0 ? 1 : 0) : fits;
  return {
    holds: Math.max(Math.min(capacity, live + extra), Math.min(live, capacity)),
    live,
    capacity,
    free_mb: Math.round(f.freeMb),
    min_free_mb: minFreeMb,
    run_mb: Math.round(share),
    free_disk_gb: Math.round(f.freeDiskGb),
    min_free_disk_gb: minFreeDiskGb,
    short,
    ...(f.swapTotalMb ? { swap_used_mb: Math.round(f.swapUsedMb ?? 0), swap_total_mb: Math.round(f.swapTotalMb) } : {}),
    ...(f.pressure ? { pressure: f.pressure } : {}),
  };
}

// ---- PLA-I92-6: overload. On an 8 GB Mac a run saw 5.5 of 6 GB swap in use at load 40-70; every write held the event
// loop 5-9 s and the owner could not press «Constrúyelo» for 28 minutes, while admission still let runs in: free memory
// (kern.memorystatus_level) read fine because the kernel was paging everything out. Heavy swap use, or macOS memory
// pressure «critical», is a full machine: no new run starts while a run is live on it. PLA-I92-6 (review): the first run
// is never held, not even under critical pressure (admission never holds the first run); swap counts only with low
// free memory or pressure warn. The hold is the machine one, its detail says which (overload, swap, pressure).
export const DEFAULT_MAX_SWAP_PCT = 80;
// Below this much swap in all, its share says nothing (a Mac that has barely started swapping).
export const MIN_SWAP_MB = 1024;
export type Overload = { reason: "swap" | "pressure"; swap_used_mb: number | null; swap_total_mb: number | null; pressure: MemoryPressure | null };
/** The limit on swap use, in percent: PLANIA_MAX_SWAP_PCT, else DEFAULT_MAX_SWAP_PCT. */
export const maxSwapPctOf = (env: NodeJS.ProcessEnv = process.env): number => {
  const n = Number(env.PLANIA_MAX_SWAP_PCT);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : DEFAULT_MAX_SWAP_PCT;
};
/** Whether the machine is overloaded now, and why; null when it is not or nothing was read.
 * PLA-I92-6 (review): macOS keeps swap files allocated long after a spike, so heavy swap alone held admission to one
 * run for hours with plenty of free memory. Swap counts only with pressure warn or worse, or with low free memory (one
 * more run would not fit above min_free_mb; not judged when free memory or the floor was not read). */
export function overloadOf(f: Pick<MachineFacts, "swapUsedMb" | "swapTotalMb" | "pressure" | "runMb"> & { freeMb?: number }, maxSwapPct = DEFAULT_MAX_SWAP_PCT, minFreeMb?: number): Overload | null {
  const swap = f.swapTotalMb != null && f.swapUsedMb != null ? { swap_used_mb: Math.round(f.swapUsedMb), swap_total_mb: Math.round(f.swapTotalMb) } : { swap_used_mb: null, swap_total_mb: null };
  const pressure = f.pressure ?? null;
  if (pressure === "critical") return { reason: "pressure", ...swap, pressure };
  const heavy = f.swapTotalMb != null && f.swapUsedMb != null && f.swapTotalMb >= MIN_SWAP_MB && (f.swapUsedMb / f.swapTotalMb) * 100 >= maxSwapPct;
  const lowFree = minFreeMb != null && f.freeMb != null && Number.isFinite(f.freeMb) && !memoryRoom(f as MachineFacts, minFreeMb);
  if (heavy && (pressure === "warn" || lowFree)) return { reason: "swap", ...swap, pressure };
  return null;
}
/** `sysctl -n vm.swapusage`: «total = 6144.00M  used = 5530.25M  free = 613.75M  (encrypted)», in MB. */
export function parseSwapUsage(text: string): { usedMb: number; totalMb: number } | null {
  const mb = (name: string): number | null => {
    const m = new RegExp(`${name}\\s*=\\s*([\\d.]+)\\s*([KMGT]?)`, "i").exec(text);
    if (!m) return null;
    const n = Number(m[1]);
    const unit = (m[2] ?? "M").toUpperCase();
    return unit === "K" ? n / 1024 : unit === "G" ? n * 1024 : unit === "T" ? n * 1048576 : n;
  };
  const total = mb("total");
  const used = mb("used");
  return total == null || used == null ? null : { usedMb: used, totalMb: total };
}
/** `sysctl -n kern.memorystatus_vm_pressure_level`: 1 normal, 2 warn, 4 critical. */
export function parsePressure(text: string): MemoryPressure | null {
  const n = Number(String(text).trim());
  return n === 4 ? "critical" : n === 2 ? "warn" : n === 1 ? "normal" : null;
}
const sysctl = (name: string) => new Promise<string | null>((resolve) => execFile("sysctl", ["-n", name], { timeout: 3_000 }, (err, out) => resolve(err ? null : String(out))));
let swapCache: { at: number; facts: Pick<MachineFacts, "swapUsedMb" | "swapTotalMb" | "pressure"> } | null = null;
/** Swap in use and memory pressure on macOS (cached 10 s, as availableMemoryMb); nothing elsewhere. */
export async function memoryLoad(read: (name: string) => Promise<string | null> = sysctl, os = platform()): Promise<Pick<MachineFacts, "swapUsedMb" | "swapTotalMb" | "pressure">> {
  if (os !== "darwin") return {};
  if (read === sysctl && swapCache && Date.now() - swapCache.at < 10_000) return swapCache.facts;
  const [swapText, pressureText] = await Promise.all([read("vm.swapusage").catch(() => null), read("kern.memorystatus_vm_pressure_level").catch(() => null)]);
  const swap = swapText ? parseSwapUsage(swapText) : null;
  const pressure = pressureText ? parsePressure(pressureText) : null;
  const facts = { ...(swap ? { swapUsedMb: swap.usedMb, swapTotalMb: swap.totalMb } : {}), ...(pressure ? { pressure } : {}) };
  if (read === sysctl) swapCache = { at: Date.now(), facts };
  return facts;
}

// The machine's memory and disk now, or null when the reading is turned off (tests: PLANIA_MACHINE_CHECK=0).
export async function readMachine(dir: string, env: NodeJS.ProcessEnv = process.env, pids: number[] = []): Promise<MachineFacts | null> {
  if (env.PLANIA_MACHINE_CHECK === "0") return null;
  const runMb = await runFootprintMb(pids);
  return { freeMb: await availableMemoryMb(), freeDiskGb: await freeDiskGb(dir), ...(runMb ? { runMb } : {}), ...(await memoryLoad()) };
}

// ---- PLA-I82-1 follow-up (owner's call, 2026-12-01): admit by what runs really take, not a fixed guess.
/** The process ids of the runs live on this worker (adopted ones included). */
export async function livePidsOn(db: Q, worker: string): Promise<number[]> {
  const rows = await readerOf(db).find("agentRuns", { status: [...LIVE], workerId: worker, pid: notNull() });
  return rows.map((r) => r.pid!).filter((p) => p > 0);
}
type PsRow = { pid: number; ppid: number; rssKb: number };
export function parsePs(text: string): PsRow[] {
  return text
    .split("\n")
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((r) => r.length === 3 && r.every((n) => Number.isFinite(n)))
    .map(([pid, ppid, rssKb]) => ({ pid: pid!, ppid: ppid!, rssKb: rssKb! }));
}
/** A process and every descendant: resident memory in MB. */
export function treeRssMb(rows: PsRow[], root: number): number {
  const kids = new Map<number, number[]>();
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid]);
  const rss = new Map(rows.map((r) => [r.pid, r.rssKb]));
  let kb = 0;
  const seen = new Set<number>();
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid) || !rss.has(pid)) continue;
    seen.add(pid);
    kb += rss.get(pid)!;
    stack.push(...(kids.get(pid) ?? []));
  }
  return kb / 1024;
}
// A run's share is kept between these: a run just started reads small, and one stray tree must not stop everything.
export const RUN_MB_MIN = 250;
export const RUN_MB_MAX = 3000;
const psTable = () => new Promise<string | null>((resolve) => execFile("ps", ["-A", "-o", "pid=,ppid=,rss="], { timeout: 3_000, maxBuffer: 8 * 1048576 }, (err, out) => resolve(err ? null : String(out))));
/** The average resident memory of the live runs' process trees (claude and what it started: a dev server, tests). */
export async function runFootprintMb(pids: number[], ps: () => Promise<string | null> = psTable): Promise<number | null> {
  const live = pids.filter((p) => Number.isInteger(p) && p > 0);
  if (!live.length) return null;
  const text = await ps().catch(() => null);
  if (!text) return null;
  const rows = parsePs(text);
  const sizes = live.map((p) => treeRssMb(rows, p)).filter((mb) => mb > 0);
  if (!sizes.length) return null;
  const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  return Math.min(RUN_MB_MAX, Math.max(RUN_MB_MIN, Math.round(avg)));
}

let memCache: { at: number; mb: number } | null = null;
// Memory the OS can hand out now. On macOS free pages alone are near zero most of the time (the rest is cache), so
// inactive, speculative and purgeable pages count too.
export async function availableMemoryMb(): Promise<number> {
  if (memCache && Date.now() - memCache.at < 10_000) return memCache.mb;
  let mb = freemem() / 1048576;
  if (platform() === "darwin") {
    const text = await new Promise<string | null>((resolve) => execFile("vm_stat", [], { timeout: 3_000 }, (err, out) => resolve(err ? null : String(out))));
    if (text) {
      const page = Number(/page size of (\d+) bytes/.exec(text)?.[1] ?? 16384);
      const pages = (name: string) => Number(new RegExp(`Pages ${name}:\\s+(\\d+)`).exec(text)?.[1] ?? 0);
      mb = ((pages("free") + pages("inactive") + pages("speculative") + pages("purgeable")) * page) / 1048576;
    }
    // PLA-I82-1 follow-up: the pages alone missed what the compressor can give back (guided test 4 read 1.2 GB free
    // while macOS reported a third of memory free). The kernel's own free level is what memory pressure uses.
    const level = await new Promise<number | null>((resolve) => execFile("sysctl", ["-n", "kern.memorystatus_level"], { timeout: 3_000 }, (err, out) => resolve(err ? null : Number(String(out).trim()))));
    if (level != null && Number.isFinite(level) && level > 0 && level <= 100) mb = Math.max(mb, (totalmem() / 1048576) * (level / 100));
  }
  memCache = { at: Date.now(), mb };
  return mb;
}

export async function freeDiskGb(dir: string): Promise<number> {
  try {
    const s = await statfs(dir);
    return (Number(s.bavail) * Number(s.bsize)) / 1073741824;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

// ---- the screen's words for a held run (Appendix C); the screen renders these, the API carries code + detail.
// PLA-I2-10: in the install's language (heldText); the Spanish is unchanged.
type HeldWords = Record<HeldCode, string>;
export const HELD_WORDS = defineWords<HeldWords>({
  es: {
    project_cap: "Esperando lugar en el proyecto",
    agent_cap: "Esperando: este puesto ya hace lo que su tope permite",
    ceiling: "Esperando lugar en la máquina",
    machine: "La máquina está corta de memoria o disco",
    start_rate: "Arrancando de a poco",
    plan: "El plan va alto; sigue cuando baje",
    rest: "Descansa entre corridas",
    lock: "Espera a que termine el trabajo en la misma rama o ticket",
    areas: "Espera: otro trabajo toca los mismos archivos",
    seat_paused: "En pausa: lo reanudas desde su ficha en Equipo",
  },
  en: {
    project_cap: "Waiting for room in the project",
    agent_cap: "Waiting: this seat is already doing as much as its limit allows",
    ceiling: "Waiting for room on the machine",
    machine: "The machine is short of memory or disk",
    start_rate: "Starting a few at a time",
    plan: "The plan is running high; it goes on when it comes down",
    rest: "Resting between runs",
    lock: "Waiting for the work on the same branch or ticket to finish",
    areas: "Waiting: other work touches the same files",
    seat_paused: "Paused: resume it from its panel in Equipo",
  },
});
export const heldText = (code: HeldCode): string | null => say(HELD_WORDS)[code] ?? null;

// Runs whose admission was lost (the process died between admitting and spawning): their lease ran out while
// still `starting`. They end as fail and free their locks.
export async function reapLostStarts(tx: Q, now: Date): Promise<number> {
  const uow = uowOf(tx);
  const rows = await uow.update("agentRuns", { status: "starting", leaseUntil: lt(now) }, { status: "fail", summary: "fail: start lost", endedAt: now, stopReason: "start_lost" });
  await endReaped(tx, rows, now);
  return rows.length;
}

// PLA-I60-3: live runs of another worker whose lease ran out more than two minutes ago: that worker is gone. They
// end as fail: worker lost and free their keys (PLA-16 then retries or hands the ticket over).
export async function reapLostWorkers(tx: Q, me: string, now: Date): Promise<number> {
  const uow = uowOf(tx);
  // ne(me) never matches a null worker, as `worker_id is not null and worker_id <> me` did.
  const rows = await uow.update(
    "agentRuns",
    { status: "running", workerId: ne(me), leaseUntil: lt(new Date(now.getTime() - 2 * 60_000)) },
    { status: "fail", summary: "fail: worker lost", endedAt: now, stopReason: "worker_lost" },
  );
  await endReaped(tx, rows, now);
  return rows.length;
}

// The reaped runs' keys go, and each gets its heartbeat row.
async function endReaped(tx: Q, rows: { id: string; agentId: string; startedAt: Date | null; queuedAt: Date; taskKey: string | null; summary: string }[], now: Date): Promise<void> {
  const uow = uowOf(tx);
  if (rows.length) await uow.delete("runLocks", { runId: rows.map((r) => r.id) });
  for (const r of rows) {
    // PLA-I60-8: a run reaped while its process may still be alive (a worker on another machine that lost the network,
    // or restarted) loses its MCP access with its row: it can no longer write to the plan.
    await revokeRunToken(tx, r.id);
    await uow.insert("heartbeatRuns", { agentId: r.agentId, startedAt: r.startedAt ?? r.queuedAt, endedAt: now, status: "fail", adapter: "claude_code", summary: r.summary, taskKey: r.taskKey });
  }
}

// PLA-I92-6: what the screen reads to say «La máquina va lenta»: the slowest write and the worst event-loop stall lately
// (src/mcp/tx.ts recentStall), and whether admission holds new runs for an overload. Null parts were not read or are
// fine; the threshold for the line is the screen's (ui/src/lib/maquina-lenta.ts).
export type MachineLoad = { stall: WriteStall | null; overload: Overload | null };
// PLA-I92-6 (review): free memory is read too (swap counts only with low free memory or pressure warn), against
// PLANIA_MIN_FREE_MB or the settings' default floor: this read stays off the database (it answers under a stall).
const DEFAULT_MIN_FREE_MB = 1500;
export async function machineLoadNow(env: NodeJS.ProcessEnv = process.env, read?: () => Promise<Pick<MachineFacts, "swapUsedMb" | "swapTotalMb" | "pressure"> & { freeMb?: number }>): Promise<MachineLoad> {
  const readAll = async () => ({ ...(await memoryLoad()), freeMb: await availableMemoryMb() });
  const facts = env.PLANIA_MACHINE_CHECK === "0" && !read ? {} : await (read ?? readAll)().catch(() => ({}));
  const floor = env.PLANIA_MIN_FREE_MB !== undefined && Number.isFinite(Number(env.PLANIA_MIN_FREE_MB)) ? Number(env.PLANIA_MIN_FREE_MB) : DEFAULT_MIN_FREE_MB;
  return { stall: recentStall(), overload: overloadOf(facts, maxSwapPctOf(env), floor) };
}
