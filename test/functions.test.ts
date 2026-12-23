// PLA-I86-1 (fork PLA-I3-12): four functions instead of ten seats (docs/functions.md). Against the throwaway
// plania_test_<hash> database, with fake git, a fake Claude process and no network:
//   - the kit's four functions: prompt sets and tool allow-lists, every tool a registered one, none a tool the
//     function must never have;
//   - settings.crew: owner-only, the screen switches it and the project's function seats are made in the same write;
//   - who takes the work on the four functions: the function that replaces the role, the tender for a cadence wake, the
//     verifier for the QA lane; no run of the ten roles is queued;
//   - check 2: a function's run is offered its allow-list and nothing else of Plania's tools, while the server keeps
//     serving every tool;
//   - check 3: the judge rule (judgeRefusal) and the QA lane, which ends with no verdict for a run it refuses;
//   - check 4: a project left on the ten roles, or switched back, picks the same seats and starts the same command line.
// PLA-I93: the world's verifier writes and the loop's behaviour-to-delivery check went with El mundo.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
// The repo's own kit: the four functions are data in it (kit/functions/).
process.env.PLANIA_KIT_DIR = path.join(ROOT, "kit");
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_PROMPTS_PROJECT = "obra";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-functions-"));
const { makeDb } = await import("../src/db/client.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { serviceAgent, enqueueWake } = await import("../src/runner/events.js");
const { qaAgentOf, sweepQa, QA_WORDS } = await import("../src/runner/qa.js");
const { runSession, legacyRunSession } = await import("../src/runner/run-session.js");
const { roleOf, isFunctionSeat, RUNNER_ROLES } = await import("../src/runner/limits.js");
const { defaultSkills } = await import("../src/runner/kit.js");
const { sealedKindOf } = await import("../src/runner/sealed.js");
const { judgeRefusal, judgesAsVerifier } = await import("../src/runner/judge.js");
const { seatForRole } = await import("../src/runner/function-seats.js");
const fns = await import("../src/runner/functions.js");
const runner = await import("../src/runner/runner.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");
const { claudeArgs, userPrompt } = runner;

type Json = Record<string, any>;
const ACTOR = { agent: "test", session_id: "functions-test" };
const LEGACY = ["po-obra", "research-obra", "artist-obra", "taller-obra", "qa-obra"];
// Tools that land, publish, change who works or what the owner decides: no function gets one.
const NEVER = ["set_project", "set_env", "set_agent", "assign", "wake_agent", "create_company_project", "answer", "answer_delegated", "answer_consulta", "propose_seat", "waive_check", "batch"];

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let allTools: string[];
const clients: Client[] = [];

const project = async (): Promise<Json> => (await raw.query(`select * from projects where id = $1`, [pid])).rows[0];
const projectRef = async () => {
  const p = await project();
  return { id: p.id as string, slug: p.slug as string, title: p.title as string, settings: p.settings, version: p.version as number };
};
const agentBySlug = async (slug: string) => (await sqlDb().query.agents.findFirst({ where: (a, { eq }) => eq(a.slug, slug) }))!;
const seatSlugs = async (): Promise<string[]> =>
  (await raw.query(`select slug from agents where project_id = $1 and role_template in ('planner','worker','verifier','tender') order by slug`, [pid])).rows.map((r) => r.slug);
const runOf = async (id: string): Promise<Json> => (await raw.query(`select r.*, a.slug as agent_slug from agent_runs r join agents a on a.id = r.agent_id where r.id = $1`, [id])).rows[0];
const endRuns = () => raw.query(`update agent_runs set status = 'ok', ended_at = now() where status in ('queued','starting','running')`);

async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = runId ? { tokenId: "00000000-0000-4000-8000-00000000000b", agent: "test", machine: "test-mac", scopes: ["read", "write"] as never, runId } : undefined;
  await createMcpServer(db, { identity: identity as never, scopes: ["read", "write"] as never }).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  await c.connect(clientSide);
  clients.push(c);
  return c;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  allTools = await fns.planiaToolNames();
  // Only this file's project runs: the seeded ones are paused, and no other runner agent is live.
  await raw.query(`update projects set runs_paused = true`);
  await raw.query(`update agents set status = 'retired' where adapter = 'claude_code'`);
  pid = (await raw.query(`insert into projects (slug, title, key_prefix, runs_paused) values ('obra', 'Obra', 'OBR', false) returning id`)).rows[0].id;
  for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) {
    await raw.query(`insert into docs (project_id, title, markdown, actor) values ($1, $2, $3, $4)`, [pid, `Prompt: ${t}`, `# ${t}\nNever main.`, JSON.stringify(ACTOR)]);
  }
  await raw.query(`insert into goals (project_id, title, why) values ($1, 'Reservas en línea', '')`, [pid]);
  await raw.query(`insert into runner_settings (id) values (1) on conflict do nothing`);
  await raw.query(`update runner_settings set company_paused = false, cooldown_minutes = 0, max_concurrent = 4, guard_override = true`);
  await raw.query(`delete from plan_readings`);
  await raw.query(`insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at) values (now(), 'stream', 'allowed', 5, 5, now() + interval '3 hours')`);
  // The ten roles' team, as every project has it today.
  const proj = { id: pid, slug: "obra", title: "Obra" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  mkdirSync(path.join(scratch, "repo"), { recursive: true });
  await raw.query(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $2::text)) where id = $1`, [pid, path.join(scratch, "repo")]);
});

after(async () => {
  await runner.waitForAllRuns();
  for (const c of clients) await c.close().catch(() => undefined);
  await closeDb();
  await raw.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- The kit

test("I86-1: the tool list is read from the server with no database at all", async () => {
  // createMcpServer reads nothing while registering (personalize reads only the owner's name), so a run can be told
  // its tools before it starts. A throwing db proves it: any query would fail the listing.
  const poisoned = new Proxy({}, { get: () => { throw new Error("no database while registering"); } });
  const server = createMcpServer(poisoned as never);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const names = (await client.listTools()).tools.map((t) => t.name);
  await client.close();
  assert.deepEqual([...names].sort(), [...allTools].sort());
  assert.ok(allTools.length > 50, `${allTools.length} tools`);
});

test("I86-1: the kit defines the four functions: a prompt each, a short allow-list of tools, and nothing they must never have", () => {
  const defs = fns.functionDefs();
  assert.deepEqual(Object.keys(defs).sort(), [...fns.FUNCTION_NAMES].sort());
  const skills = new Set(readdirSync(path.join(ROOT, "kit", "skills")));
  const replaced = new Map<string, string>();
  for (const name of fns.FUNCTION_NAMES) {
    const d = defs[name]!;
    assert.ok((RUNNER_ROLES as readonly string[]).includes(d.runs_as), `${name} runs as a runner role`);
    for (const r of d.replaces) {
      assert.ok((RUNNER_ROLES as readonly string[]).includes(r), `${name} replaces ${r}, a runner role`);
      assert.equal(replaced.get(r), undefined, `${r} is replaced by one function only`);
      replaced.set(r, name);
    }
    for (const s of d.skills) assert.ok(skills.has(s), `${name}: the skill ${s} is in kit/skills`);
    assert.ok(d.tools.length >= 6 && d.tools.length <= 11, `${name}: about eight tools (${d.tools.length})`);
    for (const t of d.tools) assert.ok(allTools.includes(t), `${name}: ${t} is a tool the server registers`);
    for (const t of NEVER) assert.ok(!d.tools.includes(t), `${name} never gets ${t}`);
    assert.deepEqual(defaultSkills(name), d.skills, `${name}: its default skills come from functions.json`);
    // The prompt names no Plania tool its run is not offered.
    const prompt = fns.functionPrompt(name)!;
    assert.ok(prompt.markdown.startsWith(`# Function: ${d.title}`), `${name}: the prompt starts with its title`);
    assert.match(prompt.version, /^git:[0-9a-f]{12}$/);
    for (const [, word] of prompt.markdown.matchAll(/`([a-z_]+)`/g)) {
      if (allTools.includes(word!)) assert.ok(d.tools.includes(word!), `${name}'s prompt names ${word}, which is not on its allow-list`);
    }
  }
  // Every role but Asistente (the company's own) has a function that takes its work.
  assert.deepEqual(RUNNER_ROLES.filter((r) => !replaced.has(r)), ["asistente"]);
  // The planner never codes or opens a pull request; the worker never gets the verifier's tools; the verifier never builds.
  for (const t of ["open_pr", "finish", "add_result"]) assert.ok(!defs.planner!.tools.includes(t), `planner: ${t}`);
  for (const t of ["open_pr", "finish", "start", "claim", "add_result", "set_task", "create_task"]) assert.ok(!defs.verifier!.tools.includes(t), `verifier: ${t}`);
  // PR #21's tender: no create_task yet (step 19 adds it).
  // PLA-I86-8: the tender proposes documents' corrections and tidy-ups as ordinary tickets (create_task), never more.
  for (const t of ["open_pr", "finish", "start", "claim"]) assert.ok(!defs.tender!.tools.includes(t), `tender: ${t}`);
  assert.ok(defs.tender!.tools.includes("create_task"), "tender: create_task, for its proposals");
  // PLA-I93-4: the verifier reviews from the outside and never builds.
  assert.match(fns.functionPrompt("verifier")!.markdown, /You never saw the build/);
});

