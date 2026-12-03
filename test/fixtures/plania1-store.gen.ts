// PLA-I3-20: writes test/fixtures/plania1-store.jsonl (the commit log of a store written by Plania 1's code) and
// plania1-store.state.json (the rows that log folds to), for test/plania1-store.test.ts: Plania 2 starts on a copy of a
// Plania 1 store.
//
// The committed fixture was made by running this file on main's code (cd0b7c0f, Plania 1), from a detached worktree
// of main, against a t_* lobe of the test engine:
//   git worktree add --detach .claude/worktrees/p1 main
//   cp test/fixtures/plania1-store.gen.ts .claude/worktrees/p1/test/fixtures/
//   cd .claude/worktrees/p1 && pnpm install --frozen-lockfile
//   DEVVA_PORT=... DEVVA_TOKEN_FILE=... node --import tsx test/fixtures/plania1-store.gen.ts
//   cp test/fixtures/plania1-store.jsonl test/fixtures/plania1-store.state.json <this checkout>/test/fixtures/
//   cd - && git worktree remove .claude/worktrees/p1
// It drives Plania 1 the way its users do: MCP tools for the plan, and rows for what the runner and the pollers write
// (a run, a merge). Running it on newer code would record that code's log instead, which is not what the test is about.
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
const A = { agent: "Claude Code", session_id: "p1-session", machine: "mac", model: "fixture" };
const PO = { agent: "Claude Code", session_id: "p1-po", machine: "mac", model: "fixture" };

const store = await resetTestStore();
const { db, close } = makeDb();
const server = createMcpServer(db);
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
const client = new Client({ name: "fixture", version: "1" });
await client.connect(ct);
async function call(name: string, args: Json, actor: Json = A): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { actor, ...args } })) as { isError?: boolean; content: { text: string }[] };
  if (r.isError) throw new Error(`${name}: ${r.content[0]!.text}`);
  return JSON.parse(r.content[0]!.text) as Json;
}

const P = "workia";
const pid = await store.projectId(P);
await call("set_project", { project: P, version: (await call("get_project", { project: P })).version, body: "Workia: the fixture's product.", rules: "Spanish on screen.", settings: { github: { repo: "example/workia" }, branch_pattern: "^plania/[a-z0-9-]+$" } });

// An idea, an initiative with tickets in several statuses, and a standalone ticket.
const idea = await call("create_task", { project: P, kind: "idea", title: "Una idea del dueño", scope: "Que el cliente vea su pedido." }, PO);
const ini = await call("create_task", { project: P, kind: "initiative", title: "Pedidos visibles", scope: "The order page.", integration_branch: "plania/pedidos" }, PO);
const tk = async (title: string, extra: Json = {}) =>
  (await call("create_task", { project: P, parent_key: ini.key, title, work_type: "code", scope: `Do ${title}.`, checks: ["It works", "It is tested"], ...extra }, PO)).key as string;
const backlog = await tk("Backlog ticket");
await call("set_task", { project: P, key: backlog, status: "Backlog", version: (await call("get_task", { project: P, key: backlog })).version }, PO);
const ready = await tk("Ready ticket", { phase: 1 });
await call("set_task", { project: P, key: ready, status: "Ready", version: (await call("get_task", { project: P, key: ready })).version }, PO);
const working = await tk("Ticket in progress", { phase: 2 });
const review = await tk("Ticket in review", { phase: 3 });
const merged = await tk("Merged ticket", { phase: 4 });
const asking = await tk("Ticket waiting on the owner", { phase: 5 });
const blocked = await tk("Blocked ticket", { phase: 6, blocked_by: [{ type: "task", task: ready }] });
const standalone = (await call("create_task", { project: P, title: "Standalone research", work_type: "research", scope: "Look around.", checks: ["A doc"] }, PO)).key as string;
void blocked;

// A claim that is still held, with a note, a comment and a heartbeat.
await call("start", { project: P, key: working, workspace: { branch: "plania/pedidos", worktree_path: "/Users/owner/wt/pedidos" }, ttl_minutes: 240 });
await call("set_task", { project: P, key: working, note: "Half done: the list renders, the detail does not yet (ñ, «comillas»)." });
await call("comment", { project: P, key: working, body: "Una nota para el equipo." });

