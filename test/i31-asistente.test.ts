// PLA-I31-2: Asistente's 07:00 brief and 2-hourly check, on a fake clock. Throwaway DB; no claude.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
process.env.PLANIA_HOME_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");
const writes = await import("../src/mcp/writes.js");
const asistente = await import("../src/runner/asistente.js");
const { jobsToStart } = await import("../src/jobs/index.js");
const schedule = await import("../src/brief/schedule.js");

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
let closeDb: () => Promise<void>;
const TZ = "America/Mexico_City";
// PLA-I41-6: the brief tick starts the Morning brief pipeline; the fake spawnPass answers like a missing read token,
// so every brief here is facts only and no claude process exists.
let clock = new Date();
const deps = {
  tz: TZ,
  env: { PLANIA_HOME_PROJECT: "micasa" } as NodeJS.ProcessEnv,
  brief: { now: () => clock, liveRuns: () => [], pollMs: 1, spawnPass: async () => ({ ok: false, reason: "no_token", summary: "Add PLANIA_BRIEF_TOKEN (read scope) to .env", attempts: 0, logPath: null }) as never },
};
// One asistente tick on the test clock; waits for a scheduled brief it started.
async function tick(now: Date, d: typeof deps = deps) {
  clock = now;
  const out = await asistente.runAsistente(db, now, d);
  await schedule.waitForScheduledBrief();
  return out;
}
const ctx = { actor: { agent: "test-agent", session_id: "s-i31-2" } };

async function id(table: "agents" | "projects", slug: string): Promise<string> {
  return (await raw.query(`select id from ${table} where slug = $1`, [slug])).rows[0].id as string;
}
const questionsOn = async (key: string) =>
  (await raw.query(`select q.question, q.asked_by from questions q join tasks t on t.id = q.task_id where t.key = $1`, [key])).rows as { question: string; asked_by: { agent: string } }[];

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
});

