// PLA-I36 phases 3-4: the wheel on the card and anyone at the machine can drive. Levers (PLA-I36-6), proposals as data
// (PLA-I36-7), one box with plan approval (PLA-I36-8), see it working (PLA-I36-9; stopping a live process is in
// test/runner.test.ts), evidence before accepting (PLA-I36-10), plain words and the owner's code (PLA-I36-11).
// Throwaway DB for the payload and the routes, server-rendered UI with fake data. Fake names and numbers only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TEST_BEARER, ownerCode, resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { ensureMember } = await import("../src/runner/team.js");
const { propose } = await import("../src/mcp/proposals.js");
const { loadReady, pickReady } = await import("../src/jobs/heartbeat.js");
const { desired } = await import("../src/runner/loop/model.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const { PROTOCOL_VERSION } = await import("../src/mcp/protocol.js");

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
// PLA-I62-9: the building is gone; the cards are La corriente's (components/corriente/pendiente.tsx, ahora.tsx).
const pend = await load("components/corriente/pendiente.tsx");
const stripUi = await load("components/corriente/strip.tsx");
const lib = await load("lib/v2.ts");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let po = "";
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const company = async (): Promise<Json> => (await (await app.request("/api/company", { headers: jorge() })).json()) as Json;
const card = async (slug = "workia") => (await company()).projects.find((p: Json) => p.slug === slug) as Json;
const post = (url: string, body: unknown = {}, method = "POST") => app.request(url, { method, headers: jorge(), body: JSON.stringify(body) });
const act = (id: string, body: unknown) => post(`/api/company/decisions/${encodeURIComponent(id)}`, body);
const PO = () => ({ actor: { agent: po, session_id: "s-po-workia" } });
const steps = async () => (await raw.query(`select key, status from tasks where scope like 'Paso del pedido%' order by key`)).rows as { key: string; status: string }[];

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = false where slug in ('workia', 'filmia')`);
  await raw.query(`update runner_settings set max_concurrent = 0`); // a wake queues; nothing is spawned
  const p = (await raw.query(`select id, slug, title from projects where slug = 'workia'`)).rows[0] as { id: string; slug: string; title: string };
  await ensureMember(db, p, "product-owner", { reportsTo: "ceo", note: "test" });
  po = (await raw.query(`select slug from agents where project_id = $1 and role_template = 'product-owner'`, [p.id])).rows[0].slug;
  // PLA-265: these tests cover a project with a goal; since PLA-258 one without a goal holds the PO («espera la meta»).
  await raw.query(`delete from goals where project_id = $1`, [p.id]);
  await raw.query(`insert into goals (project_id, title, status) values ($1, 'Portada lista', 'active')`, [p.id]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

// ---- PLA-I36-6

test("I36-6 #1: a message from the card creates the PO's ticket and shows its wake state", async () => {
  const res = await post("/api/company/projects/workia/ask", { text: "Agrega un botón de WhatsApp", kind: "cambio", now: false });
  assert.equal(res.status, 201, await res.clone().text());
  const out = (await res.json()) as Json;
  assert.equal(out.wake, "queued");
  assert.equal(out.woke, null);
  assert.equal(lib.askText(out), "Enviado · el PO lo toma en su turno");
  // PLA-265: without an active goal the same message says the PO waits for it (PLA-258), and nothing else changes.
  await raw.query(`update goals set status = 'done' where project_id = (select id from projects where slug = 'workia')`);
  try {
    const held = (await (await post("/api/company/projects/workia/ask", { text: "Pon el horario en la portada", kind: "cambio", now: false })).json()) as Json;
    assert.equal(held.hold, "no_goal");
    assert.equal(lib.askText(held), "Enviado · el PO espera la meta del proyecto: fíjala en su Panel y empieza");
    // The card lists only the first Ready tickets: this extra request must not change what the later tests read.
    await raw.query(`delete from tasks where key = $1`, [held.key]);
  } finally {
    await raw.query(`update goals set status = 'active' where project_id = (select id from projects where slug = 'workia')`);
  }
  const scope = (await raw.query(`select scope, origin, status from tasks where key = $1`, [out.key])).rows[0];
  assert.deepEqual([scope.origin, scope.status], ["owner", "Ready"]);
  assert.match(scope.scope, /\(un cambio\): "Agrega un botón de WhatsApp"/);
  const o = (await card()).orders.find((x: Json) => x.key === out.key);
  assert.deepEqual([o.stage, o.text], ["enviada", "Agrega un botón de WhatsApp"]);
});

test("I36-6 #2: Enviar ahora wakes the PO when it has Ready work; with none, /wake says why", async () => {
  const res = await post("/api/company/projects/workia/ask", { text: "Cambia el color del encabezado", kind: "cambio", now: true });
  const out = (await res.json()) as Json;
  assert.ok(out.woke, "a wake was tried");
  assert.notEqual(out.woke.reason, "idle", "the new ticket is Ready work");
  assert.equal(out.woke.ticket !== null, true);
  const idle = (await (await post("/api/company/projects/filmia/wake")).json()) as Json;
  assert.deepEqual([idle.woke, idle.reason], [false, "idle"]);
  assert.match(lib.askText({ wake: "off", woke: { woke: false, reason: "idle", ticket: null, summary: "" } }), /no tenía trabajo listo/);
});

test("I36-6 #3: picking another ticket as next changes Siguiente on the next read, and the runner picks it first", async () => {
  for (const t of ["Alfa", "Beta", "Gamma"]) await writes.createTask(db, { project: "workia", title: t, status: "Ready", work_type: "code", scope: "s", checks: ["c"] } as never, PO());
  const before = await card();
  assert.ok(before.ready.length >= 3);
  const target = before.ready.find((r: Json) => r.title === "Gamma");
  assert.notEqual(before.next.key, target.key);
  const res = await post("/api/company/projects/workia/next", { key: target.key });
  assert.equal(res.status, 200);
  const afterRead = await card();
  assert.equal(afterRead.next.key, target.key);
  const rows = (await loadReady(db)).filter((r) => r.project === "workia");
  const taller = { id: "x", slug: "taller-workia", role: "taller", capabilities: ["workia"], projectSlug: "workia" };
  assert.equal(pickReady(taller, rows)!.key, target.key);
  assert.equal((await post("/api/company/projects/workia/next", { key: "WRK-999" })).status, 404);
});

test("I36-6 #4: Pausar from the card pauses the project; it moves to En pausa", async () => {
  const html = renderCard({ ...(await card("filmia")) });
  assert.ok(html.includes('data-control="pausar"'));
  const sheet = await import("node:fs").then((fs) => fs.readFileSync(new URL("../ui/src/components/corriente/hojas.tsx", import.meta.url), "utf8"));
  // PLA-I2-10: the sheet's words moved to its wording module.
  const sheetWords = await import("node:fs").then((fs) => fs.readFileSync(new URL("../ui/src/lib/hojas-words.ts", import.meta.url), "utf8"));
  assert.ok(sheet.includes("api.setProjectPaused(p.slug, true)") && sheetWords.includes("Se detiene ahora"));
  assert.equal((await post("/api/company/projects/filmia/switch", { paused: true })).status, 200);
  const f = await card("filmia");
  assert.deepEqual([f.paused, f.light], [true, "paused"]);
});

// ---- PLA-I36-7

const choice = (patch: Json = {}) => ({
  project: "workia",
  kind: "choice" as const,
  title: "Tres caminos para la tienda",
  options: [
    { label: "Catálogo primero", effect: "se ve la tienda sin pagos", cost: { tickets: 3, days: 4, tokens: 900_000 }, recommended: true },
    { label: "Pagos primero", effect: "se cobra desde el día uno", cost: { tickets: 5, days: 7, delays: "el catálogo" } },
    { label: "Esperar al cliente", effect: "nada se mueve", cost: {} },
  ],
  recommended_reason: "deja probar algo esta semana",
  ...patch,
});

test("I36-7 #1, #2: a structured proposal shows each option's effect and cost, and stays after a later PO message", async () => {
  const out = (await propose(db, choice(), PO() as never)) as Json;
  assert.ok(out.message.id);
  const row = (await company()).decisions.find((d: Json) => d.id === `m-${out.message.id}`);
  assert.equal(row.kind, "proposal");
  assert.deepEqual(row.options[0], { n: 1, label: "Catálogo primero", recommended: true, effect: "se ve la tienda sin pagos", cost: "3 tickets · 4 días · ~900k tokens" });
  assert.equal(row.options[1].cost, "5 tickets · 7 días · retrasa el catálogo");
  assert.equal(row.recommended_reason, "deja probar algo esta semana");
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'workia')`)).rows[0].id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, at) values ($1, $2, 'product-owner', 'Sigo con lo demás mientras decides.', now() + interval '1 minute')`, [thread, po]);
  assert.ok((await company()).decisions.some((d: Json) => d.id === `m-${out.message.id}` && d.state === null), "still waits in Te toca");
  const html = renderTeToca([row]);
  assert.ok(html.includes("se ve la tienda sin pagos · 3 tickets · 4 días · ~900k tokens"));
  assert.ok(html.includes("Recomienda: deja probar algo esta semana"));
});

test("I36-7 #3: 1 + 2 shows and is accepted only when the proposal marks them combinable", async () => {
  const plain = (await propose(db, choice({ title: "Sin combinar" }), PO() as never)) as Json;
  const rowPlain = (await company()).decisions.find((d: Json) => d.id === `m-${plain.message.id}`);
  assert.deepEqual(rowPlain.combinable, []);
  assert.equal(renderTeToca([rowPlain]).includes('data-action="combo"'), false);
  const refused = await act(rowPlain.id, { action: "elegir", option: [1, 2] });
  assert.equal(refused.status, 400);
  assert.equal(((await refused.json()) as Json).error, "NOT_COMBINABLE");
  const combo = (await propose(db, choice({ title: "Combinables", combinable: [[1, 2]] }), PO() as never)) as Json;
  const rowCombo = (await company()).decisions.find((d: Json) => d.id === `m-${combo.message.id}`);
  assert.ok(renderTeToca([rowCombo]).includes("1 + 2"));
  const ok = await act(rowCombo.id, { action: "elegir", option: [1, 2] });
  assert.equal(ok.status, 200, await ok.clone().text());
});

test("I36-7 #5: the protocol is 2.21 and docs/bot-protocol.md describes propose", async () => {
  assert.equal(PROTOCOL_VERSION, "2.40");
  const { readFileSync } = await import("node:fs");
  const doc = readFileSync(new URL("../docs/bot-protocol.md", import.meta.url), "utf8");
  assert.ok(doc.includes("## Proposals (protocol 2.19)") && doc.includes('kind: "plan"') && doc.includes("combinable"));
  await assert.rejects(propose(db, { ...choice(), options: [{ label: "Una" }] } as never, PO() as never), /INVALID_FILTER/);
  await assert.rejects(propose(db, choice(), { actor: { agent: "asistente-x", session_id: "s" } } as never), /THREAD_FORBIDDEN/);
});

// ---- PLA-I36-8

const plan = (order: string, patch: Json = {}) => ({
  project: "workia",
  kind: "plan" as const,
  title: "Botón de WhatsApp",
  order,
  understood: "un botón fijo abajo que abre WhatsApp con el número de la tienda",
  steps: [
    { title: "Botón en la portada", done_when: "el botón abre WhatsApp en el teléfono" },
    { title: "Número en ajustes", done_when: "la tienda cambia el número sin código", work_type: "code" },
  ],
  cost: { tickets: 2, days: 2, tokens: 600_000 },
  ...patch,
});

test("I36-8 #1, #2: with plan approval on, the PO's plan shows in Te toca and nothing is Ready for Taller until Sí, empiecen", async () => {
  assert.equal((await post("/api/company/projects/workia/options", { plan_approval: true }, "PUT")).status, 200);
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Pon un botón de WhatsApp", kind: "cambio", now: false })).json()) as Json).key as string;
  const before = (await steps()).length;
  const out = (await propose(db, plan(order), PO() as never)) as Json;
  assert.equal(out.proposal.needs_approval, true);
  assert.equal((await steps()).length, before, "no ticket made yet");
  // PLA-260: the order is parked while the plan waits, so nothing wakes the PO on it again.
  assert.equal((await raw.query(`select status from tasks where key = $1`, [order])).rows[0].status, "Backlog");
  assert.ok(!desired(await loadLoopState(db, new Date())).some((w) => w.taskKey === order), "no run is wanted on the parked order");
  const row = (await company()).decisions.find((d: Json) => d.id === `m-${out.message.id}`);
  assert.equal(row.kind, "plan");
  assert.deepEqual(row.actions, ["empezar", "cambiar", "cancelar"]);
  assert.equal(row.plan.understood, "un botón fijo abajo que abre WhatsApp con el número de la tienda");
  assert.deepEqual(row.plan.steps.map((s: Json) => s.done_when), ["el botón abre WhatsApp en el teléfono", "la tienda cambia el número sin código"]);
  assert.equal(row.plan.cost, "2 tickets · 2 días · ~600k tokens");
  const o = (await card()).orders.find((x: Json) => x.key === order);
  assert.deepEqual([o.stage, o.plan.needs_approval, o.plan.approved], ["entendido", true, false]);
  const html = renderTeToca([row]);
  for (const t of ["Lo entendí:", "Hecho cuando: el botón abre WhatsApp en el teléfono", "Empezar", "Se crean sus pasos y Taller empieza.", "Cambiar algo", "Cancelar"]) assert.ok(html.includes(t), t);

  const go = await act(row.id, { action: "empezar" });
  assert.equal(go.status, 200, await go.clone().text());
  const made = (await steps()).slice(before);
  assert.equal(made.length, 2);
  assert.ok(made.every((s) => s.status === "Ready"));
  const after1 = (await card()).orders.find((x: Json) => x.key === order);
  assert.deepEqual([after1.stage, after1.plan.approved, after1.plan.steps], ["trabajando", true, 2]);
  assert.equal((await act(row.id, { action: "empezar" })).status, 409, "twice is refused");
  await raw.query(`update tasks set status = 'In review' where key = any($1)`, [made.map((s) => s.key)]);
  assert.equal((await card()).orders.find((x: Json) => x.key === order).stage, "pruebalo");
  await raw.query(`update tasks set status = 'Done' where key = any($1)`, [made.map((s) => s.key)]);
  assert.equal((await card()).orders.find((x: Json) => x.key === order).stage, "listo");
});

test("I36-8: Cambiar algo closes the order and hands its words back to the box", async () => {
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega un mapa de la tienda", now: false })).json()) as Json).key as string;
  const out = (await propose(db, plan(order, { title: "Mapa" }), PO() as never)) as Json;
  const res = await act(`m-${out.message.id}`, { action: "cambiar" });
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as Json).state.result.text, "Agrega un mapa de la tienda");
  assert.equal((await raw.query(`select status from tasks where key = $1`, [order])).rows[0].status, "Won't do");
});

test("PLA-I87-21: with plan approval on, an order sent with «Hacerlo ya» skips it: no approval line, and its plan's steps start at once", async () => {
  const { createPoTicket } = await import("../src/api/company-actions.js");
  const [poRow] = (await raw.query(`select * from agents where slug = $1`, [po])).rows;
  const agent = { ...poRow, slug: poRow.slug, id: poRow.id };
  const made = await createPoTicket(db, { slug: "workia" }, agent as never, "Pon el total arriba", "Compañía", null, true);
  const [o] = (await raw.query(`select scope from tasks where key = $1`, [made.key])).rows;
  assert.ok(!o.scope.includes("aprueba planes"), o.scope);
  assert.match(o.scope, /crea tickets Listos para Taller/);
  const before = (await steps()).length;
  const out = (await propose(db, plan(made.key, { title: "Total arriba" }), PO() as never)) as Json;
  assert.equal(out.proposal.needs_approval, false);
  assert.equal((await steps()).length, before + 2, "the steps were made at once");
  assert.notEqual((await raw.query(`select status from tasks where key = $1`, [made.key])).rows[0].status, "Backlog", "the order is not parked");
  // The same project, an order without «Hacerlo ya»: the plan still waits.
  const plain = await createPoTicket(db, { slug: "workia" }, agent as never, "Pon el total abajo", "Compañía", null, false);
  const [o2] = (await raw.query(`select scope from tasks where key = $1`, [plain.key])).rows;
  assert.ok(o2.scope.includes("aprueba planes"));
  const out2 = (await propose(db, plan(plain.key, { title: "Total abajo" }), PO() as never)) as Json;
  assert.equal(out2.proposal.needs_approval, true);
  // PLA-I87-22: the plan waiting for «Empezar» is a card in Te toca's «Antes de empezar», not a hidden count.
  const { screenRead } = await import("../src/screen/read.js");
  const pantalla = await load("lib/pantalla.ts");
  const cardOf = async () => (await screenRead(db)).cards.find((c: Json) => c.kind === "plan" && c.key === plain.key) as Json;
  const pc = await cardOf();
  assert.ok(pc, "the plan has its card");
  assert.equal(pantalla.placeOf(pc), "antes");
  const v = pantalla.planCard(pc);
  assert.deepEqual([v.start, v.no], ["Empezar", "Así no"]);
  assert.equal(v.understood, "Lo entendí: un botón fijo abajo que abre WhatsApp con el número de la tienda");
  assert.deepEqual(v.steps.map((x: Json) => x.doneWhen), ["Hecho cuando: el botón abre WhatsApp en el teléfono", "Hecho cuando: la tienda cambia el número sin código"]);
  assert.equal(pantalla.peekOf(pc).tag, "plan de 2 pasos");
  assert.equal(v.cost, "2 tickets · 2 días · ~600k tokens", "the cost keeps its separators");
  const before2 = (await steps()).length;
  assert.equal((await act(pc.id, { action: "empezar" })).status, 200);
  assert.equal((await steps()).length, before2 + 2, "Empezar made the steps");
  assert.equal(await cardOf(), undefined, "acted on: no card");
  // Out of the way of the tests below, which read the first Ready step and the working request.
  await raw.query(`update tasks set status = $3 where key = any($1) or key = any($2)`, [[...out.proposal.created, ...(await steps()).slice(before2).map((x) => x.key)], [made.key, plain.key], "Won't do"]);
});

test("I36-8 #3: with the switch off, the plan's tickets start at once and the plan is information", async () => {
  await post("/api/company/projects/workia/options", { plan_approval: false }, "PUT");
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega horarios", now: false })).json()) as Json).key as string;
  const before = (await steps()).length;
  const out = (await propose(db, plan(order, { title: "Horarios" }), PO() as never)) as Json;
  assert.equal(out.proposal.needs_approval, false);
  assert.equal((await steps()).length, before + 2);
  assert.equal((await company()).decisions.some((d: Json) => d.id === `m-${out.message.id}`), false, "no decision to make");
  const o = (await card()).orders.find((x: Json) => x.key === order);
  assert.deepEqual([o.plan.approved, o.stage], [true, "trabajando"]);
});

test("I36-8 #4: Cancelar closes the order and its tickets", async () => {
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega reseñas", now: false })).json()) as Json).key as string;
  const out = (await propose(db, plan(order, { title: "Reseñas" }), PO() as never)) as Json;
  const made = out.proposal.created as string[];
  assert.equal(made.length, 2);
  const res = await post(`/api/company/projects/workia/orders/${order}/cancel`);
  assert.equal(res.status, 200, await res.clone().text());
  const statuses = (await raw.query(`select key, status from tasks where key = any($1)`, [[order, ...made]])).rows.map((r) => r.status);
  assert.deepEqual(statuses, ["Won't do", "Won't do", "Won't do"]);
  assert.equal((await card()).orders.find((x: Json) => x.key === order).stage, "cancelada");
});

// ---- PLA-I36-9

test("I36-9 #1, #4: a live run shows bot, step, since and last action; a note reaches the ticket", async () => {
  const [step] = (await raw.query(`select key from tasks where scope like 'Paso del pedido%' and status = 'Ready' order by key limit 1`)).rows as { key: string }[];
  const order = (await card()).orders.find((o: Json) => o.plan?.approved && o.stage === "trabajando");
  const agentId = (await raw.query(`select id from agents where slug = 'taller'`)).rows[0]?.id ?? (await raw.query(`select id from agents where role_template = 'taller' limit 1`)).rows[0]?.id;
  const ins = await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, task_key, started_at, queued_at) select $1, id, 'taller', 'running', $2, now() - interval '12 minutes', now() - interval '12 minutes' from projects where slug = 'workia' returning id`,
    [agentId, step!.key],
  );
  const runId = ins.rows[0].id as string;
  await raw.query(`insert into events (project_id, task_key, type, actor, payload) select id, $2, 'result.added', jsonb_build_object('agent', 'taller', 'session_id', $1::text), '{}'::jsonb from projects where slug = 'workia'`, [`run-${runId.slice(0, 8)}`, step!.key]);
  const o = (await card()).orders.find((x: Json) => x.key === order.key);
  assert.ok(o.run, "the request shows its run");
  assert.deepEqual([o.run.role, o.run.status, o.run.ticket, o.run.last], ["taller", "running", step!.key, "registró pruebas"]);
  assert.ok(o.run.step.length > 0 && o.run.since);
  // PLA-I39: the run shows as its teammate's lit window and Detener lives in that teammate's side page.
  const note = await post(`/api/company/projects/workia/tasks/${step!.key}/note`, { text: "usa el verde de la marca" });
  assert.equal(note.status, 200);
  const ev = (await raw.query(`select payload->>'text' as text from events where task_key = $1 and type = 'note' order by id desc limit 1`, [step!.key])).rows[0];
  assert.equal(ev.text, "De Compañía: usa el verde de la marca");
  // Not live in this process: Detener says so, the project keeps running.
  const stop = await post(`/api/company/runs/${runId}/stop`);
  assert.equal(stop.status, 409);
  await raw.query(`update agent_runs set status = 'stopped', ended_at = now() where id = $1`, [runId]);
  const stopped = (await card()).orders.find((x: Json) => x.key === order.key);
  assert.equal(stopped.run.status, "stopped");
});

