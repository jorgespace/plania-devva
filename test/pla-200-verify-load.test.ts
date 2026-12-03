// PLA-200: finish's local checks under a loaded machine.
// 1. The verify list runs with the app's env values for the names the worktree's env files do not set, so the host's
//    production build no longer fails for a missing DATABASE_URL in a fresh worktree; nothing is written there.
// 2. One heavy lane: a verify list waits while another runs, and a step that fails under load runs once more.
// 3. A test failure that changes between the two runs while the same commit's CI is green is flaky: finish goes on
//    and the step's log says so.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { runVerifyList, workspaceEnvExtra, failingTests, sameFailures } = await import("../src/runner/verify.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-200-"));
const me = { actor: { agent: "taller", session_id: "s-200" } };
const REPO = "o/micasa";
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let n = 0;

type Exec = (command: string, opts: { cwd: string; env?: NodeJS.ProcessEnv }) => Promise<{ code: number | null; stdout: string; stderr: string }>;

/** A git workspace with one commit (its HEAD is what CI is compared against) and a package.json with a build script. */
function workspace(): { dir: string; head: string } {
  const dir = path.join(scratch, `ws-${n++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "app", scripts: { build: "next build" } }));
  writeFileSync(path.join(dir, "package-lock.json"), "{}");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "c");
  return { dir, head: git("rev-parse", "HEAD") };
}
async function startTicket(title: string, dir: string, verify: { name: string; command: string }[]): Promise<string> {
  await ts.fix(async (u) => {
    const p = (await u.get("projects", { id: pid }))!;
    await u.update("projects", { id: pid }, { settings: { ...(p.settings ?? {}), github: { repo: REPO }, qa: { verify } } as never });
  });
  const key = ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me)) as { key: string }).key;
  await surface.start(db, { project: "micasa", key, workspace: { worktree_path: dir, branch: `jl/${key.toLowerCase()}` } }, me as never);
  return key;
}
const finishInput = (key: string, pr: string) => ({ project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: pr, branch: `jl/${key.toLowerCase()}` });
async function storedPr(key: string, head: string, ci: string): Promise<string> {
  const num = 700 + n++;
  const url = `https://github.com/${REPO}/pull/${num}`;
  const tid = (await ts.get("tasks", { key }))!.id;
  await ts.fix((u) =>
    u.insert("pullRequests", { projectId: pid, repo: REPO, number: num, url, title: "pr", taskId: tid, state: "open", headSha: head, headBranch: "b", baseBranch: "main", ciState: ci, ghUpdatedAt: new Date() }),
  );
  return url;
}

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await ts.fix((u) => u.update("projects", {}, { runsPaused: true }));
  pid = await ts.projectId("micasa");
});
after(async () => {
  await closeDb?.();
});

test("#1 the build step runs with the app's DATABASE_URL when the worktree has no env file, and passes", async () => {
  const { dir } = workspace();
  const key = await startTicket("Paso con build", dir, []);
  const seen: (string | undefined)[] = [];
  const build: Exec = async (command, opts) => {
    seen.push(opts.env?.DATABASE_URL);
    if (command !== "npm run build") return { code: 0, stdout: "", stderr: "" };
    return opts.env?.DATABASE_URL ? { code: 0, stdout: "built", stderr: "" } : { code: 1, stdout: "", stderr: "Error: DATABASE_URL is not set" };
  };
  const app = () => new Map([["DATABASE_URL", "postgres://localhost:5433/app_dev"], ["AUTH_SECRET", "s3cr3t-value-for-tests"]]);
  // Without the app's values it fails, as in the incident.
  await assert.rejects(surface.finish(db, finishInput(key, "https://github.com/o/micasa/pull/1") as never, me as never, { exec: build, appEnv: () => new Map(), load: () => 0 }), /VERIFY_FAILED/);
  const out = (await surface.finish(db, finishInput(key, "https://github.com/o/micasa/pull/1") as never, me as never, { exec: build, appEnv: app, load: () => 0 })) as { status: string; verified: { name: string; ok: boolean }[] };
  assert.equal(out.status, "In review");
  assert.deepEqual(out.verified.map((v) => [v.name, v.ok]), [["build", true]]);
  assert.equal(seen.at(-1), "postgres://localhost:5433/app_dev");
  assert.equal(existsSync(path.join(dir, ".env.local")), false, "nothing is written into the worktree");

  // A name the worktree's own env file sets is left to it.
  writeFileSync(path.join(dir, ".env.local"), "DATABASE_URL=postgres://localhost/own\n");
  assert.deepEqual(workspaceEnvExtra(dir, app()), { AUTH_SECRET: "s3cr3t-value-for-tests" });
});

