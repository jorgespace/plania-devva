// PLA-I86-11 (fork PLA-I3-17): the owner's new screen. The setting (who may switch it), «Parar todo» (every live and
// queued run of every lane, the company paused, the list in plain words), Te toca's cards as the
// server sends them, Borrar's name-and-code check, and the automatic accept that never takes a fixed kind while the
// setting is on. Throwaway DB; the runner's stop and gh are fakes: nothing real is ever stopped or merged.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, TEST_BEARER, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { sweepAutoAccept } = await import("../src/api/auto-accept.js");
const { setStopAllDeps } = await import("../src/api/screen.js");
const { setLastTurnPassForTests } = await import("../src/jobs/turns.js");
const { deleteCode } = await import("../ui/src/lib/pantalla.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const HEAD = "f".repeat(40);
let n = 400;
let merges: string[][] = [];
const KEYISH = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+/;
const BRANCHISH = /\bjl\/|\bplania2\b|\bsandbox\b|borrador\//;

const get = async (path: string) => (await app.request(path, { headers: jorge() })).json() as Promise<Json>;
const post = (path: string, body: unknown = {}, headers: Record<string, string> = jorge()) => app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
const setting = (screen: string) => app.request("/api/screen/setting", { method: "PUT", headers: jorge(), body: JSON.stringify({ screen }) });
const one = async (q: string, args: unknown[] = []) => (await raw.query(q, args)).rows[0] as Json;
const ticket = async (title: string) => ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json).key as string;

// A code ticket In review with a passing result on its PR's head, the files it touched and Taller's delivery message:
// what the automatic accept would take (the shape test/i40-auto-accept.test.ts builds).
// PLA-I101-1: the kinds come from the files the step touched; a ticket's words no longer flag it once they are known.
async function delivery(title: string, files: string[] = ["src/app.ts"]) {
  const num = ++n;
  const url = `https://github.com/example/micasa/pull/${num}`;
  const key = await ticket(title);
  await raw.query(`update tasks set status = 'In review', pr_url = $2, branch = $3, cambio = 'no_se_ve' where key = $1`, [key, url, `jl/b-${num}`]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [key]);
  await raw.query(
    `insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', 'pass', 'pnpm test', '{"pass":3,"fail":0}'::jsonb, $2, $3, '{"agent":"taller-micasa"}'::jsonb from tasks where key = $1`,
    [key, HEAD, `jl/b-${num}`],
  );
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, base_branch, changed_files) select project_id, 'example/micasa', $2, $3, 'pr', id, 'open', 'none', $4, $5, 'sandbox', 2 from tasks where key = $1`,
    [key, num, url, HEAD, `jl/b-${num}`],
  );
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.areas_touched', '{"agent":"taller-micasa"}'::jsonb, $2::jsonb from tasks where key = $1`,
    [key, JSON.stringify({ files })],
  );
  const thread = (await one(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'micasa')`)).id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, 'taller-micasa', 'taller', 'Listo para revisar.', $2::jsonb)`, [thread, JSON.stringify([{ kind: "ticket", ref: key, title }, { kind: "pr", ref: url, title: "PR" }])]);
  return key;
}
const status = async (key: string) => (await one(`select status from tasks where key = $1`, [key])).status as string;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await app.request("/api/company", { headers: jorge() }); // makes each project's thread
  releaseGh.run = async (args) => {
    const num = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    if (args[1] === "merge") {
      merges.push(args);
      return { ok: true, stdout: "", stderr: "" };
    }
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
});

beforeEach(async () => {
  merges = [];
  setStopAllDeps(null);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa'), settings = (settings - 'auto_accept') || jsonb_build_object('auto_accept', slug = 'micasa', 'velocidad', '{"revision":"por_paso"}'::jsonb)`);
  await raw.query(`update runner_settings set company_paused = false, company_paused_at = null`);
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
  await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
  await setting("compania");
});

after(async () => {
  releaseGh.run = realGh;
  setStopAllDeps(null);
  setLastTurnPassForTests(null);
  await closeDb?.();
  await raw?.end();
});

test("I86-11, PLA-374: the setting is «nueva» by default and only the owner's screen reads or switches it", async () => {
  await raw.query(`insert into owner_profile (id, screen) values (1, null) on conflict (id) do update set screen = null`);
  await assert.rejects(raw.query(`update owner_profile set screen = 'otra' where id = 1`), /owner_profile_screen_check/);
  assert.deepEqual(await get("/api/screen/setting"), { screen: "nueva" });
  // The name the owner gave stays: the switch writes only the screen.
  await raw.query(`update owner_profile set display_name = 'Ana' where id = 1`);
  assert.equal((await setting("nueva")).status, 200);
  assert.deepEqual(await get("/api/screen/setting"), { screen: "nueva" });
  assert.equal((await one(`select display_name from owner_profile where id = 1`)).display_name, "Ana");
  await raw.query(`update owner_profile set display_name = null where id = 1`);
  assert.equal((await setting("otra")).status, 400);
  // A Bearer is an agent: refused even with the cookie. No cookie: refused.
  const bearer = await app.request("/api/screen/setting", { method: "PUT", headers: { ...jorge(), Authorization: `Bearer ${TEST_BEARER}` }, body: JSON.stringify({ screen: "compania" }) });
  assert.equal(bearer.status, 403);
  assert.equal((await app.request("/api/screen/setting")).status, 401);
  assert.equal((await app.request("/api/screen")).status, 401);
  assert.equal((await post("/api/screen/stop", {}, { Authorization: `Bearer ${TEST_BEARER}`, ...jorge() })).status, 403);
  assert.deepEqual(await get("/api/screen/setting"), { screen: "nueva" });
});

