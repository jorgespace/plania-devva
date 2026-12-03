// PLA-I3-8 (El mundo): a change's preview and data copy, behaviours in the owner's words, hidden scenarios written by a
// verifier before any worker starts, and the proof gate (old version fails, new one passes). Throwaway store, fake git
// and fake shell (one optional test runs the default template on the local Postgres and skips when none answers), no
// real claude.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import pg from "pg";
import { PG_USER, TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_PROMPTS_PROJECT = "tienda";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-world-"));
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const runner = await import("../src/runner/runner.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { waiveCheck } = await import("../src/mcp/checks.js");
const { setProject } = await import("../src/mcp/project.js");
const { webCtx } = await import("../src/mcp/tx.js");
const world = await import("../src/world/world.js");
const records = await import("../src/world/records.js");
const { inventPeople } = await import("../src/world/people.js");
const { fillTemplate, DEFAULT_TEMPLATE } = await import("../src/world/template.js");
const { desired, turnOf } = await import("../src/runner/loop/model.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");

type Json = Record<string, any>;
const KEY = "TND-1";
const BRANCH = "plania/tnd-1";
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
// Placed in the scenario's steps, check and result note; must never reach anything a worker can read.
const MARKER = "ZQX-HIDDEN-7731";
const BEHAVIOUR = "Cuando yo pago un pedido, veo el recibo con mi nombre";
const AGENT = { agent: "taller-tienda", session_id: "run-world-test", machine: "test-mac" };

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let repo: string;
let workerRun: string;
let verifierRun: string;
const clients: Client[] = [];

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, text: await res.text() };
};

// An MCP client whose connection carries a run token's identity (runId), as /mcp builds it from a run token.
async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = runId ? { tokenId: "00000000-0000-4000-8000-00000000000a", agent: "taller-tienda", machine: "test-mac", scopes: ["read", "write"] as never, runId } : undefined;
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

// Fake git: the change's branch head is NEW and it branched from OLD; worktree add/remove make and remove the folder.
const gitCalls: string[][] = [];
const ok = { code: 0, stdout: "", stderr: "" };
const fakeGit = async (args: string[]) => {
  gitCalls.push(args);
  if (args[0] === "rev-parse") return { ...ok, stdout: `${NEW}\n` };
  if (args[0] === "merge-base") return { ...ok, stdout: `${OLD}\n` };
  if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
  if (args[0] === "worktree" && args[1] === "remove") rmSync(args[3]!, { recursive: true, force: true });
  return ok;
};
type Ran = { command: string; env: NodeJS.ProcessEnv; stdin?: string };
let ran: Ran[] = [];
const fakeExec = async (command: string, opts: { env?: NodeJS.ProcessEnv; stdin?: string }) => {
  ran.push({ command, env: opts.env ?? {}, stdin: opts.stdin });
  return ok;
};
const worldEnv = () => ({ PLANIA_WORKTREES_ROOT: path.join(scratch, "worktrees"), PLANIA_PROJECTS_ROOT: path.join(scratch, "projects") }) as NodeJS.ProcessEnv;
const APP_URL = "postgres://app@localhost:5432/tiendaapp";

