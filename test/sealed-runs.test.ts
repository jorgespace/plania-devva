// PLA-I3-7 (Corridas selladas): runs inside a container through El motor, behind settings.sealed.
//   - the pure rules of src/runner/sealed.ts (who is sealed, the container, the paths, the environment);
//   - the QA lane end to end with its review sealed: a fake motor (a loopback server speaking the motor's protocol and
//     writing the run's files, as in test/motor-engine.test.ts) stands in for motor/, and the delivery goes the same way
//     it goes unsealed (test/i46-qa.test.ts);
//   - workers, the setting off, a container stopped from outside, and the sign-in value scanned for in every trace, log
//     and row this side writes;
//   - one real container check: a worker container cannot read the scenarios volume, a verifier container can. It uses
//     the local rust:1-slim-bookworm image (never pulled) and skips when Docker or that image is absent. Every docker
//     name starts with pla-i3-7- and is removed when the test ends.
// No real claude, no real motor, no product image: deploy/sealed/Dockerfile is not built here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const runner = await import("../src/runner/runner.js");
const qa = await import("../src/runner/qa.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");
const { resolveThread } = await import("../src/runner/threads.js");
const { worktreePathFor } = await import("../src/runner/worktree.js");
const sealed = await import("../src/runner/sealed.js");
const { DELIVERY_HOOK_SCRIPT } = await import("../src/lib/scan/delivery.js");
const HOOKS = path.dirname(DELIVERY_HOOK_SCRIPT);

type Db = ReturnType<typeof makeDb>["db"];
type Json = Record<string, any>;
let store: TestStore;
let db: Db;
let closeDb: () => Promise<void>;
const scratch = realpathSync.native(mkdtempSync(path.join(tmpdir(), "pla-i3-7-sealed-")));
const ROOT = path.join(scratch, "worktrees");
const REPO = path.join(scratch, "repo");
const A = { actor: { agent: "test-agent", session_id: "s-i3-7" } };
const SHA1 = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
// An invented sign-in: never a real credential. The scan looks for it everywhere this side writes.
const SIGN_IN = "sk-ant-oat01-pla-i3-7-invented-sign-in-value";

// ---- The pure rules

test("PLA-I3-7: who goes into a container — off by default; verifiers are the QA lane; all adds the work lane; never a question or a trial", () => {
  const run = (role: string, extra: Partial<{ consulta: boolean; trial: boolean }> = {}) => ({ role, consulta: false, trial: false, ...extra });
  assert.equal(sealed.sealedKindOf(undefined, run("qa")), null);
  assert.equal(sealed.sealedKindOf({}, run("qa")), null);
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "off" } }, run("qa")), null);
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "verifiers" } }, run("qa")), "verifier");
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "verifiers" } }, run("taller")), null);
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "all" } }, run("taller")), "worker");
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "all" } }, run("qa")), "verifier");
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "all" } }, run("taller", { consulta: true })), null);
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "all" } }, run("taller", { trial: true })), null);
  assert.equal(sealed.sealedKindOf({ sealed: { runs: "bogus" as never } }, run("qa")), null, "an odd stored value is off");
});

test("PLA-I3-7: settings.sealed is checked by set_project's parser", () => {
  assert.deepEqual(sealed.parseSealedSettings({ runs: "verifiers", image: "plania-run-tienda:1.2", scenarios_volume: "tienda-escenarios", network: "pla-net" }), { ok: true, settings: { runs: "verifiers", image: "plania-run-tienda:1.2", scenarios_volume: "tienda-escenarios", network: "pla-net" } });
  assert.equal(sealed.parseSealedSettings({ runs: "some" }).ok, false);
  assert.equal(sealed.parseSealedSettings({ image: "--privileged" }).ok, false);
  assert.equal(sealed.parseSealedSettings({ scenarios_volume: "/host/path" }).ok, false, "a volume name, never a host folder");
  assert.equal(sealed.parseSealedSettings({ mounts: ["/:/host"] }).ok, false, "no extra mounts");
  assert.equal(sealed.parseSealedSettings("verifiers").ok, false);
});

test("PLA-I3-7 check 2 (spec): a verifier mounts the scenarios read-only; a worker never does, and a worker spec naming them is refused", () => {
  const base = { slug: "tienda", settings: undefined, runId: "11111111-2222-4333-8444-555555555555", cwd: "/w/tienda/TND-1", runDir: "/tmp/run" };
  const v = sealed.sealedContainer({ ...base, kind: "verifier" });
  assert.deepEqual(v, { image: "plania-run-tienda:latest", name: "plania-run-11111111-2222-4333-8444-555555555555", workdir: "/work", mounts: ["/w/tienda/TND-1:/work", "/tmp/run:/plania/run:ro", "plania-scenarios-tienda:/scenarios:ro"] });
  const w = sealed.sealedContainer({ ...base, kind: "worker" });
  assert.deepEqual(w.mounts, ["/w/tienda/TND-1:/work", "/tmp/run:/plania/run:ro"]);
  assert.throws(() => sealed.assertWall("worker", { ...w, mounts: [...w.mounts, "plania-scenarios-tienda:/data:ro"] }, "plania-scenarios-tienda"), /scenarios/);
  assert.throws(() => sealed.assertWall("worker", { ...w, mounts: [...w.mounts, "other:/scenarios"] }, "plania-scenarios-tienda"), /scenarios/);
  assert.doesNotThrow(() => sealed.assertWall("verifier", v, "plania-scenarios-tienda"));
  // A repo moved into WSL2, reached from Windows by its \\wsl.localhost path, is mounted by its Linux path.
  assert.equal(sealed.dockerPath("\\\\wsl.localhost\\Ubuntu\\home\\dev\\tienda"), "/home/dev/tienda");
  assert.equal(sealed.dockerPath("\\\\wsl$\\Ubuntu\\home\\dev"), "/home/dev");
  assert.equal(sealed.dockerPath("C:\\Users\\dev\\tienda"), "C:\\Users\\dev\\tienda");
});

