// Plania Light set up from the screen (src/light/settings.ts, migration 0109): the page saves the Light's address and
// secret in install_state, .env still wins, only a browser on this machine changes them, the secret never comes back,
// light-sync starts, moves and stops with no restart, and «Probar conexión» says what happened.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
delete process.env.PLANIA_LIGHT_URL;
delete process.env.PLANIA_LIGHT_SECRET;
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { SCHEMA_VERSION } = await import("../src/lib/light-contract.js");
const { loadInstallState } = await import("../src/install-state.js");
const { lightConfig, lightSource } = await import("../src/light/sign.js");
const { plainKnownSecrets } = await import("../src/light/clean.js");
const { clearLightSettings, lightSettingsView, saveLightSettings, testLight } = await import("../src/light/settings.js");
const { readSync, writeSync } = await import("../src/light/state.js");
const { lightSyncFromEnv } = await import("../src/jobs/light-sync.js");
const { LIGHT_PAGE_WORDS, lightLine, lightTestLine, newLightKey } = await import("../ui/src/lib/plania-light.js");

let raw: TestDb;
const KEY = "a".repeat(24) + "light-key-for-tests-0123456789";
const OTHER = "b".repeat(24) + "light-key-for-tests-0123456789";
const LOOPBACK = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
const PHONE = { incoming: { socket: { remoteAddress: "100.64.0.2" } } };
const here = { env: {}, loopback: true, reload: () => true, hosted: () => true };

function fakeLight(status = 200) {
  const sent: { url: string; body: string }[] = [];
  const fetch = async (url: string, init: { body: string }) => {
    sent.push({ url, body: init.body });
    return { status, text: async () => JSON.stringify(status === 200 ? { ok: true, schema_version: SCHEMA_VERSION, pending_ideas: [], pending_answers: [], wanted_photos: [] } : { error: "nope" }) };
  };
  return { fetch, sent };
}

before(async () => {
  raw = await resetTestDb();
});
after(async () => {
  await raw?.end();
});
beforeEach(async () => {
  await raw.query("insert into install_state (id) values (1) on conflict (id) do update set light_url = null, light_secret = null");
  await loadInstallState(makeDb().db);
});

test("light settings: saved on the screen, read by light-sync; .env wins as a whole", async () => {
  const { db } = makeDb();
  assert.equal(lightConfig({}), null);
  const view = await saveLightSettings(db, { url: "https://mi-light.vercel.app/", secret: KEY }, here);
  assert.ok(!("error" in view));
  assert.equal(view.source, "screen");
  assert.equal(view.url, "https://mi-light.vercel.app");
  assert.equal(view.secret_set, true);
  assert.ok(!JSON.stringify(view).includes(KEY), "the secret never comes back to the screen");
  assert.deepEqual(lightConfig({}), { url: "https://mi-light.vercel.app", secret: KEY });
  const { rows } = await raw.query("select light_url, light_secret from install_state where id = 1");
  assert.deepEqual(rows[0], { light_url: "https://mi-light.vercel.app", light_secret: KEY });

  // Either variable in .env: the screen's values are not read, and the page changes nothing.
  const env = { PLANIA_LIGHT_URL: "https://otra.example.com" };
  assert.equal(lightSource(env), "env");
  assert.equal((lightConfig(env) as { code: string }).code, "HALF");
  const refused = await saveLightSettings(db, { url: "https://x.example.com", secret: OTHER }, { ...here, env });
  assert.deepEqual(refused, { error: "LIGHT_SET_IN_ENV", status: 409 });
  const envView = await lightSettingsView(db, { ...here, env: { PLANIA_LIGHT_URL: "https://otra.example.com", PLANIA_LIGHT_SECRET: OTHER } });
  assert.equal(envView.source, "env");
  assert.equal(envView.can_change, false);
  assert.equal(envView.why_not, "ENV");
});

test("light settings: only this machine changes them, and the pair is checked like light-sync checks it", async () => {
  const { db } = makeDb();
  assert.deepEqual(await saveLightSettings(db, { url: "https://mi-light.vercel.app", secret: KEY }, { ...here, loopback: false }), { error: "NOT_LOOPBACK", status: 403 });
  const bad = async (url: string, secret: string, env: Record<string, string> = {}) => {
    const out = await saveLightSettings(db, { url, secret }, { ...here, env });
    return "error" in out && out.error === "LIGHT_SETTINGS_INVALID" ? out.code : "saved";
  };
  assert.equal(await bad("http://mi-light.vercel.app", KEY), "NOT_HTTPS");
  assert.equal(await bad("mi-light", KEY), "NOT_URL");
  assert.equal(await bad("https://mi-light.vercel.app", "short"), "SHORT_SECRET");
  assert.equal(await bad("https://mi-light.vercel.app", "", {}), "HALF");
  assert.equal(await bad("https://mi-light.vercel.app", KEY, { SESSION_SECRET: KEY }), "REUSED_SECRET");
  assert.equal(await bad("http://localhost:3000", KEY), "saved", "http only for a Light on this machine");
  // An empty secret keeps the one saved: the address alone can change.
  assert.equal(await bad("https://nueva.vercel.app", ""), "saved");
  assert.deepEqual(lightConfig({}), { url: "https://nueva.vercel.app", secret: KEY });
});

