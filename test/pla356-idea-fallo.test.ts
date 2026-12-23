// PLA-356: an idea whose last run failed says why instead of «Quieta»; Claude signed out is said once for the whole
// screen, goes away after a run that works, and Despertar does not queue a run that would fail the same way.
// Throwaway DB; no Claude process, no network.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const ui = async (f: string) => (await import(new URL(`../ui/src/lib/${f}.ts`, import.meta.url).href)) as Record<string, any>;
const { falloAviso, falloPor } = await ui("fallo");
const { cosasOf } = await ui("cosas");
const { ideaHeadOf } = await ui("ficha-riel");
const { itemsOf } = await ui("todos");

type Json = Record<string, any>;
let raw: TestDb;
let closeDb: () => Promise<void>;
const headers = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = (url: string, body?: Json) => app.request(url, { method: "POST", headers: headers(), ...(body ? { body: JSON.stringify(body) } : {}) });
const get = async (url: string) => (await (await app.request(url, { headers: headers() })).json()) as Json;
const ideaUrl = (key: string) => `/api/company/projects/micasa/ideas/${key}`;
const signedOut = async () => (await get("/api/inbox")).signed_out;
const queued = async (key: string) => (await raw.query(`select 1 from agent_runs where task_key = $1 and status = 'queued'`, [key])).rowCount;