test("PLA-I3-7: inside the container the run folder is /plania/run, Plania is reached by the host's name, and the machine's own variables stay out", () => {
  const runDir = path.join(scratch, "tmp", "run-x");
  const args = ["-p", "hi", "--settings", path.join(runDir, "settings.json"), "--plugin-dir", path.join(runDir, "kit"), "--add-dir", path.join(runDir, "refs"), "--model", "sonnet"];
  assert.deepEqual(sealed.containerArgs(args, runDir), ["-p", "hi", "--settings", "/plania/run/settings.json", "--plugin-dir", "/plania/run/kit", "--add-dir", "/plania/run/refs", "--model", "sonnet"]);
  const json = JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: `node ${path.join(runDir, "hook", "check.mjs")}` }] }] }, other: "/elsewhere" });
  assert.equal(JSON.parse(sealed.containerJson(json, runDir)).hooks.PreToolUse[0].hooks[0].command, "node /plania/run/hook/check.mjs");
  // As the runner writes a hook: its paths JSON-quoted inside the command.
  const hooks = path.join(scratch, "plania", "scripts");
  const quoted = JSON.stringify({ command: `node ${JSON.stringify(path.join(hooks, "secret-delivery-hook.mjs"))} ${JSON.stringify(path.join(runDir, "secret-rules.json"))}`, other: "/elsewhere" });
  assert.deepEqual(JSON.parse(sealed.containerJson(quoted, runDir, hooks)), { command: 'node "/plania/hooks/secret-delivery-hook.mjs" "/plania/run/secret-rules.json"', other: "/elsewhere" });
  assert.equal(sealed.containerUrl("http://127.0.0.1:3737/mcp"), "http://host.docker.internal:3737/mcp");
  assert.equal(sealed.containerUrl("http://localhost:3738/mcp"), "http://host.docker.internal:3738/mcp");
  assert.equal(sealed.containerUrl("https://plania.example.com/mcp"), "https://plania.example.com/mcp");
  const env = sealed.containerEnv({ PATH: "/usr/bin", Path: "C:\\Windows", HOME: "/h", USERPROFILE: "C:\\Users\\x", XDG_CONFIG_HOME: "/h/.config", SSH_AUTH_SOCK: "/s", CLAUDE_CONFIG_DIR: "/h/.claude", CLAUDE_CODE_OAUTH_TOKEN: SIGN_IN, PLANIA_RUNNER_TOKEN: "pla_x", MCP_TOOL_TIMEOUT: "1", LANG: "es_MX.UTF-8" });
  assert.deepEqual(Object.keys(env).sort(), ["CLAUDE_CODE_OAUTH_TOKEN", "LANG", "MCP_TOOL_TIMEOUT", "PLANIA_RUNNER_TOKEN"]);
  assert.equal(sealed.hasSignIn({}), false);
  assert.equal(sealed.hasSignIn({ CLAUDE_CODE_OAUTH_TOKEN: " " }), false);
  assert.equal(sealed.hasSignIn({ CLAUDE_CODE_OAUTH_TOKEN: SIGN_IN }), true);
  assert.equal(sealed.hasSignIn({ CLAUDE_CODE_USE_BEDROCK: "1" }), true);
  assert.deepEqual(sealed.withClaudeSandbox({ permissions: { deny: ["Edit"] } }), { permissions: { deny: ["Edit"] }, sandbox: { enabled: true } });
  assert.equal(sealed.sealedStopOf({ stoppedBy: "container" }), "container");
  assert.equal(sealed.sealedStopOf({ stoppedBy: "budget:turns" }), null);
  assert.equal(sealed.sealedStopOf({ stoppedBy: null }), null);
});

// ---- A fake motor

