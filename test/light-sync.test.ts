// Plania Light: the light-sync job against a fake Light. A signed send, the answer's ideas as Te toca cards, the
// acknowledgements (received, accepted with the key, discarded), the fail-closed stop, refusals, the 15 s window, and
// the adaptive heartbeat with next_beat_by (PLA-366).
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { syncLight, startLightSync, nextGap, BUSY_BEAT_MS, IDLE_BEATS_MS } = await import("../src/jobs/light-sync.js");
const { buildLightSnapshot } = await import("../src/light/snapshot.js");
const { readIdeas, readSync } = await import("../src/light/state.js");
const { actOnLightIdea } = await import("../src/light/ideas.js");
const { lightStatus } = await import("../src/light/status.js");
const { shapeLightIdea } = await import("../src/api/company-actions.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const { lightLine } = await import("../ui/src/lib/plania-light.js");
const { lightSnapshotSchema, SCHEMA_VERSION } = await import("../src/lib/light-contract.js");

type Sent = { url: string; headers: Record<string, string>; body: string };
let raw: TestDb;
const SECRET = "light-secret-for-tests-0123456789abcdef";
const config = { url: "https://light.example.com", secret: SECRET };
const IDEA = "123e4567-e89b-42d3-a456-426614174000";
const IDEA2 = "223e4567-e89b-42d3-a456-426614174000";

function fakeLight(answer: (body: Record<string, any>) => { status: number; body: unknown }) {
  const sent: Sent[] = [];
  const fetch = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    sent.push({ url, headers: init.headers, body: init.body });
    const a = answer(JSON.parse(init.body));
    return { status: a.status, text: async () => JSON.stringify(a.body) };
  };
  return { fetch, sent };
}
const ok = (pending: unknown[] = []) => ({ status: 200, body: { ok: true, schema_version: SCHEMA_VERSION, pending_ideas: pending, pending_answers: [], wanted_photos: [] } });
const deps = (fetch: any, at = "2026-12-14T10:00:00.000Z") => ({ config, fetch, now: () => new Date(at), env: process.env, snapshot: { markAlone: async () => {}, version: "0.0.0-test" } });

before(async () => {
  raw = await resetTestDb();
  await raw.query("update projects set runs_paused = false where slug = 'micasa'");
  await raw.query("insert into agents (slug, name, role, kind, project_id, adapter, role_template) select 'po-micasa', 'PO', 'product-owner', 'bot', id, 'claude_code', 'product-owner' from projects where slug = 'micasa'");
});
after(async () => {
  await raw?.end();
});

test("light-sync: one signed POST to /api/sync with a snapshot that passes the contract", async () => {
  const { db } = makeDb();
  const light = fakeLight(() => ok());
  const out = await syncLight(db, deps(light.fetch));
  assert.deepEqual(out, { sent: true, projects: 4, ideas: 0, answers: 0, photos: 0, tell: false });
  const [s] = light.sent;
  assert.equal(s!.url, "https://light.example.com/api/sync");
  assert.equal(s!.headers["x-plania-timestamp"], String(Date.parse("2026-12-14T10:00:00.000Z")));
  assert.equal(s!.headers["x-plania-signature"], createHmac("sha256", SECRET).update(`${s!.headers["x-plania-timestamp"]}.${s!.body}`).digest("hex"));
  assert.ok(lightSnapshotSchema.safeParse(JSON.parse(s!.body)).success);
  assert.ok(!s!.body.includes(SECRET));
  const state = await readSync(db);
  assert.equal(state.last_ok_at, "2026-12-14T10:00:00.000Z");
  assert.equal(state.projects, 4);
  assert.match(lightLine(await lightStatus(db, { PLANIA_LIGHT_URL: config.url, PLANIA_LIGHT_SECRET: SECRET }), Date.parse("2026-12-14T10:03:00.000Z"), "es")!, /Salen 4 proyectos; el último envío fue hace 3 min/);
});

