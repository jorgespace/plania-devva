// PLA-I88-17: the brief card on a planned idea: Empezar a construir, Cambiar forma, Deshacer. Throwaway test DB only:
// the PO never runs, its writes are made here with its brief-plan request ids and run session.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { setBriefApiDepsForTests } = await import("../src/api/brief.js");
const plan = await import("../src/brief/plan.js");
const { saveBriefSettings } = await import("../src/brief/settings.js");
const writes = await import("../src/mcp/writes.js");
const threads = await import("../src/runner/threads.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
const ENV = { PLANIA_TZ: "America/Mexico_City", PLANIA_HOME_PROJECT: "tienda" } as NodeJS.ProcessEnv;
setBriefApiDepsForTests({ env: ENV, liveRuns: () => [] });

const IDEAS = [
  { id: "d|tienda|t1", code: "T1", app: "tienda", title: "Gift cards", why: "Sell gift cards.", source: "tienda", flags: [] },
  { id: "d|tienda|t2", code: "T2", app: "tienda", title: "Phone number with spaces", why: "Read the phone better.", source: "tienda", flags: [] },
];
const cookie = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const json = (path: string, body?: unknown, headers: Record<string, string> = cookie()) =>
  app.request(path, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
const progress = async (id: string) => (await (await app.request(`/api/brief/plan/${id}`, { headers: cookie() })).json()) as Awaited<ReturnType<typeof plan.planProgress>>;
const status = async (key: string) => (await raw.query(`select status, promoted_to from tasks where key = $1`, [key])).rows[0] as { status: string; promoted_to: string | null };
const lastRun = async () => (await raw.query(`select id from agent_runs order by queued_at desc limit 1`)).rows[0].id as string;
const endRun = (id: string) => raw.query(`update agent_runs set status = 'ok', started_at = now(), ended_at = now() where id = $1`, [id]);

async function send(codes: string[]): Promise<string> {
  const data = { version: 2, ideas: IDEAS, items: [], apps: [], language: "en", mode: "full" };
  const b = await raw.query(`insert into morning_briefs (local_date, trigger, mode, data) values ('2026-11-14', 'manual', 'full', $1::jsonb) returning id`, [JSON.stringify(data)]);
  const res = await json("/api/brief/plan", { brief_id: b.rows[0].id, codes });
  assert.equal(res.status, 202);
  const out = (await res.json()) as { request_id: string; targets: { state: string; note: string | null }[] };
  assert.equal(out.targets[0]?.state, "queued", JSON.stringify(out.targets));
  return out.request_id;
}

/** The fake PO: per step a write with its brief-plan request id and the run's session, then the closing line. */
async function po(runId: string, requestId: string, code: string, round: number, made: { idea?: boolean; initiative?: boolean; parent?: string; tickets: number }, line: Line) {
  const c = (step: string, tool = "create_task") => ({ actor: { agent: "po-tienda", session_id: `run-${runId.slice(0, 8)}` }, requestId: plan.planRequestId(requestId, code, step, round), tool });
  if (made.idea) await writes.createTask(db, { project: "tienda", kind: "idea", title: `${code} idea` } as never, c("idea"));
  let parent = made.parent;
  if (made.initiative) parent = ((await writes.createTask(db, { project: "tienda", kind: "initiative", title: `${code} initiative`, base_branch: "sandbox" } as never, c("initiative"))) as { key: string }).key;
  const keys: string[] = [];
  for (let n = 1; n <= made.tickets; n++) {
    const t = (await writes.createTask(db, { project: "tienda", ...(parent ? { parent_key: parent, phase: n } : {}), title: `${code} step ${n}`, scope: "s", checks: ["c"], status: "Backlog" } as never, c(`ticket-${n}`))) as { key: string };
    keys.push(t.key);
  }
  await threads.postMessage(db, await threads.resolveThread(db, "tienda"), { author: { agent: "po-tienda", role: "product-owner" }, body: `Brief plan ${requestId}: ${code} -> ${line(parent, keys)}.` }, c("line", "thread_post"));
  return { parent, keys };
}
type Line = (parent: string | undefined, keys: string[]) => string;
const asInitiative: Line = (p, k) => `initiative ${p} (${k.length} tickets): several steps`;
const asTicket: Line = (_p, k) => `ticket ${k[0]}: one small change`;

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  await raw.query(`insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND')`);
  await raw.query(`insert into agents (slug, name, role, kind, adapter, adapter_config, project_id) values ('po-tienda', 'po-tienda', 'product-owner', 'bot', 'claude_code', '{"command_env":"CLAUDE_CODE_BIN"}'::jsonb, (select id from projects where slug = 'tienda'))`);
  await saveBriefSettings(db, { enabled: false, github_mode: "off" });
});

