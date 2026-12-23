// PLA-I96-3: tokens on the screen. Fake data on the throwaway test DB, the screen's words without a browser.
//   check 2: the step's page, the initiative's Resumen and the agent's panel show the helper's figure for the same runs
//   check 3: Todo's tooltip, Compañía's week and Calidad no longer count input + output only
//   check 4: the split and the list price are behind a click, in ui/src/lib with words in both languages
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { totalOf } = await import("../src/lib/run-tokens.js");
const { weekUsage } = await import("../src/runner/limits.js");
const { seedLegacyOrg: seedOrg } = await import("./fixtures/legacy-org.js");

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const gasto = await load("lib/gasto.ts");
const fila = await load("lib/fila.ts");
const i18n = await load("lib/i18n.ts");
const card = await load("components/corriente/gasto.tsx");
const h = React.createElement;
const html = (el: React.ReactElement, data?: [unknown[], unknown]) => {
  const client = new QueryClient();
  if (data) client.setQueryData(data[0], data[1]);
  return renderToStaticMarkup(h(QueryClientProvider, { client }, el));
};

type Json = Record<string, any>;
let raw: TestDb;
let closeDb: () => Promise<void>;
let db: ReturnType<typeof makeDb>["db"];
let mia: string;
const headers = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const get = async (path: string) => {
  const res = await app.request(path, { headers: headers() });
  return { status: res.status, body: (await res.json()) as Json };
};
const ctx = { actor: { agent: "t", session_id: "s1", machine: "ci" } };

