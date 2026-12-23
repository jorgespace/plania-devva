// PLA-I102-5 (PLA-IDEA46): post_finding and the idea's live read. The tool writes stage.finding / stage.searching on the
// idea's current stop and refuses the owner, a non-idea, a closed, promoted or ready idea, an empty call and a bad link;
// llegandoOf returns the findings, the searching line (gone after a delivery or with no run), and the usual time per
// stop (median of the last deliveries, at least 3). Throwaway DB, a project of its own, fake values only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { bus } = await import("../src/events.js");
const { llegandoOf, usualFrom, median } = await import("../src/api/idea-llegando.js");
const { ideaDetail } = await import("../src/api/company-idea.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let client: Client;
let projectId: string;
let agentId: string;
const RUN = (seat: string) => ({ actor: { agent: "plania-runner", session_id: `${seat}-app-idea-20261210` } });
async function call(name: string, args: Json, seat = "research"): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { project: "app", ...RUN(seat), ...args } })) as { isError?: boolean; content: { text: string }[] };
  const data = JSON.parse(r.content[0]!.text) as Json;
  return r.isError ? { __error: data.error, ...data } : data;
}
const taskOf = async (key: string) => (await raw.query(`select * from tasks where key = $1`, [key])).rows[0] as Json;
const fullTask = async (key: string) => {
  const { tasks } = await import("../src/db/schema.js");
  const { eq } = await import("drizzle-orm");
  return (await sqlDb().select().from(tasks).where(eq(tasks.key, key)))[0]!;
};
async function newIdea(title: string, stage = "research"): Promise<string> {
  const t = (await writes.createTask(db, { project: "app", kind: "idea", title } as never, RUN("po") as never)) as Json;
  const key = (t.task?.key ?? t.key) as string;
  await raw.query(`update tasks set stage = $2 where key = $1`, [key, stage]);
  return key;
}
const running = (key: string, role = "research", started = new Date()) =>
  raw.query(`insert into agent_runs (agent_id, project_id, task_key, role, status, started_at) values ($1, $2, $3, $4, 'running', $5)`, [agentId, projectId, key, role, started]);
