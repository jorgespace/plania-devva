// PLA-I83-6 (fork PLA-I3-5): fencing. A session whose lease on a ticket was lost and taken over by another session is
// refused (CLAIM_FENCED) and writes nothing; every other writer writes as before:
//   - the new holder, a session that never held the ticket, the owner's screen;
//   - an old holder whose lapsed lease nobody took, or that gave the ticket up itself (release, handoff);
//   - a claim recorded with no number (Plania 1 code) is judged by claim order.
// Throwaway DB; time passing is a lease moved into the past.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { webCtx } = await import("../src/mcp/tx.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const P = "micasa";
const sess = (s: string) => ({ actor: { agent: "Claude Code", session_id: s } }) as never;
let n = 0;

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

async function ticket(): Promise<{ key: string; id: string }> {
  const t = (await writes.createTask(db, { project: P, title: `Valla ${++n}`, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, sess("fence-maker"))) as Json;
  const id = (await raw.query(`select id from tasks where key = $1`, [t.key])).rows[0].id as string;
  return { key: t.key as string, id };
}
const claim = (key: string, s: string, extra: Json = {}) => writes.claim(db, { project: P, key, ...extra } as never, sess(s));
const note = (key: string, s: string, text: string, extra: Json = {}) => writes.setTask(db, { project: P, key, note: text, ...extra } as never, sess(s));
const lapse = (id: string) => raw.query(`update tasks set lease_until = now() - interval '1 second' where id = $1`, [id]);
const fenceOf = async (id: string) => (await raw.query(`select fence from tasks where id = $1`, [id])).rows[0].fence as number;
const eventCount = async (id: string) => (await raw.query(`select count(*)::int as n from events where task_id = $1`, [id])).rows[0].n as number;
const fenced = (fence: number | null, yours: number | null) => (e: Json) => e.code === "CLAIM_FENCED" && e.detail?.fence === fence && e.detail?.your_fence === yours;

test("I83-6 #1: a session whose lease was lost and taken over is refused with CLAIM_FENCED and writes nothing; the new holder and a stranger write", async () => {
  const t = await ticket();
  await claim(t.key, "fence-a");
  await note(t.key, "fence-a", "A trabaja");
  assert.equal(await fenceOf(t.id), 1);
  await lapse(t.id);
  await claim(t.key, "fence-b");
  assert.equal(await fenceOf(t.id), 2);
  const before = await eventCount(t.id);
  await assert.rejects(note(t.key, "fence-a", "A sigue"), fenced(2, 1));
  assert.equal(await eventCount(t.id), before, "nothing was written");
  await note(t.key, "fence-b", "B trabaja");
  // A session that never held it (a reviewer's note) is not fenced.
  await note(t.key, "fence-c", "C comenta");
  assert.equal(await eventCount(t.id), before + 2);
});

test("I83-6 #2: a lapsed lease nobody took, a release and a handoff never fence the old holder; the owner's screen is never fenced", async () => {
  const t = await ticket();
  await claim(t.key, "fence-d");
  await lapse(t.id);
  // Nobody took it: D writes as before.
  await note(t.key, "fence-d", "D sigue");
  // D takes it again and gives it back itself, then E claims: D's later note is not fenced.
  await claim(t.key, "fence-d");
  await claim(t.key, "fence-d", { action: "release" });
  await claim(t.key, "fence-e");
  await note(t.key, "fence-d", "D comenta");
  // E hands it off itself, then F claims: E's later note is not fenced either.
  await writes.handoff(db, { project: P, key: t.key, to: "open", note: "hecho: nada; sigue: todo" }, sess("fence-e"));
  await claim(t.key, "fence-f");
  await note(t.key, "fence-e", "E comenta");
  // The owner's screen, while F holds it.
  await writes.setTask(db, { project: P, key: t.key, note: "dueño" } as never, webCtx);
});

test("I83-6 #3: a fenced write leaves the ticket row identical and stores no write_requests row", async () => {
  const t = await ticket();
  await claim(t.key, "fence-g");
  await lapse(t.id);
  await claim(t.key, "fence-h");
  const row = async () => (await raw.query(`select version, status, updated_at, owner, lease_until, fence from tasks where id = $1`, [t.id])).rows[0];
  const requests = async () => (await raw.query(`select count(*)::int as n from write_requests where request_id like 'fence-g-%'`)).rows[0].n as number;
  const before = await row();
  const events = await eventCount(t.id);
  // A plain note is what reaches the fence (any other field is refused first by the lease check, NOT_OWNER).
  await assert.rejects(note(t.key, "fence-g", "G sigue"), fenced(2, 1));
  // With a request_id, a note or a status move from G is refused too, and no write_requests row is kept.
  const refused = (e: Json) => ["CLAIM_FENCED", "NOT_OWNER"].includes(e.code);
  await assert.rejects(note(t.key, "fence-g", "G sigue", { version: before.version, request_id: "fence-g-note" }), refused);
  await assert.rejects(note(t.key, "fence-g", "G entrega", { status: "In review", version: before.version, request_id: "fence-g-status" }), refused);
  assert.deepEqual(await row(), before);
  assert.equal(await eventCount(t.id), events);
  assert.equal(await requests(), 0);
});

test("I83-6 #4: claim.acquired carries the fence; a heartbeat or a repeated claim does not bump it; claiming again after a lapse does; the migration runs twice", async () => {
  const t = await ticket();
  await claim(t.key, "fence-i");
  const acquired = async () => (await raw.query(`select payload->'fence' as fence from events where task_id = $1 and type = 'claim.acquired' order by id`, [t.id])).rows.map((r) => r.fence);
  assert.deepEqual(await acquired(), [1]);
  await claim(t.key, "fence-i");
  await claim(t.key, "fence-i", { action: "heartbeat" });
  assert.equal(await fenceOf(t.id), 1);
  await lapse(t.id);
  await claim(t.key, "fence-i");
  assert.equal(await fenceOf(t.id), 2);
  assert.deepEqual(await acquired(), [1, 2]);
  // The same session that claimed again is the holder: it writes.
  await note(t.key, "fence-i", "I sigue");
});

test("I83-6 #5: claims with no number (Plania 1) are judged by claim order, alone or mixed with numbered ones", async () => {
  // Plania 1 claims a ticket on behalf of a session: the holder changes, fence stays, claim.acquired has no fence.
  const oldClaim = async (t: { key: string; id: string }, s: string) => {
    await raw.query(`update tasks set owner = $2::jsonb, lease_until = now() + interval '30 minutes', status = 'In progress' where id = $1`, [t.id, JSON.stringify({ agent: "Claude Code", session_id: s })]);
    await raw.query(
      `insert into events (project_id, task_id, task_key, type, actor, payload)
       select project_id, id, key, 'claim.acquired', $2::jsonb, '{"from": "Ready"}'::jsonb from tasks where id = $1`,
      [t.id, JSON.stringify({ agent: "Claude Code", session_id: s })],
    );
  };
  // Only unnumbered claims: X then Y. X is fenced, Y writes.
  const a = await ticket();
  await oldClaim(a, "fence-x");
  await oldClaim(a, "fence-y");
  await assert.rejects(note(a.key, "fence-x", "X sigue"), fenced(0, null));
  await note(a.key, "fence-y", "Y trabaja");
  // Mixed: P claims (fence 1), its lease lapses, Plania 1 gives it to Q (no bump). P is still fenced.
  const b = await ticket();
  await claim(b.key, "fence-p");
  await lapse(b.id);
  await oldClaim(b, "fence-q");
  assert.equal(await fenceOf(b.id), 1);
  await assert.rejects(note(b.key, "fence-p", "P sigue"), fenced(1, 1));
  await note(b.key, "fence-q", "Q trabaja");
});