// ---- PLA-I36-10

test("I36-10 #1-#4: a delivery shows pass and fail counts, files and the preview; Aceptar holds while red; Pedir cambios sends it back", async () => {
  const t = (await writes.createTask(db, { project: "workia", title: "Galería de fotos", scope: "s", checks: ["c1"], owner_agent: po } as never, PO())) as Json;
  const url = "https://github.com/x/workia/pull/31";
  await raw.query(`update tasks set status = 'In review', pr_url = $2 where key = $1`, [t.key, url]);
  await raw.query(`insert into results (task_id, kind, verdict, cite, counts, actor) select id, 'test', 'fail', 'pnpm test', '{"pass": 40, "fail": 2}'::jsonb, '{"agent":"taller"}'::jsonb from tasks where key = $1`, [t.key]);
  await raw.query(`insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, changed_files) select project_id, 'x/workia', 31, $2, 'pr', id, 'open', 'success', 8 from tasks where key = $1`, [t.key, url]);
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'workia')`)).rows[0].id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links, at) values ($1, 'taller', 'taller', 'Listo para revisar.', $2::jsonb, now() + interval '5 minutes')`, [
    thread,
    JSON.stringify([
      { kind: "ticket", ref: t.key, title: "Galería de fotos" },
      { kind: "pr", ref: url, title: "PR" },
    ]),
  ]);
  const find = async () => (await company()).decisions.find((d: Json) => d.ref === t.key && (d.kind === "pr" || d.kind === "deliverable"));
  let d = await find();
  assert.deepEqual([d.evidence.pass, d.evidence.fail, d.files], [40, 2, 8]);
  assert.equal(d.hold, "Falta 1 check.");
  assert.equal(d.preview_url, null);
  let html = renderTeToca([d]);
  assert.ok(html.includes("Pruebas: 40 pasan · 2 fallan (pnpm test) · 8 archivos cambiados"), "PLA-I82-14: with what ran");
  const fusionar = (h: string) => /<button[^>]*data-action="fusionar"[^>]*>/.exec(h)![0];
  assert.ok(fusionar(html).includes(' disabled=""'), "Aceptar disabled");
  assert.ok(html.includes("Sin vista previa"));
  await raw.query(`update checks set done = true where task_id = (select id from tasks where key = $1)`, [t.key]);
  await raw.query(`insert into results (task_id, kind, verdict, cite, counts, actor) select id, 'test', 'pass', 'pnpm test', '{"pass": 42, "fail": 0}'::jsonb, '{"agent":"taller"}'::jsonb from tasks where key = $1`, [t.key]);
  await post("/api/company/projects/workia/options", { preview_url: "https://workia-preview.test" }, "PUT");
  // PLA-I82-14 (guided test 4): a later pass that counted nothing does not hide the passing run's counts.
  await raw.query(`insert into results (task_id, kind, verdict, cite, counts, actor) select id, 'verify', 'pass', 'revisión del commit', '{"pass": 0, "fail": 0}'::jsonb, '{"agent":"plania"}'::jsonb from tasks where key = $1`, [t.key]);
  d = await find();
  assert.deepEqual([d.evidence.pass, d.evidence.fail, d.evidence.cite], [42, 0, "pnpm test"]);
  assert.equal(d.hold, null);
  html = renderTeToca([d]);
  assert.ok(html.includes("Pruebas: 42 pasan · 0 fallan (pnpm test)"), "the card shows the latest passing run's counts, not 0 · 0");
  assert.equal(fusionar(html).includes(' disabled=""'), false, "Aceptar enabled when all pass");
  assert.ok(html.includes('href="https://workia-preview.test"') && html.includes("Ver la vista previa"));
  assert.equal((await post("/api/company/projects/workia/options", { preview_url: "javascript:alert(1)" }, "PUT")).status, 400);
  const back = await act(d.id, { action: "cambios", text: "la galería se corta en el teléfono" });
  assert.equal(back.status, 200, await back.clone().text());
  const row = (await raw.query(`select status from tasks where key = $1`, [t.key])).rows[0];
  assert.equal(row.status, "Ready");
  const note = (await raw.query(`select payload->>'text' as text from events where task_key = $1 and type = 'note' order by id desc limit 1`, [t.key])).rows[0];
  assert.match(note.text, /la galería se corta en el teléfono/);
});