test("light-sync: an idea Light hands back is a Te toca card, acknowledged as received on the next send, and nothing is made", async () => {
  const { db } = makeDb();
  const pending = [{ id: IDEA, project_slug: "micasa", text: "Que la app avise cuando llegue el gas", source: "screen", created_at: "2026-12-14T09:00:00.000Z" }];
  const light = fakeLight(() => ok(pending));
  assert.deepEqual(await syncLight(db, deps(light.fetch)), { sent: true, projects: 4, ideas: 1, answers: 0, photos: 0, tell: false });
  const card = (await decisionsRead(db)).find((d) => d.id === `x-${IDEA}`)!;
  assert.equal(card.title, "Que la app avise cuando llegue el gas");
  assert.deepEqual(card.actions, ["forma", "descartar"]);
  assert.equal(card.state, null);
  // Nothing was created on its own.
  assert.equal(Number((await raw.query("select count(*)::int as n from tasks where kind = 'idea'")).rows[0].n), 0);
  // Light keeps handing it back until it hears received; the same id is not a second card.
  await syncLight(db, deps(light.fetch));
  assert.deepEqual(JSON.parse(light.sent[1]!.body).idea_updates, [{ id: IDEA, status: "received" }]);
  assert.equal((await decisionsRead(db)).filter((d) => d.id === `x-${IDEA}`).length, 1);
  await syncLight(db, deps(light.fetch));
  assert.deepEqual(JSON.parse(light.sent[2]!.body).idea_updates, []);
  // And the cards from Light never go back to Light as Te toca.
  assert.ok(!light.sent[2]!.body.includes("llegue el gas"));
});

test("light-sync: «Darle forma» makes the idea with origin Plania Light; Light hears accepted with its key; from_light", async () => {
  const { db } = makeDb();
  const out = await actOnLightIdea(db, IDEA, "forma", shapeLightIdea);
  assert.ok("ok" in out, JSON.stringify(out));
  const key = (out as { created: { key: string } }).created.key;
  assert.match(key, /^MIC-IDEA\d+$/);
  const [t] = (await raw.query("select scope, owner_words, origin from tasks where key = $1", [key])).rows;
  assert.match(t.scope, /desde Plania Light \(Darle forma\)/);
  assert.equal(t.owner_words, "Que la app avise cuando llegue el gas");
  // A second tap does nothing.
  assert.equal(((await actOnLightIdea(db, IDEA, "forma", shapeLightIdea)) as { error: string }).error, "ALREADY_ACTED");
  const light = fakeLight(() => ok());
  await syncLight(db, deps(light.fetch));
  const body = JSON.parse(light.sent[0]!.body);
  assert.deepEqual(body.idea_updates, [{ id: IDEA, status: "accepted", plania_key: key }]);
  assert.equal(body.projects.find((p: any) => p.slug === "micasa").data.ideas.find((i: any) => i.key === key).from_light, true);
  await syncLight(db, deps(light.fetch));
  assert.deepEqual(JSON.parse(light.sent[1]!.body).idea_updates, []);
  assert.deepEqual((await decisionsRead(db)).find((d) => d.id === `x-${IDEA}`)!.actions, []);
});

test("light-sync: «Descartar» only marks it; Light hears discarded", async () => {
  const { db } = makeDb();
  const light = fakeLight(() => ok([{ id: IDEA2, project_slug: "micasa", text: "Otra idea", source: "mcp", created_at: "2026-12-14T09:00:00.000Z" }]));
  await syncLight(db, deps(light.fetch));
  const before = Number((await raw.query("select count(*)::int as n from tasks")).rows[0].n);
  assert.ok("ok" in (await actOnLightIdea(db, IDEA2, "descartar", shapeLightIdea)));
  assert.equal(Number((await raw.query("select count(*)::int as n from tasks")).rows[0].n), before);
  const next = fakeLight(() => ok());
  await syncLight(db, deps(next.fetch));
  assert.deepEqual(JSON.parse(next.sent[0]!.body).idea_updates, [{ id: IDEA2, status: "discarded" }]);
  assert.equal((await readIdeas(db))[IDEA2]!.reported, "discarded");
});

