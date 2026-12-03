// PLA-I76 (Ninguna llave a la vista): no secret reaches an agent's shell, a commit or the screen.
// I76-1: connection keys never in a run's environment or config (key launcher, Plania's proxy); each run has its own
// token, revoked when it ends. Throwaway DB, fake values, no real claude, no network (the proxy's fetch is injected).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";
import { needs } from "./platform.js";

useTestEnv();
process.env.PLANIA_PROMPTS_PROJECT = "tienda";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam } = await import("../src/runner/team.js");
const store = await import("../src/runner/conexiones-store.js");
const { projectOf } = await import("../src/maquinas/machines.js");
const runTokens = await import("../src/auth/run-tokens.js");
const { findToken, listTokens } = await import("../src/auth/tokens.js");
const { setProxyFetch, calledTools } = await import("../src/api/mcp-conexion.js");

type Json = Record<string, any>;
let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const BASE = "/api/company/projects/tienda/team";
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
};
const agentId = async (slug: string) => (await raw.get("agents", { slug }))!.id;
const newRun = async (agent: string, status: string) => {
  const agentIdOf = await agentId(agent);
  const key = `TND-${++runN}`;
  return (await raw.fix((u) => u.insert("agentRuns", { agentId: agentIdOf, projectId: pid, role: "taller", status, lane: "work", taskKey: key, workKey: key }))).id;
};
let runN = 0;

// Fake, built at run time so the file holds no token of a real shape.
const GH = ["ghp", "_", "i76FakeTokenValue0123456789abcdefABCD"].join("");
const C7 = "ctx7-i76-fake-value-0123456789";

