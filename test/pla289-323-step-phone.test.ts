// PLA-289 / PLA-323: a step on a phone. The standalone step ficha's head wraps and the step page's cards stack, only
// under 640px. Layout is measured in the real-browser pass; this keeps the rules where they are.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");
const phone = (s: string, marker: string) => {
  const at = s.indexOf(marker);
  assert.ok(at >= 0, `${marker} is there`);
  const block = s.slice(at, s.indexOf("\n}\n", at) + 2);
  assert.match(block, /@media \(max-width: 639px\) \{/, "only on a phone");
  return block;
};

// PLA-I106-5: the standalone step's sheet became the ficha's frame, so its phone rules are the frame's: the head wraps
// and the title takes its own lines (ficha-iniciativa.css), and the rail folds behind one button.
test("PLA-289: on a phone the standalone step is the frame: its head wraps, its rail folds and its own rows stack", () => {
  assert.ok(!/cor-pficha/.test(css("corriente.css")), "the sheet's phone rules left with the sheet");
  const frame = css("ficha-iniciativa.css");
  const at = frame.indexOf("@media (max-width: 639px)");
  assert.ok(at >= 0, "the frame has its phone rules");
  const b = frame.slice(at);
  assert.match(b, /\.fi-head \{[^}]*flex-wrap: wrap;/);
  assert.match(b, /\.fi-fold \{[^}]*display: flex;/);
  const view = readFileSync(new URL("../ui/src/components/corriente/paso-ficha.tsx", import.meta.url), "utf8");
  assert.match(view, /className="fi-fold" aria-expanded=\{open\}/, "the loose step's rail folds as the initiative's does");
  const own = css("ficha-suelto.css");
  const mine = own.slice(own.indexOf("@media (max-width: 639px)"));
  assert.match(mine, /\.fi \.fu-ev-row \{ grid-template-columns: minmax\(0, 1fr\) auto;/, "an evidence row puts its text under its verdict");
  assert.match(mine, /\.fi\.fu-ficha \.fi-btn \{ min-height: 44px; \}/, "its buttons are finger-sized");
});

test("PLA-323: on a phone the step page's cards and photos stack in one column", () => {
  const b = phone(css("ficha-paso.css"), "/* PLA-323:");
  assert.match(b, /\.fs \{ flex: none; flex-direction: column; \}/);
  assert.match(b, /\.fs-left \{ width: auto; \}/);
});
