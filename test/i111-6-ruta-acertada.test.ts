// PLA-I111-6: whether the routes were right. route.decided at the idea stage, route.mismatch on a step whose idea's
// route left Design out and whose diff touched a screen; the Panel's «ruta acertada N de M» over the last ten decided
// ideas; more than two misses make Design the default of the next proposals, and the owner reads why. Throwaway DB.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { deliverStage } = await import("../src/mcp/stage-docs.js");
const { writeTx, SYSTEM_ACTOR } = await import("../src/mcp/tx.js");
const { recordRouteMismatch, routeScores, designByDefaultFor } = await import("../src/mcp/route-record.js");
const ideas = await import("../src/mcp/ideas.js");
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const { rutaLine } = await load("lib/ruta-acertada.ts");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let project: { id: string; slug: string };
const RUN = { actor: { agent: "plania-runner", session_id: "po-app-ruta-acertada" } } as never;
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const IDEA = { problem: "Los totales del mes salen mal cuando hay devoluciones.", who: "Quien cierra el mes", why_now: "El cierre de este mes ya salió mal." };

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  project = (await raw.query(`insert into projects (slug, title, key_prefix) values ('app', 'App', 'APP') returning id, slug`)).rows[0];
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

/** An idea delivered with a route that skips Design, built into an initiative with one step. */
async function built(n: number): Promise<{ idea: string; step: Json }> {
  const idea = ((await writes.createTask(db, { project: "app", kind: "idea", title: `Recalcular totales ${n}` } as never, RUN)) as Json).key as string;
  await deliverStage(db, { project: "app", key: idea, stage: "idea", data: { ...IDEA, touches: "internal", route: { design: { needed: false, why: "Solo cambia el cálculo en lib/totales.ts; ninguna página lo importa." } } } }, RUN);
  const init = ((await writes.createTask(db, { project: "app", kind: "initiative", title: `Totales ${n}` } as never, RUN)) as Json).key as string;
  await raw.query(`update tasks set promoted_to = $2 where key = $1`, [idea, init]);
  const step = (await writes.createTask(db, { project: "app", title: `Paso ${n}`, parent_key: init, phase: 1, scope: "s", checks: ["c"], work_type: "code" } as never, RUN)) as Json;
  const [row] = (await raw.query(`select id, key, parent_id as "parentId" from tasks where key = $1`, [step.key])).rows;
  return { idea, step: row };
}
const mismatch = (step: Json) => writeTx(db, project, { actor: SYSTEM_ACTOR, system: true, tool: "finish" }, (tx, emit) => recordRouteMismatch(tx, emit, step as never));
const card = async () => (((await (await app.request("/api/company", { headers: owner() })).json()) as Json).projects as Json[]).find((p) => p.slug === "app") as Json;

test("route.decided at the idea stage, route.mismatch once per step when a skipped Design met a screen, and the Panel's score", async () => {
  assert.equal((await card()).ruta, null, "no route decided yet: no line");
  const a = await built(1);
  assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1 and type = $2`, [a.idea, ideas.ROUTE_DECIDED])).rows[0].n, 1);
  assert.equal(await mismatch(a.step), true);
  assert.equal(await mismatch(a.step), false, "once per step");
  const ev = (await raw.query(`select payload from events where task_key = $1 and type = $2`, [a.step.key, ideas.ROUTE_MISMATCH])).rows[0].payload;
  assert.deepEqual([ev.idea, ev.stage], [a.idea, "design"]);
  await built(2);
  // A step of an idea whose route kept Design never misses.
  const kept = ((await writes.createTask(db, { project: "app", kind: "idea", title: "Pantalla nueva" } as never, RUN)) as Json).key as string;
  await deliverStage(db, { project: "app", key: kept, stage: "idea", data: { ...IDEA, touches: "screen", route: { design: { needed: true } } } }, RUN);
  const init = ((await writes.createTask(db, { project: "app", kind: "initiative", title: "Pantalla" } as never, RUN)) as Json).key as string;
  await raw.query(`update tasks set promoted_to = $2 where key = $1`, [kept, init]);
  const s = (await writes.createTask(db, { project: "app", title: "Paso pantalla", parent_key: init, phase: 1, scope: "s", checks: ["c"], work_type: "code" } as never, RUN)) as Json;
  const [row] = (await raw.query(`select id, key, parent_id as "parentId" from tasks where key = $1`, [s.key])).rows;
  assert.equal(await mismatch(row), false);
  // Three decided, one missed.
  assert.deepEqual((await card()).ruta, { hits: 2, total: 3, misses: 1, design_by_default: false });
  assert.equal(rutaLine((await card()).ruta).score, "Ruta acertada 2 de 3");
  assert.equal(rutaLine((await card()).ruta).why, null);
});

test("more than two misses in the last ten make Design the default, with the reason shown, and a skip then has to name the code", async () => {
  for (const n of [3, 4]) await mismatch((await built(n)).step);
  const score = (await routeScores(db, [project.id])).get(project.id)!;
  assert.deepEqual(score, { hits: 2, total: 5, misses: 3, design_by_default: true });
  assert.match((await designByDefaultFor(db, project.id))!, /3 of the last 5 ideas/);
  const line = rutaLine((await card()).ruta);
  assert.equal(line.score, "Ruta acertada 2 de 5");
  assert.equal(line.why, "Diseño va siempre ahora: en 3 de las últimas 5 ideas se saltó y un paso acabó cambiando una pantalla.");
  // The next idea: Design proposed by default; skipping it in plain words is refused, naming the code is let through.
  const next = ((await writes.createTask(db, { project: "app", kind: "idea", title: "Otro cálculo" } as never, RUN)) as Json).key as string;
  const proposed = (await deliverStage(db, { project: "app", key: next, stage: "idea", data: IDEA }, RUN)) as Json;
  assert.equal(proposed.route_proposed.design.needed, true);
  assert.match(proposed.route_proposed.design.why, /Design is the default now/);
  await assert.rejects(
    deliverStage(db, { project: "app", key: next, stage: "idea", data: { ...IDEA, touches: "internal", route: { design: { needed: false, why: "No hace falta." } } } }, RUN),
    (e: Json) => e.code === "ROUTE_CONTRADICTS" && e.detail.field === "route.design.why",
  );
  const ok = (await deliverStage(db, { project: "app", key: next, stage: "idea", data: { ...IDEA, touches: "internal", route: { design: { needed: false, why: "Solo lib/totales.ts cambia; ninguna página lo importa." } } } }, RUN)) as Json;
  assert.deepEqual(ok.skipped, ["design"]);
  // Only the last ten count.
  for (let n = 5; n < 15; n++) await built(n);
  assert.deepEqual((await routeScores(db, [project.id])).get(project.id), { hits: 10, total: 10, misses: 0, design_by_default: false });
});
