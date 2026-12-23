// PLA-I96-1: a run's tokens are its own usage, every kind of it. A resumed session's result line carries the session's
// running total (modelUsage); the per-run figure is model_usage_since_last_result, and without it the runner cuts the
// running total by what the session's earlier runs recorded. One helper (src/lib/run-tokens.ts) sums them all.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { parseStream } = await import("../src/runner/stream.js");
const { ownModelsOf } = await import("../src/runner/runner.js");
const { minusEarlier, ownModelUsage, sumTokens, totalOf } = await import("../src/lib/run-tokens.js");
const { readResult } = await import("../scripts/replay.js");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
type Db = ReturnType<typeof makeDb>["db"];
let raw: TestDb;
let db: Db;

const SESSION = "5e55i0n-0000-4000-8000-000000000001";
const usage = (input: number, output: number, cacheRead: number, cacheCreate: number, costUSD?: number) => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadInputTokens: cacheRead,
  cacheCreationInputTokens: cacheCreate,
  ...(costUSD === undefined ? {} : { costUSD }),
});
// Two runs of one session, as the CLI writes them: the first fresh, the second resumed. modelUsage is the session's
// running total; model_usage_since_last_result (when the CLI writes it) is the run's own.
const FIRST = { input: 10, output: 1_000, cacheRead: 20_000, cacheCreate: 30_000 };
const SECOND = { input: 4, output: 500, cacheRead: 60_000, cacheCreate: 2_000 };
const line = (own: typeof FIRST | null, total: typeof FIRST, turns: number) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: turns,
    session_id: SESSION,
    modelUsage: { "claude-opus-5-5": usage(total.input, total.output, total.cacheRead, total.cacheCreate, 3) },
    ...(own ? { model_usage_since_last_result: { "claude-opus-5-5": usage(own.input, own.output, own.cacheRead, own.cacheCreate, 1) } } : {}),
  }) + "\n";
const BOTH = sumTokens([FIRST, SECOND]);
const counts = (m: { input: number; output: number; cacheRead: number; cacheCreate: number }) => ({ input: m.input, output: m.output, cacheRead: m.cacheRead, cacheCreate: m.cacheCreate });

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
});
after(async () => {
  await raw.end();
});

test("the result line's own usage wins over the session's running total", () => {
  const r = parseStream(line(SECOND, BOTH, 5)).result!;
  assert.equal(r.ownUsage, true);
  assert.equal(r.hasModelUsage, true);
  assert.deepEqual(counts(sumTokens(r.models)), SECOND);
  assert.equal(r.models[0]!.costUsd, 1);
  // An older CLI writes only the running total: it is read as such, and marked so the runner cuts it.
  const old = parseStream(line(null, BOTH, 5)).result!;
  assert.equal(old.ownUsage, false);
  assert.deepEqual(counts(sumTokens(old.models)), BOTH);
});

test("an empty own usage with turns but no usage at all is unknown; an empty one beside a running total is known", () => {
  const none = ownModelUsage({ type: "result", num_turns: 3, modelUsage: {}, model_usage_since_last_result: {} });
  assert.deepEqual([none.own, none.hasUsage, none.models.length], [true, false, 0]);
  const quiet = ownModelUsage({ type: "result", num_turns: 0, modelUsage: { m: usage(1, 1, 1, 1) }, model_usage_since_last_result: {} });
  assert.deepEqual([quiet.own, quiet.hasUsage, quiet.models.length], [true, true, 0]);
});

test("minusEarlier cuts each kind by the earlier runs, spread over the models, never below zero", () => {
  const models = [
    { model: "a", input: 30, output: 300, cacheRead: 3_000, cacheCreate: 0, costUsd: 3 },
    { model: "b", input: 10, output: 100, cacheRead: 1_000, cacheCreate: 0, costUsd: 1 },
  ];
  const cut = minusEarlier(models, { input: 20, output: 200, cacheRead: 5_000, cacheCreate: 7 });
  assert.deepEqual(cut.map(counts), [
    { input: 15, output: 150, cacheRead: 0, cacheCreate: 0 },
    { input: 5, output: 50, cacheRead: 0, cacheCreate: 0 },
  ]);
  assert.ok(cut[0]!.costUsd! < 3 && cut[0]!.costUsd! > 0);
  // Nothing earlier: the models as they were.
  assert.deepEqual(minusEarlier(models, { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 }), models);
});

async function seedRun(tokens: typeof FIRST | null, status = "ok"): Promise<string> {
  const p = (await raw.query("select id from projects order by slug limit 1")).rows[0].id as string;
  const a = (await raw.query("insert into agents (slug, name, role, kind, project_id, role_template) values ($1, $1, 'taller', 'coder', $2, 'taller') returning id", [`taller-${Math.random().toString(36).slice(2, 8)}`, p])).rows[0].id as string;
  const t = tokens ?? { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 };
  const r = await raw.query(
    `insert into agent_runs (agent_id, project_id, role, status, claude_session_id, input_tokens, output_tokens, cache_read_tokens, cache_create_tokens, tokens_total, started_at, ended_at)
     values ($1, $2, 'taller', $3, $4, $5, $6, $7, $8, $9, now(), now()) returning id`,
    [a, p, status, SESSION, t.input, t.output, t.cacheRead, t.cacheCreate, totalOf(t)],
  );
  return r.rows[0].id as string;
}

