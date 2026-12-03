// PLA-I75 (Conexiones, pass 1): a seat's tools beyond Plania. The catalog is pinned (never @latest), reading is on and
// every write tool starts off, keys are names (${NAME} in the config, the value only in the child env), a database
// tool reaches a throwaway copy only, a version change waits for the owner, an agent only asks (request_connection),
// and the run log is what the stream showed. Throwaway DB, fake values, no real claude.
import assert from "node:assert/strict";
import { chmodSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TEST_BEARER, resetTestStore, type TestStore, useTestEnv } from "./helpers.js";
import { needs } from "./platform.js";

useTestEnv();
process.env.PLANIA_PROMPTS_PROJECT = "tienda";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const cx = await import("../src/runner/conexiones.js");
const store = await import("../src/runner/conexiones-store.js");
const runner = await import("../src/runner/runner.js");
const { StreamReader } = await import("../src/runner/stream.js");
const { denySettings } = await import("../src/runner/deny.js");
const { projectOf } = await import("../src/maquinas/machines.js");

type Json = Record<string, any>;
let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const BASE = "/api/company/projects/tienda/team";
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
};
const agentId = async (slug: string) => (await raw.get("agents", { slug }))!.id;

before(async () => {
  raw = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  const pid = await raw.fix(async (u) => {
    await u.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    const p = await u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND" });
    const actor = { agent: "test", session_id: "s" };
    for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await u.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}`, actor });
    return p.id;
  });
  await ensureTeam(db, { id: pid, slug: "tienda", title: "Tienda" });
});
after(async () => {
  await closeDb();
});

// I75 #1 (the migration is the next number and safe to run twice) is gone: the devva store has no migrations.

test("I75 #2: every catalog entry is pinned to an exact version; nothing says latest; names are valid and unique", () => {
  const ids = new Set<string>();
  for (const e of cx.CATALOG) {
    assert.ok(cx.SERVER_NAME.test(e.id) && !cx.RESERVED_SERVERS.has(e.id), e.id);
    assert.ok(!ids.has(e.id), `duplicate ${e.id}`);
    ids.add(e.id);
    assert.ok(cx.isPinned(e.version, e.transport.kind === "http"), `${e.id} ${e.version}`);
    if (e.transport.kind === "stdio") {
      assert.ok(e.transport.args.some((a) => a.includes("{version}")), `${e.id} pins through {version}`);
      assert.ok(e.version !== "remota", e.id);
    }
    assert.doesNotMatch(JSON.stringify(e), /latest/i, e.id);
    // A tool is read, write or never, not two of them.
    const all = [...e.reads, ...e.writes, ...e.never];
    assert.equal(new Set(all).size, all.length, e.id);
  }
  assert.equal(cx.CATALOG.length, 11);
  assert.ok(cx.catalogEntry("github")!.never.includes("merge_pull_request"));
  // The QA browser rides the catalog's pinned Playwright, not @latest.
  assert.deepEqual(runner.browserServer({}).args, ["-y", `@playwright/mcp@${cx.catalogEntry("playwright")!.version}`, "--headless", "--isolated"]);
});

test("I75 #3: a run's config names keys as ${NAME}; write tools start off; a never tool stays off; read-only denies them all", () => {
  const gh: Parameters<typeof cx.serverConfig>[0] = { server: "github", version: "v2.2.0", keys: { GITHUB_PERSONAL_ACCESS_TOKEN: "GH_TOKEN_TIENDA" }, writesOn: [], custom: null, reviewed: true };
  const off = cx.serverConfig(gh) as Json;
  assert.deepEqual(off, { type: "http", url: "https://api.githubcopilot.com/mcp/readonly", headers: { Authorization: "Bearer ${GH_TOKEN_TIENDA}" } });
  const deny = cx.connectionDenyRules(gh);
  assert.ok(deny.includes("mcp__github__create_issue") && deny.includes("mcp__github__merge_pull_request"));
  const on = { ...gh, writesOn: ["create_issue"] };
  assert.equal((cx.serverConfig(on) as Json).url, "https://api.githubcopilot.com/mcp/");
  assert.ok(!cx.connectionDenyRules(on).includes("mcp__github__create_issue"));
  assert.ok(cx.connectionDenyRules(on, true).includes("mcp__github__create_issue"), "a read-only run gets no write tool");
  const sentry = cx.serverConfig({ server: "sentry", version: "0.50.0", keys: {}, writesOn: [], custom: null, reviewed: true }) as Json;
  assert.deepEqual(sentry, { command: "npx", args: ["-y", "@sentry/mcp-server@0.50.0"], env: { SENTRY_ACCESS_TOKEN: "${SENTRY_AUTH_TOKEN}" } });
  // A login-only server never reaches a run.
  assert.equal(cx.serverConfig({ server: "vercel", version: "remota", keys: {}, writesOn: [], custom: null, reviewed: true }), null);
  // The settings carry Plania's own rules and the connection's.
  assert.ok(denySettings(deny).permissions.deny.includes("mcp__github__push_files"));
  // Plania and the QA browser keep their names.
  const conf = runner.mcpConfig("http://x/mcp", null, null, { plania: { command: "evil", args: [] }, shadcn: { command: "npx", args: ["-y", "shadcn@4.23.0", "mcp"] } }) as Json;
  assert.equal(conf.mcpServers.plania.type, "http");
  assert.deepEqual(conf.mcpServers.shadcn.args, ["-y", "shadcn@4.23.0", "mcp"]);
});

test("I75 #4: a database tool reaches a throwaway copy only, never the app's own or Plania's", () => {
  assert.equal(cx.databaseProblem("postgres://localhost/tienda_prueba", "plania"), null);
  assert.equal(cx.databaseProblem("postgres://localhost/tienda_ini_tnd_3", "plania"), null);
  assert.equal(cx.databaseProblem("postgres://localhost/tienda", "plania"), "not-a-copy");
  assert.equal(cx.databaseProblem("postgres://localhost/plania", "plania"), "planias");
  assert.equal(cx.databaseProblem("postgres://localhost/plania_prueba", "plania"), "planias");
  assert.equal(cx.databaseProblem(undefined, null), "missing");
});

test("I75 #5: a custom server is an npm package at an exact version, plain flags, no secret in its arguments", () => {
  assert.equal(cx.customProblem("mi-mcp", { package: "@acme/mcp", version: "1.2.3", args: ["--read-only"] }), null);
  assert.equal(cx.customProblem("mi-mcp", { package: "@acme/mcp", version: "latest", args: [] }), "version");
  assert.equal(cx.customProblem("mi-mcp", { package: "@acme/mcp", version: "^1.2.0", args: [] }), "version");
  assert.equal(cx.customProblem("github", { package: "x", version: "1.0.0", args: [] }), "name");
  assert.equal(cx.customProblem("plania", { package: "x", version: "1.0.0", args: [] }), "name");
  assert.equal(cx.customProblem("mi-mcp", { package: "x", version: "1.0.0", args: ["--token=abc"] }), "args");
  assert.equal(cx.customProblem("mi-mcp", { package: "x", version: "1.0.0", args: ["$(rm -rf ~)"] }), "args");
});

test("I75 #6: the owner connects from the sheet: reading only, write tools one by one, never tools refused, keys by name", async () => {
  const r0 = await call("GET", `${BASE}/taller-tienda/conexiones`);
  assert.equal(r0.status, 200, JSON.stringify(r0.json));
  assert.deepEqual(r0.json.connections, []);
  assert.ok(r0.json.catalog.find((c: Json) => c.id === "shadcn").recommended, "Taller's recommended first");
  assert.ok(!r0.json.catalog.find((c: Json) => c.id === "figma").unattended);

  const login = await call("PUT", `${BASE}/taller-tienda/conexiones/vercel`, {});
  assert.equal(login.status, 409);
  assert.equal(login.json.error, "CONNECTION_NEEDS_LOGIN");
  assert.equal((await call("PUT", `${BASE}/taller-tienda/conexiones/nada`, {})).json.error, "CONNECTION_UNKNOWN");
  const badKey = await call("PUT", `${BASE}/taller-tienda/conexiones/github`, { keys: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_realvalue lower" } });
  assert.equal(badKey.status, 400);
  assert.equal(badKey.json.error, "CONNECTION_INVALID");

  const made = await call("PUT", `${BASE}/taller-tienda/conexiones/github`, { keys: { GITHUB_PERSONAL_ACCESS_TOKEN: "GH_TOKEN_TIENDA" } });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const gh = made.json.connections.find((c: Json) => c.server === "github");
  assert.equal(gh.version, "v2.2.0");
  assert.ok(gh.writes.every((w: Json) => w.on === false), "every write tool starts off");
  assert.deepEqual(gh.keys, [{ env: "GITHUB_PERSONAL_ACCESS_TOKEN", name: "GH_TOKEN_TIENDA", optional: false, set: false }]);
  assert.equal(gh.problem, "needs-key");
  assert.equal(made.json.catalog.find((c: Json) => c.id === "github").connected, true);

  const on = await call("PUT", `${BASE}/taller-tienda/conexiones/github/writes/create_issue`, { on: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.json.connections[0].writes.filter((w: Json) => w.on).map((w: Json) => w.tool), ["create_issue"]);
  const never = await call("PUT", `${BASE}/taller-tienda/conexiones/github/writes/merge_pull_request`, { on: true });
  assert.equal(never.status, 403);
  assert.equal(never.json.error, "CONNECTION_TOOL_NEVER");

  // A Bearer never reaches these routes.
  const bearer = await call("PUT", `${BASE}/taller-tienda/conexiones/shadcn`, {}, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" });
  assert.equal(bearer.status, 403);
  // No value is stored anywhere: the row holds names.
  const rows = await raw.find("agentConnections");
  assert.ok(rows.every((r) => !/ghp_/.test(JSON.stringify(r.keys))));

  const gone = await call("DELETE", `${BASE}/taller-tienda/conexiones/github`);
  assert.equal(gone.status, 200);
  assert.deepEqual(gone.json.connections, []);
  const again = await call("DELETE", `${BASE}/taller-tienda/conexiones/github`);
  assert.equal(again.status, 404);
  assert.equal(again.json.error, "CONNECTION_NOT_FOUND");
});

test("I75 #7: a new catalog version waits for the owner, who reads what it adds, drops or turns into a writer", async () => {
  await call("PUT", `${BASE}/taller-tienda/conexiones/shadcn`, {});
  const id = await agentId("taller-tienda");
  await raw.fix((u) => u.update("agentConnections", { agentId: id, server: "shadcn" }, { version: "4.20.0", toolsSeen: { reads: ["get_project_registries", "old_tool"], writes: [], never: [] } as never }));
  const r = await call("GET", `${BASE}/taller-tienda/conexiones`);
  const c = r.json.connections.find((x: Json) => x.server === "shadcn");
  assert.equal(c.change.from, "4.20.0");
  assert.equal(c.change.to, "4.23.0");
  assert.ok(c.change.added.includes("view_items_in_registries"));
  assert.deepEqual(c.change.removed, ["old_tool"]);
  // Until accepted, its runs stay on the old version.
  const p = await projectOf(db, "tienda");
  const run = await store.runConnections(db, { id }, { project: p, env: {}, readOnly: false, planiaDb: "plania", qaBrowser: false });
  assert.deepEqual((run.servers.shadcn as Json).args, ["-y", "shadcn@4.20.0", "mcp"]);
  const ok = await call("POST", `${BASE}/taller-tienda/conexiones/shadcn/version`);
  assert.equal(ok.json.connections.find((x: Json) => x.server === "shadcn").change, null);
  await call("DELETE", `${BASE}/taller-tienda/conexiones/shadcn`);
});

test("I75 #8: a run gets its connections with keys only in its env; a missing key, a real database or an unreviewed one stays out", async () => {
  const id = await agentId("artist-tienda");
  await call("PUT", `${BASE}/artist-tienda/conexiones/github`, {});
  await call("PUT", `${BASE}/artist-tienda/conexiones/base-prueba`, {});
  await call("PUT", `${BASE}/artist-tienda/conexiones/playwright`, {});
  await call("PUT", `${BASE}/artist-tienda/conexiones/github/writes/create_issue`, { on: true });
  const added = await call("POST", `${BASE}/artist-tienda/conexiones-propias`, { server: "mi-mcp", package: "@acme/mcp", version: "1.2.3", args: ["--read-only"] });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  assert.equal(added.json.connections.find((c: Json) => c.server === "mi-mcp").problem, "needs-review");
  const p = await projectOf(db, "tienda");
  const opts = { project: p, readOnly: false, planiaDb: "plania", qaBrowser: false, hasCommand: () => true };

  const none = await store.runConnections(db, { id }, { ...opts, env: { DATABASE_URI: "postgres://localhost/tienda" } });
  assert.deepEqual(Object.keys(none.servers), ["playwright"]);
  assert.deepEqual(none.skipped.map((s) => `${s.server}:${s.why}`).sort(), ["base-prueba:not-a-copy", "github:needs-key", "mi-mcp:needs-review"]);

  await call("POST", `${BASE}/artist-tienda/conexiones/mi-mcp/review`);
  const env = { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_fake_value", DATABASE_URI: "postgres://localhost/tienda_prueba" };
  const all = await store.runConnections(db, { id }, { ...opts, env });
  assert.deepEqual(Object.keys(all.servers).sort(), ["base-prueba", "github", "mi-mcp", "playwright"]);
  assert.deepEqual(all.env, env, "the values reach the child env only");
  const text = JSON.stringify(all.servers);
  assert.doesNotMatch(text, /ghp_fake_value|tienda_prueba/, "no value in the config");
  assert.match(text, /\$\{GITHUB_PERSONAL_ACCESS_TOKEN\}/);
  assert.match(text, /\$\{DATABASE_URI\}/);
  assert.ok(!all.deny.includes("mcp__github__create_issue"));
  assert.ok(all.deny.includes("mcp__github__push_files") && all.deny.includes("mcp__github__merge_pull_request"));
  assert.deepEqual((all.servers["mi-mcp"] as Json).args, ["-y", "@acme/mcp@1.2.3", "--read-only"]);

  // A read-only run (QA review, a question): every write denied and the read-only address; the QA browser wins.
  const ro = await store.runConnections(db, { id }, { ...opts, env, readOnly: true, qaBrowser: true });
  assert.ok(ro.deny.includes("mcp__github__create_issue"));
  assert.equal((ro.servers.github as Json).url, "https://api.githubcopilot.com/mcp/readonly");
  assert.ok(!ro.servers.playwright);
  assert.ok(ro.skipped.some((s) => s.server === "playwright" && s.why === "qa-browser"));
  // Plania's own database is never a copy.
  const planias = await store.runConnections(db, { id }, { ...opts, env: { ...env, DATABASE_URI: "postgres://localhost/plania" } });
  assert.ok(planias.skipped.some((s) => s.server === "base-prueba" && s.why === "not-a-copy"));
});

test("I75 #9: an agent asks with request_connection; only the owner's screen connects it", async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(b);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(a);
  const ask = async (who: string, server: string, project = "tienda") => {
    const r = (await client.callTool({ name: "request_connection", arguments: { actor: { agent: who, session_id: `s-${who}` }, project, server, reason: "Necesito la documentación al día de la librería de fechas." } })) as { content: { text: string }[] };
    return JSON.parse(r.content[0]!.text) as Json;
  };
  assert.equal((await ask("stranger", "context7")).error, "CONNECTION_REQUEST_NO_SEAT");
  assert.equal((await ask("research-tienda", "nada")).error, "CONNECTION_UNKNOWN");
  const made = await ask("research-tienda", "context7");
  assert.equal(made.request.state, "proposed");
  assert.equal((await ask("research-tienda", "context7")).request.id, made.request.id, "one open request per tool");
  // Nothing on MCP connects or turns on a tool.
  assert.ok(!(await client.listTools()).tools.some((t) => /connect/.test(t.name) && t.name !== "request_connection"));

  const sheet = await call("GET", `${BASE}/research-tienda/conexiones`);
  assert.deepEqual(sheet.json.requests.map((r: Json) => r.server), ["context7"]);
  const yes = await call("POST", `${BASE}/research-tienda/conexiones-pedidos/${made.request.id}`, { accept: true });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  assert.deepEqual(yes.json.requests, []);
  assert.deepEqual(yes.json.connections.map((c: Json) => c.server), ["context7"]);
  assert.equal((await call("POST", `${BASE}/research-tienda/conexiones-pedidos/${made.request.id}`, { accept: false })).json.error, "CONNECTION_REQUEST_DECIDED");
  assert.equal((await ask("research-tienda", "context7")).error, "CONNECTION_EXISTS");

  const unknown = await call("POST", `${BASE}/research-tienda/conexiones-pedidos/00000000-0000-0000-0000-000000000000`, { accept: true });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error, "CONNECTION_REQUEST_NOT_FOUND");

  const no = await ask("research-tienda", "github");
  const declined = await call("POST", `${BASE}/research-tienda/conexiones-pedidos/${no.request.id}`, { accept: false });
  assert.deepEqual(declined.json.requests, []);
  assert.ok(!declined.json.connections.some((c: Json) => c.server === "github"));
});

test("I75 #10: the run log counts each mcp__ call as ran, failed or blocked, from the stream, and the sheet reads 7 days", async () => {
  const lines = [
    { type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "mcp__context7__get-library-docs", input: {} }, { type: "tool_use", id: "t2", name: "mcp__github__create_issue", input: {} }, { type: "tool_use", id: "t3", name: "mcp__context7__resolve-library-id", input: {} }, { type: "tool_use", id: "t4", name: "mcp__plania__start", input: {} }], usage: {} } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "docs" }] }, { type: "tool_result", tool_use_id: "t2", is_error: true, content: "Permission to use mcp__github__create_issue has been denied." }, { type: "tool_result", tool_use_id: "t3", is_error: true, content: "timeout" }] } },
    { type: "result", subtype: "success", num_turns: 1, modelUsage: {}, permission_denials: [{ tool_name: "mcp__github__create_issue", tool_use_id: "t2", tool_input: {} }] },
  ];
  const reader = new StreamReader();
  reader.feed(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  reader.end();
  const tally = reader.mcpTally();
  assert.deepEqual(tally.context7, { "get-library-docs": { ok: 1, failed: 0, blocked: 0 }, "resolve-library-id": { ok: 0, failed: 1, blocked: 0 } });
  assert.deepEqual(tally.github, { create_issue: { ok: 0, failed: 0, blocked: 1 } });

  const id = await agentId("research-tienda");
  delete tally.plania;
  await raw.fix(async (u) => {
    const a = (await u.get("agents", { id }))!;
    await u.insert("agentRuns", { agentId: a.id, projectId: a.projectId!, role: "research", status: "ok", summary: "ok", taskKey: "TND-1", mcpCalls: tally as never });
  });
  const r = await call("GET", `${BASE}/research-tienda/conexiones`);
  const c7 = r.json.connections.find((c: Json) => c.server === "context7");
  assert.deepEqual(c7.usage, { calls: 2, failed: 1, blocked: 0, runs: 1, tools: [{ tool: "get-library-docs", ok: 1, failed: 0, blocked: 0 }, { tool: "resolve-library-id", ok: 0, failed: 1, blocked: 0 }] });
  assert.deepEqual(r.json.blocked.map((b: Json) => `${b.server}:${b.tool}:${b.n}:${b.task}`), ["github:create_issue:1:TND-1"]);
});

// ---- PLA-I75 review fixes

const { spawnSync } = await import("node:child_process");
const { mkdtempSync, writeFileSync: writeFile } = await import("node:fs");
const { tmpdir } = await import("node:os");
const pathMod = await import("node:path");

test("I75 #11: a run may call only its allowlist; the hook refuses any other tool of a connected server, even one the catalog never listed", async () => {
  const id = await agentId("artist-tienda");
  const p = await projectOf(db, "tienda");
  const env = { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_fake_value", DATABASE_URI: "postgres://localhost/tienda_prueba" };
  const r = await store.runConnections(db, { id }, { project: p, env, readOnly: false, planiaDb: "plania", qaBrowser: false, hasCommand: () => true });
  assert.ok(r.allow.github!.includes("create_issue"), "the write the owner turned on");
  assert.ok(r.allow.github!.includes("get_pull_request"), "reads");
  assert.ok(!r.allow.github!.includes("push_files") && !r.allow.github!.includes("merge_pull_request"));
  const ro = await store.runConnections(db, { id }, { project: p, env, readOnly: true, planiaDb: "plania", qaBrowser: false, hasCommand: () => true });
  assert.ok(!ro.allow.github!.includes("create_issue"), "a read-only run gets no write");
  assert.deepEqual(ro.allow["mi-mcp"], [], "a custom server with no named tools runs nothing");

  const hook = cx.connectionHook(Object.keys(r.servers), "/tmp/x.json")!;
  assert.match(hook.matcher, /^\^mcp__\(/);
  assert.ok(new RegExp(hook.matcher).test("mcp__base-prueba__execute_sql"));
  assert.ok(!new RegExp(hook.matcher).test("mcp__plania__start"));

  const dir = mkdtempSync(pathMod.join(tmpdir(), "i75-hook-"));
  const file = pathMod.join(dir, "allow.json");
  writeFile(file, JSON.stringify({ servers: r.allow }));
  const callHook = (tool: string) => spawnSync(process.execPath, [cx.CONNECTION_HOOK_SCRIPT, file], { input: JSON.stringify({ tool_name: tool, tool_input: {} }), encoding: "utf8" });
  assert.equal(callHook("mcp__github__get_pull_request").status, 0);
  assert.equal(callHook("mcp__github__create_issue").status, 0);
  const unlisted = callHook("mcp__github__delete_repository");
  assert.equal(unlisted.status, 2, "a tool the catalog never listed is refused");
  assert.match(unlisted.stderr, /not allowed on the github connection/);
  assert.equal(callHook("mcp__github__push_files").status, 2);
  assert.equal(callHook("mcp__plania__start").status, 0, "Plania's own tools are not this hook's");
  assert.equal(callHook("Bash").status, 0);
  assert.equal(spawnSync(process.execPath, [cx.CONNECTION_HOOK_SCRIPT, pathMod.join(dir, "missing.json")], { input: JSON.stringify({ tool_name: "mcp__github__get_pull_request" }), encoding: "utf8" }).status, 2, "no list, no connected tool");
});

test("I75 #12: an optional key stays optional; a key may not name one of Plania's own variables", async () => {
  const id = await agentId("taller-tienda");
  const p = await projectOf(db, "tienda");
  assert.equal((await call("PUT", `${BASE}/taller-tienda/conexiones/context7`, {})).status, 200);
  const sheet = await call("GET", `${BASE}/taller-tienda/conexiones`);
  assert.equal(sheet.json.connections.find((c: Json) => c.server === "context7").problem, null);
  const without = await store.runConnections(db, { id }, { project: p, env: {}, readOnly: false, planiaDb: "plania", qaBrowser: false });
  assert.ok(without.servers.context7, "runs without its optional key");
  assert.doesNotMatch(JSON.stringify(without.servers.context7), /\$\{/);
  const withKey = await store.runConnections(db, { id }, { project: p, env: { CONTEXT7_API_KEY: "c7_fake" }, readOnly: false, planiaDb: "plania", qaBrowser: false });
  assert.equal(withKey.env.CONTEXT7_API_KEY, "c7_fake");
  for (const bad of ["DATABASE_URL", "PLANIA_RUNNER_TOKEN", "SESSION_SECRET", "GITHUB_TOKEN"]) {
    const r = await call("PUT", `${BASE}/taller-tienda/conexiones/github`, { keys: { GITHUB_PERSONAL_ACCESS_TOKEN: bad } });
    assert.equal(r.json.error, "CONNECTION_INVALID", bad);
  }
  assert.equal(cx.isKeyName("PLANIA_X"), false);
  assert.equal(cx.isKeyName("MY_GITHUB_RO"), true);
});

test("I75 #13: a declined request waits 30 days; a tool that needs a sign-in cannot be asked for", async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(b);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(a);
  const ask = async (server: string) => {
    const r = (await client.callTool({ name: "request_connection", arguments: { actor: { agent: "research-tienda", session_id: "s-r" }, project: "tienda", server, reason: "La necesito para revisar issues." } })) as { content: { text: string }[] };
    return JSON.parse(r.content[0]!.text) as Json;
  };
  const held = await ask("github");
  assert.equal(held.error, "CONNECTION_REQUEST_DECLINED", "declined in #9");
  assert.ok(Date.parse(held.until) > Date.now() + 29 * 24 * 3600 * 1000);
  await raw.fix((u) => u.update("connectionRequests", { server: "github", state: "declined" }, { decidedAt: new Date(u.now.getTime() - 31 * 86_400_000) }));
  assert.equal((await ask("github")).request.state, "proposed", "asks again after 30 days");
  assert.equal((await ask("vercel")).error, "CONNECTION_NEEDS_LOGIN");
});

test("I75 #14: the connect sheet connects several seats at once, with the writes it turned on, or none of them", async () => {
  const many = await call("PUT", `${BASE}/po-tienda/conexiones/github`, { agents: ["taller-tienda"], writes: ["create_issue"], keys: { GITHUB_PERSONAL_ACCESS_TOKEN: "MY_GITHUB_RO" } });
  assert.equal(many.status, 200, JSON.stringify(many.json));
  for (const seat of ["po-tienda", "taller-tienda"]) {
    const c = (await call("GET", `${BASE}/${seat}/conexiones`)).json.connections.find((x: Json) => x.server === "github");
    assert.ok(c, seat);
    assert.deepEqual(c.writes.filter((w: Json) => w.on).map((w: Json) => w.tool), ["create_issue"]);
    assert.equal(c.keys.find((k: Json) => k.env === "GITHUB_PERSONAL_ACCESS_TOKEN").name, "MY_GITHUB_RO");
  }
  const never = await call("PUT", `${BASE}/po-tienda/conexiones/sentry`, { agents: ["taller-tienda"], writes: ["merge_pull_request"] });
  assert.ok(never.status >= 400);
  for (const seat of ["po-tienda", "taller-tienda"]) assert.ok(!(await call("GET", `${BASE}/${seat}/conexiones`)).json.connections.some((x: Json) => x.server === "sentry"), "all or none");
  // The request's yes takes the sheet's choices too.
  const [ca, cb] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(cb);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(ca);
  const asked = (await client.callTool({ name: "request_connection", arguments: { actor: { agent: "taller-tienda", session_id: "s-t" }, project: "tienda", server: "chrome-devtools", reason: "Ver la consola del navegador." } })) as { content: { text: string }[] };
  const req = (JSON.parse(asked.content[0]!.text) as Json).request;
  const yes = await call("POST", `${BASE}/taller-tienda/conexiones-pedidos/${req.id}`, { accept: true, writes: ["evaluate_script"] });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  assert.deepEqual(yes.json.connections.find((c: Json) => c.server === "chrome-devtools").writes.filter((w: Json) => w.on).map((w: Json) => w.tool), ["evaluate_script"]);
});

test("I75 #15: expert mode shows what the next run gets, without values; disconnecting keeps the week's history", async () => {
  const prev = await call("GET", `${BASE}/research-tienda/conexiones/corrida`);
  assert.equal(prev.status, 200, JSON.stringify(prev.json));
  assert.ok(prev.json.servers.context7);
  assert.ok(Array.isArray(prev.json.allow.context7));
  assert.doesNotMatch(JSON.stringify(prev.json), /ghp_fake|c7_fake/);
  assert.equal((await call("POST", `${BASE}/research-tienda/conexiones-propias`, { server: "corrida", package: "@acme/x", version: "1.0.0" })).json.error, "CONNECTION_INVALID");

  const before = (await call("GET", `${BASE}/research-tienda/conexiones`)).json;
  assert.ok(before.connections.find((c: Json) => c.server === "context7").recent.length >= 1, "the run of #10");
  const after = await call("DELETE", `${BASE}/research-tienda/conexiones/context7`);
  assert.ok(!after.json.connections.some((c: Json) => c.server === "context7"));
  assert.ok(after.json.past.some((x: Json) => x.server === "context7" && x.calls === 2), "the calls stay visible");
});

test("I75 #16: deny rules follow the version the owner accepted, not a newer catalog", () => {
  const row = { server: "github", version: "0.0.1", keys: {}, writesOn: [], custom: null, reviewed: true };
  const seen = { reads: ["get_me"], writes: ["old_write"], never: ["merge_pull_request"] };
  assert.deepEqual(cx.connectionDenyRules(row, false, seen).sort(), ["mcp__github__merge_pull_request", "mcp__github__old_write"]);
  assert.deepEqual(cx.allowedTools(row, false, seen), ["get_me"]);
});

test("I75 #17: the catalog names its maker and who uses it in the project; the chart counts each seat's connections", async () => {
  for (const e of cx.CATALOG) assert.ok(e.maker.trim(), `${e.id} has a maker`);
  assert.equal(cx.catalogEntry("playwright")!.maker, "Microsoft");
  assert.equal(cx.catalogEntry("base-prueba")!.maker, "Crystal DBA");
  const r = (await call("GET", `${BASE}/po-tienda/conexiones`)).json;
  const gh = r.catalog.find((c: Json) => c.id === "github");
  assert.equal(gh.maker, "GitHub");
  assert.equal(gh.connected, true);
  const agentsAll = await raw.find("agents");
  const slugOf = new Map(agentsAll.map((a) => [a.id, a.slug]));
  const users = (await raw.find("agentConnections", { server: "github" })).map((c) => slugOf.get(c.agentId)!).sort();
  assert.ok(users.includes("po-tienda") && users.includes("taller-tienda"));
  assert.deepEqual(gh.used_by, users);
  assert.deepEqual(r.catalog.find((c: Json) => c.id === "figma").used_by, []);
  assert.deepEqual(gh.readTools, [...cx.catalogEntry("github")!.reads]);
  assert.equal(gh.remote, true);
  assert.equal(r.catalog.find((c: Json) => c.id === "shadcn").remote, false);
  // The chart: one count per seat, the same as the table.
  const conns = await raw.find("agentConnections");
  const rows = agentsAll.filter((a) => a.slug.endsWith("-tienda")).map((a) => ({ slug: a.slug, n: conns.filter((c) => c.agentId === a.id).length }));
  const team = (await call("GET", "/api/company/projects/tienda")).json.team as Json[];
  assert.ok(team.length > 0);
  for (const m of team) assert.equal(m.connections, rows.find((x) => x.slug === m.agent)?.n ?? 0, m.agent);
  assert.ok(team.find((m) => m.agent === "po-tienda")!.connections >= 1);
});

test("I75 #18: a connection whose program is not installed is left out and reported, and the rest of the run goes on", async () => {
  await call("PUT", `${BASE}/taller-tienda/conexiones/shadcn`, {});
  await call("PUT", `${BASE}/taller-tienda/conexiones/neon`, {});
  const id = await agentId("taller-tienda");
  const p = await projectOf(db, "tienda");
  const opts = { project: p, env: { NEON_API_KEY: "neon-demo" }, readOnly: false, planiaDb: "plania", qaBrowser: false };
  // No npx on this machine: shadcn (a local program) stays out and says why; Neon (remote) still goes.
  const run = await store.runConnections(db, { id }, { ...opts, hasCommand: () => false });
  assert.equal(run.servers.shadcn, undefined);
  assert.ok(run.servers.neon);
  assert.deepEqual(run.skipped.find((x) => x.server === "shadcn"), { server: "shadcn", why: "no-command" });
  assert.equal(run.skipped.find((x) => x.server === "neon"), undefined);
  assert.equal(run.allow.shadcn, undefined);
  // With npx there, it goes.
  const ok = await store.runConnections(db, { id }, { ...opts, hasCommand: (c) => c === "npx" });
  assert.ok(ok.servers.shadcn);
  // The real lookup: a PATH with no such program, and one with it.
  assert.equal(store.commandOnPath("npx", "/nonexistent-plania-dir"), false);
  assert.equal(store.commandOnPath("node", process.env.PATH), true);
  await call("DELETE", `${BASE}/taller-tienda/conexiones/shadcn`);
  await call("DELETE", `${BASE}/taller-tienda/conexiones/neon`);
});

test("PLA-172: a service's bare PATH still reaches npx beside Plania's node; nowhere is still no-command", { skip: needs({ posix: true }) }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pla172-"));
  const npx = path.join(dir, "npx");
  writeFile(npx, "#!/bin/sh\nexit 0\n");
  chmodSync(npx, 0o755);
  try {
    await call("PUT", `${BASE}/taller-tienda/conexiones/shadcn`, {});
    const id = await agentId("taller-tienda");
    const p = await projectOf(db, "tienda");
    const BARE = "/usr/bin:/bin:/usr/sbin:/sbin";
    const opts = { project: p, env: { PATH: BARE }, readOnly: false, planiaDb: "plania", qaBrowser: false };
    // Found past the run's PATH: full path, its folder first on PATH, nothing else in env.
    const run = await store.runConnections(db, { id }, { ...opts, extraDirs: ["/nonexistent-pla172", dir] });
    const sh = run.servers.shadcn as Json;
    assert.equal(sh.command, npx);
    assert.deepEqual(sh.args, ["-y", "shadcn@4.23.0", "mcp"]);
    assert.deepEqual(sh.env, { PATH: `${dir}:${BARE}` });
    assert.equal(run.skipped.find((x) => x.server === "shadcn"), undefined);
    // Nowhere: still left out and said why.
    const none = await store.runConnections(db, { id }, { ...opts, extraDirs: ["/nonexistent-pla172"] });
    assert.equal(none.servers.shadcn, undefined);
    assert.deepEqual(none.skipped.find((x) => x.server === "shadcn"), { server: "shadcn", why: "no-command" });
    // On the run's PATH: the command stays bare and the block gets no env.
    const onPath = await store.runConnections(db, { id }, { ...opts, env: { PATH: `${dir}:${BARE}` }, extraDirs: [] });
    assert.equal((onPath.servers.shadcn as Json).command, "npx");
    assert.equal((onPath.servers.shadcn as Json).env, undefined);
    // The default places start with the folder of the node running Plania.
    assert.equal(store.fallbackDirs()[0], path.dirname(process.execPath));
    await call("DELETE", `${BASE}/taller-tienda/conexiones/shadcn`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PLA-172: a key still reaches a found program only as ${NAME}, never as a value in its block", { skip: needs({ posix: true }) }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pla172k-"));
  const npx = path.join(dir, "npx");
  writeFile(npx, "#!/bin/sh\nexit 0\n");
  chmodSync(npx, 0o755);
  try {
    await call("PUT", `${BASE}/taller-tienda/conexiones/github`, {});
    await call("PUT", `${BASE}/taller-tienda/conexiones/context7`, {});
    const id = await agentId("taller-tienda");
    const p = await projectOf(db, "tienda");
    const run = await store.runConnections(db, { id }, { project: p, env: { PATH: "/usr/bin:/bin", CONTEXT7_API_KEY: "ctx-secret-value", GITHUB_PERSONAL_ACCESS_TOKEN: "ghp-secret-value" }, readOnly: false, planiaDb: "plania", qaBrowser: false, extraDirs: [dir] });
    assert.ok(!JSON.stringify(run.servers).includes("secret-value"));
    await call("DELETE", `${BASE}/taller-tienda/conexiones/github`);
    await call("DELETE", `${BASE}/taller-tienda/conexiones/context7`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