test("I86-1: offeredTools: the allow-list is offered, every other registered tool is named disallowed, nothing is lost", () => {
  for (const name of fns.FUNCTION_NAMES) {
    const def = fns.functionDefs()[name]!;
    const o = fns.offeredTools(def, allTools);
    assert.deepEqual(o.allowed.map((t) => t.replace(fns.PLANIA_TOOL_PREFIX, "")).sort(), def.tools.filter((t) => allTools.includes(t)).sort());
    assert.equal(o.allowed.length + o.disallowed.length, allTools.length);
    assert.ok(o.allowed.every((t) => !o.disallowed.includes(t)));
  }
  assert.deepEqual(fns.offeredTools({ tools: ["get_task", "not_a_tool"] }, ["get_task", "start"]), { allowed: ["mcp__plania__get_task"], disallowed: ["mcp__plania__start"] });
  // The flags go on the command line only when given: a run of the ten roles carries none.
  const base = { prompt: "p", settingsPath: "/s", mcpConfigPath: "/m", systemPromptPath: null, maxTurns: 5, resume: null };
  const plain = claudeArgs(base as never);
  assert.equal(plain.includes("--allowedTools"), false);
  assert.equal(plain.includes("--disallowedTools"), false);
  const fn = claudeArgs({ ...base, allowedTools: ["mcp__plania__get_task"], disallowedTools: ["mcp__plania__start", "mcp__plania__set_task"] } as never);
  assert.equal(fn[fn.indexOf("--allowedTools") + 1], "mcp__plania__get_task");
  assert.equal(fn[fn.indexOf("--disallowedTools") + 1], "mcp__plania__start,mcp__plania__set_task");
});

