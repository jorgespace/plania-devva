// PLA-I30-6/7/8: the project sheet's actions (Pedirle al PO, Despertar ahora) and its honest status. Throwaway DB.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { buildBrief, buildQueue } = await import("../src/mcp/ceo-signals.js");

type Db = ReturnType<typeof makeDb>["db"];
let store: TestStore;
let db: Db;
let closeDb: () => Promise<void>;
const A = { actor: { agent: "test-agent", session_id: "s-i30-sheet" } };
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const ask = (slug: string, body: unknown, headers: Record<string, string> = jorge()) =>
  // PLA-I54-1: a body with neither mode nor now is Darle forma; these tests are about the ticket, so they say so.
  app.request(`/api/company/projects/${slug}/ask`, { method: "POST", headers, body: JSON.stringify(body && typeof body === "object" && !("mode" in body) && !("now" in body) ? { ...body, now: false } : body) });
const wake = (slug: string, headers: Record<string, string> = jorge()) => app.request(`/api/company/projects/${slug}/wake`, { method: "POST", headers });
const runsOf = async (slug: string) => {
  const agent = await store.get("agents", { slug });
  if (!agent) return [];
  return (await store.find("agentRuns", { agentId: agent.id }, { orderBy: [{ column: "queuedAt" }] })).map((r) => ({ status: r.status, task_key: r.taskKey }));
};
// The one runner_settings row. The migration seeds it on Postgres; on a store with none yet it is made here,
// with the same defaults.
const setRunner = (patch: { companyPaused?: boolean; maxConcurrent?: number }) =>
  store.fix(async (uow) => {
    if (!(await uow.get("runnerSettings", { id: 1 }))) await uow.insert("runnerSettings", { id: 1 });
    await uow.update("runnerSettings", { id: 1 }, patch);
  });
const unpause = (slug: string) => store.fix((uow) => uow.update("projects", { slug }, { runsPaused: false }));
const deleteRuns = () => store.fix((uow) => uow.delete("agentRuns", {}));

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await setRunner({ companyPaused: false });
});

after(async () => {
  await closeDb?.();
  await store?.end();
});

