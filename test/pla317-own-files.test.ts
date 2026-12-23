// PLA-317: a delivery is classed by the files it changes itself (origin/<base>...origin/<branch>), not by files a
// stacked branch carried from the step under it; and the «siempre te pregunta» hold names the kind and the file.
// Real git in temp folders; no database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { deliveryFiles } = await import("../src/asking/facts.js");
const { classify } = await import("../src/asking/kinds.js");
const { alwaysAsksLine } = await import("../src/api/auto-accept.js");
const { defaultGit } = await import("../src/runner/worktree.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-pla317-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const run = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }).trim();
const put = (dir: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};

test("PLA-317 #1: once the step under it landed, a stacked step's files are only its own", async () => {
  const origin = path.join(scratch, "origin");
  const repo = path.join(scratch, "repo");
  mkdirSync(origin);
  run(origin, "init", "-q", "-b", "sandbox");
  put(origin, "README.md", "x\n");
  run(origin, "add", ".");
  run(origin, "commit", "-qm", "base");
  run(scratch, "clone", "-q", origin, repo);
  // Step 1 adds a migration and a [token] route; step 4 is cut from step 1 and adds a swipe screen.
  run(repo, "checkout", "-q", "-b", "step-1");
  put(repo, "drizzle/0047_sala.sql", "create table sala (id int);\n");
  put(repo, "src/app/sala/[token]/page.tsx", "export default 1;\n");
  run(repo, "add", ".");
  run(repo, "commit", "-qm", "step 1");
  run(repo, "checkout", "-q", "-b", "step-4");
  put(repo, "src/app/deslizar/page.tsx", "export default 2;\n");
  run(repo, "add", ".");
  run(repo, "commit", "-qm", "step 4");
  run(repo, "push", "-q", "origin", "step-1", "step-4");
  const before = await deliveryFiles(defaultGit, repo, "sandbox", "step-4");
  assert.deepEqual(before?.sort(), ["drizzle/0047_sala.sql", "src/app/deslizar/page.tsx", "src/app/sala/[token]/page.tsx"], "step 1 not landed yet: its files still count (conservative)");
  // Step 1 is accepted into sandbox.
  run(origin, "merge", "-q", "--no-ff", "-m", "accept step 1", "step-1");
  const own = await deliveryFiles(defaultGit, repo, "sandbox", "step-4");
  assert.deepEqual(own, ["src/app/deslizar/page.tsx"]);
  const c = classify({ workType: "code", cambio: "se_ve", title: "Deslizar sí o no", scope: "Votar deslizando", files: own });
  assert.deepEqual(c.fixed, [], "no longer «siempre te pregunta»");
});

test("PLA-317 #2: git that cannot answer gives null, so the recorded files are used", async () => {
  assert.equal(await deliveryFiles(async () => ({ code: 128, stdout: "", stderr: "no repo" }), "/nowhere", "sandbox", "x"), null);
});

test("PLA-317 #3: the hold names each kind and the file or the words behind it", () => {
  const c = classify({ workType: "code", cambio: "se_ve", title: "Pantalla nueva", scope: "s", files: ["drizzle/0047_sala.sql", "src/lib/auth/session.ts"], sqlText: () => "delete from sala;" });
  const line = alwaysAsksLine(c);
  assert.match(line, /Toca datos guardados, Toca el inicio de sesión: siempre te pregunta/);
  assert.match(line, /Por drizzle\/0047_sala\.sql, src\/lib\/auth\/session\.ts\./);
  const words = alwaysAsksLine(classify({ workType: "code", cambio: "se_ve", title: "Cambiar la contraseña", scope: "s", files: null }));
  assert.match(words, /Toca el inicio de sesión: siempre te pregunta, la decides tú\. Por lo que dice el paso\./);
});
