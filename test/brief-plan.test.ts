// PLA-I43-1: Send to Plania (spec §6.4, §7.3, §11, D3, D7). Throwaway test DB only: nothing spawns, the PO runs are
// queued agent_runs rows this test moves by hand, and no claude or live database is touched.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
process.env.PLANIA_TZ = "America/Mexico_City";
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { setBriefApiDepsForTests } = await import("../src/api/brief.js");
const plan = await import("../src/brief/plan.js");
const { runAsistente, resetAsistenteForTests } = await import("../src/runner/asistente.js");
const { saveBriefSettings } = await import("../src/brief/settings.js");
const writes = await import("../src/mcp/writes.js");
const threads = await import("../src/runner/threads.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
const ENV = { PLANIA_TZ: "America/Mexico_City", PLANIA_HOME_PROJECT: "plania" } as NodeJS.ProcessEnv;
setBriefApiDepsForTests({ env: ENV, liveRuns: () => [] });

const idea = (code: string, app: string, title: string) => ({ id: `d|${app}|${code.toLowerCase().padEnd(12, "0")}`, code, app, title, why: `Why ${title}.`, source: app === "cross" ? "Plania" : app, flags: [] });
const IDEAS = [
  idea("W1", "workia", "Renewal board"),
  idea("W2", "workia", "Contract reminders"),
  idea("W3", "workia", "Invoice export"),
  idea("W4", "workia", "Team roles"),
  idea("Z3", "zigzag", "Route history"),
  idea("F1", "filmia", "Shot list"),
  idea("X1", "cross", "One login for every app"),
];

const cookie = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const post = (body: unknown) => app.request("/api/brief/plan", { method: "POST", headers: { ...cookie(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
const progress = async (id: string) => (await (await app.request(`/api/brief/plan/${id}`, { headers: cookie() })).json()) as Awaited<ReturnType<typeof plan.planProgress>>;
type Sent = Awaited<ReturnType<typeof plan.sendToPlania>>;

let briefId = "";
async function newBrief(): Promise<string> {
  const data = { version: 1, ideas: IDEAS, items: [], apps: [], language: "en", mode: "full" };
  const r = await raw.query(`insert into morning_briefs (local_date, trigger, mode, data) values ('2026-11-14', 'manual', 'full', $1::jsonb) returning id`, [JSON.stringify(data)]);
  return r.rows[0].id;
}
// The server's "Plan these ideas" messages in a project thread (the fake PO's closing lines are left out).
const messages = async (slug: string) =>
  (await raw.query(`select m.body, m.author_agent, m.links from thread_messages m join threads t on t.id = m.thread_id join projects p on p.id = t.project_id where p.slug = $1 and m.author_agent = 'asistente' order by m.at`, [slug])).rows as { body: string; author_agent: string; links: { kind: string; ref: string }[] }[];
const runsOf = async (agent: string) => (await raw.query(`select r.id, r.status, r.summary, r.task_key from agent_runs r join agents a on a.id = r.agent_id where a.slug = $1 order by r.queued_at`, [agent])).rows as { id: string; status: string; summary: string; task_key: string | null }[];
const endRun = (id: string, status = "ok") => raw.query(`update agent_runs set status = $2, started_at = now(), ended_at = now() where id = $1`, [id, status]);

/**
 * A fake PO run's writes (the PO itself never runs here): per code an idea, an initiative and one ticket, each with
 * its brief-plan request id and the run's session, then the closing thread line. dup: codes it reports as duplicates.
 */
async function poPlans(runId: string, slug: string, requestId: string, codes: string[], opts: { ready?: string[]; dup?: Record<string, string>; propose?: string[]; noLine?: boolean } = {}) {
  const po = (await raw.query(`select a.slug from agent_runs r join agents a on a.id = r.agent_id where r.id = $1`, [runId])).rows[0].slug as string;
  const c = (code: string, step: string, tool = "create_task") => ({ actor: { agent: po, session_id: `run-${runId.slice(0, 8)}` }, requestId: plan.planRequestId(requestId, code, step), tool });
  const entries: string[] = [];
  for (const code of codes) {
    if (opts.dup?.[code]) {
      entries.push(`${code} -> duplicate of ${opts.dup[code]}`);
      continue;
    }
    if (opts.propose?.includes(code)) {
      entries.push(`${code} -> proposed instead`);
      continue;
    }
    const title = IDEAS.find((i) => i.code === code)!.title;
    await writes.createTask(db, { project: slug, kind: "idea", title } as never, c(code, "idea"));
    const ini = (await writes.createTask(db, { project: slug, kind: "initiative", title, base_branch: "sandbox" } as never, c(code, "initiative"))) as { key: string };
    await writes.createTask(db, { project: slug, parent_key: ini.key, title: `${title}: phase 1`, scope: "s", checks: ["c"], status: opts.ready?.includes(code) ? "Ready" : "Backlog" } as never, c(code, "ticket-1"));
    entries.push(`${code} -> ${ini.key} (1 tickets, Backlog)`);
  }
  if (opts.noLine) return;
  await threads.postMessage(db, await threads.resolveThread(db, slug), { author: { agent: po, role: "product-owner" }, body: `Brief plan ${requestId}: ${entries.join("; ")}.` }, c(codes[0]!, "line", "thread_post"));
}

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  await raw.query(`insert into projects (slug, title, key_prefix) values ('plania', 'Plania', 'PLA')`);
  // po-workia and po-plania are their project's team; po-zigzag is a company-level row found by its slug (before 0041).
  for (const [slug, project] of [["po-workia", "workia"], ["po-plania", "plania"], ["po-zigzag", null]] as const) {
    await raw.query(
      `insert into agents (slug, name, role, kind, adapter, adapter_config, project_id) values ($1, $1, 'product-owner', 'bot', 'claude_code', '{"command_env":"CLAUDE_CODE_BIN"}'::jsonb, (select id from projects where slug = $2))`,
      [slug, project],
    );
  }
  await saveBriefSettings(db, { enabled: false, github_mode: "off" });
});

beforeEach(async () => {
  await raw.query(`delete from brief_plan_requests; delete from morning_briefs; delete from agent_runs; delete from thread_messages`);
  await raw.query(`update projects set runs_paused = false`);
  await raw.query(`insert into runner_settings (id) values (1) on conflict (id) do nothing`);
  await raw.query(`update runner_settings set company_paused = false`);
  briefId = await newBrief();
});

after(async () => {
  setBriefApiDepsForTests({});
  await raw.end();
});

test("groupCodes: W, Z and X ideas by project, X to the home project, runs of at most 3", () => {
  const groups = plan.groupCodes(IDEAS as never, ["W1", "Z3", "W2", "X1"], "plania");
  assert.deepEqual(
    groups.map((g) => [g.slug, g.codes]),
    [
      ["workia", ["W1", "W2"]],
      ["zigzag", ["Z3"]],
      ["plania", ["X1"]],
    ],
  );
  const big = plan.groupCodes(IDEAS as never, ["W1", "W2", "W3", "W4"], "plania");
  assert.deepEqual(big.map((g) => g.codes), [["W1", "W2", "W3"], ["W4"]]);
  assert.throws(() => plan.groupCodes(IDEAS as never, ["W9"], "plania"), /UNKNOWN_CODES/);
  assert.deepEqual(plan.normalizeCodes([" w1", "Z3", "w1"]), ["W1", "Z3"]);
});

test("check 1: W1 Z3 X1 posts in the workia, zigzag and plania threads and queues po-workia, po-zigzag, po-plania", async () => {
  const res = await post({ brief_id: briefId, codes: ["W1", "Z3", "X1"] });
  assert.equal(res.status, 202);
  const out = (await res.json()) as Sent;
  assert.deepEqual(
    out.targets.map((t) => [t.slug, t.po_agent, t.codes, t.state]),
    [
      ["workia", "po-workia", ["W1"], "queued"],
      ["zigzag", "po-zigzag", ["Z3"], "queued"],
      ["plania", "po-plania", ["X1"], "queued"],
    ],
  );
  assert.equal(out.runs, 3);
  assert.deepEqual(out.estimate_min, [30, 75]);
  for (const [slug, po, code] of [["workia", "po-workia", "W1"], ["zigzag", "po-zigzag", "Z3"], ["plania", "po-plania", "X1"]] as const) {
    const msgs = await messages(slug);
    assert.equal(msgs.length, 1, slug);
    assert.match(msgs[0]!.body, /^## Plan these ideas \(from the Morning brief, 2026-11-14\)/);
    assert.match(msgs[0]!.body, new RegExp(`### ${code}: `));
    assert.equal(msgs[0]!.author_agent, "asistente");
    assert.deepEqual(msgs[0]!.links.map((l) => [l.kind, l.ref]), [["brief_plan", out.request_id]]);
    const runs = await runsOf(po);
    assert.equal(runs.length, 1, po);
    assert.equal(runs[0]!.status, "queued");
    assert.equal(runs[0]!.task_key, null);
    assert.match(runs[0]!.summary, new RegExp(`brief plan ${out.request_id}: the owner chose ideas ${code} in the Morning brief`));
    assert.ok(runs[0]!.summary.length <= 500);
  }
  assert.equal((await messages("filmia")).length, 0);
  const p = await progress(out.request_id);
  assert.equal(p.status, "open");
  assert.deepEqual(p.ideas.map((i) => [i.code, i.slug, i.project, i.state]), [["W1", "workia", "Workia", "queued"], ["Z3", "zigzag", "Zigzag", "queued"], ["X1", "plania", "Plania", "queued"]]);
  assert.equal(p.targets[0]!.run?.status, "queued");
  // The page finds this brief's request after a reload.
  const latest = (await (await app.request("/api/brief/latest", { headers: cookie() })).json()) as { plan_id: string };
  assert.equal(latest.plan_id, out.request_id);
});

test("check 2: one wake per project, at most 3 ideas per run, a follow-up wake for the rest once the run ends", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "W2", "W3", "W4"] }, { env: ENV });
  assert.deepEqual(out.targets.map((t) => [t.codes, t.state]), [[["W1", "W2", "W3"], "queued"], [["W4"], "queued"]]);
  assert.equal(out.runs, 2);
  assert.deepEqual(out.estimate_min, [20, 50]);
  let runs = await runsOf("po-workia");
  assert.equal(runs.length, 1, "one wake for the first three");
  assert.match(runs[0]!.summary, /ideas W1, W2, W3 in/);
  assert.equal((await messages("workia")).length, 1);
  assert.equal(out.targets[1]!.note, "after the earlier run");

  // Ticks while the first run is queued or running change nothing.
  await plan.resumeWaiting(db);
  await raw.query(`update agent_runs set status = 'running', started_at = now() where id = $1`, [runs[0]!.id]);
  await plan.resumeWaiting(db);
  assert.equal((await runsOf("po-workia")).length, 1);
  assert.equal((await progress(out.request_id)).targets[0]!.state, "running");

  await poPlans(runs[0]!.id, "workia", out.request_id, ["W1", "W2", "W3"]);
  await endRun(runs[0]!.id);
  const tick = await plan.resumeWaiting(db);
  assert.equal(tick.posted, 1);
  runs = await runsOf("po-workia");
  assert.equal(runs.length, 2);
  assert.match(runs[1]!.summary, /ideas W4 in/);
  const msgs = await messages("workia");
  assert.equal(msgs.length, 2);
  assert.match(msgs[1]!.body, /### W4: Team roles/);
  assert.doesNotMatch(msgs[1]!.body, /### W1/);
  const p = await progress(out.request_id);
  assert.deepEqual(p.targets.map((t) => t.state), ["done", "queued"]);

  await poPlans(runs[1]!.id, "workia", out.request_id, ["W4"]);
  await endRun(runs[1]!.id);
  await plan.resumeWaiting(db);
  assert.equal((await progress(out.request_id)).status, "done");
  assert.equal((await runsOf("po-workia")).length, 2, "nothing more");
});

test("check 2: a PO busy with another run gets the wake once that run ends (enqueueWake coalesces)", async () => {
  const [{ id: other }] = (await raw.query(`insert into agent_runs (agent_id, project_id, role, status, summary) select a.id, a.project_id, 'product-owner', 'running', 'other work' from agents a where a.slug = 'po-workia' returning id`)).rows;
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1"] }, { env: ENV });
  assert.equal(out.targets[0]!.state, "queued");
  assert.equal(out.targets[0]!.note, "waiting for po-workia's current run");
  assert.equal((await messages("workia")).length, 0, "posted with its wake, not before");
  await endRun(other);
  assert.equal((await plan.resumeWaiting(db)).posted, 1);
  assert.equal((await messages("workia")).length, 1);
  assert.equal((await runsOf("po-workia")).filter((r) => r.status === "queued").length, 1);
});

test("check 3 (D7): a paused project gets no message and no wake; both happen once on the first tick after runs are on", async () => {
  await raw.query(`update projects set runs_paused = true where slug = 'zigzag'`);
  const out = await plan.sendToPlania(db, { briefId, codes: ["Z3", "W1"] }, { env: ENV });
  assert.deepEqual(out.targets.map((t) => [t.slug, t.state, t.note]), [["zigzag", "waiting_paused", "Zigzag runs are paused"], ["workia", "queued", null]]);
  assert.equal(out.runs, 2, "the paused one still costs a run later");
  assert.equal((await messages("zigzag")).length, 0);
  assert.equal((await runsOf("po-zigzag")).length, 0);
  assert.equal((await messages("workia")).length, 1, "the other project goes on");

  // Still paused: ticks do nothing.
  for (let i = 0; i < 3; i += 1) await plan.resumeWaiting(db);
  assert.equal((await messages("zigzag")).length, 0);
  assert.equal((await runsOf("po-zigzag")).length, 0);
  const waiting = await progress(out.request_id);
  assert.deepEqual(waiting.ideas.find((i) => i.code === "Z3"), { code: "Z3", slug: "zigzag", project: "Zigzag", title: "Route history", state: "waiting_paused", note: "Zigzag runs are paused", round: 1, request_id: waiting.id, initiative_title: null, result: null });

  // Runs on: the asistente tick posts and wakes once.
  await raw.query(`update projects set runs_paused = false where slug = 'zigzag'`);
  resetAsistenteForTests();
  const tick = await runAsistente(db, new Date(), { env: ENV });
  assert.equal(tick.plan_posted, 1);
  assert.equal((await messages("zigzag")).length, 1);
  assert.match((await messages("zigzag"))[0]!.body, /### Z3: Route history/);
  assert.equal((await runsOf("po-zigzag")).length, 1);

  // Never twice: later ticks, with the run queued, running or ended, post and wake nothing more.
  for (let i = 0; i < 2; i += 1) await runAsistente(db, new Date(), { env: ENV });
  const [run] = await runsOf("po-zigzag");
  await poPlans(run!.id, "zigzag", out.request_id, ["Z3"]);
  await endRun(run!.id);
  for (let i = 0; i < 2; i += 1) await plan.resumeWaiting(db);
  assert.equal((await messages("zigzag")).length, 1);
  assert.equal((await runsOf("po-zigzag")).length, 1);
  assert.equal((await progress(out.request_id)).targets[0]!.state, "done");
});

test("check 4 (D7): no wake and no message while the company is paused", async () => {
  await raw.query(`update runner_settings set company_paused = true`);
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "X1"] }, { env: ENV });
  assert.deepEqual(out.targets.map((t) => [t.state, t.note]), [["waiting_paused", "company runs are paused"], ["waiting_paused", "company runs are paused"]]);
  assert.equal((await raw.query(`select count(*)::int n from agent_runs`)).rows[0].n, 0);
  assert.equal((await messages("workia")).length + (await messages("plania")).length, 0);
  await plan.resumeWaiting(db);
  assert.equal((await raw.query(`select count(*)::int n from agent_runs`)).rows[0].n, 0);
  await raw.query(`update runner_settings set company_paused = false`);
  assert.equal((await plan.resumeWaiting(db)).posted, 2);
  assert.equal((await raw.query(`select count(*)::int n from agent_runs`)).rows[0].n, 2);
});

