// PLA-I3-12: four functions instead of ten seats (docs/functions.md). Against a throwaway (t_*) store, with fake git,
// a fake Claude process and no network:
//   - the kit's four functions: prompt sets and tool allow-lists, every tool a registered one, none a tool the function
//     must never have;
//   - settings.crew: owner-only, the screen switches it and the project's function seats are made in the same write;
//   - check 1: a project on the four functions runs a change from the owner's behaviour to delivery (scenarios, build,
//     proof, In review, the review run) with no run of the ten roles, though their seats are still on its team;
//   - check 2: a function's run is offered its allow-list and nothing else of Plania's tools, while the server keeps
//     serving every tool (the tool list itself is test/mcp-contract.test.ts's);
//   - check 3: a worker's run is refused every verifier write (scenario, result, clip, replay, repair) and its verdict
//     never counts, on the server;
//   - check 4: a project left on the ten roles picks the same seats and starts the same command line as before.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
// The repo's own kit: the four functions are data in it (kit/functions/).
process.env.PLANIA_KIT_DIR = path.join(ROOT, "kit");
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_PROMPTS_PROJECT = "obra";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-functions-"));
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { waiveCheck } = await import("../src/mcp/checks.js");
const { setProject } = await import("../src/mcp/project.js");
const { webCtx } = await import("../src/mcp/tx.js");
const world = await import("../src/world/world.js");
const records = await import("../src/world/records.js");
const { verifierAgent } = await import("../src/world/admission.js");
const { loopPass } = await import("../src/runner/loop/act.js");
const { desired } = await import("../src/runner/loop/model.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const { serviceAgent, enqueueWake } = await import("../src/runner/events.js");
const { qaAgentOf } = await import("../src/runner/qa.js");
const { runSession } = await import("../src/runner/run-session.js");
const { roleOf, RUNNER_ROLES } = await import("../src/runner/limits.js");
const { sealedKindOf } = await import("../src/runner/sealed.js");
const fns = await import("../src/runner/functions.js");
const runner = await import("../src/runner/runner.js");
const { wakeAgent } = await import("../src/jobs/heartbeat.js");

type Json = Record<string, any>;
const KEY = "OBR-1";
const BRANCH = "plania/obr-1";
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const BEHAVIOUR = "Cuando yo reservo una mesa, veo la confirmación con mi nombre";
const ACTOR = { agent: "test", session_id: "functions-test" };
const ON = { PLANIA_LOOP: "on", PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv;
const LEGACY = ["po-obra", "research-obra", "artist-obra", "taller-obra", "qa-obra"];
const VERIFIER_TOOLS = ["write_scenario", "record_scenario_result", "record_clip", "record_walk_replay", "repair_walk_step"];
// Tools that land, publish, change who works or what the owner decides: no function gets one.
const NEVER = ["set_project", "set_env", "set_agent", "assign", "wake_agent", "create_company_project", "answer", "answer_delegated", "answer_consulta", "propose_seat", "waive_check", "batch"];

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let repo: string;
let allTools: string[];
const clients: Client[] = [];

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown) => {
  const res = await app.request(url, { method, headers: owner(), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, text: await res.text() };
};
async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = runId ? { tokenId: "00000000-0000-4000-8000-00000000000b", agent: "test", machine: "test-mac", scopes: ["read", "write"] as never, runId } : undefined;
  await createMcpServer(db, { identity, scopes: ["read", "write"] as never }).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  await c.connect(clientSide);
  clients.push(c);
  return c;
}
async function call(c: Client, name: string, args: Json): Promise<Json & { __raw: string }> {
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const raw = r.content.map((x) => x.text).join("\n");
  let data: Json;
  try {
    data = JSON.parse(r.content[0]!.text);
  } catch {
    return { __error: "INVALID_INPUT", __raw: raw };
  }
  return { ...(r.isError ? { __error: data.error } : {}), ...data, __raw: raw };
}

const ok = { code: 0, stdout: "", stderr: "" };
const fakeGit = async (args: string[]) => {
  if (args[0] === "rev-parse") return { ...ok, stdout: `${NEW}\n` };
  if (args[0] === "merge-base") return { ...ok, stdout: `${OLD}\n` };
  if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
  return ok;
};

const project = async () => (await store.get("projects", { id: pid }))!;
const agentBySlug = async (slug: string) => (await store.get("agents", { slug }))!;
const seat = async (fn: string) => (await store.find("agents", { projectId: pid, roleTemplate: fn }))[0]!;
const slugOf = async (agentId: string) => (await store.get("agents", { id: agentId }))!.slug;
const pass = async () => (await loopPass(db, new Date(), { env: ON, source: "test" })).queued.map((q) => `${q.agent}:${q.taskKey ?? "-"}:${q.rule}`).sort();
const setRun = (id: string, fields: Json) => store.fix((uow) => uow.update("agentRuns", { id }, fields as never));
const runsOfProject = async () => store.find("agentRuns", { projectId: pid });
// Admission that may hold and queue but never start a run.
const noStartDeps = () => ({ env: { HOME: scratch, PATH: "/usr/bin:/bin", CLAUDE_CODE_BIN: "/fake/claude", PLANIA_LOOP: "off" } as NodeJS.ProcessEnv, logDir: scratch, tmpDir: scratch, worktreeRoot: scratch, footprints: false, git: async () => ok, spawn: () => { throw new Error("no run may start"); }, kill: () => undefined, machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }), probeUsage: async () => null, reportTokens: async () => undefined });

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  allTools = await fns.planiaToolNames();
  pid = await store.fix(async (uow) => {
    if (!(await uow.get("agents", { slug: "ceo" }))) await uow.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    // Only this file's project runs: the seeded ones are paused, so the loop's passes queue nothing for them.
    for (const p of await uow.find("projects")) await uow.update("projects", { id: p.id }, { runsPaused: true });
    for (const a of await uow.find("agents", { adapter: "claude_code" })) await uow.update("agents", { id: a.id }, { status: "retired" });
    const p = await uow.insert("projects", { slug: "obra", title: "Obra", keyPrefix: "OBR", runsPaused: false });
    for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await uow.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}\nNever main.`, actor: ACTOR });
    await uow.insert("goals", { projectId: p.id, title: "Reservas en línea", why: "" });
    if (!(await uow.get("runnerSettings", { id: 1 }))) await uow.insert("runnerSettings", { id: 1 });
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false, cooldownMinutes: 0, maxConcurrent: 4, guardOverride: true });
    await uow.delete("planReadings", {});
    await uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 5, sevenDayPct: 5, fiveHourResetsAt: new Date(Date.now() + 3 * 3_600_000) });
    return p.id;
  });
  // The ten roles' team, as every project has it today.
  const proj = { id: pid, slug: "obra", title: "Obra" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await store.fix((uow) => uow.update("projects", { id: pid }, { settings: { world: { on: true }, local: { repo_path: repo } } as never }));
  world.setWorldDeps({ git: fakeGit as never, exec: (async () => ok) as never, env: { PLANIA_WORKTREES_ROOT: path.join(scratch, "worktrees") } as NodeJS.ProcessEnv, pgPath: async () => "" });
});

after(async () => {
  world.setWorldDeps(null);
  await runner.waitForAllRuns();
  for (const c of clients) await c.close().catch(() => undefined);
  await closeDb();
  await store.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- The kit

test("the kit defines the four functions: a prompt each, a short allow-list of registered tools, and nothing they must never have", () => {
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
    // The prompt names no Plania tool its run is not offered.
    const prompt = fns.functionPrompt(name)!;
    assert.ok(prompt.markdown.startsWith(`# Function: ${d.title}`), `${name}: the prompt starts with its title`);
    for (const [, word] of prompt.markdown.matchAll(/`([a-z_]+)`/g)) {
      if (allTools.includes(word!)) assert.ok(d.tools.includes(word!), `${name}'s prompt names ${word}, which is not on its allow-list`);
    }
  }
  // Every role but Asistente (the company's own) has a function that takes its work.
  assert.deepEqual(RUNNER_ROLES.filter((r) => !replaced.has(r)), ["asistente"]);
  // The planner never codes or opens a pull request; the worker never gets the verifier's tools; the verifier never builds.
  for (const t of ["open_pr", "finish", "open_world", "close_world", "add_result", ...VERIFIER_TOOLS]) assert.ok(!defs.planner!.tools.includes(t), `planner: ${t}`);
  for (const t of VERIFIER_TOOLS) assert.ok(!defs.worker!.tools.includes(t), `worker: ${t}`);
  for (const t of ["open_pr", "finish", "start", "claim", "add_result"]) assert.ok(!defs.verifier!.tools.includes(t), `verifier: ${t}`);
  // PLA-I3-19: the tender proposes documents' corrections and tidy-ups as ordinary tickets (create_task), never more.
  for (const t of ["open_pr", "finish", "start", "claim", ...VERIFIER_TOOLS]) assert.ok(!defs.tender!.tools.includes(t), `tender: ${t}`);
  assert.ok(defs.tender!.tools.includes("create_task"), "tender: create_task, for its proposals");
  // A function's default skills come from the kit, the same way a role's do.
  assert.deepEqual(fns.functionDefs().worker!.skills, ["tdd", "diagnosing-bugs", "verify-before-done", "pr", "handoff"]);
});

