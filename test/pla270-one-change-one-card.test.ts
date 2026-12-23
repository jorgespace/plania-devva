// PLA-270 (guided test): one change, one card. An owner's «Hacerlo ya» request split by its PO into one step showed two
// delivery cards: the PO's closing line about the request (no photos, no PR) and the step's own. Accepting the request's
// card closed the request and left the step waiting for a second Aceptar. Now the step's card is the only one, on both
// Te toca screens, with its test counts, and its one Aceptar merges the step and closes the request. Both ways a PO
// splits a request are covered: a plan (`created`) and Ready tickets made by its own run. Throwaway DB; gh is a fake.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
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
const { orderSteps } = await import("../src/mcp/order-steps.js");
const { writeTx } = await import("../src/mcp/tx.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const HEAD = "e".repeat(40);
let n = 700;
let merges: string[][] = [];
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const get = async (path: string) => (await app.request(path, { headers: owner() })).json() as Promise<Json>;
const post = (path: string, body: unknown = {}) => app.request(path, { method: "POST", headers: owner(), body: JSON.stringify(body) });
const one = async (q: string, args: unknown[] = []) => (await raw.query(q, args)).rows[0] as Json;
const status = async (key: string) => (await one(`select status from tasks where key = $1`, [key])).status as string;
const thread = async () => (await one(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'micasa')`)).id as string;
const po = (session: string) => ({ actor: { agent: "po-micasa", session_id: session } });

// A «Hacerlo ya» request as Pedir leaves it (an ops ticket, origin owner), already In review after its PO closed it.
async function request(text: string): Promise<string> {
  const t = (await writes.createTask(db, { project: "micasa", title: text, scope: text, checks: ["c"], status: "Ready", work_type: "ops" } as never, { actor: { agent: "owner", session_id: "web" }, human: true } as never)) as Json;
  await raw.query(`update tasks set origin = 'owner' where key = $1`, [t.key]);
  return t.key as string;
}

// The step In review: its PR on a head with a passing result that counted tests, and Taller's delivery message.
async function deliver(key: string, title: string): Promise<void> {
  const num = ++n;
  const url = `https://github.com/example/micasa/pull/${num}`;
  await raw.query(`update tasks set status = 'In review', pr_url = $2, branch = $3, cambio = 'se_ve' where key = $1`, [key, url, `plania/b-${num}`]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [key]);
  await raw.query(
    `insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', 'pass', 'pnpm test', '{"pass":617,"fail":0}'::jsonb, $2, $3, '{"agent":"taller-micasa"}'::jsonb from tasks where key = $1`,
    [key, HEAD, `plania/b-${num}`],
  );
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, base_branch, changed_files) select project_id, 'example/micasa', $2, $3, 'pr', id, 'open', 'none', $4, $5, 'sandbox', 1 from tasks where key = $1`,
    [key, num, url, HEAD, `plania/b-${num}`],
  );
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.areas_touched', '{"agent":"taller-micasa"}'::jsonb, '{"files":["src/login/button.tsx"]}'::jsonb from tasks where key = $1`,
    [key],
  );
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, 'taller-micasa', 'taller', 'Listo para revisar.', $2::jsonb)`, [
    await thread(),
    JSON.stringify([{ kind: "ticket", ref: key, title }, { kind: "pr", ref: url, title: "PR" }]),
  ]);
}

// The PO's closing line on the request, In review with nothing of its own to show: what became the second card.
async function poClosing(key: string): Promise<void> {
  await raw.query(`update tasks set status = 'In review' where key = $1`, [key]);
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, 'po-micasa', 'product-owner', 'Botón verde (seguimiento, en revisión).', $2::jsonb)`, [
    await thread(),
    JSON.stringify([{ kind: "ticket", ref: key, title: "Botón verde (seguimiento, en revisión)" }]),
  ]);
}

