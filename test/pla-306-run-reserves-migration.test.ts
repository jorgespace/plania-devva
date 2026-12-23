// PLA-306: a build run's token has read and write but never ops (PLA-I76-1), and finish refuses a delivery whose migration
// number nobody reserved (PLA-I82-24). The run had no way to reserve it, so every run-built migration stuck. A token without
// ops now keeps reserve_sequence for name 'migration' on a ticket whose live claim is its own, and nothing more. A throwaway
// git repo in a temp folder, the throwaway test database, fake values only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { issueRunToken } = await import("../src/auth/run-tokens.js");
const { findToken } = await import("../src/auth/tokens.js");

type Json = Record<string, any>;
const P = { project: "micasa" };
const PR = "https://github.com/example/app/pull/306";
const RUN = { agent: "plania-runner", session_id: "run-pla-306" };
const OTHER = { agent: "test-agent", session_id: "s-other-306", machine: "ci" };
const pass = () => ({ kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", check_ns: [1] });

let run: Client;
let full: Client;
let raw: TestDb;
let closeDb: () => Promise<void>;
const root = mkdtempSync(path.join(tmpdir(), "plania-306-"));
const repo = path.join(root, "micasa");
mkdirSync(repo);
const oldRoot = process.env.PLANIA_PROJECTS_ROOT;
process.env.PLANIA_PROJECTS_ROOT = root;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString();
function commitFile(file: string) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), "select 1;\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", file);
}
async function call(c: Client, actor: Json, name: string, args: Json): Promise<Json> {
  const r = (await c.callTool({ name, arguments: { actor, ...args } })) as { isError?: boolean; content: { text: string }[] };
  let data: Json;
  try {
    data = JSON.parse(r.content[0]!.text);
  } catch {
    throw new Error(`${name}: ${r.content[0]!.text.slice(0, 400)}`);
  }
  return r.isError ? { __error: data.error, ...data } : data;
}
async function connect(opts: Parameters<typeof createMcpServer>[1], db: Parameters<typeof createMcpServer>[0]): Promise<Client> {
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db, opts).connect(s);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(c);
  return client;
}

before(async () => {
  git("init", "-q", "-b", "main");
  commitFile("drizzle/migrations/0046_base.sql");
  git("checkout", "-qb", "plania/run-306");
  commitFile("drizzle/migrations/0047_ver_juntos.sql");
  git("checkout", "-q", "main");
  raw = await resetTestDb();
  const { db, close } = makeDb();
  closeDb = close;
  // The run's server exactly as the bearer check builds it from a real run token: read and write, no ops.
  const identity = await findToken(db, await issueRunToken(db, "00000000-0000-4000-8000-000000000306"));
  assert.ok(identity?.runId, "a run token");
  assert.deepEqual([...identity.scopes].sort(), ["read", "write"]);
  run = await connect({ scopes: identity.scopes, identity }, db);
  full = await connect({}, db);
});

after(async () => {
  if (oldRoot === undefined) delete process.env.PLANIA_PROJECTS_ROOT;
  else process.env.PLANIA_PROJECTS_ROOT = oldRoot;
  await run.close();
  await full.close();
  await closeDb();
  await raw.end();
  rmSync(root, { recursive: true, force: true });
});

test("PLA-306 #1: a run token lists reserve_sequence and no other ops tool", async () => {
  const names = (await run.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes("reserve_sequence"));
  for (const t of ["set_env", "set_metric", "lease_resource", "release_resource", "consume"]) assert.ok(!names.includes(t), `${t} stays hidden`);
});

test("PLA-306 #2: a run reserves its own migration number and finishes; anything wider is refused", async () => {
  const mine = await call(full, OTHER, "create_task", { ...P, title: "Ver juntos", scope: "s", checks: ["works"], status: "Ready" });
  const theirs = await call(full, OTHER, "create_task", { ...P, title: "Otra cosa", scope: "s", checks: ["works"], status: "Ready" });
  const started = await call(run, RUN, "start", { ...P, key: mine.key, workspace: { worktree_path: repo, branch: "plania/run-306" } });
  assert.ok(!started.__error, JSON.stringify(started));
  await call(full, OTHER, "start", { ...P, key: theirs.key, workspace: { worktree_path: repo, branch: "jl/otra-306" } });

  // Before reserving, finish says so (the dead end the run used to hit).
  const stuck = await call(run, RUN, "finish", { ...P, key: mine.key, result: pass(), pr_url: PR, branch: "plania/run-306" });
  assert.equal(stuck.__error, "MIGRATION_NOT_RESERVED", JSON.stringify(stuck));

  // Wider than its own migration number: refused, nothing written.
  const other = await call(run, RUN, "reserve_sequence", { ...P, name: "migration", task_key: theirs.key });
  assert.equal(other.__error, "RESERVE_NOT_ALLOWED", JSON.stringify(other));
  assert.equal(other.reason, "not_your_ticket");
  const port = await call(run, RUN, "reserve_sequence", { ...P, name: "port", task_key: mine.key });
  assert.equal(port.__error, "RESERVE_NOT_ALLOWED", JSON.stringify(port));
  assert.equal(port.reason, "not_migration");
  assert.equal((await raw.query(`select 1 from sequence_reservations`)).rowCount, 0);

  // Its own ticket, its own number: reserved, and finish goes through.
  const r = await call(run, RUN, "reserve_sequence", { ...P, name: "migration", task_key: mine.key, value: 47 });
  assert.equal(r.value, "0047", JSON.stringify(r));
  const ok = await call(run, RUN, "finish", { ...P, key: mine.key, result: pass(), pr_url: PR, branch: "plania/run-306" });
  assert.ok(!ok.__error, JSON.stringify(ok));
  assert.equal(ok.status, "In review");

  // A claim that has lapsed is not the run's any more.
  const later = await call(full, OTHER, "create_task", { ...P, title: "Tarde", scope: "s", checks: ["works"], status: "Ready" });
  await call(run, RUN, "start", { ...P, key: later.key, workspace: { worktree_path: repo, branch: "jl/tarde-306" } });
  await raw.query(`update tasks set lease_until = now() - interval '1 minute' where key = $1`, [later.key]);
  const lapsed = await call(run, RUN, "reserve_sequence", { ...P, name: "migration", task_key: later.key });
  assert.equal(lapsed.__error, "RESERVE_NOT_ALLOWED", JSON.stringify(lapsed));

  // The full-scope path is unchanged: any ticket, any name.
  const any = await call(full, OTHER, "reserve_sequence", { ...P, name: "port", task_key: theirs.key });
  assert.ok(!any.__error, JSON.stringify(any));
});