test("light-sync: fail-closed: a secret in the payload stops the send and Plomería names the field, never the value", async () => {
  const { db } = makeDb();
  const token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
  const light = fakeLight(() => ok());
  const build = async (d: any, o: any) => {
    const s = await buildLightSnapshot(d, o);
    s.projects[0]!.title = `Arreglar ${token}`;
    return s;
  };
  const out = await syncLight(db, { ...deps(light.fetch), build });
  assert.equal(out.sent, false);
  assert.deepEqual(out.sent === false && out.reason === "blocked" ? out.fields : null, [{ field: "projects[0].title", rule: "github-pat" }]);
  assert.equal(light.sent.length, 0);
  const state = await readSync(db);
  assert.deepEqual(state.blocked, [{ field: "projects[0].title", rule: "github-pat" }]);
  assert.ok(!JSON.stringify(state).includes(token));
  assert.match(lightLine(await lightStatus(db, { PLANIA_LIGHT_URL: config.url, PLANIA_LIGHT_SECRET: SECRET }), Date.now(), "es")!, /No se envió nada: el revisor de secretos encontró algo en el nombre de un proyecto/);
});

test("light-sync: a refusal (another schema version) is recorded and the ideas' news are kept for the next send", async () => {
  const { db } = makeDb();
  await raw.query("delete from machine_state where key = 'light.ideas'");
  const pending = [{ id: IDEA, project_slug: "micasa", text: "De nuevo", source: "screen", created_at: "2026-12-14T09:00:00.000Z" }];
  await syncLight(db, deps(fakeLight(() => ok(pending)).fetch));
  const refusing = fakeLight(() => ({ status: 409, body: { error: "schema_version" } }));
  const out = await syncLight(db, deps(refusing.fetch));
  assert.equal(out.sent === false && out.reason, "refused");
  assert.match((await readSync(db)).error!, /^SCHEMA_VERSION 409/);
  const back = fakeLight(() => ok());
  await syncLight(db, deps(back.fetch));
  assert.deepEqual(JSON.parse(back.sent[0]!.body).idea_updates, [{ id: IDEA, status: "received" }]);
  assert.equal((await readSync(db)).error, null);
});

test("light-sync: changes inside the window go in one send; footprint changes are not the plan", async () => {
  const { db } = makeDb();
  const emitter = new EventEmitter();
  const bus = { publish: (e: any) => emitter.emit("e", e), subscribe: (l: any) => (emitter.on("e", l), () => emitter.off("e", l)) };
  const light = fakeLight(() => ok());
  const runner = startLightSync((fn) => fn(db), deps(light.fetch), { bus, debounceMs: 50, busyBeatMs: 60_000, idleBeatsMs: [60_000], isBusy: async () => false, log: () => {} });
  await runner.idle();
  assert.equal(light.sent.length, 1, "a first send at start");
  bus.publish({ type: "task", project: "micasa", key: "MIC-01" });
  bus.publish({ type: "task", project: "micasa", key: "MIC-02" });
  bus.publish({ type: "project", project: "filmia" });
  await new Promise((r) => setTimeout(r, 120));
  await runner.idle();
  assert.equal(light.sent.length, 2);
  bus.publish({ type: "footprint", project: "" });
  await new Promise((r) => setTimeout(r, 120));
  await runner.idle();
  assert.equal(light.sent.length, 2);
  runner.stop();
  assert.equal(JSON.parse(light.sent[1]!.body).heartbeat, false);
});

// ---- PLA-366: the adaptive heartbeat

const fakeBus = () => {
  const emitter = new EventEmitter();
  return { publish: (e: any) => emitter.emit("e", e), subscribe: (l: any) => (emitter.on("e", l), () => emitter.off("e", l)) };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Each send's promised gap: next_beat_by minus sent_at (the test clock is fixed, so this is the gap itself). */
const gaps = (sent: Sent[]) => sent.map((s) => { const b = JSON.parse(s.body); return Date.parse(b.next_beat_by) - Date.parse(b.sent_at); });

test("light-sync: the gap is 30 s while busy and grows 15, 30, 60 minutes while idle, the last repeating", () => {
  assert.equal(BUSY_BEAT_MS, 30_000);
  assert.deepEqual([...IDLE_BEATS_MS], [15 * 60_000, 30 * 60_000, 60 * 60_000]);
  assert.equal(nextGap(true, 0), 30_000);
  assert.equal(nextGap(true, 7), 30_000);
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => nextGap(false, n)), [15, 30, 60, 60, 60].map((m) => m * 60_000));
});

