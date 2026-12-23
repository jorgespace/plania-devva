// PLA-I88-18: an order's plan carries the shape the PO chose (one ticket, steps added to an open initiative, or a new
// initiative); accepting it builds that shape, and the owner may change it first. An order of kind idea is an idea
// record, linked to what its plan became. Throwaway DB, server-rendered plan card, fake names only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { ensureMember } = await import("../src/runner/team.js");
const { propose } = await import("../src/mcp/proposals.js");
const { createTask } = await import("../src/mcp/writes.js");
const { ORDER_WORDS } = await import("../src/api/company-actions.js");

(globalThis as { React?: unknown }).React = React;
const pend = (await import(new URL("../ui/src/components/corriente/pendiente.tsx", import.meta.url).href)) as Record<string, any>;

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let po = "";
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const company = async (): Promise<Json> => (await (await app.request("/api/company", { headers: jorge() })).json()) as Json;
const post = (url: string, body: unknown = {}, method = "POST") => app.request(url, { method, headers: jorge(), body: JSON.stringify(body) });
const act = (id: string, body: unknown) => post(`/api/company/decisions/${encodeURIComponent(id)}`, body);
const PO = () => ({ actor: { agent: po, session_id: "s-po-workia" } });
const OWNER_CTX = { actor: { agent: "owner-test", session_id: "s-owner" }, human: true, tool: "test" };
const plan = (order: string, steps: number, extra: Json = {}) => ({
  project: "workia",
  kind: "plan" as const,
  title: "Renovaciones de contrato",
  order,
  understood: "avisar antes de que venza un contrato",
  steps: Array.from({ length: steps }, (_, i) => ({ title: `Paso ${i + 1}`, done_when: "se ve el aviso", work_type: "code" })),
  cost: { tickets: steps },
  ...extra,
});
const ask = async (text: string, body: Json = { now: false }) => ((await (await post("/api/company/projects/workia/ask", { text, ...body })).json()) as Json) as Json;
const task = async (key: string) => (await raw.query(`select t.key, t.kind, t.status, t.phase, t.promoted_to, t.title, p.key as parent from tasks t left join tasks p on p.id = t.parent_id where t.key = $1`, [key])).rows[0] as Json;
const blockers = async (key: string) => (await raw.query(`select b.key from task_blockers tb join tasks t on t.id = tb.task_id join tasks b on b.id = tb.blocker_id where t.key = $1`, [key])).rows.map((r) => r.key as string);
const row = async (out: Json) => (await company()).decisions.find((d: Json) => d.id === `m-${out.message.id}`) as Json;
const noop = () => undefined;
const fakeActs = { refresh: noop, decisions: { decide: noop, withActed: (d: Json[]) => d, busy: null, errors: {}, prefill: {}, setPrefill: noop }, busy: null };
const render = (d: Json) =>
  renderToStaticMarkup(React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(MemoryRouter, null, React.createElement(pend.Pendiente, { d, p: null, acts: fakeActs, links: { entrega: () => "/e", publicar: () => "/pub", project: () => "/p" } }))));