test("I30-6: ask and wake are Jorge's screen only: Bearer 403, no cookie 401, short text 400", async () => {
  assert.equal((await ask("micasa", { text: "hola PO" }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 403);
  assert.equal((await ask("micasa", { text: "hola PO" }, { "Content-Type": "application/json" })).status, 401);
  assert.equal((await ask("micasa", { text: "x" })).status, 400);
  assert.equal((await wake("micasa", { Authorization: `Bearer ${TEST_BEARER}` })).status, 403);
  assert.equal((await wake("micasa", {})).status, 401);
});

test("I30-6 #1: a paused project refuses with 409 PROJECT_PAUSED; a project without a runner PO with 409 NO_PO", async () => {
  const paused = await ask("micasa", { text: "Arma el plan de lanzamiento" });
  assert.equal(paused.status, 409);
  assert.equal(((await paused.json()) as { error: string }).error, "PROJECT_PAUSED");
  await unpause("workia");
  await store.fix((uow) => uow.update("agents", { slug: "po-workia" }, { adapter: "none" }));
  const noPo = await ask("workia", { text: "Arma el plan de lanzamiento" });
  assert.equal(noPo.status, 409);
  assert.equal(((await noPo.json()) as { error: string }).error, "NO_PO");
  assert.equal((await wake("workia")).status, 409);
  assert.equal(await store.count("tasks", { projectId: [await store.projectId("micasa"), await store.projectId("workia")] }), 0);
});

test("I30-6 #1 #2: a request becomes a Ready ticket the PO owns, origin jorge, and queues that PO's wake", async () => {
  await unpause("micasa");
  const res = await ask("micasa", { text: "Arma el borrador de Campos y flujos con la propuesta" });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { key: string; po: string; wake: string };
  assert.equal(body.po, "po-micasa");
  assert.equal(body.wake, "queued");
  const task = await store.get("tasks", { key: body.key });
  const owner = task?.ownerAgent ? await store.get("agents", { id: task.ownerAgent }) : undefined;
  const t = task && owner && { status: task.status, origin: task.origin, work_type: task.workType, owner: owner.slug, title: task.title };
  assert.deepEqual(t, { status: "Ready", origin: "owner", work_type: "ops", owner: "po-micasa", title: "Arma el borrador de Campos y flujos con la propuesta" });
  assert.deepEqual(await runsOf("po-micasa"), [{ status: "queued", task_key: body.key }]);
});

// PLA-I3-5: rewritten against the loop. Runs are ended, not deleted (a deleted run is a turn never had, and the loop
// would want it again); an unowned ops ticket created Ready gets Taller (docs/loop.md rule 15).
const endRuns = () => store.fix((uow) => uow.update("agentRuns", { status: ["queued", "starting", "running"] }, { status: "ok", endedAt: uow.now }));
const queuedOf = async (slug: string) => (await runsOf(slug)).filter((r) => r.status === "queued");

test("I30-6 #2: a PO-owned ticket moved to Ready wakes that PO; an unowned ops ticket created Ready wakes Taller", async () => {
  await endRuns();
  const created = (await writes.createTask(
    db,
    { project: "micasa", title: "Plan de la semana", scope: "s", checks: ["c"], owner_agent: "po-micasa", work_type: "ops" },
    A,
  )) as { key: string; version: number };
  assert.deepEqual(await queuedOf("po-micasa"), [], "Backlog wakes nobody");
  await writes.setTask(db, { project: "micasa", key: created.key, status: "Ready", version: created.version }, A);
  assert.deepEqual(await queuedOf("po-micasa"), [{ status: "queued", task_key: created.key }]);

  await endRuns();
  const loose = (await writes.createTask(db, { project: "micasa", title: "Suelto", scope: "s", checks: ["c"], status: "Ready", work_type: "ops" }, A)) as { key: string };
  assert.deepEqual(await store.count("agentRuns", { status: "queued", taskKey: loose.key }), 1, "the loop wants Taller on it");
  await endRuns();
  await store.fix((uow) => uow.update("tasks", { key: loose.key }, { status: "Done" }));
});

test("I30-7 #1: Despertar ahora with no PO work answers idle and records no run; with PO work it goes through the runner", async () => {
  await deleteRuns();
  await unpause("zigzag");
  const idle = await wake("zigzag");
  assert.equal(idle.status, 200);
  assert.deepEqual(await idle.json(), { woke: false, reason: "idle", ticket: null, summary: "Sin trabajo para el PO: pídele algo." });
  assert.equal(await store.count("agentRuns"), 0);
  assert.equal(await store.count("heartbeatRuns", { agentId: (await store.get("agents", { slug: "po-zigzag" }))!.id }), 0);

  // micasa has Ready work owned by po-micasa. Cap 0: the runner queues it instead of spawning.
  await setRunner({ maxConcurrent: 0 });
  const busy = await wake("micasa");
  assert.equal(busy.status, 200);
  const out = (await busy.json()) as { reason: string; ticket: string | null };
  assert.notEqual(out.reason, "idle");
  assert.ok(out.ticket, "names the ticket it woke on");
  await setRunner({ maxConcurrent: 1 });
});

test("I30-8 #1: the sheet counts bot work, marks Jorge's own Ready tickets, and resolves config failures once the env is set", async () => {
  const mine = (await writes.createTask(
    db,
    { project: "zigzag", title: "Kickoff con el cliente", scope: "s", checks: ["c"], status: "Ready", owner_agent: "ceo", work_type: "ops" },
    A,
  )) as { key: string };
  const project = await store.projectId("zigzag");
  const agent = (await store.get("agents", { slug: "po-zigzag" }))!.id;
  process.env.PLANIA_TEST_SET_ENV = "yes";
  await store.fix(async (uow) => {
    const now = new Date();
    await uow.insert("agentRuns", { agentId: agent, projectId: project, role: "product-owner", status: "fail", summary: "fail: missing env PLANIA_TEST_SET_ENV", endedAt: now });
    await uow.insert("agentRuns", { agentId: agent, projectId: project, role: "product-owner", status: "fail", summary: "fail: missing env PLANIA_TEST_NOT_SET", endedAt: now });
  });
  const res = await app.request("/api/company/projects/zigzag", { headers: jorge() });
  assert.equal(res.status, 200);
  const sheet = (await res.json()) as { bot_work: number; next: { key: string; yours: boolean }[]; runs: { summary: string; resolved?: boolean }[] };
  assert.equal(sheet.bot_work, 0, "Jorge's own ticket is no bot's work");
  assert.deepEqual(sheet.next.find((n) => n.key === mine.key)?.yours, true);
  assert.equal(sheet.runs.find((r) => r.summary.endsWith("PLANIA_TEST_SET_ENV"))?.resolved, true);
  assert.equal(sheet.runs.find((r) => r.summary.endsWith("PLANIA_TEST_NOT_SET"))?.resolved, undefined);

  const micasa = (await (await app.request("/api/company/projects/micasa", { headers: jorge() })).json()) as { bot_work: number };
  assert.ok(micasa.bot_work >= 1, "po-micasa's Ready ticket counts");
  // PLA-I32-6: the per-project count the old Compañía read carried, computed the same way.
  const { botWorkBy } = await import("../src/api/company-extra.js");
  const work = await botWorkBy(db);
  assert.equal(work.get("zigzag") ?? 0, 0);
  assert.ok((work.get("micasa") ?? 0) >= 1);
  delete process.env.PLANIA_TEST_SET_ENV;
});

test("I30-8 #2: Jorge's own Ready tickets are a step in Solo tú", () => {
  const queue = buildQueue(
    { waits: [], reviews: [], initiatives: [], yours: [{ project: "mianovia", key: "MIA-I1-1", title: "Kickoff", since: "2026-11-01T00:00:00.000Z" }] },
    new Date("2026-11-08T00:00:00.000Z"),
  );
  assert.deepEqual(queue.map((q) => [q.kind, q.key, q.detail, q.age_days]), [["paso", "MIA-I1-1", "Te toca: ningún bot lo toma", 7]]);
  assert.deepEqual(buildBrief({ queue, finished: 0, previous: 0 }), ["Te toca: MIA-I1-1 Kickoff (Mianovia)."]);
});
