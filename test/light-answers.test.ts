// PLA-I122: the owner reads and answers from Plania Light. The card behind a finished initiative (what changed, its
// photos, what was assumed, earlier rounds), its photos sent one by one, and each answer applied here with the
// screen's own functions: once, only while the card still says what he read, and never what is the Mac's alone.
// Throwaway database; gh and git are fakes, Light is a fake.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i122-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { answer } = await import("../src/mcp/questions.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const one = await import("../src/runner/one-branch.js");
const { resolveThread } = await import("../src/runner/threads.js");
const { setAskingDeps } = await import("../src/asking/facts.js");
const store = await import("../src/captures/store.js");
const { MODULE_REVIEW } = await import("../src/api/module-review.js");
const { sweepLandings } = await import("../src/api/landing.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const { syncLight, startLightSync, askPending } = await import("../src/jobs/light-sync.js");
const { buildCards, cardActions, inputOf, uuidOf } = await import("../src/light/cards.js");
const { cleanBlock } = await import("../src/light/clean.js");
const { readAnswers, updateAnswers } = await import("../src/light/state.js");
const { lightSnapshotSchema, photoUploadSchema, SCHEMA_VERSION } = await import("../src/lib/light-contract.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const SECRET = "light-secret-for-tests-0123456789abcdef";
const config = { url: "https://light.example.com", secret: SECRET };
const sha = (c: string) => c.repeat(40);
const merges: string[] = [];
let prBase = "sandbox";

before(async () => {
  raw = await resetTestDb();
  await raw.query(
    `insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda','Tienda','TND', false, '{"github":{"repo":"acme/tienda"},"qa":{"enabled":false}}')`,
  );
  await raw.query(
    `insert into agents (slug, name, role, kind, adapter, project_id, role_template) select 'po-tienda', 'PO', 'product-owner', 'bot', 'claude_code', id, 'product-owner' from projects where slug = 'tienda'`,
  );
  ({ db, close: closeDb } = makeDb());
  await resolveThread(db, "tienda");
  setAskingDeps({ git: (async () => ({ code: 0, stdout: "", stderr: "" })) as never });
  releaseGh.run = async (args: string[]) => {
    const json = args[args.indexOf("--json") + 1] ?? "";
    const url = `https://github.com/acme/tienda/pull/${args[2]}`;
    if (args[1] === "view" && json.startsWith("baseRefName")) return { ok: true, stdout: JSON.stringify({ baseRefName: prBase, state: "OPEN", headRefOid: sha("9"), url }), stderr: "" };
    if (args[1] === "view" && json.startsWith("mergeable")) return { ok: true, stdout: JSON.stringify({ mergeable: "MERGEABLE" }), stderr: "" };
    if (args[1] === "view" && json.startsWith("mergeCommit")) return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: sha("f") }, url }), stderr: "" };
    if (args[1] === "merge") {
      merges.push(args[2]!);
      return { ok: true, stdout: "", stderr: "" };
    }
    return { ok: false, stdout: "", stderr: `unexpected gh ${args.join(" ")}` };
  };
});
after(async () => {
  releaseGh.run = realGh;
  setAskingDeps(null);
  await closeDb?.();
  await raw?.end();
  rmSync(TMP, { recursive: true, force: true });
});

const actor = { actor: { agent: "po-tienda", session_id: "po-i122" } };
const ev = (key: string, type: string, payload: Json) =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"s"}'::jsonb, $3::jsonb from tasks where key = $1`, [key, type, JSON.stringify(payload)]);
const one1 = async (sql: string, args: unknown[] = []) => (await raw.query(sql, args)).rows[0] as Json;

