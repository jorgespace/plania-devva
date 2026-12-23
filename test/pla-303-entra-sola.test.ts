// PLA-303: under one review per module (the default) a green, riskless delivery is accepted by the sweep about two
// minutes later, yet Te toca listed it under «Cosas esperan tu decisión» with Aceptar, and the card just vanished.
// Now a delivery the sweep takes by itself is not a decision (no actions, not on the screen's cards); a held one still
// is, saying why; after the sweep the step's page says it went in by itself; and the project's switch reads as one
// rule. Throwaway DB; gh is faked through releaseGh.run, as in i40-auto-accept.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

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
const { sweepAutoAccept, clearAloneCacheForTests } = await import("../src/api/auto-accept.js");
const { builtOf } = await import("../src/api/company-idea.js");
const { tasks } = await import("../src/db/schema.js");
const { setScreen } = await import("../src/screen/setting.js");
// The screen's pure parts, loaded at run time (the server's type-check does not compile the screen).
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const { pending } = await load("lib/v2.ts");
const { turnoOf, solaLine, soloAtOf } = await load("lib/ficha-paso.ts");
const { autoView } = await load("lib/aprobar-sola.ts");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const company = async (): Promise<Json> => (await (await app.request("/api/company", { headers: jorge() })).json()) as Json;
const screen = async (): Promise<Json> => (await (await app.request("/api/screen", { headers: jorge() })).json()) as Json;
const HEAD = "f".repeat(40);
let n = 300;
let init = "";
const po = { actor: { agent: "po-micasa", session_id: "s" } };

// A code step of an initiative In review: its check done, a passing result on the PR's head, an open PR into the test
// copy, the files it touched, and Taller's delivery message in the project thread.
async function delivery(title: string, patch: { ci?: string; files?: string[]; cambio?: string | null; waived?: boolean } = {}) {
  const num = ++n;
  const url = `https://github.com/example/micasa/pull/${num}`;
  const t = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: "code", parent_key: init } as never, po)) as Json;
  await raw.query(`update tasks set status = 'In review', pr_url = $2, branch = $3, cambio = $4 where key = $1`, [t.key, url, `jl/b-${num}`, patch.cambio === undefined ? "no_se_ve" : patch.cambio]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [t.key]);
  if (patch.waived) await raw.query(`update checks set done = false, waived_at = now() where task_id = (select id from tasks where key = $1)`, [t.key]);
  await raw.query(
    `insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', 'pass', 'pnpm test', '{"pass": 42, "fail": 0}'::jsonb, $2, $3, '{"agent":"taller-micasa"}'::jsonb from tasks where key = $1`,
    [t.key, HEAD, `jl/b-${num}`],
  );
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, base_branch, changed_files) select project_id, 'example/micasa', $2, $3, 'pr', id, 'open', $4, $5, $6, 'sandbox', 3 from tasks where key = $1`,
    [t.key, num, url, patch.ci ?? "success", HEAD, `jl/b-${num}`],
  );
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.areas_touched', '{"agent":"plania"}'::jsonb, $2::jsonb from tasks where key = $1`,
    [t.key, JSON.stringify({ files: patch.files ?? ["src/app/catalogo/revista.tsx"] })],
  );
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'micasa')`)).rows[0].id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, 'taller-micasa', 'taller', 'Listo para revisar.', $2::jsonb)`, [thread, JSON.stringify([{ kind: "ticket", ref: t.key, title }, { kind: "pr", ref: url, title: "PR" }])]);
  return { key: t.key as string, num };
}
const decisionOf = (c: Json, key: string): Json | undefined => c.decisions.find((d: Json) => d.ref === key && d.state === null);
const screenCard = (s: Json, key: string) => (s.cards as Json[]).find((c) => c.key === key);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await company(); // the first read makes each project's thread
  init = ((await writes.createTask(db, { project: "micasa", kind: "initiative", title: "Catálogo" }, po)) as Json).key;
  await raw.query(`update tasks set status = 'Active' where key = $1`, [init]);
  releaseGh.run = async (args) => {
    const num = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    if (args[1] === "merge") return { ok: true, stdout: "", stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
});