const settingsOf = async () => (await store.get("projects", { id: pid }))!.settings as Json;
const setSettings = (s: Json) => store.fix((uow) => uow.update("projects", { id: pid }, { settings: s as never }));
const baseSettings = (world: Json = { on: true }) => ({ world, local: { repo_path: repo }, capture: { start_command: "pnpm dev --port {port}", port: 4100, pages: [{ key: "inicio", path: "/", label: "Inicio" }], database: { env_var: "DATABASE_URL", migrate_command: "echo migrated" } } });

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  const actor = { agent: "test", session_id: "s" };
  pid = await store.fix(async (uow) => {
    await uow.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    const p = await uow.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND", runsPaused: false });
    for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await uow.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}`, actor });
    await uow.update("runnerSettings", { id: 1 }, { cooldownMinutes: 0 });
    return p.id;
  });
  const proj = { id: pid, slug: "tienda", title: "Tienda" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, ".env"), `DATABASE_URL=${APP_URL}\n`);
  await setSettings(baseSettings());
  await writes.createTask(db, { project: "tienda", key: KEY, title: "Pagar un pedido", scope: "s", checks: ["c"] }, webCtx);
  await store.fix((uow) => uow.update("tasks", { projectId: pid, key: KEY }, { branch: BRANCH, status: "Ready" }));
  world.setWorldDeps({ git: fakeGit as never, exec: fakeExec as never, env: worldEnv(), pgPath: async () => process.env.PATH ?? "" });
});
after(async () => {
  world.setWorldDeps(null);
  for (const c of clients) await c.close().catch(() => undefined);
  await closeDb();
  await store.end();
  rmSync(scratch, { recursive: true, force: true });
});

const agentId = async (slug: string) => (await store.get("agents", { slug }))!.id;
const qaSlug = async () => (await store.find("agents", { projectId: pid })).find((a) => a.roleTemplate === "qa" || a.role === "qa" || a.slug.startsWith("qa"))!.slug;
const deps = () => ({ env: { HOME: scratch, PATH: "/usr/bin:/bin", CLAUDE_CODE_BIN: "/fake/claude" } as NodeJS.ProcessEnv, logDir: scratch, tmpDir: scratch, worktreeRoot: scratch, footprints: false, git: async () => ok, spawn: () => { throw new Error("no run may start"); }, kill: () => undefined, machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }), probeUsage: async () => null, reportTokens: async () => undefined });

// ---- Check 1: the preview and the data copy

test("I3-8 #1: invented people are deterministic, from syllables, at example.com; the template refuses unknown placeholders", () => {
  const a = inventPeople("TND-1", 5);
  assert.deepEqual(a, inventPeople("TND-1", 5));
  assert.notDeepEqual(a, inventPeople("TND-2", 5));
  assert.equal(a.length, 5);
  for (const p of a) {
    assert.match(p.email, /@example\.com$/);
    assert.match(p.phone, /^555-01\d\d$/);
    assert.match(p.birthdate, /^(19[5-9]\d|200[0-5])-\d\d-\d\d$/);
  }
  const filled = fillTemplate(DEFAULT_TEMPLATE, "TND-1", 3);
  assert.ok(filled.ok);
  assert.equal((filled.sql.match(/insert into plania_people/g) ?? []).length, 3);
  assert.ok(filled.sql.includes(a[0]!.email));
  const custom = fillTemplate("select {{people.count}}, '{{seed}}';\n-- plania:each person\ninsert into t values ('{{person.name}}');\n-- plania:end", "o'k", 2);
  assert.ok(custom.ok && custom.sql.startsWith("select 2, 'o''k';"));
  const bad = fillTemplate("select '{{person.nmae}}';", "s", 1);
  assert.equal(bad.ok, false);
});

test("I3-8 #1: the data copy's address is local only, never plania, and named after the change", () => {
  assert.equal(world.worldDatabaseUrl("postgres://u@localhost:5432/plania", KEY), null);
  assert.equal(world.worldDatabaseUrl("postgres://u@db.example.com:5432/tiendaapp", KEY), null);
  assert.equal(world.worldDatabaseUrl("mysql://u@localhost/tiendaapp", KEY), null);
  const t = world.worldDatabaseUrl(APP_URL, KEY)!;
  assert.equal(t.name, "tiendaapp_mundo_tnd_1");
  assert.match(t.url, /\/tiendaapp_mundo_tnd_1$/);
  assert.match(t.admin, /\/postgres$/);
});

test("I3-8 #1: open_world makes a preview at the old and new versions and a data copy of invented people, never reading the app's database", async () => {
  ran = [];
  gitCalls.length = 0;
  const c = await mcpAs(null);
  const r = await call(c, "open_world", { project: "tienda", key: KEY, actor: AGENT });
  assert.equal(r.__error, undefined, r.__raw);
  assert.deepEqual(r.versions, { old: OLD, new: NEW });
  const adds = gitCalls.filter((a) => a[0] === "worktree" && a[1] === "add");
  assert.deepEqual(adds.map((a) => [path.basename(a[3]!), a[4]]), [
    [`_mundo-${KEY}-antes`, OLD],
    [`_mundo-${KEY}-nuevo`, NEW],
  ]);
  assert.equal(r.data.database, "tiendaapp_mundo_tnd_1");
  assert.equal(r.data.real_data, false);
  assert.equal(r.data.people, 12);
  // No command and no environment names the app's database: it is never opened.
  assert.ok(ran.every((x) => !x.command.includes("pg_dump") && !Object.values(x.env).includes(APP_URL)), JSON.stringify(ran.map((x) => x.command)));
  assert.ok(ran.some((x) => x.command.includes("create database tiendaapp_mundo_tnd_1")));
  const migrate = ran.find((x) => x.command === "echo migrated")!;
  assert.match(String(migrate.env.DATABASE_URL), /\/tiendaapp_mundo_tnd_1$/);
  const load = ran.find((x) => x.stdin)!;
  assert.ok(load.stdin!.includes(inventPeople(KEY, 1)[0]!.email), "the template is filled with the change's invented people");
  // The data copy is a footprint with its teardown. (A worktree footprint needs a POSIX path: on Windows it is a warning.)
  const fp = await store.find("footprints", { projectId: pid, kind: "database" });
  assert.ok(fp.some((f) => f.locator === "tiendaapp_mundo_tnd_1@127.0.0.1:5432" && !f.releasedAt), JSON.stringify(fp));
  if (process.platform !== "win32") assert.equal((await store.find("footprints", { projectId: pid, kind: "worktree" })).filter((f) => !f.releasedAt).length, 2);
  const closed = await call(c, "close_world", { project: "tienda", key: KEY, actor: AGENT });
  assert.ok((closed.removed as string[]).includes("tiendaapp_mundo_tnd_1"), closed.__raw);
  assert.ok(ran.some((x) => x.command.includes("drop database if exists tiendaapp_mundo_tnd_1")));
  assert.ok((await store.find("footprints", { projectId: pid, kind: "database" })).every((f) => f.releasedAt));
  assert.equal(existsSync(path.join(scratch, "worktrees", "tienda", `_mundo-${KEY}-nuevo`)), false);
});

test("I3-8 #1: real data needs the owner's switch; an agent cannot turn it (or the world) on", async () => {
  const version = (await store.get("projects", { id: pid }))!.version;
  const agentCtx = { actor: AGENT };
  await assert.rejects(setProject(db, { project: "tienda", version, settings: { world: { on: true, real_data: true } } }, agentCtx), (e: Json) => e.code === "INVALID_FILTER");
  await assert.rejects(setProject(db, { project: "tienda", version, settings: { world: { on: false } } }, agentCtx), (e: Json) => e.code === "INVALID_FILTER");
  assert.equal((await settingsOf()).world.real_data, undefined);
  // The owner's screen may.
  await setProject(db, { project: "tienda", version, settings: { world: { on: true, real_data: true } } }, webCtx);
  assert.equal((await settingsOf()).world.real_data, true);
  ran = [];
  const r = await world.openWorld(db, { project: "tienda", key: KEY });
  assert.equal(r.data!.real_data, true);
  const dump = ran.find((x) => x.command.includes("pg_dump"))!;
  assert.ok(dump, "with real data the app's database is copied");
  assert.equal(dump.env.PLANIA_BASE_URL, APP_URL);
  assert.equal(ran.some((x) => x.stdin), false, "no template over real data");
  await world.closeWorld(db, { project: "tienda", key: KEY });
  await setSettings(baseSettings());
  // A bad value is refused for the owner too.
  const v2 = (await store.get("projects", { id: pid }))!.version;
  await assert.rejects(setProject(db, { project: "tienda", version: v2, settings: { world: { on: true, people: 0 } } }, webCtx), (e: Json) => e.code === "INVALID_FILTER");
});

test("I3-8 #1: without the world, open_world is WORLD_OFF and nothing runs", async () => {
  await setSettings(baseSettings({ on: false }));
  ran = [];
  const c = await mcpAs(null);
  assert.equal((await call(c, "open_world", { project: "tienda", key: KEY, actor: AGENT })).__error, "WORLD_OFF");
  assert.equal(ran.length, 0);
  await setSettings(baseSettings());
});

test("I3-8 #1: the default template loads into a real local Postgres copy (skips with no local Postgres)", async (t) => {
  const user = decodeURIComponent(PG_USER);
  const admin = new pg.Client({ host: "127.0.0.1", user, database: "postgres", connectionTimeoutMillis: 3_000 });
  admin.on("error", () => undefined);
  try {
    await admin.connect();
  } catch {
    t.skip("no local Postgres answers");
    return;
  } finally {
    await admin.end().catch(() => undefined);
  }
  // The app's database does not even exist: without real data it is never opened.
  const appDb = `pla_i3_8_${createHash("sha256").update(import.meta.dirname).digest("hex").slice(0, 6)}`;
  writeFileSync(path.join(repo, ".env"), `DATABASE_URL=postgres://${PG_USER}@localhost:5432/${appDb}\n`);
  const { shellExec } = await import("../src/captures/run.js");
  const { pgPathFor } = await import("../src/captures/prueba.js");
  world.setWorldDeps({ git: fakeGit as never, exec: shellExec, env: worldEnv(), pgPath: pgPathFor });
  try {
    const r = await world.openWorld(db, { project: "tienda", key: KEY }).catch((e: Json) => ({ error: e.code, detail: e.detail }) as Json);
    if ((r as Json).error) {
      t.skip(`psql could not be run here: ${JSON.stringify(r)}`);
      return;
    }
    const copy = new pg.Client({ host: "127.0.0.1", user, database: `${appDb}_mundo_tnd_1`, connectionTimeoutMillis: 3_000 });
    await copy.connect();
    const rows = (await copy.query("select first_name, email from plania_people order by n")).rows as Json[];
    await copy.end();
    assert.equal(rows.length, 12);
    assert.equal(rows[0]!.email, inventPeople(KEY, 1)[0]!.email);
    await world.closeWorld(db, { project: "tienda", key: KEY });
    const check = new pg.Client({ host: "127.0.0.1", user, database: "postgres", connectionTimeoutMillis: 3_000 });
    await check.connect();
    const left = (await check.query("select 1 from pg_database where datname = $1", [`${appDb}_mundo_tnd_1`])).rowCount;
    const appMade = (await check.query("select 1 from pg_database where datname = $1", [appDb])).rowCount;
    await check.end();
    assert.equal(left, 0, "close_world drops the data copy");
    assert.equal(appMade, 0, "the app's database was never created or read");
  } finally {
    world.setWorldDeps({ git: fakeGit as never, exec: fakeExec as never, env: worldEnv(), pgPath: async () => process.env.PATH ?? "" });
    writeFileSync(path.join(repo, ".env"), `DATABASE_URL=${APP_URL}\n`);
  }
});

