// PLA-I86-8 (fork PLA-I3-19, Mantenimiento y usuarios simulados, docs/maintenance.md), on the throwaway
// plania_test_<hash> database, with fake git, a fake Claude process, the clock, the plan reading and
// the machine's memory injected, and no network:
//   - the tender's own schedule: off unless the project is on the four functions and its seat has a cadence; its three
//     jobs decide what the run is asked (twins refreshed through the seam, today none; documents that no longer match
//     the plan or the code; tidy-ups where the code keeps breaking), each recorded as a routine run;
//   - check 1: a tender's tidy-up is an ordinary ticket: a Backlog proposal made through create_task, never proposed
//     twice, and the tender cannot move it to In review or finish it, nor is it offered a tool that lands or builds.
// PLA-I93: the simulated users, the walks and the hidden scenarios that held a tidy-up went with El mundo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
process.env.PLANIA_KIT_DIR = path.join(ROOT, "kit");
useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_LOOP = "off";
process.env.PLANIA_PROMPTS_PROJECT = "cuida";
const scratch = mkdtempSync(path.join(tmpdir(), "plania-maintenance-"));
const { makeDb } = await import("../src/db/client.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { webCtx } = await import("../src/mcp/tx.js");
const runner = await import("../src/runner/runner.js");
const fns = await import("../src/runner/functions.js");
const tender = await import("../src/runner/tender/index.js");
const jobs = await import("../src/runner/tender/jobs.js");
const { setTwinDirectory, NO_TWINS } = await import("../src/sketches/twins.js");
const { listRoutineRuns } = await import("../src/mcp/delegation.js");

type Json = Record<string, any>;
const ACTOR = { agent: "test", session_id: "maintenance-test" };
const ok = { code: 0, stdout: "", stderr: "" };

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let repo = "";
const clients: Client[] = [];

const q = async (text: string, values: unknown[] = []) => (await raw.query(text, values)).rows as Json[];
const count = async (text: string, values: unknown[] = []) => Number((await q(text, values))[0]!.n);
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
  const text = r.content.map((x) => x.text).join("\n");
  let data: Json;
  try {
    data = JSON.parse(r.content[0]!.text);
  } catch {
    return { __error: "INVALID_INPUT", __raw: text };
  }
  return { ...(r.isError ? { __error: data.error } : {}), ...data, __raw: text };
}
const project = async () => (await sqlDb().query.projects.findFirst({ where: (p, { eq }) => eq(p.id, pid) }))!;
const agent = async (slug: string) => (await sqlDb().query.agents.findFirst({ where: (a, { eq }) => eq(a.slug, slug) }))!;
const runRow = async (id: string): Promise<Json> => (await q(`select * from agent_runs where id = $1`, [id]))[0]!;
const taskRow = async (key: string): Promise<Json> => (await q(`select * from tasks where project_id = $1 and key = $2`, [pid, key]))[0]!;
const setRun = (id: string, sets: string, values: unknown[] = []) => q(`update agent_runs set ${sets} where id = $1`, [id, ...values]);
async function reading(fields: Json | null) {
  await q(`delete from plan_readings`);
  if (fields)
    await q(
      `insert into plan_readings (at, source, status, five_hour_pct, seven_day_pct, five_hour_resets_at, seven_day_resets_at) values (now(), 'stream', 'allowed', $1, 40, now() + interval '3 hours', now() + interval '3 days')`,
      [fields.fiveHourPct ?? 5],
    );
}

// The product's repo as the tender reads it: its start branch lists two files and a README naming one that is gone.
const README = "# Cuida\n\nStart at `src/app.ts`. Payments live in `src/pagos/cobro.ts`. See [the guide](docs/guia.md).\n";
const repoGit = async (args: string[]) => {
  if (args[0] === "ls-tree") return { ...ok, stdout: "README.md\nsrc/app.ts\nsrc/pagos/tarjeta.ts\n" };
  if (args[0] === "show" && args[1]!.endsWith(":README.md")) return { ...ok, stdout: README };
  return { code: 1, stdout: "", stderr: "unexpected" };
};