/** A finished initiative on one branch, every step accepted for the owner: its review is asked, with photos. */
async function finished(title: string, pr: number) {
  const url = `https://github.com/acme/tienda/pull/${pr}`;
  const key = ((await writes.createTask(db, { project: "tienda", kind: "initiative", title } as never, actor)) as Json).key as string;
  const step = ((await writes.createTask(db, { project: "tienda", title: `${title}: la pantalla`, parent_key: key, phase: 1, scope: "s", checks: ["c"], work_type: "code" } as never, actor)) as Json).key as string;
  await raw.query(`update tasks set status = 'Active', branch = $2, pr_url = $3 where key = $1`, [key, `plania/t-${pr}`, url]);
  await ev(key, one.ONE_BRANCH_EVENT, { branch: `plania/t-${pr}`, from: null, step_id: null });
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, base_branch, changed_files) select project_id, 'acme/tienda', $2, $3, 'pr', id, 'open', 'success', $4, $5, 'sandbox', 3 from tasks where key = $1`,
    [key, pr, url, sha("9"), `plania/t-${pr}`],
  );
  await raw.query(`update tasks set status = 'In review', pr_url = $2, branch = $3, cambio = 'se_ve', muestra = $4::jsonb where key = $1`, [step, url, `plania/t-${pr}`, JSON.stringify({ frase: "El carrito enseña el total con envío." })]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [step]);
  await ev(step, one.STEP_COMMITS_EVENT, { from: null, to: sha("1"), branch: `plania/t-${pr}` });
  await ev(step, one.STEP_ACCEPTED_EVENT, { commit: sha("1"), by: "po" });
  const t = await one1(`select id, project_id from tasks where key = $1`, [step]);
  for (const [viewport, width] of [["phone", 390], ["desktop", 1440]] as const) {
    const png = await sharp({ create: { width, height: 900, channels: 3, background: { r: pr, g: width % 255, b: 90 } } }).png().toBuffer();
    await store.recordStill(db, "tienda", { projectId: t.project_id, taskId: t.id, runId: crypto.randomUUID(), pageKey: "carrito", pageLabel: "Carrito", path: "/carrito", viewport, width, height: 900, commit: sha("1"), branch: `plania/t-${pr}`, actor: { agent: "taller-tienda", session_id: "r" }, side: "mira", dirty: false, ok: true, png, url: "http://localhost:4100/carrito" });
  }
  return { key, step, url };
}
const ask = async (key: string) => assert.equal((await sweepLandings(db)).find((o) => o.key === key)?.outcome, "asked");

/** A Light that hands over these answers until it hears what became of them, and lacks every photo it is told of. */
function fakeLight(pending: Json[] = [], o: { held?: Set<string> } = {}) {
  const sent: { path: string; body: Json; headers: Record<string, string>; raw: string }[] = [];
  const ended = new Map<string, Json>();
  const held = o.held ?? new Set<string>();
  const fetch = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    const at = new URL(url).pathname;
    const body = JSON.parse(init.body) as Json;
    sent.push({ path: at, body, headers: init.headers, raw: init.body });
    if (at === "/api/photos") {
      held.add(body.id);
      return { status: 200, text: async () => JSON.stringify({ ok: true }) };
    }
    if (at === "/api/pending") return { status: 200, text: async () => JSON.stringify({ ok: true, pending: pending.some((a) => !ended.has(a.id)) }) };
    for (const u of body.answer_updates) ended.set(u.id, u);
    const photos = body.projects.flatMap((p: Json) => p.data.te_toca.items).flatMap((i: Json) => i.card?.photos ?? []).map((p: Json) => p.id);
    return { status: 200, text: async () => JSON.stringify({ ok: true, schema_version: SCHEMA_VERSION, pending_ideas: [], pending_answers: pending.filter((a) => !ended.has(a.id)), wanted_photos: photos.filter((id: string) => !held.has(id)) }) };
  };
  const syncs = () => sent.filter((s) => s.path === "/api/sync");
  return { fetch, sent, syncs, ended, held };
}
const deps = (fetch: any) => ({ config, fetch, env: process.env, snapshot: { markAlone: async () => {}, version: "0.0.0-test" } });
const cardIn = (body: Json, key: string): Json => body.projects.find((p: Json) => p.slug === "tienda").data.te_toca.items.find((i: Json) => i.key === key)?.card;
let n = 0;
const answerTo = (card: Json, action: string, more: Json = {}): Json => ({ id: crypto.randomUUID(), project_slug: "tienda", card: card.id, rev: card.rev, action, created_at: new Date(Date.UTC(2026, 11, 22, 10, 0, n++)).toISOString(), ...more });
const read = async (key: string): Promise<Json> => {
  const l = fakeLight();
  await syncLight(db, deps(l.fetch));
  return cardIn(l.syncs()[0]!.body, key);
};

test("the card of a finished initiative says what changed, what was assumed and carries its photos; the photos go one by one, once, as JPEG", async () => {
  const { key, step } = await finished("Carrito nuevo", 90);
  const q = (await one1(
    `insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by) select project_id, id, '¿El envío va antes o después del total?', '{}', '{}', false, '{"agent":"taller-tienda","session_id":"r"}'::jsonb from tasks where key = $1 returning id`,
    [step],
  )).id as string;
  await answer(db, { project: "tienda", question_id: q, answer: "Antes, para que no sorprenda." }, actor as never);
  await ask(key);

  const light = fakeLight();
  const out = await syncLight(db, deps(light.fetch));
  assert.ok(out.sent && out.photos === 2, JSON.stringify(out));
  const body = light.syncs()[0]!.body;
  assert.ok(lightSnapshotSchema.safeParse(body).success);
  const card = cardIn(body, key);
  assert.match(card.body, /«Carrito nuevo» está terminada/);
  assert.deepEqual(card.actions, ["approve", "changes"]);
  assert.equal(card.effect, "test_copy");
  assert.deepEqual(card.options, [], "the two answers are the buttons, not a list");
  assert.deepEqual(card.changed, [{ title: "Carrito nuevo: la pantalla", line: "El carrito enseña el total con envío." }]);
  assert.deepEqual(card.assumed, ["¿El envío va antes o después del total? Antes, para que no sorprenda."]);
  assert.deepEqual([card.round, card.rounds], [1, []]);
  assert.deepEqual(card.photos.map((p: Json) => [p.label, p.viewport, p.w, p.h, p.old]).sort(), [["Carrito", "desktop", 1440, 900, false], ["Carrito", "phone", 390, 900, false]]);

  // Nothing of this machine's own ids is in there.
  const mine = (await raw.query(`select id::text from questions union select id::text from tasks union select id::text from capture_stills`)).rows.map((r) => r.id as string);
  for (const id of mine) assert.ok(!light.syncs()[0]!.raw.includes(id), "a row id went out");

  const photos = light.sent.filter((s) => s.path === "/api/photos");
  assert.deepEqual(new Set(photos.map((p) => p.body.id)), new Set(card.photos.map((p: Json) => p.id)));
  assert.equal(photos.length, card.photos.length);
  for (const p of photos) {
    assert.ok(photoUploadSchema.safeParse(p.body).success);
    assert.equal(p.headers["x-plania-signature"], createHmac("sha256", SECRET).update(`${p.headers["x-plania-timestamp"]}.${p.raw}`).digest("hex"));
    const m = await sharp(Buffer.from(p.body.jpeg, "base64")).metadata();
    assert.equal(m.format, "jpeg");
    assert.ok(m.width! <= 1400);
  }
  // Light holds them now: nothing is sent twice.
  const again = await syncLight(db, deps(light.fetch));
  assert.ok(again.sent && again.photos === 0);
  // The same card says the same thing: its rev does not move by itself.
  assert.equal(cardIn(light.syncs()[1]!.body, key).rev, card.rev);
});

test("photos: an id Light makes up reaches nothing, and settings.light_photos off keeps them all here", async () => {
  const made = fakeLight();
  const asks = async (url: string, init: any) => {
    const r = await made.fetch(url, init);
    if (!url.endsWith("/api/sync")) return r;
    return { status: 200, text: async () => JSON.stringify({ ...JSON.parse(await r.text()), wanted_photos: [crypto.randomUUID()] }) };
  };
  const out = await syncLight(db, deps(asks));
  assert.ok(out.sent && out.photos === 0);
  assert.equal(made.sent.filter((s) => s.path === "/api/photos").length, 0);

  await raw.query(`update projects set settings = settings || '{"light_photos": false}'::jsonb where slug = 'tienda'`);
  const light = fakeLight();
  await syncLight(db, deps(light.fetch));
  const key = (await one1(`select key from tasks where title = 'Carrito nuevo'`)).key;
  assert.deepEqual(cardIn(light.syncs()[0]!.body, key).photos, []);
  assert.equal(light.sent.length, 1);
  await raw.query(`update projects set settings = settings - 'light_photos' where slug = 'tienda'`);
});

test("«Quiero cambios» from Light sends the words back to the team; Light hears applied on the next send, and the next round shows them", async () => {
  const key = (await one1(`select key from tasks where title = 'Carrito nuevo'`)).key as string;
  const card = await read(key);
  const a = answerTo(card, "changes", { text: "El total más grande.\nY el botón abajo." });
  const light = fakeLight([a], { held: new Set(card.photos.map((p: Json) => p.id)) });
  const out = await syncLight(db, deps(light.fetch));
  assert.ok(out.sent && out.answers === 1 && out.tell, JSON.stringify(out));
  const q = await one1(`select answer, answered_by from questions where task_id = (select id from tasks where key = $1) and answered_at is not null`, [key]);
  assert.equal(q.answer, "Quiero cambios: El total más grande.\nY el botón abajo.");
  assert.equal(merges.length, 0, "nothing goes in");
  await syncLight(db, deps(light.fetch));
  assert.deepEqual(light.syncs()[1]!.body.answer_updates, [{ id: a.id, status: "applied" }]);
  assert.equal(cardIn(light.syncs()[1]!.body, key), undefined, "it no longer waits");
  await syncLight(db, deps(light.fetch));
  assert.deepEqual(light.syncs()[2]!.body.answer_updates, [], "told once");

  // The team answers with a new review: round 2, his words above it, and the photos he saw marked old.
  await raw.query(`insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by) select project_id, task_id, question, options, blocks, human_only, asked_by from questions where task_id = (select id from tasks where key = $1) limit 1`, [key]);
  const fresh = await one1(`select id from questions where task_id = (select id from tasks where key = $1) and answered_at is null`, [key]);
  const payload = await one1(`select type, payload from events where task_key = $1 and type = $2 order by id limit 1`, [key, MODULE_REVIEW]);
  await ev(key, payload.type, { ...payload.payload, question_id: fresh.id });
  const next = await read(key);
  assert.equal(next.round, 2);
  assert.deepEqual(next.rounds.map((r: Json) => [r.n, r.said]), [[1, "Quiero cambios: El total más grande. Y el botón abajo."]]);
  assert.notEqual(next.id, card.id);
  assert.ok(next.photos.every((p: Json) => p.old));
});

test("«Se ve bien» from Light lands it in the test copy, once; the same answer again, or a second one, changes nothing", async () => {
  const { key, step } = await finished("Lista de deseos", 91);
  await ask(key);
  const card = await read(key);
  const a = answerTo(card, "approve");
  const late = answerTo(card, "changes", { text: "Espera" });
  const light = fakeLight([a, late]);
  const out = await syncLight(db, deps(light.fetch));
  assert.ok(out.sent && out.answers === 2);
  assert.deepEqual(merges, ["91"]);
  assert.equal((await one1(`select status from tasks where key = $1`, [step])).status, "Merged");
  // Two sends at once, both handed the same answers.
  await Promise.all([syncLight(db, deps(light.fetch)), syncLight(db, deps(light.fetch))]);
  assert.deepEqual(merges, ["91"]);
  assert.equal(light.ended.get(a.id)!.status, "applied");
  assert.equal(light.ended.get(late.id)!.status, "refused");
  assert.equal((await one1(`select count(*)::int as n from events where type = 'release.shipped'`)).n, 0, "publishing is not Light's");
});

test("a pull request aimed at the published branch is never merged by an answer from Light", async () => {
  const { key, step } = await finished("Directo a main", 92);
  await ask(key);
  const card = await read(key);
  prBase = "main";
  try {
    await syncLight(db, deps(fakeLight([answerTo(card, "approve")]).fetch));
  } finally {
    prBase = "sandbox";
  }
  assert.ok(!merges.includes("92"));
  assert.equal((await one1(`select status from tasks where key = $1`, [step])).status, "In review");
});

test("refused, with why: another version of the card, a card that is gone, an answer the card does not offer", async () => {
  const { key } = await finished("Buscador", 93);
  await ask(key);
  const card = await read(key);
  const changed = { ...answerTo(card, "approve"), rev: uuidOf("rev", "other") };
  const gone = { ...answerTo(card, "approve"), card: uuidOf("card", "nothing") };
  const notHere = answerTo(card, "choose", { option: 1 });
  const elsewhere = { ...answerTo(card, "approve"), project_slug: "filmia" };
  const light = fakeLight([changed, gone, notHere, elsewhere]);
  await syncLight(db, deps(light.fetch));
  await syncLight(db, deps(light.fetch));
  assert.deepEqual([changed, gone, notHere, elsewhere].map((a: Json) => light.ended.get(a.id)!.reason), ["changed", "gone", "not_allowed", "gone"]);
  assert.ok(!merges.includes("93"));
  assert.ok(await read(key), "it still waits");
});

test("a team question: one option by its number, or his own words", async () => {
  const t = ((await writes.createTask(db, { project: "tienda", title: "Pagos a meses", scope: "s", checks: ["c"] } as never, actor)) as Json).key as string;
  const put = async (question: string) =>
    (await one1(`insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by) select project_id, id, $2, '{Tres meses,Seis meses}', '{}', true, '{"agent":"po-tienda","session_id":"r"}'::jsonb from tasks where key = $1 returning id`, [t, question])).id as string;
  const q1 = await put("¿A cuántos meses?");
  let card = await read(t);
  assert.deepEqual(card.options.map((o: Json) => [o.n, o.label]), [[1, "Tres meses"], [2, "Seis meses"]]);
  assert.deepEqual(card.actions, ["choose", "reply"]);
  assert.equal(card.round, null);
  await syncLight(db, deps(fakeLight([answerTo(card, "choose", { option: 2 })]).fetch));
  assert.match((await one1(`select answer from questions where id = $1`, [q1])).answer, /Seis meses/);
  const q2 = await put("¿Con qué bancos?");
  card = await read(t);
  await syncLight(db, deps(fakeLight([answerTo(card, "reply", { text: "Con todos." })]).fetch));
  assert.equal((await one1(`select answer from questions where id = $1`, [q2])).answer, "Con todos.");
});

test("a comment goes to the project's PO in the project's thread, once, naming the task", async () => {
  const key = (await one1(`select key from tasks where title = 'Pagos a meses'`)).key as string;
  const c = { id: crypto.randomUUID(), project_slug: "tienda", created_at: "2026-12-22T10:00:00.000Z", action: "comment", key, text: "¿Y si no hay intereses?" };
  const gone = { ...c, id: crypto.randomUUID(), key: "TND-999" };
  const light = fakeLight([c, gone]);
  await syncLight(db, deps(light.fetch));
  await syncLight(db, deps(light.fetch));
  const { rows } = await raw.query(`select body from thread_messages where body like '%intereses%'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].body, `Sobre ${key} «Pagos a meses», desde Plania Light:\n¿Y si no hay intereses?`);
  assert.equal(light.ended.get(c.id)!.status, "applied");
  assert.equal(light.ended.get(gone.id)!.reason, "gone");
});