// ---- PLA-14

test("PLA-14 #2, #3: a repo with no CI says so and Aceptar opens with a pass on the head; real CI pending or red still holds", async () => {
  const t = (await writes.createTask(db, { project: "workia", title: "Sin CI", scope: "s", checks: ["c1"], owner_agent: po } as never, PO())) as Json;
  const url = "https://github.com/x/workia/pull/32";
  const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const HEAD = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  await raw.query(`update tasks set status = 'In review', pr_url = $2 where key = $1`, [t.key, url]);
  await raw.query(`update checks set done = true where task_id = (select id from tasks where key = $1)`, [t.key]);
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, changed_files) select project_id, 'x/workia', 32, $2, 'pr', id, 'open', 'none', $3, 'jl/sin-ci', 3 from tasks where key = $1`,
    [t.key, url, HEAD],
  );
  const pass = (commit: string) =>
    raw.query(`insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', 'pass', 'pnpm test', '{"pass": 56, "fail": 0}'::jsonb, $2, 'jl/sin-ci', '{"agent":"taller"}'::jsonb from tasks where key = $1`, [t.key, commit]);
  await pass(OLD);
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'workia')`)).rows[0].id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links, at) values ($1, 'taller', 'taller', 'Listo para revisar.', $2::jsonb, now() + interval '10 minutes')`, [
    thread,
    JSON.stringify([
      { kind: "ticket", ref: t.key, title: "Sin CI" },
      { kind: "pr", ref: url, title: "PR" },
    ]),
  ]);
  const find = async () => (await company()).decisions.find((d: Json) => d.ref === t.key && (d.kind === "pr" || d.kind === "deliverable"));
  const button = (h: string) => /<button[^>]*data-action="(?:fusionar|aceptar)"[^>]*>/.exec(h)![0];
  // A pass on an older commit is stale for the head: still held, and the reason names the missing CI.
  let d = await find();
  assert.deepEqual(d.checks, { open: 0, ci: "none" });
  assert.match(d.hold, /no tiene CI/);
  let html = renderTeToca([d]);
  assert.ok(html.includes("repo sin CI") && !html.includes("pruebas corriendo") && !html.includes("siguen corriendo"));
  assert.ok(button(html).includes(' disabled=""'));
  // Held only by the stale pass: the card offers asking the ticket's owner to run the checks again.
  assert.ok(d.actions.includes("verificar"));
  assert.match(html, /data-action="verificar"[^>]*>Que (el )?PO vuelva a probar/);
  // PLA-I60: its owner (the PO here) busy with another run no longer refuses: the check is a work item of its own.
  await raw.query(`update agent_runs set status = 'running' where id = (select id from agent_runs order by queued_at desc limit 1)`);
  const asked = await act(d.id, { action: "verificar" });
  assert.equal(asked.status, 200, await asked.clone().text());
  await raw.query(`update agent_runs set status = 'ok', ended_at = now() where status = 'running' and agent_id = (select id from agents where slug = $1)`, [po]);
  const run = (await raw.query(`select status, task_key from agent_runs where task_key = $1 order by queued_at desc limit 1`, [t.key])).rows[0];
  assert.deepEqual(run, { status: "queued", task_key: t.key }, "the owner wakes on that ticket");
  const note = (await raw.query(`select payload->>'text' as text from events where task_key = $1 and type = 'note' order by id desc limit 1`, [t.key])).rows[0];
  assert.match(note.text, /volver a correr las pruebas en el último commit \(2222222\)/);
  assert.equal((await raw.query(`select status from tasks where key = $1`, [t.key])).rows[0].status, "In review", "the delivery stays as it is");
  // While that run is queued the card says so (no button, Aceptar still held); asking twice queues nothing more.
  d = await find();
  assert.equal(d.verify.state, "queued");
  assert.match(d.hold, /va a correr las pruebas en el último commit/);
  assert.equal(d.actions.includes("verificar"), false);
  html = renderTeToca([d]);
  assert.ok(html.includes('role="status"') && button(html).includes(' disabled=""'));
  await raw.query(`update agent_runs set status = 'running', started_at = now() where task_key = $1`, [t.key]);
  assert.match((await find()).hold, /está corriendo las pruebas/);
  await raw.query(`update agent_runs set status = 'skipped', ended_at = now() where task_key = $1`, [t.key]);
  // A pass on the current head opens Aceptar.
  await pass(HEAD);
  d = await find();
  assert.equal(d.hold, null);
  html = renderTeToca([d]);
  assert.equal(button(html).includes(' disabled=""'), false, "Aceptar enabled with a fresh pass and no CI");
  // Real CI keeps today's behaviour, even with that fresh pass.
  await raw.query(`update pull_requests set ci_state = 'pending' where url = $1`, [url]);
  d = await find();
  assert.equal(d.hold, "Las pruebas siguen corriendo.");
  assert.ok(button(renderTeToca([d])).includes(' disabled=""'));
  await raw.query(`update pull_requests set ci_state = 'failure' where url = $1`, [url]);
  d = await find();
  assert.equal(d.hold, "Las pruebas fallan.");
  assert.ok(button(renderTeToca([d])).includes(' disabled=""'));
});

