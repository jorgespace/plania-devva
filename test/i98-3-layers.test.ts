// PLA-I98-3: import layers and no new cycles. The rules live in .oxlintrc.json and run in `pnpm lint`; this checks
// they stay configured, that src/db imports no upper layer at runtime, and that the untangling plan is written.
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsFiles(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

test("src/db and src/lib import no runner, mcp or api at runtime", () => {
  const bad: string[] = [];
  for (const f of [...tsFiles(join(ROOT, "src/db")), ...tsFiles(join(ROOT, "src/lib"))]) {
    for (const m of readFileSync(f, "utf8").matchAll(/^\s*(import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)) {
      if (/\/(runner|mcp|api)\//.test(m[2]!)) bad.push(`${f.slice(ROOT.length)} -> ${m[2]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("the layer and cycle rules are configured for lint", () => {
  type Override = { files: string[]; rules: Record<string, unknown> };
  const cfg = JSON.parse(readFileSync(join(ROOT, ".oxlintrc.json"), "utf8")) as { overrides: Override[] };
  const filesFor = (rule: string) => cfg.overrides.filter((o) => rule in o.rules).flatMap((o) => o.files);
  assert.ok(filesFor("import/no-cycle").includes("src/**"));
  const layers = filesFor("no-restricted-imports");
  for (const f of ["src/db/**", "src/lib/**", "src/mcp/**", "src/runner/**", "ui/src/**"]) assert.ok(layers.includes(f), f);
  for (const o of cfg.overrides.filter((o) => "no-restricted-imports" in o.rules)) {
    const [, opts] = o.rules["no-restricted-imports"] as [string, { patterns: { allowTypeImports: boolean }[] }];
    assert.ok(opts.patterns.every((p) => p.allowTypeImports), "type imports stay allowed");
  }
});

test("the plan for pulling mcp and runner apart is written, with the loop's size", () => {
  const doc = readFileSync(join(ROOT, "docs/import-layers.md"), "utf8");
  assert.match(doc, /\*\*86 files in one loop\*\*/);
  assert.match(doc, /## The plan, in order/);
});
