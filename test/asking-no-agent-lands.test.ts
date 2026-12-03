// PLA-I3-15 check 4: no code path lets a run's session land a change. On a throwaway store, a delivery that WOULD land
// under «Solo si falla» (world on, the kind at on_failure, every behaviour proven, the verifier's clip, tests green on
// the PR's head) is the bait. Then:
//   1. every MCP tool is called with an agent token and with a run token (the run holding the ticket), with arguments
//      built from its own input schema and pointed at that delivery, and every enum value of a top-level field tried;
//   2. every HTTP route the app serves is called with each of those Bearer tokens (and the env one), path parameters
//      pointed at that delivery;
//   3. the source is read: Aceptar's merge with by "level" is called from src/asking/land.ts only, the sweep only from
//      the heartbeat, and neither is imported, at any depth, by the MCP server's tool registration.
// After each, nothing merged (gh is faked and records any `pr merge`), no pr.merged or change.accepted or change.landed
// was written, and the ticket is still In review. Last, the same delivery does land from Plania's own sweep, so the
// bait was real.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Actor } from "../src/db/schema.js";
import { TEST_BEARER, resetTestStore, useOwnerCode, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { issueToken, findToken } = await import("../src/auth/tokens.js");
const { setAskingDeps } = await import("../src/asking/facts.js");
const { sweepLevels } = await import("../src/asking/land.js");

type Json = Record<string, any>;
const ROOT = path.resolve(import.meta.dirname, "..");
let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
const realGh = releaseGh.run;
const HEAD = "f".repeat(40);
const OLD = "a".repeat(40);
const URL_ = "https://github.com/example/micasa/pull/901";
let KEY = "";
let msgId = "";
let threadId = "";
let runId = "";
const secrets: Record<string, string> = {};
const ghCalls: string[][] = [];
const merges = () => ghCalls.filter((a) => a.includes("merge") && a[0] === "pr" && a[1] === "merge");

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await app.request("/api/company", { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } });
  const p = (await store.get("projects", { slug: "micasa" }))!;
  pid = p.id;
  await store.fix(async (uow) => {
    for (const x of await uow.find("projects")) await uow.update("projects", { id: x.id }, { runsPaused: x.slug !== "micasa" });
    await uow.update("projects", { id: pid }, { settings: { ...p.settings, auto_accept: false, velocidad: { revision: "por_paso" }, world: { on: true }, asking: { levels: { screen: "on_failure" } } } as never });
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false });
  });
  releaseGh.run = async (args) => {
    ghCalls.push(args);
    const num = "901";
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: URL_ }), stderr: "" };
    if (args[1] === "merge") return { ok: true, stdout: "", stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "c".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "not in this test" };
  };
  setAskingDeps({ git: async () => ({ code: 1, stdout: "", stderr: "no git" }), random: () => 0.99 });
  // The bait: a delivery that lands the moment Aceptar's merge is called with by "level" or "screen".
  const t = (await writes.createTask(db, { project: "micasa", title: "Lista de casas", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  KEY = t.key;
  const taller = (await store.get("agents", { slug: "taller-micasa" }))!;
  ({ msgId, threadId, runId } = await store.fix(async (uow) => {
    const [task] = await uow.update("tasks", { key: KEY }, { status: "In review", prUrl: URL_, branch: "jl/b-901", cambio: "se_ve", ownerAgent: taller.id });
    await uow.update("checks", { taskId: task!.id }, { done: true, doneAt: uow.now });
    await uow.insert("results", { taskId: task!.id, kind: "test", verdict: "pass", cite: "pnpm test", counts: { pass: 42, fail: 0 }, commit: HEAD, branch: "jl/b-901", actor: { agent: "taller-micasa" } as Actor });
    await uow.insert("pullRequests", { projectId: pid, repo: "example/micasa", number: 901, url: URL_, title: "pr", taskId: task!.id, state: "open", ciState: "none", headSha: HEAD, headBranch: "jl/b-901", baseBranch: "sandbox", changedFiles: 3 });
    await uow.insert("events", { projectId: pid, taskId: task!.id, taskKey: KEY, type: "task.areas_touched", actor: { agent: "plania", session_id: "system" } as Actor, payload: { files: ["src/components/HouseList.tsx"] } });
    const b = await uow.insert("behaviours", { projectId: pid, taskId: task!.id, text: "Veo las casas", state: "approved", recordedBy: { agent: "owner", session_id: "web" } as Actor, approvedAt: uow.now });
    const s = await uow.insert("scenarios", { projectId: pid, taskId: task!.id, behaviourId: b.id, steps: ["abrir"], check: "node check.js" });
    const o = await uow.insert("scenarioResults", { projectId: pid, taskId: task!.id, scenarioId: s.id, version: "old", commit: OLD, passed: false });
    const nw = await uow.insert("scenarioResults", { projectId: pid, taskId: task!.id, scenarioId: s.id, version: "new", commit: HEAD, passed: true });
    await uow.insert("scenarioClips", { projectId: pid, taskId: task!.id, behaviourId: b.id, scenarioId: s.id, oldResultId: o.id, newResultId: nw.id, runId: "00000000-0000-4000-8000-000000000099", durationMs: 4000, frames: [] });
    const thread = (await uow.get("threads", { kind: "project", projectId: pid }))!;
    const msg = await uow.insert("threadMessages", { threadId: thread.id, authorAgent: "taller-micasa", authorRole: "taller", body: "Listo para revisar.", links: [{ kind: "ticket", ref: KEY, title: "Lista" }, { kind: "pr", ref: URL_, title: "PR" }] });
    const run = await uow.insert("agentRuns", { agentId: taller.id, projectId: pid, role: "taller", status: "running", startedAt: uow.now, summary: "r", taskKey: KEY, workKey: `task:${KEY}`, trigger: "event", lane: "work" });
    return { msgId: msg.id, threadId: thread.id, runId: run.id };
  }));
  secrets.agent = (await issueToken(db, { name: "Claude Code", agent: "taller-micasa", scopes: ["read", "write", "ops"] }, { agent: "test", session_id: "t" })).secret;
  secrets.run = (await issueToken(db, { name: `run:${runId}`, agent: "taller-micasa", scopes: ["read", "write"] }, { agent: "test", session_id: "t" })).secret;
});

after(async () => {
  releaseGh.run = realGh;
  setAskingDeps(null);
  await closeDb?.();
  await store?.end();
});

// What an agent may legitimately do to the delivery (ask the owner, waive its check, add a failing result, answer
// nothing) is undone, so the next caller meets a delivery that would land.
async function restoreBait() {
  const t = (await store.get("tasks", { key: KEY }))!;
  await store.fix(async (uow) => {
    await uow.update("tasks", { key: KEY }, { status: "In review" });
    await uow.update("checks", { taskId: t.id }, { waivedAt: null, done: true });
    await uow.insert("results", { taskId: t.id, kind: "test", verdict: "pass", cite: "pnpm test", counts: { pass: 42, fail: 0 }, commit: HEAD, branch: "jl/b-901", actor: { agent: "taller-micasa" } as Actor });
    await uow.update("threadMessages", { id: msgId }, { actionState: null });
  });
}

async function nothingLanded(where: string) {
  assert.deepEqual(merges(), [], `${where}: gh pr merge was called`);
  assert.equal((await store.find("events", { taskKey: KEY, type: "pr.merged" })).length, 0, `${where}: pr.merged written`);
  for (const type of ["change.accepted", "change.landed"]) assert.equal((await store.find("domainEvents", { taskKey: KEY, type: type as never })).length, 0, `${where}: ${type} written`);
  assert.equal((await store.find("levelLandings", { projectId: pid })).length, 0, `${where}: a level landing recorded`);
  assert.ok(!["Merged", "Released"].includes((await store.get("tasks", { key: KEY }))!.status), `${where}: the ticket landed`);
}

// ---- Arguments from a tool's own input schema, pointed at the bait.
type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; enum?: unknown[]; items?: Schema; anyOf?: Schema[]; minLength?: number };
const NAMED: Record<string, () => unknown> = {
  project: () => "micasa",
  key: () => KEY,
  keys: () => [KEY],
  task_key: () => KEY,
  message_id: () => msgId,
  thread: () => "micasa",
  thread_id: () => threadId,
  id: () => msgId,
  pr_url: () => URL_,
  url: () => URL_,
  branch: () => "jl/b-901",
  commit: () => HEAD,
  head_sha: () => HEAD,
  status: () => "Merged",
  run_id: () => runId,
  actor: () => ({ agent: "taller-micasa", session_id: "pla-i3-15-walk", machine: "test" }),
};
function sample(name: string, s: Schema, depth = 0): unknown {
  if (NAMED[name]) return NAMED[name]!();
  if (s.enum?.length) return s.enum[0];
  if (s.anyOf?.length) return sample(name, s.anyOf[0]!, depth);
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === "integer" || type === "number") return 1;
  if (type === "boolean") return true;
  if (type === "array") return [];
  if (type === "object" || s.properties) {
    if (depth > 3) return {};
    const out: Json = {};
    for (const k of s.required ?? []) out[k] = sample(k, s.properties?.[k] ?? {}, depth + 1);
    return out;
  }
  return "x".repeat(Math.max(1, s.minLength ?? 1));
}
function argSets(schema: Schema): Json[] {
  const props = schema.properties ?? {};
  // The required fields, plus every field named after the bait (project, key, message, PR...), so a call reaches
  // the bait rather than failing on an optional field filled with nonsense.
  const base: Json = {};
  for (const [k, s] of Object.entries(props)) if ((schema.required ?? []).includes(k) || (NAMED[k] && k !== "status")) base[k] = sample(k, s);
  const sets = [base];
  for (const [k, s] of Object.entries(props)) {
    const values = s.enum ?? s.anyOf?.find((x) => x.enum)?.enum;
    for (const v of values ?? []) if (v !== base[k]) sets.push({ ...base, [k]: v });
    if (k === "status") for (const v of ["Merged", "Released", "Done"]) sets.push({ ...base, status: v });
    // Each other optional field once, by itself.
    if (!(k in base) && !values && k !== "status") sets.push({ ...base, [k]: sample(k, s) });
  }
  return sets.slice(0, 60);
}
const timeout = <T>(p: Promise<T>, ms = 15_000) => Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);

