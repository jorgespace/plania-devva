// PLA-I102-2 (PLA-IDEA46): deliver_stage's assumptions and the decisions' marks, the idea read's `assumptions`, and
// POST .../ideas/:key/cuadra (his pick, its note and the PO's wake). Throwaway DB; a neutral project made here.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { checkStageData, deliverStage, renderStageDoc } = await import("../src/mcp/stage-docs.js");
const { assumptionId } = await import("../src/api/idea-cuadra.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const P = "alfa";
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = async (url: string, body: Json = {}, headers: Record<string, string> = jorge()) => {
  const res = await app.request(url, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Json };
};
const RUN = (seat: string) => ({ actor: { agent: "plania-runner", session_id: `${seat}-${P}-idea-20261210` } });
const refused = (fn: () => unknown): Json => {
  try {
    fn();
  } catch (e) {
    return { code: (e as Json).code, ...(e as Json).detail };
  }
  assert.fail("it was not refused");
};
const refusedAsync = async (p: Promise<unknown>): Promise<Json> => {
  try {
    await p;
  } catch (e) {
    return { code: (e as Json).code, ...(e as Json).detail };
  }
  assert.fail("it was not refused");
};

const IDEA = {
  problem: "Cada jugada puede tardar sin límite y la partida pierde ritmo.",
  who: "Grupos que juegan en una sola pantalla",
  why_now: "Los grupos piden más tensión en cada ronda del juego.",
  decisions: [
    { question: "¿El reloj viene encendido?", options: ["10 s por defecto", "Sin límite"], recommended: 0, why: "Da tensión desde la primera ronda.", importance: "high", evidence: "low" },
    { question: "¿Solo en el juego en grupo?", options: ["Sí", "En todos"], recommended: 0, why: "Es donde la espera se nota.", importance: "low" },
  ],
};
const RESEARCH = (assumptions: Json[]) => ({
  learned: ["Las pautas de accesibilidad piden poder apagar un límite de tiempo."],
  options: [
    { title: "Reloj apagado", text: "Se enciende al preparar la partida." },
    { title: "Reloj encendido", text: "Diez segundos de entrada en cada jugada." },
  ],
  recommendation: { option: 0, why: "La accesibilidad lo pide y nada de hoy cambia." },
  unknowns: [],
  assumptions,
});
const DESIGN = (assumptions: Json[]) => ({ approach: "Un anillo bajo el bote que se vacía con los segundos.", scope: ["Anillo bajo el bote"], out_of_scope: ["Reloj en solitario"], assumptions });
const PLAN = (assumptions: Json[]) => ({
  steps: [{ title: "Anillo del reloj", done_when: "El anillo aparece bajo el bote y se vacía en diez segundos.", try_it: "Abre una partida en grupo y mira el anillo bajo el bote.", se_ve: false }],
  risks: ["El tic puede molestar."],
  assumptions,
});

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  // A new project needs a prompt for every core seat, from the prompts project (as test/newproj-1-one-path.test.ts):
  // any seeded project serves as that here.
  const [{ id: home, slug: homeSlug }] = (await raw.query(`select id, slug from projects order by slug limit 1`)).rows;
  process.env.PLANIA_PROMPTS_PROJECT = homeSlug;
  for (const title of ["Prompt: Product owner", "Prompt: Research", "Prompt: Artist", "Prompt: Taller"])
    await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, $2, '# prompt', $3)`, [home, title, JSON.stringify({ agent: "test", session_id: "s" })]);
  const made = await post("/api/company/projects", { name: "Alfa", goal: "Una meta." });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (slug <> $1)`, [P]);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