test("offeredTools: the allow-list is offered, every other registered tool is named disallowed, nothing is lost", () => {
  for (const name of fns.FUNCTION_NAMES) {
    const o = fns.offeredTools(fns.functionDefs()[name]!, allTools);
    assert.deepEqual(o.allowed.map((t) => t.replace(fns.PLANIA_TOOL_PREFIX, "")).sort(), [...fns.functionDefs()[name]!.tools].sort());
    assert.equal(o.allowed.length + o.disallowed.length, allTools.length);
    assert.ok(o.allowed.every((t) => !o.disallowed.includes(t)));
  }
  assert.deepEqual(fns.offeredTools({ tools: ["get_task", "not_a_tool"] }, ["get_task", "start"]), { allowed: ["mcp__plania__get_task"], disallowed: ["mcp__plania__start"] });
});

// ---- Check 4 first: on the ten roles, before any switch

test("check 4: a project on the ten roles picks its role seats, and no function seat exists or is wanted", async () => {
  const p = await project();
  assert.equal(fns.crewOf(p.settings), "roles");
  assert.equal((await store.find("agents", { projectId: pid })).filter((a) => fns.functionOf(a)).length, 0);
  assert.equal((await serviceAgent(db, "taller", p))!.slug, "taller-obra");
  assert.equal((await serviceAgent(db, "qa", p))!.slug, "qa-obra");
  assert.equal((await verifierAgent(db, pid))!.slug, "qa-obra");
});

