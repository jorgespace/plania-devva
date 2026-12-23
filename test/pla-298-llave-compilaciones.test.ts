// PLA-298: «La usan las compilaciones». A Taller build has no env file and may not read one; an app key reaches it
// only through settings.runner.test_env, which agents may not set. The owner turns a key on or off in Llaves: only
// that list changes, names only; TEST names and Plania's own are refused; screen only. Once on, the build's env
// (buildTestEnv) carries the value.
// Test DB only, fake repos in a temp dir, git faked through the Máquinas exec.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, TEST_BEARER, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-298-"));
const WT = path.join(TMP, "wt");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const maquinas = await import("../src/maquinas/machines.js");
const { buildTestEnv, scrubRunLog } = await import("../src/runner/runner.js");
const { buildKeyRules, deniedBy } = await import("../src/runner/deny.js");
type Json = Record<string, any>;

const REPO = path.join(TMP, "zigzag");
const PRUEBA = path.join(WT, "zigzag", "_prueba");
const BUILD = path.join(TMP, "build");
let raw: TestDb;

const cookie = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const post = async (body: unknown, headers: Record<string, string> = cookie()) => {
  const r = await app.request("/api/projects/zigzag/maquinas/llaves/compilaciones", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Json };
};
const read = async () => (await (await app.request("/api/projects/zigzag/maquinas/llaves", { headers: cookie() })).json()) as Json;
const key = (r: Json, name: string) => (r.llaves as Json[]).find((l) => l.name === name)!;
const runner = async () => (await raw.query(`select settings->'runner' as r from projects where slug = 'zigzag'`)).rows[0].r as Json | null;
const project = async () => (await raw.query(`select * from projects where slug = 'zigzag'`)).rows[0];

before(async () => {
  raw = await resetTestDb();
  for (const d of [REPO, path.join(PRUEBA, "src"), BUILD]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(PRUEBA, ".env.example"), "DATABASE_URL=\nTMDB_API_KEY=\nRESEND_API_KEY=\nTEST_DATABASE_URL=\nPLANIA_TOKEN=\n");
  writeFileSync(path.join(PRUEBA, ".env.local"), "DATABASE_URL=postgres://a@127.0.0.1:5433/zig\nTMDB_API_KEY=tmdb_fake_value\nTEST_DATABASE_URL=postgres://a@127.0.0.1:5433/zig_test\nPLANIA_TOKEN=nope\n");
  await raw.query(`update projects set settings = settings || $1::jsonb where slug = 'zigzag'`, [JSON.stringify({ local: { repo_path: REPO }, runner: { max_concurrent: 2 } })]);
  maquinas.setMaquinasDeps({ env: { ...process.env, PLANIA_WORKTREES_ROOT: WT }, exec: async () => ({ code: 0, stdout: "", stderr: "" }) });
});

after(async () => {
  await raw.end();
  rmSync(TMP, { recursive: true, force: true });
});

describe("PLA-298 La usan las compilaciones", () => {
  test("GET reports builds per key: off by default, TEST names always and fixed, Plania's own never and fixed", async () => {
    const r = await read();
    assert.deepEqual([key(r, "TMDB_API_KEY").builds, key(r, "TMDB_API_KEY").builds_fixed], [false, false]);
    assert.deepEqual([key(r, "TEST_DATABASE_URL").builds, key(r, "TEST_DATABASE_URL").builds_fixed], [true, true]);
    assert.deepEqual([key(r, "PLANIA_TOKEN").builds, key(r, "PLANIA_TOKEN").builds_fixed], [false, true]);
  });

  test("on writes only runner.test_env, keeps the other runner fields, and the build's env gets the value", async () => {
    assert.deepEqual(buildTestEnv(await project(), BUILD), { TEST_DATABASE_URL: "postgres://a@127.0.0.1:5433/zig_test" });
    const on = await post({ name: "TMDB_API_KEY", on: true });
    assert.equal(on.status, 200);
    assert.equal(key(on.body, "TMDB_API_KEY").builds, true);
    assert.ok(!JSON.stringify(on.body).includes("tmdb_fake_value"), "never a value in the answer");
    assert.deepEqual(await runner(), { max_concurrent: 2, test_env: ["TMDB_API_KEY"] });
    assert.equal(buildTestEnv(await project(), BUILD).TMDB_API_KEY, "tmdb_fake_value");
    // Twice is the same list; a second name adds.
    await post({ name: "TMDB_API_KEY", on: true });
    await post({ name: "RESEND_API_KEY", on: true });
    assert.deepEqual((await runner())!.test_env, ["TMDB_API_KEY", "RESEND_API_KEY"]);
    const ev = await raw.query(`select count(*)::int as n from events where type = 'project.runner'`);
    assert.equal(ev.rows[0].n, 2, "one event per change, none for a no-op");
  });

  test("off removes only that name, and the build no longer gets it", async () => {
    const off = await post({ name: "TMDB_API_KEY", on: false });
    assert.equal(off.status, 200);
    assert.equal(key(off.body, "TMDB_API_KEY").builds, false);
    assert.deepEqual((await runner())!.test_env, ["RESEND_API_KEY"]);
    assert.equal(buildTestEnv(await project(), BUILD).TMDB_API_KEY, undefined);
  });

  test("refused: an unlisted name, a non-boolean, a TEST name, Plania's own", async () => {
    const before = JSON.stringify(await runner());
    for (const [body, code] of [
      [{ name: "NOT_IN_THE_APP", on: true }, "KEY_NOT_LISTED"],
      [{ name: "TMDB_API_KEY", on: "yes" }, "KEY_NOT_ALLOWED"],
      [{ name: "TEST_DATABASE_URL", on: false }, "KEY_NOT_ALLOWED"],
      [{ name: "PLANIA_TOKEN", on: true }, "KEY_NOT_ALLOWED"],
    ] as const) {
      const r = await post(body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.error, code);
    }
    assert.equal(JSON.stringify(await runner()), before);
  });

  test("screen only: no cookie, or an MCP bearer token, is refused", async () => {
    assert.equal((await post({ name: "TMDB_API_KEY", on: true }, {})).status, 401);
    assert.equal((await post({ name: "TMDB_API_KEY", on: true }, { Authorization: `Bearer ${TEST_BEARER}` })).status, 401);
  });
});

