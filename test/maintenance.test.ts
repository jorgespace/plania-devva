// PLA-I3-19 (Mantenimiento y usuarios simulados, docs/maintenance.md). Against a throwaway (t_*) store, with fake git,
// a fake Claude process, the clock and the plan reading injected, and no network:
//   - the tender's own schedule: off unless the project is on the four functions and its seat has a cadence; its three
//     jobs decide what the run is asked (twins refreshed through the seam, today none; documents that no longer match
//     the plan or the code; tidy-ups where the code keeps breaking), each recorded as a routine run;
//   - check 1: a tender's tidy-up is an ordinary ticket held by the same proof rule as any change: its worker run is
//     held for the hidden scenarios and the verifier is queued, the tender is refused every verifier write and cannot
//     move it to In review, and only a verifier's proof frees it;
//   - check 2: a simulated user starts only when the night scheduler reports plan left over: never by day, with the
//     share used, with the window at its limit or unknown, or while a mission could still use the plan; one starts when
//     there is plan left, tool-limited, on the test copy only;
//   - the walk's result is recorded by that run alone, never counts as proof, and reaches the Producto map as a number
//     per part that never changes the part's colour.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
process.env.PLANIA_KIT_DIR = path.join(ROOT, "kit");
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_LOOP = "off";
process.env.PLANIA_PROMPTS_PROJECT = "cuida";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-maintenance-"));
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { webCtx } = await import("../src/mcp/tx.js");
const world = await import("../src/world/world.js");
const records = await import("../src/world/records.js");
const { enqueueWake } = await import("../src/runner/events.js");
const runner = await import("../src/runner/runner.js");
const fns = await import("../src/runner/functions.js");
const tender = await import("../src/runner/tender/index.js");
const jobs = await import("../src/runner/tender/jobs.js");
const people = await import("../src/runner/night/people.js");
const { hourAt } = await import("../src/runner/night/settings.js");
const { setTwinDirectory, NO_TWINS } = await import("../src/sketches/twins.js");
const { productMap } = await import("../src/screen/producto.js");
const { listRoutineRuns } = await import("../src/mcp/delegation.js");

type Json = Record<string, any>;
const ACTOR = { agent: "test", session_id: "maintenance-test" };
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const T0 = new Date();
const H = hourAt(T0);
const NIGHT_HOURS = { from_hour: H, to_hour: (H + 2) % 24 };
const DAY_HOURS = { from_hour: (H + 3) % 24, to_hour: (H + 5) % 24 };
const COPY = "http://127.0.0.1:4173";
const ok = { code: 0, stdout: "", stderr: "" };

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let repo = "";
const clients: Client[] = [];

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown) => {
  const res = await app.request(url, { method, headers: owner(), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json().catch(() => null)) as Json };
};
async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = runId ? { tokenId: "00000000-0000-4000-8000-00000000000c", agent: "test", machine: "test-mac", scopes: ["read", "write"] as never, runId } : undefined;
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
const project = async () => (await store.get("projects", { id: pid }))!;
const agent = async (slug: string) => (await store.get("agents", { slug }))!;
const setRun = (id: string, fields: Json) => store.fix((uow) => uow.update("agentRuns", { id }, fields as never));
const endAllRuns = () => store.fix(async (uow) => {
  for (const r of await uow.find("agentRuns", { status: ["queued", "starting", "running"] })) await uow.update("agentRuns", { id: r.id }, { status: "ok", endedAt: new Date() } as never);
});
async function setNight(value: Json | null) {
  await setProject(db, { project: "cuida", version: (await project()).version, settings: { night: value } } as never, webCtx);
}
async function reading(fields: Json | null) {
  await store.fix(async (uow) => {
    await uow.delete("planReadings", {});
    if (fields) await uow.insert("planReadings", { at: new Date(), source: "stream", status: "allowed", fiveHourPct: 5, sevenDayPct: 40, fiveHourResetsAt: new Date(Date.now() + 3 * 3_600_000), sevenDayResetsAt: new Date(Date.now() + 3 * 86_400_000), ...fields } as never);
  });
}

