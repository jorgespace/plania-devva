// PLA-I103-4 (H-4): a question (Preguntar) run was read-only only because its tool list said so; its token still carried
// write. A question run's token now carries read and answer: the server serves it the read tools and answer_consulta and
// refuses every other write with SCOPE_FORBIDDEN, by whatever path the call arrives. The throwaway test database only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { issueRunToken } = await import("../src/auth/run-tokens.js");
const { findToken } = await import("../src/auth/tokens.js");
const { app } = await import("../src/app.js");

type Json = Record<string, any>;
const P = { project: "micasa" };
const RUN_ID = "00000000-0000-4000-8000-000000001034";
const ACTOR = { agent: "plania-runner", session_id: `run-${RUN_ID}` };

let answer: Client;
let secret: string;
let raw: TestDb;
let closeDb: () => Promise<void>;

async function call(c: Client, name: string, args: Json): Promise<Json> {
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  let data: Json;
  try {
    data = JSON.parse(r.content[0]!.text) as Json;
  } catch {
    throw new Error(`${name}: ${r.content[0]!.text.slice(0, 400)}`);
  }
  return r.isError ? { __error: data.error, ...data } : data;
}

before(async () => {
  raw = await resetTestDb();
  const { db, close } = makeDb();
  closeDb = close;
  secret = await issueRunToken(db, RUN_ID, "test-host", { answerOnly: true });
  // The run's server exactly as the bearer check builds it from the token.
  const identity = await findToken(db, secret);
  assert.ok(identity?.runId, "a run token");
  assert.deepEqual([...identity.scopes].sort(), ["answer", "read"]);
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db, { scopes: identity.scopes, identity }).connect(s);
  answer = new Client({ name: "test", version: "0" });
  await answer.connect(c);
});

after(async () => {
  await answer.close();
  await closeDb();
  await raw.end();
});

test("PLA-I103-4 #1: a question run's token is refused create_task and set_task with SCOPE_FORBIDDEN", async () => {
  const before = Number((await raw.query(`select count(*) from tasks`)).rows[0].count);
  const made = await call(answer, "create_task", { ...P, actor: ACTOR, title: "Slipped through", scope: "s", checks: ["c"] });
  assert.equal(made.__error, "SCOPE_FORBIDDEN");
  assert.equal(made.status, 403);
  assert.equal(made.tool, "create_task");
  assert.deepEqual(made.allowed, ["answer_consulta"]);
  const set = await call(answer, "set_task", { ...P, actor: ACTOR, key: "ANY-1", note: "a note" });
  assert.equal(set.__error, "SCOPE_FORBIDDEN");
  assert.equal(set.tool, "set_task");
  assert.equal(Number((await raw.query(`select count(*) from tasks`)).rows[0].count), before, "nothing was created");
});

test("PLA-I103-4 #2: every write but answer_consulta is refused the same way, ops tools too; reads are served", async () => {
  for (const [name, args] of [
    ["batch", { ...P, actor: ACTOR, ops: [{ op: "note", key: "ANY-1", text: "x" }] }],
    ["add_result", { ...P, actor: ACTOR, key: "ANY-1", kind: "test", verdict: "pass", cite: "x" }],
    ["claim", { ...P, actor: ACTOR, key: "ANY-1" }],
    ["set_env", { ...P, actor: ACTOR, env: "prod", commit: "abcdef1" }],
  ] as const) {
    const r = await call(answer, name, args as Json);
    assert.equal(r.__error, "SCOPE_FORBIDDEN", `${name}: ${JSON.stringify(r).slice(0, 200)}`);
  }
  const projects = await call(answer, "list_projects", {});
  assert.equal(projects.__error, undefined, "a read is served");
  // answer_consulta is not refused by scope: it reaches its own handler, which does not know this question.
  const a = await call(answer, "answer_consulta", { ...P, actor: ACTOR, id: "no-such-question", short: "Sí." });
  assert.notEqual(a.__error, "SCOPE_FORBIDDEN");
});

test("PLA-I103-4 #3: over HTTP with the token, the same refusal; a work run's token still writes", async () => {
  const post = async (token: string, name: string, args: Json) => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return { isError: !!body.result.isError, data: JSON.parse(body.result.content[0]!.text) as Json };
  };
  const refused = await post(secret, "create_task", { ...P, actor: ACTOR, title: "Over HTTP", scope: "s", checks: ["c"] });
  assert.equal(refused.isError, true);
  assert.equal(refused.data.error, "SCOPE_FORBIDDEN");
  const { db, close } = makeDb();
  try {
    const work = await issueRunToken(db, "00000000-0000-4000-8000-000000001035", "test-host");
    assert.deepEqual([...(await findToken(db, work))!.scopes].sort(), ["read", "write"], "a work run keeps read and write");
    const made = await post(work, "create_task", { ...P, actor: { agent: "plania-runner", session_id: "run-00000000-0000-4000-8000-000000001035" }, title: "A work run's ticket", scope: "s", checks: ["c"] });
    assert.notEqual(made.data.error, "SCOPE_FORBIDDEN");
  } finally {
    await close();
  }
});
