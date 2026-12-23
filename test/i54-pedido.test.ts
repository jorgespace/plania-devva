// PLA-I54-3: the «Pedido» tab's routes. The detail (trail and the idea's ficha), answering the PO's question in place,
// a note on the idea, Guardar / Restaurar and Descartar, all cookie-only. Throwaway DB, fake values only.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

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
const questionsMod = await import("../src/mcp/questions.js");
const docsMod = await import("../src/mcp/docs.js");
const pedido = await import("../src/api/company-pedido.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = (url: string, body: Json = {}) => app.request(url, { method: "POST", headers: jorge(), body: JSON.stringify(body) });
const get = async (url: string) => {
  const res = await app.request(url, { headers: jorge() });
  return { status: res.status, body: (await res.json()) as Json };
};
const card = async (): Promise<Json> => ((await get("/api/company")).body.projects as Json[]).find((p) => p.slug === "micasa")!;
const id = async (table: string, slug: string) => (await raw.query(`select id from ${table} where slug = $1`, [slug])).rows[0].id as string;
const versionOf = async (key: string) => (await raw.query(`select version from tasks where key = $1`, [key])).rows[0].version as number;
const PO = { actor: { agent: "po-micasa", session_id: "run-0000abcd" } };
const forma = async (text: string) => {
  const res = await post("/api/company/projects/micasa/ask", { text, mode: "forma" });
  assert.equal(res.status, 201, await res.clone().text());
  return ((await res.json()) as Json).key as string;
};
const detail = async (key: string) => {
  const r = await get(`/api/company/projects/micasa/pedidos/${key}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`insert into goals (project_id, title) values ($1, 'Lanzar la beta')`, [await id("projects", "micasa")]);
});
beforeEach(async () => {
  await raw.query(`delete from agent_runs`);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("I54-3 #1: the detail carries the owner's words, the trail (events, docs, questions) and the idea's ficha", async () => {
  const key = await forma("Compartir la ficha por enlace\nSin crear cuenta.");
  await writes.setTask(db, { project: "micasa", key, note: "Entendí: un enlace de solo lectura." } as never, PO);
  await docsMod.attachDoc(db, { project: "micasa", key, title: "Idea", markdown: "## Problem\nLa novia no ve su ficha.\n## Who it is for\nNovias\n## Why now\nLlaman mucho\n## Tamaño\nMediano: tres tickets.\n## Riesgos\nQue el enlace se reenvíe." }, PO);
  await writes.setTask(db, { project: "micasa", key, stage: "research", version: await versionOf(key) } as never, PO);
  await docsMod.attachDoc(db, { project: "micasa", key, title: "Research", markdown: "## What we learned\nx\n## Options\ny\n## Recommendation\nEnlace que vence a los 7 días." }, PO);
  const d = await detail(key);
  assert.deepEqual([d.key, d.mode, d.stop, d.status, d.text], [key, "forma", "investigacion", "Open", "Compartir la ficha por enlace\nSin crear cuenta."]);
  assert.deepEqual(
    d.trail.map((e: Json) => [e.who, e.kind]),
    [["owner", "pedido"], ["product-owner", "entendi"], ["product-owner", "doc"], ["product-owner", "etapa"], ["product-owner", "doc"]],
  );
  assert.equal(d.trail[3].text, "La pasó a Investigación.");
  assert.equal(d.trail[2].doc.title, "Idea");
  assert.deepEqual(d.ficha, { problema: "La novia no ve su ficha.", tamano: "Mediano: tres tickets.", solucion: "Enlace que vence a los 7 días.", riesgos: "Que el enlace se reenvíe.", fuera: null });
  assert.deepEqual(d.pictures, [], "F5 fills the pictures");
  // Not an owner's idea, another project, no cookie: refused.
  const po = (await writes.createTask(db, { project: "micasa", kind: "idea", title: "Del PO" } as never, PO)) as Json;
  assert.equal((await get(`/api/company/projects/micasa/pedidos/${po.key}`)).status, 404);
  assert.equal((await get(`/api/company/projects/zigzag/pedidos/${key}`)).status, 404);
  assert.equal((await app.request(`/api/company/projects/micasa/pedidos/${key}`)).status, 401);
  assert.equal((await app.request(`/api/company/projects/micasa/pedidos/${key}`, { headers: { Authorization: "Bearer test-token" } })).status, 403);
  // The ficha's headings: the Spanish one first, the stage docs' own after it.
  assert.deepEqual(pedido.fichaOf([{ markdown: "## Solución\nA\n## Approach\nB" }]).solucion, "A");
  assert.equal(pedido.section("# T\n## Fuera\n\n## Riesgos\nr", "Fuera"), null, "an empty heading is Pendiente");
});

test("I54-3 #2: answering the PO's question in place clears «Te espera» and wakes the PO that asked", async () => {
  const key = await forma("Que el registro pida menos datos");
  await raw.query(`delete from agent_runs`);
  // PLA-I85-1: the PO's run that asked (session run-0000abcd), ended: the loop reads that the PO had its turn on the
  // idea's stage, so only the answer wants it again.
  await raw.query(
    `insert into agent_runs (id, agent_id, project_id, task_key, work_key, role, status, trigger, started_at, ended_at)
     values ('0000abcd-0000-4000-8000-000000000054', (select id from agents where slug = 'po-micasa'), (select id from projects where slug = 'micasa'), $1, 'task:' || $1, 'product-owner', 'ok', 'event', now(), now())`,
    [key],
  );
  await questionsMod.ask(db, { project: "micasa", key, question: "¿Quitamos el segundo teléfono?", options: ["Quitarlo", "Opcional"] }, PO);
  let d = await detail(key);
  assert.equal(d.state, "espera");
  assert.deepEqual([d.question.text, d.question_options], ["¿Quitamos el segundo teléfono?", ["Quitarlo", "Opcional"]]);
  assert.equal((await card()).pedidos.find((x: Json) => x.key === key).state, "espera");
  const res = await post(`/api/projects/micasa/questions/${d.question.id}/answer`, { answer: "Opcional" });
  assert.equal(res.status, 200, await res.clone().text());
  d = await detail(key);
  assert.notEqual(d.state, "espera");
  assert.equal(d.question, null);
  assert.deepEqual(d.trail.slice(-2).map((e: Json) => [e.who, e.kind, e.text]), [["product-owner", "pregunta", "Preguntó: ¿Quitamos el segundo teléfono?"], ["owner", "respuesta", "Opcional"]]);
  assert.notEqual((await card()).pedidos.find((x: Json) => x.key === key).state, "espera");
  const woke = (await raw.query(`select r.summary from agent_runs r join agents a on a.id = r.agent_id where a.slug = 'po-micasa' and r.task_key = $1 and r.status = 'queued'`, [key])).rows;
  assert.equal(woke.length, 1);
  assert.match(woke[0].summary, /question answered/);
});

test("I54-3 #3: a note is stored on the idea and shows in the trail", async () => {
  const key = await forma("Recordatorio por WhatsApp");
  const res = await post(`/api/company/projects/micasa/tasks/${key}/note`, { text: "A las 6 de la tarde, no antes." });
  assert.equal(res.status, 200);
  const notes = (await raw.query(`select payload from events where task_key = $1 and type = 'note'`, [key])).rows;
  assert.equal(notes.length, 1);
  const d = await detail(key);
  const lastItem = d.trail.at(-1)!;
  assert.deepEqual([lastItem.who, lastItem.kind, lastItem.text], ["owner", "nota", "A las 6 de la tarde, no antes."]);
});

test("I54-3 #4: Guardar takes it off the tube to Guardadas and Restaurar brings it back; Descartar closes it with its reason", async () => {
  const key = await forma("Usar el panel sin conexión");
  const other = await forma("Exportar a PDF");
  const g = await post(`/api/company/projects/micasa/pedidos/${key}/guardar`);
  assert.deepEqual([g.status, ((await g.json()) as Json).guardada], [200, true]);
  let mine = ((await card()).pedidos as Json[]).filter((x) => x.key === key || x.key === other);
  assert.deepEqual(mine.map((x) => [x.key, x.guardada]), [[key, true], [other, false]]);
  assert.equal((await post(`/api/company/projects/micasa/pedidos/${key}/guardar`)).status, 409, "already saved");
  assert.equal((await detail(key)).trail.at(-1).kind, "guardada");
  const r = await post(`/api/company/projects/micasa/pedidos/${key}/restaurar`);
  assert.deepEqual([r.status, ((await r.json()) as Json).guardada], [200, false]);
  mine = ((await card()).pedidos as Json[]).filter((x) => x.key === key);
  assert.equal(mine[0]!.guardada, false);
  assert.equal((await post(`/api/company/projects/micasa/pedidos/${key}/restaurar`)).status, 409, "not on the shelf");
  // Descartar: Won't do with the reason as its note; it leaves the payload; nothing more can be done to it.
  const x = await post(`/api/company/projects/micasa/pedidos/${other}/descartar`, { reason: "Ya no hace falta" });
  assert.equal(x.status, 200, await x.clone().text());
  const t = (await raw.query(`select status from tasks where key = $1`, [other])).rows[0];
  assert.equal(t.status, "Won't do");
  const note = (await raw.query(`select payload->>'text' as text from events where task_key = $1 and type = 'note' order by id desc limit 1`, [other])).rows[0].text;
  assert.equal(note, "Descartada por el dueño desde Compañía: Ya no hace falta");
  assert.equal(((await card()).pedidos as Json[]).some((p) => p.key === other), false);
  assert.equal((await post(`/api/company/projects/micasa/pedidos/${other}/guardar`)).status, 409);
  // PLA-I88-7: discarding it again says it is discarded and writes nothing.
  const notes = async () => Number((await raw.query(`select count(*) from events where task_key = $1 and type in ('note', 'task.status')`, [other])).rows[0].count);
  const before = await notes();
  const again = await post(`/api/company/projects/micasa/pedidos/${other}/descartar`, { reason: "otra vez" });
  assert.deepEqual([again.status, ((await again.json()) as Json).status, await notes()], [200, "Won't do", before]);
  assert.deepEqual([(await detail(other)).trail.at(-1).kind, (await detail(other)).trail.at(-1).text], ["descartada", "La descartaste: Ya no hace falta"]);
  assert.equal((await post(`/api/company/projects/micasa/pedidos/MIC-IDEA999/guardar`)).status, 404);
});

test("PLA-I88-1: Descartar closes an idea an agent made; a promoted idea is refused in plain words; Guardar stays the owner's", async () => {
  const mk = async (title: string) => ((await writes.createTask(db, { project: "micasa", kind: "idea", title } as never, PO)) as Json).key as string;
  const agentIdea = await mk("Idea del PO sin origen");
  assert.equal((await raw.query(`select origin from tasks where key = $1`, [agentIdea])).rows[0].origin, null);
  const x = await post(`/api/company/projects/micasa/pedidos/${agentIdea}/descartar`, { reason: "No va" });
  assert.equal(x.status, 200, await x.clone().text());
  assert.equal((await raw.query(`select status from tasks where key = $1`, [agentIdea])).rows[0].status, "Won't do");
  const note = (await raw.query(`select payload->>'text' as text from events where task_key = $1 and type = 'note' order by id desc limit 1`, [agentIdea])).rows[0].text;
  assert.equal(note, "Descartada por el dueño desde Compañía: No va");
  // PLA-288: El mando's Deshacer puts it back with the screen's PATCH (status it left, a reason, the version read).
  const back = await app.request(`/api/projects/micasa/tasks/${agentIdea}`, { method: "PATCH", headers: jorge(), body: JSON.stringify({ status: "Open", reason: "deshacer", version: await versionOf(agentIdea) }) });
  assert.equal(back.status, 200, await back.clone().text());
  assert.equal((await raw.query(`select status from tasks where key = $1`, [agentIdea])).rows[0].status, "Open");
  // Guardar and Constrúyelo keep the owner's rule (the shelf and the order are his requests).
  const other = await mk("Otra idea del PO");
  assert.equal((await post(`/api/company/projects/micasa/pedidos/${other}/guardar`)).status, 404);
  // A promoted idea: refused with a plain reason that names what it became.
  const ini = ((await writes.createTask(db, { project: "micasa", kind: "initiative", title: "Iniciativa de prueba" } as never, PO)) as Json).key as string;
  await writes.setTask(db, { project: "micasa", key: other, promoted_to: ini, version: await versionOf(other) } as never, PO);
  const p = await post(`/api/company/projects/micasa/pedidos/${other}/descartar`);
  assert.equal(p.status, 409);
  const body = (await p.json()) as Json;
  assert.equal(body.error, "PEDIDO_PROMOTED");
  assert.match(JSON.stringify(body), new RegExp(`Esta idea ya pasó a ser ${ini}: ciérrala desde ahí\\.`));
});
