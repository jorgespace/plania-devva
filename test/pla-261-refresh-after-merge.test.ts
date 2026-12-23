// PLA-261: a change accepted into the branch the start copy runs was missing from that copy until someone pressed
// Reiniciar, so Inicio and «Lo que ya se aceptó» showed the old app. refreshAfterMerge re-makes the copy at the new
// head, once, and leaves alone a copy that already runs that commit, one on another branch, and one still starting.
// PLA-I93-5: a copy pinned to an older commit (El mundo's "old" version) is gone with El mundo. Fake git and
// processes, test DB only.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-261-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const WT_ROOT = path.join(TMP, "worktrees");
const { makeDb } = await import("../src/db/client.js");
const prueba = await import("../src/captures/prueba.js");
type Deps = import("../src/captures/prueba.js").PruebaDeps;

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let head = "1111111111111111111111111111111111111111";
const fakeGit = async (args: string[]) => {
  if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "HEAD\n", stderr: "" };
  if (args[0] === "rev-parse") return { code: 0, stdout: `${head}\n`, stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
let spawned = 0;
let killed: number[] = [];
let nextPid = 9600;
const fakeSpawn: Deps["spawn"] = () => {
  spawned++;
  const stream = () => ({ on: () => undefined });
  return { pid: nextPid++, stdout: stream(), stderr: stream(), once: () => undefined } as any;
};
const upPorts = new Set<number>([3200]);
const deps = (): Deps => ({
  git: fakeGit,
  spawn: fakeSpawn,
  kill: (pid) => void killed.push(pid),
  alive: () => false,
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),
  up: async (url) => upPorts.has(Number(new URL(url).port)),
  portBusy: async () => false,
  capture: async (_db, input) => ({ run_id: "r", project: input.project, task_key: null, commit: null, branch: null, base_url: input.base_url!, ok: 1, failed: 0, stills: [] }),
  env: { ...process.env, PLANIA_WORKTREES_ROOT: WT_ROOT },
  pollMs: 5,
  readyMs: 2_000,
  stopGraceMs: 10,
  sweep: false,
  signals: false,
});
const until = async (f: () => boolean | Promise<boolean>, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await f())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};
const live = async () => until(async () => (await prueba.encender(db, "workia")).phase === "live");

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  const repo = path.join(TMP, "repo");
  mkdirSync(repo, { recursive: true });
  const capture = { start_command: "npm run dev -- --port {port}", port: 3200, pages: [{ key: "inicio", path: "/", label: "Inicio" }] };
  await raw.query(`update projects set settings = settings || $1::jsonb where slug = 'workia'`, [JSON.stringify({ capture, local: { repo_path: repo } })]);
});

after(async () => {
  prueba.stopAll();
  prueba.resetPrueba();
  await prueba.pruebaSettled();
  await raw.end();
  rmSync(TMP, { recursive: true, force: true });
});

beforeEach(async () => {
  prueba.resetPrueba();
  await prueba.pruebaSettled();
  prueba.setPruebaDeps(deps());
  await raw.query(`delete from footprints`);
  spawned = 0;
  killed = [];
  head = "1111111111111111111111111111111111111111";
});

test("PLA-261: a merge into the copy's branch re-makes it at the new head, once", async () => {
  await prueba.encender(db, "workia");
  await live();
  assert.equal(spawned, 1);
  assert.equal(await prueba.refreshAfterMerge(db, "workia", "sandbox", head), null, "already runs that commit");
  assert.equal(await prueba.refreshAfterMerge(db, "workia", "main", "2222222222222222222222222222222222222222"), null, "another branch");
  assert.equal(spawned, 1);

  head = "2222222222222222222222222222222222222222";
  const a = prueba.refreshAfterMerge(db, "workia", "sandbox", head);
  const b = await prueba.refreshAfterMerge(db, "workia", "sandbox", head);
  assert.equal(b, null, "a second merge event while it re-makes does nothing");
  const r = await a;
  assert.ok(r, "re-made");
  assert.equal(killed.length, 1, "the old process stopped first");
  await until(() => spawned === 2);
  await live();
  assert.equal(spawned, 2, "one new start only");
});

test("PLA-261: a copy still starting or none at all is left alone", async () => {
  assert.equal(await prueba.refreshAfterMerge(db, "workia", "sandbox", "3333333333333333333333333333333333333333"), null, "no copy");
  prueba.resetPrueba();
  prueba.setPruebaDeps({ ...deps(), up: async () => false });
  await prueba.encender(db, "workia");
  assert.equal(await prueba.refreshAfterMerge(db, "workia", "sandbox", "3333333333333333333333333333333333333333"), null, "still starting");
});
