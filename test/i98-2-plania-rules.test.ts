// PLA-I98-2: Plania's own rules (config/oxlint-plania.mjs) each fail their fixture, and the real config scopes them.
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RULES = ["write-through-writetx", "tool-error-only", "server-dates", "no-keys-in-words"];

function lintFixture(): { rule: string; line: number; message: string }[] {
  const dir = mkdtempSync(join(tmpdir(), "plania-i98-2-"));
  const cfg = join(dir, "oxlintrc.json");
  const rules = Object.fromEntries(RULES.map((r) => [`plania/${r}`, "error"]));
  writeFileSync(cfg, JSON.stringify({ plugins: [], categories: {}, jsPlugins: [join(ROOT, "config/oxlint-plania.mjs")], rules }));
  const r = spawnSync(process.execPath, [join(ROOT, "node_modules/oxlint/bin/oxlint"), "-c", cfg, "--format", "json", "test/fixtures/i98-2/bad.ts"], { cwd: ROOT, encoding: "utf8" });
  const out = JSON.parse(r.stdout) as { diagnostics: { code: string; message: string; labels: { span: { line: number } }[] }[] };
  return out.diagnostics.map((d) => ({ rule: d.code.replace(/^plania\(|\)$/g, ""), line: d.labels[0]!.span.line, message: d.message }));
}

test("each Plania rule fails its fixture, and only where it should", () => {
  const found = lintFixture();
  const lines = (rule: string) => found.filter((f) => f.rule === rule).map((f) => f.line);
  assert.deepEqual(lines("write-through-writetx"), [7], "db.insert flagged, tx.insert not");
  assert.deepEqual(lines("tool-error-only"), [12]);
  assert.deepEqual(lines("server-dates"), [16, 16], "new Date() and Date.now(), not new Date(string)");
  assert.equal(lines("no-keys-in-words").length, 3, "a key, a branch and sandbox; plain words pass");
  assert.equal(found.length, 7);
});

test("the repo config turns the rules on where they belong", () => {
  const cfg = JSON.parse(readFileSync(join(ROOT, ".oxlintrc.json"), "utf8")) as { jsPlugins: string[]; overrides: { files: string[]; rules: Record<string, string> }[] };
  assert.deepEqual(cfg.jsPlugins, ["./config/oxlint-plania.mjs"]);
  const on = (rule: string) => cfg.overrides.filter((o) => o.rules[`plania/${rule}`] === "error").flatMap((o) => o.files);
  assert.deepEqual(on("write-through-writetx"), ["src/**"]);
  assert.ok(on("tool-error-only").includes("src/mcp/**"));
  assert.ok(on("server-dates").includes("src/mcp/**"));
  assert.ok(on("no-keys-in-words").includes("ui/src/lib/*-words.ts"));
});

test("a broken product owner template is a ToolError code, never a plain Error", async () => {
  const { readProductOwnerTemplate } = await import("../src/mcp/templates.js");
  const { ToolError } = await import("../src/mcp/errors.js");
  const dir = mkdtempSync(join(tmpdir(), "plania-i98-2-tpl-"));
  const cases: [string, string][] = [["# Skills\n\nsome skills\n", "missing_playbook"], ["# Skills\n\n# Playbook\nthe rules\n", "empty"]];
  for (const [text, reason] of cases) {
    const file = join(dir, `${reason}.md`);
    writeFileSync(file, text);
    assert.throws(() => readProductOwnerTemplate(file), (e: unknown) => e instanceof ToolError && e.code === "PRODUCT_OWNER_TEMPLATE_BROKEN" && e.detail.reason === reason);
  }
  assert.doesNotMatch(readFileSync(join(ROOT, "src/mcp/templates.ts"), "utf8"), /throw new Error\(/);
});