// A delivery: claimed, evidence, finish → In review.
await call("start", { project: P, key: review, workspace: { branch: "plania/pedidos", worktree_path: "/Users/owner/wt/pedidos" } });
await call("add_result", { project: P, key: review, kind: "unit", verdict: "pass", cite: "pnpm test: 12 pass", check_ns: [1, 2], commit: "abcdef1", counts: { pass: 12, fail: 0 } });
await call("finish", { project: P, key: review, branch: "plania/pedidos", pr_url: "https://github.com/example/workia/pull/7", result: { kind: "test", verdict: "pass", cite: "pnpm test: 12 pass", commit: "abcdef1" } });

// Another delivery that the pollers then see merged (written as rows, as they do).
await call("start", { project: P, key: merged, workspace: { branch: "plania/pedidos", worktree_path: "/Users/owner/wt/pedidos" } });
await call("finish", { project: P, key: merged, branch: "plania/pedidos", pr_url: "https://github.com/example/workia/pull/6", result: { kind: "test", verdict: "pass", cite: "pnpm test: 9 pass", commit: "abcdef0", check_ns: [1, 2] } });
const m = await store.get("tasks", { projectId: pid, key: merged });
await store.fix(async (uow) => {
  await uow.update("tasks", { id: m!.id }, { status: "Merged", statusChangedAt: uow.now, version: m!.version + 1, updatedAt: uow.now });
  await uow.insert("events", { projectId: pid, taskId: m!.id, taskKey: merged, type: "task.status", actor: { agent: "plania", session_id: "system" }, payload: { from: "In review", to: "Merged", reason: "pr merged" } });
});

// A question the owner has not answered (the ticket waits in Needs owner), a pinned decision, a doc, tokens.
await call("ask", { project: P, key: asking, question: "¿Mostramos el total con impuestos?", options: ["Sí", "No"] }, PO);
await call("add_decision", { project: P, text: "Orders are read from the shop's API, never scraped.", pin: true, task_key: ini.key }, PO);
await call("attach_doc", { project: P, key: ini.key, title: "Plan de pedidos", markdown: "# Plan\n\n- Lista\n- Detalle\n" }, PO);
await call("report_tokens", { project: P, agent: "taller", run_id: "fixture-run-1", task_key: review, model: "claude-opus", input: 1200, output: 340, cache_read: 50000, cache_create: 800 });

// What the runner writes for a run: queued, running, ended (ok), on the ticket in review.
const agent = await storeOf(db).read((r) => r.get("agents", { slug: "taller" }));
await store.fix(async (uow) => {
  const a = agent ?? (await uow.insert("agents", { slug: "fixture-taller", name: "Taller", role: "taller", projectId: null } as never));
  const run = await uow.insert("agentRuns", { agentId: a.id, projectId: pid, taskKey: review, role: "taller", status: "queued" });
  await uow.update("agentRuns", { id: run.id }, { status: "running", startedAt: uow.now, pid: 4242 });
  await uow.update("agentRuns", { id: run.id }, { status: "ok", endedAt: uow.now, inputTokens: 1200, outputTokens: 340, summary: "Delivered the list." });
});
// A setting the screen keeps (the owner's display name) and a machine_state value.
await store.fix(async (uow) => {
  if (await uow.get("ownerProfile", { id: 1 })) await uow.update("ownerProfile", { id: 1 }, { displayName: "Dueño" });
  else await uow.insert("ownerProfile", { id: 1, displayName: "Dueño" });
  await uow.insert("machineState", { key: "fixture.plania1", value: { written_by: "main", at: "2026-12-03" } });
});
void idea;
void standalone;

const devva = storeOf(db) as unknown as { dump(): Promise<string>; fingerprint(): Promise<Map<string, string>>; commits: number };
const dump = await devva.dump();
const rows = Object.fromEntries([...(await devva.fingerprint()).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
writeFileSync(path.join(import.meta.dirname, "plania1-store.jsonl"), dump);
writeFileSync(path.join(import.meta.dirname, "plania1-store.state.json"), JSON.stringify({ commits: devva.commits, keys: { idea: idea.key, initiative: ini.key, backlog, ready, working, review, merged, asking, blocked, standalone }, rows }, null, 1) + "\n");
console.log(`wrote ${devva.commits} commits, ${Object.keys(rows).length} rows`);
await client.close();
await close();
await store.end();
