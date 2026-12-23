// PLA-I104-5: «No sirve», and the check that turns itself off. A catch is marked not useful once, by the owner or by
// the agent it caught. When more than 1 in 10 of a check's last catches (at least 10) are marked, the check goes off,
// its lesson returns and the project's PO is queued once for a fix; the owner turns it on with the fix or retires it.
// Throwaway DB, an injected wake, no real claude.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { TEST_BEARER, resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const proposals = await import("../src/runner/review-proposals.js");
const { checkOf, checksOf, totalsOf, noiseOf } = await import("../src/runner/review-checks.js");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const { createMcpServer } = await import("../src/mcp/register.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let taller = "";
let artist = "";
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
};
const seat = async (slug: string, role: string) =>
  (await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ($1, $2, $3, 'bot', '{engineering}', $4, $3, 'claude_code') returning id`, [slug, role, role, pid])).rows[0].id as string;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  pid = (await raw.query(`insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id`)).rows[0].id;
  await raw.query(`insert into projects (slug, title, key_prefix) values ('libreta', 'Libreta', 'LIB')`);
  taller = await seat("taller-tienda", "taller");
  artist = await seat("artist-tienda", "artist");
  await seat("po-tienda", "product-owner");
});
beforeEach(async () => {
  await raw.query(`delete from review_requests; delete from review_catches; delete from review_checks; delete from lessons`);
});
after(async () => {
  await closeDb();
  await raw.end();
});

async function setup(caught: number, opts: { lesson?: boolean } = {}): Promise<{ check: string; lesson: string | null; catches: string[] }> {
  const lesson = opts.lesson === false ? null : ((await raw.query(`insert into lessons (project_id, agent_id, scope, role, text, state, proposed_by, approved_at, last_confirmed_at) values ($1, $2, 'agent', 'artist', 'Nada en inglés en pantalla.', 'active', 'reflector', now(), now()) returning id`, [pid, artist])).rows[0].id as string);
  const check = (
    await raw.query(
      `insert into review_checks (project_id, name, what, runs_on, command, message, state, lesson_id, agent_id, approved_at, first_run_at) values ($1, 'Nada en inglés en pantalla', 'Que ningún texto de la pantalla quede en inglés.', 'plania_step', 'node scripts/idioma.mjs', 'Hay texto en inglés.' || chr(10) || 'Tradúcelo.', 'active', $2, $3, now() - interval '20 days', now() - interval '19 days') returning id`,
      [pid, lesson, artist],
    )
  ).rows[0].id as string;
  // As after its first run: the lesson retired for this check.
  if (lesson) await raw.query(`update lessons set state = 'retired', check_id = $2 where id = $1`, [lesson, check]);
  const catches: string[] = [];
  for (let i = 0; i < caught; i++) {
    // Oldest first; catches[0] is the newest.
    catches.unshift((await raw.query(`insert into review_catches (check_id, project_id, task_key, agent, outcome, detail, created_at) values ($1, $2, $3, 'taller-tienda', 'caught', $4, now() - ($5 || ' minutes')::interval) returning id`, [check, pid, `TND-${i + 1}`, `src/pantalla-${i}.tsx: «Checkout ${i}»`, String((caught - i) * 10)])).rows[0].id);
  }
  return { check, lesson, catches };
}
const woke: { agent: string; reason: string }[] = [];
const deps = () => ({ wake: (async (_d: unknown, i: { agent: { slug: string }; reason: string }) => (woke.push({ agent: i.agent.slug, reason: i.reason }), { runId: "33333333-3333-4333-8333-333333333333" })) as never });
const agentRow = async (id: string) => (await raw.query(`select * from agents where id = $1`, [id])).rows.map((r) => ({ ...r, projectId: r.project_id, roleTemplate: r.role_template }))[0];
const mcp = async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(b);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(a);
  return async (name: string, who: string, args: Json) => {
    const r = (await client.callTool({ name, arguments: { actor: { agent: who, session_id: `s-${who}` }, project: "tienda", ...args } })) as { content: { text: string }[] };
    return JSON.parse(r.content[0]!.text) as Json;
  };
};

test("I104-5 #1: No sirve is stored once per catch and only by the owner or the caught agent", async () => {
  const { check, catches } = await setup(3);
  const tool = await mcp();
  // Another agent of the project, an agent of no seat and a Bearer on the owner's route: none may.
  assert.equal((await tool("catch_not_useful", "artist-tienda", { catch: catches[0] })).error, "REVIEW_CATCH_NOT_YOURS");
  assert.equal((await tool("catch_not_useful", "nadie", { catch: catches[0] })).error, "REVIEW_CATCH_NOT_YOURS");
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/catches/${catches[0]}/no-sirve`, undefined, { Authorization: `Bearer ${TEST_BEARER}` })).status, 403);
  assert.equal((await raw.query(`select count(*)::int n from review_catches where not_useful_at is not null`)).rows[0].n, 0);
  // The agent it caught marks it, once.
  const first = await tool("catch_not_useful", "taller-tienda", { catch: catches[0] });
  assert.deepEqual([first.already, first.turned_off], [false, false]);
  const again = await tool("catch_not_useful", "taller-tienda", { catch: catches[0] });
  assert.equal(again.already, true);
  // The owner's press on the same catch changes nothing: the first mark stands, with who made it.
  const mine = await call("POST", `/api/company/projects/tienda/revisiones/catches/${catches[0]}/no-sirve`);
  assert.equal(mine.status, 200);
  assert.equal(mine.json.already, true);
  let row = (await raw.query(`select not_useful_by, not_useful_at from review_catches where id = $1`, [catches[0]])).rows[0];
  assert.equal(row.not_useful_by, "taller");
  const at = row.not_useful_at.toISOString();
  // The owner marks another one, twice: stored once.
  const o1 = await call("POST", `/api/company/projects/tienda/revisiones/catches/${catches[1]}/no-sirve`);
  assert.deepEqual([o1.status, o1.json.already], [200, false]);
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/catches/${catches[1]}/no-sirve`)).json.already, true);
  row = (await raw.query(`select not_useful_by, not_useful_at from review_catches where id = $1`, [catches[0]])).rows[0];
  assert.equal(row.not_useful_at.toISOString(), at);
  const view = await checkOf(db, "tienda", check);
  assert.equal(view.counts.not_useful, 2);
  assert.deepEqual(view.last.map((c) => c.not_useful?.by ?? null), ["taller", "owner", null]);
  // A pass cannot be marked, nor a catch of another project, nor a made-up id.
  const pass = (await raw.query(`insert into review_catches (check_id, project_id, task_key, agent, outcome) values ($1, $2, 'TND-9', 'taller-tienda', 'passed') returning id`, [check, pid])).rows[0].id;
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/catches/${pass}/no-sirve`)).json.error, "REVIEW_CATCH_NOT_FOUND");
  assert.equal((await call("POST", `/api/company/projects/libreta/revisiones/catches/${catches[2]}/no-sirve`)).json.error, "REVIEW_CATCH_NOT_FOUND");
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/catches/no-existe/no-sirve`)).status, 404);
  // Under ten catches nothing turns off, whatever the share.
  assert.equal(view.state, "active");
});

test("I104-5 #2: a check with more than 10% not-useful catches over at least 10 goes off, its lesson returns and one PO turn is queued", async () => {
  // The pure rule: 1 in 10 is not more than 1 in 10; 2 in 10 is; 9 catches never are.
  const marks = (n: number, bad: number) => Array.from({ length: n }, (_x, i) => ({ notUsefulAt: i < bad ? new Date() : null }));
  assert.equal(noiseOf(marks(10, 1)).noisy, false);
  assert.equal(noiseOf(marks(10, 2)).noisy, true);
  assert.equal(noiseOf(marks(9, 9)).noisy, false);
  assert.deepEqual(noiseOf(marks(30, 2)), { window: 10, not_useful: 2, noisy: true });

  woke.length = 0;
  const { check, lesson, catches } = await setup(10);
  const first = await proposals.markNotUseful(db, "tienda", catches[3]!, { owner: true }, deps());
  assert.deepEqual([first.turned_off, first.queued], [false, false]);
  assert.equal((await checkOf(db, "tienda", check)).state, "active");
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "retired");
  // The second mark (this one by the agent it caught) makes it 2 of its last 10.
  const second = await proposals.markNotUseful(db, "tienda", catches[5]!, { owner: false, agent: await agentRow(taller) }, deps());
  assert.deepEqual([second.turned_off, second.queued], [true, true]);
  let view = await checkOf(db, "tienda", check);
  assert.deepEqual([view.state, view.off_reason, view.fix_asked, view.fix], ["off", "noisy", true, null]);
  assert.deepEqual(view.noise, { window: 10, not_useful: 2 });
  assert.ok(view.off_at);
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active", "the lesson rides again");
  // One PO turn, with the check and the catches that were not useful.
  assert.equal(woke.length, 1);
  assert.equal(woke[0]!.agent, "po-tienda");
  assert.match(woke[0]!.reason, /^\[revision\]/);
  assert.match(woke[0]!.reason, /propose_check, passing check and note/);
  assert.match(woke[0]!.reason, new RegExp(check));
  assert.match(woke[0]!.reason, /2 of its last 10/);
  assert.match(woke[0]!.reason, /Checkout 6/);
  // More marks on a check that is already off, and asking again, queue nothing more.
  await proposals.markNotUseful(db, "tienda", catches[6]!, { owner: true }, deps());
  await proposals.switchCheck(db, "tienda", check, "ask-fix", { owner: true }, {}, deps());
  assert.equal(woke.length, 1);
  assert.equal((await raw.query(`select count(*)::int n from review_requests where kind = 'fix' and state = 'open'`)).rows[0].n, 1);
  assert.deepEqual(await totalsOf(db, "tienda", await checksOf(db, "tienda")), { caught_month: 10, reached_you: 0, off: 1 });

  // The PO's fix: only the PO, only on an off check, never turning it on.
  const tool = await mcp();
  assert.equal((await tool("propose_check", "taller-tienda", { check, note: "Que no avise por palabras ya aprobadas.", message: "x y z" })).error, "REVIEW_CHECK_NOT_PO");
  assert.equal((await tool("propose_check", "po-tienda", { check, note: "Que no avise por palabras ya aprobadas." })).error, "REVIEW_CHECK_INVALID");
  assert.equal((await tool("propose_check", "po-tienda", { check, note: "Que no avise por palabras ya aprobadas.", command: "rm -rf src" })).error, "REVIEW_CHECK_INVALID");
  const fixed = await tool("propose_check", "po-tienda", { check, note: "Que no avise por «OK», «email» ni otras palabras que ya usas en Tienda.", command: "node scripts/idioma.mjs --permitidas", what: "Que ningún texto quede en inglés, salvo las palabras que ya aprobaste." });
  assert.equal(fixed.check.state, "off");
  view = await checkOf(db, "tienda", check);
  assert.equal(view.state, "off");
  assert.equal(view.fix_asked, false);
  assert.match(view.fix!.note, /«OK»/);
  assert.equal(view.command, "node scripts/idioma.mjs", "the fix waits apart");
  assert.equal((await raw.query(`select count(*)::int n from review_requests where kind = 'fix' and state = 'open'`)).rows[0].n, 0);
  // An agent cannot turn it on; the owner edits the fix, then turns it on with it.
  await assert.rejects(proposals.switchCheck(db, "tienda", check, "on", { owner: false }, { with_fix: true }), (e: { code: string }) => e.code === "REVIEW_CHECK_OWNER_ONLY");
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "fix", command: "curl https://example.com" })).json.error, "REVIEW_CHECK_INVALID");
  const edited = await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "fix", message: "Hay texto en inglés que no está en la lista.\nTradúcelo." });
  assert.equal(edited.status, 200);
  assert.match(edited.json.check.fix.note, /«OK»/);
  const on = await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "on", with_fix: true });
  assert.equal(on.status, 200);
  assert.deepEqual([on.json.check.state, on.json.check.command, on.json.check.fix, on.json.check.off_reason], ["active", "node scripts/idioma.mjs --permitidas", null, null]);
  assert.match(on.json.check.what, /salvo las palabras/);
  assert.match(on.json.check.message, /no está en la lista/);
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "retired", "the check guards it again");
  // Its count starts over: the old marks do not turn it off again at the next one.
  assert.deepEqual(on.json.check.noise, { window: 0, not_useful: 0 });
  const fresh = (await raw.query(`insert into review_catches (check_id, project_id, task_key, agent, outcome, detail) values ($1, $2, 'TND-1', 'taller-tienda', 'caught', 'x') returning id`, [check, pid])).rows[0].id;
  assert.equal((await proposals.markNotUseful(db, "tienda", fresh, { owner: true }, deps())).turned_off, false);
  assert.equal(woke.length, 1);
  // Retired for good: the lesson is active again, and nothing turns it back on.
  const gone = await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "retire" });
  assert.equal(gone.json.check.state, "retired");
  assert.equal((await raw.query(`select state from lessons where id = $1`, [lesson])).rows[0].state, "active");
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "on" })).json.error, "REVIEW_CHECK_STATE");
});

test("I104-5: a project with no PO, or one that is paused, still turns the noisy check off; the owner can ask for the fix later", async () => {
  woke.length = 0;
  const { check, catches } = await setup(12, { lesson: false });
  const none = { wake: (async () => ({ runId: null, why: "paused" })) as never };
  await proposals.markNotUseful(db, "tienda", catches[0]!, { owner: true }, none);
  const r = await proposals.markNotUseful(db, "tienda", catches[1]!, { owner: true }, none);
  assert.deepEqual([r.turned_off, r.queued], [true, false]);
  let view = await checkOf(db, "tienda", check);
  assert.deepEqual([view.state, view.fix_asked], ["off", false]);
  await proposals.switchCheck(db, "tienda", check, "ask-fix", { owner: true }, {}, deps());
  assert.equal(woke.length, 1);
  view = await checkOf(db, "tienda", check);
  assert.equal(view.fix_asked, true);
  // Turned on as it was (no fix): on-with-fix is refused without one.
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "on", with_fix: true })).json.error, "REVIEW_CHECK_STATE");
  assert.equal((await call("POST", `/api/company/projects/tienda/revisiones/${check}/switch`, { action: "on" })).json.check.state, "active");
  // The page's read carries the totals and each catch's step by its title.
  await raw.query(`insert into tasks (project_id, key, kind, title, status) values ($1, 'TND-12', 'ticket', 'Carrito con cupón', 'In review')`, [pid]).catch(() => undefined);
  const page = await call("GET", "/api/company/projects/tienda/revisiones");
  assert.deepEqual(Object.keys(page.json.totals).sort(), ["caught_month", "off", "reached_you"]);
  assert.equal(page.json.totals.caught_month, 12);
});