test("I86-11 «Parar todo»: stops every live and queued run of every lane, pauses the company and lists them in plain words", async () => {
  const t1 = await ticket("Agenda por semana (PLA-I3-17)");
  const t2 = await ticket("Avisos por correo");
  const agent = async (slug: string) => (await one(`select id from agents where slug = $1`, [slug])).id as string;
  const micasa = (await one(`select id from projects where slug = 'micasa'`)).id as string;
  const taller = await agent("taller-micasa");
  const po = await agent("po-micasa");
  const run = async (agentId: string, key: string | null, role: string, st: string, lane: string, workKey: string, branch: string | null) =>
    (await one(`insert into agent_runs (agent_id, project_id, task_key, role, status, lane, work_key, branch, started_at) values ($1, $2, $3, $4, $5, $6, $7, $8, case when $5 = 'queued' then null else now() end) returning id`, [agentId, micasa, key, role, st, lane, workKey, branch])).id as string;
  const ids = {
    work: await run(taller, t1, "taller", "running", "work", "w1", "jl/pla-i3-17"),
    consulta: await run(po, null, "product-owner", "running", "consulta", "c1", null),
    sketch: await run(taller, t2, "taller", "starting", "sketch", "s1", "borrador/x-1"),
    queued: await run(po, t2, "product-owner", "queued", "work", "q1", null),
  };
  const stoppedRuns: string[] = [];
  let swept = 0;
  setStopAllDeps({
    stopRun: (id) => (stoppedRuns.push(id), true),
    stopLive: () => (swept++, 0),
  });

  const res = await post("/api/screen/stop");
  assert.equal(res.status, 200);
  const out = (await res.json()) as Json;
  assert.equal(out.paused, true);
  assert.equal(out.already, false);
  assert.equal("engine" in out, false, "no El motor on the Mac");
  // Every live run of every lane went through the runner's stop path; nothing else was signalled.
  assert.deepEqual(stoppedRuns.sort(), [ids.work, ids.consulta, ids.sketch].sort());
  assert.equal(swept, 1);
  const q = await one(`select status, stop_reason from agent_runs where id = $1`, [ids.queued]);
  assert.deepEqual([q.status, q.stop_reason], ["stopped", "Parar todo"]);
  const rs = await one(`select company_paused, company_paused_at from runner_settings where id = 1`);
  assert.equal(rs.company_paused, true);
  assert.ok(rs.company_paused_at);
  assert.deepEqual(out.stopped.map((x: Json) => x.kind).sort(), ["queued", "run", "run", "run"]);
  const text = out.lines.join("\n");
  assert.match(out.lines[0], /^Paré 4 cosas:/);
  assert.match(text, /Taller .* dejó «Agenda por semana» en/);
  assert.match(text, /ya no empezará «Avisos por correo»/);
  assert.doesNotMatch(text, /contenedor|motor|encerrada/i);
  assert.doesNotMatch(text, KEYISH);
  assert.doesNotMatch(text, BRANCHISH);

  // Nothing lands while stopped: the automatic accept skips a paused company.
  const key = await delivery("Agenda compartida");
  assert.deepEqual((await sweepAutoAccept(db)).accepted, []);
  assert.equal(await status(key), "In review");

  // A second press with nothing live says so, and keeps the time it was first stopped at.
  await raw.query(`update agent_runs set status = 'stopped' where status in ('running', 'starting')`);
  setStopAllDeps({ stopRun: () => true, stopLive: () => 0 });
  const again = (await (await post("/api/screen/stop")).json()) as Json;
  assert.equal(again.already, true);
  assert.deepEqual(again.lines, ["Nada estaba trabajando. Quedó todo parado: no empieza nada nuevo hasta que reanudes."]);
  assert.equal((await one(`select company_paused_at from runner_settings where id = 1`)).company_paused_at.getTime(), rs.company_paused_at.getTime());
  // The header reads the stop; Compañía's own switch resumes it.
  assert.equal((await get("/api/screen")).stopped.paused, true);
  assert.equal((await post("/api/company/switch", { paused: false })).status, 200);
  assert.equal((await get("/api/screen")).stopped.paused, false);
});

