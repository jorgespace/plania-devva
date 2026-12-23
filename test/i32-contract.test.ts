// PLA-I32-6: the read contract the Compañía pages build on (Plan doc of PLA-IDEA7, "Contrato de API"). The keys
// are fixed here: GET /api/company, GET /api/company/projects/:slug, GET /api/threads/:id and GET /api/machine's
// plumbing, plus POST /api/company/projects/:slug/team. Throwaway DB, fake values only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { weekBounds } = await import("../src/runner/limits.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const questions = await import("../src/mcp/questions.js");

type Json = Record<string, any>;
let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const get = async (path: string): Promise<Json> => {
  const res = await app.request(path, { headers: jorge() });
  assert.equal(res.status, 200, `${path}: ${res.status}`);
  return (await res.json()) as Json;
};
const keys = (o: Json) => Object.keys(o).sort();
const STATES = ["running", "idle", "waiting_owner", "paused"];
const LIGHTS = ["ok", "needs_owner", "failed", "blocked", "late", "quiet", "paused"];
// PLA-I96-1: used is every kind of token (PLA-I46-5 had input + output); the four parts travel with it.
const USAGE = ["cache_create", "cache_read", "input", "output", "used"];
// PLA-I59-2 added consulta_motor, motor and used_week. PLA-I67-1 added skills_on (the «Oficio» door's count). PLA-I75 added connections (the «N con.» tag).
const MEMBER = ["agent", "connections", "consulta_motor", "last", "lessons", "motor", "name", "next_start", "now", "packs", "paused_at", "produced", "puesto", "queue", "reports_to", "role", "skills_on", "state", "template", "used_week", "waiting"];

before(async () => {
  store = await resetTestStore();
  await store.fix((uow) => uow.insert("projects", { slug: "mianovia", title: "Mianovia", keyPrefix: "MIA" }));
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  const pid = (slug: string) => store.projectId(slug);
  const actor = { agent: "test", session_id: "s" };
  const [micasa, mianovia] = [await pid("micasa"), await pid("mianovia")];
  await store.fix(async (uow) => {
    for (const title of ["Prompt: Product owner", "Prompt: Taller", "Prompt: Research", "Prompt: Artist", "Prompt: Asistente", "Prompt: QA"]) {
      await uow.insert("docs", { projectId: micasa, title, markdown: `# ${title}`, actor });
    }
  });
  await store.fix((uow) => uow.update("projects", { slug: ["micasa", "mianovia"] }, { runsPaused: false }));
  await store.fix((uow) => uow.insert("goals", { projectId: mianovia, title: "Primera boda" }));
  // Mianovia: Taller is running on a ticket; Research delivered a doc; the PO waits on Jorge.
  const A = { actor: { agent: "po-mianovia", session_id: "s-po" } };
  const t = (await writes.createTask(db, { project: "mianovia", key: "MIA-1", title: "Invitaciones", scope: "s", checks: ["c"] } as never, A)) as { key: string };
  await store.fix(async (uow) => {
    for (const a of await uow.find("agents", { slug: "taller-mianovia" })) {
      await uow.insert("agentRuns", { agentId: a.id, projectId: mianovia, taskKey: "MIA-1", role: "taller", status: "running", startedAt: uow.now });
    }
  });
  // Kept inside this week, so the run counts in the week's usage even just after Monday 00:00.
  const weekStart = (await weekBounds(db, new Date())).startsAt.getTime();
  await store.fix(async (uow) => {
    for (const a of await uow.find("agents", { slug: "research-mianovia" })) {
      const at = uow.now.getTime();
      await uow.insert("agentRuns", {
        agentId: a.id, projectId: mianovia, taskKey: "MIA-1", role: "research", status: "ok",
        startedAt: new Date(Math.max(at - 3_600_000, weekStart)), endedAt: new Date(Math.max(at - 50 * 60_000, weekStart)),
        inputTokens: 300, outputTokens: 100, cacheReadTokens: 700, cacheCreateTokens: 100, tokensTotal: 1200,
      });
    }
  });
  const thread = (await (await app.request("/api/threads/mianovia", { headers: jorge() })).json()) as { id: string };
  await store.fix((uow) =>
    uow.insert("threadMessages", {
      threadId: thread.id,
      authorAgent: "research-mianovia",
      authorRole: "research",
      body: "Investigación lista",
      links: [{ kind: "ticket", ref: t.key, title: "Invitaciones" }, { kind: "doc", ref: "00000000-0000-4000-8000-000000000001", title: "Research" }],
    }),
  );
  await questions.ask(db, { project: "mianovia", key: t.key, question: "¿Papel o digital?" }, A);
});