beforeEach(async () => {
  await raw.query(`delete from brief_plan_requests; delete from morning_briefs; delete from agent_runs; delete from thread_messages`);
  await raw.query(`insert into runner_settings (id) values (1) on conflict (id) do nothing`);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = false`);
});

after(async () => {
  setBriefApiDepsForTests({});
  await raw.end();
});

test("PLA-I88-17: a reshape request id carries its round; round 1 has none", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  assert.equal(plan.planRequestId(id, "T1", "ticket-1"), `brief-plan:${id}:T1:ticket-1`);
  assert.equal(plan.planRequestId(id, "T1", "ticket-1", 2), `brief-plan:${id}:T1.2:ticket-1`);
  assert.deepEqual(plan.parsePlanRequestId(`brief-plan:${id}:T1.2:ticket-1`), { requestId: id, code: "T1", step: "ticket-1", round: 2 });
  assert.equal(plan.parsePlanRequestId(`brief-plan:${id}:T1:line`)?.round, 1);
  assert.equal(plan.parsePlanRequestId(`brief-plan:${id}:T1.1:line`), null);
});

test("PLA-I88-17 check 3: Cambiar forma on a planned idea leaves exactly one live result for that idea", async () => {
  const req = await send(["T1"]);
  const run1 = await lastRun();
  const first = await po(run1, req, "T1", 1, { idea: true, initiative: true, tickets: 2 }, asInitiative);
  await endRun(run1);
  await plan.advanceRequest(db, req);
  const before = (await progress(req)).ideas.find((i) => i.code === "T1")!;
  assert.equal(before.result?.shape, "initiative");
  const ideaKey = before.result!.idea_key!;
  assert.equal((await status(ideaKey)).promoted_to, first.parent);

  const res = await json(`/api/brief/plan/${req}/idea/T1/reshape`, { shape: "ticket" });
  assert.equal(res.status, 202);
  const out = (await res.json()) as { round: number; closed: string[] };
  assert.equal(out.round, 2);
  // What the first plan made is closed; the idea stays open, with nothing promoted yet.
  assert.deepEqual(out.closed.sort(), [...first.keys, first.parent!].sort());
  for (const k of [...first.keys, first.parent!]) assert.equal((await status(k)).status, "Won't do", k);
  assert.deepEqual(await status(ideaKey), { status: "Open", promoted_to: null });
  // The PO gets "Plan this idea again" with the shape and the round's request ids, and one wake.
  const msg = (await raw.query(`select body from thread_messages where author_agent = 'asistente' order by at desc limit 1`)).rows[0].body as string;
  assert.match(msg, /Plan this idea again/);
  assert.match(msg, /make it \*\*one ticket\*\*/);
  assert.match(msg, new RegExp(`brief-plan:${req}:T1\\.2:<step>`));
  assert.match(msg, new RegExp(`The idea record is ${ideaKey}`));
  const mid = (await progress(req)).ideas.filter((i) => i.code === "T1");
  assert.equal(mid.length, 1);
  assert.equal(mid[0]!.round, 2);
  assert.equal(mid[0]!.result, null, "the new round has no result yet");

  const run2 = await lastRun();
  assert.notEqual(run2, run1);
  const second = await po(run2, req, "T1", 2, { tickets: 1 }, asTicket);
  await endRun(run2);
  await plan.advanceRequest(db, req);
  const ideas = (await progress(req)).ideas.filter((i) => i.code === "T1");
  assert.equal(ideas.length, 1, "one entry for the idea");
  assert.equal(ideas[0]!.result?.status, "created");
  assert.equal(ideas[0]!.result?.shape, "ticket");
  assert.deepEqual(ideas[0]!.result?.ticket_keys, second.keys);
  assert.equal(ideas[0]!.result?.idea_key, ideaKey);
  assert.equal((await status(ideaKey)).promoted_to, second.keys[0], "the idea now became the ticket");
  // The old result is kept as replaced, never live.
  const row = (await raw.query(`select targets from brief_plan_requests where id = $1`, [req])).rows[0].targets as { round?: number; results: { status: string }[] }[];
  assert.deepEqual(row.map((t) => [t.round ?? 1, t.results[0]?.status]), [[1, "replaced"], [2, "created"]]);
});

test("PLA-I88-17: Cambiar forma to an open initiative names it; an unknown one or shape is refused", async () => {
  const req = await send(["T2"]);
  const run = await lastRun();
  await po(run, req, "T2", 1, { idea: true, tickets: 1 }, asTicket);
  await endRun(run);
  await plan.advanceRequest(db, req);
  assert.equal((await json(`/api/brief/plan/${req}/idea/T2/reshape`, { shape: "dance" })).status, 400);
  assert.equal((await json(`/api/brief/plan/${req}/idea/T2/reshape`, { shape: "extend", initiative: "TND-I999" })).status, 404);
  assert.equal((await json(`/api/brief/plan/${req}/idea/T2/reshape`, { shape: "ticket" }, { ...cookie(), Authorization: "Bearer x" })).status, 403);
  const open = (await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Checkout", base_branch: "sandbox" } as never, { actor: { agent: "owner", session_id: "web" } })) as { key: string };
  const list = (await (await app.request(`/api/brief/plan/${req}/initiatives/tienda`, { headers: cookie() })).json()) as { initiatives: { key: string }[] };
  assert.ok(list.initiatives.some((i) => i.key === open.key));
  const res = await json(`/api/brief/plan/${req}/idea/T2/reshape`, { shape: "extend", initiative: open.key });
  assert.equal(res.status, 202);
  const msg = (await raw.query(`select body from thread_messages where author_agent = 'asistente' order by at desc limit 1`)).rows[0].body as string;
  assert.match(msg, new RegExp(`part of ${open.key}`));
});

test("PLA-I88-17: Deshacer closes what the run made, the idea record too, and nothing else", async () => {
  const other = (await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Existing", base_branch: "sandbox" } as never, { actor: { agent: "owner", session_id: "web" } })) as { key: string };
  const req = await send(["T1"]);
  const run = await lastRun();
  const made = await po(run, req, "T1", 1, { idea: true, initiative: true, tickets: 2 }, asInitiative);
  await endRun(run);
  await plan.advanceRequest(db, req);
  const ideaKey = (await progress(req)).ideas[0]!.result!.idea_key!;
  const res = await json(`/api/brief/plan/${req}/idea/T1/undo`);
  assert.equal(res.status, 200);
  for (const k of [...made.keys, made.parent!, ideaKey]) assert.equal((await status(k)).status, "Won't do", k);
  assert.equal((await status(other.key)).status, "Planning", "an initiative the run did not make is untouched");
  assert.equal((await progress(req)).ideas[0]!.result?.status, "undone");
  assert.equal((await json(`/api/brief/plan/${req}/idea/T1/undo`)).status, 409, "a second undo has nothing to close");
});

test("PLA-I88-17: Empezar a construir makes the first step Ready (the one ticket, or phase 1 of an initiative)", async () => {
  const req = await send(["T1", "T2"]);
  const run = await lastRun();
  const ini = await po(run, req, "T1", 1, { idea: true, initiative: true, tickets: 2 }, asInitiative);
  const one = await po(run, req, "T2", 1, { idea: true, tickets: 1 }, asTicket);
  await endRun(run);
  await plan.advanceRequest(db, req);
  const r1 = await json(`/api/brief/plan/${req}/idea/T1/start`);
  assert.equal(r1.status, 200);
  assert.deepEqual(((await r1.json()) as { started: string[] }).started, [ini.keys[0]]);
  assert.equal((await status(ini.keys[0]!)).status, "Ready");
  assert.equal((await status(ini.keys[1]!)).status, "Backlog", "phase 2 waits for phase 1");
  const r2 = await json(`/api/brief/plan/${req}/idea/T2/start`);
  assert.deepEqual(((await r2.json()) as { started: string[] }).started, one.keys);
  assert.equal((await json(`/api/brief/plan/${req}/idea/T2/start`)).status, 409, "nothing left to start");
  const t1 = (await progress(req)).ideas.find((i) => i.code === "T1")!;
  assert.deepEqual(t1.result?.started, [ini.keys[0]]);
});