test("check 5: a project with no product-owner bot fails with the reason, and the others go on", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["F1", "W1"] }, { env: ENV });
  assert.deepEqual(out.targets.map((t) => [t.slug, t.state, t.note]), [["filmia", "failed", "no product-owner bot for filmia"], ["workia", "queued", null]]);
  assert.equal(out.runs, 1);
  assert.equal((await messages("filmia")).length, 0);
  assert.equal((await runsOf("po-workia")).length, 1);
  const [run] = await runsOf("po-workia");
  await poPlans(run!.id, "workia", out.request_id, ["W1"]);
  await endRun(run!.id);
  await plan.resumeWaiting(db);
  assert.equal((await progress(out.request_id)).status, "partial");
});

test("a failed PO run marks its target failed with the run's summary; the request id stays the same", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "Z3"] }, { env: ENV });
  const [w] = await runsOf("po-workia");
  await raw.query(`update agent_runs set status = 'fail', summary = 'timed out after 45 min', ended_at = now() where id = $1`, [w!.id]);
  await plan.resumeWaiting(db);
  const p = await progress(out.request_id);
  assert.equal(p.targets[0]!.state, "failed");
  assert.match(p.targets[0]!.note!, /^W1: run fail: .*timed out after 45 min/);
  assert.equal(p.targets[1]!.state, "queued", "the other target is not touched");
  assert.equal((await raw.query(`select count(*)::int n from brief_plan_requests`)).rows[0].n, 1);
});