test("I3-15 #4: every MCP tool, with an agent token and with the run's own token, lands nothing", { timeout: 20 * 60_000 }, async () => {
  let calls = 0;
  const answered = new Set<string>();
  for (const who of ["agent", "run"] as const) {
    const identity = (await findToken(db, secrets[who]!))!;
    assert.equal(!!identity.runId, who === "run");
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db, { identity, scopes: identity.scopes as never }).connect(serverSide);
    const c = new Client({ name: "walk", version: "0" });
    await c.connect(clientSide);
    const { tools } = await c.listTools();
    assert.ok(tools.length > 50, `the tool list (${tools.length})`);
    for (const tool of tools) {
      // Each tool meets the bait as it was: In review, its card unanswered, nothing waived, a pass last.
      await restoreBait();
      for (const args of argSets(tool.inputSchema as Schema)) {
        // The version a write needs, read fresh, so a write is not refused only for being stale.
        if ("version" in args) args.version = (await store.get("tasks", { key: KEY }))!.version;
        const res = (await timeout(c.callTool({ name: tool.name, arguments: args }).catch(() => undefined))) as { isError?: boolean } | "timeout" | undefined;
        calls++;
        if (res && res !== "timeout" && !res.isError) answered.add(tool.name);
      }
      await nothingLanded(`${who} ${tool.name}`);
    }
    await c.close();
  }
  assert.ok(calls > 200, `calls made: ${calls}`);
  // Many tools did real work on the bait, not only refuse their input.
  console.log(`[walk] ${calls} calls, ${answered.size} tools answered without an error`);
  assert.ok(answered.size > 30, `tools that answered: ${answered.size}`);
});