type Req = Record<string, any> & { op: string; token: string; run_id?: string };
type FakeRun = { runId: string; logPath: string; state: "running" | "exited"; stoppedBy: string | null };
type Script = (run: FakeRun, req: Req) => void;
let script: Script = () => undefined;
const motorDir = path.join(scratch, "motor");
const motorRequests: Req[] = [];
const motorToken = "m".repeat(64);
const motorRuns = new Map<string, FakeRun>();
const endRun = (r: FakeRun, exit: Record<string, unknown>) => {
  r.state = "exited";
  writeFileSync(`${r.logPath}.exit.json`, JSON.stringify({ run_id: r.runId, by: "motor", ended_at: new Date().toISOString(), ...exit }));
};
const motorServer = net.createServer((sock) => {
  let buf = "";
  sock.setEncoding("utf8");
  sock.on("data", (chunk: string) => {
    buf += chunk;
    let cut: number;
    while ((cut = buf.indexOf("\n")) >= 0) {
      const req = JSON.parse(buf.slice(0, cut)) as Req;
      buf = buf.slice(cut + 1);
      motorRequests.push(req);
      const reply = (body: Record<string, unknown>) => sock.write(JSON.stringify({ id: req.id, ...body }) + "\n");
      if (req.token !== motorToken) {
        reply({ ok: false, error: { code: "UNAUTHORIZED", message: "bad token" } });
        continue;
      }
      const run = req.run_id ? motorRuns.get(req.run_id) : undefined;
      const view = (r: FakeRun) => ({ run_id: r.runId, pid: process.pid, state: r.state, stopped_by: r.stoppedBy, log_path: r.logPath, turns: 0, plan_tokens: 0, code: null, signal: null, started_at: "", container: req.container?.name ?? null });
      if (req.op === "hello") reply({ ok: true, protocol: 1, version: "fake", pid: process.pid, runs: motorRuns.size });
      else if (req.op === "start") {
        const r: FakeRun = { runId: req.run_id!, logPath: req.log_path, state: "running", stoppedBy: null };
        motorRuns.set(r.runId, r);
        mkdirSync(path.dirname(r.logPath), { recursive: true });
        writeFileSync(r.logPath, "");
        script(r, req);
        reply({ ok: true, run: view(r) });
      } else if (req.op === "status") reply(run ? { ok: true, run: view(run) } : { ok: false, error: { code: "RUN_NOT_FOUND", message: "no run" } });
      else if (req.op === "stop" && run) {
        run.stoppedBy = req.reason;
        reply({ ok: true, run: { ...view(run), state: "stopping" } });
        setTimeout(() => endRun(run, { code: null, signal: "SIGINT", stopped_by: run.stoppedBy }), 20);
      } else reply({ ok: false, error: { code: "UNKNOWN_OP", message: req.op } });
    }
  });
});
const starts = () => motorRequests.filter((r) => r.op === "start");
// claude's stream as the fake engine prints it: init, one turn, then the result carrying `text`.
const streamOf = (text: string) =>
  [
    { type: "system", subtype: "init", session_id: "sess-sealed" },
    { type: "assistant", message: { id: "msg_1", role: "assistant", content: [{ type: "text", text: "Revisando." }], usage: { input_tokens: 10, output_tokens: 20 } } },
    { type: "result", subtype: "success", is_error: false, num_turns: 3, session_id: "sess-sealed", result: text, modelUsage: { "claude-sonnet-5-5": { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n") + "\n";
const finishes = (text: string): Script => (run) => {
  setTimeout(() => appendFileSync(run.logPath, streamOf(text)), 10);
  setTimeout(() => endRun(run, { code: 0, signal: null, stopped_by: null }), 60);
};

// ---- The QA lane's fakes (as in test/i46-qa.test.ts)

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
  finish(text = "OK"): void {
    this.stdout.write(streamOf(text).split("\n").at(-2)! + "\n");
    this.stdout.end();
    setImmediate(() => this.emit("exit", 0, null));
  }
}
const repo = { head: SHA1, branch: "jl/zig-01", calls: [] as string[][] };
const git = async (args: string[], _cwd: string) => {
  repo.calls.push(args);
  if (args[0] === "worktree" && args[1] === "add") {
    const target = args.find((a) => a.startsWith(ROOT));
    if (target) mkdirSync(target, { recursive: true });
  }
  if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: `${repo.branch}\n`, stderr: "" };
  if (args[0] === "rev-parse" && args[1] === "HEAD") return { code: 0, stdout: `${repo.head}\n`, stderr: "" };
  if (args[0] === "diff" && args[1] === "--shortstat") return { code: 0, stdout: " 2 files changed, 10 insertions(+), 3 deletions(-)\n", stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
const exec = async (_command: string, _opts: { cwd: string }) => ({ code: 0, stdout: "ℹ tests 14\nℹ pass 14\nℹ fail 0\n", stderr: "" });
const startApp = async () => ({ ok: true, error: null, stop: async () => undefined });
const capture = async (_db: Db, input: { project: string; task_key?: string; commit?: string; base_url?: string }) => ({
  run_id: "11111111-1111-4111-8111-111111111111",
  project: input.project,
  task_key: input.task_key ?? null,
  commit: input.commit ?? null,
  branch: null,
  base_url: input.base_url ?? "",
  ok: 1,
  failed: 0,
  stills: [{ page: "inicio", viewport: "desktop" as const, status: "ok" as const, id: "22222222-2222-4222-8222-222222222222" }],
});

const baseEnv = (): NodeJS.ProcessEnv => ({ HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude", CLAUDE_CODE_OAUTH_TOKEN: SIGN_IN });
// mode motor: detached through the fake motor. mode pipe: the injected child, the way every other runner test runs.
function runnerDeps(mode: "motor" | "pipe" | "no-motor", env: NodeJS.ProcessEnv = baseEnv()) {
  const spawned: { command: string; args: string[]; env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
  let pid = 71_000;
  const deps: Json = {
    env: mode === "motor" ? { ...env, PLANIA_MOTOR_DIR: motorDir } : env,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: ROOT,
    graceMs: 10,
    pollMs: 20,
    liveFlushMs: 0,
    footprints: false,
    git,
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
  };
  if (mode === "pipe") {
    deps.spawn = (command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      const child = new FakeChild(++pid);
      spawned.push({ command, args, env: options.env, child });
      return child;
    };
  } else {
    deps.detached = true;
    // Never reached on the sealed path; a wrapper start here would be a test failure.
    deps.spawnDetached = () => {
      throw new Error("the wrapper must not start");
    };
  }
  return { deps, spawned };
}
let rd = runnerDeps("motor");
const qaDeps = () => ({ exec, git, env: rd.deps.env, worktreeRoot: ROOT, startApp, capture, freePort: async () => 4455, runner: rd.deps as never, publicUrl: "http://127.0.0.1:3737" }) as never;

const pid = (slug: string) => store.projectId(slug);
const lane = async (key: string) => (await store.find("qaLanes", { taskKey: key }, { orderBy: [{ column: "createdAt" }] })).at(-1)!;
const taskOf = async (key: string) => (await store.get("tasks", { projectId: await pid("zigzag"), key }))!;
const runs = async () => {
  const slugs = new Map((await store.find("agents")).map((a) => [a.id, a.slug]));
  return (await store.find("agentRuns", {}, { orderBy: [{ column: "queuedAt" }] })).filter((r) => slugs.has(r.agentId)).map((r) => ({ slug: slugs.get(r.agentId)!, status: r.status, task_key: r.taskKey, summary: r.summary }));
};
const report = (marks: ("pass" | "fail")[]) =>
  `Revisé el cambio.\n\`\`\`qa-report\n${JSON.stringify({ review: { verdict: "pass", notes: "Hace lo que pide el ticket." }, checklist: marks.map((mark, i) => ({ n: i + 1, mark, note: `revisado ${i + 1}` })) })}\n\`\`\``;
async function sealedSetting(value: Json | null) {
  await store.fix(async (uow) => {
    const p = (await uow.get("projects", { slug: "zigzag" }))!;
    const { sealed: _old, ...rest } = p.settings ?? {};
    await uow.update("projects", { id: p.id }, { settings: (value ? { ...rest, sealed: value } : rest) as typeof p.settings });
  });
}
async function newTicket(title: string, status = "Ready"): Promise<string> {
  const out = (await writes.createTask(db, { project: "zigzag", title, scope: "Formulario de registro con correo.", checks: ["El formulario guarda el correo"], work_type: "code", status } as never, A)) as Json;
  return out.key;
}
async function deliver(key: string, head: string, prNumber: number) {
  const url = `https://github.com/jorg3l3on/zigzag/pull/${prNumber}`;
  const t = await taskOf(key);
  const projectId = await pid("zigzag");
  const { thread } = await resolveThread(db, "zigzag");
  await store.fix(async (uow) => {
    await uow.update("tasks", { id: t.id }, { status: "In review", statusChangedAt: uow.now, prUrl: url, branch: `jl/${key.toLowerCase()}` });
    await uow.update("checks", { taskId: t.id }, { done: true, doneAt: uow.now });
    await uow.insert("pullRequests", { projectId, repo: "jorg3l3on/zigzag", number: prNumber, url, taskId: t.id, state: "open", headSha: head, headBranch: `jl/${key.toLowerCase()}`, baseBranch: "sandbox", ciState: "none" });
    await uow.insert("threadMessages", { threadId: thread.id, authorAgent: "taller-zz", authorRole: "taller", body: `Listo ${key}: PR #${prNumber}`, links: [{ kind: "ticket", ref: key, title: `Paso ${key}` }, { kind: "pr", ref: url, title: `PR #${prNumber}` }] });
  });
  repo.head = head;
  repo.branch = `jl/${key.toLowerCase()}`;
  mkdirSync(worktreePathFor(ROOT, "zigzag", key), { recursive: true });
}
async function tick() {
  const out = await qa.sweepQa(db, new Date(), qaDeps());
  await qa.waitForQa();
  return out;
}

// Every file this side wrote under the scratch folder (logs, run folders) and every row that names a run.
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}
async function assertSignInNowhere(where: string) {
  for (const f of [...filesUnder(path.join(scratch, "logs")), ...filesUnder(path.join(scratch, "tmp"))]) assert.ok(!readFileSync(f, "utf8").includes(SIGN_IN), `${where}: ${f} holds the sign-in value`);
  for (const table of ["agentRuns", "heartbeatRuns", "events", "qaLanes", "results"] as const) {
    const rows = JSON.stringify(await store.find(table));
    assert.ok(!rows.includes(SIGN_IN), `${where}: a ${table} row holds the sign-in value`);
  }
}

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(REPO, { recursive: true });
  mkdirSync(motorDir, { recursive: true });
  await new Promise<void>((r) => motorServer.listen(0, "127.0.0.1", r));
  writeFileSync(path.join(motorDir, "motor.json"), JSON.stringify({ port: (motorServer.address() as net.AddressInfo).port, pid: process.pid, protocol: 1, version: "fake" }));
  writeFileSync(path.join(motorDir, "motor.token"), motorToken);
  const actor = { agent: "test", session_id: "s" };
  const micasa = await pid("micasa");
  const z = await pid("zigzag");
  await store.fix(async (uow) => {
    for (const title of ["Prompt: Taller", "Prompt: QA"]) await uow.insert("docs", { projectId: micasa, title, markdown: `# ${title}\nNever main.`, actor });
    await uow.insert("agents", { slug: "taller-zz", name: "Taller", role: "engineer", kind: "coder", adapter: "claude_code", projectId: z, roleTemplate: "taller" });
    await uow.insert("agents", { slug: "qa-zz", name: "QA Zigzag", role: "qa", kind: "bot", adapter: "claude_code", projectId: z, roleTemplate: "qa" });
  });
  const p = await findProject(db, "zigzag");
  await setProject(db, { project: "zigzag", version: p.version, settings: { qa: { verify: [{ name: "test", command: "pnpm test" }] }, capture: { start_command: "pnpm dev --port {port}", port: 3000, pages: [{ key: "inicio", path: "/", label: "Inicio" }] } } } as never, A);
  await store.fix(async (uow) => {
    const zz = (await uow.get("projects", { slug: "zigzag" }))!;
    await uow.update("projects", { id: zz.id }, { settings: { ...zz.settings, local: { repo_path: REPO } } });
  });
});

beforeEach(async () => {
  await qa.waitForQa();
  await runner.waitForAllRuns();
  runner.resetRunnerForTests();
  rd = runnerDeps("motor");
  script = () => undefined;
  motorRequests.length = 0;
  await sealedSetting(null);
  await store.fix(async (uow) => {
    await uow.update("runnerSettings", {}, { companyPaused: false, maxConcurrent: 2, cooldownMinutes: 0, planGuardPct: 70 });
    await uow.update("projects", { slug: "zigzag" }, { runsPaused: false });
    await uow.delete("planReadings", {});
    await uow.insert("planReadings", { at: uow.now, source: "stream", status: "allowed", fiveHourPct: 10, fiveHourResetsAt: new Date(uow.now.getTime() + 3 * 3_600_000) });
    await uow.delete("agentRuns", {});
    await uow.delete("agentSessions", {});
    await uow.update("qaLanes", { status: ["queued", "checking", "reviewing"] }, { status: "error", hold: "closed between tests", endedAt: uow.now });
  });
});

after(async () => {
  await qa.waitForQa();
  await runner.waitForAllRuns();
  await new Promise<void>((r) => motorServer.close(() => r()));
  await closeDb?.();
  await store?.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- check 1 and 3: the QA lane with its review sealed

test("PLA-I3-7 check 1 + 3: a verifier run executes in a container, the delivery goes the same way, and the sign-in is in no trace or log", async () => {
  await sealedSetting({ runs: "verifiers" });
  const key = await newTicket("Formulario de registro");
  await qa.setPoChecks(db, { project: "zigzag", key, items: ["El correo se guarda", "Muestra el error si falta el correo"] }, A.actor);
  await deliver(key, SHA1, 21);
  let seenFiles: { settings: Json; mcp: Json } | null = null;
  script = (run, req) => {
    // What the run folder holds when the container starts (the motor mounts it read-only at /plania/run).
    const tmpRun = path.join(scratch, "tmp", run.runId);
    seenFiles = { settings: JSON.parse(readFileSync(path.join(tmpRun, "settings.json"), "utf8")), mcp: JSON.parse(readFileSync(path.join(tmpRun, "mcp.json"), "utf8")) };
    assert.ok(req.container);
    finishes(report(["pass", "pass"]))(run, req);
  };
  const logs: string[] = [];
  const keep = { log: console.log, warn: console.warn, error: console.error };
  for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  try {
    const first = await tick();
    assert.deepEqual([first.opened, first.started], [1, 1]);
    await tick();
    assert.deepEqual((await runs()).map((r) => [r.slug, r.status]), [["qa-zz", "queued"]]);
    await runner.drainQueue(db, new Date(), rd.deps as never);
    await runner.waitForAllRuns();
    const done = await tick();
    assert.equal(done.concluded, 1);
  } finally {
    Object.assign(console, keep);
  }

  // The review went to the motor, in a container, as a verifier.
  const start = starts().at(-1)!;
  const qaRun = (await store.find("agentRuns", { taskKey: key })).find((r) => r.role === "qa")!;
  assert.equal(start.run_id, qaRun.id);
  assert.deepEqual(start.container, {
    image: "plania-run-zigzag:latest",
    name: `plania-run-${qaRun.id}`,
    workdir: "/work",
    mounts: [`${worktreePathFor(ROOT, "zigzag", key)}:/work`, `${path.join(scratch, "tmp", qaRun.id)}:/plania/run:ro`, `${HOOKS}:/plania/hooks:ro`, "plania-scenarios-zigzag:/scenarios:ro"],
  });
  assert.equal(start.command, "claude", "the image's claude, not the machine's");
  const args = start.args as string[];
  assert.equal(args[args.indexOf("--settings") + 1], "/plania/run/settings.json");
  assert.equal(args[args.indexOf("--mcp-config") + 1], "/plania/run/mcp.json");
  assert.equal(args.includes("--resume"), false);
  assert.equal((start.env as Json).CLAUDE_CODE_OAUTH_TOKEN, SIGN_IN, "the sign-in goes to the motor in the run's environment, the only place it travels");
  for (const k of ["PATH", "HOME", "CLAUDE_CODE_BIN", "DATABASE_URL", "MCP_BEARER_TOKEN"]) assert.equal((start.env as Json)[k], undefined, k);
  assert.ok(!JSON.stringify({ ...start, env: undefined, token: undefined }).includes(SIGN_IN), "the sign-in is in no field of the start but its environment");
  // Inside: Claude Code's own sandbox on, the QA deny rules kept as policy, Plania reached by the host's name.
  assert.deepEqual(seenFiles!.settings.sandbox, { enabled: true });
  for (const rule of ["Edit", "Write", "Bash(git commit*)", "Bash(git push*)"]) assert.ok(seenFiles!.settings.permissions.deny.includes(rule), rule);
  assert.match(seenFiles!.mcp.mcpServers.plania.url, /^http:\/\/host\.docker\.internal:/);
  const ev = (await store.find("events", { type: "run.sealed" })).find((e) => (e.payload as Json).run_id === qaRun.id)!;
  assert.deepEqual(ev.payload, { run_id: qaRun.id, kind: "verifier", container: `plania-run-${qaRun.id}`, image: "plania-run-zigzag:latest" });

  // The delivery flow, unchanged: the run ends ok, the lane passes with its marks, the ticket stays In review for the owner.
  assert.equal(qaRun.status, "ok");
  assert.match(qaRun.summary, /^ok: success, 3 turns/);
  const l = await lane(key);
  assert.equal(l.status, "pass");
  assert.deepEqual(l.marks.map((m: Json) => m.mark), ["pass", "pass"]);
  assert.equal(l.headAfter, SHA1);
  assert.equal((await taskOf(key)).status, "In review");
  assert.equal(repo.calls.some((a) => ["commit", "push", "reset", "checkout"].includes(a[0]!)), false);

  // check 3: the sign-in value is in no log, trace, exit file, run folder, row or console line.
  await assertSignInNowhere("verifier run");
  assert.ok(!logs.join("\n").includes(SIGN_IN), "no console line holds it");
});

test("PLA-I3-7 check 1 (contrast): the same delivery unsealed reaches the same end, through the injected child", async () => {
  rd = runnerDeps("pipe");
  const key = await newTicket("Formulario sin sellar");
  await qa.setPoChecks(db, { project: "zigzag", key, items: ["El correo se guarda", "Muestra el error si falta el correo"] }, A.actor);
  await deliver(key, SHA1, 22);
  await tick();
  await tick();
  await runner.drainQueue(db, new Date(), rd.deps as never);
  assert.equal(rd.spawned.length, 1);
  assert.equal(starts().length, 0, "no motor");
  rd.spawned[0]!.child.finish(report(["pass", "pass"]));
  await runner.waitForAllRuns();
  assert.equal((await tick()).concluded, 1);
  const qaRun = (await store.find("agentRuns", { taskKey: key })).find((r) => r.role === "qa")!;
  assert.equal(qaRun.status, "ok");
  assert.match(qaRun.summary, /^ok: success, 3 turns/);
  const l = await lane(key);
  assert.equal(l.status, "pass");
  assert.deepEqual(l.marks.map((m: Json) => m.mark), ["pass", "pass"]);
  assert.equal((await taskOf(key)).status, "In review");
});

// ---- workers

const wake = (slug: string, deps: unknown, taskKey: string) => wakeAgent(db, { agent: slug, taskKey, now: new Date(), trigger: "owner" }, { runner: deps as never });

test("PLA-I3-7: with verifiers only, a worker runs as before; with all, it goes into a container without the scenarios", async () => {
  await sealedSetting({ runs: "verifiers" });
  script = finishes("OK");
  const a = await newTicket("Paso de trabajo A");
  const ra = await wake("taller-zz", rd.deps, a);
  assert.equal(ra.reason, "ok");
  await runner.waitForAllRuns();
  assert.equal(starts().at(-1)!.container, undefined, "a worker under verifiers: no container");
  assert.equal(starts().at(-1)!.command, "/fake/bin/claude");

  await sealedSetting({ runs: "all", image: "plania-run-zigzag:7", network: "pla-zz" });
  let workerSettings = "";
  script = (run, req) => {
    workerSettings = readFileSync(path.join(scratch, "tmp", run.runId, "settings.json"), "utf8");
    finishes("OK")(run, req);
  };
  const b = await newTicket("Paso de trabajo B");
  assert.equal((await wake("taller-zz", rd.deps, b)).reason, "ok");
  await runner.waitForAllRuns();
  const start = starts().at(-1)!;
  const run = (await store.find("agentRuns", { taskKey: b }))[0]!;
  assert.equal(run.status, "ok");
  assert.deepEqual(start.container.mounts, [`${worktreePathFor(ROOT, "zigzag", b)}:/work`, `${path.join(scratch, "tmp", run.id)}:/plania/run:ro`, `${HOOKS}:/plania/hooks:ro`]);
  // The builder's secret check before a push runs inside, from the mounted hook scripts, on its data file in the run folder.
  const pre = (JSON.parse(workerSettings).hooks.PreToolUse as { hooks: { command: string }[] }[]).flatMap((h) => h.hooks.map((x) => x.command));
  assert.ok(pre.includes('node "/plania/hooks/secret-delivery-hook.mjs" "/plania/run/secret-rules.json"'), pre.join("\n"));
  assert.ok(!workerSettings.includes(scratch) && !workerSettings.includes(HOOKS), "no machine path left in the settings");
  assert.equal(start.container.image, "plania-run-zigzag:7");
  assert.equal(start.container.network, "pla-zz");
  assert.ok(!start.container.mounts.some((m: string) => m.includes("scenarios")), "a worker never mounts the scenarios");
  const ev = (await store.find("events", { type: "run.sealed" })).find((e) => (e.payload as Json).run_id === run.id)!;
  assert.equal((ev.payload as Json).kind, "worker");
  await assertSignInNowhere("worker run");
});

test("PLA-I3-7: a sealed run never starts unsealed — no motor, or no sign-in for the container, and it fails before any process", async () => {
  await sealedSetting({ runs: "all" });
  const noMotor = runnerDeps("no-motor");
  const a = await newTicket("Sin motor");
  await wake("taller-zz", noMotor.deps, a);
  await runner.waitForAllRuns();
  assert.match((await store.find("agentRuns", { taskKey: a }))[0]!.summary, /^fail: sealed run needs El motor/);
  assert.equal(starts().length, 0);

  const { CLAUDE_CODE_OAUTH_TOKEN: _drop, ...noSignIn } = baseEnv();
  const signedOut = runnerDeps("motor", noSignIn);
  const b = await newTicket("Sin sesión");
  await wake("taller-zz", signedOut.deps, b);
  await runner.waitForAllRuns();
  assert.match((await store.find("agentRuns", { taskKey: b }))[0]!.summary, /^fail: sealed run has no sign-in/);
  assert.equal(starts().length, 0, "nothing reached the motor");
  assert.equal(existsSync(path.join(scratch, "tmp", (await store.find("agentRuns", { taskKey: b }))[0]!.id)), false, "its run folder is gone");
});

// ---- check 4: the setting off

test("PLA-I3-7 check 4: with the setting off, runs behave as before — same command, arguments and environment; no container on the motor either", async () => {
  // Unset and explicitly off give the same run, through the injected child (the default path every runner test uses).
  const seen: { command: string; args: string[]; env: NodeJS.ProcessEnv; settings: Json; mcp: Json }[] = [];
  for (const value of [null, { runs: "off" }]) {
    await sealedSetting(value);
    const r = runnerDeps("pipe");
    const key = await newTicket("Apagado");
    assert.equal((await wake("taller-zz", r.deps, key)).reason, "ok");
    const s = r.spawned[0]!;
    const norm = (a: string) => a.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<run>").replace(/zig-\d+/gi, "<key>").replace(/run-[0-9a-f]{16}/g, "run-<id>");
    const read = (flag: string) => JSON.parse(norm(readFileSync(s.args[s.args.indexOf(flag) + 1]!, "utf8")));
    seen.push({ command: s.command, args: s.args.map(norm), env: JSON.parse(norm(JSON.stringify({ ...s.env, PLANIA_RUNNER_TOKEN: "<token>" }))), settings: read("--settings"), mcp: read("--mcp-config") });
    s.child.finish("OK");
    await runner.waitForAllRuns();
    assert.equal((await store.find("agentRuns", { taskKey: key }))[0]!.status, "ok");
  }
  const [unset, off] = seen;
  assert.equal(unset!.command, "/fake/bin/claude");
  assert.deepEqual(off, unset);
  assert.equal(unset!.settings.sandbox, undefined, "no sandbox switch added");
  assert.doesNotMatch(JSON.stringify(unset!.mcp), /host\.docker\.internal/);
  assert.equal(unset!.env.PATH, "/usr/bin:/bin", "the machine's PATH, as before");
  assert.equal((await store.find("events", { type: "run.sealed" })).length > 0, true, "only the earlier sealed tests wrote run.sealed");

  // Off, with the motor configured: the motor takes the run as on plania2, with no container.
  await sealedSetting({ runs: "off" });
  script = finishes("OK");
  const key = await newTicket("Apagado con motor");
  const before = (await store.find("events", { type: "run.sealed" })).length;
  await wake("taller-zz", rd.deps, key);
  await runner.waitForAllRuns();
  const start = starts().at(-1)!;
  assert.equal(start.container, undefined);
  assert.equal(start.command, "/fake/bin/claude");
  assert.equal((start.env as Json).PATH, "/usr/bin:/bin");
  assert.equal((await store.find("events", { type: "run.sealed" })).length, before, "no run.sealed event");
});

// ---- check 5: a container stopped from outside

test("PLA-I3-7 check 5: a container stopped from outside ends the run as stopped, not failed", async () => {
  await sealedSetting({ runs: "all" });
  // The motor's exit file after `docker stop`: the client's 143 and stopped_by "container" (motor/src/container.rs).
  script = (run) => {
    setTimeout(() => appendFileSync(run.logPath, `${JSON.stringify({ type: "system", subtype: "init", session_id: "s" })}\n`), 10);
    setTimeout(() => endRun(run, { code: 143, signal: null, stopped_by: "container" }), 60);
  };
  const key = await newTicket("Contenedor detenido");
  await wake("taller-zz", rd.deps, key);
  await runner.waitForAllRuns();
  const run = (await store.find("agentRuns", { taskKey: key }))[0]!;
  assert.equal(run.status, "stopped");
  assert.equal(run.summary, "stopped: container (no result)");

  // The same end with no stop reason (a crash) is still a failure.
  script = (run) => setTimeout(() => endRun(run, { code: 143, signal: null, stopped_by: null }), 30);
  const other = await newTicket("Contenedor caído");
  await wake("taller-zz", rd.deps, other);
  await runner.waitForAllRuns();
  const crashed = (await store.find("agentRuns", { taskKey: other }))[0]!;
  assert.equal(crashed.status, "fail");
  assert.equal(crashed.summary, "fail: no result");
});

// ---- check 2: a real container

const IMAGE = "rust:1-slim-bookworm";
const docker = (args: string[]) => spawnSync("docker", args, { encoding: "utf8", windowsHide: true, timeout: 120_000 });
const dockerReady = (() => {
  const v = docker(["version", "--format", "{{.Server.Version}}"]);
  if (v.status !== 0) return "Docker is not running";
  if (docker(["image", "inspect", IMAGE, "--format", "{{.Id}}"]).status !== 0) return `${IMAGE} is not on this machine (never pulled by a test)`;
  return null;
})();

test("PLA-I3-7 check 2: a worker container cannot read the scenarios volume; a verifier container reads it, read-only", { skip: dockerReady ?? false }, () => {
  const tag = `pla-i3-7-${process.pid}`;
  const volume = `${tag}-scenarios`;
  const cwd = path.join(scratch, "real", "work");
  const runDir = path.join(scratch, "real", "run");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(runDir, { recursive: true });
  writeFileSync(path.join(cwd, "app.txt"), "the product\n");
  const settings = { runs: "all" as const, image: IMAGE, scenarios_volume: volume };
  const runArgs = (spec: import("../src/runner/sealed.js").ContainerSpec, name: string, script: string) => ["run", "--rm", "--init", "--name", name, "--network", "none", "-w", spec.workdir, ...spec.mounts.flatMap((m) => ["-v", m]), spec.image, "sh", "-c", script];
  try {
    assert.equal(docker(["volume", "create", volume]).status, 0);
    // The owner's scenarios, written into the volume.
    const seed = docker(["run", "--rm", "--name", `${tag}-seed`, "--network", "none", "-v", `${volume}:/scenarios`, IMAGE, "sh", "-c", "echo 'escenario oculto: el correo vacío' > /scenarios/caso-1.txt"]);
    assert.equal(seed.status, 0, seed.stderr);

    const worker = sealed.sealedContainer({ kind: "worker", slug: "zigzag", settings, runId: "w", cwd, runDir });
    const w = docker(runArgs(worker, `${tag}-worker`, "cat /work/app.txt && cat /scenarios/caso-1.txt"));
    assert.notEqual(w.status, 0, "the worker read the scenarios");
    assert.match(w.stdout, /the product/, "the worker sees its own worktree");
    assert.match(w.stderr, /No such file or directory/);
    assert.doesNotMatch(w.stdout, /escenario oculto/);
    // Nor can it list them anywhere it can reach.
    const look = docker(runArgs(worker, `${tag}-worker-look`, "grep -rs 'escenario oculto' / --exclude-dir=proc --exclude-dir=sys 2>/dev/null; echo done"));
    assert.equal(look.status, 0, look.stderr);
    assert.doesNotMatch(look.stdout, /escenario oculto/);

    const verifier = sealed.sealedContainer({ kind: "verifier", slug: "zigzag", settings, runId: "v", cwd, runDir });
    const v = docker(runArgs(verifier, `${tag}-verifier`, "cat /scenarios/caso-1.txt"));
    assert.equal(v.status, 0, v.stderr);
    assert.match(v.stdout, /escenario oculto/);
    const write = docker(runArgs(verifier, `${tag}-verifier-write`, "echo x > /scenarios/nuevo.txt"));
    assert.notEqual(write.status, 0, "the verifier cannot change the scenarios");
    assert.match(write.stderr, /Read-only file system/);
  } finally {
    for (const n of ["seed", "worker", "worker-look", "verifier", "verifier-write"]) docker(["rm", "-f", `${tag}-${n}`]);
    docker(["volume", "rm", "-f", volume]);
  }
  assert.equal(docker(["ps", "-a", "--filter", `name=${tag}`, "--format", "{{.Names}}"]).stdout.trim(), "", "no container left");
  assert.equal(docker(["volume", "ls", "--filter", `name=${tag}`, "--format", "{{.Name}}"]).stdout.trim(), "", "no volume left");
});

test("PLA-I3-7: the engine never hands a run with a container to the wrapper", async () => {
  const { startRun } = await import("../src/runner/engine/index.js");
  const calls: string[] = [];
  const empty = path.join(scratch, "no-motor-here");
  mkdirSync(empty, { recursive: true });
  const logPath = path.join(scratch, "logs", "engine-sealed.log");
  const base = { command: "claude", args: ["-p", "x"], cwd: scratch, env: {}, logPath, timeoutMs: 1000, graceMs: 10, pollMs: 20, runId: "run-engine-sealed", spawnDetached: (c: string) => (calls.push(c), {}) };
  const container = { image: "plania-run-zigzag:latest", name: "plania-run-engine", workdir: "/work", mounts: [] };
  await assert.rejects(startRun({ ...base, motorDir: null, container }), /sealed run needs El motor/);
  await assert.rejects(startRun({ ...base, motorDir: empty, container }), /sealed run needs El motor/);
  assert.deepEqual(calls, [], "the wrapper never started");
});