test("I86-1: a function's prompt leaves out the lines naming tools it is not offered", () => {
  const input = { agent: "Verifier Obra", role: "qa", project: { slug: "obra", title: "Obra", startBranch: "sandbox" }, goal: null, task: { key: "OBR-9", title: "x" }, workspace: null, sessionId: "run-0123456789abcdef" };
  const plain = userPrompt(input as never);
  assert.match(plain, /thread_post/);
  assert.match(plain, /open the ticket with start/);
  for (const fn of ["verifier", "tender"]) {
    const p = userPrompt({ ...input, fn } as never);
    assert.doesNotMatch(p, /thread_post/);
    assert.match(p, /never call start or claim on it/);
  }
  const worker = userPrompt({ ...input, role: "taller", fn: "worker" } as never);
  assert.doesNotMatch(worker, /thread_post/);
  assert.match(worker, /open the ticket with start/);
  assert.match(userPrompt({ ...input, task: null, fn: "planner" } as never), /the next step your function owns/);
});

// ---- Check 4 first: on the ten roles, before any switch

test("I86-1 check 4: a project on the ten roles picks its role seats, and no function seat exists", async () => {
  const p = await projectRef();
  assert.equal(fns.crewOf(p.settings), "roles");
  assert.deepEqual(await seatSlugs(), []);
  assert.equal((await serviceAgent(db, "taller", p))!.slug, "taller-obra");
  assert.equal((await serviceAgent(db, "qa", p))!.slug, "qa-obra");
  assert.equal((await serviceAgent(db, "product-owner", p))!.slug, "po-obra");
  const out = (await enqueueWake(db, { agent: await agentBySlug("taller-obra"), project: p, taskKey: null, reason: "by hand", trigger: "owner" })) as Json;
  assert.equal(out.kind, "queued", JSON.stringify(out));
  const run = await runOf(out.runId);
  assert.equal(run.agent_slug, "taller-obra");
  assert.equal(run.function, null);
  assert.equal(run.role, "taller");
  await endRuns();
});

// ---- The setting

