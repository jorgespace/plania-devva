// PLA-I100-3: a run's shell has the project's tools. The folders of node, npm, npx, the project's package manager, gh
// and Postgres's client programs are looked for on the machine (a fake disk here) and appended to the run's PATH by
// the run environment builder; nothing a machine's PATH already has is shadowed, and no machine's folder is written
// into the kit. No database.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { needs } from "./platform.js";

const { runTools, runToolDirs, RUN_TOOLS } = await import("../src/runner/run-path.js");
const { runEnv } = await import("../src/runner/run-env.js");
const { childEnv } = await import("../src/runner/process.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-i100-3-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// A machine's disk as a set of files; a folder exists when a file is in it.
const disk = (files: string[]) => {
  const set = new Set(files);
  const dirs = new Set(files.map((f) => path.posix.dirname(f)));
  return (p: string) => set.has(p) || dirs.has(p);
};
// A Mac whose service starts with the bare system PATH: Node from a version manager, Homebrew's gh, Postgres 17.
const NODE = "/Users/someone/.nvm/versions/node/v22.11.0/bin";
const MAC = [`${NODE}/node`, `${NODE}/npm`, `${NODE}/npx`, `${NODE}/pnpm`, "/opt/homebrew/bin/gh", "/opt/homebrew/opt/postgresql@17/bin/psql", "/opt/homebrew/opt/postgresql@17/bin/createdb", "/opt/homebrew/opt/postgresql@17/bin/pg_dump", "/usr/bin/git"];
const BARE = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: "/Users/someone" } as NodeJS.ProcessEnv;
const mac = (files = MAC, extra: Record<string, unknown> = {}) => ({ exists: disk(files), execPath: `${NODE}/node`, platform: "darwin" as const, major: 17, ...extra });

test("check 1: on a bare service PATH every tool is found and its folder is appended to the run's PATH", { skip: needs({ posix: true }) }, () => {
  const t = runTools(BARE, mac());
  assert.deepEqual(t.missing, []);
  assert.equal(t.found.node, `${NODE}/node`);
  assert.equal(t.found.npm, `${NODE}/npm`);
  assert.equal(t.found.gh, "/opt/homebrew/bin/gh");
  assert.equal(t.found.createdb, "/opt/homebrew/opt/postgresql@17/bin/createdb");
  assert.deepEqual(t.dirs, [NODE, "/opt/homebrew/opt/postgresql@17/bin", "/opt/homebrew/bin"]);
  // The run environment builder: what PATH had first, then the tools' folders, once each.
  const env = runEnv({ ...BARE, DATABASE_URL: "postgres://x", SESSION_SECRET: "s" }, { toolDirs: t.dirs });
  assert.equal(env.PATH, `/usr/bin:/bin:/usr/sbin:/sbin:${NODE}:/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin`);
  for (const tool of [...RUN_TOOLS, "gh"]) assert.ok(env.PATH!.split(":").includes(path.posix.dirname(t.found[tool]!)), `${tool} is on the run's PATH`);
  assert.equal(env.DATABASE_URL, undefined, "still an allow-list");
  // A run's own PATH entries (the heavy-work queue's wrappers) stay first; the tools go last.
  const heavy = childEnv(BARE, { PATH: `/work/.plania-heavy/bin:${BARE.PATH}`, PLANIA_RUNNER_TOKEN: "t" }, [], t.dirs);
  assert.ok(heavy.PATH!.startsWith("/work/.plania-heavy/bin:/usr/bin:"));
  assert.ok(heavy.PATH!.endsWith(":/opt/homebrew/bin"));
  // Without tool folders the builder is what it was.
  assert.equal(runEnv(BARE).PATH, BARE.PATH);
  assert.equal(childEnv(BARE).PATH, BARE.PATH);
});

test("check 1: what PATH already has is left alone, and the project's package manager is looked for", { skip: needs({ posix: true }) }, () => {
  // A PATH that already finds everything: nothing is added.
  const full = { ...BARE, PATH: `${NODE}:/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/bin:/bin` };
  assert.deepEqual(runTools(full, mac()).dirs, []);
  assert.equal(runEnv(full, { toolDirs: runTools(full, mac()).dirs }).PATH, full.PATH);
  // A machine's own choice wins: a node on PATH is the one found, not the server's.
  const own = runTools({ ...BARE, PATH: "/custom/bin:/usr/bin" }, mac([...MAC, "/custom/bin/node", "/custom/bin/npm"]));
  assert.equal(own.found.node, "/custom/bin/node");
  assert.equal(own.found.npm, "/custom/bin/npm");
  assert.ok(!own.dirs.includes("/custom/bin"));
  // The lockfile names the package manager; its folder is added when it is somewhere else.
  const repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  const files = [...MAC.filter((f) => !f.endsWith("/pnpm")), "/Users/someone/Library/pnpm/pnpm"];
  const withPm = runTools({ ...BARE, PNPM_HOME: "/Users/someone/Library/pnpm" }, mac(files, { dir: repo }));
  assert.equal(withPm.found.pnpm, "/Users/someone/Library/pnpm/pnpm");
  assert.ok(withPm.dirs.includes("/Users/someone/Library/pnpm"));
  assert.equal(runTools(BARE, mac(files)).found.pnpm, undefined, "no checkout: npm is the package manager");
  // A package manager the machine lacks is not one of the machine check's own; it is simply not found.
  assert.deepEqual(runTools(BARE, mac(files, { dir: repo })).missing, []);
});