test("light-sync: every snapshot says by when the next send goes out (contract v2); alone it promises the longest gap", async () => {
  const { db } = makeDb();
  assert.ok(SCHEMA_VERSION >= 2, "next_beat_by came in v2");
  const light = fakeLight(() => ok());
  await syncLight(db, deps(light.fetch), { heartbeat: true, gapMs: 30_000 });
  await syncLight(db, deps(light.fetch));
  const [a, b] = light.sent.map((s) => JSON.parse(s.body));
  assert.equal(a.schema_version, SCHEMA_VERSION);
  assert.equal(a.heartbeat, true);
  assert.equal(a.next_beat_by, "2026-12-14T10:00:30.000Z");
  assert.equal(b.heartbeat, false);
  assert.equal(b.next_beat_by, "2026-12-14T11:00:00.000Z");
  assert.ok(lightSnapshotSchema.safeParse(a).success);
  // Still strict: one field more or one missing fails the contract.
  assert.equal(lightSnapshotSchema.safeParse({ ...a, extra: 1 }).success, false);
  const { next_beat_by: _gone, ...without } = a;
  assert.equal(lightSnapshotSchema.safeParse(without).success, false);
});

test("light-sync: while a run is live, a heartbeat every busy gap, each promising the next", async () => {
  const { db } = makeDb();
  const light = fakeLight(() => ok());
  const runner = startLightSync((fn) => fn(db), deps(light.fetch), { bus: fakeBus(), busyBeatMs: 150, idleBeatsMs: [60_000], isBusy: async () => true, log: () => {} });
  await sleep(700);
  runner.stop();
  await runner.idle();
  const bodies = light.sent.map((s) => JSON.parse(s.body));
  assert.ok(bodies.length >= 4 && bodies.length <= 6, `sends: ${bodies.length}`);
  assert.equal(bodies[0].heartbeat, false, "the first send at start");
  assert.ok(bodies.slice(1).every((b) => b.heartbeat === true));
  assert.ok(gaps(light.sent).every((g) => g === 150));
});

test("light-sync: idle, the gap grows along the ladder; a plan change makes it busy at once and starts the ladder over", async () => {
  const { db } = makeDb();
  const bus = fakeBus();
  const light = fakeLight(() => ok());
  const runner = startLightSync((fn) => fn(db), deps(light.fetch), { bus, debounceMs: 20, busyBeatMs: 120, idleBeatsMs: [60, 120, 240], busyWindowMs: 100, isBusy: async () => false, log: () => {} });
  // Sends at about 0, 60, 180, 420 ms: gaps 60, 120, 240, 240.
  await sleep(900);
  await runner.idle();
  assert.deepEqual(gaps(light.sent).slice(0, 4), [60, 120, 240, 240]);
  const before = light.sent.length;
  bus.publish({ type: "task", project: "micasa", key: "MIC-01" });
  // The change goes out in the window (20 ms), promising the busy gap; 120 ms later the busy window (100 ms) is
  // over, so that heartbeat is idle again and starts the ladder from its first step.
  await sleep(60);
  await runner.idle();
  assert.equal(light.sent.length, before + 1);
  assert.equal(JSON.parse(light.sent[before]!.body).heartbeat, false);
  assert.equal(gaps(light.sent)[before], 120);
  await sleep(250);
  runner.stop();
  await runner.idle();
  assert.equal(JSON.parse(light.sent[before + 1]!.body).heartbeat, true);
  assert.equal(gaps(light.sent)[before + 1], 60);
});

test("light-sync: a runner's promise is what Probar conexión would send; a send in flight delays the beat, never doubles it", async () => {
  const { db } = makeDb();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const sent: string[] = [];
  const slow = async (_url: string, init: { body: string }) => {
    sent.push(init.body);
    if (sent.length === 1) await gate;
    return { status: 200, text: async () => JSON.stringify(ok().body) };
  };
  const runner = startLightSync((fn) => fn(db), deps(slow), { bus: fakeBus(), busyBeatMs: 50, idleBeatsMs: [60_000], isBusy: async () => true, log: () => {} });
  await sleep(200);
  assert.equal(sent.length, 1, "the beat waits for the send in flight");
  release();
  await runner.idle();
  const left = runner.promisedIn();
  assert.ok(left !== null && left <= 50);
  await sleep(150);
  runner.stop();
  await runner.idle();
  assert.ok(sent.length >= 2 && sent.length <= 4, `sends: ${sent.length}`);
});
