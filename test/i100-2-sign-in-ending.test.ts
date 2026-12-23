// PLA-I100-2: a run's result says when the machine's Claude sign-in ends (credential_expires_at). Days before, the
// owner gets one card with the date in plain Spanish; the next reading with the same date writes nothing; no reading,
// or a date far away, raises nothing; a renewed sign-in closes the card. Throwaway database, fake values only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { parseStream } = await import("../src/runner/stream.js");
const { noteSignInEnding, signInEndingOf, SIGN_IN_WARN_DAYS } = await import("../src/runner/sign-in-ending.js");
const { inbox } = await import("../src/mcp/inbox.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
const NOW = new Date("2026-12-10T04:00:00Z");
const ENDS = "2026-12-13T04:24:08.576Z";
const env = { PLANIA_PROMPTS_PROJECT: "micasa" } as NodeJS.ProcessEnv;
const opts = { now: NOW, env, language: "es" as const };
let micasa: { id: string; slug: string };

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  await seedOrg(db);
  micasa = (await raw.query(`select id, slug from projects where slug = 'micasa'`)).rows[0];
});

after(async () => {
  await raw?.end();
});

const cards = async () =>
  (await raw.query(`select key, title, summary, status from tasks where project_id = $1 and title like 'La sesión de Claude%' order by created_at`, [micasa.id])).rows as { key: string; title: string; summary: string; status: string }[];

test("the result event's credential_expires_at is read (the CLI's own shape)", () => {
  const line = JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 4, result: "ok", session_id: "s", credential_expires_at: ENDS });
  assert.equal(parseStream(`${line}\n`).result?.credentialExpiresAt, ENDS);
  assert.equal(parseStream(`${JSON.stringify({ type: "result", subtype: "success", num_turns: 1 })}\n`).result?.credentialExpiresAt, null);
});

test("the window: inside it the date and the days left; outside it, past or unreadable, nothing", () => {
  assert.deepEqual(signInEndingOf(ENDS, NOW), { at: new Date(ENDS), date: "2026-12-13", days: 4 });
  assert.equal(signInEndingOf("2026-12-30T00:00:00Z", NOW), null, "far away");
  assert.equal(signInEndingOf("2026-12-09T00:00:00Z", NOW), null, "already past: the signed-out path's");
  assert.equal(signInEndingOf("nonsense", NOW), null);
  assert.equal(signInEndingOf(null, NOW), null);
  assert.equal(SIGN_IN_WARN_DAYS, 5);
});

test("check 3: no reading, or a date outside the window, raises no card", async () => {
  assert.deepEqual(await noteSignInEnding(db, { expiresAt: null, project: micasa, machine: "mac-uno" }, opts), { action: "none" });
  assert.deepEqual(await noteSignInEnding(db, { expiresAt: "2027-01-30T00:00:00Z", project: micasa, machine: "mac-uno" }, opts), { action: "none" });
  assert.equal((await cards()).length, 0);
});

test("check 1: a near end raises one card with the date in plain Spanish, and the next run raises no second", async () => {
  const first = await noteSignInEnding(db, { expiresAt: ENDS, project: micasa, machine: "mac-uno.local" }, opts);
  assert.equal(first.action, "raised");
  const again = await noteSignInEnding(db, { expiresAt: ENDS, project: micasa, machine: "mac-uno.local" }, { ...opts, now: new Date("2026-12-10T09:00:00Z") });
  assert.deepEqual(again, { action: "kept", key: first.key });
  const list = await cards();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.title, "La sesión de Claude en mac-uno está por vencer");
  assert.match(list[0]!.summary, /13 de diciembre/);
  // The owner sees it as a step of theirs, with the date and what to do.
  const items = (await inbox(db, "all")).items;
  const mine = items.filter((i) => i.key === first.key);
  assert.equal(mine.length, 1);
  assert.equal(mine[0]!.kind, "human_action");
  assert.match(mine[0]!.why, /Antes del 13 de diciembre, en mac-uno: abre la Terminal, escribe claude y vuelve a iniciar sesión/);
  assert.doesNotMatch(`${list[0]!.title} ${list[0]!.summary} ${mine[0]!.why}`, /PLA-|token|sandbox|credential/i);
  // Another machine gets its own card.
  assert.equal((await noteSignInEnding(db, { expiresAt: ENDS, project: micasa, machine: "mac-dos" }, opts)).action, "raised");
  assert.equal((await cards()).length, 2);
});

test("a renewed sign-in closes the open card; a later near end raises a fresh one", async () => {
  const closed = await noteSignInEnding(db, { expiresAt: "2027-01-12T04:00:00Z", project: micasa, machine: "mac-uno" }, opts);
  assert.equal(closed.action, "closed");
  const row = (await cards()).find((c) => c.key === closed.key)!;
  assert.equal(row.status, "Done");
  const items = (await inbox(db, "all")).items.filter((i) => i.key === closed.key);
  assert.equal(items.length, 0, "the owner has nothing left to do");
  const later = await noteSignInEnding(db, { expiresAt: "2027-01-12T04:00:00Z", project: micasa, machine: "mac-uno" }, { ...opts, now: new Date("2027-01-09T00:00:00Z") });
  assert.equal(later.action, "raised");
});

test("the runner hands every run's reading over, and the install guide names the long-lived sign-in", () => {
  const runner = readFileSync(path.join(import.meta.dirname, "../src/runner/runner.ts"), "utf8");
  assert.match(runner, /noteSignInEnding\(db, \{ expiresAt: result\.credentialExpiresAt/);
  const install = readFileSync(path.join(import.meta.dirname, "../README.md"), "utf8").split("\n## For developers")[0]!;
  assert.match(install, /unattended, sign in once with `claude setup-token`/);
});