test("a resumed run is counted once: two recorded result lines of one session add up to the session, not more", async () => {
  await raw.query("delete from agent_runs");
  // The first run (fresh): its line's running total is its own.
  const first = parseStream(line(null, FIRST, 6)).result!;
  const firstId = await seedRun(null, "running");
  const firstOwn = sumTokens(await ownModelsOf(db, firstId, first));
  assert.deepEqual(counts(firstOwn), FIRST);
  await raw.query("update agent_runs set status = 'ok', input_tokens = $2, output_tokens = $3, cache_read_tokens = $4, cache_create_tokens = $5 where id = $1", [firstId, firstOwn.input, firstOwn.output, firstOwn.cacheRead, firstOwn.cacheCreate]);

  // The second run resumes the session. An older CLI line (running total only) is cut by the first run's figure.
  const secondOld = parseStream(line(null, BOTH, 4)).result!;
  const secondId = await seedRun(null, "running");
  const viaCut = sumTokens(await ownModelsOf(db, secondId, secondOld));
  assert.deepEqual(counts(viaCut), SECOND);
  // A line with the per-run field is taken as it says, with no database read needed.
  const secondNew = parseStream(line(SECOND, BOTH, 4)).result!;
  assert.deepEqual(counts(sumTokens(await ownModelsOf(db, secondId, secondNew))), SECOND);

  // Summed, the two runs are the session's total once.
  assert.equal(totalOf(firstOwn) + totalOf(viaCut), totalOf(BOTH));
  // Before PLA-I96-1 the second run recorded BOTH, and the session came to FIRST twice.
  assert.notEqual(totalOf(firstOwn) + totalOf(BOTH), totalOf(BOTH));
});

test("replay counts cache reads and writes, and the run's own usage", () => {
  const r = readResult(line(SECOND, BOTH, 4));
  assert.deepEqual({ input: r.input, output: r.output, cacheRead: r.cacheRead, cacheCreate: r.cacheCreate }, SECOND);
  assert.equal(r.turns, 4);
  assert.deepEqual(readResult("no result here"), { subtype: null, isError: true, turns: 0, costUsd: null, input: 0, output: 0, cacheRead: 0, cacheCreate: 0 });
});

test("one helper sums a run's tokens: no other file adds the four kinds or reads modelUsage itself", () => {
  const files = (dir: string): string[] =>
    readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [path.join(dir, d.name)] : []));
  const helper = path.join("src", "lib", "run-tokens.ts");
  const offenders: string[] = [];
  for (const f of [...files("src"), ...files("scripts")]) {
    if (f === helper) continue;
    const text = readFileSync(path.join(ROOT, f), "utf8");
    // Summing the kinds by hand, field by field or column by column.
    if (/\.input\s*\+\s*\w+\.output\s*\+\s*\w+\.cacheRead/.test(text) || /cacheRead\s*\+=/.test(text) || /input_tokens\s*\+\s*\w*\.?output_tokens/.test(text) || /inputTokens\}\s*\+\s*\$\{/.test(text))
      offenders.push(`${f}: sums the kinds by hand`);
    // Reading the result line's usage objects.
    if (/\.modelUsage\b|model_usage_since_last_result/.test(text.replace(/\/\/.*$/gm, ""))) offenders.push(`${f}: reads the result line's usage`);
  }
  assert.deepEqual(offenders, []);
});

// PLA-I96-6: the fake Plania server a replayed run is given. Same face as the real one, answers from the case.
test("the fake Plania server shows the real instructions and tools, answers from the case and records start and finish", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { serveFake, realFace } = await import("../scripts/replay-plania.js");
  const { instructions } = await import("../src/mcp/protocol.js");
  const c = {
    id: "tienda-tnd-7",
    project: "tienda",
    repo: "~/x",
    base_sha: "a".repeat(40),
    role: "taller",
    title: "El carrito recuerda lo último",
    scope: "Guardar el carrito.",
    checks: ["Se guarda", "Se borra al pagar"],
    verify: [{ name: "test", command: "true" }],
    ticket_key: "TND-7",
    plania: { answers: { get_resume: { stage: "replay" } } },
  };
  const calls: { tool: string; args: unknown; answer: unknown }[] = [];
  const face = await realFace();
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = await serveFake(c, (call) => calls.push(call), a, face);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(b);
  try {
    assert.equal(client.getInstructions(), instructions(false));
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map((t) => t.name), face.tools.map((t) => t.name));
    for (const name of ["start", "finish", "add_result", "get_task"]) assert.ok(tools.some((t) => t.name === name), name);
    const text = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text) as Record<string, unknown>;
    const started = text(await client.callTool({ name: "start", arguments: { project: "tienda", key: "TND-7", actor: { session_id: "s" } } }));
    assert.equal(started.key, "TND-7");
    assert.deepEqual((started.tickets as { checks: { text: string }[] }[])[0]!.checks.map((x) => x.text), c.checks);
    assert.equal((started.tickets as { scope: string }[])[0]!.scope, c.scope);
    assert.deepEqual(text(await client.callTool({ name: "get_resume", arguments: { project: "tienda" } })), { stage: "replay" });
    assert.equal(text(await client.callTool({ name: "finish", arguments: { project: "tienda", key: "TND-7" } })).status, "In review");
    const unknown = await client.callTool({ name: "no_such_tool", arguments: {} });
    assert.equal(unknown.isError, true);
    assert.deepEqual(calls.map((x) => x.tool), ["start", "get_resume", "finish", "no_such_tool"]);
    assert.deepEqual(calls[0]!.args, { project: "tienda", key: "TND-7", actor: { session_id: "s" } });
  } finally {
    await client.close();
    await server.close();
  }
});
