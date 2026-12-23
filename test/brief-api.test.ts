// PLA-I41-6: the Morning brief API contract (spec §7.3), through the app with the session cookie. Throwaway test DB
// and a fake spawnPass: no claude, no live database.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
process.env.PLANIA_TZ = "America/Mexico_City";
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { setBriefApiDepsForTests } = await import("../src/api/brief.js");
const { saveBriefSettings } = await import("../src/brief/settings.js");
const { BriefData } = await import("../src/brief/types.js");
type PassOutcome = import("../src/brief/claude.js").PassOutcome<unknown>;

type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-brief-api-test-"));
const ENV = { HOME: scratch, PLANIA_TZ: "America/Mexico_City", PLANIA_HOME_PROJECT: "workia", PLANIA_BRIEF_TOKEN: "brief-read-token-value" } as NodeJS.ProcessEnv;
const ok = (data: unknown): PassOutcome => ({ ok: true, data, attempts: 1, turns: 2, tokens: { input: 1, output: 2, cacheRead: 0, cacheCreate: 0, total: 3 }, models: [], logPath: "/tmp/fake-brief-pass.jsonl" });
const ITEMS = {
  items: [
    { app: "zigzag", status: "blocker", ref: "ZIG-3", title: "Prod checkout is broken" },
    { app: "workia", status: "needs_you", ref: "WRK-1", title: "Decide the pricing page" },
    { app: "workia", status: "next", ref: "WRK-2", title: "Start the renewal board" },
  ],
};
const IDEAS = { ideas: [{ app: "workia", title: "Renewal board", why: "Contracts due soon." }] };

let gate: Promise<void> = Promise.resolve();
let passes: string[] = [];
setBriefApiDepsForTests({
  env: ENV,
  liveRuns: () => [],
  pollMs: 2,
  tmpDir: path.join(scratch, "tmp"),
  spawnPass: (async (_db: unknown, input: { pass: string }) => {
    passes.push(input.pass);
    await gate;
    return input.pass === "brief" ? ok(ITEMS) : ok(IDEAS);
  }) as never,
});

