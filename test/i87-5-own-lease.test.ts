// PLA-I87-5: the same agent on the same machine, in a new session, takes its own earlier session's live lease over with
// claim (or start), logged as claim.taken_over; the old session is fenced off. Another machine, another agent, a
// different token, or a runner run still gets CLAIM_HELD, and writes from a session that does not hold it stay NOT_OWNER.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { start } = await import("../src/mcp/agent-surface.js");
const { ToolError } = await import("../src/mcp/errors.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
});
after(async () => {
  await close?.();
  await raw?.end();
});

const as = (session_id: string, agent = "Claude Code", machine = "MacBook-Air.local", tokenId?: string) => ({ actor: { agent, session_id, machine }, ...(tokenId ? { tokenId } : {}) });
const step = async () => ((await writes.createTask(db, { project: "zigzag", title: "Paso", scope: "s", checks: ["c"], status: "Ready" } as never, as("seed"))) as { key: string }).key;
const holder = async (key: string) => (await raw.query(`select owner->>'session_id' as s from tasks where key = $1`, [key])).rows[0].s as string;
async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ToolError) return e.code;
    throw e;
  }
  return "ok";
}

test("#1 a new session of the same agent on the same machine takes the live lease over; the event names the old session; the old one is fenced", async () => {
  const key = await step();
  await writes.claim(db, { project: "zigzag", key }, as("old-session"));
  // Without take_over it is CLAIM_HELD, saying the holder is the caller's own earlier session (it may still be working).
  try {
    await writes.claim(db, { project: "zigzag", key }, as("new-session", "Claude Code", "macbook-air"));
    assert.fail("expected CLAIM_HELD");
  } catch (e) {
    assert.ok(e instanceof ToolError && e.code === "CLAIM_HELD" && e.detail.your_earlier_session === true, String(e));
  }
  assert.equal(await holder(key), "old-session");
  const r = (await writes.claim(db, { project: "zigzag", key, take_over: true }, as("new-session", "Claude Code", "macbook-air"))) as { warnings?: string[] };
  assert.equal(await holder(key), "new-session");
  assert.match((r.warnings ?? []).join(" "), /took over the lease of your earlier session old-session/);
  const ev = (await raw.query(`select e.payload from events e join tasks t on t.id = e.task_id where t.key = $1 and e.type = 'claim.taken_over'`, [key])).rows;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.from_session, "old-session");
  assert.equal(await code(writes.setTask(db, { project: "zigzag", key, note: "still here" }, as("old-session"))), "CLAIM_FENCED");
});

test("#1b the same agent token in a new session takes it over, and start does the same", async () => {
  const token = randomUUID();
  const key = await step();
  await writes.claim(db, { project: "zigzag", key }, as("tok-1", "taller", "host-a", token));
  await start(db, { project: "zigzag", key, take_over: true }, as("tok-2", "taller", "host-a", token));
  assert.equal(await holder(key), "tok-2");
  const other = await step();
  await writes.claim(db, { project: "zigzag", key: other }, as("tok-3", "taller", "host-a", token));
  assert.equal(await code(writes.claim(db, { project: "zigzag", key: other , take_over: true }, as("tok-4", "taller", "host-a", randomUUID()))), "CLAIM_HELD", "another token");
  assert.equal(await code(writes.claim(db, { project: "zigzag", key: other , take_over: true }, as("tok-5", "taller", "host-a"))), "CLAIM_HELD", "no token against a token's claim");
});

test("#2 the same agent name on another machine still gets CLAIM_HELD, and its writes NOT_OWNER", async () => {
  const key = await step();
  await writes.claim(db, { project: "zigzag", key }, as("mac-session"));
  assert.equal(await code(writes.claim(db, { project: "zigzag", key , take_over: true }, as("other-mac", "Claude Code", "linux-box"))), "CLAIM_HELD");
  const version = (await raw.query(`select version from tasks where key = $1`, [key])).rows[0].version as number;
  assert.equal(await code(writes.setTask(db, { project: "zigzag", key, summary: "x", version }, as("other-mac", "Claude Code", "linux-box"))), "NOT_OWNER");
  assert.equal(await holder(key), "mac-session");
});

test("#3 another agent on the same machine still gets CLAIM_HELD; a heartbeat or release from a new session takes nothing", async () => {
  const key = await step();
  await writes.claim(db, { project: "zigzag", key }, as("cc-session"));
  assert.equal(await code(writes.claim(db, { project: "zigzag", key , take_over: true }, as("codex-session", "Codex"))), "CLAIM_HELD");
  assert.equal(await code(writes.claim(db, { project: "zigzag", key, action: "heartbeat" }, as("cc-new"))), "CLAIM_HELD");
  assert.equal(await code(writes.claim(db, { project: "zigzag", key, action: "release" }, as("cc-new"))), "NOT_OWNER");
  assert.equal(await holder(key), "cc-session");
});

test("#4 runner runs never take over each other's lease", async () => {
  const key = await step();
  await writes.claim(db, { project: "zigzag", key }, as("run-0123456789abcdef", "plania-runner", "host-a"));
  assert.equal(await code(writes.claim(db, { project: "zigzag", key , take_over: true }, as("run-fedcba9876543210", "plania-runner", "host-a"))), "CLAIM_HELD");
});