// The product's repo as the tender reads it: its start branch lists two files and a README naming one that is gone.
const README = "# Cuida\n\nStart at `src/app.ts`. Payments live in `src/pagos/cobro.ts`. See [the guide](docs/guia.md).\n";
const repoGit = async (args: string[]) => {
  if (args[0] === "ls-tree") return { ...ok, stdout: "README.md\nsrc/app.ts\nsrc/pagos/tarjeta.ts\n" };
  if (args[0] === "show" && args[1]!.endsWith(":README.md")) return { ...ok, stdout: README };
  return { code: 1, stdout: "", stderr: "unexpected" };
};
const worldGit = async (args: string[]) => {
  if (args[0] === "rev-parse") return { ...ok, stdout: `${NEW}\n` };
  if (args[0] === "merge-base") return { ...ok, stdout: `${OLD}\n` };
  if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
  return ok;
};

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  pid = await store.fix(async (uow) => {
    if (!(await uow.get("agents", { slug: "ceo" }))) await uow.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    for (const p of await uow.find("projects")) await uow.update("projects", { id: p.id }, { runsPaused: true });
    for (const a of await uow.find("agents", { adapter: "claude_code" })) await uow.update("agents", { id: a.id }, { status: "retired" });
    const p = await uow.insert("projects", { slug: "cuida", title: "Cuida", keyPrefix: "CUI", runsPaused: false });
    for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await uow.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}\nNever main.`, actor: ACTOR });
    if (!(await uow.get("runnerSettings", { id: 1 }))) await uow.insert("runnerSettings", { id: 1 });
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false, cooldownMinutes: 0, maxConcurrent: 4, guardOverride: true });
    return p.id;
  });
  await reading({});
  const proj = { id: pid, slug: "cuida", title: "Cuida" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await store.fix((uow) => uow.update("projects", { id: pid }, { settings: { world: { on: true }, local: { repo_path: repo } } as never }));
  world.setWorldDeps({ git: worldGit as never, exec: (async () => ok) as never, env: { PLANIA_WORKTREES_ROOT: path.join(scratch, "worktrees") } as NodeJS.ProcessEnv, pgPath: async () => "" });
});

after(async () => {
  world.setWorldDeps(null);
  setTwinDirectory(null);
  await runner.waitForAllRuns();
  for (const c of clients) await c.close().catch(() => undefined);
  await closeDb();
  await store.end();
  rmSync(scratch, { recursive: true, force: true });
});

// ---- The tender's schedule

test("the tender has no schedule until its seat has a cadence, and none at all off the four functions", async () => {
  // On the ten roles there is no tender seat; a cadence set on one left behind by a switch starts nothing.
  await setProject(db, { project: "cuida", version: (await project()).version, settings: { crew: "functions" } }, webCtx);
  const seat = await agent("tender-cuida");
  assert.equal(seat.heartbeatMinutes, null, "made with no schedule");
  assert.equal((await tender.wakeTender(db, seat, new Date(), { git: repoGit as never })).kind, "off");
  await store.fix((uow) => uow.update("agents", { id: seat.id }, { heartbeatMinutes: 60 } as never));
  await setProject(db, { project: "cuida", version: (await project()).version, settings: { crew: null } }, webCtx);
  assert.equal((await tender.wakeTender(db, await agent("tender-cuida"), new Date(), { git: repoGit as never })).kind, "off", "back on the ten roles: off");
  assert.equal(await store.count("agentRuns", { projectId: pid }), 0);
  assert.equal(await store.count("routineRuns", { agent: "tender-cuida" }), 0);
  await setProject(db, { project: "cuida", version: (await project()).version, settings: { crew: "functions" } }, webCtx);
  assert.ok(tender.isTenderSeat(await agent("tender-cuida")));
  assert.ok(!tender.isTenderSeat(await agent("planner-cuida")));
});

let tenderRun = "";
let tidyTitle = "";
test("its three jobs decide what the run is asked: no twins (said so), documents that no longer match, tidy-ups where the code keeps breaking", async () => {
  // The plan: a document naming a card that does not exist and one that was dropped; three recent bugs in one area.
  await writes.createTask(db, { project: "cuida", key: "CUI-2", title: "Algo que se descartó", scope: "s", checks: ["c"] } as never, webCtx);
  await store.fix(async (uow) => {
    await uow.update("tasks", { projectId: pid, key: "CUI-2" }, { status: "Won't do" } as never);
    await uow.insert("docs", { projectId: pid, title: "Cómo cobramos", markdown: "Ver CUI-2 y CUI-99 para el detalle.", actor: ACTOR });
  });
  for (const n of [11, 12, 13]) await writes.createTask(db, { project: "cuida", key: `CUI-${n}`, title: `Falla al cobrar ${n}`, scope: "s", checks: ["c"], work_type: "bug", severity: "S3", areas: ["src/pagos"] } as never, webCtx);
  // One bug elsewhere is not enough for a tidy-up.
  await writes.createTask(db, { project: "cuida", key: "CUI-14", title: "Falla en la agenda", scope: "s", checks: ["c"], work_type: "bug", severity: "S3", areas: ["src/agenda"] } as never, webCtx);

  const seat = await agent("tender-cuida");
  const now = new Date();
  const out = await tender.wakeTender(db, seat, now, { git: repoGit as never });
  assert.equal(out.kind, "queued", JSON.stringify(out));
  const plan = out.plan!;
  // Refresh twins: the directory lists none, so it does nothing and says so.
  assert.deepEqual(plan.twins, { listed: 0, refreshed: [], note: "No twins listed: nothing to refresh." });
  // Keep documents true: the plan's document and the repo's README.
  assert.equal(plan.docs.length, 2, JSON.stringify(plan.docs));
  const planDoc = plan.docs.find((f) => f.detail.includes("Cómo cobramos"))!;
  assert.match(planDoc.detail, /do not exist: CUI-99/);
  assert.match(planDoc.detail, /dropped \(Won't do\): CUI-2/);
  const readme = plan.docs.find((f) => f.detail.startsWith("README.md"))!;
  assert.match(readme.detail, /src\/pagos\/cobro\.ts/);
  assert.match(readme.detail, /docs\/guia\.md/);
  assert.doesNotMatch(readme.detail, /src\/app\.ts/, "a file the repo has is not reported");
  // Propose tidy-ups: the area with three bugs, not the one with one.
  assert.equal(plan.tidy.length, 1);
  assert.match(plan.tidy[0]!.detail, /src\/pagos had 3 bug tickets/);
  tidyTitle = plan.tidy[0]!.title;
  // The titles the owner reads carry no card key.
  for (const f of [...plan.docs, ...plan.tidy]) assert.doesNotMatch(f.title, /\bCUI-\d+/);
  // One tender run, told exactly those items.
  const run = (await store.get("agentRuns", { id: out.runId! }))!;
  tenderRun = run.id;
  assert.equal(run.function, "tender");
  assert.equal(run.trigger, "cadence");
  assert.equal(run.taskKey, null);
  assert.ok(run.reason!.startsWith(jobs.TENDER_MARK));
  for (const f of [...plan.docs, ...plan.tidy]) assert.ok(run.reason!.includes(f.title));
  assert.match(run.reason!, /create_task/);
  assert.match(run.reason!, /Never edit a file, never move a card forward/);
  // Each job's outcome is a routine run of the seat.
  const routines = (await listRoutineRuns(db, { agent: "tender-cuida" } as never)).runs as Json[];
  const by = Object.fromEntries(routines.map((r) => [r.routine, r]));
  assert.deepEqual(Object.keys(by).sort(), ["tender.docs", "tender.tidy", "tender.twins"]);
  assert.equal(by["tender.twins"].status, "skipped");
  assert.match(by["tender.twins"].summary, /No twins listed/);
  assert.equal(by["tender.docs"].status, "ok");
  assert.equal(by["tender.tidy"].status, "ok");
  // Inside its cadence, a second tick does nothing.
  assert.equal((await tender.wakeTender(db, await agent("tender-cuida"), new Date(now.getTime() + 60_000), { git: repoGit as never })).kind, "cadence");
});

test("twins: whatever the directory lists is refreshed by the tender's code, never by the run", async () => {
  const refreshed: string[] = [];
  const dir = { ...NO_TWINS, twinsOf: async () => [{ service: "Stripe", url: "http://127.0.0.1:9" }], refresh: async (t: { service: string }) => (refreshed.push(t.service), { ok: true, detail: "" }) };
  assert.deepEqual(await jobs.refreshTwins(await project(), dir), { listed: 1, refreshed: [{ service: "Stripe", ok: true }], note: "Refreshed 1 twins." });
  assert.deepEqual(refreshed, ["Stripe"]);
  assert.equal((await jobs.refreshTwins(await project(), NO_TWINS)).listed, 0);
  // Pure pieces of the document check.
  assert.deepEqual(jobs.keysIn("CUI-1, CUI-I3-2 and ZIG-4", "CUI"), ["CUI-1", "CUI-I3-2"]);
  assert.deepEqual(jobs.missingPaths("docs/a.md", "see [b](b.md) and `src/x.ts` and [web](https://x.y)", new Set(["docs/b.md", "src/x.ts"])), []);
  assert.deepEqual(jobs.missingPaths("docs/a.md", "see [c](c.md)", new Set(["docs/b.md"])), ["c.md"]);
});

// ---- Check 1

let tidyKey = "";
test("check 1: the tender's tidy-up is an ordinary ticket, held by the same proof rule as any change; the tender never verifies or moves it", async () => {
  await setRun(tenderRun, { status: "running", startedAt: new Date() });
  const t = await mcpAs(tenderRun);
  // The tender proposes it through the normal tool, as its run was asked.
  const made = await call(t, "create_task", { project: "cuida", title: tidyTitle, scope: "Ordenar el cobro sin cambiar lo que hace.", checks: ["Todo sigue igual para quien paga"], work_type: "debt", origin: "discovered", areas: ["src/pagos"], actor: ACTOR });
  assert.equal(made.__error, undefined, made.__raw);
  tidyKey = made.key;
  const row = (await store.get("tasks", { projectId: pid, key: tidyKey }))!;
  assert.equal(row.status, "Backlog", "a proposal: it waits for the owner or the planner");
  assert.equal(row.origin, "discovered");
  // The same pass again proposes nothing twice: the ticket is open with that title.
  const again = await jobs.tenderPlan(db, await project(), new Date(), { git: repoGit as never });
  assert.ok(!again.tidy.some((f) => f.title === tidyTitle));

  // The owner approves what must still hold and makes it Ready: from here it is any change.
  const added = await http("POST", `/api/projects/cuida/world/${tidyKey}/behaviours`, { text: "Cuando pago con tarjeta, veo el recibo como antes" });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  await store.fix((uow) => uow.update("tasks", { id: row.id }, { status: "Ready", branch: `plania/${tidyKey.toLowerCase()}`, statusChangedAt: new Date(Date.now() - 60_000) } as never));

  // Its build is held for the hidden scenarios and the verifier is queued, as for every change.
  const asked = (await enqueueWake(db, { agent: await agent("worker-cuida"), project: { id: pid, slug: "cuida" }, taskKey: tidyKey, reason: "build it", trigger: "owner" })) as Json;
  assert.equal(asked.kind, "queued", JSON.stringify(asked));
  const noStart = { env: { HOME: scratch, PATH: "/usr/bin:/bin", CLAUDE_CODE_BIN: "/fake/claude", PLANIA_LOOP: "off" } as NodeJS.ProcessEnv, logDir: scratch, tmpDir: scratch, worktreeRoot: scratch, footprints: false, git: async () => ok, spawn: () => { throw new Error("no run may start"); }, kill: () => undefined, machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }), probeUsage: async () => null, reportTokens: async () => undefined };
  const admitted = await runner.admit(db, new Date(), noStart as never);
  assert.equal(admitted.outcomes.get(asked.runId)?.kind, "held");
  assert.equal((await store.get("agentRuns", { id: asked.runId }))!.heldCode, "scenarios");
  const verifierRun = (await store.find("agentRuns", { projectId: pid, taskKey: tidyKey })).find((r) => r.id !== asked.runId)!;
  assert.equal(verifierRun.function, "verifier", "the same verifier any change gets");

  // The tender cannot judge it, write its scenario, or move it on.
  const b = (await call(t, "list_behaviours", { project: "cuida", key: tidyKey })).behaviours[0] as Json;
  assert.equal(b.hidden, undefined);
  const ws = await call(t, "write_scenario", { project: "cuida", key: tidyKey, behaviour_id: b.id, steps: ["x"], check: "true", actor: ACTOR });
  assert.equal(ws.__error, "VERIFIER_ONLY", ws.__raw);
  assert.equal((await records.callerOf(db, { identity: { runId: tenderRun } })).kind, "worker");
  // Say a worker built it and holds it: the tender still cannot send it to review.
  await store.fix((uow) => uow.update("tasks", { id: row.id }, { status: "In progress", owner: { agent: "worker-cuida", session_id: "worker-session" }, claimedAt: new Date(), leaseUntil: new Date(Date.now() + 3_600_000) } as never));
  const held = await call(t, "set_task", { project: "cuida", key: tidyKey, version: (await store.get("tasks", { id: row.id }))!.version, status: "In review", actor: ACTOR });
  assert.equal(held.__error, "NOT_OWNER", held.__raw);
  // Even with nobody holding it and a passing result of its own, the proof rule holds it: no proven scenario, no In review.
  await store.fix((uow) => uow.update("tasks", { id: row.id }, { owner: null, leaseUntil: null } as never));
  const evidence = await call(t, "add_result", { project: "cuida", key: tidyKey, kind: "test", verdict: "pass", cite: "node --test: 3 pass", check_ns: [1], actor: ACTOR });
  assert.equal(evidence.__error, undefined, evidence.__raw);
  const cur = (await store.get("tasks", { id: row.id }))!;
  const toReview = await call(t, "set_task", { project: "cuida", key: tidyKey, version: cur.version, status: "In review", actor: ACTOR });
  assert.equal(toReview.__error, "SCENARIO_NOT_PROOF", toReview.__raw);
  const finished = await call(t, "finish", { project: "cuida", key: tidyKey, pr_url: "https://github.com/example/cuida/pull/9", result: { kind: "test", verdict: "pass", cite: "ok" }, actor: ACTOR });
  assert.ok(finished.__error, "finish is refused too");
  assert.equal((await store.get("tasks", { id: row.id }))!.status, "In progress");
  // Nothing the tender is offered lands, opens a pull request, builds or judges.
  for (const tool of ["open_pr", "finish", "start", "claim", "write_scenario", "record_scenario_result", "record_clip", "set_project", "batch"]) assert.ok(!fns.functionDefs().tender!.tools.includes(tool), `tender: ${tool}`);

  // Only a verifier that never saw the build proves it, as for any change.
  await setRun(verifierRun.id, { status: "running", startedAt: new Date() });
  const v = await mcpAs(verifierRun.id);
  const written = await call(v, "write_scenario", { project: "cuida", key: tidyKey, behaviour_id: b.id, steps: ["Pagar", "Ver el recibo"], check: "node check-recibo.js", actor: ACTOR });
  assert.equal(written.__error, undefined, written.__raw);
  const sid = written.scenario.id;
  // Its results are the verifier's alone: the tender's are refused on both versions.
  for (const [version, commit] of [["old", OLD], ["new", NEW]] as const) {
    const r = await call(t, "record_scenario_result", { project: "cuida", scenario_id: sid, version, commit, passed: version === "new", actor: ACTOR });
    assert.equal(r.__error, "VERIFIER_ONLY", r.__raw);
  }
  assert.equal((await call(v, "record_scenario_result", { project: "cuida", scenario_id: sid, version: "old", commit: OLD, passed: false, actor: ACTOR })).__error, undefined);
  const proven = await call(v, "record_scenario_result", { project: "cuida", scenario_id: sid, version: "new", commit: NEW, passed: true, actor: ACTOR });
  assert.equal(proven.proof, "proven", proven.__raw);
  await endAllRuns();
});

// ---- Check 2: simulated users

let partId = "";
let userId = "";
test("the owner writes simulated users for a part of the map; agents and bad bodies are refused", async () => {
  // A part of the map: an initiative with an approved behaviour on one of its tickets.
  const ini = await writes.createTask(db, { project: "cuida", kind: "initiative", title: "Pagar en línea", scope: "s" } as never, webCtx);
  partId = (await store.get("tasks", { projectId: pid, key: (ini as Json).key }))!.id;
  await writes.createTask(db, { project: "cuida", key: "CUI-30", title: "Pagar con tarjeta", scope: "s", checks: ["c"], parent_key: (ini as Json).key } as never, webCtx);
  assert.equal((await http("POST", "/api/projects/cuida/world/CUI-30/behaviours", { text: "Cuando pago, veo el recibo" })).status, 200);
  const bad = await http("POST", "/api/projects/cuida/simulated-users", { part_id: partId, goal: "", steps: ["x"] });
  assert.deepEqual([bad.status, bad.json.error, bad.json.field], [400, "INVALID_BODY", "goal"]);
  assert.equal((await http("POST", "/api/projects/cuida/simulated-users", { part_id: partId, goal: "Pagar", steps: [] })).json.field, "steps");
  assert.equal((await http("POST", "/api/projects/cuida/simulated-users", { part_id: "00000000-0000-4000-8000-000000000009", goal: "Pagar", steps: ["Abrir"] })).json.error, "NO_PART");
  const child = (await store.get("tasks", { projectId: pid, key: "CUI-30" }))!;
  assert.equal((await http("POST", "/api/projects/cuida/simulated-users", { part_id: child.id, goal: "Pagar", steps: ["Abrir"] })).json.error, "NO_PART", "a ticket under an initiative is not a part");
  const made = await http("POST", "/api/projects/cuida/simulated-users", { part_id: partId, goal: "Pagar una cita con tarjeta y ver el recibo", steps: ["Abrir la página de inicio", "Elegir una cita", "Pagar con la tarjeta de prueba"] });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  userId = made.json.id;
  // A Bearer never opens the owner's routes.
  const bearer = await app.request("/api/projects/cuida/simulated-users", { headers: { Authorization: "Bearer test-token" } });
  assert.equal(bearer.status, 401);
  assert.equal((await http("GET", "/api/projects/cuida/simulated-users")).json.users.length, 1);
});

test("check 2: no simulated user starts by day, with the share used, with the window at its limit or unknown, or while a mission could use the plan", async () => {
  const copyUrl = async () => COPY;
  const tick = (at = new Date()) => people.peopleTick(db, at, { copyUrl });
  const nothing = async (why: string) => {
    const before = await store.count("agentRuns", { projectId: pid });
    const out = await tick();
    assert.equal(out.started, null, `${why}: ${JSON.stringify(out)}`);
    assert.equal(out.why.cuida, why);
    assert.equal(await store.count("agentRuns", { projectId: pid }), before, `${why}: no run queued`);
  };
  // No night share: nothing, ever.
  await nothing("off");
  // By day.
  await setNight({ share_pct: 50, ...DAY_HOURS });
  await nothing("day");
  await setNight({ share_pct: 50, ...NIGHT_HOURS });
  // The window at its limit (the five-hour window past the company's guard), and unknown (no reading).
  await reading({ fiveHourPct: 85 });
  await nothing("window");
  await reading(null);
  await nothing("unknown");
  await reading({});
  // A mission could still use the plan: one waiting that may start now, and one working.
  const t = (await store.get("tasks", { projectId: pid, key: "CUI-30" }))!;
  await store.fix((uow) => uow.update("tasks", { id: t.id }, { status: "Ready" } as never));
  const mission = await store.fix((uow) => uow.insert("nightMissions", { projectId: pid, taskId: t.id, taskKey: "CUI-30", state: "waiting" } as never));
  await nothing("missions");
  await store.fix((uow) => uow.update("nightMissions", { id: mission.id }, { state: "working" } as never));
  await nothing("missions");
  await store.fix((uow) => uow.update("nightMissions", { id: mission.id }, { state: "passed", endReason: "proven" } as never));
  // The share used: this week's night work already took it (a past walk's plan counts).
  await setNight({ share_pct: 10, ...NIGHT_HOURS });
  const seat = await agent("verifier-cuida");
  const past = await store.fix((uow) => uow.insert("agentRuns", { agentId: seat.id, projectId: pid, role: "qa", function: "verifier", status: "ok", summary: "walk", taskKey: null, queuedAt: new Date(), startedAt: new Date(), endedAt: new Date(), workKey: "simuser:00000000-0000-4000-8000-0000000000aa", trigger: "event", lane: "work", inputTokens: 500_000, outputTokens: 0 } as never));
  await nothing("share");
  await store.fix((uow) => uow.delete("agentRuns", { id: past.id }));
  // No test copy answering on this machine, or one that is not local: no walk, never production.
  await setNight({ share_pct: 50, ...NIGHT_HOURS });
  for (const url of [null, "https://cuida.example.com"]) {
    const out = await people.peopleTick(db, new Date(), { copyUrl: async () => url });
    assert.deepEqual([out.started, out.why.cuida], [null, "no_copy"]);
  }
  assert.deepEqual(await people.planLeftOver(db, await project(), new Date()), { left: true });
});

let walkRun = "";
test("check 2: with plan left over one simulated user starts, on the verifier's seat, tool-limited, on the test copy, and only one", async () => {
  await endAllRuns();
  const out = await people.peopleTick(db, new Date(), { copyUrl: async () => COPY });
  assert.ok(out.started, JSON.stringify(out));
  walkRun = out.started!;
  const run = (await store.get("agentRuns", { id: walkRun }))!;
  assert.equal(run.workKey, `simuser:${userId}`);
  assert.equal(run.taskKey, null);
  assert.equal(run.role, "qa");
  assert.equal(run.function, "verifier");
  assert.equal(run.lane, "work");
  assert.ok(run.reason!.startsWith(people.SIMULATED_MARK));
  assert.match(run.reason!, /Pagar una cita con tarjeta y ver el recibo/);
  assert.match(run.reason!, /- Elegir una cita/);
  assert.ok(run.reason!.includes(COPY));
  assert.match(run.reason!, /never production/);
  // One at a time, and not again while it walks.
  const again = await people.peopleTick(db, new Date(), { copyUrl: async () => COPY });
  assert.equal(again.started, null);
  assert.equal(again.why["*"], "walking");

  // The runner offers it one Plania tool and never resumes a session for it.
  class FakeChild extends EventEmitter {
    pid = 61_000;
    stdout = new PassThrough();
    stderr = new PassThrough();
    finish(): void {
      this.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: "sess-walk", result: "OK", modelUsage: {} })}\n`);
      this.stdout.end();
      setImmediate(() => this.emit("exit", 0, null));
    }
  }
  const spawned: string[][] = [];
  const deps = {
    env: { HOME: scratch, PATH: "/usr/bin:/bin", PLANIA_RUNNER_TOKEN: "runner-token", PLANIA_PROMPTS_PROJECT: "cuida", CLAUDE_CODE_BIN: "/fake/bin/claude", PLANIA_EVENT_WAKES: "1", PLANIA_LOOP: "off" } as NodeJS.ProcessEnv,
    logDir: path.join(scratch, "logs"),
    tmpDir: path.join(scratch, "tmp"),
    worktreeRoot: path.join(scratch, "wt"),
    graceMs: 10,
    liveFlushMs: 0,
    footprints: false,
    testEnv: () => ({}),
    git: async () => ok,
    spawn: (_c: string, args: string[]) => {
      spawned.push(args);
      const child = new FakeChild();
      setImmediate(() => child.finish());
      return child;
    },
    kill: () => undefined,
    reportTokens: async () => undefined,
    probeUsage: async () => null,
    machine: () => ({ freeMb: 99_999, freeDiskGb: 999 }),
  };
  const admitted = await runner.admit(db, new Date(), deps as never);
  await runner.waitForAllRuns();
  assert.equal(spawned.length, 1, `the walk started: ${JSON.stringify([...admitted.outcomes.entries()])} ${JSON.stringify(await store.get("agentRuns", { id: walkRun }))}`);
  const args = spawned[0]!;
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1]!.split(",") : null);
  assert.deepEqual(flag("--allowedTools"), ["mcp__plania__record_simulated_result"]);
  assert.ok(flag("--disallowedTools")!.includes("mcp__plania__write_scenario"));
  assert.ok(flag("--disallowedTools")!.includes("mcp__plania__record_scenario_result"));
  assert.ok(!args.includes("--resume"));
  // Walked once tonight: the next tick leaves it until its next night.
  const later = await people.peopleTick(db, new Date(Date.now() + 60_000), { copyUrl: async () => COPY });
  assert.deepEqual([later.started, later.why.cuida], [null, "walked"]);
});

