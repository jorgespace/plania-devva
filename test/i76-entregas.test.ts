// PLA-I76-2: no delivery leaves with a secret. finish scans the branch's diff (SECRET_IN_DIFF, never the value), and a
// writing run's Bash hook stops a commit, push or PR that carries one. A throwaway git repo in a temp folder, the
// throwaway test database, fake values only.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";
import { needs } from "./platform.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const delivery = await import("../src/lib/scan/delivery.js");

type Json = Record<string, any>;
const A = { agent: "test-agent", session_id: "s-i76-2", machine: "ci" };
const P = { project: "micasa" };
const PR = "https://github.com/example/app/pull/7";
const pass = () => ({ kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", check_ns: [1] });
// Fake values, built at run time so this file holds no token of a real shape.
const GH = ["ghp", "_", "Z".repeat(4), "i76FakeFakeFakeFakeFakeFakeFake12"].join("");
const KNOWN = "known-secret-value-i76-0042";

let client: Client;
let _raw: TestStore;
let closeDb: () => Promise<void>;
const root = mkdtempSync(path.join(tmpdir(), "plania-i76-2-"));
const repo = path.join(root, "micasa");
mkdirSync(repo);
process.env.PLANIA_PROJECTS_ROOT = root;
process.env.I76_FAKE_API_KEY = KNOWN;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString();
function commitFile(file: string, body: string) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), body);
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", file);
}
async function call(name: string, args: Json): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { actor: A, ...args } })) as { isError?: boolean; content: { text: string }[] };
  const data = JSON.parse(r.content[0]!.text);
  return r.isError ? { __error: data.error, ...data } : data;
}
async function ticket(title: string, branch: string): Promise<string> {
  const t = await call("create_task", { ...P, title, scope: "s", checks: [`${title} works`], status: "Ready" });
  await call("start", { ...P, key: t.key, workspace: { worktree_path: repo, branch } });
  return t.key;
}

before(async () => {
  git("init", "-q", "-b", "main");
  // The machine's own ignore list may hold .env files, which these tests commit.
  git("config", "core.excludesFile", path.join(root, "no-ignore"));
  commitFile("README.md", "base\n");
  for (const [branch, file, body] of [
    ["jl/clean", "src/ok.ts", 'export const url = "postgres://user:password@localhost:5432/app";\nexport const read = process.env.API_KEY;\n'],
    ["jl/token", "src/client.ts", `export const token = "${GH}";\n`],
    ["jl/known", "src/config.ts", `const k = "${KNOWN}";\n`],
    ["jl/url", "src/db.ts", 'export const db = "postgres://app:Hunter2Real@db.internal:5432/app";\n'], // gitleaks:allow (fake fixture)
    ["jl/env", ".env.local", "X=1\n"],
    ["jl/many", "src/many.ts", Array.from({ length: 25 }, (_, i) => `export const k${i} = "${KNOWN}";\n`).join("")],
  ] as const) {
    git("checkout", "-qb", branch);
    commitFile(file, body);
    git("checkout", "-q", "main");
  }
  _raw = await resetTestStore();
  const { db, close } = makeDb();
  closeDb = close;
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(s);
  client = new Client({ name: "test", version: "0" });
  await client.connect(c);
});

after(async () => {
  delete process.env.I76_FAKE_API_KEY;
  await client.close();
  await closeDb();
  rmSync(root, { recursive: true, force: true });
});

