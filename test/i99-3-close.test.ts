// PLA-I99-3: the close. When the last step of an initiative is delivered, Plania runs the verify entries marked close and
// the project's whole photo set once, on the initiative's branch, records one result on the initiative, and only then
// may the owner be asked (the module review waits for it). A failing close entry sends the step most likely responsible
// back with the failing output and asks nobody; the machine's own failures retry quietly and raise no card.
// Every process is fake (git, the commands, the app, the camera); throwaway DB; nothing reaches a real repo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const close = { ...(await import("../src/runner/close.js")), ...(await import("../src/runner/close-ready.js")) };
const { worktreePathFor } = await import("../src/runner/worktree.js");
const { supported } = await import("../src/lib/system-support.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i99-3-"));
const ROOT = path.join(scratch, "worktrees");
const REPO = path.join(scratch, "repo");
const A = { actor: { agent: "test-agent", session_id: "s-i99-3" } };
const HEAD = "c1c2c3c4c5c6c7c8c9c0d1d2d3d4d5d6d7d8d9d0";

const repo = { branch: "plania/zig-x", headOk: true, log: "" };
const gitCalls: string[][] = [];
const git = async (args: string[]) => {
  gitCalls.push(args);
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: `${repo.branch}\n`, stderr: "" };
  if (args[0] === "rev-parse" && args[1] === "HEAD") return repo.headOk ? { code: 0, stdout: `${HEAD}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "fatal: bad HEAD" };
  if (args[0] === "log") return { code: 0, stdout: repo.log, stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
let onExec: (command: string) => { code: number | null; stdout: string; stderr: string } = () => ({ code: 0, stdout: "", stderr: "" });
const execCalls: string[] = [];
const exec = async (command: string) => (execCalls.push(command), onExec(command));
const captures: Json[] = [];
const deps = () =>
  ({
    exec,
    git,
    env: { HOME: scratch, PATH: "/usr/bin:/bin" },
    appEnv: () => new Map<string, string>(),
    load: () => 0,
    worktreeRoot: ROOT,
    freePort: async () => 4466,
    probadorBusy: () => false,
    wait: true,
    startApp: async () => ({ ok: true, error: null, stop: async () => undefined }),
    capture: async (_db: unknown, input: Json) => (captures.push(input), { run_id: "run-1", ok: 3, failed: 0, stills: [1, 2, 3].map((n) => ({ id: `still-${n}`, status: "ok" })) }),
  }) as never;
const sweep = async (minutes = 0) => {
  return close.sweepCloses(db, new Date(Date.now() + minutes * 60_000), deps());
};
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const questionsOn = async (keys: string[]) => Number((await raw.query(`select count(*)::int as n from questions q join tasks t on t.id = q.task_id where t.key = any($1)`, [keys])).rows[0].n);
const resultsOf = async (key: string) => (await raw.query(`select kind, verdict, cite, commit from results where task_id = (select id from tasks where key = $1) order by created_at`, [key])).rows as Json[];

// An initiative with n steps; deliver(step) moves it In review the way the server records it (a task.status event).
let n = 0;
async function initiative(steps: number): Promise<{ key: string; steps: string[] }> {
  n += 1;
  const i = (await writes.createTask(db, { project: "zigzag", kind: "initiative", title: `Módulo ${n}`, scope: "PRD", summary: "s", next_action: "na" } as never, A)) as Json;
  await raw.query(`update tasks set status = 'Active' where key = $1`, [i.key]);
  const keys: string[] = [];
  for (let s = 1; s <= steps; s++) keys.push(((await writes.createTask(db, { project: "zigzag", title: `Paso ${s} de ${n}`, scope: "s", checks: ["c"], work_type: "code", status: "Ready", parent_key: i.key, phase: s } as never, A)) as Json).key);
  mkdirSync(worktreePathFor(ROOT, "zigzag", i.key), { recursive: true });
  // The close of an initiative whose steps have their own branches works in the folder of the step delivered last.
  for (const k of keys) mkdirSync(worktreePathFor(ROOT, "zigzag", k), { recursive: true });
  return { key: i.key, steps: keys };
}
async function deliver(key: string): Promise<void> {
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), branch = $2 where key = $1`, [key, `plania/${key.toLowerCase()}`]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.status', $2, $3 from tasks where key = $1`, [
    key,
    JSON.stringify({ agent: "taller", session_id: "t" }),
    JSON.stringify({ from: "In progress", to: "In review" }),
  ]);
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(REPO, { recursive: true });
  const p = await findProject(db, "zigzag");
  await setProject(db, { project: "zigzag", version: p.version, settings: { qa: { verify: [{ name: "test", command: "pnpm test" }, { name: "e2e", command: "pnpm e2e", when: "close" }] } } } as never, A);
  await raw.query(`update projects set settings = settings || $2::jsonb, runs_paused = false where slug = $1`, ["zigzag", JSON.stringify({ local: { repo_path: REPO } })]);
  await raw.query(`update runner_settings set company_paused = false`);
});
beforeEach(async () => {
  execCalls.length = 0;
  gitCalls.length = 0;
  captures.length = 0;
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  repo.headOk = true;
  repo.log = "";
  // Earlier tests' initiatives are finished, so each test sees only its own.
  await raw.query(`update tasks set status = 'Done' where kind = 'initiative' and status <> 'Done'`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("check 1: after the last step is delivered the close runs once on the initiative's branch: the close entries and one result on the initiative", async () => {
  const i = await initiative(2);
  await deliver(i.steps[0]!);
  assert.equal((await sweep()).started, 0, "one step still to deliver: no close");
  assert.deepEqual(await eventsOf(i.key, "close.started"), []);
  await deliver(i.steps[1]!);
  repo.branch = `plania/${i.steps[1]!.toLowerCase()}`;
  assert.equal((await sweep()).started, 1);
  assert.deepEqual(execCalls, ["pnpm e2e"], "only the close entry runs; the step entries ran at each step's finish");
  const started = await eventsOf(i.key, "close.started");
  assert.equal(started.length, 1);
  assert.equal(started[0]!.branch, `plania/${i.steps[1]!.toLowerCase()}`, "no integration branch yet: the step delivered last");
  assert.ok(
    gitCalls.some((a) => a[0] === "rev-parse" && a[1] === "--abbrev-ref"),
    "the working copy is the initiative's own",
  );
  const passed = await eventsOf(i.key, "close.passed");
  assert.equal(passed.length, 1);
  assert.equal(passed[0]!.commit, HEAD);
  const res = await resultsOf(i.key);
  assert.equal(res.length, 1);
  assert.deepEqual([res[0]!.kind, res[0]!.verdict, res[0]!.commit], ["verify", "pass", HEAD]);
  assert.match(res[0]!.cite, /Revisión final: 1 prueba de cierre pasó/);
  // Once: a later pass with nothing delivered since runs nothing.
  execCalls.length = 0;
  assert.equal((await sweep(60)).started, 0);
  assert.deepEqual(execCalls, []);
  // Its own owner gate: the module review may ask now, and not before.
  assert.equal(await close.closeCleared(db, await findProject(db, "zigzag"), (await raw.query(`select id from tasks where key = $1`, [i.key])).rows[0].id), true);
});

test("the close prefers the initiative's integration branch and takes the whole photo set, tied to the initiative", async () => {
  await raw.query(`update projects set settings = settings || $2::jsonb where slug = $1`, ["zigzag", JSON.stringify({ capture: { start_command: "pnpm dev --port {port}", port: 3000, pages: [{ key: "home", path: "/" }, { key: "lista", path: "/lista" }] } })]);
  try {
    const i = await initiative(1);
    await raw.query(`update tasks set branch = 'plania/modulo-entero' where key = $1`, [i.key]);
    repo.branch = "plania/modulo-entero";
    await deliver(i.steps[0]!);
    const id = (await raw.query(`select id from tasks where key = $1`, [i.key])).rows[0].id as string;
    assert.equal(await close.closeCleared(db, await findProject(db, "zigzag"), id), false, "delivered, not closed: the owner is not asked yet");
    assert.equal((await sweep()).started, 1);
    assert.equal((await eventsOf(i.key, "close.started"))[0]!.branch, "plania/modulo-entero");
    if (supported("stills")) {
      assert.equal(captures.length, 1);
      assert.equal(captures[0]!.task_key, i.key);
      assert.equal(captures[0]!.pages, undefined, "every page, not only the ones a step changed");
      const passed = (await eventsOf(i.key, "close.passed"))[0]!;
      assert.deepEqual(passed.photos.still_ids, ["still-1", "still-2", "still-3"]);
      assert.match((await resultsOf(i.key))[0]!.cite, /3 fotos del proyecto entero/);
    }
    assert.equal(await close.closeCleared(db, await findProject(db, "zigzag"), id), true);
  } finally {
    await raw.query(`update projects set settings = settings - 'capture' where slug = 'zigzag'`);
  }
});

test("check 2: a failing close entry sends back the step whose files the failure names, with the failing output, and asks nobody", async () => {
  const i = await initiative(3);
  for (const s of i.steps) await deliver(s);
  const [a, b, c] = i.steps as [string, string, string];
  repo.log = [`\0${a}: la lista\n\nsrc/lista.ts\nsrc/lista.css\n`, `\0${b}: el filtro\n\nsrc/filtro.ts\n`, `\0${c}: el texto\n\nui/textos.ts\n`].join("");
  onExec = (command) => (command === "pnpm e2e" ? { code: 1, stdout: "FAIL filtro.e2e\n  at src/filtro.ts:42 expected 3 rows, got 0\n1 failed", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  assert.equal((await sweep()).started, 1);
  assert.equal(await statusOf(b), "Ready", "the step whose file the failure names goes back");
  assert.equal(await statusOf(a), "In review");
  assert.equal(await statusOf(c), "In review", "not the one delivered last: the files decide");
  const notes = (await raw.query(`select payload from events where task_key = $1 and type = 'note' order by id`, [b])).rows.map((r) => r.payload as Json);
  const note = String(notes.at(-1)?.text ?? (await raw.query(`select payload from events where task_key = $1 and type = 'task.status' order by id desc limit 1`, [b])).rows[0].payload.note ?? "");
  assert.match(note, /revisión final/i);
  assert.match(note, /src\/filtro\.ts:42 expected 3 rows/);
  assert.equal((await eventsOf(b, "close.returned")).length, 1);
  const failed = await eventsOf(i.key, "close.failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0]!.step, b);
  assert.equal((await resultsOf(i.key))[0]!.verdict, "fail");
  assert.equal(await questionsOn([i.key, ...i.steps]), 0, "the owner is not asked");
  const id = (await raw.query(`select id from tasks where key = $1`, [i.key])).rows[0].id as string;
  assert.equal(await close.closeCleared(db, await findProject(db, "zigzag"), id), false);
  // The step comes back: the close runs again on the new delivery, and passes.
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  assert.equal((await sweep()).started, 0, "a step is back with the builder: not every step is delivered");
  await deliver(b);
  assert.equal((await sweep()).started, 1);
  assert.equal((await eventsOf(i.key, "close.passed")).length, 1);
  assert.equal(await close.closeCleared(db, await findProject(db, "zigzag"), id), true);
});

test("check 3: a machine failure at the close retries quietly, raises no card for any step, and after the last try is the initiative's error", async () => {
  const i = await initiative(1);
  await deliver(i.steps[0]!);
  repo.headOk = false;
  assert.equal((await sweep()).started, 1);
  const retry = await eventsOf(i.key, "close.retry");
  assert.equal(retry.length, 1);
  assert.equal(retry[0]!.machine, true);
  assert.deepEqual(execCalls, [], "nothing ran on a copy with no commit");
  assert.equal(await statusOf(i.steps[0]!), "In review", "the step is not sent back");
  assert.equal(await questionsOn([i.key, ...i.steps]), 0, "no card");
  assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1 and type like 'close.%'`, [i.steps[0]])).rows[0].n, 0, "nothing on the step");
  assert.equal((await sweep(1)).started, 0, "it waits its turn: 2 minutes after the first failure");
  assert.equal((await sweep(3)).started, 1);
  assert.equal((await sweep(14)).started, 1);
  assert.equal((await sweep(45)).started, 1);
  assert.equal((await eventsOf(i.key, "close.retry")).length, 3);
  const err = await eventsOf(i.key, "close.error");
  assert.equal(err.length, 1);
  assert.equal(err[0]!.machine, true);
  assert.equal((await sweep(200)).started, 0, "an ended close is not tried again until something is delivered");
  assert.equal(await questionsOn([i.key, ...i.steps]), 0);
  // The machine recovers and the step is delivered again: a new close.
  repo.headOk = true;
  await deliver(i.steps[0]!);
  assert.equal((await sweep(201)).started, 1);
  assert.equal((await eventsOf(i.key, "close.passed")).length, 1);
});

test("blameStep: the most files named wins; no file named goes to the step delivered last; only a step In review", () => {
  const steps = [
    { id: "1", key: "ZIG-I9-1", status: "In review" },
    { id: "2", key: "ZIG-I9-2", status: "In review" },
    { id: "3", key: "ZIG-I9-3", status: "Merged" },
  ];
  const delivered = [{ taskId: "2" }, { taskId: "1" }, { taskId: "3" }];
  const commits = [
    { subject: "ZIG-I9-1: a", files: ["src/a.ts", "src/b.ts"] },
    { subject: "ZIG-I9-2: c", files: ["src/c.ts"] },
    { subject: "ZIG-I9-3: d", files: ["src/d.ts"] },
    { subject: "ZIG-I9-10: not the first step", files: ["src/c.ts"] },
  ];
  assert.equal(close.blameStep(steps, delivered, commits, "error in src/a.ts and b.ts:3"), "ZIG-I9-1");
  assert.equal(close.blameStep(steps, delivered, commits, "nothing useful"), "ZIG-I9-2", "the step delivered last");
  assert.equal(close.blameStep(steps, delivered, commits, "src/d.ts broke"), "ZIG-I9-2", "a merged step cannot be sent back");
  assert.equal(close.blameStep([steps[2]!], delivered, commits, "x"), null);
});

test("a project with no close entries and no photo set has no close, and its owner is asked as before", async () => {
  const p = await findProject(db, "zigzag");
  assert.equal(close.closeNeeded({ settings: { qa: { verify: [{ name: "test", command: "pnpm test" }] } } } as never, null), false);
  assert.equal(close.closeNeeded({ settings: { qa: { verify: [{ name: "e2e", command: "pnpm e2e", when: "close" }] } } } as never, null), true);
  assert.equal(close.closeNeeded({ settings: { capture: { pages: [{ key: "home", path: "/" }] } } } as never, null), true);
  assert.equal(await close.closeCleared(db, { slug: p.slug, settings: { qa: { verify: [] } } } as never, "00000000-0000-4000-8000-000000000000"), true);
});
