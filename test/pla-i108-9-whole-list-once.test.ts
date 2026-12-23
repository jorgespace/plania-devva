// PLA-I108-9: the whole list once per initiative, and no install that changes nothing.
// 1. On an initiative built on one branch each step runs only the quick part of the list (each check's quick form, on
//    the files the step's own commits changed) and the whole list runs once, on the final commit, at the close.
// 2. A check with no quick form still runs whole on every step.
// 3. The install is skipped while the lockfile has not changed: in the verification lane (a new folder borrows the
//    project's modules), and at the close.
// 4. What enters the start branch passed the whole list and the build: the landing waits for that close.
// 5. Ajustes shows, per check, whether it runs on every step, only on what the step changed, or once at the end:
//    presets first, «Modo experto» for the command, in plain Spanish.
// The git repository is real (a temporary one, in a scratch folder); the commands are fake; throwaway DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { findProject } = await import("../src/mcp/queries.js");
const lane = await import("../src/runner/verification-lane.js");
const store = await import("../src/runner/verification.js");
const list = await import("../src/runner/delivery-list.js");
const skip = await import("../src/runner/install-skip.js");
const close = { ...(await import("../src/runner/close.js")), ...(await import("../src/runner/close-ready.js")) };
const { landingDecision } = await import("../src/api/landing.js");
const { verifyItems } = await import("../src/api/project-settings.js");
const { ONE_BRANCH_EVENT } = await import("../src/runner/one-branch.js");
const { worktreePathFor } = await import("../src/runner/worktree.js");
const { DEFAULT_START_BRANCH } = await import("../src/runner/start-branch.js");
const aj = await import("../ui/src/lib/ajustes.js");
const { AJUSTES_VIEW_WORDS } = await import("../ui/src/lib/ajustes-words.js");
(globalThis as { React?: unknown }).React = React;
const ajustes = (await import(new URL("../ui/src/components/corriente/ajustes.tsx", import.meta.url).href)) as Record<string, any>;

type Json = Record<string, any>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-9-"));
const REPO = path.join(scratch, "projects", "tienda");
const ROOT = path.join(scratch, "worktrees");
const me = { actor: { agent: "taller-tienda", session_id: "s-i108-9", machine: hostname() } };
const INSTALL = "pnpm install --frozen-lockfile";
const BUILD = "pnpm run build";
const START = DEFAULT_START_BRANCH;
// test and lint have a quick form; the type check has none.
const LIST = [
  { name: "test", command: "pnpm test", step_command: "pnpm exec vitest related --run {files}" },
  { name: "lint", command: "pnpm lint", step_command: "pnpm exec eslint {files}" },
  { name: "typecheck", command: "pnpm exec tsc --noEmit" },
];
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let n = 0;

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }).trim();

let onExec: (command: string, cwd: string) => { code: number | null; stdout: string; stderr: string } = () => ({ code: 0, stdout: "", stderr: "" });
const ran: { command: string; cwd: string }[] = [];
const exec = async (command: string, opts: { cwd: string }) => (ran.push({ command, cwd: opts.cwd }), onExec(command, opts.cwd));
const commands = () => ran.map((r) => r.command);
const clones: string[] = [];
const env = { HOME: scratch, PATH: process.env.PATH, PLANIA_PROJECTS_ROOT: path.join(scratch, "projects"), PLANIA_HEAVY_QUEUE: "0" };
const deps = () =>
  ({
    exec,
    env,
    worktreeRoot: ROOT,
    appEnv: () => new Map<string, string>(),
    load: () => 0,
    workflows: () => null,
    // Borrowing the project's modules: the folder gets its node_modules without an install.
    clone: async (_from: string, to: string) => (clones.push(to), mkdirSync(path.join(to, "node_modules"), { recursive: true }), true),
    heavyQueue: { acquire: async () => () => undefined },
    probadorBusy: () => false,
    wait: true,
  }) as never;