test("I86-1: settings.crew is the owner's: an agent is refused, a bad value is refused, the screen switches it and the seats appear once", async () => {
  const v = (await projectRef()).version;
  const refused = (e: unknown) => (e as Json).code === "INVALID_FILTER";
  await assert.rejects(setProject(db, { project: "obra", version: v, settings: { crew: "functions" } }, { actor: ACTOR }), refused);
  await assert.rejects(setProject(db, { project: "obra", version: v, settings: { crew: null } }, { actor: ACTOR }), refused);
  await assert.rejects(setProject(db, { project: "obra", version: v, settings: { crew: "four" } }, webCtx), refused);
  assert.equal((await projectRef()).version, v, "nothing written");
  await setProject(db, { project: "obra", version: v, settings: { crew: "functions" } }, webCtx);
  const p = await projectRef();
  assert.equal(p.settings.crew, "functions");
  assert.deepEqual(await seatSlugs(), ["planner-obra", "tender-obra", "verifier-obra", "worker-obra"]);
  for (const slug of await seatSlugs()) {
    const a = await agentBySlug(slug);
    assert.equal(a.adapter, "claude_code");
    assert.equal(a.heartbeatMinutes, null, "no cadence of its own");
    assert.equal(a.projectId, pid);
    assert.equal(roleOf(a), fns.functionDefs()[a.roleTemplate as "planner"]!.runs_as);
    assert.equal(isFunctionSeat(a), true);
  }
  // The same switch again makes nothing new.
  await setProject(db, { project: "obra", version: p.version, settings: { crew: "functions", auto_done: true } }, webCtx);
  assert.equal((await seatSlugs()).length, 4);
  // The screen's Avanzado route takes it as a select, and a bad value there is refused too.
  const { AVANZADO } = await import("../src/api/settings-avanzado.js");
  assert.deepEqual(AVANZADO.crew, { key: "crew", editor: "select", options: ["roles", "functions"] });
});