describe("I76-2: the delivery scanner", () => {
  test("#1 token shapes, a real password in a URL, an env file and a known value are found; placeholders are not", () => {
    const diff = (file: string, line: string) => `diff --git a/${file} b/${file}\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+${line}\n`;
    const rules = (file: string, line: string, known: string[] = []) => delivery.scanDelivery(diff(file, line), known).map((f) => f.rule);
    assert.deepEqual(rules("a.ts", `t = "${GH}"`), ["github-pat"]);
    assert.deepEqual(rules("a.ts", "-----BEGIN OPENSSH PRIVATE KEY-----"), ["private-key"]); // gitleaks:allow (fake fixture)
    assert.deepEqual(rules("a.ts", "u = 'postgres://app:Hunter2Real@db/app'"), ["credential-url"]); // gitleaks:allow (fake fixture)
    for (const p of ["password", "${DB_PASS}", "<pw>", "***", "contraseña"]) assert.deepEqual(rules("a.ts", `u = "postgres://u:${p}@localhost/app"`), [], p);
    assert.deepEqual(rules(".env", "X=1"), ["env-file"]);
    assert.deepEqual(rules(".env.example", "X=1"), []);
    assert.deepEqual(rules("a.ts", `k = "${KNOWN}"`, [KNOWN]), ["plania-known-secret"]);
    assert.deepEqual(rules("a.ts", `pla_${"x".repeat(40)}`), ["plania-token"]);
    // A fake fixture marked gitleaks:allow skips the shape rules; a value Plania holds is still caught.
    assert.deepEqual(rules("a.ts", `t = "${GH}" // gitleaks:allow`), []);
    assert.deepEqual(rules("a.ts", `k = "${KNOWN}" // gitleaks:allow`, [KNOWN]), ["plania-known-secret"]);
    const found = delivery.scanDelivery(diff("a.ts", `k = "${KNOWN}" t="${GH}"`), [KNOWN]);
    assert.ok(!JSON.stringify(found).includes(KNOWN) && !JSON.stringify(found).includes(GH), "a finding never carries the value");
  });

  test("#2 known values: a URL gives its password only, public and short values are left out", () => {
    const k = delivery.knownSecrets({ DATABASE_URL: "postgres://u:RealPass99@h/db", APP_URL: "http://localhost:3000", NEXT_PUBLIC_API_KEY: "public-value-123", SHORT_TOKEN: "abc", STRIPE_SECRET: "sk_test_value_long", PORT: "3000", HOME: "/Users/x" }); // gitleaks:allow (fake fixture)
    assert.deepEqual(k.sort(), ["RealPass99", "sk_test_value_long"]);
  });
});

describe("I76-2: finish refuses a delivery with a secret", () => {
  test("#3 SECRET_IN_DIFF names file, line and rule, never the value; a clean branch finishes", async () => {
    for (const [branch, file, rule] of [
      ["jl/token", "src/client.ts", "github-pat"],
      ["jl/known", "src/config.ts", "plania-known-secret"],
      ["jl/url", "src/db.ts", "credential-url"],
      ["jl/env", ".env.local", "env-file"],
    ] as const) {
      const key = await ticket(`entrega ${branch}`, branch);
      const r = await call("finish", { ...P, key, result: pass(), pr_url: PR, branch });
      assert.equal(r.__error, "SECRET_IN_DIFF", branch);
      assert.ok(r.findings.some((f: Json) => f.file === file && f.rule === rule), JSON.stringify(r.findings));
      // PLA-I103-7: total counts every finding, even past the 20 listed.
      assert.equal(typeof r.total, "number");
      assert.ok(r.total >= r.findings.length && r.total >= 1, JSON.stringify(r));
      const text = JSON.stringify(r);
      assert.ok(!text.includes(GH) && !text.includes(KNOWN) && !text.includes("Hunter2Real"), "no value in the error");
      assert.equal((await call("get_task", { ...P, key })).status, "In progress", "nothing was written");
    }
    // PLA-I103-7: past 20 findings the list is cut, and total still counts them all.
    const many = await call("finish", { ...P, key: await ticket("entrega con muchas", "jl/many"), result: pass(), pr_url: PR, branch: "jl/many" });
    assert.equal(many.__error, "SECRET_IN_DIFF");
    assert.equal(many.findings.length, 20);
    assert.equal(many.total, 25);
    const key = await ticket("entrega limpia", "jl/clean");
    const ok = await call("finish", { ...P, key, result: pass(), pr_url: PR, branch: "jl/clean" });
    assert.ok(!ok.__error, JSON.stringify(ok));
    assert.equal(ok.status, "In review");
  });
});