test("I86-11 «Parar todo» with nothing running says so and still pauses", async () => {
  setStopAllDeps({ stopRun: () => true, stopLive: () => 0 });
  const out = (await (await post("/api/screen/stop")).json()) as Json;
  assert.equal(out.already, false);
  assert.deepEqual(out.stopped, []);
  assert.match(out.lines[0], /Nada estaba trabajando/);
  assert.equal((await one(`select company_paused from runner_settings where id = 1`)).company_paused, true);
});

test("I86-11: with the setting off, the automatic accept takes a fixed-kind change exactly as before", async () => {
  const key = await delivery("Cobrar con tarjeta en la agenda");
  const out = await sweepAutoAccept(db);
  assert.ok(out.accepted.includes(key), JSON.stringify(out));
  assert.equal(merges.length, 1);
});

test("I86-11: with the setting on, a fixed-kind change is never accepted by itself and waits in «Siempre me pregunta»", async () => {
  await setting("nueva");
  const fixedKey = await delivery("Cobrar con tarjeta en la agenda", ["src/lib/payments/charge.ts"]);
  const plainKey = await delivery("Ordenar la agenda por hora");
  const out = await sweepAutoAccept(db);
  assert.ok(!out.accepted.includes(fixedKey));
  assert.ok(out.accepted.includes(plainKey), JSON.stringify(out));
  assert.match(out.held.find((h) => h.ref === fixedKey)!.reason, /siempre te pregunta/);
  assert.equal(await status(fixedKey), "In review");
  const read = await get("/api/screen");
  const card = read.cards.find((c: Json) => c.kind === "siempre" && c.key === fixedKey);
  assert.ok(card, JSON.stringify(read.cards.map((c: Json) => [c.kind, c.key])));
  assert.deepEqual(card.fixed, ["payments"]);
});

// PLA-I93-5: the «antes» card no longer carries behaviours (they went with El mundo); what stays is the split by kind.
test("I86-11: Te toca's read splits listo and siempre by kind and lists the projects", async () => {
  // PLA-303: with «Aprobar sola» on a green delivery goes in by itself and is no card; off, it waits for the owner.
  await raw.query(`update projects set settings = settings - 'auto_accept' where slug = 'micasa'`);
  const plain = await delivery("Ordenar la agenda por hora");
  const read = await get("/api/screen");
  assert.ok(read.cards.some((c: Json) => c.kind === "listo" && c.key === plain));
  assert.ok(!read.cards.some((c: Json) => "behaviours" in c), "no card carries behaviours");
  assert.ok(read.projects.some((p: Json) => p.slug === "micasa"));
  assert.equal(read.stopped.paused, false);
});

test("I86-11: the header's «Nada atascado» comes from the watchdog's last pass, with who each idle step waits on", async () => {
  const micasa = (await one(`select id from projects where slug = 'micasa'`)).id as string;
  assert.equal((await get("/api/screen")).watch.checked_at, null);
  setLastTurnPassForTests({ at: new Date(Date.now() - 30_000), nobody: [{ projectId: micasa, title: "Agenda", agent: "taller-micasa" }, { projectId: micasa, title: "Correo", agent: null }] });
  const read = await get("/api/screen");
  assert.ok(read.watch.checked_at);
  assert.equal(read.watch.nobody.length, 2);
  assert.match(read.watch.nobody[0].who, /Taller/);
  assert.equal(read.watch.nobody[1].who, null);
  setLastTurnPassForTests(null);
});

test("I86-11: Borrar needs the thing's name and the code the screen shows, then lands through Aceptar's own action", async () => {
  await setting("nueva");
  const key = await delivery("Borrar cuentas viejas", ["src/db/migrations/0003_borrar_cuentas.ts"]);
  const read = await get("/api/screen");
  const card = read.cards.find((c: Json) => c.key === key);
  assert.equal(card.kind, "siempre");
  assert.ok(card.fixed.includes("deleting_data"));
  assert.equal((await post(`/api/screen/delete/${card.id}`, { name: "Borrar cuentas viejas", code: "ZZZZ" })).status, 409);
  assert.equal((await post(`/api/screen/delete/${card.id}`, { name: "otra cosa", code: deleteCode(card.id) })).status, 409);
  assert.equal(merges.length, 0);
  const ok = await post(`/api/screen/delete/${card.id}`, { name: "borrar cuentas VIEJAS", code: deleteCode(card.id).toLowerCase() });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(merges.length, 1);
  // A delivery that deletes nothing is not reached through this route. PLA-303: with «Aprobar sola» off, so it is a card.
  await raw.query(`update projects set settings = settings - 'auto_accept' where slug = 'micasa'`);
  const plain = await delivery("Ordenar la agenda por hora");
  const other = (await get("/api/screen")).cards.find((c: Json) => c.key === plain);
  assert.equal((await post(`/api/screen/delete/${other.id}`, { name: "Ordenar la agenda por hora", code: deleteCode(other.id) })).status, 404);
});
