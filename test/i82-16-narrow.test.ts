// PLA-I82-16 (guided test 4): at about 430 px «Te toca» broke one word per line and a decision's card did not show. The
// page put a 320 px side column beside the main one at every width, leaving the main column a few pixels. Below 900 px
// the side column now goes under the main one, on Te toca and on a delivery's page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");

// The body of the first @media block whose rules name `selector`, with its max-width.
function mediaFor(selector: string): { max: number; body: string } | null {
  const re = /@media \(max-width: (\d+)px\) \{/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    const body = css.slice(start, i - 1);
    if (body.includes(selector)) return { max: Number(m[1]), body };
  }
  return null;
}

// The main column's width with the side beside it (the desktop rule): what the bug left at phone widths.
const besideWidth = (viewport: number) => viewport - 2 * 32 - 44 - 320;

test("PLA-I82-16: beside the side column the main one had no room at 390 and 430 px", () => {
  assert.ok(besideWidth(430) < 40);
  assert.ok(besideWidth(390) < 0);
});

test("PLA-I82-16: below 900 px Te toca and Entrega stack their side column under the main one", () => {
  const m = mediaFor(".cor-tetoca-side");
  assert.ok(m, "a narrow rule for Te toca");
  assert.ok(m.max >= 430 && m.max < 1100, `applies at phone widths (${m.max})`);
  assert.match(m.body, /\.cor-tetoca, \.cor-entrega \{[^}]*flex-direction: column/);
  assert.match(m.body, /\.cor-tetoca-side, \.cor-entrega-side \{[^}]*flex: none/);
  assert.match(m.body, /\.cor-tetoca h1 \{[^}]*overflow-wrap: anywhere/);
  // Nothing inside keeps a minimum wider than a 390 px phone's content box (390 - 2 * 16).
  for (const w of m.body.matchAll(/min-width: (\d+)px/g)) assert.ok(Number(w[1]) <= 358, `min-width ${w[1]}px`);
  assert.match(m.body, /\.cor-pend-shots \{[^}]*min-width: 0/, "the delivery's pictures no longer hold 220 px beside the text");
});
