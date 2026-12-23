// PLA-I80-3: the screen's PATCH /api/projects/:slug/tasks/:key also renames, sets the date, the tasks a step waits
// for (only those: other blockers stay) and moves a step to another initiative; each with the version read.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");

type Json = Record<string, any>;
const A = { agent: "test-agent", session_id: "s1", machine: "MacBook-Air" };
const P = { project: "filmia" };
let client: Client;
let _raw: TestStore;
let closeDb: () => Promise<void>;
let cookie: string;

async function call(name: string, args: Json): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { actor: A, ...args } })) as { isError?: boolean; content: { text: string }[] };
  const data = JSON.parse(r.content[0]!.text);
  return r.isError ? { __error: data.error, ...data } : data;
}
const req = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { Cookie: cookie, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const task = async (key: string): Promise<Json> => (await (await req("GET", `/api/projects/filmia/tasks/${key}`)).json()) as Json;
const patch = async (key: string, body: Json) => {
  const r = await req("PATCH", `/api/projects/filmia/tasks/${key}`, body);
  return { status: r.status, body: (await r.json()) as Json };
};

before(async () => {
  _raw = await resetTestStore();
  cookie = `${SESSION_COOKIE}=${createSession()}`;
  const { db, close } = makeDb();
  closeDb = close;
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(s);
  client = new Client({ name: "test", version: "0" });
  await client.connect(c);
});
after(async () => {
  await client?.close();
  await closeDb?.();
});

describe("PATCH a task's new fields", () => {
  test("title and summary: renamed with the version read, logged; a blank title is refused", async () => {
    const t = await call("create_task", { ...P, title: "Nombre viejo", scope: "s", checks: ["c"] });
    const v = (await task(t.key)).version;
    const r = await patch(t.key, { title: "  Nombre nuevo  ", summary: "Una línea", version: v });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after1 = await task(t.key);
    assert.equal(after1.title, "Nombre nuevo");
    assert.equal(after1.summary, "Una línea");
    const ev = await call("list_events", { ...P, key: t.key, types: ["task.updated"] });
    assert.ok(JSON.stringify(ev).includes("Nombre nuevo"), "the rename is in the log");
    assert.equal((await patch(t.key, { title: "   ", version: after1.version })).status, 400);
  });

  test("STALE_VERSION: a rename on an old version changes nothing", async () => {
    const t = await call("create_task", { ...P, title: "Uno", scope: "s", checks: ["c"] });
    const v = (await task(t.key)).version;
    await patch(t.key, { priority: "P1", version: v });
    const r = await patch(t.key, { title: "Dos", version: v });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, "STALE_VERSION");
    assert.equal((await task(t.key)).title, "Uno");
  });

  test("due_on: set and cleared; a malformed date is refused", async () => {
    const t = await call("create_task", { ...P, title: "Con fecha", scope: "s", checks: ["c"] });
    let v = (await task(t.key)).version;
    assert.equal((await patch(t.key, { due_on: "2026-12-24", version: v })).status, 200);
    const a = await task(t.key);
    assert.equal(a.due_on, "2026-12-24");
    assert.equal((await patch(t.key, { due_on: "24/12/2026", version: a.version })).status, 400);
    assert.equal((await patch(t.key, { due_on: null, version: a.version })).status, 200);
    assert.equal((await task(t.key)).due_on, null);
  });

  test("blocked_by: the tasks it waits for are replaced, a human action stays, itself and unknown keys are refused", async () => {
    const a = await call("create_task", { ...P, title: "Espera", scope: "s", checks: ["c"], blocked_by: [{ human_action: { text: "Firmar el contrato" } }] });
    const b = await call("create_task", { ...P, title: "B", scope: "s", checks: ["c"] });
    const c = await call("create_task", { ...P, title: "C", scope: "s", checks: ["c"] });
    let t = await task(a.key);
    assert.equal((await patch(a.key, { blocked_by: [b.key, c.key], version: t.version })).status, 200);
    t = await task(a.key);
    const kinds = (x: Json) => x.blocked_by.map((y: Json) => (y.type === "task" ? y.task : y.type)).sort();
    assert.deepEqual(kinds(t), [b.key, c.key, "human_action"].sort());
    assert.equal((await patch(a.key, { blocked_by: [c.key], version: t.version })).status, 200);
    t = await task(a.key);
    assert.deepEqual(kinds(t), [c.key, "human_action"].sort(), "b no longer waited for; the human action stays");
    const self = await patch(a.key, { blocked_by: [a.key], version: t.version });
    assert.equal(self.status, 400);
    assert.equal(self.body.error, "BLOCKER_NOT_FOUND");
    assert.equal((await patch(a.key, { blocked_by: ["FIL-999"], version: t.version })).body.error, "BLOCKER_NOT_FOUND");
    assert.equal((await patch(a.key, { blocked_by: [], version: t.version })).status, 200);
    assert.deepEqual(kinds(await task(a.key)), ["human_action"]);
  });

  test("parent_key: a step moves to another initiative and is re-keyed (old key still opens it); a move onto a step is refused", async () => {
    const i1 = await call("create_task", { ...P, kind: "initiative", title: "Uno", scope: "s" });
    const i2 = await call("create_task", { ...P, kind: "initiative", title: "Dos", scope: "s" });
    const st = await call("create_task", { ...P, parent_key: i1.key, phase: 1, title: "Paso", scope: "s", checks: ["c"] });
    const other = await call("create_task", { ...P, title: "Suelto", scope: "s", checks: ["c"] });
    let t = await task(st.key);
    const bad = await patch(st.key, { parent_key: other.key, version: t.version });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.equal(bad.body.error, "PARENT_MUST_BE_INITIATIVE");
    const r = await patch(st.key, { parent_key: i2.key, version: t.version });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.key.startsWith(`${i2.key}-`), r.body.key);
    t = await task(st.key);
    assert.equal(t.key, r.body.key, "the old key resolves to the moved step");
    assert.equal(t.parent_key, i2.key);
    const ini = await call("create_task", { ...P, kind: "initiative", title: "Tres", scope: "s" });
    assert.equal((await patch(ini.key, { parent_key: i2.key, version: (await task(ini.key)).version })).body.error, "FIELD_NOT_ALLOWED");
  });
});