after(async () => {
  await closeDb?.();
  await store?.end();
});

test("I32-6 #1: GET /api/company has exactly the contract keys, a team of four per project and the plumbing line", async () => {
  const c = await get("/api/company");
  assert.deepEqual(keys(c), ["asistente", "brief", "claude_sign_in", "company", "decisions", "inbox", "motor_default", "plumbing", "projects", "week"], "PLA-I35-1 added decisions, PLA-I36-2 inbox, PLA-I42-5 brief, PLA-I59-2 motor_default, PLA-I2-13 claude_sign_in");
  assert.deepEqual(keys(c.company), ["paused"]);
  assert.deepEqual(keys(c.week), ["resets_at", "starts_at", "timezone"]);
  assert.deepEqual(keys(c.asistente), ["last_run", "state", "thread_id", "unread", "usage"]);
  assert.deepEqual(keys(c.asistente.usage), USAGE);
  assert.ok(STATES.includes(c.asistente.state));
  assert.deepEqual(keys(c.plumbing), ["paused", "running", "spend"]);
  assert.deepEqual([c.plumbing.running, c.plumbing.paused, c.plumbing.spend], [1, false, 1200], "PLA-I96-1: every kind of token");
  assert.deepEqual(c.projects.map((p: Json) => p.slug), ["filmia", "mianovia", "micasa", "workia", "zigzag"]);
  for (const p of c.projects) {
    assert.deepEqual(keys(p), ["ahora", "auto_accept", "goal", "latest", "light", "light_reason", "next", "next_first", "next_move", "orders", "paused", "pedidos", "plan", "plan_approval", "preview_url", "quiet_home", "ready", "route", "rumbo", "runner", "ruta", "slug", "stale_requests", "tablero", "team", "this_week", "thread", "title", "usage", "work"], p.slug);
    assert.deepEqual(keys(p.usage), ["last_week", "used"]);
    assert.ok(LIGHTS.includes(p.light), p.light);
    assert.deepEqual(keys(p.thread), ["id", "last", "unread"]);
    assert.deepEqual(p.team.map((m: Json) => m.template), ["product-owner", "research", "artist", "taller"], p.slug);
    for (const m of p.team) {
      assert.deepEqual(keys(m), MEMBER);
      assert.ok(STATES.includes(m.state), m.state);
    }
  }
  const mia = c.projects.find((p: Json) => p.slug === "mianovia");
  assert.equal(mia.goal, "Primera boda");
  assert.equal(mia.light, "needs_owner");
  const by = Object.fromEntries(mia.team.map((m: Json) => [m.agent, m]));
  assert.equal(by["taller-mianovia"].state, "running");
  assert.deepEqual(keys(by["taller-mianovia"].now), ["run_id", "since", "ticket", "title"]);
  assert.equal(by["taller-mianovia"].now.ticket, "MIA-1");
  assert.deepEqual(by["research-mianovia"].last.status, "ok");
  assert.deepEqual(keys(by["research-mianovia"].last), ["at", "run_id", "status", "ticket", "title"]);
  assert.deepEqual(by["research-mianovia"].produced, { kind: "doc", ref: "00000000-0000-4000-8000-000000000001", title: "Research" });
  assert.equal(by["po-mianovia"].state, "waiting_owner");
  assert.equal(by["po-mianovia"].waiting, "¿Papel o digital?");
  assert.equal(by["po-mianovia"].role, "product-owner");
  assert.equal(mia.thread.unread, 1);
  assert.deepEqual(keys(mia.thread.last), ["at", "author_role", "body"]);
  const filmia = c.projects.find((p: Json) => p.slug === "filmia");
  assert.equal(filmia.light, "paused");
  assert.ok(filmia.team.every((m: Json) => m.state === "paused"));
});