const waiting = async (keys: string[]) => ((await get("/api/company")).decisions as Json[]).filter((d) => d.state === null && keys.includes(d.ref));
const screenCards = async (keys: string[]) => ((await get("/api/screen")).cards as Json[]).filter((c) => keys.includes(c.key));

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await app.request("/api/company", { headers: owner() }); // makes each project's thread
  releaseGh.run = async (args) => {
    const num = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    if (args[1] === "merge") {
      merges.push(args);
      return { ok: true, stdout: "", stderr: "" };
    }
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}`, mergeable: "MERGEABLE" }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
});

beforeEach(async () => {
  merges = [];
  await raw.query(`update projects set runs_paused = true, settings = (settings - 'auto_accept') || '{"velocidad":{"revision":"por_paso"}}'::jsonb`);
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
  await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
});

after(async () => {
  releaseGh.run = realGh;
  await closeDb?.();
  await raw?.end();
});

async function oneCardOneAccept(order: string, step: string): Promise<void> {
  const cards = await waiting([order, step]);
  assert.equal(cards.length, 1, JSON.stringify(cards.map((d) => [d.id, d.ref, d.kind])));
  assert.equal(cards[0]!.ref, step, "the step's card, not the request's");
  assert.deepEqual([cards[0]!.evidence?.pass, cards[0]!.evidence?.fail], [617, 0], "it carries the step's test counts");
  // The new screen reads the same decisions: one card, the step's, with its counts.
  // The project Panel does not list the request as delivered either: only the step waits on the owner.
  const company = (await get("/api/company")) as Json;
  const tablero = (company.projects as Json[]).find((x) => x.slug === "micasa")!.tablero as Json;
  const row = [...(tablero.loose as Json[]), ...(tablero.initiatives as Json[]).flatMap((i) => i.tickets ?? [])].find((x) => x.key === order);
  assert.notEqual(row?.etapa?.etapa, "te_toca", "the Panel does not call the request delivered");
  const screen = await screenCards([order, step]);
  assert.equal(screen.length, 1, JSON.stringify(screen.map((c) => [c.kind, c.key])));
  assert.equal(screen[0]!.key, step);
  assert.deepEqual(screen[0]!.tests, { pass: 617, fail: 0 });
  // One Aceptar: the step merges into the integration branch and the request closes.
  const res = await post(`/api/company/decisions/${cards[0]!.id}`, { action: "fusionar" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(merges.length, 1, "one merge");
  assert.equal(await status(step), "Merged");
  assert.equal(await status(order), "Done");
  const note = (await one(`select payload->>'text' as text from events where type = 'note' and task_key = $1 order by id desc limit 1`, [order])).text as string;
  assert.equal(note, "Sus pasos ya entraron: el pedido queda hecho.", "no ticket keys in the owner's words");
  assert.equal((await waiting([order, step])).length, 0, "nothing left to accept");
}

test("PLA-270: a request split by a plan into one step shows one card, the step's, and one Aceptar closes both", async () => {
  const order = await request("En la pantalla para entrar, pon el botón Entrar en verde oscuro");
  const step = ((await writes.createTask(db, { project: "micasa", title: "Pon el botón Entrar en verde oscuro", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, po("run-plan-270"))) as Json).key as string;
  const plan = { kind: "plan", title: "Botón verde", options: [], recommended_reason: null, combinable: [], order, understood: "El botón Entrar en verde oscuro", steps: [{ title: "Botón", done_when: "Se ve verde", work_type: "code" }], cost: {}, links: [], needs_approval: false, created: [step] };
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links, proposal) values ($1, 'po-micasa', 'product-owner', 'Plan', $2::jsonb, $3::jsonb)`, [
    await thread(),
    JSON.stringify([{ kind: "ticket", ref: order, title: "Botón verde" }]),
    JSON.stringify(plan),
  ]);
  await deliver(step, "Pon el botón Entrar en verde oscuro");
  await poClosing(order);
  await oneCardOneAccept(order, step);
});

test("PLA-270: a request whose PO run made the Taller ticket by hand shows one card too, and one Aceptar closes both", async () => {
  const order = await request("Cambia el texto del botón Entrar");
  const session = "run-hand-2702";
  await writes.setTask(db, { project: "micasa", key: order, note: "Entendí: cambiar el texto del botón" } as never, po(session) as never);
  const step = ((await writes.createTask(db, { project: "micasa", title: "Texto del botón Entrar", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, po(session))) as Json).key as string;
  await deliver(step, "Texto del botón Entrar");
  await poClosing(order);
  await oneCardOneAccept(order, step);
});

test("PLA-270: a request with no steps keeps its own card (a PO's own work is still the owner's to accept)", async () => {
  const order = await request("Escribe el aviso de privacidad");
  await poClosing(order);
  const cards = await waiting([order]);
  assert.equal(cards.length, 1);
  assert.ok(cards[0]!.actions.includes("aceptar"));
});

const taskRow = async (key: string) => (await sqlDb().query.tasks.findFirst({ where: (t, { eq }) => eq(t.key, key) }))!;
const micasa = async () => (await sqlDb().query.projects.findFirst({ where: (p, { eq }) => eq(p.slug, "micasa") }))!;

test("PLA-270 review: a session that wrote on two owner requests links its tickets to neither", async () => {
  const a = await request("Pedido A de dos a la vez");
  const b = await request("Pedido B de dos a la vez");
  const session = "run-two-requests-2703";
  await writes.setTask(db, { project: "micasa", key: a, note: "Veo el A" } as never, po(session) as never);
  await writes.setTask(db, { project: "micasa", key: b, note: "Veo el B" } as never, po(session) as never);
  await writes.createTask(db, { project: "micasa", title: "Algo de esa sesión", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, po(session));
  assert.deepEqual((await orderSteps(db, await taskRow(a))).map((t) => t.key), []);
  assert.deepEqual((await orderSteps(db, await taskRow(b))).map((t) => t.key), []);
});

test("PLA-270 review: a ticket the session made before it first wrote on the request is not its step", async () => {
  const session = "run-before-2704";
  const early = ((await writes.createTask(db, { project: "micasa", title: "Hecho antes", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, po(session))) as Json).key as string;
  const order = await request("Pedido visto después");
  await writes.setTask(db, { project: "micasa", key: order, note: "Ahora veo el pedido" } as never, po(session) as never);
  const later = ((await writes.createTask(db, { project: "micasa", title: "Hecho después", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, po(session))) as Json).key as string;
  assert.deepEqual((await orderSteps(db, await taskRow(order))).map((t) => t.key), [later]);
  assert.notEqual(early, later);
});

test("PLA-270 review: a request with a PR of its own never closes through its steps", async () => {
  const order = await request("Pedido con PR propio");
  const session = "run-own-pr-2705";
  await writes.setTask(db, { project: "micasa", key: order, note: "Lo hago y separo un paso" } as never, po(session) as never);
  const step = ((await writes.createTask(db, { project: "micasa", title: "Paso aparte", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, po(session))) as Json).key as string;
  await raw.query(`update tasks set status = 'In review', pr_url = 'https://github.com/example/micasa/pull/9999' where key = $1`, [order]);
  await raw.query(`update tasks set status = 'Merged' where key = $1`, [step]);
  const p = await micasa();
  const row = await taskRow(order);
  const closed = await writeTx(db, p, { actor: { agent: "plania", session_id: "system" }, system: true } as never, (tx, emit) => writes.closeOrderIfLanded(tx, emit, p as never, row as never));
  assert.equal(closed, false);
  assert.equal(await status(order), "In review");
});