describe("I76-2: the run's hook", () => {
  test("#4 a commit or push with a secret is stopped (exit 2, no value shown); clean ones and other commands pass", { skip: needs({ posix: true }) }, () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "i76-hook-"));
    const work = mkdtempSync(path.join(tmpdir(), "i76-hook-repo-"));
    try {
      const g = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "pipe" }).toString();
      g("init", "-q", "-b", "main");
      g("config", "core.excludesFile", path.join(tmp, "no-ignore"));
      writeFileSync(path.join(work, ".gitignore"), ".env.local\n");
      writeFileSync(path.join(work, "a.ts"), "export const a = 1;\n");
      g("add", "-A");
      g("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
      const hook = delivery.deliveryHook(tmp, "main", [KNOWN]);
      const rulesText = execFileSync("cat", [JSON.parse(hook.hooks[0]!.command.split(" ").slice(-1)[0]!)]).toString();
      assert.ok(!rulesText.includes(KNOWN), "the rules file holds hashes, never the value");
      const run = (command: string) =>
        spawnSync(process.execPath, [delivery.DELIVERY_HOOK_SCRIPT, JSON.parse(hook.hooks[0]!.command.split(" ").slice(-1)[0]!)], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: work }), encoding: "utf8" });

      assert.equal(run("ls -la").status, 0, "not a commit");
      writeFileSync(path.join(work, "b.ts"), "export const b = 2;\n");
      assert.equal(run("git add -A && git commit -m b").status, 0, "a clean commit passes");

      // A known value in an untracked file, before `git add` ran.
      writeFileSync(path.join(work, "c.ts"), `const k = "${KNOWN}";\n`);
      const known = run("git add -A && git commit -m c");
      assert.equal(known.status, 2);
      assert.match(known.stderr, /c\.ts:1\s+plania-known-secret/);
      assert.ok(!known.stderr.includes(KNOWN));
      rmSync(path.join(work, "c.ts"));

      // A token in a tracked change.
      writeFileSync(path.join(work, "a.ts"), `export const a = "${GH}";\n`);
      const tok = run("git commit -am a");
      assert.equal(tok.status, 2);
      assert.match(tok.stderr, /a\.ts:1\s+github-pat/);
      assert.ok(!tok.stderr.includes(GH));
      g("checkout", "--", "a.ts");

      // An ignored env file is fine; an unignored one is stopped.
      writeFileSync(path.join(work, ".env.local"), "X=1\n");
      assert.equal(run("git commit -am x").status, 0);
      writeFileSync(path.join(work, ".env"), "X=1\n");
      assert.match(run("git commit -am x").stderr, /\.env\s+env-file/);
      rmSync(path.join(work, ".env"));

      // A push checks every change since the base.
      g("checkout", "-qb", "feature");
      writeFileSync(path.join(work, "d.ts"), `const k = "${KNOWN}";\n`);
      g("add", "-A");
      g("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "d");
      g("update-ref", "refs/remotes/origin/main", "main");
      assert.equal(run("git push -u origin feature").status, 2);
      assert.equal(run("gh pr create --title x --body y").status, 2);

      // A run whose rules file is missing commits nothing.
      const missing = spawnSync(process.execPath, [delivery.DELIVERY_HOOK_SCRIPT, path.join(tmp, "nope.json")], { input: JSON.stringify({ tool_input: { command: "git commit -m x" }, cwd: work }), encoding: "utf8" });
      assert.equal(missing.status, 2);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  });

  test("#5 the hook applies the same patterns as the server", () => {
    const src = execFileSync("cat", [delivery.DELIVERY_HOOK_SCRIPT]).toString();
    assert.match(src, /cfg\.patterns\.map/, "patterns come from the rules file, not a copy");
    assert.ok(delivery.DELIVERY_PATTERNS.length >= 8);
  });
});
