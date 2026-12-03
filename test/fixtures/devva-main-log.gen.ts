// PLA-I3-3: writes test/fixtures/devva-main-log.jsonl (a dump of a commit log) and devva-main-log.state.json (the
// rows that log folds to), for test/store-devva-snapshots.test.ts check "a log written by main's code boots unchanged".
//
// The committed fixture was made by running this file on main's code (fb7b45fd, before PLA-I3-3), against a
// t_* lobe of a test engine:
//   node --import tsx test/fixtures/devva-main-log.gen.ts
// Running it again on newer code would record that code's log instead, which is not what the test is about.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestStore, useTestEnv } from "../helpers.js";

useTestEnv();
const { makeDb } = await import("../../src/db/client.js");
const { createMcpServer } = await import("../../src/mcp/register.js");
const { storeOf } = await import("../../src/store/port.js");

type Json = Record<string, any>;
const A = { agent: "fixture", session_id: "fixture-1", machine: "ci" };

const store = await resetTestStore();
const { db, close } = makeDb();
const server = createMcpServer(db);
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
const client = new Client({ name: "fixture", version: "1" });
await client.connect(ct);
async function call(name: string, args: Json): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { actor: A, ...args } })) as { isError?: boolean; content: { text: string }[] };
  if (r.isError) throw new Error(`${name}: ${r.content[0]!.text}`);
  return JSON.parse(r.content[0]!.text) as Json;
}

const P = "workia";
const pid = await store.projectId(P);
const ini = await call("create_task", { project: P, kind: "initiative", title: "Fixture initiative", scope: "x" });
const t1 = await call("create_task", { project: P, parent_key: ini.key, phase: 1, title: "Fixture ticket", work_type: "code", scope: "x", checks: ["a", "b"] });
const t2 = await call("create_task", { project: P, title: "Standalone", work_type: "research", scope: "y", checks: ["c"] });
await call("start", { project: P, key: t1.key, workspace: { branch: "plania/fix-1", worktree_path: "/tmp/fix" } });
await call("add_decision", { project: P, text: "A pinned decision" });
await call("set_task", { project: P, key: t2.key, note: "a note with Ã± and Â«quotesÂ»" });
await call("add_result", { project: P, key: t1.key, kind: "unit", verdict: "pass", cite: "fixture: 3 pass", check_ns: [1, 2], commit: "abcdef1", counts: { pass: 3, fail: 0 } });
// A run's life and a ticket's moves written as rows, as the runner and the pollers do: queued, running, ended; In
// review, Merged.
const agent = await storeOf(db).read((r) => r.get("agents", { slug: "taller" }));
await store.fix(async (uow) => {
  const a = agent ?? (await uow.insert("agents", { slug: "fixture-agent", name: "Fixture", role: "taller", projectId: null } as never));
  const run = await uow.insert("agentRuns", { agentId: a.id, projectId: pid, taskKey: t1.key, role: "taller", status: "queued" });
  await uow.update("agentRuns", { id: run.id }, { status: "running", startedAt: uow.now, pid: 4242 });
  await uow.update("agentRuns", { id: run.id }, { status: "ok", endedAt: uow.now, inputTokens: 12345678901, summary: "done" });
});
const task = await store.get("tasks", { projectId: pid, key: t1.key });
await store.fix((uow) => uow.update("tasks", { id: task!.id }, { status: "In review", prUrl: "https://github.com/x/y/pull/1" }));
await store.fix((uow) => uow.update("tasks", { id: task!.id }, { status: "Merged" }));
await store.fix((uow) => uow.delete("machineState", { key: "nope" }));
await store.fix((uow) => uow.insert("machineState", { key: "fixture.k", value: { big: 1, at: "2026-01-01" } }));

const devva = storeOf(db) as unknown as { dump(): Promise<string>; fingerprint(): Promise<Map<string, string>>; commits: number };
const dump = await devva.dump();
const rows = Object.fromEntries([...(await devva.fingerprint()).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
writeFileSync(path.join(import.meta.dirname, "devva-main-log.jsonl"), dump);
writeFileSync(path.join(import.meta.dirname, "devva-main-log.state.json"), JSON.stringify({ commits: devva.commits, rows }, null, 1) + "\n");
console.log(`wrote ${devva.commits} commits, ${Object.keys(rows).length} rows`);
await client.close();
await close();
await store.end();