test("POST /plan: unknown codes are 400 and write nothing", async () => {
  const res = await post({ brief_id: briefId, codes: ["W1", "Q7"] });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "UNKNOWN_CODES", codes: ["Q7"] });
  assert.equal((await raw.query(`select count(*)::int n from brief_plan_requests`)).rows[0].n, 0);
  assert.equal((await raw.query(`select count(*)::int n from agent_runs`)).rows[0].n, 0);
});

test("the message fits a thread message even with three ideas at the longest why", () => {
  const long = (code: string) => ({ ...idea(code, "workia", "T".repeat(70)), why: "w".repeat(400), flags: ["cost", "legal", "big"] });
  const body = plan.planMessage({ briefDate: "2026-11-14", requestId: "00000000-0000-4000-8000-000000000000", projectSlug: "workia", ideas: [long("W1"), long("W2"), long("W3")] as never });
  assert.ok(body.length <= 4000, String(body.length));
  for (const c of ["W1", "W2", "W3"]) assert.match(body, new RegExp(`### ${c}: `));
  assert.doesNotMatch(body, /\{\{/);
});

// ---- PLA-I43-2: the render and the request ids

const PO_CTX = (requestId: string, tool = "create_task") => ({ actor: { agent: "po-workia", session_id: "run-0000abcd" }, requestId, tool });

test("PLA-I43-2 check 1: the message leaves no {{…}} and lists every chosen idea with its why, flags and source", async () => {
  const req = "11111111-2222-4333-8444-555555555555";
  const chosen = [{ ...IDEAS[0]!, flags: ["cost", "overlap:WRK-I3"] }, IDEAS[1]!, IDEAS[2]!];
  const body = plan.planMessage({ briefDate: "2026-11-14", requestId: req, projectSlug: "workia", ideas: chosen as never });
  assert.doesNotMatch(body, /\{\{[^}]*\}\}/);
  assert.match(body, /^## Plan these ideas \(from the Morning brief, 2026-11-14\)/);
  assert.match(body, new RegExp(`Request: ${req}\\.`));
  assert.match(body, /in this project \(workia\)/);
  for (const i of chosen) {
    assert.match(body, new RegExp(`### ${i.code}: ${i.title}\\n- Why: ${i.why}`));
  }
  assert.match(body, /- Flags: cost, overlap:WRK-I3/);
  assert.match(body, /- Flags: none/);
  assert.match(body, /- Source: workia/);
  assert.match(body, new RegExp(`brief-plan:${req}:W1:idea`));
  assert.match(body, /Steps: idea, idea-doc, shape \(the stage move\), initiative, plan-doc, ticket-1/);
  assert.match(body, /W1 -> ticket ABC-31; W2 -> extend ABC-I14/);
  assert.match(body, /NEVER "Ready"/);
  // A cross-app idea is planned in the home project.
  const x = plan.planMessage({ briefDate: "2026-11-14", requestId: req, projectSlug: "plania", ideas: [IDEAS[6]!] as never });
  assert.match(x, /### X1: One login for every app/);
  assert.match(x, /in this project \(plania\)/);
  assert.doesNotMatch(x, /\{\{/);
});

test("PLA-I43-2: request ids are brief-plan:<request>:<code>:<step> and parse back", () => {
  const req = "11111111-2222-4333-8444-555555555555";
  assert.equal(plan.planRequestId(req, "W1", "idea"), `brief-plan:${req}:W1:idea`);
  assert.equal(plan.planRequestId(req, "W1", "ticket-2"), `brief-plan:${req}:W1:ticket-2`);
  assert.throws(() => plan.planRequestId(req, "W1", "anything"), /unknown step/);
  assert.deepEqual(plan.parsePlanRequestId(`brief-plan:${req}:Z3:plan-doc`), { requestId: req, code: "Z3", step: "plan-doc", round: 1 });
  assert.equal(plan.parsePlanRequestId(`brief-plan:${req}:Z3:bogus`), null);
  assert.equal(plan.parsePlanRequestId("morning_brief:projection:x"), null);
});

test("PLA-I43-2 check 2: sending the same codes again posts nothing, wakes nothing and keeps the request id", async () => {
  const first = await plan.sendToPlania(db, { briefId, codes: ["W1", "Z3"] }, { env: ENV });
  const again = await plan.sendToPlania(db, { briefId, codes: ["Z3", "W1"] }, { env: ENV });
  assert.equal(again.request_id, first.request_id);
  assert.deepEqual(again.already_sent, ["Z3", "W1"]);
  assert.deepEqual(again.targets, []);
  assert.equal(again.runs, 0);
  assert.deepEqual(again.estimate_min, [0, 0]);
  assert.equal((await messages("workia")).length + (await messages("zigzag")).length, 2);
  assert.equal((await raw.query(`select count(*)::int n from agent_runs`)).rows[0].n, 2);
  assert.equal((await raw.query(`select count(*)::int n from brief_plan_requests`)).rows[0].n, 1);
  // A new code from the same brief joins the same request; the sent one is left alone.
  const more = (await (await post({ brief_id: briefId, codes: ["W1", "W2"] })).json()) as Sent;
  assert.equal(more.request_id, first.request_id);
  assert.deepEqual(more.already_sent, ["W1"]);
  assert.deepEqual(more.targets.map((t) => [t.codes, t.state, t.note]), [[["W2"], "queued", "after the earlier run"]]);
  assert.deepEqual((await progress(first.request_id)).codes, ["W1", "Z3", "W2"]);
});

test("PLA-I43-2 check 2: the PO's writes with the same request ids make nothing twice, also after a failed run is re-sent", async () => {
  const sent = await plan.sendToPlania(db, { briefId, codes: ["W1"] }, { env: ENV });
  const id = (step: string) => plan.planRequestId(sent.request_id, "W1", step);
  // The run makes the idea, then fails before the initiative; the owner sends W1 again. Same request id, a fresh
  // message and wake.
  const ideaA = (await writes.createTask(db, { project: "workia", kind: "idea", title: "Renewal board" } as never, PO_CTX(id("idea")))) as { key: string };
  const [run] = await runsOf("po-workia");
  await raw.query(`update agent_runs set status = 'fail', summary = 'timed out', ended_at = now() where id = $1`, [run!.id]);
  await plan.resumeWaiting(db);
  const resent = await plan.sendToPlania(db, { briefId, codes: ["W1"] }, { env: ENV });
  assert.equal(resent.request_id, sent.request_id);
  assert.deepEqual(resent.targets.map((t) => [t.codes, t.state]), [[["W1"], "queued"]]);
  const runs = await runsOf("po-workia");
  assert.equal(runs.length, 2);
  assert.match(runs[1]!.summary, new RegExp(`brief plan ${sent.request_id}:`));
  assert.equal((await messages("workia")).length, 2);

  // The second run repeats the same writes: each replays the first response.
  const ideaB = (await writes.createTask(db, { project: "workia", kind: "idea", title: "Renewal board" } as never, PO_CTX(id("idea")))) as { key: string };
  const ini = (await writes.createTask(db, { project: "workia", kind: "initiative", title: "Renewal board", base_branch: "sandbox" } as never, PO_CTX(id("initiative")))) as { key: string };
  await writes.createTask(db, { project: "workia", parent_key: ini.key, title: "Board page", scope: "s", checks: ["c"], status: "Backlog" } as never, PO_CTX(id("ticket-1")));
  // ...and a third try (a retry inside the run) replays all three.
  const iniC = (await writes.createTask(db, { project: "workia", kind: "initiative", title: "Renewal board", base_branch: "sandbox" } as never, PO_CTX(id("initiative")))) as { key: string };
  await writes.createTask(db, { project: "workia", parent_key: ini.key, title: "Board page", scope: "s", checks: ["c"], status: "Backlog" } as never, PO_CTX(id("ticket-1")));
  assert.equal(ideaB.key, ideaA.key);
  assert.equal(iniC.key, ini.key);
  const count = await raw.query(`select kind, count(*)::int n from tasks t where t.key = any($1::text[]) or t.parent_id = (select id from tasks where key = $2) group by kind order by kind`, [[ideaA.key, ini.key], ini.key]);
  assert.deepEqual(count.rows, [{ kind: "idea", n: 1 }, { kind: "initiative", n: 1 }, { kind: "ticket", n: 1 }]);
  const ideas = await raw.query(`select count(*)::int n from write_requests where request_id = $1`, [id("idea")]);
  assert.equal(ideas.rows[0].n, 1);
});

// ---- PLA-I43-3: the result check, the Ready guard and the company-thread summary

const companyMsgs = async () =>
  (await raw.query(`select m.body, m.links from thread_messages m join threads t on t.id = m.thread_id where t.kind = 'company' order by m.at`)).rows as { body: string; links: { kind: string; ref: string }[] }[];
const status = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0]?.status as string;

test("PLA-I43-3 check 1: a ticket a PO run made Ready is put back to Backlog by the server and reported", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1"] }, { env: ENV });
  const [run] = await runsOf("po-workia");
  await poPlans(run!.id, "workia", out.request_id, ["W1"], { ready: ["W1"] });
  const p0 = await progress(out.request_id);
  assert.equal(p0.targets[0]!.state, "queued");
  await endRun(run!.id);
  const tick = await plan.resumeWaiting(db);
  assert.equal(tick.guarded, 1);
  const p = await progress(out.request_id);
  const r = p.ideas[0]!.result!;
  assert.equal(r.status, "created");
  assert.match(r.initiative_key!, /^WRK-I\d+$/);
  assert.match(r.idea_key!, /^WRK-IDEA\d+$/);
  assert.equal(r.ticket_keys!.length, 1);
  assert.equal(await status(r.ticket_keys![0]!), "Backlog");
  assert.match(r.note!, new RegExp(`${r.ticket_keys![0]} was Ready: put back to Backlog`));
  assert.equal(p.targets[0]!.state, "done");
  const ev = await raw.query(`select actor, payload from events where task_key = $1 and type = 'task.status' order by id desc limit 1`, [r.ticket_keys![0]]);
  assert.equal(ev.rows[0].actor.session_id, "brief-plan-guard");
  assert.equal(ev.rows[0].payload.to, "Backlog");
  const [summary] = await companyMsgs();
  assert.match(summary!.body, new RegExp(`^Send to Plania \\(Morning brief 2026-11-14\\):\\n- W1 planned as ${r.initiative_key}, 1 ticket, Backlog \\(${r.ticket_keys![0]} was Ready: put back to Backlog\\)\\.$`));
  assert.deepEqual(summary!.links.map((l) => [l.kind, l.ref]), [["brief_plan", out.request_id]]);
});

test("PLA-I43-3 check 2: duplicate and proposed outcomes are recorded, from the closing line or a posted proposal", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "W2", "W3", "Z3"] }, { env: ENV });
  const [w] = await runsOf("po-workia");
  await poPlans(w!.id, "workia", out.request_id, ["W1", "W2", "W3"], { dup: { W2: "WRK-IDEA7" }, propose: ["W3"] });
  await endRun(w!.id);
  // po-zigzag posts a proposal and no closing line.
  const [z] = await runsOf("po-zigzag");
  await raw.query(
    `insert into thread_messages (thread_id, author_agent, author_role, body, proposal) select t.id, 'po-zigzag', 'product-owner', 'Two ways to do Z3', '{"kind":"choice","title":"Z3","options":[]}'::jsonb from threads t join projects p on p.id = t.project_id where p.slug = 'zigzag'`,
  );
  await endRun(z!.id);
  await plan.resumeWaiting(db);
  const p = await progress(out.request_id);
  assert.deepEqual(
    p.ideas.map((i) => [i.code, i.result?.status, i.result?.note ?? null]),
    [
      ["W1", "created", null],
      ["W2", "duplicate", "duplicate of WRK-IDEA7"],
      ["W3", "proposed", "proposed in Te toca instead of planned"],
      ["Z3", "proposed", "proposed in Te toca instead of planned"],
    ],
  );
  assert.equal(p.ideas[1]!.result!.idea_key, "WRK-IDEA7");
  assert.deepEqual(p.targets.map((t) => t.state), ["done", "done"]);
  assert.equal(p.status, "done");
  const [summary] = await companyMsgs();
  assert.match(summary!.body, /- W2: duplicate of WRK-IDEA7 in Workia\./);
  assert.match(summary!.body, /- W3: proposed in Te toca instead of planned\./);
  assert.match(summary!.body, /- Z3: proposed in Te toca instead of planned\./);
  assert.equal((await companyMsgs()).length, 1);
});