test("I32-6 #1: GET /api/company/projects/:slug is the project sheet plus team, thread_id and templates", async () => {
  const p = await get("/api/company/projects/mianovia");
  assert.deepEqual(keys(p), ["blocked", "bot_work", "goal", "hire", "in_progress", "next", "pipeline", "runs", "slug", "team", "templates", "thread_id", "title"]);
  // PLA-I46-13: hire is every template with free | taken | no_doc; templates stays the free ones.
  assert.deepEqual(p.hire.filter((h: Json) => h.state === "free").map((h: Json) => h.slug), ["qa"]);
  assert.equal(p.team.length, 4);
  assert.deepEqual(p.templates, [{ slug: "qa", title: "QA" }], "only templates with a prompt doc, not already on the team");
  const thread = await get(`/api/threads/${p.thread_id}`);
  assert.deepEqual(keys(thread), ["id", "kind", "messages", "project"]);
  assert.deepEqual(keys(thread.messages[0]), ["action_state", "actions", "at", "author", "body", "id", "links", "question_id"]);
  assert.deepEqual(keys(thread.messages[0].author), ["agent", "role"]);
});

test("I32-6 #2: POST team creates the agent with project_id and role_template and returns it in team", async () => {
  const post = (slug: string, body: unknown, headers: Record<string, string> = jorge()) =>
    app.request(`/api/company/projects/${slug}/team`, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await post("mianovia", { template: "qa" }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 403);
  assert.equal((await post("mianovia", { template: "qa" }, { "Content-Type": "application/json" })).status, 401);
  const bogus = await post("mianovia", { template: "chef" });
  assert.equal(bogus.status, 400);
  assert.equal(((await bogus.json()) as Json).error, "INVALID_TEMPLATE");
  const noDoc = await post("mianovia", { template: "copy" });
  assert.equal(noDoc.status, 409);
  assert.equal(((await noDoc.json()) as Json).error, "PROMPT_DOC_MISSING");

  const res = await post("mianovia", { template: "qa" });
  assert.equal(res.status, 201);
  const out = (await res.json()) as Json;
  assert.deepEqual(keys(out), ["agent", "team"]);
  // PLA-I71-3: a new seat arrives paused (the owner resumes it from its panel).
  assert.deepEqual([out.agent.agent, out.agent.template, out.agent.role, out.agent.state], ["qa-mianovia", "qa", "qa", "paused"]);
  assert.deepEqual(out.team.map((m: Json) => m.agent), ["po-mianovia", "research-mianovia", "artist-mianovia", "taller-mianovia", "qa-mianovia"]);
  const a = await store.get("agents", { slug: "qa-mianovia" });
  const project = a?.projectId ? await store.get("projects", { id: a.projectId }) : undefined;
  const boss = a?.reportsTo ? await store.get("agents", { id: a.reportsTo }) : undefined;
  const row = a && project && boss && { role_template: a.roleTemplate, adapter: a.adapter, project: project.slug, boss: boss.slug };
  assert.deepEqual(row, { role_template: "qa", adapter: "claude_code", project: "mianovia", boss: "po-mianovia" });
  assert.deepEqual((await get("/api/company/projects/mianovia")).templates, []);
  const again = await post("mianovia", { template: "qa" });
  assert.equal(again.status, 409);
  assert.equal(((await again.json()) as Json).error, "AGENT_EXISTS");
});

test("I32-6 #1: GET /api/machine keeps the inventory and adds the plumbing: week tokens per project and Asistente, guard, switches, runs, log", async () => {
  const m = await get("/api/machine");
  for (const k of ["machine", "totals", "backup", "findings", "items", "plumbing"]) assert.ok(k in m, k);
  assert.deepEqual(keys(m.plumbing), ["company", "light", "load", "log", "plan", "runs", "settings", "usage", "viewer", "week"], "PLA-I92-6 added load, Plania Light added light");
  assert.deepEqual(keys(m.plumbing.usage), ["asistente", "projects", "week"]);
  assert.deepEqual(keys(m.plumbing.usage.week), USAGE);
  assert.deepEqual(keys(m.plumbing.usage.asistente), USAGE);
  assert.deepEqual(keys(m.plumbing.usage.projects[0]), ["paused", "paused_at", "slug", "title", "usage"]);
  assert.deepEqual(keys(m.plumbing.runs), ["live", "queued"]);
  assert.equal(m.plumbing.runs.live[0].agent, "taller-mianovia");
  assert.equal(m.plumbing.log[0].agent, "research-mianovia");
  assert.equal("asistente_weekly_limit" in m.plumbing.settings, false, "no Asistente limit");
  assert.equal("roles" in m.plumbing, false, "no role caps");
});