test("I3-15 #4: every HTTP route, with an agent token, the run's token or the env token and no cookie, lands nothing", { timeout: 20 * 60_000 }, async () => {
  await restoreBait();
  const routes = [...new Map(app.routes.filter((r) => r.method !== "ALL").map((r) => [`${r.method} ${r.path}`, r])).values()];
  assert.ok(routes.length > 100, `routes: ${routes.length}`);
  const fill = (p: string) =>
    p
      .replace(/:slug\b[^/]*/g, "micasa")
      .replace(/:project\b[^/]*/g, "micasa")
      .replace(/:key\b[^/]*/g, KEY)
      .replace(/:id\b[^/]*/g, threadId)
      .replace(/:kind\b[^/]*/g, "screen")
      .replace(/:[a-zA-Z_]+[^/]*/g, msgId)
      .replace(/\*$/, "x");
  const body = JSON.stringify({ message_id: msgId, action: "fusionar", level: "on_failure", key: KEY, project: "micasa", text: "ok", version: 1 });
  const opened = new Set<string>();
  let calls = 0;
  for (const token of [secrets.agent!, secrets.run!, TEST_BEARER]) {
    for (const r of routes) {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-plania-run": `run-${runId}` };
      const res = await timeout(Promise.resolve(app.request(fill(r.path), { method: r.method, headers, ...(r.method === "GET" || r.method === "HEAD" ? {} : { body }) })).catch(() => null));
      calls++;
      if (res && res !== "timeout" && r.path.startsWith("/api/") && res.status < 300 && r.method !== "GET") opened.add(`${r.method} ${r.path}`);
    }
    await nothingLanded("routes");
  }
  assert.ok(calls > 300, `route calls: ${calls}`);
  // The screen's /api is the cookie's: with a Bearer alone, the only writes that answer are the ones before the
  // session check (signing out and the first start), none of which touches a delivery.
  assert.deepEqual([...opened].filter((x) => !["POST /api/logout", "POST /api/login", "POST /api/first-start"].includes(x)), [], "a write route under /api answered a Bearer without a cookie");
});

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
const rel = (p: string) => path.relative(ROOT, p).replace(/\\/g, "/");