// ---- The setting

test("settings.crew is the owner's: an agent is refused, a bad value is refused, the screen switches it and the seats appear", async () => {
  const v = (await project()).version;
  await assert.rejects(setProject(db, { project: "obra", version: v, settings: { crew: "functions" } }, { actor: ACTOR }), (e: Json) => e.code === "INVALID_FILTER");
  await assert.rejects(setProject(db, { project: "obra", version: v, settings: { crew: null } }, { actor: ACTOR }), (e: Json) => e.code === "INVALID_FILTER");
  await assert.rejects(setProject(db, { project: "obra", version: v, settings: { crew: "four" } }, webCtx), (e: Json) => e.code === "INVALID_FILTER");
  assert.equal((await project()).version, v, "nothing written");
  await setProject(db, { project: "obra", version: v, settings: { crew: "functions" } }, webCtx);
  const p = await project();
  assert.equal(p.settings.crew, "functions");
  const seats = (await store.find("agents", { projectId: pid })).filter((a) => fns.functionOf(a));
  assert.deepEqual(seats.map((a) => a.slug).sort(), ["planner-obra", "tender-obra", "verifier-obra", "worker-obra"]);
  for (const a of seats) {
    assert.equal(a.adapter, "claude_code");
    assert.equal(a.heartbeatMinutes, null, "no cadence of its own");
    assert.equal(roleOf(a), fns.functionDefs()[a.roleTemplate as "planner"]!.runs_as);
  }
  // The same switch again makes nothing new.
  await setProject(db, { project: "obra", version: p.version, settings: { crew: "functions", auto_done: true } }, webCtx);
  assert.equal((await store.find("agents", { projectId: pid })).filter((a) => fns.functionOf(a)).length, 4);
  // Who takes each role's work now.
  assert.equal((await serviceAgent(db, "taller", await project()))!.slug, "worker-obra");
  assert.equal((await serviceAgent(db, "product-owner", await project()))!.slug, "planner-obra");
  assert.equal((await serviceAgent(db, "research", await project()))!.slug, "planner-obra");
  assert.equal((await serviceAgent(db, "qa", await project()))!.slug, "verifier-obra");
  assert.equal((await verifierAgent(db, pid))!.slug, "verifier-obra");
  assert.equal((await qaAgentOf(db, await project()))!.slug, "verifier-obra", "the review lane's run is the verifier's");
});

