// PLA-I102-3 (PLA-IDEA46): deliver_stage's sources (research and design), the idea read's numbered `sources`, and
// POST .../ideas/:key/fuente. Throwaway DB; a neutral project made here.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { checkStageData, deliverStage, renderStageDoc } = await import("../src/mcp/stage-docs.js");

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

const RESEARCH = (sources?: Json[]) => ({
  learned: ["Las pautas de accesibilidad piden poder apagar un límite de tiempo."],
  options: [
    { title: "Reloj apagado", text: "Se enciende al preparar la partida." },
    { title: "Reloj encendido", text: "Diez segundos de entrada en cada jugada." },
  ],
  recommendation: { option: 0, why: "La accesibilidad lo pide y nada de hoy cambia." },
  unknowns: [],
  ...(sources ? { sources } : {}),
});
const DESIGN = (sources?: Json[]) => ({ approach: "Un anillo bajo el bote que se vacía con los segundos.", scope: ["Anillo bajo el bote"], out_of_scope: ["Reloj en solitario"], ...(sources ? { sources } : {}) });

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  // A new project needs a prompt for every core seat, from the prompts project: any seeded project serves as that here.
  const [{ id: home, slug: homeSlug }] = (await raw.query(`select id, slug from projects order by slug limit 1`)).rows;
  process.env.PLANIA_PROMPTS_PROJECT = homeSlug;
  for (const title of ["Prompt: Product owner", "Prompt: Research", "Prompt: Artist", "Prompt: Taller"])
    await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, $2, '# prompt', $3)`, [home, title, JSON.stringify({ agent: "test", session_id: "s" })]);
  const made = await post("/api/company/projects", { name: "Alfa", goal: "Una meta." });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  await raw.query(`update projects set runs_paused = false where slug = $1`, [P]);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

async function idea(): Promise<string> {
  const r = await post(`/api/company/projects/${P}/ask`, { text: "Quiero un reloj de 5, 10 o 15 segundos bajo el bote.", mode: "forma" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.key as string;
}
const deliver = (key: string, stage: string, data: Json, seat = "po") => deliverStage(db, { project: P, key, stage, data }, RUN(seat) as never);
const read = async (key: string) => {
  const res = await app.request(`/api/company/projects/${P}/ideas/${key}`, { headers: jorge() });
  assert.equal(res.status, 200);
  return (await res.json()) as Json;
};

test("I102-3: sources are checked and listed in the doc", () => {
  const ok = checkStageData("research", RESEARCH([{ kind: "web", line: "  Kahoot: de 5 s a 4 min ", url: "https://example.com/k", secondhand: true, parts: ["proposal", "proposal"] }, { kind: "app", line: "La pregunta espera sin fin" }]));
  assert.deepEqual(ok.sources, [
    { kind: "web", line: "Kahoot: de 5 s a 4 min", url: "https://example.com/k", secondhand: true, parts: ["proposal"] },
    { kind: "app", line: "La pregunta espera sin fin" },
  ]);
  assert.match(renderStageDoc("research", ok), /## Sources\n\n- Kahoot: de 5 s a 4 min \(de segunda mano\) <https:\/\/example.com\/k>\n- La pregunta espera sin fin\n$/);
  assert.doesNotMatch(renderStageDoc("design", checkStageData("design", DESIGN())), /Sources/);
  const url = refused(() => checkStageData("design", DESIGN([{ kind: "web", line: "Un sitio raro", url: "javascript:alert(1)" }])));
  assert.deepEqual([url.code, url.field], ["INVALID_FILTER", "sources[0].url"]);
  const kind = refused(() => checkStageData("research", RESEARCH([{ kind: "libro", line: "Un libro bueno" }])));
  assert.deepEqual([kind.code, kind.field], ["INVALID_FILTER", "sources[0].kind"]);
  const many = refused(() => checkStageData("research", RESEARCH(Array.from({ length: 13 }, (_, i) => ({ kind: "web", line: `Fuente número ${i}` })))));
  assert.deepEqual([many.code, many.field], ["INVALID_FILTER", "sources"]);
  const long = refused(() => checkStageData("research", RESEARCH([{ kind: "web", line: "x".repeat(201) }])));
  assert.deepEqual([long.code, long.field], ["INVALID_FILTER", "sources[0].line"]);
  const empty = refused(() => checkStageData("research", RESEARCH([{ kind: "web", line: "TBD" }])));
  assert.deepEqual([empty.code, empty.missing], ["STAGE_REQUIREMENTS_MISSING", ["sources[0].line"]]);
  const plan = refused(() => checkStageData("planning", { steps: [], risks: [], sources: [] }));
  assert.equal(plan.field, "sources", "planning lists no sources");
});

test("I102-3: the read numbers his request first, then what he added, then research's and design's, by kind", async () => {
  const key = await idea();
  await deliver(key, "research", RESEARCH([{ kind: "web", line: "Kahoot: de 5 s a 4 min", url: "https://example.com/k", secondhand: true, parts: ["proposal"] }, { kind: "app", line: "La pregunta espera sin fin", parts: ["problem"] }]), "research");
  const added = await post(`/api/company/projects/${P}/ideas/${key}/fuente`, { line: "  Un video   del juego ", url: "https://example.com/v" });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  await deliver(key, "design", DESIGN([{ kind: "diseno", line: "10 marcos de Artist", parts: ["look"] }, { kind: "app", line: "Ya hay sonidos", parts: ["look"] }]), "artist");
  const d = await read(key);
  assert.deepEqual(
    d.sources.map((s: Json) => [s.n, s.kind, s.line, s.url, s.secondhand, s.parts, s.stop, s.by]),
    [
      [1, "pedido", "Tu pedido", null, false, ["problem", "who"], "buzon", "owner"],
      [2, "pedido", "Un video del juego", "https://example.com/v", false, [], null, "owner"],
      [3, "app", "La pregunta espera sin fin", null, false, ["problem"], "investigacion", "research"],
      [4, "app", "Ya hay sonidos", null, false, ["look"], "diseno", "artist"],
      [5, "web", "Kahoot: de 5 s a 4 min", "https://example.com/k", true, ["proposal"], "investigacion", "research"],
      [6, "diseno", "10 marcos de Artist", null, false, ["look"], "diseno", "artist"],
    ],
  );
  assert.ok(d.sources.every((s: Json) => typeof s.at === "string"));
});

test("I102-3: «Agregar una fuente» writes the source and a note for the next run; refusals", async () => {
  const key = await idea();
  const url = `/api/company/projects/${P}/ideas/${key}/fuente`;
  assert.equal((await post(url, { line: "Un video" }, { "Content-Type": "application/json" })).status, 401);
  assert.equal((await post(url, { line: "Un video" }, { ...jorge(), Authorization: "Bearer x" })).status, 403);
  assert.equal((await post(url, {})).body.error, "INVALID_BODY");
  assert.equal((await post(url, { line: "x".repeat(201) })).body.error, "INVALID_BODY");
  const bad = await post(url, { line: "Un video", url: "ftp://example.com/v" });
  assert.deepEqual([bad.status, bad.body.error], [400, "INVALID_URL"]);
  assert.equal((await post(url, { line: "!!!" })).body.error, "INVALID_SOURCE");
  const runs = async () => (await raw.query(`select count(*)::int as n from agent_runs where task_key = $1`, [key])).rows[0].n as number;
  const before = await runs();
  const ok = await post(url, { line: "Las reglas de accesibilidad", url: "" });
  assert.deepEqual(ok.body, { key, line: "Las reglas de accesibilidad", url: null });
  const ev = (await raw.query(`select payload from events where task_key = $1 and type = 'idea.source'`, [key])).rows;
  assert.deepEqual(ev, [{ payload: { kind: "pedido", line: "Las reglas de accesibilidad", url: null } }]);
  const note = (await raw.query(`select payload from events where task_key = $1 and type = 'note' order by id desc limit 1`, [key])).rows[0].payload;
  assert.match(note.text, /^The owner added a source for this idea: "Las reglas de accesibilidad"\. Read it/);
  assert.equal(await runs(), before, "nobody is woken");
  await raw.query(`update tasks set promoted_to = 'ALF-I9' where key = $1`, [key]);
  const built = await post(url, { line: "Otra fuente" });
  assert.deepEqual([built.status, built.body.error], [409, "IDEA_PROMOTED"]);
});
