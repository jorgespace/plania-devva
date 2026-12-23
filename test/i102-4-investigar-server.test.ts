// PLA-I102-4 (PLA-IDEA46): «Sigue investigando» on the server. A question on an idea keeps a consulta for the project's
// Research seat, tied to the idea; its run is queued with the idea's marker, read-only, with Research's question prompt;
// answer_consulta stores the answer and its links; the idea's stage never moves; a built idea is refused; a busy seat
// or a stage run on the idea leaves the question queued. Throwaway DB, an injected runner (no real claude), fake values.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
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
const { ensureMember } = await import("../src/runner/team.js");
const runner = await import("../src/runner/runner.js");
const consultas = await import("../src/pedidos/consultas.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i102-4-"));
const repo = path.join(scratch, "repo-micasa");
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = (url: string, body: Json, headers: Record<string, string> = jorge()) => app.request(url, { method: "POST", headers, body: JSON.stringify(body) });
const id = async (table: string, slug: string) => (await raw.query(`select id from ${table} where slug = $1`, [slug])).rows[0].id as string;
const stageOf = async (key: string) => (await raw.query(`select stage from tasks where key = $1`, [key])).rows[0].stage as string;
const investigar = (key: string, question: string) => post(`/api/company/projects/micasa/ideas/${key}/investigar`, { question });
const detail = async (key: string) => {
  const res = await app.request(`/api/company/projects/micasa/ideas/${key}`, { headers: jorge() });
  assert.equal(res.status, 200);
  return (await res.json()) as Json;
};
const newIdea = async (text: string) => {
  const res = await post("/api/company/projects/micasa/ask", { text, mode: "forma" });
  assert.equal(res.status, 201, await res.clone().text());
  const key = ((await res.json()) as Json).key as string;
  await raw.query(`delete from agent_runs`);
  return key;
};
const ask = async (key: string, question: string) => {
  const res = await investigar(key, question);
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()) as Json;
};

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
  finish(): void {
    const result = { type: "result", subtype: "success", is_error: false, num_turns: 2, session_id: "sess-i102-4", result: "OK", modelUsage: { "claude-opus-5-5": { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } };
    this.stdout.write(`${JSON.stringify(result)}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", 0, null));
  }
}
function fakes() {
  const spawned: (FakeChild & { args: string[]; cwd: string; settings: string })[] = [];
  let n = 90_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "micasa", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "worktrees"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[]) => {
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
      if (args[0] === "rev-parse" && args[1] === "--short") return { code: 0, stdout: "92111e1\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    spawn: (_bin: string, args: string[], opts: { cwd: string }) => {
      const child = new FakeChild(++n) as FakeChild & { args: string[]; cwd: string; settings: string };
      child.args = args;
      child.cwd = opts.cwd;
      child.settings = readFileSync(args[args.indexOf("--settings") + 1]!, "utf8");
      spawned.push(child);
      return child;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
  };
  return { deps, spawned };
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  mkdirSync(repo, { recursive: true });
  const [p] = (await raw.query(`select id, slug, title from projects where slug = 'micasa'`)).rows;
  await ensureMember(db, p, "research", { reportsTo: "ceo", note: "test" });
  const actor = JSON.stringify({ agent: "test", session_id: "s" });
  for (const [title, md] of [["Prompt: Research", "# Research"], ["Prompt: Product owner", "# PO"]]) await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, $2, $3, $4)`, [p.id, title, md, actor]);
  await raw.query(`insert into goals (project_id, title) values ($1, 'Lanzar la beta')`, [p.id]);
  await raw.query(`update projects set settings = coalesce(settings, '{}'::jsonb) || $1::jsonb where slug = 'micasa'`, [JSON.stringify({ local: { repo_path: repo } })]);
});