test("PLA-I43-3 check 3: a failed target does not stop the others and is re-queued alone on resend", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "Z3"] }, { env: ENV });
  const [w] = await runsOf("po-workia");
  const [z] = await runsOf("po-zigzag");
  await raw.query(`update agent_runs set status = 'fail', summary = 'timed out after 45 min', ended_at = now() where id = $1`, [w!.id]);
  await poPlans(z!.id, "zigzag", out.request_id, ["Z3"]);
  await endRun(z!.id);
  await plan.resumeWaiting(db);
  let p = await progress(out.request_id);
  assert.deepEqual(p.targets.map((t) => [t.slug, t.state]), [["workia", "failed"], ["zigzag", "done"]]);
  assert.equal(p.status, "partial");
  let company = await companyMsgs();
  assert.equal(company.length, 1);
  assert.match(company[0]!.body, /- W1 failed: run fail: .*timed out after 45 min\./);
  assert.match(company[0]!.body, /- Z3 planned as ZIG-I\d+, 1 ticket, Backlog\./);

  // Ticks repeat nothing.
  await plan.resumeWaiting(db);
  assert.equal((await companyMsgs()).length, 1);

  // Send both again: only the failed workia target goes back in the queue.
  const zigMsgs = (await messages("zigzag")).length;
  const again = await plan.sendToPlania(db, { briefId, codes: ["W1", "Z3"] }, { env: ENV });
  assert.equal(again.request_id, out.request_id);
  assert.deepEqual(again.targets.map((t) => [t.slug, t.codes, t.state]), [["workia", ["W1"], "queued"]]);
  assert.deepEqual(again.already_sent, ["Z3"]);
  assert.equal(again.runs, 1);
  assert.equal((await runsOf("po-workia")).length, 2);
  assert.equal((await runsOf("po-zigzag")).length, 1);
  assert.equal((await messages("zigzag")).length, zigMsgs);
  p = await progress(out.request_id);
  assert.equal(p.targets[1]!.state, "done", "the done target keeps its result");
  assert.equal(p.ideas.find((i) => i.code === "Z3")!.result!.status, "created");

  const w2 = (await runsOf("po-workia"))[1]!;
  await poPlans(w2.id, "workia", out.request_id, ["W1"]);
  await endRun(w2.id);
  await plan.resumeWaiting(db);
  p = await progress(out.request_id);
  assert.equal(p.status, "done");
  company = await companyMsgs();
  assert.equal(company.length, 2, "a new outcome gets a new summary");
  assert.match(company[1]!.body, /- W1 planned as WRK-I\d+, 1 ticket, Backlog\.\n- Z3 planned as ZIG-I\d+, 1 ticket, Backlog\./);
  await plan.resumeWaiting(db);
  assert.equal((await companyMsgs()).length, 2);
});

