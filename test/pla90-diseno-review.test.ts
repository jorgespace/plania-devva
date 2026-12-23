// PLA-90 (guided test PLA-86, F-10..F-12) and PLA-114, as the Diseño review keeps them after PLA-I119-3: the large
// frame carries the pin's note fields and takes the focus once, with a stable ref; a phone frame keeps a readable
// width (the page grows with it, no inner scroll box) instead of shrinking it to a strip.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const src = () => readFile(new URL("../ui/src/components/corriente/ficha-diseno.tsx", import.meta.url), "utf8");
const css = () => readFile(new URL("../ui/src/ficha-diseno.css", import.meta.url), "utf8");

test("PLA-90: the lightbox carries the note fields and takes the focus with a stable ref", async () => {
  const s = await src();
  assert.match(s, /cor-lightbox-notes/);
  assert.match(s, /autoFocus=\{j === cur\.notes\.length - 1 && !q\.text\}/, "the new pin's field, and only while it is empty");
  assert.match(s, /ref=\{focusOnOpen\}/, "a stable ref: the lightbox does not take the focus back on every render");
  assert.doesNotMatch(s, /ref=\{\(el\) => el\?\.focus\(\)\}/);
  assert.match(s, /onKeyDown=\{\(e\) => e\.stopPropagation\(\)\}/, "arrows typed in a note do not change the frame");
});

test("PLA-114: a phone frame keeps a readable width and the page grows with it", async () => {
  const c = await css();
  assert.match(c, /\.dz-stage-frame \{[^}]*min-width: min\(100%, 300px\)/);
  assert.doesNotMatch(c, /\.dz-stage-box \{[^}]*overflow/, "no inner scroll box (I106-6)");
  assert.match(await src(), /"--dz-ar"/, "the frame's own ratio sizes it");
});