before(async () => {
  raw = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  pid = await raw.fix(async (u) => {
    await u.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    const p = await u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND" });
    const actor = { agent: "test", session_id: "s" };
    for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await u.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}`, actor });
    return p.id;
  });
  await ensureTeam(db, { id: pid, slug: "tienda", title: "Tienda" });
  assert.equal((await call("PUT", `${BASE}/taller-tienda/conexiones/github`, {})).status, 200);
  assert.equal((await call("PUT", `${BASE}/taller-tienda/conexiones/context7`, {})).status, 200);
});
after(async () => {
  setProxyFetch(null);
  await closeDb();
});

test("I76-1 #1: the sealed config and the run's env carry no key value; a local server gets a one-shot key file", async () => {
  const p = await projectOf(db, "tienda");
  const conn = await store.runConnections(db, { id: await agentId("taller-tienda") }, { project: p, env: { PATH: "/usr/bin:/bin", CONTEXT7_API_KEY: C7, GITHUB_PERSONAL_ACCESS_TOKEN: GH }, readOnly: false, planiaDb: "plania", qaBrowser: false, hasCommand: () => true });
  const files: Record<string, string> = {};
  const sealed = store.sealConnections(conn.servers, conn.env, { tmp: "/run-tmp", planiaMcpUrl: "http://127.0.0.1:3737/mcp", node: "/node", write: (f, t) => (files[f] = t) });
  const text = JSON.stringify(sealed);
  for (const v of [GH, C7]) assert.ok(!text.includes(v), "no value in the config");
  // context7 (local): through the launcher, its key in a file only.
  // The key file is joined with the system's separator (a backslash on Windows).
  const keyFile = path.join("/run-tmp", "keys-context7.json");
  assert.deepEqual(sealed.context7, { command: "/node", args: [store.KEY_LAUNCHER, keyFile, "npx", "-y", "@upstash/context7-mcp@4.7.3"] });
  assert.deepEqual(JSON.parse(files[keyFile]!), { env: { CONTEXT7_API_KEY: C7 } });
  // github (remote): Plania's proxy with the run's own token, never the key.
  assert.deepEqual(sealed.github, { type: "http", url: "http://127.0.0.1:3737/mcp-conexion/github", headers: { Authorization: "Bearer ${PLANIA_RUNNER_TOKEN}" } });
  assert.equal(Object.keys(files).length, 1, "no file for the remote one");
  // The runner no longer passes conn.env to the child: the only way in was runner.ts's childEnv extra.
  const src = readFileSync(new URL("../src/runner/runner.ts", import.meta.url), "utf8");
  assert.ok(!/conn\?\.env/.test(src.slice(src.indexOf("const runEnvValue"), src.indexOf("const runEnvValue") + 300)), "childEnv takes no connection values");
});

// On Windows the launcher starts its command through the shell, which splits a command path with a space in it
// (the Node binary under Program Files, which this test starts as its probe).
test("I76-1 #2: the key launcher deletes its file before the server starts, and a second start finds nothing", { skip: needs({ posix: true }) }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "i76-launch-"));
  try {
    const file = path.join(dir, "keys-x.json");
    const probe = `process.stdout.write(JSON.stringify({ v: process.env.X_KEY ?? null, file: require("fs").existsSync(${JSON.stringify(file)}) }))`;
    writeFileSync(file, JSON.stringify({ env: { X_KEY: "value-1", "BAD NAME": "x" } }), { mode: 0o600 });
    const one = spawnSync(process.execPath, [store.KEY_LAUNCHER, file, process.execPath, "-e", probe], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(one.status, 0, one.stderr);
    assert.deepEqual(JSON.parse(one.stdout), { v: "value-1", file: false });
    assert.equal(existsSync(file), false);
    const two = spawnSync(process.execPath, [store.KEY_LAUNCHER, file, process.execPath, "-e", probe], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.deepEqual(JSON.parse(two.stdout), { v: null, file: false });
    assert.match(two.stderr, /already used/);
    // The exit code is the server's.
    writeFileSync(file, JSON.stringify({ env: {} }), { mode: 0o600 });
    assert.equal(spawnSync(process.execPath, [store.KEY_LAUNCHER, file, process.execPath, "-e", "process.exit(7)"]).status, 7);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("I76-1 #3: the proxy adds the key server-side, passes only allowed tools, and refuses other runs", async () => {
  process.env.GITHUB_PERSONAL_ACCESS_TOKEN = GH;
  const seen: { url: string; init: RequestInit }[] = [];
  setProxyFetch(async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "up-1", "set-cookie": "no=1" } });
  });
  try {
    const runId = await newRun("taller-tienda", "running");
    const token = await runTokens.issueRunToken(db, runId);
    const post = (body: unknown, auth = `Bearer ${token}`, server = "github") =>
      app.request(`/mcp-conexion/${server}`, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json, text/event-stream", Cookie: "x=1" }, body: JSON.stringify(body) });

    const ok = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_me", arguments: {} } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("mcp-session-id"), "up-1");
    assert.equal(ok.headers.get("set-cookie"), null, "only MCP headers come back");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.url, "https://api.githubcopilot.com/mcp/readonly", "unknown mode counts as read-only");
    const h = seen[0]!.init.headers as Record<string, string>;
    assert.equal(h.Authorization, `Bearer ${GH}`, "the key is added here");
    assert.equal(h.cookie, undefined);
    assert.ok(!Object.values(h).includes(`Bearer ${token}`), "the run's token does not go upstream");
    const body = await ok.text();
    assert.ok(!body.includes(GH));

    // A write tool the owner did not turn on, and a never tool, are refused before anything leaves.
    for (const name of ["create_issue", "merge_pull_request"]) {
      const r = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name } });
      assert.equal(r.status, 403, name);
    }
    assert.equal(seen.length, 1);
    // Listing tools and the handshake pass.
    assert.equal((await post({ jsonrpc: "2.0", id: 3, method: "initialize", params: {} })).status, 200);

    // A writing run gets the write address once a write tool is on.
    store.runModes.set(runId, false);
    await raw.fix((u) => u.update("agentConnections", { server: "github" }, { writesOn: ["create_issue"] }));
    assert.equal((await post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "create_issue" } })).status, 200);
    assert.equal(seen.at(-1)!.url, "https://api.githubcopilot.com/mcp/");
    store.runModes.delete(runId);
    await raw.fix((u) => u.update("agentConnections", { server: "github" }, { writesOn: [] }));

    // No token, the static bearer, a server it is not connected to, a finished run: refused.
    assert.equal((await post({}, "")).status, 401);
    assert.equal((await post({}, `Bearer ${process.env.MCP_BEARER_TOKEN}`)).status, 401);
    assert.equal((await post({}, `Bearer ${token}`, "neon")).status, 403);
    const before = seen.length;
    await raw.fix((u) => u.update("agentRuns", { id: runId }, { status: "ok" }));
    assert.equal((await post({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_me" } })).status, 403);
    assert.equal(seen.length, before);
    assert.deepEqual(calledTools('[{"method":"tools/call","params":{"name":"a"}},{"method":"ping"}]'), ["a"]);
    assert.equal(calledTools("not json"), null);
  } finally {
    delete process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
    setProxyFetch(null);
  }
});

test("I76-1 #4: a run's token works while it runs, is revoked when it ends or by the sweep, and is not listed", async () => {
  const live = await newRun("taller-tienda", "running");
  const done = await newRun("taller-tienda", "running");
  const t1 = await runTokens.issueRunToken(db, live);
  const t2 = await runTokens.issueRunToken(db, done);
  const id = await findToken(db, t1);
  assert.equal(id?.runId, live);
  assert.deepEqual([...id!.scopes].sort(), ["read", "write"], "never ops");
  assert.ok(!(await listTokens(db)).some((t) => t.name.startsWith("run:")), "the screen lists the owner's tokens only");

  await runTokens.revokeRunToken(db, live);
  assert.equal(await findToken(db, t1), null);

  await raw.fix((u) => u.update("agentRuns", { id: done }, { status: "fail" }));
  const still = await newRun("taller-tienda", "running");
  const t3 = await runTokens.issueRunToken(db, still);
  assert.ok((await runTokens.sweepRunTokens(db)) >= 1);
  assert.equal(await findToken(db, t2), null, "the sweep revokes a token whose run is over");
  assert.ok(await findToken(db, t3), "a running run keeps its token");

  // Revoked run tokens older than 30 days are deleted.
  await raw.fix((u) => u.update("agentTokens", { name: runTokens.runTokenName(live) }, { revokedAt: new Date(u.now.getTime() - 31 * 86_400_000) }));
  await runTokens.sweepRunTokens(db);
  assert.equal(await raw.count("agentTokens", { name: runTokens.runTokenName(live) }), 0);
});

test("I76-4 #5: one scrubber for output: flags, assignments, URLs, token shapes and known values; placeholders and prose stay", async () => {
  const { scrubText } = await import("../src/lib/scan/delivery.js");
  const { redact } = await import("../src/jobs/machine/parse.js");
  const { tailOf } = await import("../src/runner/verify.js");
  const tok = ["ghp", "_", "W".repeat(36)].join("");
  const cases: [string, string][] = [
    ["cloudflared tunnel run --token eyJhbGciOiJIUzI1NiJ9abc", "cloudflared tunnel run --token (oculto)"],
    ["ngrok http 80 --authtoken=2abcDEF123", "ngrok http 80 --authtoken=(oculto)"],
    ["API_KEY=abcdef123456 next", "API_KEY=(oculto) next"],
    ["the password reset flow", "the password reset flow"],
    ["input_tokens: 123456", "input_tokens: 123456"],
    ["postgres://u:password@h/db", "postgres://u:password@h/db"],
    ["postgres://u:Real9pw@h/db", "postgres://u:(oculto)@h/db"], // gitleaks:allow (fake fixture)
    [`x ${tok} y`, "x (oculto) y"],
    ["--token --other", "--token --other"],
  ];
  for (const [i, o] of cases) assert.equal(scrubText(i), o, i);
  assert.equal(scrubText("value secret-known-123 here", ["secret-known-123"]), "value (oculto) here");
  // A JSON line stays JSON.
  const line = JSON.stringify({ text: `token=abcdef1234 and \"API_KEY=zzzzzz99\" ${tok}` });
  assert.doesNotThrow(() => JSON.parse(scrubText(line)));
  // Machine inventory and check tails go through it.
  assert.equal(redact("cloudflared tunnel run --token eyJabc123defgh"), "cloudflared tunnel run --token (oculto)");
  assert.ok(!tailOf(`FAIL\nconnecting postgres://app:Hunter2Real@db/app\n${tok}`).match(/Hunter2Real|ghp_W/)); // gitleaks:allow (fake fixture)
});

test("I76-4 #6: the run-log scrub reports in a dry run and hides values with --write, keeping JSON lines valid", async () => {
  const { scrubRunLogs } = await import("../scripts/scrub-run-logs.js");
  const dir = mkdtempSync(path.join(tmpdir(), "i76-logs-"));
  try {
    const known = "vapid-private-known-value-77";
    const leak = JSON.stringify({ type: "user", content: `PLANIA_VAPID_PRIVATE=${known}\nPANEL_SESSION_SECRET=abcdef123456` });
    writeFileSync(path.join(dir, "a.jsonl"), `${leak}\n{"type":"ok"}\n`, { mode: 0o600 });
    writeFileSync(path.join(dir, "b.jsonl"), `{"type":"clean"}\n`);
    const dry = scrubRunLogs(dir, [known], false);
    assert.deepEqual(dry, [{ file: "a.jsonl", lines: 1 }]);
    assert.ok(readFileSync(path.join(dir, "a.jsonl"), "utf8").includes(known), "a dry run changes nothing");
    scrubRunLogs(dir, [known], true);
    const after = readFileSync(path.join(dir, "a.jsonl"), "utf8");
    assert.ok(!after.includes(known) && !after.includes("abcdef123456"));
    for (const l of after.split("\n").filter(Boolean)) assert.doesNotThrow(() => JSON.parse(l));
    assert.deepEqual(scrubRunLogs(dir, [known], false), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("I76-5 #7: an agent's write with a secret is SECRET_IN_TEXT on every write tool; set_env refuses a credentialed URL", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { createMcpServer } = await import("../src/mcp/register.js");
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(s);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(c);
  const A = { agent: "test-agent", session_id: "s-i76-5" };
  const callTool = async (name: string, args: Json) => {
    const r = (await client.callTool({ name, arguments: { actor: A, ...args } })) as { isError?: boolean; content: { text: string }[] };
    const data = JSON.parse(r.content[0]!.text);
    return r.isError ? { __error: data.error, ...data } : data;
  };
  try {
    const tok = ["ghp", "_", "V".repeat(36)].join("");
    const t = await callTool("create_task", { project: "tienda", title: "Ticket", scope: "s", checks: ["works"], status: "Ready" });
    assert.ok(!t.__error, JSON.stringify(t));
    const r1 = await callTool("set_task", { project: "tienda", key: t.key, note: `env says GITHUB_TOKEN=${tok}` });
    assert.equal(r1.__error, "SECRET_IN_TEXT");
    assert.equal(r1.field, "note");
    assert.ok(!JSON.stringify(r1).includes(tok));
    const r2 = await callTool("create_task", { project: "tienda", title: "x", scope: "connect with postgres://app:Hunter2Real@db/app", checks: ["c"] }); // gitleaks:allow (fake fixture)
    assert.equal(r2.__error, "SECRET_IN_TEXT");
    const r3 = await callTool("add_result", { project: "tienda", key: t.key, kind: "unit", verdict: "pass", cite: `ok ${tok}` });
    assert.equal(r3.__error, "SECRET_IN_TEXT");
    assert.equal(r3.field, "cite");
    // A Plania secret value (its own environment).
    process.env.I76_FAKE_SESSION_SECRET = "plania-own-secret-value-991";
    const r4 = await callTool("set_task", { project: "tienda", key: t.key, note: "it printed plania-own-secret-value-991" });
    assert.equal(r4.__error, "SECRET_IN_TEXT");
    delete process.env.I76_FAKE_SESSION_SECRET;
    // Placeholders, names and prose pass.
    const fine = await callTool("set_task", { project: "tienda", key: t.key, note: "GITHUB_TOKEN is set; the URL looks like postgres://user:password@localhost/app" });
    assert.ok(!fine.__error, JSON.stringify(fine));
    // set_env: a URL with a password is a secret.
    const e = await callTool("set_env", { project: "tienda", env: "prod", flags: { database: "postgres://app:hunter2x@db.host/app" } }); // gitleaks:allow (fake fixture)
    assert.equal(e.__error, "SECRET_LIKE_VALUE", JSON.stringify(e));
    const { looksLikeSecret } = await import("../src/mcp/env.js");
    assert.equal(looksLikeSecret("database", "postgres://app:hunter2x@db.host/app"), true); // gitleaks:allow (fake fixture)
    assert.equal(looksLikeSecret("database", "neon"), false);
  } finally {
    await client.close();
  }
});
