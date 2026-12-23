// PLA-I97-6: the kit is shared by every project, and a project's start branch is its own setting (startBranchOf). A
// skill that names one branch as the base sends a run on another project to diff or open a PR against the wrong
// branch. The run prompt names the base on its "Workspace: … base <branch>" line; the kit points there. The rules that
// keep the word out of the owner's text are not branch names and stay.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "kit");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".md") ? [p] : [];
  });

test("no kit file names a fixed branch as a run's base (PLA-I97-6)", () => {
  const hits: string[] = [];
  for (const f of files(KIT)) {
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (/origin\/sandbox|against `?sandbox`?|base[^.\n]*: `sandbox`|PR a sandbox/i.test(line)) hits.push(`${path.relative(KIT, f)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});

test("the pr skill sends the run to the base its prompt names", () => {
  const pr = readFileSync(path.join(KIT, "skills", "pr", "SKILL.md"), "utf8");
  assert.match(pr, /start branch: the one your run prompt names on its `Workspace: … base <branch>` line/);
  const runner = readFileSync(path.join(KIT, "..", "src", "runner", "runner.ts"), "utf8");
  assert.match(runner, /Workspace: \$\{input\.workspace\.path\}.*, base \$\{startBranch\}\./);
});