let clock = 0;
/** A finished run, each one later than the one before. */
async function ran(key: string | null, status: string, summary: string, turns = 1) {
  clock += 1;
  await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, role, status, summary, turns, queued_at, started_at, ended_at)
     select a.id, p.id, $1, 'product-owner', $2, $3, $4, t.at, t.at, t.at
     from projects p, agents a, (select now() - interval '1 day' + make_interval(mins => $5) as at) t
     where p.slug = 'micasa' and a.slug = 'po-micasa'`,
    [key, status, summary, turns, clock],
  );
}
async function idea(text: string): Promise<string> {
  const res = await post("/api/company/projects/micasa/ask", { text, mode: "forma" });
  assert.equal(res.status, 201, await res.clone().text());
  const key = ((await res.json()) as Json).key as string;
  await raw.query(`delete from agent_runs`);
  return key;
}

before(async () => {
  raw = await resetTestDb();
  const made = makeDb();
  closeDb = made.close;
  await seedOrg(made.db);
});
beforeEach(async () => {
  await raw.query(`delete from agent_runs`);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
});
after(async () => {
  await closeDb();
  await raw.end();
});

const SIGNED = "fail: signed out (1 turns, session abc)";

test("PLA-356: the words name the failure; signed out points at the notice instead of repeating what to do", () => {
  const out = falloAviso({ summary: SIGNED, at: null }, "es");
  assert.equal(out.por, "La última corrida falló: Claude no tiene la sesión iniciada en esta máquina.");
  assert.equal(out.sigue, "El aviso de arriba dice qué hacer.");
  const turns = falloAviso({ summary: "fail: error_max_turns (41 turns, session c1)", at: null }, "es");
  assert.match(turns.por, /^La última corrida falló: .*turnos\.$/);
  assert.equal(turns.sigue, "Si la despiertas, lo intenta otra vez.");
  const start = falloAviso({ summary: "fail: no repo", at: null }, "es");
  assert.match(start.sigue, /Máquinas/, "a failed start says what fixes it");
  assert.equal(falloAviso(null, "es"), null);
});

test("PLA-382: the reason alone never carries the run's own line, in either language", () => {
  assert.equal(falloPor("fail: error_max_turns (41 turns, session c1)", "es"), "llegó al tope de turnos");
  assert.equal(falloPor("fail: error_max_turns (41 turns, session c1)", "en"), "hit the turn limit");
  for (const l of ["es", "en"]) assert.doesNotMatch(falloPor(SIGNED, l), /fail:|session abc|turns/);
});

test("PLA-356: the row and the head say why it failed, not «Nadie la trabaja» or «Quieta»", () => {
  const p = { slug: "micasa", title: "MiCasa", paused: false, team: [], tablero: { initiatives: [], loose: [], loose_done: 0, done_initiatives: [] }, pedidos: [] };
  const row = (over: Json) => ({ key: "MIC-IDEA1", title: "Exportar", stage: "research", waits: "Doc Research", updated_at: "2026-12-01T10:00:00Z", docs: {}, summary: "", unseen: 0, promoted_to: null, origin: null, stop: "investigacion", state: "quieta", guardada: false, question: null, ...over });
  const read = (over: Json) => cosasOf({ p, decisions: [], ficha: { ideas: [row(over)], promoted: [] } }, "es").grupos.flatMap((g: Json) => g.cosas)[0];
  const failed = read({ fallo: { summary: SIGNED, at: "2026-12-02T10:00:00Z" } });
  assert.match(failed.espera, /^La última corrida falló: Claude no tiene la sesión/);
  assert.equal(failed.cap, "FALLÓ · INVESTIGACIÓN");
  // The home board's card has room for a few words: it names the failure too.
  const ask = { key: "MIC-IDEA1", title: "Exportar", stop: "investigacion", state: "quieta", who: "research", images: 0, understood: null, question: null, guardada: false, at: "2026-12-01T10:00:00Z" };
  const board = (over: Json) => itemsOf({ p: { ...p, pedidos: [{ ...ask, ...over }] }, summary: undefined, decisions: [], companyPaused: false, now: Date.parse("2026-12-03T10:00:00Z"), noGoal: false, language: "es" }).find((i: Json) => i.id === "micasa:MIC-IDEA1");
  assert.equal(board({ fallo: { summary: SIGNED, at: null } }).sub, "Su última corrida falló");
  assert.equal(board({}).sub, "Nadie la trabaja");
  assert.deepEqual(failed.palanca, { kind: "despertar", key: "MIC-IDEA1" });
  assert.match(read({ state: "cola", stop: "buzon", fallo: { summary: SIGNED, at: null } }).espera, /falló/, "not «el PO la toma en su turno»");
  assert.match(read({ state: "valvula", stop: "lista", fallo: { summary: SIGNED, at: null } }).espera, /falló/);
  assert.equal(read({}).espera, "Nadie la trabaja. Falta el doc Research.");
  const head = { stop: "investigacion", state: "quieta", status: "Open", guardada: false, question: null, promoted_to: null };
  assert.deepEqual(ideaHeadOf({ ...head, fallo: { summary: SIGNED, at: null } }), { tone: "bad", text: "Falló · Investigación" });
  assert.equal(ideaHeadOf(head).text, "Quieta · Investigación");
});

test("PLA-356: the idea's reads carry its newest failed run, and drop it once a later run is queued or works", async () => {
  const key = await idea("Exportar a Excel");
  const both = async () => {
    const list = (await get("/api/company/projects/micasa/ficha")).ideas.find((i: Json) => i.key === key);
    const one = await get(ideaUrl(key));
    const asked = (await get("/api/company")).projects.find((x: Json) => x.slug === "micasa").pedidos.find((i: Json) => i.key === key);
    assert.deepEqual(list.fallo, one.fallo);
    assert.deepEqual(asked.fallo, one.fallo, "the home board's card too");
    return one.fallo;
  };
  assert.equal(await both(), null);
  await ran(key, "fail", SIGNED);
  assert.equal((await both()).summary, SIGNED);
  await ran(key, "skipped", "skipped: resting");
  assert.equal((await both())?.summary, SIGNED, "a skipped wake did nothing");
  await ran(key, "ok", "ok: success, 5 turns", 5);
  assert.equal(await both(), null);
});

test("PLA-356: signed out is one notice for the whole screen and clears after a run in which Claude answered", async () => {
  assert.equal(await signedOut(), null);
  await ran("MIC-IDEA8", "fail", SIGNED);
  await ran("MIC-IDEA9", "fail", SIGNED);
  const first = (await raw.query(`select min(ended_at) as at from agent_runs`)).rows[0].at as Date;
  assert.deepEqual(await signedOut(), { since: first.toISOString() });
  await ran(null, "fail", "fail: no repo", 0);
  assert.ok(await signedOut(), "a run that never reached Claude says nothing about its session");
  await ran(null, "ok", "ok: success, 3 turns", 3);
  assert.equal(await signedOut(), null);
  await ran(null, "fail", SIGNED);
  assert.ok(await signedOut(), "and it comes back if it happens again");
  await ran(null, "fail", "fail: error_max_turns (41 turns)", 41);
  assert.equal(await signedOut(), null, "41 turns prove the session works");
});

test("PLA-356: Despertar while signed out queues nothing and says why; «ya entré» queues it", async () => {
  const key = await idea("Avisos por correo");
  await ran(key, "fail", SIGNED);
  const no = await post(`${ideaUrl(key)}/despertar`);
  assert.equal(no.status, 409);
  const body = (await no.json()) as Json;
  assert.equal(body.error, "CLAUDE_SIGNED_OUT");
  assert.match(body.hint, /Terminal/);
  assert.equal(await queued(key), 0);
  const yes = await post(`${ideaUrl(key)}/despertar`, { signed_in: true });
  assert.equal(yes.status, 200, await yes.clone().text());
  assert.equal(await queued(key), 1);
  assert.equal((await get(ideaUrl(key))).fallo, null, "queued again: no longer a failure");
});

test("PLA-356: Despertar works as before when Claude is signed in", async () => {
  const key = await idea("Modo oscuro");
  assert.equal((await post(`${ideaUrl(key)}/despertar`)).status, 200);
  assert.equal(await queued(key), 1);
});
