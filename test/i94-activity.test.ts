// PLA-I94-5: the initiative ficha's read carries built.activity: the initiative's and its steps' events as plain lines,
// oldest first, steps named by their place, Plania's own notices marked machine. Throwaway DB, fake values only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const PO = { actor: { agent: "po-micasa", session_id: "run-0000c0de" } };
const read = async (key: string) => {
  const res = await app.request(`/api/company/projects/micasa/ideas/${key}`, { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } });
  assert.equal(res.status, 200);
  return (await res.json()) as Json;
};

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("I94-5: built.activity lists the steps' moves by place, with who, PR and machine", async () => {
  const ini = (await writes.createTask(db, { project: "micasa", kind: "initiative", title: "Recibos", scope: "s" } as never, PO)) as Json;
  const keys: string[] = [];
  for (const [i, s] of ["Botón", "Correo"].entries()) keys.push(((await writes.createTask(db, { project: "micasa", parent_key: ini.key, phase: i + 1, title: s, scope: "s", checks: ["c"], status: "Ready" } as never, PO)) as Json).key);
  const [{ id: tid, project_id: pid }] = (await raw.query(`select id, project_id from tasks where key = $1`, [keys[1]])).rows;
  await raw.query(`insert into pull_requests (project_id, repo, number, url, title, task_id, state) values ($1, 'o/r', 77, 'https://example.test/pr/77', 't', $2, 'open')`, [pid, tid]);
  const ins = (type: string, actor: Json, payload: Json, at: string) =>
    raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload, created_at) values ($1, $2, $3, $4, $5, $6, $7)`, [pid, tid, keys[1], type, JSON.stringify(actor), JSON.stringify(payload), at]);
  const taller = { agent: "taller-micasa", session_id: "taller-run-1" };
  await ins("claim.acquired", taller, {}, "2030-01-01T10:00:00Z");
  await ins("task.status", taller, { from: "Ready", to: "In progress" }, "2030-01-01T10:00:01Z");
  await ins("task.status", taller, { from: "In progress", to: "In review" }, "2030-01-01T10:30:00Z");
  await ins("verify.done", { agent: "qa", session_id: "qa-lane" }, { pass: true }, "2030-01-01T10:35:00Z");
  const owner = { agent: "owner", session_id: "web" };
  await ins("note", owner, { text: "Cambios: falta el total", owner_changes: "falta el total" }, "2030-01-01T10:50:00Z");
  await ins("note", owner, { text: "Resuelto", blocker_id: "b-1" }, "2030-01-01T11:30:00Z");
  // A busy step: many bookkeeping events must not push the initiative's creation out of the read.
  for (let i = 0; i < 500; i++) await ins("claim.acquired", { agent: "plania", session_id: "system" }, {}, new Date(Date.parse("2030-01-02T00:00:00Z") + i * 1000).toISOString());
  // The newest bookkeeping is kept: a lease running out after the busy stretch is listed, as a machine notice.
  await ins("claim.expired", { agent: "plania", session_id: "system" }, {}, "2030-01-03T00:00:00Z");

  const d = await read(ini.key);
  const act = d.built.activity as Json[];
  assert.ok(Array.isArray(act), "the read carries it");
  const mine = act.filter((a) => a.step === keys[1]);
  const texts = mine.map((a) => a.text);
  assert.ok(texts.includes("Empezó el paso 2"), JSON.stringify(texts));
  const delivered = mine.find((a) => a.text === "Entregó el paso 2 · PR #77");
  assert.ok(delivered, JSON.stringify(texts));
  assert.equal(delivered.pr, 77);
  assert.equal(delivered.machine, false);
  assert.equal(mine.find((a) => a.kind === "claim.expired")?.machine, true, "a lease running out is a machine notice");
  assert.equal(mine.find((a) => a.kind === "claim.expired")?.who, "plania");
  assert.equal(mine.find((a) => a.kind === "verify.done")?.machine, true);
  assert.ok(texts.includes("Pediste cambios en el paso 2"), "his change request");
  assert.ok(texts.includes("Dejaste una nota en el paso 2"), "any other note of his is a note");
  assert.ok(mine.filter((a) => a.kind === "claim.acquired").length <= 60, "bookkeeping is capped");
  // Oldest first, and no key on screen.
  const at = mine.map((a) => Date.parse(a.at));
  assert.ok(texts.includes("Empezó el paso 2"), "owner-facing rows survive the bookkeeping");
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  for (const a of act) assert.doesNotMatch(a.text, /MIC-|micasa/i, a.text);
  // The initiative's own creation reads once, with the steps it was born with (created within a minute).
  assert.ok(act.some((a) => a.step === null && a.text === "Creó la iniciativa con 2 pasos"), JSON.stringify(act.map((a) => a.text)));
  // A step added a day later does not change that line.
  await raw.query(`update tasks set created_at = created_at - interval '1 day' where key = any($1)`, [[ini.key, ...keys]]);
  await writes.createTask(db, { project: "micasa", parent_key: ini.key, phase: 3, title: "Tarde", scope: "s", checks: ["c"], status: "Backlog" } as never, PO);
  const later = (await read(ini.key)).built.activity as Json[];
  assert.ok(later.some((a) => a.step === null && /^Creó la iniciativa con 2 pasos$/.test(a.text)), JSON.stringify(later.filter((a) => a.step === null)));
});