test("I86-1: Equipo on the four functions reads only the function seats, by their function's name, each under the owner; on the ten roles it reads as before", async () => {
  const { projectRead } = await import("../src/api/company-org.js");
  const p0 = await projectRef();
  assert.equal(p0.settings.crew, "functions");
  const on = (await projectRead(db, "obra")).team.map((m) => [m.agent, m.template, m.puesto, m.reports_to]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  assert.deepEqual(on, [
    ["planner-obra", "planner", "Planificador", null],
    ["tender-obra", "tender", "Cuidador", null],
    ["verifier-obra", "verifier", "Verificador", null],
    ["worker-obra", "worker", "Constructor", null],
  ]);
  // Back on the ten roles: every seat the project has, as before, and a function seat keeps no function name.
  await setProject(db, { project: "obra", version: p0.version, settings: { crew: "roles" } }, webCtx);
  const off = (await projectRead(db, "obra")).team;
  for (const slug of LEGACY) assert.ok(off.some((m) => m.agent === slug), slug);
  assert.ok(off.filter((m) => m.template && ["planner", "worker", "verifier", "tender"].includes(m.template)).every((m) => m.puesto === null));
  await setProject(db, { project: "obra", version: (await projectRef()).version, settings: { crew: "functions" } }, webCtx);
});

test("I86-1: a seat slug held by another project's row leaves the work on the role seat", async () => {
  const { seatIn } = await import("../src/runner/function-seats.js");
  const other = (await raw.query(`select id, slug, title from projects where slug = 'micasa'`)).rows[0];
  await raw.query(`insert into agents (slug, name, role, kind, adapter, status) values ('worker-micasa', 'Someone', 'engineer', 'bot', 'none', 'idle')`);
  assert.equal(await seatIn(db, { id: other.id, slug: other.slug, title: other.title }, "worker"), null);
  await raw.query(`delete from agents where slug = 'worker-micasa'`);
});

// ---- Who takes the work on the four functions

test("I86-1: on the four functions each role's work goes to the function that replaces it; Asistente keeps its seat", async () => {
  const p = await projectRef();
  assert.equal((await serviceAgent(db, "taller", p))!.slug, "worker-obra");
  assert.equal((await serviceAgent(db, "product-owner", p))!.slug, "planner-obra");
  assert.equal((await serviceAgent(db, "research", p))!.slug, "planner-obra");
  assert.equal((await serviceAgent(db, "artist", p))!.slug, "planner-obra");
  assert.equal((await serviceAgent(db, "qa", p))!.slug, "verifier-obra");
  assert.equal((await qaAgentOf(db, (await raw.query(`select * from projects where id = $1`, [pid])).rows[0] as never)) === null, false);
  assert.equal((await qaAgentOf(db, (await sqlDb().query.projects.findFirst({ where: (x, { eq }) => eq(x.id, pid) }))!))!.slug, "verifier-obra", "the review lane's run is the verifier's");
  // The pure picker, from the rows given: a function seat is never picked on the ten roles, a role seat never on the four.
  const rows = await sqlDb().query.agents.findMany({ where: (a, { eq }) => eq(a.projectId, pid) });
  assert.equal(seatForRole(rows, "taller", { id: pid, settings: { crew: "functions" } })!.slug, "worker-obra");
  assert.equal(seatForRole(rows, "taller", { id: pid, settings: {} })!.slug, "taller-obra");
  assert.equal(seatForRole(rows, "asistente", { id: pid, settings: { crew: "functions" } }), null);
});

test("I86-1: work queued for the ten roles' seats goes to the functions; a cadence wake goes to the tender; no run of the ten roles", async () => {
  await endRuns();
  await raw.query(`delete from agent_runs where project_id = $1`, [pid]);
  const p = await projectRef();
  const want: Record<string, [string, string, string]> = {
    "po-obra": ["planner-obra", "planner", "product-owner"],
    "research-obra": ["planner-obra", "planner", "product-owner"],
    "artist-obra": ["planner-obra", "planner", "product-owner"],
    "taller-obra": ["worker-obra", "worker", "taller"],
    "qa-obra": ["verifier-obra", "verifier", "qa"],
  };
  for (const [legacy, [slug, fn, role]] of Object.entries(want)) {
    const out = (await enqueueWake(db, { agent: await agentBySlug(legacy), project: p, taskKey: null, reason: "by hand", trigger: "owner" })) as Json;
    assert.equal(out.kind, "queued", `${legacy}: ${JSON.stringify(out)}`);
    const run = await runOf(out.runId);
    assert.deepEqual([run.agent_slug, run.function, run.role], [slug, fn, role], legacy);
    await endRuns();
  }
  // A seat's scheduled wake is upkeep: it goes to the tender, not to the function that replaces the seat's role.
  const kept = (await enqueueWake(db, { agent: await agentBySlug("taller-obra"), project: p, taskKey: null, reason: "cadence", trigger: "cadence" })) as Json;
  assert.equal(kept.kind, "queued", JSON.stringify(kept));
  const upkeep = await runOf(kept.runId);
  assert.deepEqual([upkeep.agent_slug, upkeep.function, upkeep.role], ["tender-obra", "tender", "product-owner"]);
  // Two wakes for the same work coalesce on the function seat (the retry inside insertRun keeps the redirected seat).
  const again = (await enqueueWake(db, { agent: await agentBySlug("po-obra"), project: p, taskKey: null, reason: "cadence again", trigger: "cadence" })) as Json;
  assert.equal(again.kind, "none");
  assert.equal(again.existingRunId, kept.runId);
  await endRuns();
  const legacyIds = new Set((await raw.query(`select id from agents where slug = any($1)`, [LEGACY])).rows.map((r) => r.id));
  const runs = (await raw.query(`select * from agent_runs where project_id = $1`, [pid])).rows;
  assert.ok(runs.length >= 6, `${runs.length} runs`);
  for (const r of runs) {
    assert.ok(fns.isFunctionName(r.function), `run ${r.id} plays a function`);
    assert.ok(!legacyIds.has(r.agent_id), `run ${r.id} is not of a seat of the ten roles`);
  }
});

// ---- Check 3: who may judge

test("I86-1 check 3: a worker never judges, the run holding the card never judges, the ten roles' QA judges as before", () => {
  const worker = "11111111-2222-4333-8444-555555555555";
  const verifier = "99999999-8888-4777-8666-555555555555";
  const card = { owner: { agent: "worker-obra", session_id: runSession(worker) } };
  assert.equal(judgesAsVerifier({ role: "qa", function: null }), true);
  assert.equal(judgesAsVerifier({ role: "qa", function: "worker" }), false);
  assert.equal(judgesAsVerifier({ role: "taller", function: null }), false);
  assert.equal(judgeRefusal({ id: worker, role: "taller", function: "worker" }, card as never), "not_verifier");
  assert.equal(judgeRefusal({ id: worker, role: "qa", function: "worker" }, card as never), "not_verifier", "a worker never judges, whatever its role");
  assert.equal(judgeRefusal({ id: worker, role: "qa", function: "verifier" }, card as never), "built_by_this_run");
  assert.equal(judgeRefusal({ id: verifier, role: "qa", function: "verifier" }, card as never), null);
  assert.equal(judgeRefusal({ id: verifier, role: "qa", function: null }, card as never), null, "the ten roles' QA judges as before");
  assert.equal(judgeRefusal({ id: verifier, role: "qa", function: null }, { owner: null } as never), null);
  // A claim taken under the older 8-hex session of the same run is caught too (stricter than the fork).
  assert.equal(judgeRefusal({ id: worker, role: "qa", function: "verifier" }, { owner: { agent: "x", session_id: legacyRunSession(worker) } } as never), "built_by_this_run");
});

test("I86-1 check 3: the QA lane ends with no verdict for a run the judge rule refuses", async () => {
  const p = (await sqlDb().query.projects.findFirst({ where: (x, { eq }) => eq(x.id, pid) }))!;
  const workerSeat = await agentBySlug("worker-obra");
  const verifierSeat = await agentBySlug("verifier-obra");
  const lane = async (key: string, run: { agentId: string; role: string; fn: string | null }, holder: (runId: string) => string | null) => {
    const r = (await raw.query(`insert into agent_runs (agent_id, project_id, role, function, status, task_key, work_key, queued_at, started_at, ended_at) values ($1, $2, $3, $4, 'ok', $5, $6, now(), now(), now()) returning id`, [run.agentId, pid, run.role, run.fn, key, `task:${key}`])).rows[0].id as string;
    const h = holder(r);
    const t = (await raw.query(`insert into tasks (project_id, key, title, kind, status, work_type, owner, lease_until) values ($1, $2, 'Una entrega', 'ticket', 'In review', 'code', $3, $4) returning id`, [pid, key, h ? JSON.stringify({ agent: "x", session_id: h }) : null, h ? new Date(Date.now() + 3_600_000) : null])).rows[0].id as string;
    return (await raw.query(`insert into qa_lanes (project_id, task_id, task_key, status, run_id) values ($1, $2, $3, 'reviewing', $4) returning id`, [pid, t, key, r])).rows[0].id as string;
  };
  // A worker's run brought a "review": it is not a verifier.
  const byWorker = await lane("OBR-31", { agentId: workerSeat.id, role: "qa", fn: "worker" }, () => null);
  // A verifier's run that holds the card it reviews.
  const byHolder = await lane("OBR-32", { agentId: verifierSeat.id, role: "qa", fn: "verifier" }, (id) => runSession(id));
  await sweepQa(db, new Date(), { env: { HOME: scratch, PATH: "/usr/bin:/bin" } as never, appEnv: () => new Map<string, string>(), readLog: () => "" } as never);
  for (const id of [byWorker, byHolder]) {
    const l = (await raw.query(`select status, hold from qa_lanes where id = $1`, [id])).rows[0];
    assert.equal(l.status, "error");
    assert.equal(l.hold, QA_WORDS.es.notJudge);
  }
  assert.ok(QA_WORDS.en.notJudge.length > 20);
  await raw.query(`delete from qa_lanes where project_id = $1`, [pid]);
  await raw.query(`delete from tasks where project_id = $1 and key in ('OBR-31', 'OBR-32')`, [pid]);
  assert.equal(p.slug, "obra");
});

// ---- Check 2: what a run is offered

type Spawned = { args: string[]; child: FakeChild; systemPrompt?: string | null };
class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  finish(): void {
    this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "sess-fn", result: "OK", modelUsage: {} })}\n`);
    this.stdout.end();
    setImmediate(() => this.emit("exit", 0, null));
  }
}
const ok = { code: 0, stdout: "", stderr: "" };
function runnerDeps() {
  const spawned: Spawned[] = [];
  let n = 50_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "obra", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1", PLANIA_LOOP: "off", PLANIA_KIT_DIR: path.join(ROOT, "kit") } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "wt"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    git: async (args: string[]) => {
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(path.join(scratch, "wt")))!, { recursive: true });
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      return ok;
    },
    spawn: (_command: string, args: string[]) => {
      n += 1;
      const child = new FakeChild(n);
      const sys = args.includes("--append-system-prompt-file") ? args[args.indexOf("--append-system-prompt-file") + 1]! : null;
      spawned.push({ args, child, systemPrompt: sys && existsSync(sys) ? readFileSync(sys, "utf8") : null });
      setImmediate(() => child.finish());
      return child;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
  };
  return { deps, spawned };
}
const flag = (args: string[], name: string): string[] | null => (args.includes(name) ? args[args.indexOf(name) + 1]!.split(",") : null);

test("I86-1 check 2: each function's run is offered exactly its allow-list; every other Plania tool is named disallowed", async () => {
  await writes.createTask(db, { project: "obra", key: "OBR-40", title: "Sin comportamientos", scope: "s", checks: ["c"], status: "Ready" } as never, webCtx);
  for (const [fn, key] of [["worker", "OBR-40"], ["planner", "OBR-40"], ["verifier", "OBR-40"], ["tender", undefined]] as const) {
    // PLA-334: a planner runs as the product owner, whose run on a scoped code step ends handing it to Taller (and waking
    // Taller). Its step here is research, so the run under test is the newest one.
    await raw.query(`update tasks set status = 'Ready', work_type = $2, owner = null, owner_agent = null, lease_until = null where project_id = $1 and key = 'OBR-40'`, [pid, fn === "planner" ? "research" : "code"]);
    await endRuns();
    runner.resetRunnerForTests();
    const { deps, spawned } = runnerDeps();
    const res = await wakeAgent(db, { agent: `${fn}-obra`, taskKey: key, now: new Date(), trigger: "owner" }, { runner: deps as never });
    await runner.waitForAllRuns();
    assert.equal(spawned.length, 1, `${fn}: one run started (${JSON.stringify(res)})`);
    const { args } = spawned[0]!;
    const def = fns.functionDefs()[fn]!;
    const offered = def.tools.filter((t) => allTools.includes(t));
    assert.deepEqual(flag(args, "--allowedTools")!.sort(), offered.map((t) => `mcp__plania__${t}`).sort(), `${fn}: offered its allow-list`);
    const off = flag(args, "--disallowedTools")!;
    assert.deepEqual([...off, ...flag(args, "--allowedTools")!].sort(), allTools.map((t) => `mcp__plania__${t}`).sort(), `${fn}: every other tool named disallowed`);
    // Its prompt and skills come from the kit's function, not the role it runs as.
    const promptFile = args.includes("--append-system-prompt-file") ? args[args.indexOf("--append-system-prompt-file") + 1]! : null;
    assert.ok(!promptFile || !existsSync(promptFile) || readFileSync(promptFile, "utf8").includes(`# Function: ${def.title}`));
    // PLA-I95-5: the worker's system prompt ends with the stops it must not make; the others, which run as other
    // roles, do not get them.
    const sys = spawned[0]!.systemPrompt ?? "";
    assert.equal(sys.trimEnd().endsWith("A deny rule is deliberate: report it, do not work around it."), fn === "worker", `${fn}: endings block`);
    const run = (await raw.query(`select * from agent_runs where project_id = $1 order by queued_at desc limit 1`, [pid])).rows[0];
    assert.equal(run.function, fn);
    assert.equal(run.prompt_version, fns.functionPrompt(fn)!.version);
    assert.deepEqual((run.skills as string[]).map((s) => s.split("@")[0]), def.skills, `${fn}: the function's skills`);
  }
  // The server serves every tool to a function's run all the same: a worker's run may still call a tool off its list.
  const anyWorkerRun = (await raw.query(`select id from agent_runs where project_id = $1 and function = 'worker' limit 1`, [pid])).rows[0].id;
  const listed = (await (await mcpAs(anyWorkerRun)).listTools()).tools.map((t) => t.name).sort();
  const plain = (await (await mcpAs(null)).listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(listed, plain, "a function's run is served the same tool list as any connection with its scopes");
  for (const t of ["set_task", "create_task", "add_result"]) assert.ok(listed.includes(t), `the server still serves ${t} to a worker's run`);
});