test("one card per delivery: a ticket said ready three times shows once, the newest; once acted the older ones stay out", async () => {
  const t = (await writes.createTask(db, { project: "workia", title: "Tres veces lista", scope: "s", checks: ["c1"], owner_agent: po } as never, PO())) as Json;
  const url = "https://github.com/x/workia/pull/41";
  await raw.query(`update tasks set status = 'In review', pr_url = $2 where key = $1`, [t.key, url]);
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'workia')`)).rows[0].id;
  const links = JSON.stringify([
    { kind: "ticket", ref: t.key, title: "Tres veces lista" },
    { kind: "pr", ref: url, title: "PR" },
  ]);
  const ids: string[] = [];
  for (const [i, body] of ["Lista.", "Evidencia registrada.", "Lista para revisar."].entries()) {
    const r = await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links, at) values ($1, 'taller', 'taller', $2, $3::jsonb, now() + ($4 || ' minutes')::interval) returning id`, [thread, body, links, String(20 + i)]);
    ids.push(r.rows[0].id);
  }
  const cards = async () => (await company()).decisions.filter((d: Json) => d.ref === t.key);
  let mine = await cards();
  assert.equal(mine.length, 1);
  assert.equal(mine[0].id, `m-${ids[2]}`, "the newest message is the card");
  // Accepted on the newest: the older two do not come back with Aceptar.
  await raw.query(`update thread_messages set action_state = $2::jsonb where id = $1`, [ids[2], JSON.stringify({ action: "aceptar", at: new Date().toISOString(), result: { merged: true } })]);
  mine = await cards();
  assert.deepEqual(mine.map((d: Json) => [d.id, d.actions]), [[`m-${ids[2]}`, []]]);
});

