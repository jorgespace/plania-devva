// PLA-I3-20: Plania 2 starts on a copy of a Plania 1 store. test/fixtures/plania1-store.jsonl is the commit log of a
// store written by main's code (test/fixtures/plania1-store.gen.ts says how it was made and how to make it again): a
// project with settings, an idea, an initiative, tickets in Backlog, Ready, In progress (claimed), In review, Merged,
// Needs owner and Blocked, events, an agent run, reported tokens, a pinned decision, a doc, an open question.
// The log is written into this file's own t_* lobes record for record, as main's commit() writes it; then the server's
// own boot (openStore) opens it, and the old screen's reads and the MCP tools run on it. It needs a running devva engine.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { useTestEnv } from "./helpers.js";

useTestEnv();
// This file's own lobes, as test/helpers.ts names them; openStore() reads the prefix from the environment.
const prefix = `t_${createHash("sha1").update(`${import.meta.dirname}|${process.argv[1] ?? ""}|p1`).digest("hex").slice(0, 10)}`;
process.env.PLANIA_DEVVA_PREFIX = prefix;
process.env.PLANIA_DEVVA_SNAPSHOT_EVERY = "0";

const { DevvaStore, loadClient } = await import("../src/store/devva.js");
const { openStore } = await import("../src/store/open.js");
const { makeDb, useDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { tableNames, columnsOf } = await import("../src/store/meta.js");
const { storeOf } = await import("../src/store/port.js");
const { completeStored } = await import("../src/store/defaults.js");

type Json = Record<string, any>;
// A row main wrote lacks the columns added since; the store fills them when it reads the row (completeStored), so the
// fixture's rows are compared with them filled in.
const completed = (rows: Record<string, string>) =>
  Object.fromEntries(Object.entries(rows).map(([pk, row]) => [pk, JSON.stringify(completeStored(pk.slice(0, pk.indexOf(":")) as Parameters<typeof completeStored>[0], JSON.parse(row)))]));
const FIXTURE = path.resolve(import.meta.dirname, "fixtures", "plania1-store.jsonl");
const STATE = path.resolve(import.meta.dirname, "fixtures", "plania1-store.state.json");
const text = readFileSync(FIXTURE, "utf8");
type Keys = { idea: string; initiative: string; backlog: string; ready: string; working: string; review: string; merged: string; asking: string; blocked: string; standalone: string };
const want = JSON.parse(readFileSync(STATE, "utf8")) as { commits: number; keys: Keys; rows: Record<string, string> };
const K = want.keys;
const P = "workia";
const A = { agent: "Claude Code", session_id: "p2-session", machine: "ci", model: "test" };

type Store = Awaited<ReturnType<typeof DevvaStore.open>>;
let store: Store;
let client: Client;
let cookie: string;

async function call(name: string, args: Json): Promise<Json> {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const body = r.content[0]!.text;
  if (!body.startsWith("{") && !body.startsWith("[")) return { __error: "INVALID_INPUT", text: body };
  const data = JSON.parse(body);
  return r.isError ? { __error: data.error, ...data } : data;
}
const get = (p: string) => app.request(p, { headers: { cookie } });
const tableOfKey = (k: string) => k.slice(0, k.indexOf(":"));

async function empty(): Promise<void> {
  const s = await DevvaStore.open({ prefix, snapshotEvery: 0 });
  await s.purge();
  s.close();
}

before(async () => {
  await empty();
  // Main's log, written to the log lobe as main's commit() writes it: {cid, seq, nonce, body}.
  const lines = text.trim().split("\n");
  assert.equal(lines.length - 1, want.commits);
  const db = await (await loadClient({ prefix }))();
  try {
    for (const body of lines.slice(1)) {
      const c = JSON.parse(body) as { seq: number; nonce: string };
      await db.execute(`PUT {cid: $cid, seq: $seq, nonce: $nonce, body: $body} IN "${prefix}_log"`, { cid: `c${String(c.seq).padStart(12, "0")}`, seq: c.seq, nonce: c.nonce, body });
    }
  } finally {
    db.close();
  }
  // The server's own boot.
  store = await openStore();
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await createMcpServer(makeDb().db).connect(st);
  client = new Client({ name: "p1-store", version: "1" });
  await client.connect(ct);
  cookie = `${SESSION_COOKIE}=${createSession()}`;
});

after(async () => {
  await client?.close();
  useDb(null);
  await store?.idle();
  store?.close();
  await empty();
});

describe("Plania 2 on a store written by Plania 1", () => {
  test("it boots: every commit replayed, nothing rewritten, no fixed row added, the log untouched", async () => {
    assert.equal(store.commits, want.commits, "no commit was added at boot");
    assert.equal(store.recovered.replayed, want.commits);
    assert.equal(store.recovered.fromSnapshot, null);
    assert.deepEqual(Object.fromEntries(await store.fingerprint()), completed(want.rows), "the same rows, byte for byte");
    assert.equal(await store.dump(), text, "the log is main's, unchanged");
    assert.equal(await store.verify(), 0, "the projection was rebuilt level");
  });

  test("the new columns and tables read as their defaults", async () => {
    const r = (fn: (rd: any) => Promise<any>) => storeOf(makeDb().db).read(fn);
    const before = new Set(Object.keys(want.rows).map(tableOfKey));
    // A row Plania 1 wrote has no value for a column added since: the store fills its literal default, else null, when
    // it reads the row. No row lacks one:
    const lacking = new Set<string>();
    for (const t of tableNames()) {
      const rows = (await r((rd) => rd.find(t))) as Json[];
      // A table Plania 1 never wrote is there and empty; nothing was invented for the past.
      if (!before.has(t)) assert.equal(rows.length, 0, `${t} is empty`);
      for (const [prop, col] of Object.entries(columnsOf(t))) {
        if (!(col as { hasDefault?: boolean }).hasDefault) continue;
        if (rows.some((row) => row[prop] === undefined)) lacking.add(`${t}.${prop}`);
      }
    }
    assert.deepEqual([...lacking], []);
    const tasks = (await r((rd) => rd.find("tasks"))) as Json[];
    assert.equal(tasks.length, 10);
    assert.ok(tasks.every((t) => t.fence === 0), "tasks.fence reads as 0");
    for (const run of (await r((rd) => rd.find("agentRuns"))) as Json[]) assert.equal(run.function ?? null, null, "agent_runs.function reads as none");
    assert.equal(((await r((rd) => rd.get("ownerProfile", { id: 1 }))) as Json).screen ?? null, null, "owner_profile.screen reads as none (the new screen, PLA-374)");
    assert.equal(await r((rd) => rd.count("domainEvents")), 0, "no domain event is derived for the past");
    // The statuses Plania 1 left, as stored.
    const status = Object.fromEntries(tasks.map((t) => [t.key, t.status]));
    assert.deepEqual(
      [status[K.backlog], status[K.ready], status[K.working], status[K.review], status[K.merged], status[K.asking], status[K.blocked]],
      ["Backlog", "Ready", "In progress", "In review", "Merged", "Needs owner", "Backlog"],
    );
  });

  test("the screen's reads work, and the screen setting reads as the new screen", async () => {
    const projects = await get("/api/projects");
    assert.equal(projects.status, 200);
    assert.ok(JSON.stringify(await projects.json()).includes(P));
    const project = await get(`/api/projects/${P}`);
    assert.equal(project.status, 200);
    assert.ok(JSON.stringify(await project.json()).includes(K.initiative));
    const ticket = await get(`/api/projects/${P}/tasks/${K.working}`);
    assert.equal(ticket.status, 200);
    const inbox = await get("/api/inbox");
    assert.equal(inbox.status, 200);
    assert.ok(JSON.stringify(await inbox.json()).includes("impuestos"), "the open question is in the inbox");
    const setting = await get("/api/screen/setting");
    assert.equal(setting.status, 200);
    assert.deepEqual(await setting.json(), { screen: "nueva" });
  });

  test("MCP reads: get_resume, get_task, list_tasks, get_memory, list_events", async () => {
    const resume = await call("get_resume", { project: P });
    assert.equal(resume.__error, undefined, JSON.stringify(resume));
    const t = await call("get_task", { project: P, key: K.working, include_log: true });
    assert.equal(t.__error, undefined, JSON.stringify(t));
    assert.equal(t.claim.owner.session_id, "p1-session");
    assert.ok(t.log.some((e: Json) => e.type === "note"), "the note Plania 1 wrote is in the log");
    const review = await call("get_task", { project: P, key: K.review });
    assert.equal(review.pr_url, "https://github.com/example/workia/pull/7");
    assert.equal(review.results.length >= 1, true);
    const list = await call("list_tasks", { project: P });
    assert.deepEqual(new Set(list.tasks.map((x: Json) => x.key)), new Set([K.idea, K.initiative, K.backlog, K.ready, K.working, K.review, K.merged, K.asking, K.blocked, K.standalone]));
    const memory = await call("get_memory", { project: P });
    assert.ok(memory.decisions.some((d: Json) => d.text.startsWith("Orders are read")));
    const events = await call("list_events", { project: P, limit: 1000 });
    assert.ok(events.events.length >= 25);
  });

  test("MCP writes: set_task note, create_task, start and finish; what was stored stays", async () => {
    const note = await call("set_task", { project: P, key: K.standalone, note: "Plania 2 was here.", actor: A });
    assert.equal(note.__error, undefined, JSON.stringify(note));
    const made = await call("create_task", { project: P, parent_key: K.initiative, title: "A ticket made on Plania 2", work_type: "code", scope: "x", checks: ["y"], actor: A });
    assert.equal(made.__error, undefined, JSON.stringify(made));
    assert.equal(made.key, `${K.initiative}-8`, "the key counter Plania 1 left goes on");
    const started = await call("start", { project: P, key: K.ready, workspace: { branch: "plania/pedidos", worktree_path: "/tmp/p2" }, actor: A });
    assert.equal(started.__error, undefined, JSON.stringify(started));
    assert.equal(started.status, "In progress");
    // A ticket Plania 1 stored has no fence: the first claim on Plania 2 counts from 0.
    const claimed = await storeOf(makeDb().db).read((rd) => rd.find("events", { taskKey: K.ready, type: "claim.acquired" }));
    assert.equal(claimed.at(-1)!.payload.fence, 1);
    const done = await call("finish", { project: P, key: K.ready, branch: "plania/pedidos", pr_url: "https://github.com/example/workia/pull/8", result: { kind: "test", verdict: "pass", cite: "pnpm test: 3 pass", check_ns: [1, 2] }, actor: A });
    assert.equal(done.__error, undefined, JSON.stringify(done));
    assert.equal(done.status, "In review");

    // Nothing stored is lost: every row Plania 1 wrote is still there, and the rows none of these writes touch are
    // byte for byte the same. The log's first commits are still main's.
    const now = Object.fromEntries(await store.fingerprint());
    for (const k of Object.keys(want.rows)) assert.ok(k in now, `${k} is still there`);
    const untouched = new Set(["events", "decisions", "docs", "questions", "tokenUsage", "agentRuns", "agents", "puestos", "machineState", "ownerProfile", "results", "taskComments", "threads", "threadMessages", "taskBlockers"]);
    for (const [k, v] of Object.entries(completed(want.rows))) if (untouched.has(tableOfKey(k))) assert.equal(now[k], v, `${k} unchanged`);
    const log = (await store.dump()).split("\n");
    assert.deepEqual(log.slice(1, want.commits + 1), text.trim().split("\n").slice(1), "main's commits open the log, unchanged");
    assert.ok(store.commits > want.commits);
  });
});