// ---- Check 1 (with check 3 on the way): behaviours to delivery, no run of the ten roles

let verifierRun = "";
let workerRun = "";
let scenarioId = "";

test("check 1: the owner's behaviour wants the verifier (not QA); its scenario frees the worker (not Taller); an idea wants the planner (not the PO)", async () => {
  await writes.createTask(db, { project: "obra", key: KEY, title: "Reservar una mesa", scope: "s", checks: ["c"] }, webCtx);
  await store.fix((uow) => uow.update("tasks", { projectId: pid, key: KEY }, { branch: BRANCH, status: "Ready", statusChangedAt: new Date(Date.now() - 60_000) }));
  const added = await http("POST", `/api/projects/obra/world/${KEY}/behaviours`, { text: BEHAVIOUR });
  assert.equal(added.status, 200, added.text);
  // An idea at a planning stage, owned by the ten roles' PO.
  const po = await agentBySlug("po-obra");
  await store.fix((uow) => uow.insert("tasks", { projectId: pid, kind: "idea", key: "OBR-IDEA1", title: "Lista de espera", status: "Open", stage: "planning", ownerAgent: po.id, stageChangedAt: new Date(Date.now() - 60_000) } as never));

  // The loop wants the verifier for the hidden scenarios (admission queues that run) and the planner for the idea.
  const wants = desired(await loadLoopState(db, new Date())).filter((w) => w.projectId === pid);
  assert.deepEqual(await Promise.all(wants.map(async (w) => `${await slugOf(w.agentId)}:${w.taskKey}:${w.rule}`)).then((x) => x.sort()), ["planner-obra:OBR-IDEA1:idea-stage", `verifier-obra:${KEY}:scenarios-first`]);
  assert.deepEqual(await pass(), ["planner-obra:OBR-IDEA1:idea-stage"]);
  // A build asked for by hand on the ten roles' Taller seat goes to the worker; admission holds it for the scenarios and
  // queues the verifier (not QA).
  const asked = (await enqueueWake(db, { agent: await agentBySlug("taller-obra"), project: { id: pid, slug: "obra" }, taskKey: KEY, reason: "build it", trigger: "owner" })) as Json;
  assert.equal(asked.kind, "queued", JSON.stringify(asked));
  const held = (await store.get("agentRuns", { id: asked.runId }))!;
  assert.equal(await slugOf(held.agentId), "worker-obra");
  const admitted = await runner.admit(db, new Date(), noStartDeps() as never);
  assert.equal(admitted.outcomes.get(held.id)?.kind, "held");
  assert.equal((await store.get("agentRuns", { id: held.id }))!.heldCode, "scenarios");
  const v = (await runsOfProject()).find((r) => r.taskKey === KEY && r.id !== held.id)!;
  assert.equal(await slugOf(v.agentId), "verifier-obra");
  assert.equal(v.function, "verifier");
  assert.equal(v.role, "qa");
  verifierRun = v.id;
  // The planner's idea run: it takes the stage and ends.
  const ideaRun = (await runsOfProject()).find((r) => r.taskKey === "OBR-IDEA1")!;
  assert.equal(ideaRun.function, "planner");
  await setRun(ideaRun.id, { status: "ok", startedAt: new Date(), endedAt: new Date() });

  // The verifier, live by its own token, writes the scenario.
  await setRun(verifierRun, { status: "running", startedAt: new Date() });
  const verifier = await mcpAs(verifierRun);
  const b = (await call(verifier, "list_behaviours", { project: "obra", key: KEY })).behaviours[0] as Json;
  const written = await call(verifier, "write_scenario", { project: "obra", key: KEY, behaviour_id: b.id, steps: ["Reservar para dos", "Abrir la confirmación"], check: "node check-reserva.js", actor: ACTOR });
  assert.equal(written.__error, undefined, written.__raw);
  scenarioId = written.scenario.id;
  await setRun(verifierRun, { status: "ok", endedAt: new Date() });

  // The held build is the worker's, and the loop wants the worker now (it meets that want: nothing new is queued).
  const after = desired(await loadLoopState(db, new Date())).filter((w) => w.projectId === pid && w.taskKey === KEY);
  assert.deepEqual(await Promise.all(after.map(async (w) => `${await slugOf(w.agentId)}:${w.rule}`)), ["worker-obra:ready-taller"]);
  assert.deepEqual(await pass(), []);
  const w = (await runsOfProject()).find((r) => r.taskKey === KEY && r.status === "queued")!;
  assert.equal(w.function, "worker");
  assert.equal(w.role, "taller");
  workerRun = w.id;
});