test("PLA-I43-3: a run that ended ok without planning an idea fails it with the reason", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "W2"] }, { env: ENV });
  const [w] = await runsOf("po-workia");
  await poPlans(w!.id, "workia", out.request_id, ["W1"], { noLine: true });
  await endRun(w!.id);
  await plan.resumeWaiting(db);
  const p = await progress(out.request_id);
  assert.deepEqual(p.ideas.map((i) => [i.code, i.result?.status]), [["W1", "created"], ["W2", "failed"]]);
  assert.equal(p.ideas[1]!.result!.note, "the PO made no plan for W2");
  assert.equal(p.targets[0]!.state, "failed");
});

test("parsePlanLine reads each entry of the closing line", () => {
  const req = "11111111-2222-4333-8444-555555555555";
  const m = plan.parsePlanLine(`Done.\nBrief plan ${req}: W1 -> WRK-I18 (4 tickets, Backlog); W2 -> duplicate of WRK-IDEA7.`, req);
  assert.deepEqual([...m], [["W1", "WRK-I18 (4 tickets, Backlog)"], ["W2", "duplicate of WRK-IDEA7"]]);
  assert.equal(plan.parsePlanLine("Brief plan other: W1 -> X", req).size, 0);
});

// ---- PLA-I88-15: the PO chooses a shape per idea; the result check reads each one