// ---- PLA-I36-11

test("PLA-24: publishing asks no owner's code, even with none enrolled; a Bearer is still refused", async () => {
  await useOwnerCode(false);
  for (const body of [{}, { code: "000000" }]) {
    const res = await app.request("/api/projects/zigzag/release/ship", { method: "POST", headers: jorge(), body: JSON.stringify(body) });
    const err = String(((await res.json()) as Json).error ?? "");
    assert.equal(err.startsWith("OWNER_CODE"), false, err);
  }
  const bearer = await app.request("/api/projects/zigzag/release/ship", { method: "POST", headers: { ...jorge(), Authorization: `Bearer ${TEST_BEARER}` }, body: "{}" });
  assert.equal(bearer.status, 403);
  assert.equal(((await bearer.json()) as Json).error, "HUMAN_ONLY");
  await useOwnerCode(true);
});

test("I36-11 #3: deleting a project without a valid code is refused, and a code is spent once; PLA-21: no limit to raise", async () => {
  assert.equal((await post("/api/company/budgets", { scope: "project", project: "workia", weekly_limit: 9_000_000 }, "PUT")).status, 404);
  const del = await post("/api/company/projects/filmia", {}, "DELETE");
  assert.equal(del.status, 403);
  assert.equal((await raw.query(`select count(*)::int as n from projects where slug = 'filmia'`)).rows[0].n, 1);
  const code = await ownerCode();
  // PLA-314: the delete removes the project's copies folder; here that is the test's scratch root, never the Mac's.
  const { deleteProjectDeps } = await import("../src/runner/delete-project.js");
  const scratch = mkdtempSync(path.join(tmpdir(), "i36-delete-"));
  Object.assign(deleteProjectDeps, { worktreeRoot: scratch, stop: async () => 0, git: async () => ({ code: 0, stdout: "", stderr: "" }) });
  let ok: Response;
  try {
    ok = await post("/api/company/projects/filmia", { code }, "DELETE");
  } finally {
    for (const k of Object.keys(deleteProjectDeps)) delete (deleteProjectDeps as Record<string, unknown>)[k];
    rmSync(scratch, { recursive: true, force: true });
  }
  assert.equal(ok.status, 200);
  assert.equal((await raw.query(`select count(*)::int as n from projects where slug = 'filmia'`)).rows[0].n, 0);
  await raw.query(`insert into projects (slug, title, key_prefix) values ('filmiados', 'Filmia dos', 'FMD')`);
  assert.equal((await post("/api/company/projects/filmiados", { code }, "DELETE")).status, 403, "a code is spent once");
});