const sweepLane = () => lane.sweepVerifications(db, new Date(), deps());
const sweepClose = (minutes = 0) => close.sweepCloses(db, new Date(Date.now() + minutes * 60_000), deps());
const finishDeps = () => ({ exec: exec as never, appEnv: () => new Map<string, string>(), load: () => 0 });

function commit(dir: string, file: string, text = `export const v = ${n++};\n`): string {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `change ${file}`);
  return git(dir, "rev-parse", "HEAD");
}
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const setQa = (qaSettings: Json) => raw.query(`update projects set settings = jsonb_set(settings, '{qa}', $2::jsonb) where id = $1`, [pid, JSON.stringify(qaSettings)]);

/** An initiative built on one branch, with its own folder (a real worktree on its branch) and its steps. */
async function initiative(steps: number): Promise<{ key: string; id: string; branch: string; dir: string; steps: string[] }> {
  n += 1;
  const ini = (await writes.createTask(db, { project: "tienda", kind: "initiative", title: `Carrito ${n}`, scope: "PRD", summary: "s", next_action: "na" } as never, me as never)) as Json;
  const branch = `plania/${ini.key.toLowerCase()}`;
  await raw.query(`update tasks set status = 'Active', branch = $2 where key = $1`, [ini.key, branch]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"runner"}', $3 from tasks where key = $1`, [ini.key, ONE_BRANCH_EVENT, JSON.stringify({ branch })]);
  const keys: string[] = [];
  for (let s = 1; s <= steps; s++) keys.push(((await writes.createTask(db, { project: "tienda", title: `Paso ${s} de ${n}`, scope: "s", checks: ["c"], work_type: "code", status: "Ready", parent_key: ini.key, phase: s } as never, me as never)) as Json).key);
  const dir = worktreePathFor(ROOT, "tienda", ini.key);
  mkdirSync(path.dirname(dir), { recursive: true });
  git(REPO, "worktree", "add", "-q", "-b", branch, dir, START);
  return { key: ini.key, id: await idOf(ini.key), branch, dir, steps: keys };
}
/** A step built and delivered: one commit of its own on the initiative's branch, then finish. */
async function deliver(i: { branch: string; dir: string }, key: string, file: string, text?: string): Promise<{ head: string; out: Json }> {
  await surface.start(db, { project: "tienda", key, workspace: { worktree_path: i.dir, branch: i.branch } } as never, me as never);
  const head = commit(i.dir, file, text);
  const out = (await surface.finish(db, { project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1], commit: head }, pr_url: `https://github.com/o/tienda/pull/${900 + n}`, branch: i.branch } as never, me as never, finishDeps())) as Json;
  return { head, out };
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(REPO, { recursive: true });
  // The project's start branch is the default one.
  git(REPO, "init", "-q", "-b", START);
  writeFileSync(path.join(REPO, "package.json"), JSON.stringify({ name: "tienda", scripts: { build: "next build", test: "vitest run" } }));
  writeFileSync(path.join(REPO, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(path.join(REPO, ".gitignore"), "node_modules\n");
  git(REPO, "add", "-A");
  git(REPO, "commit", "-q", "-m", "first");
  pid = (await raw.query(`insert into projects (slug, title, key_prefix, settings) values ('tienda', 'Tienda', 'TND', $1) returning id`, [JSON.stringify({ qa: { verify: LIST }, local: { repo_path: REPO } })])).rows[0].id;
  await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('taller-tienda', 'Taller', 'taller', 'bot', '{engineering}', $1, 'taller', 'claude_code')`, [pid]);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = false where id = $1`, [pid]);
});
beforeEach(async () => {
  ran.length = 0;
  clones.length = 0;
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  await lane.waitForVerifications();
  await raw.query(`delete from verifications`);
  await raw.query(`update tasks set status = 'Done' where kind = 'initiative' and status <> 'Done'`);
  await setQa({ verify: LIST });
});
after(async () => {
  await lane.waitForVerifications();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-I108-9 #1 #2: each step of an initiative on one branch runs the quick part on its own files; a check with no quick form runs whole; no build per step", async () => {
  const i = await initiative(2);
  const one = await deliver(i, i.steps[0]!, "src/carrito.ts");
  assert.equal(one.out.verification.state, "queued");
  assert.equal((await sweepLane()).started, 1);
  assert.deepEqual(
    commands().filter((c) => c !== INSTALL),
    ["pnpm exec vitest related --run 'src/carrito.ts'", "pnpm exec eslint 'src/carrito.ts'", "pnpm exec tsc --noEmit"],
    "test and lint on the step's file, the type check whole, no build",
  );
  assert.equal((await store.verificationOf(db, pid, one.head)).state, "pass");
  // The second step's own commit: only its file, not the first step's.
  ran.length = 0;
  const two = await deliver(i, i.steps[1]!, "src/pago con espacio.ts");
  assert.equal((await sweepLane()).started, 1);
  assert.deepEqual(
    commands().filter((c) => c !== INSTALL),
    ["pnpm exec vitest related --run 'src/pago con espacio.ts'", "pnpm exec eslint 'src/pago con espacio.ts'", "pnpm exec tsc --noEmit"],
  );
  assert.ok(!commands().includes(BUILD) && !commands().includes("pnpm test"), "the whole list is the close's");
  // A quick pass is not a whole pass: nothing reads this commit as having passed the whole list.
  assert.equal((await store.verificationOf(db, pid, two.head, { scope: "full" })).state, "none");
});

