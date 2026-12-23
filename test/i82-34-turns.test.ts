// PLA-I82-34 (guided test 4): Haiku builds ended «error_max_turns (81)» on larger steps. A Haiku build or a step the plan
// marks large gets more turns; a question run keeps its cap. Pure rule (src/runner/motor.ts), used by the runner's start.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LARGE_STEP_FILES, isHaiku, isLargeStep, turnsFor } from "../src/runner/motor.js";

test("PLA-I82-34: Haiku and large steps get more turns; questions keep 40", () => {
  assert.equal(turnsFor({ base: 80, model: "opus" }), 80);
  assert.equal(turnsFor({ base: 80, model: null }), 80, "the CLI's default model: as before");
  assert.equal(turnsFor({ base: 80, model: "haiku" }), 120);
  assert.equal(turnsFor({ base: 80, model: "claude-haiku-4-5" }), 120);
  assert.equal(turnsFor({ base: 80, model: "sonnet", large: true }), 120);
  assert.equal(turnsFor({ base: 80, model: "haiku", large: true }), 160);
  assert.equal(turnsFor({ base: 80, model: "haiku", consulta: true }), 40);
  assert.equal(turnsFor({ base: 30, consulta: true }), 30);

  assert.ok(isHaiku("Haiku") && !isHaiku("sonnet") && !isHaiku(null));
  assert.ok(isLargeStep({ effort: "high" }));
  assert.ok(isLargeStep({ files: Array.from({ length: LARGE_STEP_FILES }, (_, i) => `src/a${i}.ts`) }));
  assert.ok(!isLargeStep({ effort: "medium", files: ["src/app/page.tsx"] }));
  assert.ok(!isLargeStep(null));
});

test("PLA-I82-34: the runner asks the CLI for turnsFor's number", () => {
  const src = readFileSync(new URL("../src/runner/runner.ts", import.meta.url), "utf8");
  assert.match(src, /const maxTurns = turnsFor\(\{ base: settings\.maxTurns, consulta: !!consulta, model: motor\.model, large: role === "taller" && isLargeStep\(planStep\) \}\)/);
});