before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await q(`insert into agents (slug, name, role, kind) values ('ceo', 'CEO', 'ceo', 'human') on conflict (slug) do nothing`);
  await q(`update projects set runs_paused = true`);
  await q(`update agents set status = 'retired' where adapter = 'claude_code'`);
  pid = (await q(`insert into projects (slug, title, key_prefix, runs_paused) values ('cuida', 'Cuida', 'CUI', false) returning id`))[0]!.id;
  for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await q(`insert into docs (project_id, title, markdown, actor) values ($1, $2, $3, $4)`, [pid, `Prompt: ${t}`, `# ${t}\nNever main.`, JSON.stringify(ACTOR)]);
  await q(`insert into runner_settings (id) values (1) on conflict do nothing`);
  await q(`update runner_settings set company_paused = false, cooldown_minutes = 0, max_concurrent = 4, guard_override = true`);
  await reading({});
  const proj = { id: pid, slug: "cuida", title: "Cuida" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  repo = path.join(scratch, "repo");
  mkdirSync(repo, { recursive: true });
  await q(`update projects set settings = jsonb_build_object('local', jsonb_build_object('repo_path', $2::text)) where id = $1`, [pid, repo]);
});

after(async () => {
  setTwinDirectory(null);
  await runner.waitForAllRuns();
  for (const c of clients) await c.close().catch(() => undefined);
  await closeDb();
  await raw.end();
  rmSync(scratch, { recursive: true, force: true });
});

const crew = async (value: "functions" | null) => q(`update projects set settings = settings || jsonb_build_object('crew', $2::jsonb), version = version + 1 where id = $1`, [pid, JSON.stringify(value)]);

// ---- The tender's schedule

test("the tender has no schedule until its seat has a cadence, and none at all off the four functions", async () => {
  // The switch goes through set_project (it makes the function seats).
  await setProject(db, { project: "cuida", version: (await project()).version, settings: { crew: "functions" } } as never, webCtx);
  const seat = await agent("tender-cuida");
  assert.equal(seat.heartbeatMinutes, null, "made with no schedule");
  assert.equal((await tender.wakeTender(db, seat, new Date(), { git: repoGit as never })).kind, "off");
  await q(`update agents set heartbeat_minutes = 60 where id = $1`, [seat.id]);
  // Back on the ten roles: a cadence set on a seat left behind by the switch starts nothing.
  await crew(null);
  assert.equal((await tender.wakeTender(db, await agent("tender-cuida"), new Date(), { git: repoGit as never })).kind, "off", "back on the ten roles: off");
  assert.equal(await count(`select count(*)::int as n from agent_runs where project_id = $1`, [pid]), 0);
  assert.equal(await count(`select count(*)::int as n from routine_runs where agent = 'tender-cuida'`), 0);
  await crew("functions");
  assert.ok(tender.isTenderSeat(await agent("tender-cuida")));
  assert.ok(!tender.isTenderSeat(await agent("planner-cuida")));
});