const cookie = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const json = () => ({ ...cookie(), "Content-Type": "application/json" });
const get = (p: string) => app.request(`/api/brief${p}`, { headers: cookie() });
const send = (method: string, p: string, body?: unknown) => app.request(`/api/brief${p}`, { method, headers: json(), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

async function untilIdle() {
  for (let i = 0; i < 400; i += 1) {
    const l = (await (await get("/latest")).json()) as { run: unknown };
    if (!l.run) {
      // The row says done a moment before the run frees its lock.
      await new Promise((r) => setTimeout(r, 100));
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("the run did not end");
}

before(async () => {
  raw = await resetTestDb();
  await raw.query(`update projects set runs_paused = false`); // PLA-379: the brief covers active projects only
  ({ db } = makeDb());
  await saveBriefSettings(db, { github_mode: "off" });
});

after(async () => {
  setBriefApiDepsForTests({});
  await raw.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("every route needs the session cookie", async () => {
  for (const [method, p] of [["GET", "/latest"], ["GET", "/history"], ["GET", "/2026-11-13"], ["POST", "/run"], ["PUT", "/checks/x"], ["DELETE", "/checks/x"], ["GET", "/settings"], ["PUT", "/settings"], ["POST", "/plan"], ["GET", "/plan/1"], ["GET", "/personas/workia"], ["PUT", "/personas/workia"], ["GET", "/doctor"]] as const) {
    const res = await app.request(`/api/brief${p}`, { method });
    assert.equal(res.status, 401, `${method} ${p}`);
  }
});

test("GET /latest before any brief: no brief, no checks, no run", async () => {
  const res = await get("/latest");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { brief: null, checks: [], run: null, last_run: null, plan_id: null, home_project: "workia" });
});

test("POST /run: 202 {run_id}; a second press while it runs is 409 BRIEF_RUNNING with the run id; latest shows the run", async () => {
  let release!: () => void;
  gate = new Promise<void>((r) => (release = r));
  passes = [];
  const first = await send("POST", "/run");
  assert.equal(first.status, 202);
  const { run_id } = (await first.json()) as { run_id: string };
  assert.match(run_id, /^[0-9a-f-]{36}$/);

  const second = await send("POST", "/run", {});
  assert.equal(second.status, 409);
  assert.deepEqual(await second.json(), { error: "BRIEF_RUNNING", run_id });

  for (let i = 0; i < 300 && ((await (await get("/latest")).json()) as { run?: { status: string } }).run?.status !== "running"; i += 1) await new Promise((r) => setTimeout(r, 10));
  const during = (await (await get("/latest")).json()) as { run: { id: string; status: string; started_at: string; waiting_for_build: boolean } };
  assert.equal(during.run.id, run_id);
  assert.equal(during.run.status, "running");
  assert.equal(during.run.waiting_for_build, false);
  assert.ok(!Number.isNaN(Date.parse(during.run.started_at)));

  release();
  await untilIdle();
  assert.deepEqual(passes, ["brief", "ideas"]);
  const latest = (await (await get("/latest")).json()) as { brief: { id: string; local_date: string; trigger: string; mode: string; data: unknown }; checks: string[]; run: null };
  assert.equal(latest.run, null);
  assert.equal(latest.brief.trigger, "manual");
  assert.equal(latest.brief.mode, "full");
  BriefData.parse(latest.brief.data);
  assert.deepEqual(latest.checks, []);
  const row = (await raw.query(`select trigger from morning_briefs where id = $1`, [latest.brief.id])).rows[0];
  assert.equal(row.trigger, "manual");
});

test("POST /run: passes picks the passes, trigger cli is stored, a bad body is 400", async () => {
  gate = Promise.resolve();
  passes = [];
  const res = await send("POST", "/run", { passes: ["brief"], trigger: "cli" });
  assert.equal(res.status, 202);
  await untilIdle();
  assert.deepEqual(passes, ["brief"]);
  const [b] = (await raw.query(`select trigger from morning_briefs order by generated_at desc limit 1`)).rows;
  assert.equal(b.trigger, "cli");
  for (const body of [{ passes: ["write"] }, { passes: [] }, { trigger: "schedule" }, { extra: 1 }]) assert.equal((await send("POST", "/run", body)).status, 400, JSON.stringify(body));
  const notJson = await app.request("/api/brief/run", { method: "POST", headers: { ...cookie(), "Content-Type": "text/plain" }, body: "x" });
  assert.equal(notJson.status, 415);
});

test("PUT / DELETE /checks/:itemId check and uncheck; latest lists the checked ids of its brief", async () => {
  const latest = (await (await get("/latest")).json()) as { brief: { data: { items: { id: string }[]; ideas: { id: string }[] } } };
  const id = latest.brief.data.items[0]!.id;
  const idea = latest.brief.data.ideas[0]!.id;
  const put = await send("PUT", `/checks/${encodeURIComponent(id)}`);
  assert.equal(put.status, 200);
  assert.deepEqual(await put.json(), { item_id: id, checked: true });
  assert.equal((await send("PUT", `/checks/${encodeURIComponent(id)}`)).status, 200, "checking twice is fine");
  await send("PUT", `/checks/${encodeURIComponent(idea)}`);
  assert.deepEqual(((await (await get("/latest")).json()) as { checks: string[] }).checks, [id, idea].sort());
  const del = await send("DELETE", `/checks/${encodeURIComponent(id)}`);
  assert.deepEqual(await del.json(), { item_id: id, checked: false });
  assert.deepEqual(((await (await get("/latest")).json()) as { checks: string[] }).checks, [idea]);
  for (const bad of ["x", "i|Workia|abc", `i|workia|${"0".repeat(11)}`]) assert.equal((await send("PUT", `/checks/${encodeURIComponent(bad)}`)).status, 400, bad);
});

test("GET /history?days=14 lists the newest brief per date with counts; days out of range is 400", async () => {
  // An older brief, two days back.
  const data = { items: [{ status: "needs_you" }, { status: "blocker" }, { status: "next" }], ideas: [{}, {}] };
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(twoDaysAgo);
  await raw.query(`insert into morning_briefs (local_date, generated_at, trigger, mode, data) values ($1, $2, 'schedule', 'partial', $3)`, [d, twoDaysAgo, data]);
  const res = await get("/history?days=14");
  assert.equal(res.status, 200);
  const rows = (await res.json()) as { id: string; local_date: string; generated_at: string; mode: string; needs: number; next: number; ideas: number }[];
  assert.equal(rows.length, 2, "one per date (today has two briefs)");
  assert.deepEqual(Object.keys(rows[0]!).sort(), ["generated_at", "id", "ideas", "local_date", "mode", "needs", "next"]);
  assert.equal(rows[0]!.mode, "full", "newest first: today's newest brief");
  assert.deepEqual(rows[1], { ...rows[1]!, local_date: d, mode: "partial", needs: 2, next: 1, ideas: 2 });
  assert.equal((await get("/history")).status, 200, "days defaults to 14");
  assert.equal(((await (await get("/history?days=1")).json()) as unknown[]).length, 1);
  for (const q of ["0", "91", "abc", "-1"]) assert.equal((await get(`/history?days=${q}`)).status, 400, q);
});

test("GET /:date is the newest brief of that local date; unknown or bad dates are 404", async () => {
  const latest = (await (await get("/latest")).json()) as { brief: { id: string; local_date: string } };
  const res = await get(`/${latest.brief.local_date}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { brief: { id: string }; checks: string[] };
  assert.equal(body.brief.id, latest.brief.id);
  assert.ok(Array.isArray(body.checks));
  assert.equal((await get("/2020-01-01")).status, 404);
  assert.equal((await get("/2026-13-45")).status, 404);
});

test("GET / PUT /settings: brief_settings, the resolved zone and owner, and persona doc ids; invalid patches are 400", async () => {
  const pid = (await raw.query(`select id from projects where slug = 'zigzag'`)).rows[0].id;
  const doc = (await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Idea persona', 'You run a repair shop.', '{"agent":"t","session_id":"s"}') returning id`, [pid])).rows[0].id;
  const res = await get("/settings");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { settings: Record<string, unknown>; resolved: Record<string, string>; personas: { project: string; doc_id: string }[] };
  assert.equal(body.settings.run_at, "07:00");
  assert.equal(body.settings.fallback_at, "11:00");
  assert.equal(body.settings.enabled, true);
  assert.deepEqual(body.resolved, { timezone: "America/Mexico_City", timezone_label: "Mexico City", owner_name: body.resolved.owner_name });
  assert.deepEqual(body.personas, [{ project: "zigzag", doc_id: doc }]);
  assert.doesNotMatch(JSON.stringify(body), /brief-read-token-value|test-read-token/);

  const put = await send("PUT", "/settings", { run_at: "07:30", fallback_at: "12:00", language: "es" });
  assert.equal(put.status, 200);
  const saved = (await put.json()) as { settings: { run_at: string; fallback_at: string; language: string } };
  assert.deepEqual([saved.settings.run_at, saved.settings.fallback_at, saved.settings.language], ["07:30", "12:00", "es"]);
  assert.equal(((await (await get("/settings")).json()) as { settings: { run_at: string } }).settings.run_at, "07:30");

  const bad = await send("PUT", "/settings", { run_at: "25:00" });
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { error: string }).error, "INVALID_SETTINGS");
  assert.equal((await send("PUT", "/settings", { nope: true })).status, 400, "unknown keys are refused");
  assert.equal((await send("PUT", "/settings", [1])).status, 400);
  await send("PUT", "/settings", { run_at: "07:00", fallback_at: "11:00", language: "en" });
});

test("PLA-I42-4: GET /settings lists every project with its resolved letter, order and include flags", async () => {
  const body = (await (await get("/settings")).json()) as { projects: { slug: string; letter: string; order: number; include: boolean; include_ideas: boolean }[] };
  assert.ok(body.projects.length >= 2);
  assert.deepEqual(body.projects.map((p) => p.order), body.projects.map((_, i) => i));
  for (const p of body.projects) {
    assert.match(p.letter, /^[A-WYZ]$/);
    assert.equal(typeof p.include, "boolean");
  }
  await send("PUT", "/settings", { projects: { zigzag: { include: false, include_ideas: false, letter: "Q", order: 0 } } });
  const after = (await (await get("/settings")).json()) as { projects: { slug: string; letter: string; order: number; include: boolean }[] };
  const z = after.projects.find((p) => p.slug === "zigzag")!;
  assert.deepEqual([z.letter, z.order, z.include], ["Q", 0, false]);
  await send("PUT", "/settings", { projects: { zigzag: {} } });
});

test("PLA-I42-4: GET / PUT /personas/:slug read and save the project's Idea persona doc; a stale version is 409", async () => {
  const none = (await (await get("/personas/workia")).json()) as { doc_id: string | null; markdown: string; version: number | null };
  assert.deepEqual([none.doc_id, none.markdown, none.version], [null, "", null]);
  const made = await send("PUT", "/personas/workia", { markdown: "You run HR for a multi-branch store." });
  assert.equal(made.status, 200);
  const doc = (await made.json()) as { doc_id: string; version: number; markdown: string };
  assert.equal(doc.version, 1);
  const row = (await raw.query(`select d.title, d.markdown, d.task_id from docs d join projects p on p.id = d.project_id where p.slug = 'workia' and d.title = 'Idea persona'`)).rows;
  assert.deepEqual(row, [{ title: "Idea persona", markdown: "You run HR for a multi-branch store.", task_id: null }]);
  const again = await send("PUT", "/personas/workia", { markdown: "Second take.", version: 1 });
  assert.equal(((await again.json()) as { version: number }).version, 2);
  assert.equal((await send("PUT", "/personas/workia", { markdown: "Late.", version: 1 })).status, 409, "stale version");
  assert.equal((await send("PUT", "/personas/workia", { markdown: "No version." })).status, 409, "creating over an existing doc");
  assert.equal(((await (await get("/personas/workia")).json()) as { markdown: string }).markdown, "Second take.");
  const settings = (await (await get("/settings")).json()) as { personas: { project: string }[] };
  assert.ok(settings.personas.some((p) => p.project === "workia"));
  assert.equal((await get("/personas/nope")).status, 404);
  assert.equal((await get("/personas/Bad_Slug")).status, 400);
  assert.equal((await send("PUT", "/personas/workia", { markdown: 3 })).status, 400);
});

test("PLA-I42-4: GET /doctor is the read-only Setup check without the claude dry run, and prints no values", async () => {
  const res = await get("/doctor");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { lines: { ok: boolean; text: string }[] };
  assert.ok(body.lines.length >= 5);
  assert.ok(body.lines.every((l) => typeof l.ok === "boolean" && typeof l.text === "string"));
  assert.ok(body.lines.some((l) => /claude logged in: skipped/.test(l.text)));
  assert.ok(body.lines.some((l) => /store open/.test(l.text) && l.ok));
  assert.doesNotMatch(JSON.stringify(body), /brief-read-token-value|test-read-token|\/Users\//);
});

test("POST /plan and GET /plan/:id: bad input is 400 or 404, never 501 (PLA-I43-1)", async () => {
  const bad = await send("POST", "/plan", { brief_id: "x" });
  assert.equal(bad.status, 400);
  const missing = await send("POST", "/plan", { brief_id: "00000000-0000-4000-8000-000000000000", codes: ["W1"] });
  assert.equal(missing.status, 404);
  assert.equal(((await missing.json()) as { error: string }).error, "BRIEF_NOT_FOUND");
  assert.equal((await get("/plan/abc")).status, 404);
});

// PLA-I44-2: the sheet's read-only Setup check: the doctor's lines, never the claude dry run, never a value.
test("GET /doctor: the Setup check lines without the claude dry run or any value", async () => {
  const res = await get("/doctor");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok: boolean; lines: { ok: boolean; text: string }[] };
  const texts = body.lines.map((l) => l.text);
  assert.ok(texts.some((t) => t.startsWith("claude found")));
  assert.ok(texts.includes("claude logged in: skipped (--skip-claude)"), "no dry run from the screen");
  assert.ok(texts.some((t) => t === "read token set (PLANIA_BRIEF_TOKEN)"));
  assert.ok(texts.some((t) => t === "store open"));
  assert.ok(texts.some((t) => t.startsWith("product owner for workia")));
  assert.equal(body.ok, body.lines.every((l) => l.ok));
  assert.doesNotMatch(JSON.stringify(body), new RegExp(`brief-read-token-value|test-read-token|${scratch}`));
});

// PLA-I49-2 check 4: a brief stored before v2 (version 1, no targets) still loads from /latest and /:date.
test("a stored v1 brief (no targets) still loads from GET /latest and GET /:date", async () => {
  const { readFileSync } = await import("node:fs");
  const v1 = JSON.parse(readFileSync(new URL("./fixtures/brief-sample.json", import.meta.url), "utf8"));
  assert.equal(v1.version, 1);
  const future = new Date(Date.now() + 60_000);
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(future);
  await raw.query(`insert into morning_briefs (local_date, generated_at, trigger, mode, data) values ($1, $2, 'manual', 'full', $3)`, [d, future, v1]);
  const latest = (await (await get("/latest")).json()) as { brief: { local_date: string; data: { version: number; items: { targets?: unknown }[] } } };
  assert.equal(latest.brief.data.version, 1);
  assert.equal(latest.brief.data.items.length, 7);
  assert.ok(latest.brief.data.items.every((i) => i.targets === undefined));
  assert.ok(BriefData.safeParse(latest.brief.data).success, "a v1 brief still parses as BriefData");
  const byDate = (await (await get(`/${d}`)).json()) as { brief: { data: { version: number } } };
  assert.equal(byDate.brief.data.version, 1);
  await raw.query(`delete from morning_briefs where generated_at = $1`, [future]);
});