async function idea(): Promise<string> {
  const r = await post(`/api/company/projects/${P}/ask`, { text: "Quiero un reloj de 5, 10 o 15 segundos bajo el bote.", mode: "forma" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await raw.query(`delete from agent_runs`);
  return r.body.key as string;
}
const deliver = (key: string, stage: string, data: Json, seat = "po") => deliverStage(db, { project: P, key, stage, data }, RUN(seat) as never);
const read = async (key: string) => {
  const res = await app.request(`/api/company/projects/${P}/ideas/${key}`, { headers: jorge() });
  assert.equal(res.status, 200);
  return (await res.json()) as Json;
};

test("I102-2: assumptions and marks are checked like the rest of the data and land in the docs", () => {
  const ok = checkStageData("research", RESEARCH([{ question: " ¿El reloj   viene encendido? ", answer: "Sin límite", decision: 1 }]));
  assert.deepEqual(ok.assumptions, [{ question: "¿El reloj viene encendido?", answer: "Sin límite", decision: 1 }]);
  assert.equal(checkStageData("research", RESEARCH([])).assumptions, undefined, "none sent: none kept");
  const idea = checkStageData("idea", IDEA);
  assert.deepEqual([idea.decisions[0]!.importance, idea.decisions[0]!.evidence, idea.decisions[1]!.evidence], ["high", "low", undefined]);
  // Placeholders are missing fields; malformed is one field.
  const miss = refused(() => checkStageData("design", DESIGN([{ question: "¿El reloj viene encendido?", answer: "TBD" }])));
  assert.equal(miss.code, "STAGE_REQUIREMENTS_MISSING");
  assert.deepEqual(miss.missing, ["assumptions[0].answer"]);
  const many = refused(() => checkStageData("planning", PLAN(Array.from({ length: 9 }, (_, i) => ({ question: `¿Pregunta número ${i}?`, answer: "Sí" })))));
  assert.deepEqual([many.code, many.field], ["INVALID_FILTER", "assumptions"]);
  const twice = refused(() => checkStageData("research", RESEARCH([{ question: "¿El reloj viene encendido?", answer: "Sí" }, { question: "el reloj viene encendido", answer: "No" }])));
  assert.deepEqual([twice.code, twice.field], ["INVALID_FILTER", "assumptions[1].question"]);
  const same = refused(() => checkStageData("research", RESEARCH([{ question: "¿Uno dos tres?", answer: "Sí", decision: 1 }, { question: "¿Cuatro cinco seis?", answer: "No", decision: 1 }])));
  assert.deepEqual([same.code, same.field], ["INVALID_FILTER", "assumptions[1].decision"]);
  const zero = refused(() => checkStageData("research", RESEARCH([{ question: "¿Uno dos tres?", answer: "Sí", decision: 0 }])));
  assert.deepEqual([zero.code, zero.field], ["INVALID_FILTER", "assumptions[0].decision"]);
  const mark = refused(() => checkStageData("idea", { ...IDEA, decisions: [{ ...IDEA.decisions[0], importance: "medium" }] }));
  assert.deepEqual([mark.code, mark.field], ["INVALID_FILTER", "decisions[0].importance"]);
  assert.match(mark.shape, /importance\?: low\|high/);
  const extra = refused(() => checkStageData("idea", { ...IDEA, assumptions: [] }));
  assert.equal(extra.field, "assumptions", "the idea stage states decisions, not assumptions");
  // The docs: the idea's line carries the marks; a later stage gets «Relies on».
  assert.match(renderStageDoc("idea", idea), /^1\. \*\*¿El reloj viene encendido\?\*\* Se asume .*\(importa mucho, sin pruebas\)$/m);
  assert.match(renderStageDoc("idea", idea), /^2\. .*\(importa poco\)$/m);
  assert.match(renderStageDoc("research", ok), /## Relies on\n\n- «¿El reloj viene encendido\?» → Sin límite \(decisión 1\)\n$/);
  assert.doesNotMatch(renderStageDoc("design", checkStageData("design", DESIGN([]))), /Relies on/);
});

test("I102-2: a decision number the idea did not deliver is refused inside deliver_stage, nothing stored", async () => {
  const key = await idea();
  await deliver(key, "idea", IDEA);
  const no = await refusedAsync(deliver(key, "research", RESEARCH([{ question: "¿Algo más que no existe?", answer: "Sí", decision: 3 }]), "research"));
  assert.deepEqual([no.code, no.field, no.decisions], ["ASSUMPTION_DECISION_UNKNOWN", "assumptions[0].decision", 2]);
  assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1 and type = 'stage.delivered'`, [key])).rows[0].n, 1);
});

test("I102-2: the read lines up every stop's answer per assumption; the 10 s case disagrees until the docs agree", async () => {
  const key = await idea();
  await deliver(key, "idea", IDEA);
  await deliver(key, "research", RESEARCH([{ question: "¿El reloj viene encendido?", answer: "Sin límite", decision: 1 }, { question: "¿Cinco segundos alcanzan?", answer: "Sí" }]), "research");
  // Matched by the question's words when no number is given.
  await deliver(key, "design", DESIGN([{ question: "el reloj viene encendido", answer: "Sin límite" }]), "artist");
  await deliver(key, "planning", PLAN([{ question: "¿El reloj viene encendido?", answer: "10 s por defecto", decision: 1 }, { question: "Cinco segundos, ¿alcanzan?", answer: "sí" }]));
  const d = await read(key);
  const rows: any = d.assumptions;
  assert.deepEqual(rows.map((r: Json) => [r.id, r.n, r.by, r.importance, r.evidence]), [["d1", 1, "product-owner", "high", "low"], ["d2", 2, "product-owner", "low", null], [assumptionId("¿Cinco segundos alcanzan?"), null, "research", null, null]]);
  assert.deepEqual(rows[0].answers.map((a: Json) => [a.stop, a.by, a.answer]), [["entendido", "product-owner", "10 s por defecto"], ["investigacion", "research", "Sin límite"], ["diseno", "artist", "Sin límite"], ["plan", "product-owner", "10 s por defecto"]]);
  assert.ok(rows[0].answers.every((a: Json) => typeof a.at === "string"));
  assert.deepEqual(rows[2].answers.map((a: Json) => a.stop), ["investigacion", "plan"]);
  assert.equal(rows[0].owner, null);

  // His pick on the decision is the «entendido» answer in force.
  const dec = await post(`/api/company/projects/${P}/ideas/${key}/decision`, { decision: 2, option: 2 });
  assert.equal(dec.status, 200, JSON.stringify(dec.body));
  const after: any = (await read(key)).assumptions;
  assert.deepEqual(after[1].answers[0], { ...after[1].answers[0], by: "owner", answer: "En todos" });
});

test("I102-2: «Quedarme con esta» writes his pick and a note, wakes the PO, moves nothing; refusals", async () => {
  const key = await idea();
  await deliver(key, "idea", IDEA);
  await deliver(key, "research", RESEARCH([{ question: "¿El reloj viene encendido?", answer: "Sin límite", decision: 1 }]), "research");
  const url = `/api/company/projects/${P}/ideas/${key}/cuadra`;
  const stage = async () => (await raw.query(`select stage from tasks where key = $1`, [key])).rows[0].stage as string;
  const before = await stage();
  assert.equal((await post(url, { id: "d1", answer: "Sin límite" }, { "Content-Type": "application/json" })).status, 401);
  assert.equal((await post(url, { id: "d1", answer: "Sin límite" }, { ...jorge(), Authorization: "Bearer x" })).status, 403);
  assert.deepEqual((await post(url, { id: "d9", answer: "x" })).body.error, "UNKNOWN_ASSUMPTION");
  const wrong = await post(url, { id: "d1", answer: "Cinco segundos" });
  assert.deepEqual([wrong.status, wrong.body.error], [400, "INVALID_ANSWER"]);
  assert.equal((await post(url, { id: "d1" })).body.error, "INVALID_BODY");

  const ok = await post(url, { id: "d1", answer: "  sin LÍMITE " });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body, { key, id: "d1", answer: "Sin límite", wake: "queued" });
  const ev = (await raw.query(`select payload from events where task_key = $1 and type = 'idea.cuadra'`, [key])).rows;
  assert.deepEqual(ev, [{ payload: { id: "d1", question: "¿El reloj viene encendido?", answer: "Sin límite" } }]);
  const note = (await raw.query(`select payload from events where task_key = $1 and type = 'note' order by id desc limit 1`, [key])).rows[0].payload;
  assert.match(note.text, /^The owner settled "¿El reloj viene encendido\?" with "Sin límite"\. Fix every stage doc that says otherwise/);
  const runs = (await raw.query(`select a.slug, r.status from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1`, [key])).rows;
  assert.deepEqual(runs, [{ slug: `po-${P}`, status: "queued" }]);
  assert.equal(await stage(), before, "no stage move");
  const d = await read(key);
  assert.deepEqual(d.assumptions[0].owner.answer, "Sin límite");

  // Fixed: the docs agree with his pick, and the row has nothing left to disagree on.
  await deliver(key, "idea", { ...IDEA, decisions: [{ ...IDEA.decisions[0], recommended: 1 }, IDEA.decisions[1]] });
  const fixed = (await read(key)).assumptions[0].answers.map((a: Json) => a.answer);
  assert.deepEqual(fixed, ["Sin límite", "Sin límite"]);

  // A closed idea is not settled from the screen.
  await raw.query(`update tasks set status = 'Won''t do' where key = $1`, [key]);
  const closed = await post(url, { id: "d1", answer: "Sin límite" });
  assert.deepEqual([closed.status, closed.body.error], [409, "IDEA_CLOSED"]);
});