beforeEach(async () => {
  await runner.waitForAllRuns();
  runner.resetRunnerForTests();
  await raw.query(`delete from agent_runs`);
  await raw.query(`delete from run_locks`).catch(() => undefined);
  await raw.query(`delete from consultas`);
  await raw.query(`update runner_settings set company_paused = false, max_concurrent = 2, cooldown_minutes = 0`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
  // The loop queues the PO's stage run on each new idea; its seat is paused here so only Research's question runs.
  await raw.query(`update agents set paused_at = now() where slug = 'po-micasa'`);
  await raw.query(`delete from plan_readings`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 10, now() + interval '3 hours')`);
});

after(async () => {
  await runner.waitForAllRuns();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("I102-4 #1: a question on an idea keeps a consulta for Research, queues its run with the idea's marker, and moves nothing", async () => {
  const key = await newIdea("Un reloj bajo el bote que dé tensión.");
  const stage = await stageOf(key);
  const out = await ask(key, "¿Cómo reparte otro juego los puntos por rapidez?");
  assert.equal(out.key, key);
  assert.equal(out.wake, "queued");
  const runs = (await raw.query(`select r.id, r.task_key, r.lane, r.reason, a.slug from agent_runs r join agents a on a.id = r.agent_id where r.status = 'queued'`)).rows;
  assert.equal(runs.length, 1, JSON.stringify(runs));
  assert.equal(runs[0].slug, "research-micasa");
  assert.equal(runs[0].lane, "consulta");
  assert.equal(runs[0].task_key, null, "the idea's stage run is not this one");
  assert.equal(consultas.ideaKeyOfReason(runs[0].reason), key);
  assert.equal(consultas.consultaIdOf(runs[0].reason), out.consulta);
  const ev = (await raw.query(`select task_key, payload from events where type = 'idea.consulta'`)).rows;
  assert.deepEqual([ev[0].task_key, ev[0].payload.consulta_id], [key, out.consulta]);
  assert.equal(await stageOf(key), stage, "the stage does not move");
  const d = await detail(key);
  assert.equal(d.consultas.length, 1);
  assert.deepEqual({ ...d.consultas[0], at: "x" }, { id: out.consulta, question: "¿Cómo reparte otro juego los puntos por rapidez?", state: "waiting", answer: null, sources: [], at: "x", answered_at: null });
  // Preguntar's own list leaves it out: it lives on the idea's desk.
  const res = await app.request(`/api/company/projects/micasa/consultas`, { headers: jorge() });
  assert.deepEqual(((await res.json()) as Json).consultas, []);
});

test("I102-4 #2: Research's run is read-only, gets the idea's question prompt, and keeps no session", async () => {
  const key = await newIdea("Un reloj que se pueda apagar.");
  const out = await ask(key, "¿Hace falta poder apagarlo por accesibilidad?");
  const f = fakes();
  const d = await runner.drainQueue(db, new Date(), f.deps as never);
  assert.equal(d.started, 1, JSON.stringify((await raw.query(`select status, summary, held_code from agent_runs`)).rows));
  const child = f.spawned[0]!;
  const prompt = child.args[1]!;
  assert.match(prompt, /Research on project micasa/);
  assert.match(prompt, new RegExp(`about the idea ${key}`));
  assert.match(prompt, new RegExp(`get_task \\{project: "micasa", key: "${key}"\\}`));
  assert.match(prompt, /«¿Hace falta poder apagarlo por accesibilidad\?»/);
  assert.match(prompt, /contradicts one of the idea's assumptions/);
  assert.match(prompt, /do not move the idea's stage/);
  assert.match(prompt, new RegExp(`answer_consulta \\{project: "micasa", id: "${out.consulta}", short, why, links`));
  const deny = (JSON.parse(child.settings) as { permissions: { deny: string[] } }).permissions.deny;
  for (const rule of ["Edit", "Write", "Bash(git commit*)", "Bash(rm*)", "mcp__plania__deliver_stage", "mcp__plania__attach_doc", "mcp__plania__set_task"]) assert.ok(deny.includes(rule), rule);
  assert.ok(!child.args.includes("--resume"));
  assert.equal((await detail(key)).consultas[0].state, "running");
  for (const c of f.spawned) c.finish();
  await runner.waitForAllRuns();
  assert.equal(Number((await raw.query(`select count(*) from agent_sessions a join agents s on s.id = a.agent_id where s.slug = 'research-micasa'`)).rows[0].count), 0);
  assert.equal((await detail(key)).consultas[0].state, "failed", "ended without answer_consulta");
});

test("I102-4 #3: answer_consulta stores Research's answer and links; only that seat or its run may answer; the stage stays", async () => {
  const key = await newIdea("Puntos extra por rapidez.");
  const stage = await stageOf(key);
  const out = await ask(key, "¿Cómo reparte otro juego los puntos por rapidez?");
  const runId = (await raw.query(`select run_id from consultas where id = $1`, [out.consulta])).rows[0].run_id as string;
  const answer = {
    project: "micasa",
    id: out.consulta,
    short: "Da más puntos a quien contesta antes. ¿Cuántos? La mitad al final.",
    why: ["Contradice el supuesto de que todos ganan lo mismo."],
    links: [{ line: "Ayuda del juego: puntos", url: "https://example.com/puntos" }, { line: "Una nota sin dirección" }, { line: "Dirección rara", url: "javascript:alert(1)" }],
    sure: "seen" as const,
  };
  await assert.rejects(consultas.answerConsulta(db, answer, { agent: "po-micasa", session_id: "x" }), (e: { code?: string }) => e.code === "CONSULTA_FORBIDDEN");
  await consultas.answerConsulta(db, answer, { agent: "plania-runner", session_id: `run-${runId.slice(0, 8)}` });
  const [c] = (await detail(key)).consultas;
  assert.equal(c.state, "answered");
  assert.equal(c.answer, "Da más puntos a quien contesta antes. ¿Cuántos? La mitad al final.\nContradice el supuesto de que todos ganan lo mismo.");
  assert.ok(!/Pídelo como pedido/.test(c.answer), "a question about an idea gets no Preguntar data-question step");
  assert.deepEqual(c.sources, [{ line: "Ayuda del juego: puntos", url: "https://example.com/puntos" }, { line: "Una nota sin dirección", url: null }, { line: "Dirección rara", url: null }]);
  assert.ok(c.answered_at);
  assert.equal(await stageOf(key), stage);
});

test("I102-4 #4: a built, promoted or closed idea is refused; the route is the owner's screen only", async () => {
  const key = await newIdea("Algo que ya se construye.");
  const bearer = await post(`/api/company/projects/micasa/ideas/${key}/investigar`, { question: "¿Algo?" }, { Authorization: "Bearer x", "Content-Type": "application/json" });
  assert.equal(bearer.status, 403);
  const anon = await post(`/api/company/projects/micasa/ideas/${key}/investigar`, { question: "¿Algo?" }, { "Content-Type": "application/json" });
  assert.equal(anon.status, 401);
  assert.equal((await investigar(key, "x".repeat(501))).status, 400);
  assert.equal((await investigar("MIC-NOPE", "¿Algo?")).status, 404);
  const t = (await raw.query(`select id, project_id from tasks where key = $1`, [key])).rows[0];
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, 'pedido.construir', '{"agent":"owner","session_id":"web","machine":"screen"}', '{}')`, [t.project_id, t.id, key]);
  const built = await investigar(key, "¿Algo más?");
  assert.equal(built.status, 409);
  assert.equal(((await built.json()) as Json).error, "IDEA_BUILT");
  const other = await newIdea("Otra idea.");
  await raw.query(`update tasks set promoted_to = 'MIC-I9' where key = $1`, [other]);
  assert.equal(((await (await investigar(other, "¿Algo?")).json()) as Json).error, "IDEA_BUILT");
  await raw.query(`update tasks set promoted_to = null, status = 'Done' where key = $1`, [other]);
  assert.equal(((await (await investigar(other, "¿Algo?")).json()) as Json).error, "IDEA_CLOSED");
  assert.equal(Number((await raw.query(`select count(*) from consultas`)).rows[0].count), 0, "nothing kept");
});

test("I102-4 #5: a busy Research seat, or a stage run on the idea, leaves the question queued; a seat answering one starts nothing else", async () => {
  const key = await newIdea("Un reloj por equipos.");
  const project = await id("projects", "micasa");
  const research = await id("agents", "research-micasa");
  const live = async (agent: string, taskKey: string | null, workKey: string, lane = "work", reason: string | null = null) =>
    (await raw.query(`insert into agent_runs (agent_id, project_id, role, status, summary, started_at, lane, work_key, task_key, reason) values ($1, $2, 'research', 'running', 'running', now(), $3, $4, $5, $6) returning id`, [agent, project, lane, workKey, taskKey, reason])).rows[0].id as string;
  // The seat works on another idea: the question waits.
  const busy = await live(research, "MIC-IDEA99", "task:MIC-IDEA99");
  const out = await ask(key, "¿Alcanzan 5 s por equipos?");
  let f = fakes();
  assert.equal((await runner.drainQueue(db, new Date(), f.deps as never)).started, 0);
  const held = (await raw.query(`select status, held_code from agent_runs r join consultas c on c.run_id = r.id where c.id = $1`, [out.consulta])).rows[0];
  assert.deepEqual([held.status, held.held_code], ["queued", "agent_cap"]);
  assert.equal((await detail(key)).consultas[0].state, "waiting");
  // The seat is free but the PO runs a stage on this idea: still waits.
  await raw.query(`update agent_runs set status = 'ok', ended_at = now() where id = $1`, [busy]);
  const po = await id("agents", "po-micasa");
  await raw.query(`delete from agent_runs where status = 'queued' and work_key = $1`, [`task:${key}`]);
  const stageRun = await live(po, key, `task:${key}`);
  assert.equal((await runner.drainQueue(db, new Date(), f.deps as never)).started, 0);
  assert.equal((await raw.query(`select held_code from agent_runs r join consultas c on c.run_id = r.id where c.id = $1`, [out.consulta])).rows[0].held_code, "lock");
  // Both done: it starts.
  await raw.query(`update agent_runs set status = 'ok', ended_at = now() where id = $1`, [stageRun]);
  f = fakes();
  assert.equal((await runner.drainQueue(db, new Date(), f.deps as never)).started, 1);
  // While it runs, the seat's own stage work waits.
  await raw.query(`insert into agent_runs (agent_id, project_id, role, status, summary, lane, work_key, task_key, trigger) values ($1, $2, 'research', 'queued', 'queued', 'work', 'task:MIC-IDEA98', 'MIC-IDEA98', 'owner')`, [research, project]);
  const f2 = fakes();
  await runner.drainQueue(db, new Date(), f2.deps as never);
  assert.equal(f2.spawned.length, 0);
  assert.equal((await raw.query(`select held_code from agent_runs where work_key = 'task:MIC-IDEA98'`)).rows[0].held_code, "agent_cap");
  for (const c of [...f.spawned, ...f2.spawned]) c.finish();
  await runner.waitForAllRuns();
});

test("I102-4 #6: a project with no Research seat refuses the question and keeps nothing", async () => {
  const key = await newIdea("Una idea sin quien investigue.");
  await raw.query(`update agents set adapter = 'none' where slug = 'research-micasa'`);
  try {
    const res = await investigar(key, "¿Alguien lo mira?");
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as Json).error, "NO_RESEARCH_SEAT");
    assert.equal(Number((await raw.query(`select count(*) from consultas`)).rows[0].count), 0);
  } finally {
    await raw.query(`update agents set adapter = 'claude_code' where slug = 'research-micasa'`);
  }
});
