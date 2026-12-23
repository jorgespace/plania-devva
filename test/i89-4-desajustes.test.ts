// PLA-I89-4: small mismatches between Plania's reads and its screen. Throwaway DB, fake values only.
//   #2 run limits: get_project, Motores and admission read one source (lanes included).
//   #3 list_agents reports the motor a seat's next run asks for, as Motores shows it.
//   #4 a ticket with no PR by design needs no PR state and ships nothing to an environment.
//   #5 capture with a signed-in photo pass names a missing auth secret.
// (#1, migrations counted from the list, is PLA-I79-4's: test/i79-entornos.test.ts.)
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { readinessOf } = await import("../src/mcp/readiness.js");
const { effectiveLimits, seatCapIn } = await import("../src/runner/admission.js");
const { runnerOfProject, runnerView } = await import("../src/api/company-runner.js");
const { listAgents } = await import("../src/mcp/team.js");
const { loadReadiness } = await import("../src/mcp/readiness.js");
const { captureItem, AUTH_SECRET_NAME } = await import("../src/runner/readiness.js");
const { countsOf, seatCap } = await import("../ui/src/lib/a-la-vez.js");
const { PALABRAS } = await import("../ui/src/lib/listo.js");
const { projects } = await import("../src/db/schema.js");
const { eq } = await import("drizzle-orm");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;
const project = async () => (await sqlDb().select().from(projects).where(eq(projects.slug, "tienda")).limit(1))[0]!;

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
  await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND')");
  const pid = (await raw.query("select id from projects where slug = 'tienda'")).rows[0].id;
  await raw.query(
    `insert into agents (slug, name, role, kind, project_id, role_template, motor_model, motor_effort) values
       ('po-tienda', 'PO', 'product-owner', 'bot', $1, 'product-owner', null, null),
       ('taller-tienda', 'Taller', 'taller', 'bot', $1, 'taller', 'opus', null)`,
    [pid],
  );
});

after(async () => {
  await close?.();
  await raw?.end();
});

describe("#2 run limits: one source for admission, Motores and get_project", () => {
  test("with no caps set by hand, the project reads its lanes (2), and Taller's seat 2 too", async () => {
    await raw.query(`update projects set settings = '{}'::jsonb where slug = 'tienda'`);
    const p = await project();
    assert.equal(effectiveLimits(p.settings).maxConcurrent, 2, "admission's work cap with the default lanes");
    const r = await runnerOfProject(db, p);
    assert.equal(r.limits.max_concurrent, 2, "get_project says what admission applies");
    const view = await runnerView(db, p, new Date(), { machine: async () => null });
    const taller = view.seats.find((s) => s.agent === "taller-tienda")!;
    const po = view.seats.find((s) => s.agent === "po-tienda")!;
    assert.deepEqual([taller.cap, po.cap], [2, 1]);
    assert.equal(seatCapIn({ maxParallel: null, projectId: p.id, role: "taller" }, p.settings), 2);
    // The Motores screen reads the same view: «Agentes en el proyecto» and the Taller seat's stepper.
    const counts = countsOf(view as never, [{ agent: "po-tienda", role: "product-owner" }, { agent: "taller-tienda", role: "taller" }])!;
    assert.equal(counts.floor.max_concurrent, 2);
    assert.deepEqual([seatCap(counts, "taller-tienda"), seatCap(counts, "po-tienda")], [2, 1]);
  });

  test("caps set by hand win over the lanes, in every read", async () => {
    await raw.query(`update projects set settings = '{"runner":{"max_concurrent":4,"max_per_agent":5},"velocidad":{"carriles":3}}'::jsonb where slug = 'tienda'`);
    const p = await project();
    const r = await runnerOfProject(db, p);
    assert.deepEqual([r.limits.max_concurrent, r.limits.max_per_agent], [4, 5]);
    assert.equal(effectiveLimits(p.settings).maxConcurrent, 4);
    assert.equal(seatCapIn({ maxParallel: null, projectId: p.id, role: "taller" }, p.settings), 5);
    await raw.query(`update projects set settings = '{}'::jsonb where slug = 'tienda'`);
  });
});

describe("#3 list_agents reports the motor the screen shows", () => {
  test("a seat with no own motor reads the company default; an own part is marked own", async () => {
    await raw.query(`insert into runner_settings (id) values (1) on conflict (id) do nothing`);
    await raw.query(`update runner_settings set default_model = 'sonnet', default_effort = 'medium' where id = 1`);
    const { agents } = await listAgents(db);
    const po = agents.find((a) => a.slug === "po-tienda")!;
    const taller = agents.find((a) => a.slug === "taller-tienda")!;
    assert.deepEqual(po.motor, { model: null, effort: null }, "motor stays the seat's own columns (set_agent's shape)");
    assert.deepEqual(po.motor_effective, { model: "sonnet", effort: "medium", own_model: false, own_effort: false });
    assert.deepEqual(po.consulta_motor_effective, { model: "sonnet", effort: "medium", own_model: false, own_effort: false });
    assert.deepEqual(taller.motor_effective, { model: "opus", effort: "medium", own_model: true, own_effort: false });
    assert.equal(taller.consulta_motor_effective, null, "Preguntar is a PO's");
    await raw.query(`update runner_settings set default_model = null, default_effort = null where id = 1`);
  });
});