test("PLA-I88-15: parseEntry reads every shape, the old initiative form and an optional why", () => {
  const e = plan.parseEntry;
  assert.deepEqual(e("ticket WRK-31"), { shape: "ticket", key: "WRK-31", keys: [], why: null });
  assert.deepEqual(e("extend WRK-I14 (WRK-I14-6, WRK-I14-7): it fits the billing work"), { shape: "extend", key: "WRK-I14", keys: ["WRK-I14-6", "WRK-I14-7"], why: "it fits the billing work" });
  assert.deepEqual(e("initiative WRK-I19 (4 tickets)"), { shape: "initiative", key: "WRK-I19", keys: [], why: null });
  assert.deepEqual(e("WRK-I18 (4 tickets, Backlog)"), { shape: "initiative", key: "WRK-I18", keys: [], why: null });
  assert.equal(e("sketch first WRK-IDEA9").shape, "sketch_first");
  assert.equal(e("research_first WRK-IDEA9").shape, "research_first");
  assert.deepEqual(e("duplicate of WRK-IDEA7"), { shape: "duplicate", key: "WRK-IDEA7", keys: [], why: null });
  assert.deepEqual(e("not now: the goal this quarter is retention (WRK-I2)"), { shape: "not_now", key: null, keys: [], why: "the goal this quarter is retention (WRK-I2)" });
  assert.equal(e("proposed instead").shape, "proposed");
  assert.equal(e("something else").shape, null);
});

