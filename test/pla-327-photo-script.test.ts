// PLA-327: the fill «input[type=text]» also tries inputs written with no type. (PLA-I109: the photo pass, its
// failure notes and its retake are gone; the builder takes the photos before finish.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { fillFallback } = await import("../src/captures/run.js");

test("a fill on [type=text] also tries the same selector with no type attribute; other selectors are left alone", () => {
  assert.equal(fillFallback("input[type=text]"), "input:not([type])");
  assert.equal(fillFallback('form input[type="text"]'), "form input:not([type])");
  assert.equal(fillFallback("input[type='TEXT']"), "input:not([type])");
  assert.equal(fillFallback("#grupo-nombre"), null);
  assert.equal(fillFallback("input[type=email]"), null);
  // Called twice in a row (the global regex keeps no state between calls).
  assert.equal(fillFallback("input[type=text]"), "input:not([type])");
});