// [input, output, cache read, cache write]; minutes it ran; the list price it recorded (null: none).
async function run(slug: string, taskKey: string | null, [i, o, cr, cw]: number[], minutes: number, cost: number | null, workKey = taskKey ? `task:${taskKey}` : "general") {
  await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, role, status, input_tokens, output_tokens, cache_read_tokens, cache_create_tokens, tokens_total, cost_usd, work_key, lane, started_at, ended_at)
     values ((select id from agents where slug = $1), $2, $3, (select role from agents where slug = $1), 'ok', $4, $5, $6, $7, $4::bigint + $5::bigint + $6::bigint + $7::bigint, $8, $9, $10,
             now() - make_interval(mins => $11::int + 1), now() - interval '1 minute')`,
    [slug, mia, taskKey, i, o, cr, cw, cost, workKey, workKey.startsWith("consulta:") ? "consulta" : "work", minutes],
  );
}

before(async () => {
  raw = await resetTestDb();
  await raw.query(`insert into projects (slug, title, key_prefix) values ('plania', 'Plania', 'PLA'), ('mianovia', 'Mianovia', 'MIA')`);
  const made = makeDb();
  closeDb = made.close;
  db = made.db;
  await seedOrg(made.db);
  mia = (await raw.query(`select id from projects where slug = 'mianovia'`)).rows[0].id;
  const { ensureMember } = await import("../src/runner/team.js");
  const p = { id: mia, slug: "mianovia", title: "Mianovia" };
  for (const t of ["product-owner", "research", "taller"] as const) await ensureMember(made.db as never, p, t, { reportsTo: t === "product-owner" ? "ceo" : "po-mianovia" });
  await createTask(made.db, { project: "mianovia", kind: "initiative", title: "Pagos", scope: "s" }, ctx); // MIA-I1
  for (const title of ["Tarjeta", "Recibo", "Propina"]) await createTask(made.db, { project: "mianovia", title, scope: "s", checks: ["c"], parent_key: "MIA-I1", status: "Ready" }, ctx);
  await createTask(made.db, { project: "mianovia", kind: "idea", title: "Cobrar en la app", scope: "s" }, ctx);
  await raw.query(`update tasks set promoted_to = 'MIA-I1' where project_id = $1 and kind = 'idea'`, [mia]);
  await raw.query(`update tasks set status = 'Active' where project_id = $1 and kind = 'initiative'`, [mia]);
  const idea = (await raw.query(`select key from tasks where project_id = $1 and kind = 'idea'`, [mia])).rows[0].key as string;

  await run("taller-mianovia", "MIA-I1-1", [100, 2_000, 600_000, 40_000], 18, 1.25);
  await run("taller-mianovia", "MIA-I1-1", [10, 300, 90_000, 2_000], 4, null); // a run from before 0098: no price
  await run("taller-mianovia", "MIA-I1-2", [5, 900, 200_000, 30_000], 7, 0.5);
  await run("research-mianovia", idea, [50, 4_000, 120_000, 60_000], 9, 0.75); // before building
  await run("po-mianovia", "MIA-I1", [1, 100, 10_000, 5_000], 2, 0.05); // the initiative's own key
  await run("taller-mianovia", null, [1, 1, 1, 1], 1, 0.01); // general: the agent's week, no step's
  await run("taller-mianovia", "MIA-I1-3", [1, 1, 1, 1], 1, 0.01, "consulta:abc"); // a question: no step's
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

const sumRuns = async (where: string, args: unknown[]) => {
  const r = (await raw.query(`select coalesce(sum(input_tokens),0)::bigint i, coalesce(sum(output_tokens),0)::bigint o, coalesce(sum(cache_read_tokens),0)::bigint cr, coalesce(sum(cache_create_tokens),0)::bigint cw from agent_runs where ${where}`, args)).rows[0];
  return totalOf({ input: Number(r.i), output: Number(r.o), cacheRead: Number(r.cr), cacheCreate: Number(r.cw) });
};

test("PLA-I96-3 check 2: the step, the initiative and the agent show the helper's figure for the same runs", async () => {
  const step = (await get("/api/company/projects/mianovia/gasto/MIA-I1-1")).body;
  const ini = (await get("/api/company/projects/mianovia/gasto/MIA-I1")).body;
  const company = (await get("/api/company")).body;
  const proj = (company.projects as Json[]).find((p) => p.slug === "mianovia")!;
  const board = proj.tablero.initiatives.find((i: Json) => i.key === "MIA-I1");
  const detail = (await get("/api/company/projects/mianovia")).body;
  const taller = (detail.team as Json[]).find((m) => m.agent === "taller-mianovia")!;

  // The step: its two runs, every kind, the same figure the board's row carries.
  assert.equal(step.kind, "ticket");
  assert.equal(step.sum.runs, 2);
  assert.equal(step.sum.total, await sumRuns(`task_key = 'MIA-I1-1' and work_key like 'task:%'`, []));
  assert.equal(step.sum.total, 100 + 2_000 + 600_000 + 40_000 + 10 + 300 + 90_000 + 2_000);
  assert.equal(step.sum.total, board.tickets.find((t: Json) => t.key === "MIA-I1-1").tokens.used);
  assert.equal(step.sum.minutes, 22);
  // One run had no price: the sum is a floor.
  assert.equal(step.sum.cost_usd, 1.25);
  assert.equal(step.sum.cost_partial, true);
  assert.deepEqual(step.runs.map((r: Json) => r.total).sort((a: number, b: number) => a - b), [92_310, 642_100]);

  // The initiative: its steps, its own key and the idea promoted to it; the board's Tokens line is the same figure.
  assert.equal(ini.kind, "initiative");
  assert.equal(ini.sum.total, board.tokens.used);
  assert.equal(ini.sum.runs, board.tokens.runs);
  assert.equal(ini.sum.runs, 5);
  assert.deepEqual(ini.steps.map((s: Json) => s.key), ["MIA-I1-1", "MIA-I1-2"]); // most first; MIA-I1-3 spent nothing on a step
  assert.equal(ini.before.runs, 2); // the idea's research and the initiative's own key
  assert.equal(ini.before.total, 4_000 + 50 + 120_000 + 60_000 + 1 + 100 + 10_000 + 5_000);
  assert.equal(ini.steps.reduce((a: number, s: Json) => a + s.total, 0) + ini.before.total, ini.sum.total);
  assert.equal(ini.sum.cost_usd, 2.55);

  // The agent: every run of the week, the general one too, with runs, minutes and price.
  const week = await sumRuns(`agent_id = (select id from agents where slug = 'taller-mianovia')`, []);
  assert.equal(taller.used_week.tokens, week);
  assert.equal(taller.used_week.runs, 5);
  assert.equal(taller.used_week.cost_usd, 1.77);
  assert.equal(taller.used_week.cost_partial, true);
  assert.ok(taller.used_week.minutes >= 30 && taller.used_week.minutes <= 32);

  // An unknown key or an idea is not a step: 404.
  assert.equal((await get("/api/company/projects/mianovia/gasto/MIA-99")).status, 404);
  assert.equal((await get("/api/company/projects/nadie/gasto/MIA-I1")).status, 404);
});

test("PLA-I96-3 check 3: the week Compañía and Calidad show counts every kind, not input + output only", async () => {
  const w = await weekUsage(db as never, { kind: "project", projectId: mia }, new Date(Date.now() - 86_400_000));
  assert.equal(w.used, w.input + w.output + w.cache_read + w.cache_create);
  assert.equal(w.used, await sumRuns(`project_id = $1 and role <> 'asistente'`, [mia]));
  // Todo's tooltip names every token; no screen word says «Entrada y salida» or «entrada + salida» any more.
  const title = fila.tokensTitle({ used: 1_000_000, cache_read: 900_000, cache_write: 50_000, runs: 3 }, "es");
  assert.match(title, /^Todos los tokens: /);
  for (const f of ["lib/fila.ts", "lib/calidad-words.ts", "lib/gasto.ts"]) {
    const src = readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /Entrada y salida|entrada \+ salida|Input \+ output|input \+ output/i, f);
  }
  // Compañía's week: its headline and its per-team line name every token; «Entrada + salida» stays only as one part
  // of the breakdown under it, beside the two cache lines.
  const cw = await load("lib/compania-words.ts");
  const words = Object.values(cw).find((x: any) => x?.es?.weekHint) as any;
  for (const k of ["weekHint", "perTeam"]) assert.doesNotMatch(`${words.es[k]} ${words.en[k]}`, /entrada \+ salida|input \+ output/i, k);
});

test("PLA-I96-3 check 4: the words: one line closed, the split adds up, the price always says who pays", () => {
  assert.equal(gasto.cuanto(950), "950");
  assert.equal(gasto.cuanto(71_400), "71 k");
  assert.equal(gasto.cuanto(1_620_000), "1.6 M");
  assert.equal(gasto.duracion(29, "es"), "29 min");
  assert.equal(gasto.duracion(127, "es"), "2 h 7 min");
  assert.equal(gasto.duracion(0, "es"), "");
  assert.equal(gasto.gastoLine({ total: 1_620_000, runs: 3, minutes: 29 }, "es"), "Gastó 1.6 M de tokens en 3 intentos · 29 min");
  assert.equal(gasto.gastoLine({ total: 0, runs: 0, minutes: 0 }, "es"), "Todavía no gastó tokens: ningún agente trabajó en esto.");
  // PLA-I106-6: inside the ficha the spend never says «corrida» (the agent's week, on Equipo, keeps its word).
  for (const line of [gasto.gastoLine({ total: 5, runs: 1, minutes: 1 }, "es"), gasto.gastoLine({ total: 0, runs: 0, minutes: 0 }, "es"), gasto.precioLine({ cost_usd: null }, "es"), gasto.precioLine({ cost_usd: 1, cost_partial: true }, "es"), gasto.GASTO_WORDS.es.tries(2)]) assert.doesNotMatch(line, /corrida/i, line);
  assert.equal(gasto.gastoLine({ total: 5_000, runs: 1, minutes: 2 }, "es"), "Gastó 5 k de tokens en 1 intento · 2 min");
  assert.equal(gasto.gastoLine({ total: 2_000, runs: 1, minutes: 3 }, "en"), "Spent 2 k tokens in 1 run · 3 min");
  // read at the start = cache written; re-read = cache read + input; wrote = output; they add up to the run.
  const r = { input: 100, output: 2_000, cacheRead: 600_000, cacheCreate: 40_000 };
  const p = gasto.partesOf(r);
  assert.equal(p.leyo + p.releyo + p.escribio, totalOf(r));
  assert.equal(gasto.partesLine(r, "es"), "Leyó al empezar 40 k · releyó mientras trabajaba 600 k · escribió 2 k");
  // The list price, every form says the owner pays the subscription.
  for (const s of [{ cost_usd: 3.31 }, { cost_usd: 3.31, cost_partial: true }, { cost_usd: null }]) {
    assert.match(gasto.precioLine(s, "es"), /[Tt]ú pagas la suscripción/);
    assert.match(gasto.precioLine(s, "en"), /[Yy]ou pay the subscription/);
  }
  assert.equal(gasto.precioLine({ cost_usd: 3.31 }, "es"), "≈ US$ 3.31 a precio de lista; tú pagas la suscripción.");
  // The agent's week: one line, the rest behind it.
  const s = gasto.semanaOf({ tokens: 8_100_000, share: 0.88, runs: 17, minutes: 190, cost_usd: 14.9 }, "es");
  assert.equal(s.line, "8.1 M · 17 corridas");
  assert.deepEqual(s.open, { perRun: "476 k", share: "88 %", working: "3 h 10 min", price: "≈ US$ 14.90 a precio de lista; tú pagas la suscripción." });
  assert.deepEqual(gasto.semanaOf(null, "es"), { line: "Nada esta semana", open: null });
  // Both languages carry the same words.
  assert.deepEqual(Object.keys(gasto.GASTO_WORDS.es).sort(), Object.keys(gasto.GASTO_WORDS.en).sort());
  // No ticket keys or branch names in the words.
  // (Comments carry the ticket that explains them, as the house rules ask; the words never do.)
  const src = readFileSync(new URL("../ui/src/lib/gasto.ts", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(src, /\b[A-Z]{2,5}-I?\d+\b|jl\//);
});

test("PLA-I96-3 check 4: closed, the card is one line; the runs and the price are not on the page until opened", () => {
  i18n.setLanguageForTests("es");
  const g = {
    key: "MIA-I1-1", kind: "ticket", title: "Tarjeta",
    sum: { input: 110, output: 2_300, cacheRead: 690_000, cacheCreate: 42_000, total: 734_410, runs: 2, minutes: 22, cost_usd: 1.25, cost_partial: true },
    runs: [{ id: "r1", task_key: "MIA-I1-1", agent: "taller-mianovia", agent_name: "Taller", role: "taller", model: null, status: "ok", started_at: null, minutes: 18, cost_usd: 1.25, input: 100, output: 2_000, cacheRead: 600_000, cacheCreate: 40_000, total: 642_100 }],
  };
  const out = html(h(card.GastoCard, { slug: "mianovia", k: "MIA-I1-1" }), [["gasto", "mianovia", "MIA-I1-1"], g]);
  assert.match(out, /Lo que gastó/);
  assert.match(out, /Gastó 734 k de tokens en 2 intentos · 22 min/);
  assert.match(out, /aria-expanded="false"/);
  // PLA-I106-2: the control names what it opens.
  assert.match(out, /Ver el detalle/);
  assert.doesNotMatch(out, /precio de lista|Leyó al empezar/);
  // No coloured stripe on a card's edge.
  const css = readFileSync(new URL("../ui/src/gasto.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /border-left\s*:|border-inline-start\s*:/);
  // The initiative's line and the agent's row are closed too.
  const ini = html(h(card.TokensRow, { slug: "mianovia", k: "MIA-I1" }), [["gasto", "mianovia", "MIA-I1"], { ...g, kind: "initiative", steps: [], before: { ...g.sum, runs: 0 } }]);
  assert.match(ini, /Tokens/);
  assert.match(ini, /734 k/);
  assert.doesNotMatch(ini, /precio de lista/);
  const row = html(h(card.SemanaRow, { m: { agent: "taller-mianovia", used_week: { tokens: 8_100_000, share: 0.88, runs: 17, minutes: 190, cost_usd: 14.9 } } }));
  assert.match(row, /Esta semana/);
  assert.match(row, /8\.1 M · 17 corridas/);
  assert.doesNotMatch(row, /precio de lista|Por corrida/);
});