test("I86-1: sealed runs: a verifier seat seals as a verifier, the other functions as workers, whatever role they run as", async () => {
  const all = { sealed: { runs: "all" as const } };
  const verifiers = { sealed: { runs: "verifiers" as const } };
  const run = (role: string, fn: string | null) => ({ role, fn, consulta: false, trial: false });
  assert.equal(sealedKindOf(all, run(roleOf(await agentBySlug("worker-obra"))!, "worker")), "worker");
  assert.equal(sealedKindOf(all, run(roleOf(await agentBySlug("verifier-obra"))!, "verifier")), "verifier");
  assert.equal(sealedKindOf(all, run("product-owner", "planner")), "worker");
  assert.equal(sealedKindOf(all, run("product-owner", "tender")), "worker");
  assert.equal(sealedKindOf(verifiers, run("taller", "worker")), null);
  assert.equal(sealedKindOf(verifiers, run("qa", "verifier")), "verifier");
  // A worker seat whose role were qa still seals as a worker.
  assert.equal(sealedKindOf(all, run("qa", "worker")), "worker");
  // The ten roles, as before.
  assert.equal(sealedKindOf(verifiers, run("qa", null)), "verifier");
  assert.equal(sealedKindOf(verifiers, run("taller", null)), null);
});

// ---- Check 4: switching back

