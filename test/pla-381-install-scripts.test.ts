// PLA-381: a copy whose modules were cloned also gets what the app's own install scripts write outside node_modules.
// micasa's `postinstall: prisma generate` never ran on a clone, and its seed died on src/generated/prisma.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { needs } from "./platform.js";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { cloneModules, installScriptCommands } = await import("../src/lib/clone-modules.js");
const { installCommand } = await import("../src/captures/prueba.js");
const { installFresh, markInstalled } = await import("../src/runner/install-skip.js");
const { ensureInstalled } = await import("../src/runner/verification-lane.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-381-"));
let n = 0;
type Scripts = Record<string, string>;
const LOCK = { npm: "package-lock.json", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock" } as const;
function app(scripts: Scripts | null, tool: keyof typeof LOCK = "npm", files: Record<string, string> = {}): string {
  const d = path.join(scratch, `app${++n}`);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, LOCK[tool]), "lock\n");
  writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: "app", version: "1.0.0", ...(scripts ? { scripts } : {}) }));
  for (const [f, text] of Object.entries(files)) writeFileSync(path.join(d, f), text);
  return d;
}
/** A checkout with npm-installed modules, and a fresh copy of it without them. */
function pair(scripts: Scripts | null): { from: string; to: string } {
  const from = app(scripts);
  mkdirSync(path.join(from, "node_modules"));
  writeFileSync(path.join(from, "node_modules", ".package-lock.json"), "{}");
  return { from, to: app(scripts) };
}
/** An exec that makes the folder a `cp` would, and fails the commands that match. */
function fakeExec(fail?: RegExp) {
  const calls: { cmd: string; cwd: string; env?: NodeJS.ProcessEnv }[] = [];
  const exec = async (cmd: string, o: { cwd: string; env?: NodeJS.ProcessEnv }) => {
    calls.push({ cmd, cwd: o.cwd, env: o.env });
    if (cmd.startsWith("cp ")) mkdirSync(path.join(o.cwd, "node_modules"), { recursive: true });
    return { code: fail?.test(cmd) ? 1 : 0, stdout: "", stderr: "" };
  };
  return { calls, exec, cmds: () => calls.map((c) => (c.cmd.startsWith("cp ") ? "cp" : c.cmd)) };
}

test("PLA-381 #1: after a clone the app's postinstall runs in the copy, with the lockfile's tool", async () => {
  const { from, to } = pair({ postinstall: "prisma generate", build: "next build" });
  const f = fakeExec();
  assert.equal(await cloneModules(from, to, f.exec, "darwin"), true);
  assert.deepEqual(f.cmds(), ["cp", "npm run postinstall"]);
  assert.ok(f.calls.every((c) => c.cwd === to));
});

test("PLA-381 #1: a project without install scripts runs nothing more than the clone", async () => {
  for (const scripts of [null, { build: "next build", test: "vitest" }]) {
    const { from, to } = pair(scripts);
    const f = fakeExec();
    assert.equal(await cloneModules(from, to, f.exec, "darwin"), true);
    assert.deepEqual(f.cmds(), ["cp"]);
  }
});

test("PLA-381 #2: a failing script stops there and drops the clone, so the caller installs", async () => {
  const { from, to } = pair({ postinstall: "prisma generate", prepare: "husky" });
  const f = fakeExec(/postinstall/);
  assert.equal(await cloneModules(from, to, f.exec, "darwin"), false);
  assert.deepEqual(f.cmds(), ["cp", "npm run postinstall"]);
  assert.equal(existsSync(path.join(to, "node_modules")), false);
});

test("PLA-381 #2: the QA lane falls back to the install, and marks the folder only when something ended well", async () => {
  const env = { PATH: process.env.PATH, APP_URL: "x" };
  const lend = (f: ReturnType<typeof fakeExec>) => (from: string, to: string) => cloneModules(from, to, (c, o) => f.exec(c, { ...o, env }), "darwin");
  const ok = pair({ postinstall: "prisma generate" });
  const f1 = fakeExec(/postinstall/);
  assert.deepEqual(await ensureInstalled("a381", ok.from, ok.to, "npm ci", { exec: f1.exec, env, clone: lend(f1) }), { ok: true, how: "installed" });
  assert.deepEqual(f1.cmds(), ["cp", "npm run postinstall", "npm ci"]);
  assert.equal(installFresh(ok.to, "npm ci"), true);
  const bad = pair({ postinstall: "prisma generate" });
  const f2 = fakeExec(/postinstall|npm ci/);
  assert.equal((await ensureInstalled("a381", bad.from, bad.to, "npm ci", { exec: f2.exec, env, clone: lend(f2) })).ok, false);
  assert.equal(installFresh(bad.to, "npm ci"), false);
  assert.equal(existsSync(path.join(bad.to, "node_modules")), false);
});

