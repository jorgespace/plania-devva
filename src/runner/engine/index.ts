// PLA-I3-6: which engine runs a detached run. With PLANIA_MOTOR_DIR set and a motor answering there, El motor (the
// Rust supervisor in motor/) owns the run: its process tree, its container, its budgets, its trace. Otherwise, and
// whenever the motor cannot be reached, it is today's wrapper (wrapper.mjs through superviseDetached), unchanged.
//
// Both write the same files: the run's log and <log>.exit.json. So this side follows either the same way (follow() in
// ../process.ts), and a run found after a restart of this server is attached by reading its files again; only the
// stop differs (the motor stops its own runs).
import {
  attachDetached,
  defaultKill,
  exitPathOf,
  follow,
  isWrapperOf,
  superviseDetached,
  type DetachedSpawn,
  type KillFn,
  type Supervised,
  type SuperviseOptions,
} from "../process.js";
import { MotorClient, MotorError, type MotorRun } from "./client.js";

export { MotorClient, MotorError, motorDirOf, readMotorInfo, MOTOR_PROTOCOL } from "./client.js";
export type { MotorRun } from "./client.js";

export type Budget = { turns?: number; planTokens?: number };

export type StartRunOptions = SuperviseOptions & {
  runId: string;
  wrapperPath?: string;
  spawnDetached?: DetachedSpawn;
  pollMs?: number;
  /** The motor's state directory (PLANIA_MOTOR_DIR); null or undefined: the wrapper. */
  motorDir?: string | null;
  /** Limits the motor enforces besides time (the wrapper has none). */
  budget?: Budget;
  /** Keep the run's stdin open for sendToRun (claude --input-format stream-json). Motor only. */
  stdin?: boolean;
  /** Test seam. */
  client?: MotorClient;
  /** PLA-I3-7: a sealed run's container (src/runner/sealed.ts). Only the motor runs one: with a container the run never
   * falls back to the wrapper, and startRun throws a MotorError when no motor takes it. */
  container?: { image: string; name: string; workdir?: string; mounts?: string[]; network?: string };
};

/** Which engine a run went to, for the log line and the tests. */
export type Engine = "motor" | "wrapper";

// A run that the motor ended on its own (budget) still finishes from its exit file; a run whose motor died is ended by
// this side after the time limit and two grace periods, with the old signal chain.
const BACKSTOP_MS = 60_000;

function stopper(client: MotorClient, runId: string, pid: number | null, kill: KillFn) {
  return (reason: string) => {
    void client.stop(runId, reason).catch(() => {
      if (pid != null) kill(pid, "SIGKILL");
    });
  };
}

function followMotor(client: MotorClient, run: { runId: string; pid: number | null; logPath: string }, opts: { timeoutMs: number; graceMs: number; pollMs?: number; onStdout?: (chunk: string) => void; kill?: KillFn }): Supervised {
  const kill = opts.kill ?? defaultKill;
  return follow({
    pid: run.pid,
    logPath: run.logPath,
    exitPath: exitPathOf(run.logPath),
    timeoutMs: opts.timeoutMs > 0 ? opts.timeoutMs + 2 * opts.graceMs + BACKSTOP_MS : 0,
    graceMs: opts.graceMs,
    pollMs: opts.pollMs,
    onStdout: opts.onStdout,
    kill,
    stopVia: stopper(client, run.runId, run.pid, kill),
  });
}

function envObject(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") out[k] = v;
  return out;
}

/** Starts a detached run on the motor when one answers, else through the wrapper. */
export async function startRun(opts: StartRunOptions): Promise<Supervised & { engine: Engine }> {
  const client = opts.client ?? (opts.motorDir ? new MotorClient(opts.motorDir) : null);
  const sealed = !!opts.container;
  if (sealed && !(client && opts.logPath && (await client.available()))) throw new MotorError("MOTOR_ABSENT", "a sealed run needs El motor");
  if (client && opts.logPath && (sealed || (await client.available()))) {
    let run: MotorRun | null = null;
    try {
      run = await client.start({
        run_id: opts.runId,
        command: opts.command,
        args: opts.args,
        cwd: opts.cwd,
        env: envObject(opts.env),
        log_path: opts.logPath,
        grace_ms: opts.graceMs,
        budget: { time_ms: opts.timeoutMs > 0 ? opts.timeoutMs : undefined, turns: opts.budget?.turns, plan_tokens: opts.budget?.planTokens },
        stdin: opts.stdin ?? false,
        ...(opts.container ? { container: opts.container } : {}),
      });
    } catch (e) {
      // SPAWN_FAILED: the motor wrote the exit file, so following the files ends the run as the wrapper's would.
      // RUN_EXISTS: the motor already holds this run; follow it. Anything else (the motor went away between hello and
      // start): the wrapper takes the run.
      const code = e instanceof MotorError ? e.code : "";
      if (code === "RUN_EXISTS") run = await client.status(opts.runId).catch(() => null);
      else if (code !== "SPAWN_FAILED" && sealed) throw e;
      else if (code !== "SPAWN_FAILED") return Object.assign(superviseDetached(opts), { engine: "wrapper" as const });
    }
    const sup = followMotor(client, { runId: opts.runId, pid: run?.pid ?? null, logPath: opts.logPath }, opts);
    return Object.assign(sup, { engine: "motor" as const });
  }
  return Object.assign(superviseDetached(opts), { engine: "wrapper" as const });
}

/** Follows a run found after a restart: through the motor when it holds the run, else as a wrapper run. */
export async function attachRun(input: {
  runId: string;
  pid: number | null;
  logPath: string;
  timeoutMs: number;
  graceMs: number;
  pollMs?: number;
  onStdout?: (chunk: string) => void;
  kill?: KillFn;
  motorDir?: string | null;
  client?: MotorClient;
}): Promise<Supervised & { engine: Engine }> {
  const client = input.client ?? (input.motorDir ? new MotorClient(input.motorDir) : null);
  if (client) {
    const run = await client.status(input.runId).catch(() => null);
    if (run) return Object.assign(followMotor(client, { runId: input.runId, pid: run.pid, logPath: input.logPath }, input), { engine: "motor" as const });
  }
  return Object.assign(attachDetached(input), { engine: "wrapper" as const });
}

/** True when pid still runs this run: the motor holds it, or it is this run's wrapper (guards a reused pid). */
export async function runIsLive(pid: number, runId: string, motorDir?: string | null, client?: MotorClient): Promise<boolean> {
  const c = client ?? (motorDir ? new MotorClient(motorDir) : null);
  if (c) {
    const run = await c.status(runId).catch(() => null);
    if (run && run.state !== "exited") return true;
  }
  return isWrapperOf(pid, runId);
}

/** One stream-json line into a live run started with stdin (motor only). */
export async function sendToRun(motorDir: string, runId: string, line: string): Promise<void> {
  await new MotorClient(motorDir).send(runId, line);
}