test("the walk records its own result; nobody else can, and it never counts as proof", async () => {
  await setRun(walkRun, { status: "running", endedAt: null });
  const w = await mcpAs(walkRun);
  const r = await call(w, "record_simulated_result", { project: "cuida", reached: true, note: "Pagó y vio el recibo", actor: ACTOR });
  assert.equal(r.__error, undefined, r.__raw);
  assert.deepEqual([r.simulated_user, r.reached], [userId, true]);
  // A walk is never the verifier, though it runs on the verifier's seat.
  assert.equal((await records.callerOf(db, { identity: { runId: walkRun } })).kind, "worker");
  const ws = await call(w, "write_scenario", { project: "cuida", key: "CUI-30", behaviour_id: "00000000-0000-4000-8000-000000000001", steps: ["x"], check: "true", actor: ACTOR });
  assert.equal(ws.__error, "VERIFIER_ONLY", ws.__raw);
  // Any other caller: a tender run, a token with no run, an ended walk.
  for (const c of [await mcpAs(tenderRun), await mcpAs(null)]) {
    const x = await call(c, "record_simulated_result", { project: "cuida", reached: false, actor: ACTOR });
    assert.equal(x.__error, "SIMULATED_USER_ONLY", x.__raw);
  }
  await setRun(walkRun, { status: "ok", endedAt: new Date() });
  assert.equal((await call(w, "record_simulated_result", { project: "cuida", reached: false, actor: ACTOR })).__error, "SIMULATED_USER_ONLY");
  assert.equal(await store.count("simulatedUserResults", { userId }), 1);
  // The log names ids and the outcome only.
  const ev = (await store.find("events", { projectId: pid, type: "simulated_user.walked" }))[0]!;
  assert.deepEqual(ev.payload, { user_id: userId, reached: true });
});

