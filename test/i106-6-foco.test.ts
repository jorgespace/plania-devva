// PLA-I106-6: Tab inside an open menu cycles through its stops and never leaves (lib/foco.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const foco = await import(pathToFileURL(path.resolve(import.meta.dirname, "../ui/src/lib/foco.ts")).href);

test("I106-6: Tab wraps at both ends of a menu, and enters it from outside", () => {
  assert.equal(foco.nextFocus(3, 0, false), 1);
  assert.equal(foco.nextFocus(3, 2, false), 0, "past the last stop comes the first");
  assert.equal(foco.nextFocus(3, 0, true), 2, "before the first comes the last");
  assert.equal(foco.nextFocus(3, -1, false), 0);
  assert.equal(foco.nextFocus(3, -1, true), 2);
  assert.equal(foco.nextFocus(1, 0, false), 0, "one stop keeps the focus");
  assert.equal(foco.nextFocus(0, -1, false), -1);
});

test("I106-6: only Tab is taken; a menu with nothing to focus still holds the key", () => {
  let prevented = 0;
  const e = (key: string) => ({ key, shiftKey: false, preventDefault: () => prevented++ });
  assert.equal(foco.keepFocusIn(null, e("Tab")), false);
  const box = { querySelectorAll: () => [] } as unknown as HTMLElement;
  (globalThis as { document?: unknown }).document ??= { activeElement: null };
  assert.equal(foco.keepFocusIn(box, e("Escape")), false);
  assert.equal(prevented, 0);
  assert.equal(foco.keepFocusIn(box, e("Tab")), true);
  assert.equal(prevented, 1);
});
