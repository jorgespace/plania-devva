// PLA-I97-4: every run prompt ends with a line in the project's thread, and thread_post refused it 15 times in a month
// (THREAD_FORBIDDEN, agent null). One rule now: a run may post in the thread of the project it runs for, whatever its
// seat, and the run is known from its own token, with or without the X-Plania-Run header. Real /mcp requests against
// the test DB; fake names only.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { ensureMember, TEAM_TEMPLATES } = await import("../src/runner/team.js");
const { issueRunToken } = await import("../src/auth/run-tokens.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;
let micasa: { id: string; slug: string; title: string };
let n = 0;

const post = async (secret: string, thread: string, headers: Record<string, string> = {}): Promise<Json> => {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${secret}`, ...headers },
    // The session id a run wrote for itself, not run-<hex>: what the refused calls sent.
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "thread_post", arguments: { actor: { session_id: "artist-micasa-idea3-r2" }, thread, body: "Listo: dejé el diseño en la idea." } } }),
  });
  const r = (await res.json()) as Json;
  return JSON.parse(r.result.content[0].text);
};

// A queued run of this agent on this project, and the token the runner would give it.
async function runOf(agentId: string, projectId: string, role: string): Promise<string> {
  n += 1;
  const id = `abcdef12-3456-4789-8000-${String(n).padStart(12, "0")}`;
  await raw.query(`insert into agent_runs (id, agent_id, project_id, role, status, summary, queued_at, work_key) values ($1, $2, $3, $4, 'running', 's', now(), $5)`, [id, agentId, projectId, role, `w${n}`]);
  return issueRunToken(db, id, "test-mac");
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
  await seedOrg(db);
  micasa = (await raw.query(`select id, slug, title from projects where slug = 'micasa'`)).rows[0];
});
after(async () => {
  await close();
  await raw.end();
});

describe("the closing line reaches the project thread (PLA-I97-4)", () => {
  for (const template of TEAM_TEMPLATES) {
    test(`a ${template} run posts in its project's thread, with no run header`, async () => {
      const { agent } = await ensureMember(db, micasa, template, { note: "test" });
      const secret = await runOf(agent.id, micasa.id, template);
      const r = await post(secret, "micasa");
      assert.equal(r.error, undefined, JSON.stringify(r));
      assert.equal(r.message.author.agent, agent.slug);
    });
  }

  test("a seat with no home project posts in the thread of the project its run is for, and nowhere else", async () => {
    const { rows } = await raw.query(`insert into agents (slug, name, role, title, kind, capabilities, note, status, adapter, adapter_config, role_template) select 'research-shared', 'Research', role, title, kind, '{}', '', 'idle', adapter, adapter_config, 'research' from agents where slug = 'asistente' returning id`);
    const secret = await runOf(rows[0].id, micasa.id, "research");
    assert.equal((await post(secret, "micasa")).error, undefined);
    const other = (await raw.query(`select slug from projects where slug <> 'micasa' order by slug limit 1`)).rows[0].slug as string;
    const refused = await post(secret, other);
    assert.deepEqual([refused.error, refused.agent], ["THREAD_FORBIDDEN", "research-shared"]);
  });

  test("the token's run wins over a header naming another run", async () => {
    const { agent } = await ensureMember(db, micasa, "artist", { note: "test" });
    const secret = await runOf(agent.id, micasa.id, "artist");
    const r = await post(secret, "micasa", { "X-Plania-Run": "run-0000000000000000" });
    assert.equal(r.message.author.agent, agent.slug);
  });
});
