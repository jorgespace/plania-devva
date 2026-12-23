// PLA-I98-4: knip (production mode) runs inside `pnpm lint` with the shared baseline, and the screens nothing reached
// are gone, with the tests that only existed for them.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const at = (p: string) => new URL(`../${p}`, import.meta.url);

test("knip is configured for production and runs as a lint check", () => {
  const cfg = JSON.parse(readFileSync(at("knip.json"), "utf8")) as { entry: string[]; ignoreExportsUsedInFile: boolean };
  assert.ok(cfg.entry.includes("ui/src/main.tsx!"), "the screen's entry is a production entry");
  assert.ok(cfg.entry.some((e) => e.startsWith("scripts/") && e.endsWith("!")), "the scripts (server, commands) are production entries");
  assert.equal(cfg.ignoreExportsUsedInFile, true);
  const lint = readFileSync(at("scripts/lint.mjs"), "utf8");
  assert.match(lint, /name: "knip", run: \(\) => knip\(\)/);
  assert.match(lint, /"--production"/);
  const baseline = readFileSync(at("config/lint-baseline.json"), "utf8");
  assert.match(baseline, /"knip\(exports\)"/);
});

test("the screens and words nothing reached are deleted", () => {
  for (const gone of [
    "ui/src/components/dashboard/ceo-v2.tsx",
    "ui/src/components/home/te-toca.tsx",
    "ui/src/components/team/usage-card.tsx",
    "ui/src/components/arc/action-button/action-button.tsx",
    "ui/src/components/corriente/rio.tsx",
    "ui/src/lib/ceo-words.ts",
    "ui/src/lib/usage-card-words.ts",
    "ui/src/lib/owner-line.ts",
    "ui/src/lib/coalesce.ts",
  ]) {
    assert.equal(existsSync(at(gone)), false, gone);
  }
});