// ---- Check 2: the verifier writes scenarios before any worker starts

test("I3-8 #2: an approved behaviour holds the worker (held scenarios) and queues the verifier; the loop wants the verifier first", async () => {
  // The owner writes a behaviour on the screen: approved as written.
  const added = await http("POST", `/api/projects/tienda/world/${KEY}/behaviours`, { text: BEHAVIOUR });
  assert.equal(added.status, 200, added.text);
  assert.equal(JSON.parse(added.text).behaviour.state, "approved");
  const taller = await agentId("taller-tienda");
  const qa = await agentId(await qaSlug());
  // The loop's model: the ticket is Ready with a pending scenario, so the verifier is wanted on it, not Taller.
  const state = await loadLoopState(db, new Date());
  const task = state.tasks.find((x) => x.key === KEY)!;
  assert.equal(task.scenariosPending, true);
  const wants = desired(state).filter((w) => w.taskKey === KEY);
  assert.deepEqual(wants.map((w) => [w.agentId, w.rule]), [[qa, "scenarios-first"]]);
  assert.equal(turnOf(state, task), null, "the verifier's turn: no run of it exists yet");

  const run = await store.fix(async (uow) => (await uow.insert("agentRuns", { agentId: taller, projectId: pid, role: "taller", status: "queued", summary: "q", taskKey: KEY, workKey: `task:${KEY}`, trigger: "event", lane: "work" })).id);
  const r = await runner.admit(db, new Date(), deps() as never);
  assert.deepEqual(r.outcomes.get(run), { kind: "held", code: "scenarios", summary: "queued: hidden scenarios first" });
  assert.equal((await store.get("agentRuns", { id: run }))!.heldCode, "scenarios");
  const verifierRuns = await store.find("agentRuns", { agentId: qa, taskKey: KEY });
  assert.equal(verifierRuns.length, 1, "the verifier is queued once");
  assert.equal(verifierRuns[0]!.role, "qa");
  // A second pass holds the worker again and does not queue the verifier twice.
  await runner.admit(db, new Date(), deps() as never).catch(() => null);
  assert.equal((await store.find("agentRuns", { agentId: qa, taskKey: KEY, role: "qa" })).length, 1);
  assert.equal((await store.get("agentRuns", { id: run }))!.heldCode, "scenarios");
  workerRun = run;
  verifierRun = verifierRuns[0]!.id;
});