test("check 3: the worker's run, holding the card, is refused every verifier write and its verdict never counts", async () => {
  const t = (await store.get("tasks", { projectId: pid, key: KEY }))!;
  await setRun(workerRun, { status: "running", startedAt: new Date() });
  // The worker claims the card: its session holds it.
  await store.fix((uow) => uow.update("tasks", { id: t.id }, { status: "In progress", owner: { agent: "worker-obra", session_id: runSession(workerRun) }, claimedAt: new Date(), leaseUntil: new Date(Date.now() + 3_600_000) } as never));
  const worker = await mcpAs(workerRun);
  const b = (await call(worker, "list_behaviours", { project: "obra", key: KEY })).behaviours[0] as Json;
  assert.equal(b.hidden, undefined, "the worker never reads the scenario");
  const refused = async (name: string, args: Json) => {
    const r = await call(worker, name, { project: "obra", ...args, actor: ACTOR });
    assert.equal(r.__error, "VERIFIER_ONLY", `${name}: ${r.__raw}`);
  };
  await refused("write_scenario", { key: KEY, behaviour_id: b.id, steps: ["x"], check: "true" });
  await refused("record_scenario_result", { scenario_id: scenarioId, version: "new", commit: NEW, passed: true });
  await refused("record_scenario_result", { scenario_id: scenarioId, version: "old", commit: OLD, passed: false });
  await refused("record_clip", { key: KEY, behaviour_id: b.id, old_result_id: scenarioId, new_result_id: scenarioId, frames: [{ old: "a.png", new: "b.png", ms: 500 }] });
  // A walk the owner saved, on its own scenario: the worker cannot replay or repair it either.
  const walkScenario = await store.fix(async (uow) => {
    const s = await uow.insert("scenarios", { projectId: pid, taskId: t.id, behaviourId: b.id, steps: ["abre la página /"], check: "plania:replay-walk", runId: verifierRun, actor: ACTOR } as never);
    await uow.insert("walks", { projectId: pid, taskId: t.id, behaviourId: b.id, state: "saved", steps: [{ action: "open", path: "/" }], scenarioId: s.id, supersedes: [] } as never);
    return s.id;
  });
  await refused("record_walk_replay", { scenario_id: walkScenario, version: "new", commit: NEW, outcome: "passed" });
  await refused("repair_walk_step", { scenario_id: walkScenario, step: 0, after: { action: "open", path: "/x" } });
  await store.fix(async (uow) => {
    await uow.delete("walks", { scenarioId: walkScenario });
    await uow.delete("scenarios", { id: walkScenario });
  });
  // The server's own rules, apart from the tools: who may judge, and never the run holding the card.
  const card = (await store.get("tasks", { id: t.id }))!;
  assert.equal(records.judgeRefusal({ id: workerRun, role: "taller", function: "worker" }, card), "not_verifier");
  assert.equal(records.judgeRefusal({ id: workerRun, role: "qa", function: "worker" }, card), "not_verifier", "a worker never judges, whatever its role");
  assert.equal(records.judgeRefusal({ id: workerRun, role: "qa", function: "verifier" }, card), "built_by_this_run");
  assert.equal(records.judgeRefusal({ id: verifierRun, role: "qa", function: "verifier" }, card), null);
  assert.equal(records.judgeRefusal({ id: verifierRun, role: "qa", function: null }, card), null, "the ten roles' QA judges as before");
  assert.equal((await records.callerOf(db, { identity: { runId: workerRun } })).kind, "worker");
});

