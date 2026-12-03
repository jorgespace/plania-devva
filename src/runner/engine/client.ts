// PLA-I3-6: the client of El motor (motor/, the Rust run supervisor). One request per connection over loopback TCP,
// newline-delimited JSON, the token from <dir>/motor.token. Where to connect comes from <dir>/motor.json, which the
// motor writes when it starts. Protocol: docs/adr/0009-el-motor-supervises-runs.md.
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";

/** The protocol this client speaks; a motor with another one is not used (Plania falls back to the wrapper). */
export const MOTOR_PROTOCOL = 1;

export type MotorRun = {
  run_id: string;
  pid: number;
  state: "running" | "stopping" | "exited";
  started_at: string;
  code: number | null;
  signal: string | null;
  stopped_by: string | null;
  turns: number;
  plan_tokens: number;
  log_path: string;
  container: string | null;
};

export type MotorReply = { id?: number; ok: boolean; error?: { code: string; message: string }; [k: string]: unknown };

export class MotorError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type MotorInfo = { port: number; pid: number; protocol: number; token: string };

/** Reads motor.json and motor.token; null when the motor never started there. */
export function readMotorInfo(dir: string): MotorInfo | null {
  try {
    const info = JSON.parse(readFileSync(path.join(dir, "motor.json"), "utf8")) as { port?: unknown; pid?: unknown; protocol?: unknown };
    const token = readFileSync(path.join(dir, "motor.token"), "utf8").trim();
    if (typeof info.port !== "number" || !token) return null;
    return { port: info.port, pid: typeof info.pid === "number" ? info.pid : 0, protocol: typeof info.protocol === "number" ? info.protocol : 0, token };
  } catch {
    return null;
  }
}

/** PLA-I3-6: off unless PLANIA_MOTOR_DIR names the motor's state directory. */
export function motorDirOf(env: NodeJS.ProcessEnv): string | null {
  const v = env.PLANIA_MOTOR_DIR?.trim();
  return v ? v : null;
}

export class MotorClient {
  private next = 1;
  constructor(
    readonly dir: string,
    private readonly timeoutMs = 5_000,
  ) {}

  /** Sends one request on a fresh connection; rejects with MotorError (the motor's code) or a connection error. */
  async request(op: string, fields: Record<string, unknown> = {}): Promise<MotorReply> {
    const info = readMotorInfo(this.dir);
    if (!info) throw new MotorError("MOTOR_ABSENT", `no motor in ${this.dir}`);
    const id = this.next++;
    const line = JSON.stringify({ ...fields, id, op, token: info.token }) + "\n";
    const reply = await new Promise<MotorReply>((resolve, reject) => {
      const sock = net.connect({ host: "127.0.0.1", port: info.port });
      let buf = "";
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new MotorError("MOTOR_TIMEOUT", `motor did not answer ${op}`));
      }, this.timeoutMs);
      sock.setEncoding("utf8");
      sock.on("connect", () => sock.write(line));
      sock.on("data", (chunk: string) => {
        buf += chunk;
        const cut = buf.indexOf("\n");
        if (cut < 0) return;
        clearTimeout(timer);
        sock.end();
        try {
          resolve(JSON.parse(buf.slice(0, cut)) as MotorReply);
        } catch {
          reject(new MotorError("MOTOR_BAD_REPLY", "motor reply is not JSON"));
        }
      });
      sock.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    if (!reply.ok) throw new MotorError(reply.error?.code ?? "MOTOR_ERROR", reply.error?.message ?? "motor error");
    return reply;
  }

  /** True when a motor answers on this protocol. Never throws. */
  async available(): Promise<boolean> {
    try {
      const r = await this.request("hello");
      return r.protocol === MOTOR_PROTOCOL;
    } catch {
      return false;
    }
  }

  async start(spec: {
    run_id: string;
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    log_path: string;
    grace_ms: number;
    budget?: { turns?: number; time_ms?: number; plan_tokens?: number };
    stdin?: boolean;
    container?: { image: string; name: string; workdir?: string; mounts?: string[]; network?: string };
  }): Promise<MotorRun> {
    return (await this.request("start", spec)).run as MotorRun;
  }

  async status(runId: string): Promise<MotorRun> {
    return (await this.request("status", { run_id: runId })).run as MotorRun;
  }

  async list(): Promise<MotorRun[]> {
    return (await this.request("list")).runs as MotorRun[];
  }

  async stop(runId: string, reason: string): Promise<MotorRun> {
    return (await this.request("stop", { run_id: runId, reason })).run as MotorRun;
  }

  /** One line into the run's stdin (a stream-json user message); the run must have started with stdin. */
  async send(runId: string, line: string): Promise<void> {
    await this.request("send", { run_id: runId, line });
  }

  async closeInput(runId: string): Promise<void> {
    await this.request("close_input", { run_id: runId });
  }
}