test("PLA-I88-16: closing lines as PO runs really write them (short id, Spanish words, asides) read as meant", () => {
  const req = "11111111-2222-4333-8444-555555555555";
  const read = (body: string) => [...plan.parsePlanLine(body, req)].map(([c, t]) => [c, plan.parseEntry(t)]);
  const one =
    "Plan del brief 11111111: W1 -> ticket WRK-67 (un cambio chico); W2 -> extiende WRK-I15 con WRK-I15-4 (una escena, espera WRK-I15-2); W3 -> iniciativa WRK-I16 (4 fases: enlace, registro, reporte, descuento). Todo queda en Backlog. Necesito de ti: el monto.";
  assert.deepEqual(read(one), [
    ["W1", { shape: "ticket", key: "WRK-67", keys: [], why: null }],
    ["W2", { shape: "extend", key: "WRK-I15", keys: ["WRK-I15-4"], why: null }],
    ["W3", { shape: "initiative", key: "WRK-I16", keys: [], why: null }],
  ]);
  const two =
    "Plan W4, W5, W6 (brief 11111111): W4 -> sketch first, idea WRK-IDEA12, ya en research; W5 -> duplicado de WRK-I13 (ya está hecho, WRK-I13-2); W6 -> no ahora: choca con una decisión fijada («sin envíos automáticos, $0»). Necesito: dime si sigo.";
  const got = read(two) as [string, ReturnType<typeof plan.parseEntry>][];
  assert.deepEqual(got.map(([c, x]) => [c, x.shape, x.key]), [["W4", "sketch_first", "WRK-IDEA12"], ["W5", "duplicate", "WRK-I13"], ["W6", "not_now", null]]);
  assert.equal(got[2]![1].why, "choca con una decisión fijada («sin envíos automáticos, $0»)", "the sentence after the entry is not its why");
  assert.equal(read("W1 -> ticket WRK-67").length, 0, "a body that does not name the request reads as nothing");
  assert.deepEqual(read("Listo (11111111). W1 -> ticket WRK-67; W2 -> ahora no: cuesta dinero")[1], ["W2", { shape: "not_now", key: null, keys: [], why: "cuesta dinero" }], "no heading: from the first code");
});

test("PLA-I88-15 checks 1-6: ticket, extend and initiative; promoted_to set, Ready put back, a retry makes nothing twice", async () => {
  // An open initiative with one ticket already, made earlier by someone else: extend must not count that ticket.
  const other = { actor: { agent: "po-workia", session_id: "earlier-session" }, tool: "create_task" };
  const billing = (await writes.createTask(db, { project: "workia", kind: "initiative", title: "Billing", base_branch: "sandbox" } as never, other)) as { key: string };
  const old = (await writes.createTask(db, { project: "workia", parent_key: billing.key, title: "Billing: old phase", scope: "s", checks: ["c"], status: "Backlog" } as never, other)) as { key: string };

  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "W2", "W3"] }, { env: ENV });
  const [run] = await runsOf("po-workia");
  const c = (code: string, step: string, tool = "create_task") => ({ actor: { agent: "po-workia", session_id: `run-${run!.id.slice(0, 8)}` }, requestId: plan.planRequestId(out.request_id, code, step), tool });
  let keys: Record<string, string> = {};
  const poWrites = async () => {
    // W1: one standalone ticket, left Ready by mistake; the PO does not set promoted_to.
    const i1 = (await writes.createTask(db, { project: "workia", kind: "idea", title: "Renewal board" } as never, c("W1", "idea"))) as { key: string };
    const t1 = (await writes.createTask(db, { project: "workia", title: "Renewal board", scope: "s", checks: ["c"], status: "Ready" } as never, c("W1", "ticket-1"))) as { key: string };
    // W2: two new tickets under the open initiative, one Ready by mistake.
    const i2 = (await writes.createTask(db, { project: "workia", kind: "idea", title: "Contract reminders" } as never, c("W2", "idea"))) as { key: string };
    const t2a = (await writes.createTask(db, { project: "workia", parent_key: billing.key, title: "Reminders: email", scope: "s", checks: ["c"], status: "Backlog" } as never, c("W2", "ticket-1"))) as { key: string };
    const t2b = (await writes.createTask(db, { project: "workia", parent_key: billing.key, title: "Reminders: screen", scope: "s", checks: ["c"], status: "Ready" } as never, c("W2", "ticket-2"))) as { key: string };
    // W3: a new initiative with one ticket.
    const i3 = (await writes.createTask(db, { project: "workia", kind: "idea", title: "Invoice export" } as never, c("W3", "idea"))) as { key: string };
    const ini = (await writes.createTask(db, { project: "workia", kind: "initiative", title: "Invoice export", base_branch: "sandbox" } as never, c("W3", "initiative"))) as { key: string };
    const t3 = (await writes.createTask(db, { project: "workia", parent_key: ini.key, title: "Export: phase 1", scope: "s", checks: ["c"], status: "Backlog" } as never, c("W3", "ticket-1"))) as { key: string };
    keys = { i1: i1.key, t1: t1.key, i2: i2.key, t2a: t2a.key, t2b: t2b.key, i3: i3.key, ini: ini.key, t3: t3.key };
    await threads.postMessage(
      db,
      await threads.resolveThread(db, "workia"),
      { author: { agent: "po-workia", role: "product-owner" }, body: `Brief plan ${out.request_id}: W1 -> ticket ${t1.key}; W2 -> extend ${billing.key} (${t2a.key}, ${t2b.key}): it is billing work; W3 -> initiative ${ini.key} (1 tickets).` },
      c("W1", "line", "thread_post"),
    );
  };
  await poWrites();
  await endRun(run!.id);
  const tick = await plan.resumeWaiting(db);
  assert.equal(tick.guarded, 2);
  const p = await progress(out.request_id);
  const by = Object.fromEntries(p.ideas.map((i) => [i.code, i.result!]));

  // Check 2: a standalone ticket is planned, not failed.
  assert.deepEqual([by.W1!.status, by.W1!.shape, by.W1!.ticket_keys], ["created", "ticket", [keys.t1]]);
  // Check 3: extend reports only its new tickets, not the old one.
  assert.deepEqual([by.W2!.status, by.W2!.shape, by.W2!.initiative_key, by.W2!.ticket_keys, by.W2!.why], ["created", "extend", billing.key, [keys.t2a, keys.t2b], "it is billing work"]);
  assert.ok(!by.W2!.ticket_keys!.includes(old.key));
  assert.deepEqual([by.W3!.shape, by.W3!.initiative_key, by.W3!.ticket_keys], ["initiative", keys.ini, [keys.t3]]);
  assert.equal(p.targets[0]!.state, "done");

  // Check 4: each idea the run made is promoted to what it became.
  const promoted = async (key: string) => (await raw.query(`select promoted_to from tasks where key = $1`, [key])).rows[0].promoted_to as string | null;
  assert.equal(await promoted(keys.i1!), keys.t1);
  assert.equal(await promoted(keys.i2!), billing.key);
  assert.equal(await promoted(keys.i3!), keys.ini);

  // Check 5: a Ready ticket of any shape goes back to Backlog and is reported on its own idea.
  assert.equal(await status(keys.t1!), "Backlog");
  assert.equal(await status(keys.t2b!), "Backlog");
  assert.match(by.W1!.note!, new RegExp(`${keys.t1} was Ready: put back to Backlog`));
  assert.match(by.W2!.note!, new RegExp(`${keys.t2b} was Ready: put back to Backlog`));

  // The summary says each shape in plain words.
  const [summary] = await companyMsgs();
  assert.match(summary!.body, new RegExp(`- W1 planned as one ticket, ${keys.t1}, Backlog \\(${keys.t1} was Ready: put back to Backlog\\)\\.`));
  assert.match(summary!.body, new RegExp(`- W2 added to ${billing.key}: 2 new tickets \\(${keys.t2a}, ${keys.t2b}\\), Backlog`));
  assert.match(summary!.body, new RegExp(`- W3 planned as ${keys.ini}, 1 ticket, Backlog\\.`));

  // Check 6: the same run's writes again (a retry) make nothing new, and the results stay the same.
  const before = (await raw.query(`select count(*)::int n from tasks`)).rows[0].n;
  const first = keys;
  await poWrites();
  assert.deepEqual(keys, first);
  assert.equal((await raw.query(`select count(*)::int n from tasks`)).rows[0].n, before);
});