test("cut in the middle: an answer already on its card counts as applied, a comment is not sent twice", async () => {
  const d = (await decisionsRead(db)).find((x) => x.project === "tienda" && x.state && x.kind === "question")!;
  const cut = answerTo({ id: uuidOf("card", d.id), rev: uuidOf("rev", "x") }, "approve");
  const comment = { id: crypto.randomUUID(), project_slug: "tienda", created_at: "2026-12-22T10:00:00.000Z", action: "comment", key: "TND-1", text: "Otra vez" };
  await updateAnswers(db, (all) => ({
    ...all,
    ...Object.fromEntries([cut, comment].map((a) => [a.id, { id: a.id, answer: a as never, received_at: "2026-12-22T10:00:00.000Z", status: "applying" as const, reason: null, decided_at: null, reported: "received" as const }])),
  }));
  await syncLight(db, deps(fakeLight().fetch));
  const all = await readAnswers(db);
  assert.equal(all[cut.id]!.status, "applied");
  assert.deepEqual([all[comment.id]!.status, all[comment.id]!.reason], ["refused", "failed"]);
  assert.equal((await one1(`select count(*)::int as n from thread_messages where body like '%Otra vez%'`)).n, 0);
});

test("a card number broken over two lines never goes out, and the other cards still do", async () => {
  const all = await decisionsRead(db);
  const d = all.find((x) => x.project === "tienda" && !x.state && x.kind === "question")!;
  // Two lines that are clean apart and a card number together: the last check reads the whole text.
  const bad = { ...d, id: "q-00000000-0000-4000-8000-000000000001", body: "4111 1111\n1111 1111" };
  const cards = await buildCards(db, [bad, d]);
  assert.ok(cards.has(d.id));
  assert.doesNotMatch(JSON.stringify(cards.get(bad.id)?.card ?? null).replace(/\s|\\n/g, ""), /4111111111111111/);
  assert.equal(cleanBlock("Uno\n\n\n\ndos  \ntres", 100), "Uno\n\ndos\ntres");
});

