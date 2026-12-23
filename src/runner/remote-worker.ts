// PLA-I60-8 (T8): the worker side, on another machine. It holds no database connection and decides nothing: it asks
// the Plania server to admit runs for the projects it hosts (POST /api/runner/admit), makes each run's copy with its own
// git, writes the run's files, starts `claude` through wrapper.mjs (detached, as the server's own runner does), and
// tells the server what runs (heartbeat every HEARTBEAT_MS) and how each ended (finish, with the run's stream).
//
// Its configuration (scripts/worker.ts reads it from the environment):
//   server     the Plania address, e.g. https://plania.local:8443 (PLANIA_SERVER_URL)
//   token      the worker's own token (PLANIA_WORKER_TOKEN), from `pnpm worker:token` on the server
//   id         the worker id the token was issued for (PLANIA_WORKER_ID)
//   repos      slug=path pairs of the projects this machine hosts (PLANIA_WORKER_REPOS)
//   root       where its copies and scratch folders go (PLANIA_WORKTREES_ROOT, default ~/plania-worktrees)
//   capacity   runs at once (PLANIA_WORKER_MAX_RUNS, default 2)
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { statfs } from "node:fs/promises";
import { runToolDirs } from "./run-path.js";
import { childEnv, superviseDetached, supervise, type DetachedSpawn, type KillFn, type SpawnFn, type Supervised } from "./process.js";
import type { CheckoutPlan } from "./runner.js";
import { PLANIA_ROOT, ROOT_MARK, TMP_MARK, type RemoteLaunch } from "./remote.js";
import { availableMemoryMb } from "./admission.js";
import { carefulGit, defaultGit, ensureReadCopy, ensureWorktree, type GitFn } from "./worktree.js";

export const ADMIT_EVERY_MS = 3_000;
export const HEARTBEAT_MS = 30_000;
const GRACE_MS = 30_000;
const GONE = "gone on the server";
// A finish the server did not take is sent again: 1 s, 2 s, 4 s … up to FINISH_TRIES times.
const FINISH_TRIES = 8;
// The server keeps the last 32 MB of a run's stream (its result is at the end); a longer log is sent as its tail.
const LOG_TAIL = 32 * 1024 * 1024;
// How often a full worker still calls admit, only to stay seen (a worker unseen for 2 minutes loses its projects).
const FULL_ADMIT_MS = 15_000;

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<unknown> }>;

export type WorkerConfig = {
  server: string;
  token: string;
  id: string;
  capacity: number;
  repos: Record<string, string>;
  root: string;
  home?: string;
  logDir?: string;
  tmpDir?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchFn;
  git?: GitFn;
  /** Tests: a piped child instead of the detached wrapper. */
  spawn?: SpawnFn;
  spawnDetached?: DetachedSpawn;
  kill?: KillFn;
  /** Tests: where the command is resolved (default: the launch's command name on PATH, or CLAUDE_CODE_BIN). */
  command?: (name: string) => string;
  machine?: () => Promise<{ freeMb: number | null; freeDiskGb: number | null }>;
  log?: (line: string) => void;
  /** PLA-I100-3: the folders appended to a run's PATH, looked for on this machine (tests pass fixed ones). */
  toolDirs?: (env: NodeJS.ProcessEnv, cwd: string) => string[];
  /** Tests: the wait between finish retries (default 1 s, doubling). */
  retryMs?: number;
  /** Where this worker's own Plania checkout is (hook scripts run from it). Default: the checkout this code runs from. */
  planiaRoot?: string;
};

type Running = { launch: RemoteLaunch; proc: Supervised; logPath: string; tmp: string; done: Promise<void> };