test("#2 a verify list waits while another runs, and a step that failed under load runs once more", async () => {
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slow: Exec = async (command) => {
    order.push(`start ${command}`);
    if (command === "a") await gate;
    order.push(`end ${command}`);
    return { code: 0, stdout: "", stderr: "" };
  };
  const first = runVerifyList("/x", [{ name: "a", command: "a" }], slow, { load: () => 0 });
  const second = runVerifyList("/x", [{ name: "b", command: "b" }], slow, { load: () => 0 });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(order, ["start a"], "the second list waits in the lane");
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ["start a", "end a", "start b", "end b"]);

  let calls = 0;
  const onceBad: Exec = async () => (++calls === 1 ? { code: 1, stdout: "✖ timed out after 5000ms", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  const loaded = await runVerifyList("/x", [{ name: "test", command: "jest" }], onceBad, { load: () => 3.1 });
  assert.equal(calls, 2);
  assert.deepEqual([loaded[0]!.ok, loaded[0]!.attempts, loaded[0]!.load], [true, 2, 3.1], "the result says the load it saw");

  calls = 0;
  const calm = await runVerifyList("/x", [{ name: "test", command: "jest" }], onceBad, { load: () => 0.2 });
  assert.equal(calls, 1, "a failure on a calm machine with no green CI is not retried");
  assert.equal(calm[0]!.ok, false);
});

test("#3 a test failure that changes between two runs while the PR head's CI is green is flaky and does not block finish", async () => {
  const { dir, head } = workspace();
  const key = await startTicket("Paso con suite inestable", dir, [{ name: "test", command: "jest" }]);
  const pr = await storedPr(key, head, "success");
  let calls = 0;
  const differs: Exec = async (command) => {
    if (command !== "jest") return { code: 0, stdout: "", stderr: "" };
    calls += 1;
    return { code: 1, stdout: calls === 1 ? "FAIL src/a.test.tsx\n● Agenda › muestra la cita" : "FAIL src/b.test.tsx\n● Pagos › cobra", stderr: "" };
  };
  const out = (await surface.finish(db, finishInput(key, pr) as never, me as never, { exec: differs, appEnv: () => new Map(), load: () => 0 })) as {
    status: string;
    verified: { name: string; ok: boolean; flaky?: boolean; attempts?: number; failing?: string[] }[];
    warnings?: string[];
  };
  assert.equal(calls, 2);
  assert.equal(out.status, "In review");
  assert.deepEqual([out.verified[0]!.ok, out.verified[0]!.flaky, out.verified[0]!.attempts], [true, true, 2]);
  assert.ok(out.verified[0]!.failing!.includes("Agenda › muestra la cita") && out.verified[0]!.failing!.includes("Pagos › cobra"));
  assert.ok(out.warnings?.some((w) => /flaky/.test(w)));
  const note = (await ts.find("events", { taskKey: key, type: "note" }, { orderBy: [{ column: "id", desc: true }], limit: 1 }))[0]!.payload as Record<string, any>;
  assert.equal(note.kind, "verify_flaky");
  assert.match(note.text, /inestable/);
  assert.doesNotMatch(note.text, /[A-Z]{2,}-\d/, "no ticket keys on the screen");

  // The same failure twice is a real one, CI or not.
  const { dir: dir2, head: head2 } = workspace();
  const key2 = await startTicket("Paso con prueba rota", dir2, [{ name: "test", command: "jest" }]);
  const pr2 = await storedPr(key2, head2, "success");
  const same: Exec = async (command) => (command !== "jest" ? { code: 0, stdout: "", stderr: "" } : { code: 1, stdout: "FAIL src/a.test.tsx\n● Agenda › muestra la cita", stderr: "" });
  await assert.rejects(surface.finish(db, finishInput(key2, pr2) as never, me as never, { exec: same, appEnv: () => new Map(), load: () => 0 }), (e: { code: string; detail: { failed: { attempts: number } } }) => {
    assert.equal(e.code, "VERIFY_FAILED");
    assert.equal(e.detail.failed.attempts, 2);
    return true;
  });

  // CI red, or green on another commit: no flaky pass.
  const { dir: dir3 } = workspace();
  const key3 = await startTicket("Paso con CI en otro commit", dir3, [{ name: "test", command: "jest" }]);
  const pr3 = await storedPr(key3, "0".repeat(40), "success");
  calls = 0;
  await assert.rejects(surface.finish(db, finishInput(key3, pr3) as never, me as never, { exec: differs, appEnv: () => new Map(), load: () => 0 }), /VERIFY_FAILED/);
  assert.equal(calls, 1);
});

test("failing tests are read from node, jest and vitest tails", () => {
  assert.deepEqual(failingTests("✖ suma dos (3.2ms)\nok\nFAIL src/x.test.ts\n● Grupo › caso\n✖ failing tests:"), ["Grupo › caso", "src/x.test.ts", "suma dos"]);
  assert.equal(sameFailures("✖ a", "✖ a"), true);
  assert.equal(sameFailures("✖ a", "✖ b"), false);
  assert.equal(sameFailures("", ""), false, "nothing named is not the same failure");
});