test("I36-11 #4: asking, approving a plan, stopping a run and accepting into the test copy need no code", async () => {
  const { readFileSync } = await import("node:fs");
  const company = readFileSync(new URL("../src/api/company.ts", import.meta.url), "utf8");
  const gated = [...company.matchAll(/checkOwnerCode\(/g)].length;
  assert.equal(gated, 1, "only delete project (PLA-21 removed the limits)");
  // Exercised above without a code: ask (I36-6), Sí, empiecen (I36-8), stop (I36-9), Pedir cambios (I36-10).
  const r = await post("/api/company/projects/workia/ask", { text: "Otra cosa pequeña", now: false });
  assert.equal(r.status, 201);
});

// ---- the screen (UI, fake data)

const noop = () => {};
const fakeActs = { refresh: noop, decisions: { decide: noop, withActed: (d: Json[]) => d, busy: null, errors: {}, prefill: {}, setPrefill: noop }, busy: null, stopRun: noop, resumeRun: noop, start: noop, plan: noop, autoAccept: noop, autoInvisible: noop, resend: noop, closeRequest: noop, cancelOrder: noop, pickNext: noop, note: noop, resume: noop, pause: noop };
const links = { entrega: () => "/e", tetoca: () => "/t", paso: () => "/p", tablero: "/tb", equipo: "/eq", miembro: () => "/m", publicar: "/pub", pausar: "/pausar", pagina: "/pg", hash: () => "/h" };
// PLA-I64-7: the project's bar carries Pausar (Ahora is retired); Te toca's cards are La corriente's.
function renderCard(p: Json) {
  return renderToStaticMarkup(React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(MemoryRouter, null, React.createElement(stripUi.ProjectBar, { slug: p.slug, title: p.title, lanes: [], tab: "todo", href: () => "/t", projectHref: () => "/p", back: "/c", pedirTo: "/pedir", paused: !!p.paused, pauseHref: "/pausar" }))));
}
function renderTeToca(decisions: Json[]) {
  return renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(MemoryRouter, null, ...decisions.map((d) => React.createElement(pend.Pendiente, { key: d.id, d, p: null, acts: fakeActs, links: { entrega: () => "/e", publicar: () => "/pub", project: () => "/p" } })))),
  );
}