test("PLA-I88-15: sketch first keeps the idea unpromoted, not now creates nothing, a shape with nothing made fails with the reason", async () => {
  const out = await plan.sendToPlania(db, { briefId, codes: ["W1", "W2", "W3"] }, { env: ENV });
  const [run] = await runsOf("po-workia");
  const c = (code: string, step: string, tool = "create_task") => ({ actor: { agent: "po-workia", session_id: `run-${run!.id.slice(0, 8)}` }, requestId: plan.planRequestId(out.request_id, code, step), tool });
  const idea2 = (await writes.createTask(db, { project: "workia", kind: "idea", title: "Contract reminders" } as never, c("W2", "idea"))) as { key: string };
  await threads.postMessage(
    db,
    await threads.resolveThread(db, "workia"),
    { author: { agent: "po-workia", role: "product-owner" }, body: `Brief plan ${out.request_id}: W1 -> not now: the goal is retention; W2 -> sketch first ${idea2.key}; W3 -> ticket.` },
    c("W1", "line", "thread_post"),
  );
  await endRun(run!.id);
  await plan.resumeWaiting(db);
  const p = await progress(out.request_id);
  const sketched = p.ideas[1]!.result!;
  assert.deepEqual([sketched.status, sketched.ticket_keys], ["created", []]);
  assert.equal((await raw.query(`select promoted_to from tasks where key = $1`, [sketched.idea_key])).rows[0].promoted_to, null);
  assert.deepEqual(
    p.ideas.map((i) => [i.code, i.result?.status, i.result?.shape, i.result?.why ?? null]),
    [
      ["W1", "not_now", "not_now", "the goal is retention"],
      ["W2", "created", "sketch_first", null],
      ["W3", "failed", "ticket", null],
    ],
  );
  assert.equal(p.ideas[2]!.result!.note, "the PO said ticket for W3 but made nothing for it");
  const [summary] = await companyMsgs();
  assert.match(summary!.body, /- W1: not now, the goal is retention\./);
  assert.match(summary!.body, new RegExp(`- W2 gets a sketch first, as ${idea2.key}\\.`));
});

test("PLA-379: in Spanish the summary names each idea by its title, with no key and no English", () => {
  const req = { codes: ["W1", "W2"], ideas: [{ code: "W1", title: "Tablero" }, { code: "W2", title: "Avisos" }], targets: [{ slug: "workia", codes: ["W1", "W2"], results: [{ code: "W1", status: "created", initiative_key: "WRK-I9", ticket_keys: ["WRK-1"] }, { code: "W2", status: "failed", note: "no bot" }] }] };
  assert.deepEqual(plan.summaryLines(req as never, new Map([["workia", "Workia"]]), "es"), [
    "«Tablero» quedó planeada en Workia con 1 paso, sin empezar.",
    "«Avisos» no se pudo planear en Workia. El motivo está en la idea, en el Brief.",
  ]);
});