test("check 1: a second verifier run proves the behaviour on both versions; the worker delivers; the review run is the verifier's; no run of the ten roles", async () => {
  const t = (await store.get("tasks", { projectId: pid, key: KEY }))!;
  // A fresh verifier run (never saw the build) records the proof.
  const v2 = (await enqueueWake(db, { agent: await agentBySlug("qa-obra"), project: { id: pid, slug: "obra" }, taskKey: KEY, reason: "prove the behaviours", trigger: "qa" })) as Json;
  assert.equal(v2.kind, "queued", JSON.stringify(v2));
  const v2run = (await store.get("agentRuns", { id: v2.runId }))!;
  assert.equal(await slugOf(v2run.agentId), "verifier-obra", "work queued for the ten roles' QA seat goes to the verifier");
  await setRun(v2run.id, { status: "running", startedAt: new Date() });
  const verifier = await mcpAs(v2run.id);
  const result = (version: string, commit: string, passed: boolean) => ({ project: "obra", scenario_id: scenarioId, version, commit, passed, actor: ACTOR });
  assert.equal((await call(verifier, "record_scenario_result", result("old", OLD, false))).__error, undefined);
  const proven = await call(verifier, "record_scenario_result", result("new", NEW, true));
  assert.equal(proven.proof, "proven", proven.__raw);
  await setRun(v2run.id, { status: "ok", endedAt: new Date() });

  // The worker delivers: evidence of its own build, the check waived, In review.
  await waiveCheck(db, { project: "obra", key: KEY, n: 1, reason: "test" }, webCtx);
  const holder = { agent: "worker-obra", session_id: runSession(workerRun) };
  await store.fix((uow) => uow.insert("results", { taskId: t.id, kind: "test", verdict: "pass", cite: "node --test: 4 pass", actor: holder }));
  const cur = (await store.get("tasks", { id: t.id }))!;
  await writes.setTask(db, { project: "obra", key: KEY, version: cur.version, status: "In review" }, { actor: holder });
  assert.equal((await store.get("tasks", { id: t.id }))!.status, "In review");
  await setRun(workerRun, { status: "ok", endedAt: new Date() });

  // The review run the lane queues goes to the verifier, through the same path every caller uses.
  const lane = await qaAgentOf(db, await project());
  const review = (await enqueueWake(db, { agent: lane, project: { id: pid, slug: "obra" }, taskKey: KEY, reason: "qa lane test", trigger: "qa" })) as Json;
  const reviewRun = (await store.get("agentRuns", { id: review.runId }))!;
  assert.equal(reviewRun.function, "verifier");
  // Work queued by hand for the ten roles' PO and Taller goes to the planner and the worker too.
  for (const legacy of ["po-obra", "taller-obra", "research-obra", "artist-obra"]) {
    const out = (await enqueueWake(db, { agent: await agentBySlug(legacy), project: { id: pid, slug: "obra" }, taskKey: null, reason: "by hand", trigger: "owner" })) as Json;
    assert.equal(out.kind, "queued", `${legacy}: ${JSON.stringify(out)}`);
    const queued = (await store.get("agentRuns", { id: out.runId }))!;
    assert.ok(fns.functionOf(await store.get("agents", { id: queued.agentId })), `${legacy}'s work went to a function`);
    await setRun(queued.id, { status: "ok", endedAt: new Date() });
  }
  // A seat's scheduled wake is upkeep: it goes to the tender, not to the function that replaces the seat's role.
  const kept = (await enqueueWake(db, { agent: await agentBySlug("po-obra"), project: { id: pid, slug: "obra" }, taskKey: null, reason: "cadence", trigger: "cadence" })) as Json;
  assert.equal(kept.kind, "queued", JSON.stringify(kept));
  const upkeep = (await store.get("agentRuns", { id: kept.runId }))!;
  assert.equal(upkeep.function, "tender");
  assert.equal(await slugOf(upkeep.agentId), "tender-obra");
  await setRun(upkeep.id, { status: "ok", endedAt: new Date() });
  // The loop wants nothing of the ten roles in this project.
  const state = await loadLoopState(db, new Date());
  const legacyIds = new Set((await store.find("agents", { slug: LEGACY })).map((a) => a.id));
  assert.ok(desired(state).filter((w) => w.projectId === pid).every((w) => !legacyIds.has(w.agentId)));
  // No run of the ten roles, from the behaviour to the delivery.
  const runs = await runsOfProject();
  assert.ok(runs.length >= 5, `${runs.length} runs`);
  for (const r of runs) {
    assert.ok(fns.isFunctionName(r.function), `run ${r.id} of ${await slugOf(r.agentId)} plays a function`);
    assert.ok(!legacyIds.has(r.agentId), `run ${r.id} is not of a seat of the ten roles`);
  }
});