export function parseRepos(text: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (text ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf("=");
    if (i <= 0) throw new Error(`PLANIA_WORKER_REPOS: "${part}" is not slug=/path`);
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export class RemoteWorker {
  readonly live = new Map<string, Running>();
  // Admitted and not yet started (its copy is being made): heartbeated with no pid, so its lease holds meanwhile.
  readonly pending = new Map<string, RemoteLaunch>();
  private beat: ReturnType<typeof setInterval> | null = null;
  // Stops the server asked for a run still being copied: it is not started.
  private readonly cancelled = new Map<string, string>();
  private lastAdmit = 0;
  private stopped = false;
  private readonly fetchFn: FetchFn;
  private readonly git: GitFn;
  private readonly log: (line: string) => void;

  constructor(private readonly cfg: WorkerConfig) {
    this.fetchFn = cfg.fetch ?? ((url, init) => fetch(url, init));
    this.git = carefulGit(cfg.git ?? defaultGit);
    this.log = cfg.log ?? ((line) => console.log(`[worker ${cfg.id}] ${line}`));
  }

  private async post(route: string, body: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> }> {
    const res = await this.fetchFn(`${this.cfg.server.replace(/\/+$/, "")}/api/runner/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.cfg.token}` },
      body: JSON.stringify({ worker: this.cfg.id, ...body }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, data };
  }

  private async machine(): Promise<{ freeMb: number | null; freeDiskGb: number | null }> {
    if (this.cfg.machine) return this.cfg.machine();
    let disk: number | null = null;
    try {
      mkdirSync(this.cfg.root, { recursive: true });
      const s = await statfs(this.cfg.root);
      disk = (s.bavail * s.bsize) / 1024 ** 3;
    } catch {
      disk = null;
    }
    // The same reading the server's admission uses (on macOS: free, inactive and what the compressor can give back).
    return { freeMb: await availableMemoryMb(), freeDiskGb: disk };
  }

  /** One admission round: asks for as many runs as there is room for and starts each. Returns how many started. */
  async admitOnce(): Promise<number> {
    const room = this.cfg.capacity - this.live.size - this.pending.size;
    if (this.stopped) return 0;
    // A full worker still calls, with capacity 0: the admit is what marks it seen (and keeps its projects); the server
    // answers before its admission lock and admits nothing. Every FULL_ADMIT_MS is enough to stay fresh (2 minutes).
    if (room <= 0 && Date.now() - this.lastAdmit < FULL_ADMIT_MS) return 0;
    this.lastAdmit = Date.now();
    const m = await this.machine();
    const { status, data } = await this.post("admit", {
      capacity: room > 0 ? this.cfg.capacity : 0,
      projects: Object.keys(this.cfg.repos),
      free_mb: m.freeMb,
      free_disk_gb: m.freeDiskGb,
      root: this.cfg.root,
      home: this.cfg.home ?? homedir(),
    });
    if (status !== 200) {
      this.log(`admit: ${status} ${String(data.error ?? "")}`);
      return 0;
    }
    const launches = (data.launches ?? []) as RemoteLaunch[];
    for (const launch of launches) this.pending.set(launch.run_id, launch);
    let n = 0;
    for (const launch of launches) {
      try {
        if (await this.launch(launch)) n += 1;
      } finally {
        this.pending.delete(launch.run_id);
        this.cancelled.delete(launch.run_id);
      }
    }
    return n;
  }

  private async checkout(launch: RemoteLaunch): Promise<string | null> {
    const plan: CheckoutPlan = launch.checkout;
    const repo = this.cfg.repos[launch.project];
    if (plan.op === "scratch") {
      mkdirSync(launch.cwd, { recursive: true });
      return null;
    }
    if (!repo) return "fail: no repo (none on this worker)";
    if (plan.op === "worktree") {
      const made = await ensureWorktree({ repo, root: this.cfg.root, project: launch.project, key: plan.key, branch: plan.branch, base: plan.base, ...(plan.from ? { from: plan.from } : {}) }, this.git);
      if (!made.ok) return made.summary;
      if (path.resolve(made.path) !== path.resolve(launch.cwd)) return "fail: worktree add (another path on this worker)";
      return null;
    }
    const copy = await ensureReadCopy({ repo, root: this.cfg.root, project: launch.project, base: plan.base }, this.git);
    if (!copy.ok) return copy.summary;
    return path.resolve(copy.path) === path.resolve(launch.cwd) ? null : "fail: read copy checkout (another path on this worker)";
  }

  private async launch(launch: RemoteLaunch): Promise<boolean> {
    const failed = await this.checkout(launch).catch((e: unknown) => `fail: ${launch.checkout.op === "read_copy" ? "read copy checkout" : "worktree add"} (${String((e as Error)?.message ?? e).slice(0, 80)})`);
    if (failed) {
      this.log(`${launch.run_id}: ${failed}`);
      await this.finish({ run_id: launch.run_id, failed });
      return false;
    }
    const cancel = this.cancelled.get(launch.run_id);
    if (cancel !== undefined) {
      this.cancelled.delete(launch.run_id);
      this.log(`${launch.run_id}: not started (${cancel})`);
      // A run reaped while it was copied needs nothing; a stop asked meanwhile ends it as stopped.
      if (cancel !== GONE) await this.finish({ run_id: launch.run_id, exit: { code: null, signal: null, stopped_by: cancel }, log: "" });
      return false;
    }
    const tmp = path.join(this.cfg.tmpDir ?? path.join(this.cfg.root, ".runs"), launch.run_id);
    mkdirSync(tmp, { recursive: true, mode: 0o700 });
    const root = this.cfg.planiaRoot ?? PLANIA_ROOT;
    const fill = (text: string) => text.split(TMP_MARK).join(tmp).split(ROOT_MARK + "/").join(root + path.sep);
    for (const f of launch.files) {
      const target = path.resolve(tmp, f.path);
      if (!target.startsWith(tmp + path.sep)) continue;
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, f.base64 !== undefined ? Buffer.from(f.base64, "base64") : fill(f.content ?? ""), { mode: 0o600 });
      if (f.mode & 0o100) chmodSync(target, 0o700);
    }
    const args = launch.args.map(fill);
    const env = this.cfg.env ?? process.env;
    const command = this.cfg.command ? this.cfg.command(launch.command) : env.CLAUDE_CODE_BIN?.trim() || launch.command;
    const logDir = this.cfg.logDir ?? path.join(this.cfg.root, ".logs");
    const logPath = path.join(logDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${launch.agent}-${launch.run_id.slice(0, 8)}.jsonl`);
    mkdirSync(logDir, { recursive: true });
    const opts = { command, args, cwd: launch.cwd, env: childEnv(env, launch.env, launch.env_names ?? [], (this.cfg.toolDirs ?? runToolDirs)(env, launch.cwd)), logPath, timeoutMs: launch.timeout_ms, graceMs: GRACE_MS, kill: this.cfg.kill };
    const proc = this.cfg.spawn ? supervise({ ...opts, spawn: this.cfg.spawn }) : superviseDetached({ ...opts, runId: launch.run_id, spawnDetached: this.cfg.spawnDetached });
    const entry: Running = { launch, proc, logPath, tmp, done: Promise.resolve() };
    entry.done = proc.done.then(async (exit) => {
      const log = existsSync(logPath) ? readFileSync(logPath, "utf8").slice(-LOG_TAIL) : "";
      // Still live (and heartbeated) until the server has its end, so its lease does not run out while finish retries.
      await this.finish({ run_id: launch.run_id, exit: { code: exit.code, signal: exit.signal, timed_out: exit.timedOut, stopped_by: exit.stoppedBy }, log });
      this.live.delete(launch.run_id);
      rmSync(tmp, { recursive: true, force: true });
    });
    this.live.set(launch.run_id, entry);
    this.log(`${launch.run_id}: started ${launch.agent} on ${launch.project}${launch.task_key ? ` ${launch.task_key}` : ""}`);
    // The server moves it to running once it knows the process.
    await this.heartbeat().catch(() => undefined);
    return true;
  }

  /** Sends a run's end until the server answers 200 (a network error or a 5xx is retried; a 4xx is final). */
  private async finish(body: Record<string, unknown>): Promise<boolean> {
    let wait = this.cfg.retryMs ?? 1_000;
    for (let i = 1; i <= FINISH_TRIES; i += 1) {
      const res = await this.post("finish", body).catch((e: unknown) => ({ status: 0, data: { error: String(e) } as Record<string, unknown> }));
      if (res.status === 200) return true;
      this.log(`${String(body.run_id)}: finish ${res.status} ${String(res.data.error ?? "")}${i < FINISH_TRIES ? ", sent again" : ", given up"}`);
      if (res.status >= 400 && res.status < 500) return false;
      if (i < FINISH_TRIES) await new Promise((r) => setTimeout(r, wait));
      wait *= 2;
    }
    return false;
  }

  /** Leases (runs started and runs whose copy is being made), stops asked on the server, and runs it no longer counts as live. */
  async heartbeat(): Promise<void> {
    const live = [
      ...[...this.live.values()].map((r) => ({ run_id: r.launch.run_id, pid: r.proc.pid, log_path: r.logPath })),
      ...[...this.pending.keys()].filter((id) => !this.live.has(id)).map((run_id) => ({ run_id, pid: null })),
    ];
    const { status, data } = await this.post("heartbeat", { live });
    if (status === 401) {
      // The token was revoked: this worker may run nothing more. Its runs stop and it asks for no new ones.
      this.log("heartbeat: 401, token revoked: stopping every run");
      this.stopped = true;
      for (const r of this.live.values()) r.proc.stop("worker token revoked");
      for (const id of this.pending.keys()) this.cancelled.set(id, GONE);
      return;
    }
    if (status !== 200) {
      this.log(`heartbeat: ${status} ${String(data.error ?? "")}`);
      return;
    }
    const ask = (id: string, reason: string) => {
      const r = this.live.get(id);
      if (r) r.proc.stop(reason);
      else if (this.pending.has(id)) this.cancelled.set(id, reason);
    };
    for (const s of (data.stop ?? []) as { run_id: string; reason: string }[]) ask(s.run_id, s.reason);
    for (const id of (data.gone ?? []) as string[]) ask(id, GONE);
  }

  /** Heartbeats on their own timer, so a long copy or a slow admission never starves them; off once nothing is left. */
  private startBeat(): void {
    if (this.beat) return;
    this.beat = setInterval(() => {
      if (this.stopped && !this.live.size && !this.pending.size) {
        clearInterval(this.beat!);
        this.beat = null;
        return;
      }
      this.heartbeat().catch((e: unknown) => this.log(`heartbeat failed: ${String(e)}`));
    }, HEARTBEAT_MS);
    this.beat.unref?.();
  }

  /** Runs until stop(): admission every ADMIT_EVERY_MS, a heartbeat every HEARTBEAT_MS. */
  async run(): Promise<void> {
    this.startBeat();
    while (!this.stopped) {
      await this.admitOnce().catch((e: unknown) => this.log(`admit failed: ${String(e)}`));
      await new Promise((r) => setTimeout(r, ADMIT_EVERY_MS));
    }
  }

  /** Stops asking for work. Live runs keep going (they are detached) and keep their heartbeats until each has finished. */
  stop(): void {
    this.stopped = true;
  }

  async waitForAll(): Promise<void> {
    await Promise.all([...this.live.values()].map((r) => r.done));
    if (this.beat) {
      clearInterval(this.beat);
      this.beat = null;
    }
  }
}