const event = (key: string, type: string, payload: Json, at: Date) =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload, created_at) select project_id, id, key, $2, '{"agent":"plania-runner"}'::jsonb, $3, $4 from tasks where key = $1`, [key, type, payload, at]);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  projectId = (await raw.query(`insert into projects (slug, title, key_prefix) values ('app', 'App', 'APP') returning id`)).rows[0].id;
  agentId = (await raw.query(`select id from agents limit 1`)).rows[0].id;
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(serverSide);
  client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
});
after(async () => {
  await client?.close();
  await closeDb?.();
  await raw?.end();
});

test("post_finding writes a finding and a searching line on the idea's current stop, and tells live screens", async () => {
  const key = await newIdea("Un reloj en el juego");
  const heard: Json[] = [];
  const off = bus.subscribe((e) => heard.push(e));
  const out = await call("post_finding", { key, line: "  La partida   se guarda entera. ", source: "partida guardada", url: "https://example.com/partida", doing: "cómo lo hacen otros juegos" });
  off();
  assert.deepEqual(out, { key, stop: "investigacion", finding: true, searching: true });
  assert.ok(heard.some((e) => e.type === "task" && e.project === "app" && e.key === key), "the open idea refreshes (lib/refresco.ts liveKeys)");
  const evs = (await raw.query(`select type, payload, actor from events where task_key = $1 and type like 'stage.%' order by id`, [key])).rows as Json[];
  assert.deepEqual(evs.map((e) => [e.type, e.payload]), [
    ["stage.finding", { stop: "investigacion", line: "La partida se guarda entera.", source: "partida guardada", url: "https://example.com/partida" }],
    ["stage.searching", { stop: "investigacion", line: "cómo lo hacen otros juegos" }],
  ]);
  assert.equal(evs[0]!.actor.session_id, "research-app-idea-20261210");
  // Only one of the two; the idea stage writes Entendido, planning writes Plan.
  assert.deepEqual(await call("post_finding", { key, doing: "las reglas de accesibilidad" }), { key, stop: "investigacion", finding: false, searching: true });
  await raw.query(`update tasks set stage = 'idea' where key = $1`, [key]);
  assert.equal((await call("post_finding", { key, line: "Lo pidió para el juego en grupo." }, "po")).stop, "entendido");
  await raw.query(`update tasks set stage = 'planning' where key = $1`, [key]);
  assert.equal((await call("post_finding", { key, line: "Cabe en dos pasos." }, "po")).stop, "plan");
});

test("post_finding refuses the owner, a non-idea, a closed, promoted or ready idea, an empty call and a bad link", async () => {
  const key = await newIdea("Un tablero de puntos");
  const owner = (await client.callTool({ name: "post_finding", arguments: { project: "app", key, line: "x", actor: { agent: "owner", session_id: "s" } } })) as Json;
  assert.equal(JSON.parse(owner.content[0].text).error, "RESERVED_ACTOR");
  await raw.query(`insert into tasks (project_id, key, kind, title, status) values ($1, 'APP-99', 'ticket', 'Un paso cualquiera', 'Backlog')`, [projectId]);
  const notIdea = await call("post_finding", { key: "APP-99", line: "x" });
  assert.deepEqual([notIdea.__error, notIdea.kind], ["FINDING_NOT_IDEA", "ticket"]);
  assert.equal((await call("post_finding", { key })).__error, "FINDING_EMPTY");
  assert.equal((await call("post_finding", { key, line: "   ", doing: " " })).__error, "FINDING_EMPTY");
  const bad = await call("post_finding", { key, line: "Algo", url: "javascript:alert(1)" });
  assert.deepEqual([bad.__error, bad.field], ["INVALID_FILTER", "url"]);
  assert.deepEqual([(await call("post_finding", { key, doing: "mirando", source: "x" })).field], ["source"]);
  assert.equal((await call("post_finding", { key, line: "x".repeat(201) })).__error, "TOO_LARGE");
  assert.equal((await call("post_finding", { key, doing: "x".repeat(121) })).__error, "TOO_LARGE");
  await raw.query(`update tasks set stage = 'ready' where key = $1`, [key]);
  assert.equal((await call("post_finding", { key, line: "x" })).__error, "FINDING_IDEA_SHUT");
  await raw.query(`update tasks set stage = 'research', promoted_to = 'APP-I1' where key = $1`, [key]);
  assert.equal((await call("post_finding", { key, line: "x" })).__error, "FINDING_IDEA_SHUT");
  await raw.query(`update tasks set promoted_to = null, status = 'Won''t do' where key = $1`, [key]);
  const shut = await call("post_finding", { key, line: "x" });
  assert.deepEqual([shut.__error, shut.status], ["FINDING_IDEA_SHUT", "Won't do"]);
  assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1 and type like 'stage.%'`, [key])).rows[0].n, 0, "a refusal writes nothing");
});