// ---- PLA-I36-12

test("I36-12 #1-#3: a plan whose tickets the PO moved under an initiative still shows their progress, its run and its stages; Cancelar closes them", async () => {
  await post("/api/company/projects/workia/options", { plan_approval: false }, "PUT");
  await writes.createTask(db, { project: "workia", kind: "initiative", key: "WRK-I9", title: "Tienda", scope: "s" } as never, PO());
  const moveAll = async (keys: string[]) => {
    const now: string[] = [];
    for (const k of keys) {
      const [t] = (await raw.query(`select version from tasks where key = $1`, [k])).rows;
      const out = (await writes.setTask(db, { project: "workia", key: k, version: t.version, parent_key: "WRK-I9" } as never, PO())) as Json;
      now.push(out.key as string);
    }
    return now;
  };
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega un carrito", now: false })).json()) as Json).key as string;
  const out = (await propose(db, plan(order, { title: "Carrito" }), PO() as never)) as Json;
  const moved = await moveAll(out.proposal.created as string[]);
  assert.ok(moved.every((k) => k.startsWith("WRK-I9-")), moved.join(","));
  await raw.query(`update tasks set status = 'Done' where key = $1`, [moved[0]]);
  let o = (await card()).orders.find((x: Json) => x.key === order);
  assert.deepEqual([o.plan.steps, o.plan.done, o.stage], [2, 1, "trabajando"]);
  // A run on a moved step shows on the request.
  const agentId = (await raw.query(`select id from agents where slug = $1`, [po])).rows[0].id;
  const run = await raw.query(`insert into agent_runs (agent_id, project_id, role, status, task_key, started_at, queued_at) select $1, id, 'taller', 'running', $2, now(), now() from projects where slug = 'workia' returning id`, [agentId, moved[1]]);
  o = (await card()).orders.find((x: Json) => x.key === order);
  assert.equal(o.run?.ticket, moved[1]);
  await raw.query(`delete from agent_runs where id = $1`, [run.rows[0].id]);
  await raw.query(`update tasks set status = 'In review' where key = $1`, [moved[1]]);
  assert.equal((await card()).orders.find((x: Json) => x.key === order).stage, "pruebalo");
  await raw.query(`update tasks set status = 'Done' where key = $1`, [moved[1]]);
  assert.equal((await card()).orders.find((x: Json) => x.key === order).stage, "listo");

  const other = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega cupones", now: false })).json()) as Json).key as string;
  const second = (await propose(db, plan(other, { title: "Cupones" }), PO() as never)) as Json;
  const moved2 = await moveAll(second.proposal.created as string[]);
  assert.equal((await post(`/api/company/projects/workia/orders/${other}/cancel`)).status, 200);
  const statuses = (await raw.query(`select status from tasks where key = any($1)`, [moved2])).rows.map((r) => r.status);
  assert.deepEqual(statuses, ["Won't do", "Won't do"]);
});