test("check 2: each tool the machine lacks is named", { skip: needs({ posix: true }) }, () => {
  assert.deepEqual(runTools(BARE, mac(MAC.filter((f) => !f.endsWith("/createdb")))).missing, ["createdb"]);
  assert.deepEqual(runTools(BARE, mac(MAC.filter((f) => !/\/(npm|npx|psql)$/.test(f)))).missing, ["npm", "npx", "psql"]);
  // gh and pg_dump have their own items in the machine check: not named here.
  assert.deepEqual(runTools(BARE, mac(MAC.filter((f) => !/\/(gh|pg_dump)$/.test(f)))).missing, []);
  // Linux: the system's own folders.
  const linux = ["/usr/bin/node", "/usr/bin/npm", "/usr/bin/npx", "/usr/lib/postgresql/16/bin/psql", "/usr/lib/postgresql/16/bin/createdb", "/usr/bin/gh"];
  const l = runTools({ PATH: "/usr/bin:/bin", HOME: "/home/someone" }, { exists: disk(linux), execPath: "/usr/bin/node", platform: "linux", major: 16 });
  assert.deepEqual(l.missing, []);
  assert.deepEqual(l.dirs, ["/usr/lib/postgresql/16/bin"]);
  // PLANIA_PG_BIN names the folder of Postgres's programs.
  const named = runTools({ ...BARE, PLANIA_PG_BIN: "/srv/pg/bin" }, mac([...MAC.filter((f) => !f.includes("postgresql@17")), "/srv/pg/bin/psql", "/srv/pg/bin/createdb"]));
  assert.equal(named.found.createdb, "/srv/pg/bin/createdb");
  assert.deepEqual(named.missing, []);
});

test("the runner and a remote worker start every run with those folders, looked for on their own machine", () => {
  const read = (p: string) => readFileSync(path.join(import.meta.dirname, "..", p), "utf8");
  const run = read("src/runner/runner.ts");
  assert.match(run, /const toolDirs = place \? \[\] : \(deps\.toolDirs \?\? runToolDirs\)\(env, cwd\);/);
  assert.match(run, /childEnv\(env, memoryEnv, \[\], toolDirs\)/);
  assert.match(run, /projectEnvNames\(project\.settings\), toolDirs\);/);
  assert.match(read("src/runner/remote-worker.ts"), /childEnv\(env, launch\.env, launch\.env_names \?\? \[\], \(this\.cfg\.toolDirs \?\? runToolDirs\)\(env, launch\.cwd\)\)/);
  assert.match(read("src/machine-check/index.ts"), /runTools\(env\)\.missing\.filter\(/);
  // This machine, for real: the look answers with folders that exist, and twice gives the same list.
  const real = runToolDirs({ PATH: "/usr/bin:/bin", HOME: process.env.HOME });
  assert.ok(real.every((d: string) => statSync(d).isDirectory()));
  assert.deepEqual(runToolDirs({ PATH: "/usr/bin:/bin", HOME: process.env.HOME }), real);
});

test("PLA-291: a run's start looks once per package manager, not once per folder; lockfiles are only looked for", () => {
  let looks = 0;
  const look = ((base: NodeJS.ProcessEnv, deps: { pm?: string }) => {
    looks += 1;
    return { found: {}, missing: [], dirs: [`/tools/${deps.pm}`] };
  }) as never;
  const env = { PATH: `/pla-291/${Date.now()}`, HOME: "/Users/someone" } as NodeJS.ProcessEnv;
  const folder = (name: string, lock: string | null) => {
    const d = path.join(scratch, name);
    mkdirSync(d, { recursive: true });
    if (lock) writeFileSync(path.join(d, lock), "x".repeat(1024));
    return d;
  };
  // Three tickets' folders of one pnpm project, a scratch folder with no lockfile, and no folder at all.
  const pnpm = ["pla-291-a", "pla-291-b", "pla-291-c"].map((n) => folder(n, "pnpm-lock.yaml"));
  for (const d of pnpm) assert.deepEqual(runToolDirs(env, d, look), ["/tools/pnpm"]);
  assert.equal(looks, 1, "every folder of the project shares one look");
  assert.deepEqual(runToolDirs(env, folder("pla-291-scratch", null), look), ["/tools/npm"]);
  assert.deepEqual(runToolDirs(env, null, look), ["/tools/npm"]);
  assert.equal(looks, 2, "npm is one more look, shared by a folder with no lockfile and none at all");
  // runTools takes the package manager it is given over the folder's.
  assert.equal(runTools(BARE, mac(MAC, { dir: pnpm[0], pm: "npm" })).found.pnpm, undefined);
  assert.match(readFileSync(path.join(import.meta.dirname, "..", "src/runner/run-path.ts"), "utf8"), /packageManagerOf\(dir, present\)/);
});

test("no machine's folder is written into the kit", () => {
  const root = path.join(import.meta.dirname, "..", "kit");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(md|json|txt|ya?ml|mjs|ts|sh)$/.test(e.name)) files.push(p);
    }
  };
  walk(root);
  assert.ok(files.length > 5);
  const hits = files.filter((f) => /\/opt\/homebrew|\/usr\/local\/(bin|opt)|\.nvm\/versions|\/Users\/[a-z]/.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits.map((f) => path.relative(root, f)), []);
});