test("llegandoOf: findings oldest first with their seat; searching while a run works it, gone after a delivery", async () => {
  const key = await newIdea("Un reloj con tensión");
  await call("post_finding", { key, line: "Hoy la pregunta espera sin fin.", source: "el juego en grupo" });
  await call("post_finding", { key, line: "El duelo ya tiene 15 s.", url: "https://example.com/duelo", doing: "cómo lo hacen otros juegos" });
  const t = await fullTask(key);
  // No run on it: findings, no searching line, no since.
  let r = await llegandoOf(db, "app", t);
  assert.deepEqual(r.findings!.map((f) => [f.stop, f.line, f.source, f.url, f.by]), [
    ["investigacion", "Hoy la pregunta espera sin fin.", "el juego en grupo", null, "research"],
    ["investigacion", "El duelo ya tiene 15 s.", null, "https://example.com/duelo", "research"],
  ]);
  assert.equal(r.searching, null);
  assert.equal(r.working_since, null);
  const started = new Date(Date.now() - 90_000);
  await running(key, "research", started);
  r = await llegandoOf(db, "app", t);
  assert.equal(r.searching?.line, "cómo lo hacen otros juegos");
  assert.equal(r.searching?.stop, "investigacion");
  assert.equal(r.working_since, started.toISOString());
  // The idea's read carries it (company-idea.ts extrasOf), and the PO's searching line of another stop is not this one's.
  const d = (await ideaDetail(db, "app", key)) as Json;
  assert.equal(d.state, "trabajando");
  assert.equal(d.findings.length, 2);
  assert.equal(d.searching.line, "cómo lo hacen otros juegos");
  // A delivery of the stage clears it; a new searching line after it shows again.
  await event(key, "stage.delivered", { stage: "research", data: {} }, new Date(Date.now() + 1000));
  assert.equal((await llegandoOf(db, "app", t)).searching, null);
  assert.equal((await llegandoOf(db, "app", t)).findings!.length, 2, "findings stay with the delivery");
  await raw.query(`delete from agent_runs`);
});

test("usual_ms: median from reaching a stage to delivering it, last 20, at least 3 deliveries", async () => {
  const base = Date.parse("2026-11-01T10:00:00Z");
  const T = (min: number) => new Date(base + min * 60_000);
  // Research: 3 ideas reach it by a stage move and deliver after 2, 10 and 4 minutes.
  for (const [i, span] of [2, 10, 4].entries()) {
    const k = await newIdea(`Muestra ${i}`);
    await event(k, "task.updated", { changes: { stage: ["idea", "research"] } }, T(i * 100));
    await event(k, "stage.delivered", { stage: "research", data: {} }, T(i * 100 + span));
  }
  // Design: two deliveries only (under the floor), and one with no move to design before it (not counted).
  for (const i of [0, 1]) {
    const k = await newIdea(`Diseño ${i}`, "design");
    await event(k, "task.updated", { changes: { stage: ["research", "design"] } }, T(1000 + i * 100));
    await event(k, "stage.delivered", { stage: "design", data: {} }, T(1000 + i * 100 + 7));
  }
  const loose = await newIdea("Sin llegada", "design");
  await event(loose, "stage.delivered", { stage: "design", data: {} }, T(2000));
  const t = await fullTask(loose);
  const usual = (await llegandoOf(db, "app", t)).usual_ms!;
  assert.equal(usual.investigacion, 4 * 60_000, "earlier tests' ideas delivered research too, but none reached it by a move");
  assert.equal(usual.diseno, undefined);
  // Pure: the newest reach before each delivery; only the newest 20 count; an even count takes the middle two.
  assert.equal(median([1, 3, 2, 10]), 3);
  const d = (n: number, span: number) => ({ taskId: `t${n}`, stage: "planning", at: new Date(base + n * 1e6 + span) });
  const reach = (n: number) => ({ taskId: `t${n}`, stage: "planning", at: new Date(base + n * 1e6) });
  const many = Array.from({ length: 25 }, (_, n) => n);
  // The 5 oldest take 1000 s, the newest 20 take 60 s: the median is 60 s.
  const out = usualFrom(many.map((n) => d(n, n < 5 ? 1e6 : 60_000)), many.map(reach));
  assert.equal(out.plan, 60_000);
  // A later reach (sent back and reached again) restarts the clock.
  assert.equal(usualFrom([d(1, 500_000), d(2, 500_000), d(3, 500_000)], [reach(1), reach(2), reach(3), { taskId: "t1", stage: "planning", at: new Date(base + 1e6 + 400_000) }]).plan, 500_000);
  assert.deepEqual(usualFrom([d(1, 1), d(2, 1)], [reach(1), reach(2)]), {});
});