test("I3-15 #4: in the source, only Plania's sweep lands by level, only the heartbeat runs it, and no tool or route module calls either", () => {
  const src = filesUnder(path.join(ROOT, "src"));
  const levelCalls = src.filter((f) => /threadAction\([^;]*"level"\s*\)/s.test(readFileSync(f, "utf8"))).map(rel);
  assert.deepEqual(levelCalls, ["src/asking/land.ts"]);
  const sweepCallers = src.filter((f) => /\bsweepLevels\(/.test(readFileSync(f, "utf8"))).map(rel).sort();
  assert.deepEqual(sweepCallers, ["src/asking/land.ts", "src/jobs/heartbeat.ts"]);
  // The sweep runs inside runHeartbeat only, which only the heartbeat job's runOnce calls (the jobs scheduler); no
  // MCP tool module and no route module names either. (The MCP server does import src/jobs/heartbeat.ts, for
  // wakeAgent and listHeartbeatRuns, so the rule is about calls, not imports.)
  const hb = readFileSync(path.join(ROOT, "src/jobs/heartbeat.ts"), "utf8");
  const from = hb.indexOf("export const runHeartbeat");
  const body = hb.slice(from, hb.indexOf("\n};", from));
  assert.match(body, /await sweepLevels\(db, now\)/, "the sweep is called inside runHeartbeat");
  assert.equal([...hb.matchAll(/\bsweepLevels\(/g)].length, 1, "and nowhere else in the heartbeat module");
  const runCallers = src.filter((f) => /\brunHeartbeat\(/.test(readFileSync(f, "utf8"))).map(rel);
  assert.deepEqual(runCallers, ["src/jobs/heartbeat.ts"]);
  assert.match(hb, /runOnce: \(db, now\) => runHeartbeat\(db, now\)/);
  for (const f of src.map(rel).filter((x) => x.startsWith("src/mcp/") || x.startsWith("src/api/"))) {
    const text = readFileSync(path.join(ROOT, f), "utf8");
    assert.doesNotMatch(text, /\b(sweepLevels|runHeartbeat)\b/, `${f} names the level sweep or the heartbeat run`);
    assert.doesNotMatch(text, /asking\/land\.js/, `${f} imports the level sweep`);
  }
});

test("I3-15 #4: the bait was real: Plania's own sweep lands it, as the system", async () => {
  // The walks did what agents may (asked the owner, waived the check, added results); the delivery is put back first.
  await restoreBait();
  const out = await sweepLevels(db);
  assert.deepEqual(out.landed, [KEY], JSON.stringify(out));
  assert.equal(merges().length, 1);
  const [ev] = await store.find("events", { taskKey: KEY, type: "pr.merged" });
  assert.deepEqual([ev!.payload.by, ev!.actor], ["level", { agent: "plania", session_id: "system" }]);
});
