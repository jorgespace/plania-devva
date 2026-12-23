// PLA-364: on a delivery with no photos, «Aceptar» in «Tu decisión» took no click. The box «Esta entrega no tiene
// fotos» (.cor-noshot, position: absolute; inset: 0) sat in a stage that was not positioned, so it spread over the
// whole page, the decision column included, and every click landed on it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
const tsx = readFileSync(new URL("../ui/src/components/corriente/entrega.tsx", import.meta.url), "utf8");

const rule = (selector: string): string => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `a rule for ${selector}`);
  return css.slice(at, css.indexOf("}", at));
};

test("PLA-364: the stage of a delivery holds its absolute boxes", () => {
  assert.match(rule(".cor-noshot"), /position: absolute/);
  assert.match(rule(".cor-entrega-fotos"), /position: relative/);
});

test("PLA-364: the no-photos box and the pins render inside that stage, not beside the decision column", () => {
  const stage = tsx.indexOf('className="cor-entrega-fotos"');
  const side = tsx.indexOf('className="cor-entrega-side"');
  const call = tsx.indexOf("{stage()}", stage);
  assert.ok(stage >= 0 && call > stage && call < side, "stage() is called inside .cor-entrega-fotos");
});