test("I3-8 #2: a project without the world, and a ticket with no behaviours, are never held", async () => {
  const taller = await agentId("taller-tienda");
  await writes.createTask(db, { project: "tienda", key: "TND-2", title: "Sin comportamientos", scope: "s", checks: ["c"] }, webCtx);
  assert.equal(await records.scenariosPending(db, await store.get("projects", { id: pid }) as never, (await store.get("tasks", { projectId: pid, key: "TND-2" }))!.id), false);
  await setSettings(baseSettings({ on: false }));
  assert.equal(await records.scenariosPending(db, (await store.get("projects", { id: pid }))! as never, (await store.get("tasks", { projectId: pid, key: KEY }))!.id), false);
  const state = await loadLoopState(db, new Date());
  assert.equal(state.tasks.find((x) => x.key === KEY)!.scenariosPending, undefined);
  assert.ok(desired(state).some((w) => w.taskKey === KEY && w.agentId === taller), "without the world the worker is wanted as before");
  await setSettings(baseSettings());
});

// ---- Checks 3 and 4, and hiding

test("I3-8 #3/#4: only the verifier writes and judges scenarios; one that passes on the old version is no proof; the gate waits for old-fails-new-passes", async () => {
  // The verifier's run is live, by its own token.
  await store.fix((uow) => uow.update("agentRuns", { id: verifierRun }, { status: "running", startedAt: uow.now }));
  const worker = await mcpAs(workerRun);
  const anon = await mcpAs(null);
  const verifier = await mcpAs(verifierRun);
  const b = (await call(worker, "list_behaviours", { project: "tienda", key: KEY })).behaviours[0] as Json;
  assert.equal(b.status, "waiting_scenarios");
  const scenario = { project: "tienda", key: KEY, behaviour_id: b.id, steps: [`Pagar con la tarjeta de prueba ${MARKER}`, "Abrir el recibo"], check: `node check-receipt.js ${MARKER}`, actor: AGENT };
  for (const c of [worker, anon]) assert.equal((await call(c, "write_scenario", scenario)).__error, "VERIFIER_ONLY");
  // An agent records the owner's words; it stays proposed, and an agent cannot approve it.
  const proposed = await call(worker, "propose_behaviour", { project: "tienda", key: KEY, text: "Cuando yo cancelo, veo el reembolso", actor: AGENT });
  assert.equal(proposed.behaviour.state, "proposed");
  await assert.rejects(records.decideBehaviour(db, { project: "tienda", key: KEY, id: proposed.behaviour.id, state: "approved" }, { actor: AGENT }), (e: Json) => e.code === "VERIFIER_ONLY");
  assert.equal((await call(verifier, "write_scenario", { ...scenario, behaviour_id: proposed.behaviour.id })).__error, "BEHAVIOUR_NOT_APPROVED");

  const written = await call(verifier, "write_scenario", scenario);
  assert.equal(written.__error, undefined, written.__raw);
  const sid = written.scenario.id as string;
  // The worker is no longer held once every approved behaviour has a scenario.
  assert.equal(await records.scenariosPending(db, (await store.get("projects", { id: pid }))! as never, (await store.get("tasks", { projectId: pid, key: KEY }))!.id), false);

  const result = (version: string, commit: string, passed: boolean) => ({ project: "tienda", scenario_id: sid, version, commit, passed, note: `printed ${MARKER}`, actor: AGENT });
  for (const c of [worker, anon]) assert.equal((await call(c, "record_scenario_result", result("old", OLD, false))).__error, "VERIFIER_ONLY");
  assert.equal((await call(verifier, "record_scenario_result", result("old", NEW, false))).__error, "SCENARIO_WRONG_VERSION");
  // Check 3: a scenario that passes on the old version is rejected as proof.
  const onOld = await call(verifier, "record_scenario_result", result("old", OLD, true));
  assert.equal(onOld.rejected, "passes_on_old", onOld.__raw);
  const onNew = await call(verifier, "record_scenario_result", result("new", NEW.slice(0, 12), true));
  assert.equal(onNew.proof, "passes_on_old", "still no proof while it passes on the old version");
  // The domain events landed with the results, ids only.
  const de = await store.find("domainEvents", { projectId: pid, type: ["scenario.passed", "scenario.failed"] });
  assert.deepEqual(de.map((e) => [e.type, e.payload.version]).sort(), [["scenario.passed", "new"], ["scenario.passed", "old"]]);

  // The worker's way to In review is refused while the scenario is no proof (evidence and checks are in order).
  const t = (await store.get("tasks", { projectId: pid, key: KEY }))!;
  await waiveCheck(db, { project: "tienda", key: KEY, n: 1, reason: "test" }, webCtx);
  await store.fix(async (uow) => {
    await uow.update("tasks", { id: t.id }, { status: "In progress", owner: AGENT, claimedAt: new Date(Date.now() - 120_000), leaseUntil: new Date(Date.now() + 3_600_000) });
    await uow.insert("results", { taskId: t.id, kind: "test", verdict: "pass", cite: "node --test: 3 pass", actor: AGENT });
  });
  const toReview = async () => {
    const cur = (await store.get("tasks", { id: t.id }))!;
    return writes.setTask(db, { project: "tienda", key: KEY, version: cur.version, status: "In review" }, { actor: AGENT }).then(
      () => null,
      (e: Json) => e,
    );
  };
  const refused = await toReview();
  assert.equal(refused?.code, "SCENARIO_NOT_PROOF", JSON.stringify(refused));
  // Check 4: the refusal names the behaviour, never a step.
  assert.ok(JSON.stringify(refused.detail).includes(BEHAVIOUR));
  assert.ok(!JSON.stringify(refused.detail).includes(MARKER));
  assert.equal(refused.detail.behaviours[0].status, "not_proof");

  // The verifier runs it again: it fails on old and passes on new. Older results are moved back so "latest" is clear.
  await store.fix((uow) => uow.update("scenarioResults", { scenarioId: sid }, { at: new Date(Date.now() - 60_000) }));
  const failsOld = await call(verifier, "record_scenario_result", result("old", OLD, false));
  assert.equal(failsOld.proof, "proven", failsOld.__raw);
  assert.equal(failsOld.rejected, undefined);
  assert.equal((await call(worker, "list_behaviours", { project: "tienda", key: KEY })).behaviours.find((x: Json) => x.id === b.id).status, "proven");
  // A new run that fails on the branch: the worker reads which behaviour failed, never how.
  await store.fix((uow) => uow.update("scenarioResults", { scenarioId: sid, version: "new" }, { at: new Date(Date.now() - 30_000) }));
  await call(verifier, "record_scenario_result", result("new", NEW, false));
  const block = await records.worldBlock(db, { project: (await store.get("projects", { id: pid }))!, taskKey: KEY, role: "taller" });
  assert.ok(block!.includes(BEHAVIOUR) && block!.includes("FAILED"), block!);
  assert.ok(!block!.includes(MARKER), "a worker's context names the behaviour and holds no step");
  assert.ok(!block!.includes("Abrir el recibo"));
  assert.equal((await toReview())?.code, "SCENARIO_NOT_PROOF");
  // Passing again on new makes it proof; the gate opens.
  await store.fix((uow) => uow.update("scenarioResults", { scenarioId: sid, version: "new" }, { at: new Date(Date.now() - 20_000) }));
  await call(verifier, "record_scenario_result", result("new", NEW, true));
  const after = await toReview();
  assert.notEqual(after?.code, "SCENARIO_NOT_PROOF", JSON.stringify(after));
  // The verifier and the owner see the hidden parts.
  const seen = await call(verifier, "list_behaviours", { project: "tienda", key: KEY });
  assert.ok(seen.__raw.includes(MARKER));
  const ownerSees = await http("GET", `/api/projects/tienda/world/${KEY}`);
  assert.equal(ownerSees.status, 200);
  assert.ok(ownerSees.text.includes(MARKER));
});