beforeEach(async () => {
  asistente.resetAsistenteForTests();
  await raw.query(`delete from events where type in ('asistente.brief', 'asistente.check')`);
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from questions`);
  await raw.query(`update projects set runs_paused = true`);
  await raw.query(`update runner_settings set company_paused = false`);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("I31-2 #1: on a fake clock the brief fires once, at 07:00 local, and the check 12 times in 24 h", async () => {
  // 2026-11-10 00:00 in Mexico City is 06:00Z. One tick every 10 minutes for 24 hours.
  const start = Date.parse("2026-11-10T06:00:00Z");
  const briefs: string[] = [];
  let checks = 0;
  for (let t = start; t < start + 24 * 3_600_000; t += 10 * 60_000) {
    const now = new Date(t);
    const out = await tick(now);
    if (out.brief) briefs.push(now.toISOString());
    checks += out.check;
  }
  assert.deepEqual(briefs, ["2026-11-10T13:00:00.000Z"], "07:00 in America/Mexico_City");
  assert.equal(checks, 12);
  assert.deepEqual(asistente.localParts(new Date("2026-11-10T13:00:00Z"), TZ), { date: "2026-11-10", hour: 7 });
  // The job is one of the always-on jobs (it spawns nothing), not gated on PLANIA_JOBS like the heartbeat.
  assert.equal(jobsToStart().some((j) => j.name === "asistente"), true);
  assert.equal(jobsToStart().some((j) => j.name === "heartbeat"), false);
});

test("I31-2: a server asleep at 07:00 writes the brief on its first tick after, once that day", async () => {
  const late = new Date("2026-11-11T16:30:00Z"); // 10:30 local
  assert.equal((await tick(late)).brief, 1);
  assert.equal((await tick(new Date(late.getTime() + 3_600_000))).brief, 0);
  // Before 07:00 the next day: nothing yet.
  assert.equal((await tick(new Date("2026-11-12T12:00:00Z"))).brief, 0);
});

test("I31-2 #2 (PLA-21): a heavy week yields no budget line and no ask; the brief is stored and posted", async () => {
  const micasa = await id("projects", "micasa");
  await raw.query(`update projects set runs_paused = false where slug = 'micasa'`);
  await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, started_at, ended_at, queued_at, tokens_total, summary)
     values ($1, $2, 'taller', 'ok', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour', 850000, 'ok: success, 9 turns')`,
    [await id("agents", "taller"), micasa],
  );
  const now = new Date();
  const lines = await asistente.buildBrief(db, now);
  for (const line of lines) assert.doesNotMatch(line, /presupuesto|límite|limit|budget/i);

  // A zone where it is already past 07:00, so this tick also writes the brief.
  const tz = now.getUTCHours() >= 7 ? "UTC" : "Pacific/Kiritimati";
  const out = await tick(now, { ...deps, tz });
  assert.equal(out.brief, 1);
  assert.equal(out.check, 1);
  assert.equal(out.asks, 0);
  assert.equal((await raw.query(`select count(*)::int as n from questions`)).rows[0].n, 0);
  const check = (await raw.query(`select payload from events where type = 'asistente.check' order by id desc limit 1`)).rows[0];
  for (const line of (check?.payload.lines ?? []) as string[]) assert.doesNotMatch(line, /presupuesto/i);

  // PLA-I41-6: the brief is the Morning brief's 0-token projection ({lines, generated_at}; GET /api/company reads it).
  await schedule.waitForScheduledBrief();
  const brief = await asistente.latestBrief(db);
  assert.ok(brief);
  assert.deepEqual(Object.keys(brief).sort(), ["generated_at", "lines"]);
  assert.ok(brief.lines.length > 0);
  for (const line of brief.lines) assert.doesNotMatch(line, /presupuesto|budget/i);
  const ev = (await raw.query(`select payload from events where type = 'asistente.brief' order by id desc limit 1`)).rows[0].payload;
  assert.equal(ev.source, "morning_brief");
  // No free-text summary is posted in the company thread any more (D1).
  const res = await app.request("/api/threads/company", { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } });
  const thread = (await res.json()) as { messages: { author: { agent: string }; body: string }[] };
  assert.equal(thread.messages.some((m) => m.body.startsWith("Resumen del servidor")), false);
});

test("I31-2: there is no brief before the first one", async () => {
  assert.equal(await asistente.latestBrief(db), null);
});