beforeEach(async () => {
  // micasa on the defaults: no settings.velocidad (one review per module), no «Aprobar sola».
  await raw.query(`update projects set runs_paused = (slug <> 'micasa'), settings = settings - 'auto_accept' - 'auto_accept_invisible' - 'velocidad'`);
  await raw.query(`update runner_settings set company_paused = false`);
  clearAloneCacheForTests();
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
  await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
});

after(async () => {
  releaseGh.run = realGh;
  await closeDb?.();
  await raw?.end();
});

test("PLA-303 #1: on por_modulo a green riskless delivery is not a decision: no Aceptar, not pending, no card on the new screen", async () => {
  const d = await delivery("Catálogo como revista");
  const c = await company();
  const row = decisionOf(c, d.key);
  assert.ok(row, "the delivery is still read, so its step page can say it goes in by itself");
  assert.deepEqual(row.actions, [], "no Aceptar, no Pedir ajuste");
  assert.deepEqual(row.sola, { entra: true, motivo: null });
  assert.equal(pending(row), false, "Te toca does not count it");
  assert.equal(c.decisions.filter((x: Json) => pending(x) && x.ref === d.key).length, 0);
  const card = c.projects.find((p: Json) => p.slug === "micasa");
  assert.equal(card.auto_accept.entra, true);
  assert.notEqual(card.light_reason?.text, "Una entrega espera tu visto bueno.");
  assert.equal(screenCard(await screen(), d.key), undefined, "no «listo» card on the new screen");
  // The step's page says it goes in by itself instead of offering Aceptar.
  assert.equal(turnoOf(d.key, c.decisions)?.state, "sola");
  // The board does not say «te toca» either: the orbit and the list read the step's stage and turn.
  const step = (card.tablero.initiatives as Json[]).flatMap((i) => i.tickets).find((t: Json) => t.key === d.key);
  assert.equal(step.etapa.etapa, "en_revision");
  assert.equal(step.etapa.reason, "Entra sola a la copia de prueba: no te necesita.");
  assert.notEqual(step.turn?.turn, "owner");
});

test("PLA-303 #1: waiting only on CI (still running) is not a decision either, and says what it waits on", async () => {
  const d = await delivery("Filtros del catálogo", { ci: "pending" });
  const row = decisionOf(await company(), d.key)!;
  assert.deepEqual(row.actions, []);
  assert.equal(row.sola.entra, true);
  assert.match(row.sola.motivo, /siguen corriendo/);
  assert.equal(screenCard(await screen(), d.key), undefined);
  // The sweep itself still waits for CI: nothing merged yet.
  const out = await sweepAutoAccept(db);
  assert.deepEqual(out.accepted, []);
  assert.match(out.held[0]!.reason, /siguen corriendo/);
});

test("PLA-303 #2: a held delivery stays a decision with Aceptar, and says why: risk, no photos", async () => {
  const cases: [string, Parameters<typeof delivery>[1], RegExp][] = [
    // PLA-I111-5: sign-in is a fixed kind, said as such on every screen now.
    ["Pantalla de acceso", { files: ["src/app/panel/login/page.tsx"] }, /inicio de sesión: siempre te pregunta/],
    ["Cambia sin fotos", { cambio: "se_ve" }, /Cambia lo que se ve/],
  ];
  for (const [title, patch, why] of cases) {
    await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
    await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
    const d = await delivery(title, patch);
    const c = await company();
    const row = decisionOf(c, d.key);
    assert.ok(row, title);
    assert.ok(row.actions.includes("fusionar"), `${title}: Aceptar stays`);
    assert.equal(pending(row), true, `${title}: it is his decision`);
    assert.equal(row.sola.entra, false, title);
    assert.match(row.sola.motivo, why, `${title}: the hold reason travels with it`);
    assert.match(c.projects.find((p: Json) => p.slug === "micasa").auto_accept.hold, why, `${title}: the project row says why`);
    assert.ok(["listo", "siempre"].includes(screenCard(await screen(), d.key)?.kind), `${title}: a card on the new screen`);
    assert.deepEqual((await sweepAutoAccept(db)).accepted, [], title);
  }
});