// ---- PLA-27 (last, so its orders do not push earlier ones out of the five shown)

// PLA-270 (guided test) replaced PLA-27's «accept the order like any delivery»: accepting the order closed it while its
// steps still waited, so one change cost two acceptances. The order's message offers nothing while a step is open, and
// the order closes by itself when its last step lands.
test("PLA-27, PLA-270: a plan that needed no approval leaves its order no card of its own; the order closes when its steps land", async () => {
  await post("/api/company/projects/workia/options", { plan_approval: false }, "PUT");
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega contacto por WhatsApp", now: false })).json()) as Json).key as string;
  const out = (await propose(db, plan(order, { title: "Contacto" }), PO() as never)) as Json;
  assert.equal(out.proposal.needs_approval, false);
  assert.ok(out.proposal.created.length > 0);
  await raw.query(`update tasks set status = 'In review' where key = $1`, [order]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [order]);
  const id = `m-${out.message.id}`;
  assert.equal((await company()).decisions.find((x: Json) => x.id === id && x.state === null), undefined, "no card while its steps are open");
  const sys = { actor: { agent: "plania", session_id: "system" }, system: true };
  for (const key of out.proposal.created as string[]) await writes.setTask(db, { project: "workia", key, status: "Merged" } as never, sys as never);
  assert.equal((await raw.query(`select status from tasks where key = $1`, [order])).rows[0].status, "Done");
});

test("PLA-27: a plan that waits for approval still refuses aceptar and takes Sí, empiecen", async () => {
  await post("/api/company/projects/workia/options", { plan_approval: true }, "PUT");
  const order = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega exportar a Excel", now: false })).json()) as Json).key as string;
  const out = (await propose(db, plan(order, { title: "Excel" }), PO() as never)) as Json;
  assert.equal(out.proposal.needs_approval, true);
  const id = `m-${out.message.id}`;
  const refused = await act(id, { action: "aceptar" });
  assert.deepEqual([refused.status, ((await refused.json()) as Json).error], [400, "INVALID_ACTION"]);
  assert.equal((await act(id, { action: "empezar" })).status, 200);
  await post("/api/company/projects/workia/options", { plan_approval: false }, "PUT");
  const page = (await import("node:fs")).readFileSync(new URL("../ui/src/lib/acts-words.ts", import.meta.url), "utf8");
  assert.ok(page.includes('INVALID_ACTION: "Eso no se puede hacer aquí.'), "the screen says it in words");
});