test("what is the Mac's alone has no answer on Light: publishing, a step by hand, a lesson, a plan with its own questions", () => {
  const base = { id: "x", project: "tienda", title: "t", options: null, state: null, at: "2026-12-22T10:00:00.000Z" } as Json;
  for (const [kind, actions] of [["release", ["publicar"]], ["step", ["hecho"]], ["lesson", ["aplicar", "aplazar"]], ["step", ["forma", "descartar"]]] as const) assert.deepEqual(cardActions({ ...base, kind, actions } as never), [], kind);
  assert.deepEqual(cardActions({ ...base, kind: "plan", actions: ["empezar", "cambiar"], plan: { questions: ["¿?"], steps: [] } } as never), []);
  assert.deepEqual(cardActions({ ...base, kind: "pr", actions: ["aceptar", "cambios"] } as never), ["approve", "changes"]);
  assert.deepEqual(inputOf({ ...base, kind: "pr", actions: ["fusionar", "cambios"] } as never, { action: "approve" } as never), { action: "fusionar" });
  assert.deepEqual(cardActions({ ...base, kind: "pr", actions: ["aceptar"], state: { action: "aceptar", at: "", result: {} } } as never), []);
});

test("the runner asks Light every so often whether something waits; a yes is a send now, and a second one tells Light what happened", async () => {
  const key = (await one1(`select key from tasks where title = 'Buscador'`)).key as string;
  const card = await read(key);
  const pending: Json[] = [];
  const light = fakeLight(pending, { held: new Set(card.photos.map((p: Json) => p.id)) });
  assert.equal(await askPending(deps(light.fetch)), false);
  // A Light that does not know the question (an older one) is a no, never an error.
  assert.equal(await askPending(deps(async () => ({ status: 404, text: async () => "Not found" }))), false);
  const emitter = new EventEmitter();
  const bus = { publish: (e: any) => void emitter.emit("e", e), subscribe: (l: any) => (emitter.on("e", l), () => void emitter.off("e", l)) };
  const runner = startLightSync((fn) => fn(db), deps(light.fetch), { bus, debounceMs: 60_000, busyBeatMs: 60_000, idleBeatsMs: [60_000], isBusy: async () => false, log: () => {}, askMs: 40 });
  await runner.idle();
  const start = light.syncs().length;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(light.syncs().length, start, "nothing waits, nothing is sent");
  const a = answerTo(card, "changes", { text: "Que busque por marca." });
  pending.push(a);
  for (let i = 0; i < 60 && light.ended.get(a.id)?.status !== "applied"; i++) await new Promise((r) => setTimeout(r, 50));
  await runner.idle();
  runner.stop();
  assert.equal(light.ended.get(a.id)?.status, "applied");
  assert.equal(light.syncs().length, start + 2);
});
