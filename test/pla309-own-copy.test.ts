// PLA-309: which folders Plania may put back by itself, and which changed files git names.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedFiles, isPlaniaCopy } from "../src/runner/worktree.js";

test("Plania's own copies are <root>/<project>/_<name>; an agent's worktree or the owner's checkout is not", () => {
  const root = "/home/u/plania/worktrees";
  for (const own of ["_entrega", "_prueba", "_publicado", "_ini_app-i3"]) assert.equal(isPlaniaCopy(`${root}/app/${own}`, root), true, own);
  assert.equal(isPlaniaCopy(`${root}/app/APP-12`, root), false, "an agent's worktree keeps its changes");
  assert.equal(isPlaniaCopy("/home/u/Developer/app", root), false, "the owner's checkout");
  assert.equal(isPlaniaCopy(`${root}/_entrega`, root), false, "not a project folder");
  assert.equal(isPlaniaCopy(`${root}/app/x/_entrega`, root), false, "too deep");
});

test("changed files come from git status --porcelain, renames by their new name", () => {
  assert.deepEqual(changedFiles(" M AGENTS.md\nM  src/a.ts\nR  old.ts -> new.ts\n"), ["AGENTS.md", "src/a.ts", "new.ts"]);
  assert.deepEqual(changedFiles(""), []);
  assert.deepEqual(changedFiles("\n"), []);
});
