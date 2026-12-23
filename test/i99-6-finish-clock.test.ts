// PLA-I99-6: finish is the one full run of the project's checks, and the time it takes is Plania's, not the run's.
// 1. The run's time limit does not count the minutes the run waited inside finish while the list ran: with a 45-minute
//    limit and a five-minute list that starts at minute 44, the run is stopped at minute 50, not 45 (mocked clock).
// 2. finish opens that clock for the run that called it, around the whole list, and tells its caller it is still
//    working (a slow injected list).
// 3. Over MCP, a finish whose list outlasts the client's timeout is not dropped: its progress keeps the call alive.
//    The same call with no progress asked for times out, so the test would notice the progress going missing.
// Every process is fake (the run's child, the checks); throwaway DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, mock, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { supervise } = await import("../src/runner/process.js");
const { beginVerify, verifyCreditMs, dropVerifyCredit } = await import("../src/runner/verify-credit.js");

const MIN = 60_000;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i99-6-"));
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let n = 0;

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Exec = (command: string, opts: { cwd: string }) => Promise<{ code: number | null; stdout: string; stderr: string }>;

/** A git workspace with one commit, clean. */
function workspace(): string {
  const dir = path.join(scratch, `ws-${n++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "README.md"), "x\n");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "c");
  return dir;
}
async function startTicket(title: string, ctx: { actor: { agent: string; session_id: string } }): Promise<string> {
  const key = ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, ctx)) as { key: string }).key;
  await surface.start(db, { project: "micasa", key, workspace: { worktree_path: workspace(), branch: `jl/${key.toLowerCase()}` } }, ctx as never);
  return key;
}
const finishInput = (key: string) => ({ project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: `https://github.com/o/micasa/pull/${900 + n++}`, branch: `jl/${key.toLowerCase()}` });
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id;
  await raw.query(`update projects set settings = settings || $2::jsonb where id = $1`, [pid, JSON.stringify({ qa: { verify: [{ name: "test", command: "pnpm test" }], verify_on_finish: true } })]);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-I99-6 #2: a five-minute checks list inside finish does not count against the run's time limit", () => {
  const session = "run-0123456789abcdef";
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    const stopped: Record<string, string[]> = { plain: [], credited: [] };
    const start = (name: "plain" | "credited", extraMs?: () => number) =>
      supervise({ command: "claude", args: [], cwd: "/", env: {}, logPath: null, timeoutMs: 45 * MIN, extraMs, graceMs: 10 * MIN, spawn: () => new FakeChild(name === "plain" ? 11 : 22) as never, kill: (_pid, signal) => void stopped[name]!.push(signal) });
    // One second at a time, as a real clock moves: the mocked clock only reaches a tick's end when the tick is over.
    const advance = (minutes: number) => {
      for (let i = 0; i < Math.round(minutes * 60); i++) mock.timers.tick(1_000);
    };
    start("plain");
    start("credited", () => verifyCreditMs([session]));
    advance(44);
    // Minute 44: the run calls finish, and Plania starts the project's checks.
    const done = beginVerify(session);
    advance(2);
    // Minute 46: past the limit. A run with no checks running is stopped; this one is waiting on Plania.
    assert.deepEqual(stopped, { plain: ["SIGINT"], credited: [] });
    advance(3);
    // Minute 49: the list ends after five minutes and finish answers.
    done();
    assert.equal(verifyCreditMs([session]), 5 * MIN);
    advance(0.9);
    assert.deepEqual(stopped.credited, [], "the run still has the minute it had left");
    advance(0.2);
    assert.deepEqual(stopped.credited, ["SIGINT"], "stopped at minute 50: its own 45 and the list's 5");
  } finally {
    mock.timers.reset();
    dropVerifyCredit([session]);
  }
  assert.equal(verifyCreditMs([session]), 0, "dropped with the run");
  // A caller that is no run (a person's own client) has no clock.
  beginVerify(undefined)();
  beginVerify(null)();
});