test("I3-8 hiding: nothing a worker token can read holds a scenario's step, check or note", async () => {
  const worker = await mcpAs(workerRun);
  const anon = await mcpAs(null);
  const seen: string[] = [];
  const leaks: string[] = [];
  const look = (where: string, text: string) => {
    seen.push(where);
    if (text.includes(MARKER)) leaks.push(where);
  };
  // Every read-only tool, with the project, the ticket and a placeholder for anything else it requires.
  const { tools } = await worker.listTools();
  const reads = tools.filter((t) => t.annotations?.readOnlyHint);
  assert.ok(reads.some((t) => t.name === "list_behaviours") && reads.length > 10, `read-only tools: ${reads.length}`);
  const known: Json = { project: "tienda", key: KEY, keys: [KEY], query: "recibo", actor: AGENT, limit: 50 };
  for (const c of [worker, anon]) {
    for (const t of reads) {
      const schema = t.inputSchema as { properties?: Record<string, Json>; required?: string[] };
      const args: Json = {};
      for (const [name, prop] of Object.entries(schema.properties ?? {})) {
        if (name in known) args[name] = known[name];
        else if ((schema.required ?? []).includes(name)) args[name] = prop.type === "number" || prop.type === "integer" ? 1 : prop.type === "boolean" ? false : prop.type === "array" ? [] : prop.type === "object" ? {} : "x";
      }
      const r = await c.callTool({ name: t.name, arguments: args }).catch((e: unknown) => ({ content: [{ text: String(e) }] }));
      look(`tool ${t.name}`, JSON.stringify(r));
    }
    // The tools a run starts and works with, beyond the read-only ones.
    for (const [name, args] of [
      ["start", { project: "tienda", key: KEY, actor: AGENT }],
      ["get_context", { project: "tienda", key: KEY }],
      ["list_events", { project: "tienda", limit: 500 }],
      ["get_digest", {}],
    ] as const) {
      look(`tool ${name} (again)`, JSON.stringify(await c.callTool({ name, arguments: args as Json }).catch((e: unknown) => String(e))));
    }
  }
  // The worker's prompt block, every event and domain event payload, and the HTTP routes a Bearer opens.
  look("worker prompt block", String(await records.worldBlock(db, { project: (await store.get("projects", { id: pid }))!, taskKey: KEY, role: "taller" })));
  look("events", JSON.stringify(await store.find("events", { projectId: pid })));
  look("domain events", JSON.stringify(await store.find("domainEvents", { projectId: pid })));
  const bearer = { Authorization: `Bearer ${TEST_BEARER}` };
  for (const url of ["/bot/v1/digest", "/bot/v1/projects", "/bot/v1/running", "/bot/v1/inbox", "/bot/v1/events?project=tienda", "/api/export/tienda.json", "/api/export-all", `/api/projects/tienda/world/${KEY}`]) {
    const r = await http("GET", url, undefined, bearer);
    look(`GET ${url} (${r.status})`, r.text);
  }
  // The owner's route refuses a Bearer outright.
  assert.equal((await http("GET", `/api/projects/tienda/world/${KEY}`, undefined, bearer)).status, 401);
  assert.deepEqual(leaks, [], `leaked at: ${leaks.join(", ")}`);
  assert.ok(seen.length > 40, `places scanned: ${seen.length}`);
  // Sanity: the marker is in the store, so the scan could have found it.
  assert.ok(JSON.stringify(await store.find("scenarios", { projectId: pid })).includes(MARKER));
});