let tenderRun = "";
let tidyTitle = "";
test("its three jobs decide what the run is asked: no twins (said so), documents that no longer match, tidy-ups where the code keeps breaking", async () => {
  // The plan: a document naming a card that does not exist and one that was dropped; three recent bugs in one area.
  await writes.createTask(db, { project: "cuida", key: "CUI-2", title: "Algo que se descartó", scope: "s", checks: ["c"] } as never, webCtx);
  await q(`update tasks set status = 'Won''t do' where project_id = $1 and key = 'CUI-2'`, [pid]);
  await q(`insert into docs (project_id, title, markdown, actor) values ($1, 'Cómo cobramos', 'Ver CUI-2 y CUI-99 para el detalle.', $2)`, [pid, JSON.stringify(ACTOR)]);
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
  const run = await runRow(out.runId!);
  tenderRun = run.id;
  assert.equal(run.function, "tender");
  assert.equal(run.trigger, "cadence");
  assert.equal(run.task_key, null);
  assert.ok(run.reason.startsWith(jobs.TENDER_MARK));
  for (const f of [...plan.docs, ...plan.tidy]) assert.ok(run.reason.includes(f.title));
  assert.match(run.reason, /create_task/);
  assert.match(run.reason, /Never edit a file, never move a card forward/);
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
  assert.deepEqual(await jobs.refreshTwins(await project(), dir as never), { listed: 1, refreshed: [{ service: "Stripe", ok: true }], note: "Refreshed 1 twins." });
  assert.deepEqual(refreshed, ["Stripe"]);
  assert.equal((await jobs.refreshTwins(await project(), NO_TWINS)).listed, 0);
  // Pure pieces of the document check.
  assert.deepEqual(jobs.keysIn("CUI-1, CUI-I3-2 and ABC-4", "CUI"), ["CUI-1", "CUI-I3-2"]);
  assert.deepEqual(jobs.missingPaths("docs/a.md", "see [b](b.md) and `src/x.ts` and [web](https://x.y)", new Set(["docs/b.md", "src/x.ts"])), []);
  assert.deepEqual(jobs.missingPaths("docs/a.md", "see [c](c.md)", new Set(["docs/b.md"])), ["c.md"]);
});

// ---- Check 1

let tidyKey = "";
test("check 1: the tender's tidy-up is an ordinary ticket; the tender never moves it on or finishes it", async () => {
  await setRun(tenderRun, `status = 'running', started_at = now()`);
  const t = await mcpAs(tenderRun);
  // The tender proposes it through the normal tool, as its run was asked.
  const made = await call(t, "create_task", { project: "cuida", title: tidyTitle, scope: "Ordenar el cobro sin cambiar lo que hace.", checks: ["Todo sigue igual para quien paga"], work_type: "debt", origin: "discovered", areas: ["src/pagos"], actor: ACTOR });
  assert.equal(made.__error, undefined, made.__raw);
  tidyKey = made.key;
  const row = await taskRow(tidyKey);
  assert.equal(row.status, "Backlog", "a proposal: it waits for the owner or the planner");
  assert.equal(row.origin, "discovered");
  // The same pass again proposes nothing twice: the ticket is open with that title.
  const again = await jobs.tenderPlan(db, await project(), new Date(), { git: repoGit as never });
  assert.ok(!again.tidy.some((f) => f.title === tidyTitle));

  // Say the owner made it Ready and a worker built it and holds it: the tender still cannot send it to review.
  await q(`update tasks set status = 'In progress', branch = $2, owner = $3::jsonb, claimed_at = now(), lease_until = now() + interval '1 hour' where id = $1`, [row.id, `plania/${tidyKey.toLowerCase()}`, JSON.stringify({ agent: "worker-cuida", session_id: "worker-session" })]);
  const held = await call(t, "set_task", { project: "cuida", key: tidyKey, version: (await taskRow(tidyKey)).version, status: "In review", actor: ACTOR });
  assert.equal(held.__error, "NOT_OWNER", held.__raw);
  const finished = await call(t, "finish", { project: "cuida", key: tidyKey, pr_url: "https://github.com/example/cuida/pull/9", result: { kind: "test", verdict: "pass", cite: "ok" }, actor: ACTOR });
  assert.ok(finished.__error, "finish is refused too");
  assert.equal((await taskRow(tidyKey)).status, "In progress");
  // Nothing the tender is offered lands, opens a pull request or builds.
  for (const tool of ["open_pr", "finish", "start", "claim", "set_project", "batch"]) assert.ok(!fns.functionDefs().tender!.tools.includes(tool), `tender: ${tool}`);
  await q(`update agent_runs set status = 'ok', started_at = coalesce(started_at, now()), ended_at = now() where status in ('queued', 'starting', 'running')`);
});