test("I86-1 check 4: switched back to the ten roles, the role seats take the work again and a run is offered its role's tools", async () => {
  await setProject(db, { project: "obra", version: (await projectRef()).version, settings: { crew: null } }, webCtx);
  const p = await projectRef();
  assert.equal(fns.crewOf(p.settings), "roles");
  assert.equal((await seatSlugs()).length, 4, "the function seats stay, unused");
  assert.equal((await serviceAgent(db, "taller", p))!.slug, "taller-obra");
  assert.equal((await serviceAgent(db, "qa", p))!.slug, "qa-obra");
  // The PO pickers find the PO, never the planner whose slug sorts first.
  assert.equal((await serviceAgent(db, "product-owner", p))!.slug, "po-obra");
  const { projectPo } = await import("../src/api/company-actions.js");
  assert.equal((await projectPo(db, p))!.slug, "po-obra");
  const { poFor } = await import("../src/brief/plan.js");
  assert.equal((await poFor(db, p))!.slug, "po-obra");
  // The loop reads the function seats as function seats and never wants one on the ten roles.
  const { loadLoopState } = await import("../src/runner/loop/state.js");
  const { desired, serviceAgentOf } = await import("../src/runner/loop/model.js");
  const state = await loadLoopState(db, new Date());
  const fnSeats = new Set(state.agents.filter((a) => a.fn).map((a) => a.slug));
  for (const s of await seatSlugs()) assert.ok(fnSeats.has(s), `${s} is read as a function seat`);
  assert.equal(serviceAgentOf(state, "product-owner", pid)!.slug, "po-obra");
  assert.equal(serviceAgentOf(state, "taller", pid)!.slug, "taller-obra");
  const fnIds = new Set(state.agents.filter((a) => a.fn).map((a) => a.id));
  assert.ok(desired(state).every((w) => !fnIds.has(w.agentId)), "no function seat is wanted on the ten roles");
  // Work queued for a role seat stays on it, with no function.
  await endRuns();
  const out = (await enqueueWake(db, { agent: await agentBySlug("po-obra"), project: p, taskKey: null, reason: "by hand", trigger: "owner" })) as Json;
  assert.equal(out.kind, "queued", JSON.stringify(out));
  const queued = await runOf(out.runId);
  assert.deepEqual([queued.agent_slug, queued.function], ["po-obra", null]);
  const cad = (await enqueueWake(db, { agent: await agentBySlug("taller-obra"), project: p, taskKey: null, reason: "cadence", trigger: "cadence" })) as Json;
  assert.equal((await runOf(cad.runId)).agent_slug, "taller-obra", "a cadence wake stays on its seat");
  await endRuns();
  // A run of the ten roles starts with the role's prompt doc. PLA-I97-8: it is offered its role's list from kit/tools.json
  // (it had every tool before), every other tool named disallowed.
  await raw.query(`update tasks set status = 'Ready', owner = null, owner_agent = null, work_type = 'code', lease_until = null where project_id = $1 and key = 'OBR-40'`, [pid]);
  runner.resetRunnerForTests();
  const { deps, spawned } = runnerDeps();
  const res = await wakeAgent(db, { agent: "taller-obra", taskKey: "OBR-40", now: new Date(), trigger: "owner" }, { runner: deps as never });
  await runner.waitForAllRuns();
  assert.equal(spawned.length, 1, JSON.stringify(res));
  const { roleTools } = await import("../src/runner/role-tools.js");
  const tallerList = roleTools("taller", { PLANIA_KIT_DIR: path.join(ROOT, "kit") } as NodeJS.ProcessEnv)!.filter((t) => allTools.includes(t));
  assert.deepEqual(flag(spawned[0]!.args, "--allowedTools")!.sort(), tallerList.map((t) => `mcp__plania__${t}`).sort());
  assert.deepEqual([...flag(spawned[0]!.args, "--disallowedTools")!, ...flag(spawned[0]!.args, "--allowedTools")!].sort(), allTools.map((t) => `mcp__plania__${t}`).sort());
  const run = (await raw.query(`select r.* from agent_runs r join agents a on a.id = r.agent_id where a.slug = 'taller-obra' and r.task_key = 'OBR-40' order by r.queued_at desc limit 1`)).rows[0];
  assert.equal(run.function, null);
  assert.match(run.prompt_version ?? "", /^\d+:/, "the role's prompt doc, as before");
});