test("PLA-381 #2: the lane's own clone runs the scripts with the app's values", { skip: needs({ platforms: ["darwin"] }) }, async () => {
  const { from, to } = pair({ postinstall: "prisma generate" });
  const f = fakeExec();
  const env = { DATABASE_URL: "postgresql://localhost/app" };
  assert.deepEqual(await ensureInstalled("a381", from, to, "npm ci", { exec: f.exec, env }), { ok: true, how: "cloned" });
  assert.equal(f.calls.find((c) => c.cmd === "npm run postinstall")?.env?.DATABASE_URL, env.DATABASE_URL);
});

test("PLA-381: each tool's own list of scripts, every one run once", () => {
  const all = Object.fromEntries(["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"].map((k) => [k, "true"]));
  // A script's own pre and post come with it.
  assert.deepEqual(installScriptCommands(app(all)), ["npm run install", "npm run prepublish", "npm run prepare"]);
  const pnpm = "pnpm --config.enable-pre-post-scripts=true run";
  assert.deepEqual(installScriptCommands(app(all, "pnpm")), [`${pnpm} install`, `${pnpm} prepare`]);
  assert.deepEqual(installScriptCommands(app(all, "yarn")), ["yarn run install", "yarn run prepublish", "yarn run prepare"]);
  // Yarn 2 and later: no prepare on install, and no pre or post with a run.
  assert.deepEqual(installScriptCommands(app(all, "yarn", { ".yarnrc.yml": "nodeLinker: node-modules\n" })), ["yarn run preinstall", "yarn run install", "yarn run postinstall"]);
  // Without the main script, pre and post are run by name.
  assert.deepEqual(installScriptCommands(app({ preinstall: "a", postinstall: "b" })), ["npm run preinstall", "npm run postinstall"]);
});

test("PLA-381: a project that turns install scripts off, or whose package.json cannot be read, runs none", () => {
  const s = { postinstall: "prisma generate" };
  assert.deepEqual(installScriptCommands(app(s, "npm", { ".npmrc": "ignore-scripts=true\n" })), []);
  assert.deepEqual(installScriptCommands(app(s, "pnpm", { "pnpm-workspace.yaml": "ignoreScripts: true\n" })), []);
  assert.deepEqual(installScriptCommands(app(s, "npm", { "package.json": "{ not json" })), []);
});

test("PLA-381: a copy marked before its scripts counted prepares itself again; one without scripts keeps its mark", () => {
  const plain = app({ build: "x" });
  const withScript = app({ build: "x", postinstall: "prisma generate" });
  const changed = app({ build: "x", postinstall: "prisma generate --sql" });
  const hash = (d: string) => installCommand(d, {})!.hash;
  assert.equal(hash(plain), hash(app(null)), "no install scripts: the mark is the one it always was");
  assert.notEqual(hash(withScript), hash(plain));
  assert.notEqual(hash(withScript), hash(changed));
  mkdirSync(path.join(plain, "node_modules"));
  markInstalled(plain, "npm ci");
  const old = readFileSync(path.join(plain, "node_modules", ".plania-install"), "utf8");
  mkdirSync(path.join(withScript, "node_modules"));
  writeFileSync(path.join(withScript, "node_modules", ".plania-install"), old);
  assert.equal(installFresh(plain, "npm ci"), true);
  assert.equal(installFresh(withScript, "npm ci"), false);
});

test("PLA-381: for real: a cloned copy holds the file its postinstall writes outside node_modules", { skip: needs({ platforms: ["darwin"] }) }, async () => {
  const { from, to } = pair({ postinstall: `node -e "require('fs').writeFileSync('generated.txt', 'ok')"` });
  assert.equal(await cloneModules(from, to), true);
  assert.equal(readFileSync(path.join(to, "generated.txt"), "utf8"), "ok");
});