test("PLA-I108-9 #2: a project with no quick forms runs every check whole on each step, and a standalone ticket keeps the whole list and the build", async () => {
  await setQa({ verify: LIST.map(({ step_command: _quick, ...v }) => v) });
  const i = await initiative(1);
  await deliver(i, i.steps[0]!, "src/lista.ts");
  await sweepLane();
  assert.deepEqual(
    commands().filter((c) => c !== INSTALL),
    ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit"],
  );
  // The pure list: quick forms, files with quotes, nothing to check, and too many files to pass.
  const p = { settings: { qa: { verify: LIST } } } as never;
  assert.deepEqual(list.quickListOf(p, ["a.ts", "it's.ts"]).map((v) => v.command), ["pnpm exec vitest related --run 'a.ts' 'it'\\''s.ts'", "pnpm exec eslint 'a.ts' 'it'\\''s.ts'", "pnpm exec tsc --noEmit"]);
  assert.deepEqual(list.quickListOf(p, []).map((v) => v.command), ["pnpm exec tsc --noEmit"], "a step that changed no file has nothing to pass to a quick form");
  assert.deepEqual(list.quickListOf(p, null).map((v) => v.command), ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit"], "the diff could not be read: every check whole");
  const many = Array.from({ length: 151 }, (_, k) => `src/f${k}.ts`);
  assert.deepEqual(list.quickListOf(p, many).map((v) => v.command), ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit"], "too many files to pass: whole");
  // A standalone ticket: as before, the whole list and the build.
  await setQa({ verify: LIST });
  const t = (await writes.createTask(db, { project: "tienda", title: "Suelto", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me as never)) as Json;
  const alone = await list.deliveryListOf(db, await findProject(db, "tienda"), { id: await idOf(t.key), parentId: null }, REPO);
  assert.equal(alone.quick, false);
  assert.deepEqual(alone.items.map((v) => v.command), ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit", BUILD]);
});

test("PLA-I108-9 #3: the install is skipped while the lockfile has not changed; a new folder borrows the project's modules; a changed lockfile installs once", async () => {
  const folder = path.join(ROOT, "tienda", lane.VERIFICATION_FOLDER);
  rmSync(folder, { recursive: true, force: true });
  git(REPO, "worktree", "prune");
  const i = await initiative(3);
  await deliver(i, i.steps[0]!, "src/uno.ts");
  await sweepLane();
  assert.deepEqual(clones, [folder], "the lane's new folder takes the project's modules as a clone");
  assert.ok(!commands().includes(INSTALL), "no install ran");
  assert.equal(skip.installFresh(folder, INSTALL), true);
  // The next delivery, the same lockfile: nothing is installed and nothing is cloned again.
  ran.length = 0;
  clones.length = 0;
  await deliver(i, i.steps[1]!, "src/dos.ts");
  await sweepLane();
  assert.deepEqual(clones, []);
  assert.ok(!commands().includes(INSTALL));
  assert.ok(commands().length > 0, "the checks ran");
  // A delivery that changes the lockfile: the install runs, once, before the checks.
  ran.length = 0;
  await deliver(i, i.steps[2]!, "pnpm-lock.yaml", "lockfileVersion: '9.0'\npackages: { nuevo: 1 }\n");
  await sweepLane();
  assert.equal(commands().filter((c) => c === INSTALL).length, 1);
  assert.equal(commands()[0], INSTALL);
  assert.equal(skip.installFresh(folder, INSTALL), true);
  // The mark itself: a folder with no lockfile is never skipped, another command is another install.
  assert.equal(skip.installFresh(folder, "npm ci"), false);
  const bare = path.join(scratch, "bare");
  mkdirSync(path.join(bare, "node_modules"), { recursive: true });
  skip.markInstalled(bare, INSTALL);
  assert.equal(skip.installFresh(bare, INSTALL), false);
});

test("PLA-I108-9 #1 #3 #4: the whole list and the build run once, on the final commit, at the close; the landing waits for it; the same commit is not run twice", async () => {
  // The list names its install step, as a project's own list does.
  await setQa({ verify: [{ name: "install", command: INSTALL }, ...LIST] });
  const i = await initiative(2);
  const p = await findProject(db, "tienda");
  await deliver(i, i.steps[0]!, "src/a.ts");
  await sweepLane();
  assert.equal((await sweepClose()).started, 0, "one step still to deliver: no close");
  const last = await deliver(i, i.steps[1]!, "src/b.ts");
  await sweepLane();
  // The steps passed their quick part; nothing may land yet: the whole list has not run on the final commit.
  assert.equal(await close.closeCleared(db, p, i.id), false);
  const facts = { steps: [{ status: "In review", accepted: true }, { status: "In review", accepted: true }], pr: "https://github.com/o/tienda/pull/1", ci: "success", revision: "por_paso", review: "none" } as Json;
  assert.deepEqual(landingDecision({ ...facts, closeCleared: false } as never), { do: "wait", why: "close" });
  ran.length = 0;
  assert.equal((await sweepClose()).started, 1);
  const atClose = ran.filter((r) => r.cwd === i.dir).map((r) => r.command);
  assert.deepEqual(atClose, [INSTALL, "pnpm test", "pnpm lint", "pnpm exec tsc --noEmit", BUILD], "every check whole, then the build, in the initiative's folder");
  const passed = await eventsOf(i.key, "close.passed");
  assert.equal(passed.length, 1);
  assert.equal(passed[0]!.commit, last.head);
  assert.equal(await close.closeCleared(db, p, i.id), true);
  // The result is kept for the commit: anyone can read that this commit passed the whole list and the build.
  const whole = await store.verificationOf(db, pid, last.head, { scope: "full", commands: ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit", BUILD] });
  assert.equal(whole.state, "pass");
  assert.equal(whole.source, "close");
  assert.equal((await store.verificationOf(db, pid, last.head)).state, "pass", "a whole pass answers for the step too");
  // The step comes back with the same commit (the owner asked for nothing in the code) and is delivered again: the
  // close is due again, and the whole list is not run twice on the same commit. The install is skipped too.
  await raw.query(`update tasks set status = 'In review', status_changed_at = now() where key = $1`, [i.steps[1]!]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.status', '{"agent":"taller","session_id":"t"}', '{"from":"In progress","to":"In review"}' from tasks where key = $1`, [i.steps[1]!]);
  ran.length = 0;
  assert.equal((await sweepClose(1)).started, 1);
  assert.deepEqual(commands(), [], "the commit already passed the whole list");
  assert.equal((await eventsOf(i.key, "close.passed")).length, 2);
});

test("PLA-I108-9 #4: a build that fails at the close sends a step back and nothing lands; the next close skips the install the lockfile did not change", async () => {
  await setQa({ verify: [{ name: "install", command: INSTALL }, ...LIST] });
  const i = await initiative(1);
  const p = await findProject(db, "tienda");
  const first = await deliver(i, i.steps[0]!, "src/roto.ts");
  await sweepLane();
  onExec = (command) => (command === BUILD ? { code: 1, stdout: "", stderr: "Type error: src/roto.ts(1,1) is not assignable" } : { code: 0, stdout: "", stderr: "" });
  ran.length = 0;
  assert.equal((await sweepClose()).started, 1);
  assert.equal(commands().filter((c) => c === INSTALL).length, 1, "the initiative's folder had no install yet");
  assert.equal((await eventsOf(i.key, "close.failed")).length, 1);
  assert.equal(await statusOf(i.steps[0]!), "Ready", "the step goes back with the failing output");
  assert.equal(await close.closeCleared(db, p, i.id), false);
  assert.equal((await store.verificationOf(db, pid, first.head, { scope: "full" })).state, "fail");
  // The builder fixes it and delivers a new commit: the close runs the whole list again, without installing.
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
  const fixed = await deliver(i, i.steps[0]!, "src/roto.ts");
  await sweepLane();
  ran.length = 0;
  assert.equal((await sweepClose(1)).started, 1);
  const atClose = ran.filter((r) => r.cwd === i.dir).map((r) => r.command);
  assert.deepEqual(atClose, ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit", BUILD], "the lockfile did not change: no install");
  assert.equal(await close.closeCleared(db, p, i.id), true);
  assert.equal((await store.verificationOf(db, pid, fixed.head, { scope: "full" })).state, "pass");
});

test("PLA-I108-9: an initiative of the old shape (a branch per step) and a project with no checks keep their close as it was", async () => {
  const p = await findProject(db, "tienda");
  assert.equal(close.closeNeeded(p, REPO, false, false), false, "no close entry, no photo set: no close, as before");
  assert.equal(close.closeNeeded(p, REPO, false, true), true, "on one branch the whole list is the close's");
  assert.deepEqual(close.closeWork(p, REPO, true).list.map((v: Json) => v.command), ["pnpm test", "pnpm lint", "pnpm exec tsc --noEmit", BUILD]);
  assert.deepEqual(close.closeWork(p, REPO, false).list, []);
  assert.equal(close.closeNeeded({ settings: {} } as never, null, false, true), false, "a project with no list and no build has nothing to run at the end");
});

test("PLA-I108-9 #5: Ajustes saves a check's quick form and keeps it across other saves", () => {
  const cur = [{ name: "test", command: "pnpm test" }, { name: "e2e", command: "pnpm e2e", when: "close" as const }];
  const saved = verifyItems(["pnpm test", "pnpm e2e"], cur, ["pnpm e2e"], { "pnpm test": " pnpm exec vitest related --run {files} ", "pnpm e2e": "x {files}" });
  assert.deepEqual(saved, [{ name: "test", command: "pnpm test", step_command: "pnpm exec vitest related --run {files}" }, { name: "e2e", command: "pnpm e2e", when: "close" }], "a check that runs once at the end has no quick form");
  assert.deepEqual(verifyItems(["pnpm test", "pnpm e2e"], saved), saved, "a save that says nothing about quick forms keeps them");
  assert.deepEqual(verifyItems(["pnpm test"], saved, [], {}), [{ name: "test", command: "pnpm test" }], "back to «En cada paso»: the quick form is gone");
});

test("PLA-I108-9 #5: Ajustes shows per check when it runs, presets first and «Modo experto» for the command, in plain Spanish", () => {
  const w = AJUSTES_VIEW_WORDS.es.cuando;
  assert.deepEqual([w.step, w.quick, w.close], ["En cada paso", "En cada paso, solo lo que cambió", "Al cerrar la iniciativa"]);
  // The presets, with the project's own runner.
  assert.equal(aj.formaRapida("vitest", "pnpm test"), "pnpm exec vitest related --run {files}");
  assert.equal(aj.formaRapida("jest", "npm test"), "npx jest --findRelatedTests {files}");
  assert.equal(aj.formaRapida("eslint", "yarn lint"), "yarn eslint {files}");
  assert.equal(aj.formaRapida("mismo", "pnpm exec oxlint"), "pnpm exec oxlint {files}");
  assert.deepEqual(["pnpm vitest run", "npx jest", "pnpm lint", "pnpm test"].map(aj.formaSugerida), ["vitest", "jest", "eslint", "mismo"]);
  assert.equal(aj.formaDe("pnpm test", "pnpm exec vitest related --run {files}"), "vitest");
  assert.equal(aj.formaDe("pnpm test", "node scripts/solo.mjs {files}"), "otro");
  const verify = [
    { name: "test", command: "pnpm test", when: "step" as const, step_command: "pnpm exec vitest related --run {files}" },
    { name: "lint", command: "pnpm lint", when: "step" as const, step_command: "node scripts/solo.mjs {files}" },
    { name: "typecheck", command: "pnpm exec tsc --noEmit", when: "step" as const },
    { name: "e2e", command: "pnpm e2e", when: "close" as const },
  ];
  assert.deepEqual(aj.cuandoInicial(verify), { "pnpm test": "quick", "pnpm lint": "quick", "pnpm e2e": "close" });
  const cuando = aj.cuandoInicial(verify);
  const rapido = aj.rapidoInicial(verify);
  assert.deepEqual(aj.soloLoCambiado(verify.map((v) => v.command), cuando, rapido), { "pnpm test": "pnpm exec vitest related --run {files}", "pnpm lint": "node scripts/solo.mjs {files}" });
  assert.equal(aj.rapidoAviso(["pnpm test"], { "pnpm test": "quick" }, {}), "falta");
  assert.equal(aj.rapidoAviso(["pnpm test"], { "pnpm test": "quick" }, { "pnpm test": "x".repeat(301) }), "largo");
  assert.equal(aj.rapidoAviso(["pnpm test"], cuando, rapido), null);
  const a = { slug: "tienda", title: "Tienda", version: 1, verify, build: null, context: [], capture: null, avanzado: [] };
  const h = React.createElement;
  const out = renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, null, h(ajustes.Pruebas, { a }))));
  // One select per check with the three choices; the two quick ones show their preset select and «Modo experto».
  assert.equal((out.match(/data-cuando=/g) ?? []).length, 4);
  assert.equal((out.match(/<option value="quick" selected="">En cada paso, solo lo que cambió<\/option>/g) ?? []).length, 2);
  assert.match(out, /<option value="close" selected="">Al cerrar la iniciativa<\/option>/);
  assert.equal((out.match(/data-forma=/g) ?? []).length, 2);
  assert.match(out, /<option value="vitest" selected="">Pruebas relacionadas \(Vitest\)<\/option>/);
  assert.match(out, /<option value="otro" selected="">Otro comando<\/option>/, "a command typed by hand shows as such");
  assert.equal((out.match(/Modo experto/g) ?? []).length, 2);
  assert.match(out, /aria-label="Comando rápido de pnpm lint"[^>]*value="node scripts\/solo\.mjs \{files\}"|value="node scripts\/solo\.mjs \{files\}"[^>]*aria-label="Comando rápido de pnpm lint"/);
  // «Modo experto» is closed on a preset and open on a command typed by hand.
  assert.equal((out.match(/<details[^>]*data-experto="rapido-[^"]*"[^>]*open=""/g) ?? []).length + (out.match(/<details[^>]*open=""[^>]*data-experto="rapido-/g) ?? []).length, 1);
  for (const bad of [/PLA-/, /sandbox/i, /\bgate\b/i, /step_command/, /plania\//]) assert.doesNotMatch(out, bad);
  assert.ok(existsSync(path.join(REPO, "package.json")));
});
