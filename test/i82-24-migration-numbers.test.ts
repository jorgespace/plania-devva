// PLA-I82-24 (guided test 4): two builds both added migration 0014 and renumbered by hand; the project's counter still said
// 0001 while the repo was at 0016. The counter now starts after the highest migration file in the repo, and finish refuses
// a delivery that adds a migration whose number its ticket has not reserved. A throwaway git repo in a temp folder, the
// test file's own store lobes, fake values only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const seq = await import("../src/mcp/sequences.js");

type Json = Record<string, any>;
const A = { agent: "test-agent", session_id: "s-i82-24", machine: "ci" };
const P = { project: "micasa" };
const PR = "https://github.com/example/app/pull/24";
const pass = () => ({ kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", check_ns: [1] });

let client: Client;
let store: TestStore;
let closeDb: () => Promise<void>;
const root = mkdtempSync(path.join(tmpdir(), "plania-i82-24-"));
const repo = path.join(root, "micasa");
mkdirSync(repo);
const oldRoot = process.env.PLANIA_PROJECTS_ROOT;
process.env.PLANIA_PROJECTS_ROOT = root;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString();
function commitFile(file: string, body: string) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), body);
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", file);
}
async function call(name: string, args: Json): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { actor: A, ...args } })) as { isError?: boolean; content: { text: string }[] };
  const data = JSON.parse(r.content[0]!.text);
  return r.isError ? { __error: data.error, ...data } : data;
}
async function ticket(title: string, branch: string): Promise<string> {
  const t = await call("create_task", { ...P, title, scope: "s", checks: [`${title} works`], status: "Ready" });
  await call("start", { ...P, key: t.key, workspace: { worktree_path: repo, branch } });
  return t.key;
}

before(async () => {
  git("init", "-q", "-b", "main");
  commitFile("README.md", "base\n");
  for (const n of ["0001_init", "0015_citas", "0016_pagos"]) commitFile(`drizzle/migrations/${n}.sql`, "select 1;\n");
  for (const [branch, file] of [
    ["jl/una", "drizzle/migrations/0017_agenda.sql"],
    ["jl/otra", "drizzle/migrations/0017_catalogo.sql"],
    ["jl/sin", "src/app/page.tsx"],
  ] as const) {
    git("checkout", "-qb", branch);
    commitFile(file, "select 1;\n");
    git("checkout", "-q", "main");
  }
  store = await resetTestStore();
  const { db, close } = makeDb();
  closeDb = close;
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(s);
  client = new Client({ name: "test", version: "0" });
  await client.connect(c);
});

after(async () => {
  if (oldRoot === undefined) delete process.env.PLANIA_PROJECTS_ROOT;
  else process.env.PLANIA_PROJECTS_ROOT = oldRoot;
  await client.close();
  await closeDb();
  rmSync(root, { recursive: true, force: true });
});

test("PLA-I82-24 #1: what counts as a migration file and the highest one in a checkout", () => {
  assert.equal(seq.migrationNumberOf("drizzle/migrations/0014_citas.sql"), 14);
  assert.equal(seq.migrationNumberOf("supabase/migrations/20261201120000_x.sql"), null, "timestamps never collide");
  assert.equal(seq.migrationNumberOf("src/lib/0014_util.ts"), null, "not under a migrations folder");
  assert.equal(seq.migrationNumberOf("+++ b/drizzle/migrations/0014_x.sql"), null);
  const fake: Record<string, string[]> = { [path.join("/r", "drizzle/migrations")]: ["0001_a.sql", "0016_b.sql", "meta"], [path.join("/r", "migrations")]: ["003-c.sql"] };
  assert.equal(
    seq.highestMigrationIn("/r", (d) => {
      if (!fake[d]) throw new Error("ENOENT");
      return fake[d]!;
    }),
    16,
  );
  assert.equal(seq.highestMigrationIn("/nowhere"), null);
});

test("PLA-I82-24 #2: the counter starts after the repo's highest migration; a delivery must hold its number", async () => {
  // The repo is at 0016: the first reservation is 0017, not 0001.
  const una = await ticket("Agenda", "jl/una");
  const r = await call("reserve_sequence", { ...P, name: "migration", task_key: una });
  assert.equal(r.value, "0017", JSON.stringify(r));

  // The second build added 0017 too, without reserving: refused, with the way out.
  const otra = await ticket("Catálogo", "jl/otra");
  const taken = await call("finish", { ...P, key: otra, result: pass(), pr_url: PR, branch: "jl/otra" });
  assert.equal(taken.__error, "MIGRATION_NUMBER_TAKEN", JSON.stringify(taken));
  assert.deepEqual(taken.files, ["drizzle/migrations/0017_catalogo.sql"]);
  assert.deepEqual(taken.held_by, [{ number: 17, task_key: una }]);
  assert.match(taken.hint, /reserve_sequence/);
  assert.equal((await call("get_task", { ...P, key: otra })).status, "In progress", "nothing was written");

  // The first build holds 0017: it finishes.
  const ok = await call("finish", { ...P, key: una, result: pass(), pr_url: PR, branch: "jl/una" });
  assert.ok(!ok.__error, JSON.stringify(ok));
  assert.equal(ok.status, "In review");

  // A number nobody reserved: refused with a hint naming the number.
  const projectId = await store.projectId("micasa");
  await store.fix((uow) => uow.delete("sequenceReservations", { projectId }));
  const free = await call("finish", { ...P, key: otra, result: pass(), pr_url: PR, branch: "jl/otra" });
  assert.equal(free.__error, "MIGRATION_NOT_RESERVED", JSON.stringify(free));
  assert.deepEqual(free.numbers, [17]);
  assert.match(free.hint, new RegExp(`task_key: '${otra}'`));
  await call("reserve_sequence", { ...P, name: "migration", task_key: otra, value: 17 });
  const after = await call("finish", { ...P, key: otra, result: pass(), pr_url: PR, branch: "jl/otra" });
  assert.ok(!after.__error, JSON.stringify(after));

  // A delivery with no migration is not asked anything.
  const sin = await ticket("Portada", "jl/sin");
  const plain = await call("finish", { ...P, key: sin, result: pass(), pr_url: PR, branch: "jl/sin" });
  assert.ok(!plain.__error, JSON.stringify(plain));
});