test("PLA-303 #2: on the new screen, a delivery that always asks (payments) stays a decision and says so", async () => {
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
  await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
  await setScreen(db, "nueva");
  try {
    // PLA-I101-1: the files decide once they are known («tarjeta» alone is a UI card), so the step touches payments.
    const d = await delivery("Cobrar con tarjeta", { files: ["src/lib/payments/charge.ts"] });
    const row = decisionOf(await company(), d.key);
    assert.ok(row, "a decision");
    assert.ok(row.actions.includes("fusionar"), "Aceptar stays");
    assert.equal(pending(row), true);
    assert.equal(row.sola.entra, false);
    assert.match(row.sola.motivo, /siempre te pregunta/);
    assert.deepEqual((await sweepAutoAccept(db)).accepted, []);
  } finally {
    await setScreen(db, "compania");
  }
});

// PLA-I101-3: under one review per module an agent's own waiver no longer holds the step; the module review lists it.
test("PLA-I101-3: under one review per module a step with a waived check goes in by itself", async () => {
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
  await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
  const d = await delivery("Con punto exento", { waived: true });
  assert.deepEqual((await sweepAutoAccept(db)).accepted, [d.key]);
});

test("PLA-303 #3: after the sweep merges it, the step's page says in plain Spanish it went into the test copy by itself, with the time", async () => {
  const d = await delivery("Portada del catálogo");
  assert.deepEqual((await sweepAutoAccept(db)).accepted, [d.key]);
  const [i] = await sqlDb().select().from(tasks).where(eq(tasks.key, init));
  const built = await builtOf(db, "micasa", i!);
  const step = built.steps.find((s) => s.key === d.key)!;
  assert.ok(step.sola_at, "the step knows it went in by itself");
  const line = solaLine(step.sola_at, () => "hoy 14:32");
  assert.equal(line, "Entró solo a la copia de prueba (hoy 14:32): las pruebas pasaron y no necesitaba tu visto bueno.");
  assert.doesNotMatch(line!, /sandbox|[A-Z]{2,}-\d|jl\//);
  // The loose step page reads the same from the ticket's log.
  const t = (await (await app.request(`/api/projects/micasa/tasks/${d.key}`, { headers: jorge() })).json()) as Json;
  assert.equal(soloAtOf(t.log), step.sola_at);
  // A step the owner accepted himself says nothing of the kind.
  assert.equal(soloAtOf([{ type: "pr.merged", at: "2026-12-08T10:00:00Z", payload: { by: "screen" } }]), null);
  assert.equal(solaLine(null, () => "hoy 14:32"), null);
});

test("PLA-303 #4: under por_modulo the «Aprobar sola» switch no longer reads as if nothing goes in alone", () => {
  const modulo = autoView({ on: false, hold: null, modulo: true }, {}, "es");
  assert.notEqual(modulo.label, "Aprobar sola si las pruebas pasan");
  assert.equal(modulo.label, "Aprobar sola también lo que toca datos, acceso o pagos, o no trae fotos");
  assert.match(modulo.rule!, /entran solos a la copia de prueba/);
  assert.match(modulo.rule!, /Te esperan los que tocan datos, acceso o pagos/);
  assert.equal(modulo.invisible, false, "«Solo lo que no se ve» changes nothing there, so it is not offered");
  assert.equal(autoView({ on: false, hold: null, modulo: true, entra: true }, {}, "es").status, "Una entrega entra sola a la copia de prueba en unos minutos, sin pedirte nada.");
  assert.equal(autoView({ on: false, hold: "Las pruebas siguen corriendo.", modulo: true, entra: true }, {}, "es").status, "Una entrega entra sola a la copia de prueba, sin pedirte nada. Solo espera esto: Las pruebas siguen corriendo.");
  assert.equal(autoView({ on: false, hold: "Tiene un punto exento: revísala tú.", modulo: true }, {}, "es").status, "No se aprobó sola: Tiene un punto exento: revísala tú.");
  // Reviewing every step: the switch is the whole rule, as before.
  const paso = autoView({ on: false, hold: null }, {}, "es");
  assert.equal(paso.label, "Aprobar sola si las pruebas pasan");
  assert.equal(paso.rule, null);
  assert.equal(paso.invisible, true);
  for (const v of [modulo, paso]) for (const s of [v.label, v.rule, v.status, v.hint]) if (s) assert.doesNotMatch(s, /sandbox|[A-Z]{2,}-\d/);
});