const approval = (on: boolean) => post("/api/company/projects/workia/options", { plan_approval: on }, "PUT");

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = false where slug = 'workia'`);
  await raw.query(`update runner_settings set max_concurrent = 0`);
  const p = (await raw.query(`select id, slug, title from projects where slug = 'workia'`)).rows[0] as { id: string; slug: string; title: string };
  await ensureMember(db, p, "product-owner", { reportsTo: "ceo", note: "test" });
  po = (await raw.query(`select slug from agents where project_id = $1 and role_template = 'product-owner'`, [p.id])).rows[0].slug;
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("PLA-I88-18: the order's scope points the PO at «Choose the shape» and asks for shape on the plan", () => {
  for (const lang of ["es", "en"] as const) {
    for (const approve of [true, false]) {
      const s = ORDER_WORDS[lang].scope("x", "Compañía", null, approve);
      assert.match(s, /Choose the shape/, `${lang} ${approve}`);
      assert.match(s, /shape/);
    }
  }
});

test("PLA-I88-18: without plan approval, shape ticket is one standalone ticket; extend joins an open initiative after its last phase; initiative makes one", async () => {
  assert.equal((await approval(false)).status, 200);
  // ticket
  const o1 = (await ask("Corrige el teléfono con espacios")).key as string;
  const r1 = (await propose(db, plan(o1, 1, { shape: "ticket" }), PO() as never)) as Json;
  assert.equal(r1.proposal.created.length, 1);
  const t1 = await task(r1.proposal.created[0]);
  assert.equal(t1.parent, null);
  assert.equal(t1.status, "Ready");
  await assert.rejects(propose(db, plan(o1, 2, { shape: "ticket" }), PO() as never), (e: Json) => e.code === "INVALID_FILTER" && e.detail?.field === "shape");

  // extend: an open initiative with two phases already
  const ini = (await createTask(db, { project: "workia", kind: "initiative", title: "Contratos", scope: "x" } as never, OWNER_CTX as never)) as Json;
  for (const phase of [1, 2]) await createTask(db, { project: "workia", title: `Fase ${phase}`, parent_key: ini.key, phase, work_type: "code", scope: "x", checks: ["x"] } as never, OWNER_CTX as never);
  const o2 = (await ask("Avisa cuando venza un contrato")).key as string;
  const r2 = (await propose(db, plan(o2, 2, { shape: "extend", parent: ini.key }), PO() as never)) as Json;
  assert.equal(r2.proposal.initiative, ini.key);
  const [a, b] = await Promise.all(r2.proposal.created.map((k: string) => task(k)));
  assert.deepEqual([a.parent, a.phase, b.parent, b.phase], [ini.key, 3, ini.key, 4]);
  assert.deepEqual(await blockers(b.key), [a.key], "the steps run in order");
  await assert.rejects(propose(db, plan(o2, 1, { shape: "extend" }), PO() as never), (e: Json) => e.code === "INVALID_FILTER" && e.detail?.field === "parent");
  await assert.rejects(propose(db, plan(o2, 1, { shape: "extend", parent: "PLA-NOPE" }), PO() as never), (e: Json) => e.code === "INITIATIVE_NOT_FOUND");

  // initiative
  const o3 = (await ask("Programa de referidos")).key as string;
  const r3 = (await propose(db, plan(o3, 3, { shape: "initiative" }), PO() as never)) as Json;
  const made = await task(r3.proposal.initiative);
  assert.equal(made.kind, "initiative");
  assert.equal(made.title, "Renovaciones de contrato");
  const steps = await Promise.all(r3.proposal.created.map((k: string) => task(k)));
  assert.deepEqual(steps.map((s) => [s.parent, s.phase]), [[made.key, 1], [made.key, 2], [made.key, 3]]);
  assert.match(r3.message.body, /Forma: una iniciativa nueva/);

  // A plan without a shape behaves as before: loose Ready tickets.
  const o4 = (await ask("Dos arreglos sueltos")).key as string;
  const r4 = (await propose(db, plan(o4, 2), PO() as never)) as Json;
  for (const k of r4.proposal.created) assert.equal((await task(k)).parent, null);
  assert.equal(r4.proposal.shape, undefined);
});

test("PLA-I88-18: with plan approval, the card shows the shape; accepting shape initiative creates the initiative and its steps under it", async () => {
  assert.equal((await approval(true)).status, 200);
  const order = (await ask("Que los clientes renueven solos")).key as string;
  const out = (await propose(db, plan(order, 2, { shape: "initiative" }), PO() as never)) as Json;
  assert.deepEqual(out.proposal.created, [], "nothing is made before Empezar");
  const d = await row(out);
  assert.equal(d.plan.shape.now, "initiative");
  assert.ok(d.plan.shape.open.some((i: Json) => i.title === "Contratos"), "the open initiatives to pick from");
  const html = render(d);
  for (const t of ["data-plan-shape=\"initiative\"", "Cómo queda", "Una iniciativa nueva", "Sumarlo a Contratos"]) assert.ok(html.includes(t), t);
  assert.ok(!html.includes("Un solo ticket"), "one ticket is offered only for a one-step plan");

  const go = await act(d.id, { action: "empezar" });
  assert.equal(go.status, 200, await go.clone().text());
  const res = ((await go.json()) as Json).state.result as Json;
  const ini = await task(res.initiative);
  assert.equal(ini.kind, "initiative");
  const steps = await Promise.all((res.created as string[]).map((k) => task(k)));
  assert.deepEqual(steps.map((s) => [s.parent, s.phase, s.status]), [[ini.key, 1, "Ready"], [ini.key, 2, "Ready"]]);
  const after = await row(out);
  assert.ok(!after || after.plan.shape.initiative === ini.key);
});

test("PLA-I88-18: the owner changes the shape before Empezar: a plan the PO made an initiative joins an open one instead", async () => {
  const ini = (await raw.query(`select key from tasks where kind = 'initiative' and title = 'Contratos'`)).rows[0].key as string;
  const order = (await ask("Recordatorio de renovación")).key as string;
  const count = async () => (await raw.query(`select count(*)::int as n from tasks where kind = 'initiative'`)).rows[0].n as number;
  const out = (await propose(db, plan(order, 1, { shape: "initiative" }), PO() as never)) as Json;
  const before = await count();
  const d = await row(out);
  assert.ok(render(d).includes("Un solo ticket"), "one step: one ticket is offered");
  const bad = await act(d.id, { action: "empezar", shape: "extend" });
  assert.equal(bad.status, 409, "extend without a parent is refused");
  const go = await act(d.id, { action: "empezar", shape: "extend", parent: ini });
  assert.equal(go.status, 200, await go.clone().text());
  const res = ((await go.json()) as Json).state.result as Json;
  assert.equal(res.initiative, ini);
  assert.equal((await task(res.created[0])).parent, ini);
  assert.equal(await count(), before, "no new initiative was made for this one");
});

test("PLA-I88-18: an order of kind idea is one idea record, linked to what its plan became", async () => {
  const before = (await raw.query(`select count(*)::int as n from tasks where kind = 'ticket'`)).rows[0].n as number;
  const made = await ask("Una portada tipo revista", { kind: "idea" });
  const idea = await task(made.key);
  assert.equal(idea.kind, "idea");
  assert.equal((await raw.query(`select count(*)::int as n from tasks where kind = 'ticket'`)).rows[0].n, before, "no order ticket beside it");
  const out = (await propose(db, plan(idea.key, 2, { shape: "initiative" }), PO() as never)) as Json;
  const go = await act((await row(out)).id, { action: "empezar" });
  assert.equal(go.status, 200, await go.clone().text());
  const res = ((await go.json()) as Json).state.result as Json;
  assert.equal((await task(idea.key)).promoted_to, res.initiative);
  assert.equal((await raw.query(`select count(*)::int as n from tasks where kind = 'idea' and title = 'Una portada tipo revista'`)).rows[0].n, 1);
});

test("PLA-I88-18: «idea: …» in the project thread is an idea record, not an order ticket", async () => {
  const th = (await raw.query(`select t.id from threads t join projects p on p.id = t.project_id where p.slug = 'workia' limit 1`)).rows[0]?.id as string;
  assert.ok(th, "the project has a thread");
  const r = await post(`/api/threads/${th}/messages`, { body: "idea: un tablero de referidos" });
  assert.equal(r.status, 201, await r.clone().text());
  const body = (await r.json()) as Json;
  assert.equal(body.created.kind, "idea");
  assert.equal((await task(body.created.key)).kind, "idea");
  const plain = (await (await post(`/api/threads/${th}/messages`, { body: "cambia el color del botón" })).json()) as Json;
  assert.equal(plain.created.kind, "ticket");
});
