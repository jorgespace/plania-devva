// PLA-I104-4: checks run on every step and the lesson retires. finish runs the project's active Plania-side checks
// after the verify list (injected exec): a catch refuses the finish with the check's message and writes a caught row,
// a pass writes passed, a check that cannot start writes nothing and sends nothing back. A photo check only holds the
// automatic accept. The lesson retires after the first run and returns when the check goes off.
// Throwaway DB, a git folder in a temp dir, no real claude.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const run = await import("../src/runner/review-run.js");
const { historyOf } = await import("../src/runner/lesson-watch.js");
const { lessonsForRun } = await import("../src/runner/lessons.js");
const { autoVerdict } = await import("../src/api/auto-accept.js");
const { agents } = await import("../src/db/schema.js");
const { eq } = await import("drizzle-orm");

type Json = Record<string, any>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i104-4-"));
const me = { actor: { agent: "taller-tienda", session_id: "s-i104-4", machine: hostname() } };
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let seat = "";
let n = 0;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  pid = (await raw.query(`insert into projects (slug, title, key_prefix, settings) values ('tienda', 'Tienda', 'TND', $1) returning id`, [JSON.stringify({ qa: { verify: [{ name: "test", command: "pnpm test" }], verify_on_finish: true } })])).rows[0].id;
  seat = (await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('taller-tienda', 'Taller', 'taller', 'bot', '{engineering}', $1, 'taller', 'claude_code') returning id`, [pid])).rows[0].id;
});
beforeEach(async () => {
  await raw.query(`delete from review_catches; delete from review_checks; delete from lessons`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

function workspace(): string {
  const dir = path.join(scratch, `ws-${n++}`);
  mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "c");
  return dir;
}
async function startTicket(title: string, dir: string): Promise<string> {
  const key = ((await writes.createTask(db, { project: "tienda", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me as never)) as Json).key as string;
  await surface.start(db, { project: "tienda", key, workspace: { worktree_path: dir, branch: `jl/${key.toLowerCase()}` } } as never, me as never);
  return key;
}
const finishInput = (key: string) => ({ project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: `https://github.com/o/tienda/pull/${700 + n++}`, branch: `jl/${key.toLowerCase()}` });
const deps = (exec: (command: string) => Promise<{ code: number | null; stdout: string; stderr: string }>) => ({ exec, appEnv: () => new Map<string, string>(), load: () => 0 });
const status = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const catches = async () => (await raw.query(`select c.outcome, c.task_key, c.agent, c.detail, k.name from review_catches c join review_checks k on k.id = c.check_id order by c.created_at`)).rows as Json[];
async function lessonRow(text = "Los precios llevan dos decimales y el signo $."): Promise<string> {
  return (await raw.query(`insert into lessons (project_id, agent_id, scope, role, text, state, proposed_by, approved_at, last_confirmed_at) values ($1, $2, 'agent', 'taller', $3, 'active', 'reflector', now(), now()) returning id`, [pid, seat, text])).rows[0].id;
}
async function check(over: Json = {}): Promise<string> {
  const c = { name: "Precios con formato", what: "Que ningún precio salga sin dos decimales.", runs_on: "plania_step", command: "node scripts/precios.mjs", message: "Hay un precio sin formato.\nUsa formatoPrecio(valor).", state: "active", lesson_id: null, test_file: null, timeout_s: 60, ...over };
  return (await raw.query(`insert into review_checks (project_id, name, what, runs_on, command, message, state, lesson_id, agent_id, test_file, timeout_s, approved_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now()) returning id`, [pid, c.name, c.what, c.runs_on, c.command, c.message, c.state, c.lesson_id, seat, c.test_file, c.timeout_s])).rows[0].id;
}

test("I104-4 #1: a failing plania_step check sends the step back with its message and records a caught row; a passing one records passed", async () => {
  const dir = workspace();
  const key = await startTicket("Resumen del pedido", dir);
  await check();
  await check({ name: "Nada en inglés", command: "node scripts/idioma.mjs", message: "Hay texto en inglés." });
  const ran: { command: string; timeoutMs?: number }[] = [];
  let bad = true;
  const exec = async (command: string, opts?: { timeoutMs?: number }) => {
    ran.push({ command, timeoutMs: opts?.timeoutMs });
    if (command === "node scripts/precios.mjs" && bad) return { code: 1, stdout: "src/resumen-pedido.tsx:42 precio sin formato: 99.9\n", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  await assert.rejects(surface.finish(db, finishInput(key) as never, me as never, deps(exec as never)), (e: { code: string; detail: Json }) => {
    assert.equal(e.code, "REVIEW_CHECK_CAUGHT");
    assert.equal(e.detail.caught.length, 1);
    assert.equal(e.detail.caught[0].name, "Precios con formato");
    assert.match(e.detail.caught[0].message, /formatoPrecio/);
    assert.match(e.detail.caught[0].lines, /resumen-pedido\.tsx:42/);
    assert.deepEqual(e.detail.passed, ["Nada en inglés"]);
    return true;
  });
  // After the verify list, each with its own time limit; the step is still the run's.
  assert.deepEqual(ran.map((r) => r.command), ["pnpm test", "node scripts/precios.mjs", "node scripts/idioma.mjs"]);
  assert.equal(ran[1]!.timeoutMs, 60_000);
  assert.equal(await status(key), "In progress");
  assert.deepEqual((await catches()).map((c) => [c.name, c.outcome, c.task_key, c.agent]), [["Precios con formato", "caught", key, "taller-tienda"], ["Nada en inglés", "passed", key, "taller-tienda"]]);
  assert.match((await catches())[0]!.detail, /99\.9/);
  const ev = (await raw.query(`select payload from events where task_key = $1 and type = 'review.caught'`, [key])).rows;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.checks[0].name, "Precios con formato");
  // Fixed: the same finish goes through, and both checks record passed.
  bad = false;
  await surface.finish(db, finishInput(key) as never, me as never, deps(exec as never));
  assert.equal(await status(key), "In review");
  assert.deepEqual((await catches()).map((c) => c.outcome), ["caught", "passed", "passed", "passed"]);
  // A check that is proposed, off or retired never runs.
  assert.ok(!ran.some((r) => r.command === "nunca"));
});

test("I104-4 #2: a check that cannot start records no catch and no send-back", async () => {
  for (const [code, stderr] of [[127, "sh: node: command not found"], [null, "spawn /bin/sh EAGAIN"], [126, "permission denied"]] as [number | null, string][]) {
    await raw.query(`delete from review_catches; delete from review_checks`);
    const dir = workspace();
    const key = await startTicket(`Paso con la máquina ocupada ${code}`, dir);
    const id = await check();
    await check({ name: "Apagada", command: "nunca", state: "off" });
    const exec = async (command: string) => (command === "pnpm test" ? { code: 0, stdout: "", stderr: "" } : { code, stdout: "", stderr });
    const out = (await surface.finish(db, finishInput(key) as never, me as never, deps(exec))) as Json;
    assert.equal(await status(key), "In review", `exit ${code} is the machine's, not the step's`);
    assert.deepEqual(await catches(), []);
    assert.ok(JSON.stringify(out.warnings ?? out).includes("could not run on this machine"), JSON.stringify(out).slice(0, 400));
    // Not a first run either: the lesson would not retire for a check that never ran.
    assert.equal((await raw.query(`select first_run_at from review_checks where id = $1`, [id])).rows[0].first_run_at, null);
  }
});

test("I104-4 #3: a photo check never sets a hold on the owner's Aceptar", async () => {
  assert.equal(await run.photoHoldOf(db, pid), null);
  await check({ name: "La foto muestra lo que cambió", what: "Que la foto muestre la pantalla que cambió.", runs_on: "photo", command: null });
  const note = await run.photoHoldOf(db, pid);
  assert.equal(note, "Una revisión por foto pide que la mires tú: Que la foto muestre la pantalla que cambió");
  // It rides on the delivery card as the photos note: the automatic accept holds on it, the owner's hold stays empty.
  const card = { id: "m-00000000-0000-4000-8000-000000000000", kind: "pr", asker: { agent: "taller-tienda", role: "taller" }, hold: null, verify: null, state: null, actions: ["fusionar"], photos_note: note };
  assert.equal(card.hold, null);
  const noDb = new Proxy({}, { get: () => { throw new Error("the photo rule answers before reading the database"); } }) as never;
  assert.equal(await autoVerdict(noDb, {} as never, card as never), note);
  // And it never runs in finish: no command, no catch, the delivery goes through.
  const key = await startTicket("Paso con revisión por foto", workspace());
  const ran: string[] = [];
  await surface.finish(db, finishInput(key) as never, me as never, deps(async (c) => (ran.push(c), { code: 0, stdout: "", stderr: "" })));
  assert.deepEqual(ran, ["pnpm test"]);
  assert.equal(await status(key), "In review");
  assert.deepEqual(await catches(), []);
});

test("I104-4 #4: the lesson retires after the first run and returns when the check goes off", async () => {
  const lesson = await lessonRow();
  const id = await check({ lesson_id: lesson });
  const [a] = await sqlDb().select().from(agents).where(eq(agents.id, seat));
  assert.deepEqual((await lessonsForRun(db, a!)).map((l) => l.id), [lesson]);
  // A check that could not start is no first run: the lesson keeps riding.
  const key0 = await startTicket("Paso sin correr", workspace());
  await surface.finish(db, finishInput(key0) as never, me as never, deps(async (c) => (c === "pnpm test" ? { code: 0, stdout: "", stderr: "" } : { code: 127, stdout: "", stderr: "" })));
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active");
  // Its first run (here a pass): the lesson retires by itself and no longer rides in the seat's runs.
  const key = await startTicket("Primer paso con la revisión", workspace());
  await surface.finish(db, finishInput(key) as never, me as never, deps(async () => ({ code: 0, stdout: "", stderr: "" })));
  let row = (await raw.query(`select state, check_id from lessons where id = $1`, [lesson])).rows[0];
  assert.deepEqual(row, { state: "retired", check_id: id });
  assert.deepEqual(await lessonsForRun(db, a!), []);
  let history = await historyOf(db, "tienda", "taller-tienda");
  assert.ok(history.some((h) => h.kind === "lesson_checked" && h.by === "plania"), JSON.stringify(history));
  // The owner turns the check off (an agent cannot): the lesson is active again and rides in the next run; a second
  // press changes nothing.
  const { switchCheck } = await import("../src/runner/review-proposals.js");
  await assert.rejects(switchCheck(db, "tienda", id, "off", { owner: false }), (e: { code: string }) => e.code === "REVIEW_CHECK_OWNER_ONLY");
  assert.equal((await switchCheck(db, "tienda", id, "off", { owner: true })).state, "off");
  await assert.rejects(switchCheck(db, "tienda", id, "off", { owner: true }), (e: { code: string }) => e.code === "REVIEW_CHECK_STATE");
  row = (await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0];
  assert.equal(row.state, "active");
  assert.deepEqual((await lessonsForRun(db, a!)).map((l) => l.id), [lesson]);
  history = await historyOf(db, "tienda", "taller-tienda");
  assert.ok(history.some((h) => h.kind === "lesson_back"));
  // A lesson the owner retired by hand (no check) is not brought back by another check going off.
  const other = await lessonRow("Nada en inglés en pantalla.");
  await raw.query(`update lessons set state = 'retired' where id = $1`, [other]);
  const id2 = await check({ name: "Idioma", lesson_id: other, command: "node scripts/idioma.mjs" });
  await run.turnOff(db, id2, "noisy");
  assert.equal((await raw.query(`select state from lessons where id = $1`, [other])).rows[0].state, "retired");
});

test("I104-4: a test in the product counts a catch only when the failing output names its file, and a pass when the list passes with the file there", async () => {
  const lesson = await lessonRow();
  const id = await check({ runs_on: "product_test", command: null, test_file: "test/precios.test.ts", lesson_id: lesson });
  const dir = workspace();
  const key = await startTicket("Paso con la prueba del producto", dir);
  // The list fails on something else: nothing is counted.
  let out = { code: 1, stdout: "✖ test/carrito.test.ts > suma el total\n", stderr: "" };
  const exec = async () => out;
  await assert.rejects(surface.finish(db, finishInput(key) as never, me as never, deps(exec)), (e: { code: string }) => e.code === "VERIFY_FAILED");
  assert.deepEqual(await catches(), []);
  // It fails naming the check's file: one catch (the send-back is the verify failure itself).
  out = { code: 1, stdout: "✖ test/precios.test.ts > el resumen usa dos decimales\n  esperaba $99.90\n", stderr: "" };
  await assert.rejects(surface.finish(db, finishInput(key) as never, me as never, deps(exec)), (e: { code: string }) => e.code === "VERIFY_FAILED");
  assert.deepEqual((await catches()).map((c) => [c.outcome, c.task_key]), [["caught", key]]);
  // The list passes but the file is not in the folder yet (Taller has not written it): nothing is counted.
  await raw.query(`delete from review_catches; update review_checks set first_run_at = null; update lessons set state = 'active', check_id = null`);
  out = { code: 0, stdout: "", stderr: "" };
  const key2 = await startTicket("Paso antes de la prueba", workspace());
  await surface.finish(db, finishInput(key2) as never, me as never, deps(exec));
  assert.deepEqual(await catches(), []);
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active");
  // With the file there, a passing list is a pass, and that first run retires the lesson.
  const dir3 = workspace();
  mkdirSync(path.join(dir3, "test"), { recursive: true });
  writeFileSync(path.join(dir3, "test", "precios.test.ts"), "// la prueba\n");
  const key3 = await startTicket("Paso con la prueba escrita", dir3);
  await surface.finish(db, finishInput(key3) as never, me as never, deps(exec));
  assert.deepEqual((await catches()).map((c) => c.outcome), ["passed"]);
  assert.deepEqual((await raw.query(`select state, check_id from lessons where id = $1`, [lesson])).rows[0], { state: "retired", check_id: id });
});