test("light settings: the saved secret is one of the values the snapshot never carries", async () => {
  const { db } = makeDb();
  assert.ok(!plainKnownSecrets({}).includes(KEY));
  await saveLightSettings(db, { url: "https://mi-light.vercel.app", secret: KEY }, here);
  assert.ok(plainKnownSecrets({}).includes(KEY));
});

test("light settings: saving starts light-sync on the new Light with no restart; disconnecting stops it", async () => {
  const { db } = makeDb();
  const light = fakeLight();
  const lines: string[] = [];
  const runner = lightSyncFromEnv((fn) => fn(db), (l) => lines.push(l), {}, light.fetch);
  assert.ok(runner);
  try {
    assert.equal(light.sent.length, 0, "nothing set: nothing sent");
    await writeSync(db, { last_attempt_at: "2026-12-01T00:00:00.000Z", error: "UNREACHABLE: old Light" });
    const view = await saveLightSettings(db, { url: "http://localhost:3000", secret: KEY }, { env: {}, loopback: true });
    assert.ok(!("error" in view) && view.hosted);
    await new Promise((r) => setTimeout(r, 50));
    await runner.idle();
    assert.equal(light.sent.length, 1, "the first send goes out at once");
    assert.equal(light.sent[0]!.url, "http://localhost:3000/api/sync");
    assert.ok(!light.sent[0]!.body.includes(KEY));
    assert.equal((await readSync(db)).error, null, "the old Light's error is forgotten");
    assert.match(lines.join("\n"), /light-sync on \(set on the screen\)/);

    await clearLightSettings(db, { env: {}, loopback: true });
    assert.equal(lightConfig({}), null);
    assert.equal((await readSync(db)).last_ok_at, null);
    assert.equal(await lightSettingsView(db, here).then((v) => v.status), null, "the screens stop talking about Light");
  } finally {
    runner.stop();
  }
});

test("light settings: «Probar conexión» says what Light answered", async () => {
  const { db } = makeDb();
  assert.deepEqual(await testLight(db, { env: {} }), { result: "OFF" });
  await saveLightSettings(db, { url: "https://mi-light.vercel.app", secret: KEY }, here);
  assert.equal((await testLight(db, { env: {}, fetch: fakeLight(200).fetch })).result, "OK");
  assert.equal((await testLight(db, { env: {}, fetch: fakeLight(401).fetch })).result, "SIGNATURE");
  assert.equal((await testLight(db, { env: {}, fetch: fakeLight(409).fetch })).result, "VERSION");
  assert.equal((await testLight(db, { env: {}, fetch: fakeLight(404).fetch })).result, "NOT_LIGHT");
  assert.deepEqual(await testLight(db, { env: {}, fetch: fakeLight(500).fetch }), { result: "REFUSED", status: 500 });
  const down = async () => {
    throw new Error("ECONNREFUSED");
  };
  assert.equal((await testLight(db, { env: {}, fetch: down })).result, "UNREACHABLE");
  assert.equal(lightTestLine({ result: "OK", projects: 3 }, "es"), "Conectado: Plania Light recibió 3 proyectos.");
  assert.match(lightTestLine({ result: "SIGNATURE" }, "es"), /la clave no es la misma en los dos lados/);
  assert.equal(lightTestLine({ result: "BAD_SETTINGS", code: "NOT_HTTPS" }, "en"), LIGHT_PAGE_WORDS.en.invalid.NOT_HTTPS);
});

test("light settings: the status line points at the page, not at .env, when the page set it", () => {
  const base = { on: false, last_ok_at: null, last_attempt_at: null, projects: 0, error: null, blocked: [] };
  assert.match(lightLine({ ...base, source: "screen", config_error: "x", config_code: "SHORT_SECRET" }, 0, "es")!, /Revísalas en Plania Light, en el menú ⋯/);
  assert.match(lightLine({ ...base, source: "env", config_error: "x", config_code: "SHORT_SECRET" }, 0, "es")!, /archivo \.env/);
  const key = newLightKey();
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(newLightKey(), key);
});

test("light settings: the routes are cookie-only, change from this machine only, and never return the secret", async () => {
  const cookie = `${SESSION_COOKIE}=${createSession()}`;
  const call = (method: string, path: string, body: unknown, conn: typeof LOOPBACK, withCookie = true) =>
    app.request(`http://localhost:3737/api${path}`, { method, headers: { "Content-Type": "application/json", ...(withCookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, conn);
  assert.equal((await call("GET", "/light", undefined, LOOPBACK, false)).status, 401);
  assert.equal((await call("PUT", "/light", { url: "https://mi-light.vercel.app", secret: KEY }, PHONE)).status, 403);
  const saved = await call("PUT", "/light", { url: "https://mi-light.vercel.app", secret: KEY }, LOOPBACK);
  assert.equal(saved.status, 200);
  const text = await (await call("GET", "/light", undefined, PHONE)).text();
  assert.ok(!text.includes(KEY));
  const seen = JSON.parse(text);
  assert.equal(seen.url, "https://mi-light.vercel.app");
  assert.equal(seen.can_change, false);
  assert.equal(seen.why_not, "NOT_LOOPBACK");
  const bad = await call("PUT", "/light", { url: "http://mi-light.vercel.app" }, LOOPBACK);
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: "LIGHT_SETTINGS_INVALID", code: "NOT_HTTPS" });
  assert.equal((await call("DELETE", "/light", undefined, PHONE)).status, 403);
  assert.equal((await call("DELETE", "/light", undefined, LOOPBACK)).status, 200);
  assert.equal(lightConfig({}), null);
});