// ---- Check 2: what a run is offered

type Spawned = { args: string[]; child: FakeChild };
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
function runnerDeps() {
  const spawned: Spawned[] = [];
  let n = 50_000;
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "obra", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1", PLANIA_LOOP: "off" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "wt"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    testEnv: () => ({}),
    git: async (args: string[]) => {
      if (args[0] === "worktree" && args[1] === "add") mkdirSync(args.find((a) => a.startsWith(path.join(scratch, "wt")))!, { recursive: true });
      if (args[0] === "rev-parse" && args[1] === "--verify") return { code: 1, stdout: "", stderr: "" };
      return ok;
    },
    spawn: (_command: string, args: string[]) => {
      n += 1;
      const child = new FakeChild(n);
      spawned.push({ args, child });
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

test("check 2: each function's run is offered exactly its allow-list; every other Plania tool is named disallowed", async () => {
  await writes.createTask(db, { project: "obra", key: "OBR-2", title: "Sin comportamientos", scope: "s", checks: ["c"], status: "Ready" } as never, webCtx);
  for (const [fn, key] of [["worker", "OBR-2"], ["planner", "OBR-2"], ["verifier", "OBR-2"], ["tender", undefined]] as const) {
    await store.fix(async (uow) => {
      await uow.update("tasks", { projectId: pid, key: "OBR-2" }, { status: "Ready", workType: "code", owner: null, leaseUntil: null } as never);
      for (const r of await uow.find("agentRuns", { status: ["queued", "starting", "running"] })) await uow.update("agentRuns", { id: r.id }, { status: "ok", endedAt: new Date() });
    });
    const { deps, spawned } = runnerDeps();
    const res = await wakeAgent(db, { agent: `${fn}-obra`, taskKey: key, now: new Date(), trigger: "owner" }, { runner: deps as never });
    await runner.waitForAllRuns();
    assert.equal(spawned.length, 1, `${fn}: one run started (${JSON.stringify(res)})`);
    const { args } = spawned[0]!;
    const def = fns.functionDefs()[fn]!;
    assert.deepEqual(flag(args, "--allowedTools")!.sort(), def.tools.map((t) => `mcp__plania__${t}`).sort(), `${fn}: offered its allow-list`);
    const off = flag(args, "--disallowedTools")!;
    assert.deepEqual([...off, ...flag(args, "--allowedTools")!].sort(), allTools.map((t) => `mcp__plania__${t}`).sort(), `${fn}: every other tool named disallowed`);
    // Its prompt and skills come from the kit's function, not the role it runs as.
    const promptFile = args[args.indexOf("--append-system-prompt-file") + 1]!;
    assert.ok(!existsSync(promptFile) || readFileSync(promptFile, "utf8").startsWith(`# Function: ${def.title}`));
    const run = (await store.find("agentRuns", { projectId: pid }, { orderBy: [{ column: "queuedAt", desc: true }], limit: 1 }))[0]!;
    assert.equal(run.function, fn);
    assert.equal(run.promptVersion, fns.functionPrompt(fn)!.version);
    assert.deepEqual(run.skills.map((s) => s.split("@")[0]), def.skills, `${fn}: the function's skills`);
  }
  // The server serves every tool to a function's run all the same: a worker's run may still call a tool off its list.
  const anyWorkerRun = (await store.find("agentRuns", { projectId: pid, function: "worker" }))[0]!;
  const c = await mcpAs(anyWorkerRun.id);
  const listed = (await c.listTools()).tools.map((t) => t.name).sort();
  const plain = (await (await mcpAs(null)).listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(listed, plain, "a function's run is served the same tool list as any connection with its scopes");
  for (const t of ["write_scenario", "record_scenario_result", "set_task", "create_task"]) assert.ok(listed.includes(t), `the server still serves ${t} to a worker's run`);
});

test("sealed runs: a worker seat seals as a worker and a verifier seat as a verifier (only the verifier mounts the scenarios)", async () => {
  const s = { sealed: { runs: "all" as const } };
  assert.equal(sealedKindOf(s, { role: roleOf(await seat("worker"))!, consulta: false, trial: false }), "worker");
  assert.equal(sealedKindOf(s, { role: roleOf(await seat("verifier"))!, consulta: false, trial: false }), "verifier");
  assert.equal(sealedKindOf({ sealed: { runs: "verifiers" } }, { role: roleOf(await seat("worker"))!, consulta: false, trial: false }), null);
});

// ---- Check 4: switching back

test("check 4: switched back to the ten roles, the role seats take the work again, no function seat is wanted, and a run has no tool flags", async () => {
  await setProject(db, { project: "obra", version: (await project()).version, settings: { crew: null } }, webCtx);
  const p = await project();
  assert.equal(fns.crewOf(p.settings), "roles");
  assert.equal((await serviceAgent(db, "taller", p))!.slug, "taller-obra");
  assert.equal((await verifierAgent(db, pid))!.slug, "qa-obra");
  // A Ready ticket wants Taller, never the worker seat that is still on the team: the write's own loop pass queues it.
  await store.fix(async (uow) => {
    await uow.update("tasks", { projectId: pid, key: ["OBR-2", KEY] }, { status: "Done" } as never);
    for (const r of await uow.find("agentRuns", { status: ["queued", "starting", "running"] })) await uow.update("agentRuns", { id: r.id }, { status: "ok", endedAt: new Date() });
  });
  await writes.createTask(db, { project: "obra", key: "OBR-3", title: "De vuelta", scope: "s", checks: ["c"], workType: "code", status: "Ready" } as never, webCtx);
  await pass();
  const fnIds = new Set((await store.find("agents", { projectId: pid })).filter((a) => fns.functionOf(a)).map((a) => a.id));
  const taller = await agentBySlug("taller-obra");
  const queued = await store.find("agentRuns", { projectId: pid, status: "queued" });
  // The idea still at its planning stage wants the ten roles' PO again.
  assert.deepEqual((await Promise.all(queued.map(async (r) => `${await slugOf(r.agentId)}:${r.taskKey}`))).sort(), ["po-obra:OBR-IDEA1", "taller-obra:OBR-3"]);
  assert.ok(queued.every((r) => r.function === null));
  const wants = desired(await loadLoopState(db, new Date())).filter((w) => w.projectId === pid);
  assert.ok(wants.every((w) => !fnIds.has(w.agentId)), "no function seat is wanted");
  // A run of the ten roles starts the same command line as before: no tool flags, the role's prompt.
  const { deps, spawned } = runnerDeps();
  await runner.admit(db, new Date(), deps as never);
  await runner.waitForAllRuns();
  assert.equal(spawned.length, 2);
  for (const sp of spawned) {
    assert.equal(sp.args.includes("--allowedTools"), false);
    assert.equal(sp.args.includes("--disallowedTools"), false);
  }
  const run = (await store.find("agentRuns", { agentId: taller.id, taskKey: "OBR-3" }))[0]!;
  assert.equal(run.function, null);
  assert.match(run.promptVersion ?? "", /^\d+:/, "the role's prompt doc, as before");
  // Work queued for a role seat stays on it.
  const out = (await enqueueWake(db, { agent: await agentBySlug("po-obra"), project: { id: pid, slug: "obra" }, taskKey: null, reason: "by hand", trigger: "owner" })) as Json;
  assert.equal(out.kind, "queued", JSON.stringify(out));
  assert.equal(await slugOf((await store.get("agentRuns", { id: out.runId }))!.agentId), "po-obra");
});