test("I31-2 #3: the same failure twice yields exactly one ask; a different failure yields none", async () => {
  const micasa = await id("projects", "micasa");
  const taller = await id("agents", "taller");
  await writes.createTask(db, { project: "micasa", key: "AS-FAIL", title: "Falla", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  await writes.createTask(db, { project: "micasa", key: "AS-ONCE", title: "Otra", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  const run = (key: string, summary: string, minutesAgo: number) =>
    raw.query(
      `insert into agent_runs (agent_id, project_id, task_key, role, status, started_at, ended_at, queued_at, summary)
       values ($1, $2, $3, 'taller', 'fail', now() - make_interval(mins => $5), now() - make_interval(mins => $5), now() - make_interval(mins => $5), $4)`,
      [taller, micasa, key, summary, minutesAgo],
    );
  await run("AS-FAIL", "fail: error_max_turns (40 turns, session aaaa1111)", 120);
  await run("AS-FAIL", "fail: error_max_turns (40 turns, session bbbb2222)", 10);
  await run("AS-ONCE", "fail: no result", 120);
  await run("AS-ONCE", "fail: error_max_turns (40 turns, session cccc3333)", 10);

  const t0 = new Date();
  const first = await tick(t0);
  assert.equal(first.asks, 1);
  const qs = await questionsOn("AS-FAIL");
  assert.equal(qs.length, 1);
  assert.equal(qs[0]!.asked_by.agent, "asistente");
  assert.match(qs[0]!.question, /taller falló dos veces seguidas igual en AS-FAIL: fail: error_max_turns \(N turns\)/);
  assert.equal((await raw.query(`select status from tasks where key = 'AS-FAIL'`)).rows[0].status, "Needs owner");
  assert.equal((await questionsOn("AS-ONCE")).length, 0);

  // The next check (another slot) and a third identical failure ask nothing more.
  await run("AS-FAIL", "fail: error_max_turns (40 turns, session dddd4444)", 1);
  const later = await tick(new Date(t0.getTime() + 2 * 3_600_000));
  assert.equal(later.check, 1);
  assert.equal(later.asks, 0);
  assert.equal((await questionsOn("AS-FAIL")).length, 1);
  assert.equal((await raw.query(`select count(*)::int as n from questions`)).rows[0].n, 1);
});

test("PLA-340: two old failures on a step that has moved on since ask nothing", async () => {
  const micasa = await id("projects", "micasa");
  const taller = await id("agents", "taller");
  const run = (key: string, status: string, minutesAgo: number, summary: string | null = "fail: worktree add") =>
    raw.query(
      `insert into agent_runs (agent_id, project_id, task_key, work_key, role, status, started_at, ended_at, queued_at, summary)
       values ($1, $2, $3, $3, 'taller', $4, now() - make_interval(mins => $5), case when $4 = 'fail' then now() - make_interval(mins => $5) end, now() - make_interval(mins => $5), $6)`,
      [taller, micasa, key, status, minutesAgo, status === "fail" ? summary : ""],
    );
  const before = (await raw.query(`select count(*)::int as n from questions`)).rows[0].n as number;
  for (const [key, liveStatus] of [["AS-RUNNING", "running"], ["AS-STARTING", "starting"], ["AS-QUEUED", "queued"]] as const) {
    await writes.createTask(db, { project: "micasa", key, title: key, scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
    await run(key, "fail", 60);
    await run(key, "fail", 30);
    await run(key, liveStatus, 1);
  }
  // Retaken by hand after the second failure: claimed, no runner run.
  await writes.createTask(db, { project: "micasa", key: "AS-CLAIMED", title: "Retomado", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  await run("AS-CLAIMED", "fail", 60);
  await run("AS-CLAIMED", "fail", 30);
  await raw.query(`update tasks set claimed_at = now() - interval '5 minutes' where key = 'AS-CLAIMED'`);
  // Nothing since the second failure, and a claim older than it: still asked about, once.
  await writes.createTask(db, { project: "micasa", key: "AS-STILL", title: "Sigue igual", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  await run("AS-STILL", "fail", 60);
  await run("AS-STILL", "fail", 30);
  await raw.query(`update tasks set claimed_at = now() - interval '45 minutes' where key = 'AS-STILL'`);

  const found = await asistente.findings(db, new Date());
  const lines = found.repeated.map((r) => r.line).join("\n");
  assert.doesNotMatch(lines, /AS-RUNNING|AS-STARTING|AS-QUEUED|AS-CLAIMED/, "a step that moved on is no finding");
  assert.match(lines, /AS-STILL/);

  const out = await tick(new Date(Date.now() + 6 * 3_600_000));
  assert.equal(out.asks, 1);
  for (const key of ["AS-RUNNING", "AS-STARTING", "AS-QUEUED", "AS-CLAIMED"]) {
    assert.equal((await questionsOn(key)).length, 0, key);
    assert.equal((await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status, "Ready", `${key} keeps its status`);
  }
  assert.equal((await questionsOn("AS-STILL")).length, 1);
  assert.equal((await raw.query(`select count(*)::int as n from questions`)).rows[0].n, before + 1);
  await raw.query(`delete from agent_runs where task_key like 'AS-%' and status in ('queued', 'starting', 'running')`);
});

test("I31-2: stuck and quiet look only at running projects", async () => {
  const micasa = await id("projects", "micasa");
  await writes.createTask(db, { project: "micasa", key: "AS-STUCK", title: "Atascada", scope: "s", checks: ["c"], status: "Ready" } as never, ctx);
  await raw.query(`update tasks set status = 'In progress' where key = 'AS-STUCK'`);
  const future = new Date(Date.now() + 3 * 24 * 3_600_000);
  // Paused: nothing.
  let f = await asistente.findings(db, future);
  assert.deepEqual([...f.quiet, ...f.stuck], []);
  await raw.query(`update projects set runs_paused = false where id = $1`, [micasa]);
  f = await asistente.findings(db, future);
  assert.equal(f.quiet.length, 1);
  assert.match(f.quiet[0]!, /^MiCasa lleva 3 días sin movimiento\.$/);
  assert.equal(f.stuck.length, 1);
  assert.match(f.stuck[0]!, /^AS-STUCK \(MiCasa\) está atascada: \d+ h en curso sin movimiento\.$/);
  // PLA-379: days pass and the finding is the same one; the check records it, and wakes, once.
  assert.deepEqual((await asistente.findings(db, new Date(future.getTime() + 24 * 3_600_000))).ids, f.ids);
  const checks = async () => (await raw.query(`select payload from events where type = 'asistente.check' order by id`)).rows as { payload: { ids: string[] } }[];
  await raw.query(`delete from events where type = 'asistente.check'`);
  const at = (h: number) => asistente.runAsistente(db, new Date(future.getTime() + h * 3_600_000), deps);
  for (const h of [0, 2, 24, 48, 72]) await at(h);
  assert.equal((await checks()).length, 1);
  assert.ok((await checks())[0]!.payload.ids.includes("quiet:micasa"));
  // Asistente's own events are not movement.
  await raw.query(`insert into events (project_id, actor, type, payload, created_at) values ($1, '{"agent":"asistente"}', 'comment', '{}', $2)`, [micasa, new Date(future.getTime() + 73 * 3_600_000)]);
  assert.ok((await asistente.findings(db, new Date(future.getTime() + 74 * 3_600_000))).ids.includes("quiet:micasa"));
  // It moves (recorded, no wake), goes quiet again: news again.
  await raw.query(`insert into events (project_id, actor, type, payload, created_at) values ($1, '{"agent":"taller"}', 'comment', '{}', $2)`, [micasa, new Date(future.getTime() + 95 * 3_600_000)]);
  assert.equal((await at(96)).check_run, 0);
  assert.ok(!(await checks()).at(-1)!.payload.ids.includes("quiet:micasa"));
  await at(96 + 72);
  assert.ok((await checks()).at(-1)!.payload.ids.includes("quiet:micasa"));
  assert.equal((await checks()).length, 3);
  assert.equal(asistente.failureSignature("fail: error_max_turns (12 turns, session ab12cd34)"), "fail: error_max_turns (N turns)");
});

test("PLA-379: Asistente's «which project?» is an ask on an idea and waits in Te toca, even with that project paused", async () => {
  const { ask } = await import("../src/mcp/questions.js");
  const { companyRoutes } = await import("../src/api/company.js");
  const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
  const as = { actor: { agent: "asistente", session_id: "s-which" } };
  const idea = (await writes.createTask(db, { project: "micasa", kind: "idea", title: "Recordatorios por la mañana" } as never, as)) as { key: string };
  await ask(db, { project: "micasa", key: idea.key, question: "¿Para qué proyecto es «Recordatorios por la mañana»?", options: ["MiCasa", "Zigzag"], human_only: true } as never, as);
  const res = await companyRoutes.request("/", { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } });
  const found = ((await res.json()) as { decisions: { kind: string; ref: string | null; options: unknown }[] }).decisions.find((d) => d.ref === idea.key);
  assert.equal(found?.kind, "question");
  assert.match(JSON.stringify(found?.options), /Zigzag/);
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../kit/roles/asistente.md", import.meta.url), "utf8"), /`human_only: true`/, "Asistente is told to: Te toca hides the rest on a paused project");
});