test("PLA-I99-6 #2: finish opens the clock for the run that called it around the whole list, and says it is still working", async () => {
  const session = "run-00aa11bb22cc33dd";
  const ctx = { actor: { agent: "taller", session_id: session }, runSession: session };
  const key = await startTicket("Entrega con lista lenta", ctx);
  let during = -1;
  const slow: Exec = async () => {
    await sleep(400);
    during = verifyCreditMs([session]);
    return { code: 0, stdout: "ok", stderr: "" };
  };
  const beats: [string, number][] = [];
  const out = (await surface.finish(db, finishInput(key) as never, ctx as never, { exec: slow, appEnv: () => new Map(), load: () => 0, progress: (m, i) => void beats.push([m, i]), progressMs: 50 })) as { status: string };
  assert.equal(out.status, "In review");
  assert.ok(during >= 350, `the clock was running while the list ran (${during} ms)`);
  const credit = verifyCreditMs([session]);
  assert.ok(credit >= 350 && credit < 5_000, `${credit} ms credited`);
  await sleep(120);
  assert.equal(verifyCreditMs([session]), credit, "and stopped when the list ended");
  assert.ok(beats.length >= 3, `${beats.length} progress lines`);
  assert.match(beats[0]![0], /^running the project's checks \(\d+ s so far\)$/);
  assert.deepEqual(beats.slice(0, 3).map((b) => b[1]), [1, 2, 3]);
  const more = beats.length;
  await sleep(120);
  assert.equal(beats.length, more, "no line after finish answered");

  // A failing list stops the clock too, and what it took is still the run's credit.
  const key2 = await startTicket("Entrega cuya lista falla", ctx);
  const before = verifyCreditMs([session]);
  const failing: Exec = async () => (await sleep(150), { code: 1, stdout: "", stderr: "1 failing" });
  await assert.rejects(surface.finish(db, finishInput(key2) as never, ctx as never, { exec: failing, appEnv: () => new Map(), load: () => 0 }), /VERIFY_FAILED/);
  const after = verifyCreditMs([session]);
  assert.ok(after - before >= 120, `${after - before} ms more`);
  await sleep(60);
  assert.equal(verifyCreditMs([session]), after);
  dropVerifyCredit([session]);
});

test("PLA-I99-6 #2: over MCP, a finish whose list outlasts the client's timeout is kept alive by its progress", async () => {
  const actor = { agent: "taller", session_id: "s-i99-6-mcp" };
  const slow: Exec = async () => (await sleep(1_200), { code: 0, stdout: "ok", stderr: "" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(db, { finishDeps: { exec: slow, appEnv: () => new Map(), load: () => 0, progressMs: 100 } });
  await server.connect(serverSide);
  const client = new Client({ name: "i99-6", version: "0" });
  await client.connect(clientSide);
  try {
    // No progress asked for: the client gives up after its 400 ms, as a silent call always did.
    const silent = await startTicket("Entrega sin progreso", { actor });
    await assert.rejects(client.callTool({ name: "finish", arguments: { ...finishInput(silent), actor } }, undefined, { timeout: 400 }), /timed out|Timeout/i);
    // The server goes on and lands that delivery; wait for it so the next call does not queue behind its list.
    for (let i = 0; i < 100 && (await statusOf(silent)) !== "In review"; i++) await sleep(50);
    assert.equal(await statusOf(silent), "In review");

    const key = await startTicket("Entrega con progreso", { actor });
    const seen: { progress: number; message?: string }[] = [];
    const r = (await client.callTool({ name: "finish", arguments: { ...finishInput(key), actor } }, undefined, { timeout: 400, resetTimeoutOnProgress: true, onprogress: (p) => void seen.push(p) })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    assert.ok(!r.isError, r.content[0]?.text ?? "finish answered an error");
    assert.equal(JSON.parse(r.content[0]!.text).status, "In review");
    assert.ok(seen.length >= 5, `${seen.length} progress notifications in 1.2 s`);
    assert.match(seen[0]!.message ?? "", /running the project's checks/);
  } finally {
    await client.close();
  }
});