test("the map shows the share that reach their goal per part, and the part's colour stays the behaviours' alone", async () => {
  const partOf = async () => (await productMap(db)).projects.find((p) => p.slug === "cuida")!.parts.find((p) => p.id === partId)!;
  const before = await partOf();
  assert.deepEqual(before.people, { reached: 1, total: 1 });
  // A second user of the part, who did not make it.
  const second = await http("POST", "/api/projects/cuida/simulated-users", { part_id: partId, goal: "Cambiar la tarjeta guardada", steps: ["Abrir el perfil"] });
  const seat = await agent("verifier-cuida");
  await store.fix(async (uow) => {
    const run = await uow.insert("agentRuns", { agentId: seat.id, projectId: pid, role: "qa", function: "verifier", status: "ok", summary: "walk", taskKey: null, queuedAt: new Date(), workKey: `simuser:${second.json.id}`, trigger: "event", lane: "work" } as never);
    await uow.insert("simulatedUserResults", { projectId: pid, userId: second.json.id, runId: run.id, reached: false } as never);
  });
  const after = await partOf();
  assert.deepEqual(after.people, { reached: 1, total: 2 });
  assert.equal(after.color, before.color, "the users' number never changes the colour");
  assert.equal(after.green, before.green);
  // Retired, a user leaves the count.
  assert.equal((await http("POST", `/api/projects/cuida/simulated-users/${second.json.id}/retire`)).status, 200);
  assert.deepEqual((await partOf()).people, { reached: 1, total: 1 });
  // The screen's route carries the number and never the walk's note.
  const res = await app.request("/api/screen/producto", { headers: owner() });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(text.includes('"people":{"reached":1,"total":1}'), text.slice(0, 300));
  assert.ok(!text.includes("Pagó y vio el recibo"));
});
