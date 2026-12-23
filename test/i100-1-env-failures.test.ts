// PLA-I100-1: what a run tripped on that was its environment, counted by kind from the stream, without asking the
// agent. Recorded streams with each kind are sorted by the fixed rules; a real run (a fake child) stores its counts;
// Máquinas reads them by kind together with what the QA lane and the photo pass already marked as the machine's; a
// kind that repeats raises one card however many times it happens. Throwaway database, fake values only.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { parseStream } = await import("../src/runner/stream.js");
const { classifyFailure, envFailuresOf, envFailuresRead, raiseEnvCards, ENV_FAILURE_DAYS, ENV_FAILURE_REPEATS } = await import("../src/runner/env-failures.js");
const runner = await import("../src/runner/runner.js");
const writes = await import("../src/mcp/writes.js");
type Json = Record<string, any>;
const { TROPIEZO_KINDS, TROPIEZO_WORDS, TROPIEZO_ROWS, tropiezoLines } = (await import(new URL("../ui/src/lib/tropiezos.ts", import.meta.url).href)) as Json;

const scratch = mkdtempSync(path.join(tmpdir(), "plania-i100-1-"));
const ACT = { actor: { agent: "test", session_id: "s" } } as never;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
// Any seeded project with a builder seat; the card's home is that same project in these tests.
let project: { id: string; slug: string; title: string };
let other: { id: string; slug: string; title: string };
let builder: string;
let env: NodeJS.ProcessEnv;

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  await seedOrg(db);
  const rows = (await raw.query(`select p.id, p.slug, p.title, a.id as agent from projects p join agents a on a.slug = 'taller-' || p.slug order by p.slug limit 2`)).rows as Json[];
  assert.equal(rows.length, 2, "the seed has two projects with a builder");
  project = { id: rows[0]!.id, slug: rows[0]!.slug, title: rows[0]!.title };
  other = { id: rows[1]!.id, slug: rows[1]!.slug, title: rows[1]!.title };
  builder = rows[0]!.agent;
  env = { PLANIA_PROMPTS_PROJECT: project.slug } as NodeJS.ProcessEnv;
  await raw.query(`update runner_settings set max_concurrent = 10, cooldown_minutes = 0, max_starts_per_minute = 100, company_paused = false`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, now() + interval '3 hours')`);
  const repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await raw.query(`update projects set runs_paused = false, settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [project.id, JSON.stringify({ local: { repo_path: repo } })]);
  await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, 'Prompt: Taller', '# Prompt: Taller', $2)`, [project.id, JSON.stringify({ agent: "test", session_id: "s" })]);
});

after(async () => {
  await runner.waitForAllRuns();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- a recorded stream: the CLI's own shapes (assistant tool_use, user tool_result, the result's permission_denials)

type Call = { tool: string; input?: Json; error?: string; denied?: boolean; ok?: string };
function stream(calls: Call[]): string {
  const lines: Json[] = [{ type: "system", subtype: "init", session_id: "rec" }];
  const denials: Json[] = [];
  calls.forEach((c, i) => {
    const id = `toolu_${i}`;
    lines.push({ type: "assistant", session_id: "rec", message: { id: `msg_${i}`, usage: { input_tokens: 5, output_tokens: 2 }, content: [{ type: "tool_use", id, name: c.tool, input: c.input ?? {} }] } });
    if (c.denied) {
      denials.push({ tool_name: c.tool, tool_use_id: id, tool_input: c.input ?? {} });
      lines.push({ type: "user", session_id: "rec", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: `Permission to use ${c.tool} has been denied.` }] } });
    } else if (c.error !== undefined) lines.push({ type: "user", session_id: "rec", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: [{ type: "text", text: c.error }] }] } });
    else lines.push({ type: "user", session_id: "rec", message: { content: [{ type: "tool_result", tool_use_id: id, content: c.ok ?? "done" }] } });
  });
  lines.push({
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: calls.length,
    session_id: "rec",
    result: "ok",
    permission_denials: denials,
    modelUsage: { "claude-test": { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
  });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}
const bash = (command: string, error: string): Call => ({ tool: "Bash", input: { command }, error });
const countsOf = (calls: Call[]) => envFailuresOf(parseStream(stream(calls)).toolFailures());

// One recorded failure per kind a run's stream can show.
const RECORDED: Record<string, Call> = {
  sample_spec: { tool: "mcp__plania__finish", input: { key: "ZZ-1" }, error: JSON.stringify({ error: "MUESTRA_SELECTOR", field: "vistas[0].pasos[1].click", hint: "use a CSS selector" }) },
  copy_sign_in: bash("node scripts/capture.mjs --page /agenda", "Error: login failed for the test user: timed out waiting for the form"),
  copy_start: bash("curl -s http://localhost:3004/health", "curl: (7) Failed to connect to localhost port 3004 after 0 ms: Connection refused"),
  plan_tool: { tool: "mcp__plania__thread_read", input: {}, error: JSON.stringify({ error: "THREAD_FORBIDDEN", agent: "taller" }) },
  missing_key: bash("pnpm build", "Error: Missing required environment variable RESEND_API_KEY"),
  test_timeout: bash("pnpm test", "✖ agenda.test.ts (30012ms)\n  'test timed out after 30000ms'"),
  no_browser: bash("node check.mjs", "browserType.launch: Executable doesn't exist at /cache/ms-playwright/chromium-1140/chrome"),
  tool_missing: bash("npm run lint", "/bin/sh: npm: command not found"),
  database: bash("pnpm db:migrate", 'error: database "zz_dev" does not exist'),
  env_file: { tool: "Bash", input: { command: "cat .env.example && pnpm install" }, denied: true },
  denied: { tool: "Bash", input: { command: "git push origin main" }, denied: true },
};

test("check 1: a recorded stream with each kind of failure is classified by the fixed rules", () => {
  for (const [kind, call] of Object.entries(RECORDED)) assert.deepEqual(countsOf([call]), { [kind]: 1 }, kind);
  // Every kind but the lane's own (checks_cut is read from qa.retry / qa.error, never from a stream) has a recording.
  assert.deepEqual(Object.keys(RECORDED).sort(), (TROPIEZO_KINDS as string[]).filter((k) => k !== "checks_cut").sort());
  // All of them in one run, with repeats, are counted per kind.
  const all = countsOf([...Object.values(RECORDED), RECORDED.denied!, RECORDED.denied!, RECORDED.test_timeout!]);
  assert.equal(all?.denied, 3);
  assert.equal(all?.test_timeout, 2);
  assert.equal(Object.keys(all ?? {}).length, Object.keys(RECORDED).length);
});

test("check 1: what is the product's, or a call that worked, is not counted", () => {
  assert.equal(countsOf([{ tool: "Bash", input: { command: "pnpm test" }, ok: "42 pass" }]), null, "a call that worked");
  assert.equal(countsOf([bash("pnpm test", "✖ agenda saves a visit\n  AssertionError: expected 2 to equal 3")]), null, "a test that fails on the product");
  assert.equal(countsOf([bash("grep -rn zz src", "")]), null, "a search with no match");
  assert.equal(countsOf([{ tool: "mcp__plania__set_task", input: {}, error: JSON.stringify({ error: "STALE_VERSION", current_version: 4 }) }]), null, "a write refused for what it said");
  assert.equal(countsOf([{ tool: "Read", input: { file_path: "/repo/src/missing.ts" }, error: "File does not exist." }]), null);
  // A refused Plania tool, a tool the run does not have, and a refused read of the keys file.
  assert.deepEqual(countsOf([{ tool: "mcp__plania__thread_read", input: {}, denied: true }]), { plan_tool: 1 });
  assert.deepEqual(countsOf([{ tool: "mcp__plania__nope", input: {}, error: "Error: No such tool available: mcp__plania__nope" }]), { plan_tool: 1 });
  assert.deepEqual(countsOf([{ tool: "Read", input: { file_path: "/repo/.env.local" }, denied: true }]), { env_file: 1 });
  assert.deepEqual(countsOf([{ tool: "mcp__plania__ask", input: {}, error: JSON.stringify({ error: "OWNER_QUESTION_TECHNICAL", terms: ["pnpm"] }) }]), { plan_tool: 1 });
  // A refusal is counted once, though the stream shows it twice (the tool result and the result's list).
  const reader = parseStream(stream([RECORDED.denied!]));
  assert.equal(reader.toolFailures().length, 1);
  assert.equal(reader.toolFailures()[0]!.denied, true);
  assert.equal(classifyFailure({ tool: "Bash", command: "vitest run", text: "Command timed out after 2m 0s", denied: false }), "test_timeout");
});

// ---- a real run: the runner reads the stream of a fake child and stores the counts on the run

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
  play(out: { code: number; stdout: string }): void {
    this.stdout.write(out.stdout);
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit("exit", out.code, null));
  }
}

async function runOnce(stdout: string) {
  const key = ((await writes.createTask(db, { project: project.slug, title: `Paso ${Math.random()}`, scope: "s", checks: ["c"], status: "Ready" } as never, ACT)) as { key: string }).key;
  const runId = (
    await raw.query(
      `insert into agent_runs (agent_id, project_id, role, status, summary, task_key, work_key, trigger, lane) values ($1, $2, 'taller', 'queued', 'queued: event x', $3, 'task:' || $3, 'event', 'work') returning id`,
      [builder, project.id, key],
    )
  ).rows[0].id as string;
  const spawned: FakeChild[] = [];
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: project.slug, CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_WORKER_ID: "test:main" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "worktrees"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async () => ({ code: 0, stdout: "", stderr: "" }),
    spawn: () => {
      const c = new FakeChild(71_000 + spawned.length);
      spawned.push(c);
      return c;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
  };
  await runner.drainQueue(db, new Date(), deps as never);
  assert.equal(spawned.length, 1, "the run started");
  spawned[0]!.play({ code: 0, stdout });
  await runner.waitForAllRuns();
  return (await raw.query(`select status, summary, env_failures from agent_runs where id = $1`, [runId])).rows[0] as { status: string; summary: string; env_failures: Json | null };
}

const cards = async () =>
  (await raw.query(`select key, title, summary, scope, status from tasks where project_id = $1 and title like 'Tropiezo que se repite%' order by created_at`, [project.id])).rows as { key: string; title: string; summary: string; scope: string; status: string }[];

test("a run's counts are stored on the run; a run with none stores nothing; one run alone raises no card", async () => {
  const clean = await runOnce(stream([{ tool: "Bash", input: { command: "pnpm test" }, ok: "42 pass" }]));
  assert.equal(clean.status, "ok", clean.summary);
  assert.equal(clean.env_failures, null);
  const first = await runOnce(stream([RECORDED.tool_missing!, RECORDED.tool_missing!, RECORDED.denied!]));
  assert.equal(first.status, "ok", first.summary);
  assert.deepEqual(first.env_failures, { tool_missing: 2, denied: 1 });
  assert.equal((await cards()).length, 0, "seen in one run: it has not repeated");
});

test("check 3: a kind that repeats raises one card, however many times it happens", async () => {
  assert.equal(ENV_FAILURE_REPEATS, 2);
  // The second run with the same kind: the runner raises the card itself.
  await runOnce(stream([RECORDED.tool_missing!]));
  let list = await cards();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.title, `Tropiezo que se repite en ${project.title}: Faltó un programa en la máquina`);
  assert.equal(list[0]!.summary, "3 veces en 2 corridas de los últimos 7 días");
  assert.match(list[0]!.scope, /No es una falla del producto/);
  assert.match(list[0]!.scope, /Un ejemplo de lo que la corrida recibió: «npm run lint → \/bin\/sh: npm: command not found»/);
  assert.equal(list[0]!.status, "Backlog");
  // Five more runs with it, and the card is still one, with nothing written on it.
  const before = (await raw.query(`select count(*)::int as n from events where task_key = $1`, [list[0]!.key])).rows[0].n;
  for (let i = 0; i < 5; i++) await runOnce(stream([RECORDED.tool_missing!, RECORDED.tool_missing!]));
  list = await cards();
  assert.equal(list.length, 1);
  assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1`, [list[0]!.key])).rows[0].n, before, "no note per occurrence");
  assert.deepEqual(await raiseEnvCards(db, project, { env, language: "es" }), [
    { kind: "tool_missing", action: "kept", key: list[0]!.key },
  ]);
  // Another kind that repeats gets its own card; the refusals were seen in one run only.
  await runOnce(stream([RECORDED.test_timeout!]));
  await runOnce(stream([RECORDED.test_timeout!]));
  list = await cards();
  assert.deepEqual(list.map((c) => c.title.split(": ")[1]!).sort((a, b) => a.localeCompare(b)), ["Faltó un programa en la máquina", "Las pruebas se quedaron sin tiempo"]);
  // The same kind in another project is that project's own card.
  await raw.query(`insert into agent_runs (agent_id, project_id, role, status, summary, ended_at, env_failures) select $1, $2, 'taller', 'ok', 'ok', now(), '{"tool_missing": 1}'::jsonb from generate_series(1, 2)`, [builder, other.id]);
  const there = await raiseEnvCards(db, other, { env, language: "es" });
  assert.deepEqual(there.map((c) => [c.kind, c.action]), [["tool_missing", "raised"]]);
  assert.equal((await cards()).filter((c) => c.title.startsWith(`Tropiezo que se repite en ${other.title}:`)).length, 1);
  // What the operator reads is plain: no ticket keys, no branch names.
  for (const c of await cards()) assert.doesNotMatch(`${c.title} ${c.summary}`, /PLA-|sandbox|branch|env_failures|tool_missing/);
});

