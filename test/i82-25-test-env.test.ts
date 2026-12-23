// PLA-I82-25 (guided test 4): a build had no TEST_DATABASE_URL and no .env.local; reading the main checkout's file was
// refused and the agent asked the owner three times. A Taller build gets the project's test variables from the app's
// env as Plania keeps it, without reading the main checkout. A fake project env and a temp worktree; fake values only.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { testEnvOf, testEnvNames, runEnv } = await import("../src/runner/run-env.js");
const { buildTestEnv } = await import("../src/runner/runner.js");

const wt = mkdtempSync(path.join(tmpdir(), "plania-i82-25-"));
after(() => rmSync(wt, { recursive: true, force: true }));

// What Plania keeps for the app (Llaves): fake values.
const app = new Map([
  ["DATABASE_URL", "postgres://localhost:5432/app_dev"],
  ["TEST_DATABASE_URL", "postgres://localhost:5432/app_test"],
  ["DATABASE_URL_TEST", "postgres://localhost:5432/app_test2"],
  ["E2E_TEST_USER", "prueba@example.com"],
  ["STRIPE_KEY", "fake-not-a-test-name"],
  ["CONTEST_ID", "7"],
  ["SEED_FILE", "fixtures/seed.sql"],
  ["MCP_BEARER_TOKEN", "never-passed"],
  ["EMPTY_TEST", ""],
]);

test("PLA-I82-25 #1: the test names go to a build; the app's other values and Plania's own do not", () => {
  assert.deepEqual(testEnvOf(app, {}), {
    TEST_DATABASE_URL: "postgres://localhost:5432/app_test",
    DATABASE_URL_TEST: "postgres://localhost:5432/app_test2",
    E2E_TEST_USER: "prueba@example.com",
  });
  // A project can name more (settings.runner.test_env); Plania's own names never go.
  const settings = { runner: { test_env: ["SEED_FILE", "MCP_BEARER_TOKEN", "bad name"] } };
  assert.deepEqual(testEnvNames(settings), ["SEED_FILE"]);
  assert.equal(testEnvOf(app, settings).SEED_FILE, "fixtures/seed.sql");
  assert.equal(testEnvOf(app, settings).MCP_BEARER_TOKEN, undefined);
});

test("PLA-I82-25 #2: a build's env has them, its own env files win, and they reach the process", () => {
  const project = { slug: "tienda", settings: {} } as never;
  assert.deepEqual(Object.keys(buildTestEnv(project, wt, app)).sort(), ["DATABASE_URL_TEST", "E2E_TEST_USER", "TEST_DATABASE_URL"]);
  // The worktree's own .env.local sets one: that one is left to the file.
  writeFileSync(path.join(wt, ".env.local"), "TEST_DATABASE_URL=postgres://localhost:5432/own\n");
  const env = buildTestEnv(project, wt, app);
  assert.equal(env.TEST_DATABASE_URL, undefined);
  assert.equal(env.DATABASE_URL_TEST, "postgres://localhost:5432/app_test2");
  // Nothing kept for the app: nothing added.
  assert.deepEqual(buildTestEnv(project, wt, new Map()), {});
  // The run's process gets them through the allow-list's extra values.
  const child = runEnv({ PATH: "/usr/bin", DATABASE_URL: "postgres://plania" }, { extra: env });
  assert.equal(child.DATABASE_URL_TEST, "postgres://localhost:5432/app_test2");
  assert.equal(child.DATABASE_URL, undefined, "Plania's own database never reaches a run");
});

test("PLA-I82-25 #3: the runner adds them for a Taller build only, under the taller database", () => {
  const src = readFileSync(new URL("../src/runner/runner.ts", import.meta.url), "utf8");
  assert.match(src, /const builds = role === "taller" && run\.lane === "work" && !trial && !readOnly && !place && !isSelfProject\(/);
  assert.match(src, /const shared = builds \?/);
  assert.match(src, /const testEnv = ownTests\?\.env \?\? shared;/); // PLA-363: on the initiative's own database
  assert.match(src, /childEnv\(env, \{ \.\.\.memoryEnv, \.\.\.testEnv, \.\.\.tallerEnv, \.\.\.heavy,/);
});
