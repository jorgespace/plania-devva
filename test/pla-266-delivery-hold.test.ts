// PLA-266 (guided test), end to end through /api/company: the delivery card's hold after QA passes the builder's
// commit, and a company-thread message about the same step that used to become a second card with no hold.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { resolveThread } = await import("../src/runner/threads.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let key = "";
let tid = "";
const SHA = "a99bc2828ecceaff292b0d1689877fce851c6d37";
const company = async () => (await (await app.request("/api/company", { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } })).json()) as Json;
const cards = async () => ((await company()).decisions as Json[]).filter((d) => d.ref === key);
const result = (kind: string, verdict: string, counts: Json | null, ago: string) =>
  raw.query(`insert into results (task_id, kind, verdict, cite, actor, commit, counts, created_at) values ($1, $2, $3, 'c', '{"agent":"x"}', $4, $5, now() - $6::interval)`, [tid, kind, verdict, SHA, counts && JSON.stringify(counts), ago]);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  pid = (await raw.query(`select id from projects where slug = 'micasa'`)).rows[0].id;
  await raw.query(`insert into agents (slug, name, role, kind, adapter, project_id, role_template) values ('taller-mc-266', 'Taller', 'engineer', 'coder', 'claude_code', $1, 'taller'), ('qa-mc-266', 'QA', 'qa', 'coder', 'claude_code', $1, 'qa')`, [pid]);
  const t = (await writes.createTask(db, { project: "micasa", title: "Nota de campos", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s-266" } } as never)) as { key: string };
  key = t.key;
  const url = "https://github.com/example/micasa/pull/88";
  tid = (await raw.query(`update tasks set status = 'In review', pr_url = $2 where key = $1 returning id`, [key, url])).rows[0].id;
  await raw.query(`update checks set done = true where task_id = $1`, [tid]);
  await raw.query(`insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha) values ($1, 'example/micasa', 88, $2, 'Nota', $3, 'open', 'success', $4)`, [pid, url, tid, SHA]);
  await raw.query(`insert into qa_lanes (project_id, task_id, task_key, status, verify, review) values ($1, $2, $3, 'pass', '[]'::jsonb, '{"verdict":"pass"}'::jsonb)`, [pid, tid, key]);
  const { thread } = await resolveThread(db, "micasa");
  const { thread: co } = await resolveThread(db, "company");
  const links = (pr: boolean) => JSON.stringify([{ kind: "ticket", ref: key, title: "Nota de campos" }, ...(pr ? [{ kind: "pr", ref: url, title: "PR #88" }] : [])]);
  // The Asistente's note in the company thread first, then the builder's delivery in the project's thread.
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links, at) values ($1, 'asistente', 'asistente', $2, $3, now() - interval '20 minutes')`, [co.id, `${key}: apliqué tus respuestas. No necesito nada de ti.`, links(false)]);
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links, at) values ($1, 'taller-mc-266', 'taller', $2, $3, now() - interval '5 minutes')`, [thread.id, `${key} lista para revisar`, links(true)]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("PLA-266: a company-thread note about a step In review is not a second delivery card", async () => {
  const c = await cards();
  assert.equal(c.length, 1, JSON.stringify(c.map((d) => [d.id, d.project, d.hold])));
  assert.equal(c[0]!.project, "micasa");
  assert.ok(c[0]!.links.some((l: Json) => l.kind === "pr"), "the builder's delivery, with its PR");
});

test("PLA-266: the builder's unrelated failures hold Aceptar until QA's verify passes the same commit", async () => {
  await result("test", "pass", { pass: 614, fail: 4 }, "10 minutes");
  let [d] = await cards();
  assert.equal(d!.hold, "La última prueba falló.");
  assert.equal(d!.evidence.fail, 4);
  await result("verify", "pass", null, "1 minute");
  [d] = await cards();
  assert.equal(d!.hold, null, "QA passed this commit");
  assert.deepEqual([d!.evidence.pass, d!.evidence.fail], [614, 4], "the counts stay on the card");
});