test("a closed card comes back only when the kind repeats again after it was closed", async () => {
  const [card] = (await cards()).filter((c) => c.title === `Tropiezo que se repite en ${project.title}: Faltó un programa en la máquina`);
  await raw.query(`update tasks set status = 'Done', resolved_at = now() where key = $1 and project_id = $2`, [card!.key, project.id]);
  assert.deepEqual((await raiseEnvCards(db, project, { env, language: "es", kinds: ["tool_missing"] })), [], "nothing new since it was closed");
  await runOnce(stream([RECORDED.tool_missing!]));
  assert.equal((await cards()).filter((c) => c.status !== "Done" && c.title === card!.title).length, 0, "once since: not a repeat yet");
  await runOnce(stream([RECORDED.tool_missing!]));
  const again = (await cards()).filter((c) => c.status !== "Done" && c.title === card!.title);
  assert.equal(again.length, 1);
  assert.equal(again[0]!.summary, "2 veces en 2 corridas de los últimos 7 días");
});

test("check 2: Máquinas reads the counts by kind, with what the lane and the photo pass already marked", async () => {
  const task = (await raw.query(`select id, key from tasks where project_id = $1 limit 1`, [project.id])).rows[0] as { id: string; key: string };
  const actor = JSON.stringify({ agent: "qa", session_id: "qa-lane" });
  const ev = (type: string, payload: Json) => raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, $4, $5, $6)`, [project.id, task.id, task.key, type, actor, JSON.stringify(payload)]);
  await ev("qa.retry", { lane_id: "l1", step: "checks", n: 1, machine: true });
  await ev("qa.retry", { lane_id: "l1", step: "checks", n: 2, machine: true });
  await ev("qa.error", { lane_id: "l1", step: "checks", machine: true, tries: 3 });
  await ev("qa.error", { lane_id: "l2", step: "checks", reason: "a rule" }); // not the machine's
  await ev("probador.pass", { ok: false, error: "the copy never answered", machine: true });
  await ev("probador.pass", { ok: false, error: "a blank page", machine: false }); // the delivery's own
  await ev("probador.pass", { ok: true });
  // An old run, outside the window, is not counted.
  await raw.query(`insert into agent_runs (agent_id, project_id, role, status, summary, ended_at, env_failures) values ($1, $2, 'taller', 'ok', 'ok', now() - interval '${ENV_FAILURE_DAYS + 1} days', '{"no_browser": 9}'::jsonb)`, [builder, project.id]);
  const read = await envFailuresRead(db, project, { env, language: "es" });
  assert.equal(read.project, project.slug);
  assert.equal(read.days, 7);
  const by = Object.fromEntries(read.kinds.map((k: Json) => [k.kind, k]));
  assert.equal(by.checks_cut.count, 3);
  assert.equal(by.copy_start.count, 1);
  assert.equal(by.tool_missing.count, 15); // 2 + 1 + 5×2 + 1 + 1
  assert.equal(by.tool_missing.times, 9);
  assert.equal(by.test_timeout.count, 2);
  assert.equal(by.denied.count, 1);
  assert.equal(by.no_browser, undefined);
  assert.ok(by.tool_missing.card, "its card is open");
  assert.equal(by.denied.card, null);
  assert.equal(read.kinds[0]!.kind, "tool_missing", "the largest first");
  assert.equal(read.total, 22);
  // The lane's cuts repeated, so the next look raises their card too, once.
  const raised = await raiseEnvCards(db, project, { env, language: "es", kinds: ["checks_cut", "copy_start"] });
  assert.deepEqual(raised.map((c) => [c.kind, c.action]), [["checks_cut", "raised"]]);
  // The lines the screen shows, in plain Spanish.
  const t = tropiezoLines(read, "es");
  assert.equal(t.total, 22);
  assert.deepEqual(t.lines[0], { kind: "tool_missing", name: "Faltó un programa en la máquina", count: "15 veces", times: "en 9 corridas", noted: true });
  assert.deepEqual(t.lines.find((l: Json) => l.kind === "denied"), { kind: "denied", name: "Se le negó un comando", count: "1 vez", times: "en 1 corrida", noted: false });
  assert.equal(TROPIEZO_WORDS.es.chip(22), "22 tropiezos de la máquina");
  assert.equal(TROPIEZO_WORDS.es.chip(1), "1 tropiezo de la máquina");
  // A project with nothing reads empty.
  const none = await envFailuresRead(db, { id: "00000000-0000-0000-0000-000000000000", slug: "zz", title: "ZZ" }, { env });
  assert.deepEqual(none, { project: "zz", days: 7, total: 0, kinds: [] });
  assert.deepEqual(tropiezoLines(none, "es"), { lines: [], more: 0, total: 0 });
  assert.deepEqual(tropiezoLines(undefined, "es"), { lines: [], more: 0, total: 0 });
});

test("check 2: the words, in both languages, name every kind and carry no ticket keys or code words", () => {
  for (const lang of ["es", "en"] as const) {
    const w = TROPIEZO_WORDS[lang];
    assert.deepEqual(new Set(Object.keys(w.kind)), new Set(TROPIEZO_KINDS), lang);
    const said = [...Object.values(w.kind), w.title, w.aside(7), w.none, w.count(2), w.times(2), w.chip(2), w.note, w.noted, w.more(2), w.card.title("Mi tienda", w.kind.denied), w.card.summary(3, 2, 7), w.card.scope("Mi tienda", w.kind.denied, 3, 2, 7), w.card.check].join(" ");
    assert.doesNotMatch(said, /PLA-|sandbox|\bbranch\b|\brama\b|env_|stderr|stdout|PATH|\.env/, lang);
  }
  // More kinds than rows: the rest is one line.
  const many = { kinds: (TROPIEZO_KINDS as string[]).map((kind, i) => ({ kind, count: 20 - i, times: 1, last_at: null, card: null })) };
  const t = tropiezoLines(many, "es");
  assert.equal(t.lines.length, TROPIEZO_ROWS);
  assert.equal(t.more, TROPIEZO_KINDS.length - TROPIEZO_ROWS);
  assert.equal(TROPIEZO_WORDS.es.more(t.more), `y ${t.more} tipos más`);
  assert.equal(tropiezoLines({ kinds: [{ kind: "unknown_kind", count: 3, times: 1, last_at: null, card: null }] }, "es").total, 0, "a kind this screen does not know is left out");
});

test("the wiring: the runner stores and raises, Máquinas has the read and shows it, the migration is additive", () => {
  const read = (p: string) => readFileSync(path.join(import.meta.dirname, "..", p), "utf8");
  const run = read("src/runner/runner.ts");
  assert.match(run, /const envFailures = envFailuresOf\(toolFailures\);/);
  assert.match(run, /if \(envFailures\) await raiseEnvCards\(db, project,/);
  const api = read("src/api/maquinas.ts");
  assert.match(api, /maquinasRoutes\.get\("\/:slug\/maquinas\/tropiezos"/);
  assert.match(api, /card: k\.card \? "open" : null/, "the card's key is not sent to the screen");
  // PLA-I72-5: the canvas moved the tropiezos into the Esta Mac drawer; its pill carries the count.
  const screen = read("ui/src/components/corriente/maquinas.tsx");
  assert.match(screen, /api\.tropiezos\(s\)/);
  assert.match(screen, /TROPIEZO_WORDS\)\.chip\(trop!\.total\)/);
  const drawers = read("ui/src/components/corriente/maquinas-cajones.tsx");
  assert.match(drawers, /<Tropiezos read=\{trop\} \/>/);
});