describe("#4 a ticket with no PR by design", () => {
  const base = { now: new Date("2026-06-15T12:00:00Z"), lastEventAt: new Date("2026-06-15T11:00:00Z"), headlineStale: false, nextClaimableKey: null, deployFailed: false, envBehind: false, envUnknown: true, initiatives: [], decisions: [] };
  const review = (over: object) => ({ key: "TND-1", status: "In review", leaseUntil: null, lastActivityAt: null, areas: [], pr: null, unsatisfiedBlocker: false, footprint: null, ...over });
  const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code);

  test("In review with no PR and noPr: neither PR_UNREADABLE nor ENV_UNKNOWN", () => {
    const r = readinessOf({ ...base, tickets: [review({ noPr: true })] });
    assert.deepEqual(codes(r), []);
    assert.equal(r.state, "ready");
  });

  test("a code ticket In review with no PR still says both", () => {
    const r = readinessOf({ ...base, tickets: [review({})] });
    assert.deepEqual(codes(r).sort(), ["ENV_UNKNOWN", "PR_UNREADABLE"]);
  });

  test("loadReadiness: an ops ticket, and a code ticket finished with no_pr_reason (task.no_pr), count as noPr", async () => {
    const p = await project();
    await raw.query(
      `insert into tasks (project_id, kind, key, title, status, work_type) values ($1, 'ticket', 'TND-2', 'Ops', 'In review', 'ops'), ($1, 'ticket', 'TND-3', 'Code', 'In review', 'code')`,
      [p.id],
    );
    const before = await loadReadiness(db, p);
    assert.deepEqual(before.reasons.filter((x) => x.code === "PR_UNREADABLE").map((x) => x.task_key), ["TND-3"]);
    await raw.query(
      `insert into events (project_id, task_id, type, actor, payload) select $1, id, 'task.no_pr', '{"agent":"t","session_id":"s"}'::jsonb, '{"reason":"config only"}'::jsonb from tasks where key = 'TND-3'`,
      [p.id],
    );
    const after = await loadReadiness(db, p);
    assert.deepEqual(after.reasons.filter((x) => x.code === "PR_UNREADABLE"), []);
    await raw.query(`delete from tasks where project_id = $1`, [p.id]);
  });
});

describe("#5 capture names a missing auth secret when the photo pass signs in", () => {
  const capture = { start: "pnpm dev", pages: [{ path: "/" }] } as never;
  test("generic names, never a public one", () => {
    for (const n of ["AUTH_SECRET", "NEXTAUTH_SECRET", "BETTER_AUTH_SECRET", "SESSION_SECRET", "JWT_SECRET", "COOKIE_SECRET", "IRON_SESSION_SECRET", "SECRET_KEY_BASE", "SECRET_KEY"]) assert.ok(AUTH_SECRET_NAME.test(n), n);
    for (const n of ["DATABASE_URL", "NEXT_PUBLIC_AUTH_SECRET", "AUTH_GOOGLE_SECRET", "STRIPE_SECRET_KEY"]) assert.ok(!AUTH_SECRET_NAME.test(n), n);
  });

  test("session set and the env file lacks AUTH_SECRET: missing, with the name; the screen says it in Spanish", async () => {
    const keys = async () => [{ name: "DATABASE_URL", set: true }, { name: "AUTH_SECRET", set: false }, { name: "RESEND_API_KEY", set: false }];
    const item = await captureItem({ capture: { ...(capture as object), session: { email: "t@example.test" } } } as never, keys);
    assert.deepEqual(item, { id: "capture", state: "missing", blocks: false, why: "auth_secret_missing", keys: ["AUTH_SECRET"] });
    const text = PALABRAS.capture!.falta(item as never);
    assert.match(text, /AUTH_SECRET/);
    assert.match(text, /no podrá iniciar sesión/);
  });

  test("no session, the secret set, or the app unreadable: ready as before", async () => {
    const lacking = async () => [{ name: "AUTH_SECRET", set: false }];
    assert.equal((await captureItem({ capture } as never, lacking)).state, "ready");
    assert.equal((await captureItem({ capture: { ...(capture as object), session: {} } } as never, async () => [{ name: "AUTH_SECRET", set: true }])).state, "ready");
    assert.equal((await captureItem({ capture: { ...(capture as object), session: {} } } as never, async () => { throw new Error("no folder"); })).state, "ready");
    assert.equal((await captureItem({}, lacking)).state, "missing");
  });
});