describe("PLA-298 hardening: a handed key stays out of words, logs and printouts", () => {
  test("an agent's write that quotes an app key's value is SECRET_IN_TEXT, without the value in the answer", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
    const { createMcpServer } = await import("../src/mcp/register.js");
    const { makeDb } = await import("../src/db/client.js");
    const { forgetAppSecrets } = await import("../src/mcp/app-secrets.js");
    forgetAppSecrets();
    const { db } = makeDb();
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db).connect(s);
    const client = new Client({ name: "t", version: "0" });
    await client.connect(c);
    const call = async (args: Json) => {
      const r = (await client.callTool({ name: "create_task", arguments: { actor: { agent: "test-agent", session_id: "s-298" }, project: "zigzag", checks: ["c"], ...args } })) as { isError?: boolean; content: { text: string }[] };
      return { error: r.isError, text: r.content[0]!.text };
    };
    const bad = await call({ title: "x", scope: "the script ran with key tmdb_fake_value and worked" });
    assert.ok(bad.error);
    assert.equal(JSON.parse(bad.text).error, "SECRET_IN_TEXT");
    assert.ok(!bad.text.includes("tmdb_fake_value"));
    const ok = await call({ title: "y", scope: "TMDB_API_KEY is set; the script ran" });
    assert.ok(!ok.error, ok.text);
    await client.close();
  });

  test("a finished run's log and exit file hide the value, raw and JSON-escaped; lines stay JSON; 0600", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plania-298-log-"));
    try {
      const log = path.join(dir, "run.jsonl");
      const quoted = 'abc"def\\ghi-12345';
      writeFileSync(log, JSON.stringify({ type: "tool_result", text: "KEY=tmdb_fake_value" }) + "\n" + JSON.stringify({ text: `q ${quoted}` }) + "\n", { mode: 0o644 });
      writeFileSync(`${log}.exit.json`, JSON.stringify({ code: 1, tail: "tmdb_fake_value" }));
      assert.equal(scrubRunLog(log, ["tmdb_fake_value", quoted]), true);
      const after = readFileSync(log, "utf8");
      assert.ok(!after.includes("tmdb_fake_value") && !after.includes(JSON.stringify(quoted).slice(1, -1)));
      for (const l of after.split("\n").filter(Boolean)) assert.doesNotThrow(() => JSON.parse(l));
      assert.ok(!readFileSync(`${log}.exit.json`, "utf8").includes("tmdb_fake_value"));
      assert.equal(statSync(log).mode & 0o777, 0o600);
      assert.equal(scrubRunLog(log, ["tmdb_fake_value"]), false, "nothing left to hide");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a build handed keys may not print the environment, a handed name, or read the app's env files; normal work passes", () => {
    const rules = buildKeyRules(["TMDB_API_KEY"], ["/repos/cine"]);
    for (const r of rules) assert.ok(deniedBy(r.example.tool, r.example.command, [r.rule]), `${r.rule} refuses its example`);
    const all = rules.map((r) => r.rule);
    for (const cmd of ["printenv", "printenv TMDB_API_KEY", "env", "env | grep TMDB", "echo $TMDB_API_KEY", "echo ${TMDB_API_KEY}", "node -e 'console.log(process.env.TMDB_API_KEY)'", "cat /repos/cine/.env.local", "export -p"])
      assert.ok(deniedBy("Bash", cmd, all), cmd);
    assert.ok(deniedBy("Read", "/repos/cine/.env.prueba", all));
    for (const cmd of ["npm run quiniela:tmdb", "npm test", "git commit -m x", "cat .env.example", "env FOO=1 node x.js"]) assert.equal(deniedBy("Bash", cmd, all), null, cmd);
  });

  test("the runner wires it: a Taller build gets the key rules under the same gate as its keys; finishRun scrubs the log", () => {
    const src = readFileSync(new URL("../src/runner/runner.ts", import.meta.url), "utf8");
    assert.match(src, /const handed = role === "taller" && run\.lane === "work" && !trial && !readOnly && !self && !place \? testEnvNames\(project\.settings\) : \[\];/);
    assert.match(src, /\.\.\.connDeny, \.\.\.keyRules\]/);
    assert.match(src, /reader\.end\(\);\n\s+\/\/ PLA-298[\s\S]{0,400}scrubRunLog\(logPath, knownSecrets\(deps\.env \?\? process\.env, appValuesOf\(project\)\)\)/);
    const reg = readFileSync(new URL("../src/mcp/register.ts", import.meta.url), "utf8");
    assert.match(reg, /refuseSecretText\(input, await appSecrets\(db\)\)/);
  });
});
