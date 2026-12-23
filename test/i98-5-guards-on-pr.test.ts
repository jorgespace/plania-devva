// PLA-I98-5: the cheap text guards run on every pull request (test/critical.txt), and none of them needs the database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const GUARDS = [
  "screen-words", "i20-words", "i82-8-owner-words", "i82-17-pause-restart-words", "inbox-words", "newproj-2-sheet-words",
  "sketches-words", "pla45-brief-plain", "i88-retired-errors", "i98-1-lint", "i98-2-plania-rules", "i98-3-layers", "i98-4-knip",
].map((n) => `test/${n}.test.ts`);

test("every text guard is on the critical list and none opens the test database", () => {
  const critical = readFileSync(new URL("./critical.txt", import.meta.url), "utf8").split("\n").map((l) => l.replace(/#.*/, "").trim());
  for (const g of GUARDS) {
    assert.ok(critical.includes(g), `${g} on the critical list`);
    const src = readFileSync(new URL(`../${g}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /from "\.\/helpers\.js"|useTestEnv|testDb\(/, `${g} needs no database`);
  }
});
