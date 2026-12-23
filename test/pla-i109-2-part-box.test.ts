// PLA-I109-2 check 6: a look still of a page whose part sits below the first screen stores the part's box, and the
// box is where the part is in the whole-page image: CSS pixels from the document's top, measured after the scroll.
// No browser: the page is a fake whose measuring script runs against a stubbed DOM.
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { partScript, shoot } = await import("../src/captures/run.js");

type Box = { left: number; top: number; width: number; height: number };
// A page scrolled to scrollY, with elements by selector and by id; boxes are relative to the viewport, as the DOM gives them.
function dom(scrollY: number, bySelector: Record<string, Box>, byId: Record<string, Box> = {}) {
  const el = (b: Box | undefined) => (b ? { getBoundingClientRect: () => b } : null);
  return {
    document: { querySelector: (s: string) => el(bySelector[s]), getElementById: (id: string) => el(byId[id]), getElementsByName: () => [] },
    window: { scrollX: 0, scrollY },
    decodeURIComponent,
  };
}
// The box is copied out of the VM's realm, so deepEqual compares values, not prototypes.
const run = (js: string, ctx: ReturnType<typeof dom>) => JSON.parse(JSON.stringify(vm.runInNewContext(js, ctx) ?? null));

test("the part's box is measured from the document's top, not the screen's", () => {
  // The part sits 120 px below the top of a screen scrolled 2,400 px down: 2,520 px into the whole page.
  const ctx = dom(2400, { "#quinielas": { left: 24, top: 120, width: 1392, height: 360 } });
  assert.deepEqual(run(partScript("#quinielas", false), ctx), { x: 24, y: 2520, w: 1392, h: 360 });
  // A #anchor in the path names the part by id (or name), as the scroll finds it.
  const byId = dom(900, {}, { "grupo final": { left: 0, top: -40, width: 390, height: 200 } });
  assert.deepEqual(run(partScript("#grupo%20final", true), byId), { x: 0, y: 860, w: 390, h: 200 });
  assert.equal(run(partScript(".nada", false), ctx), null, "a part the page does not have measures nothing");
  assert.equal(run(partScript("a[", false), ctx), null, "a selector the browser refuses measures nothing");
});

test("a look's shot carries the box of a part below the first screen, inside the whole-page image", async () => {
  const PAGE_H = 3200;
  const scripts: string[] = [];
  const page = {
    async setViewport() {},
    async goto(url: string) {
      return { status: 200, url };
    },
    async evaluate<T>(js: string): Promise<T> {
      scripts.push(js);
      // After the scroll the screen sits at 2,400 px; the part is 120 px below its top.
      if (js.includes("__planiaPart")) return run(js, dom(2400, { "[data-quinielas]": { left: 24, top: 120, width: 1392, height: 360 } })) as T;
      if (js === "location.href") return "http://localhost:3999/extras/quinielas" as T;
      return null as T;
    },
    async screenshot() {
      return Buffer.from("png");
    },
  };
  const out = await shoot(page as never, "http://localhost:3999", { key: "quinielas", label: "Quinielas", path: "/extras/quinielas", scroll: "[data-quinielas]" } as never, {} as never);
  assert.deepEqual(out.part, { x: 24, y: 2520, w: 1392, h: 360 });
  assert.ok(out.part!.y > 900, "below the first screen of a 1440×900 desktop");
  assert.ok(out.part!.y + out.part!.h <= PAGE_H, "inside the whole-page image");
  assert.ok(scripts.findIndex((s) => s.includes("__planiaPart")) > scripts.findIndex((s) => s.includes("[data-quinielas]")), "measured after the scroll");
});

test("a shot with no part named, or a box the page cannot give, stores no box", async () => {
  const page = (part: unknown) => ({
    async goto(url: string) {
      return { status: 200, url };
    },
    async evaluate<T>(js: string): Promise<T> {
      if (js.includes("__planiaPart")) return part as T;
      if (js === "location.href") return "http://x.test/a" as T;
      return null as T;
    },
    async screenshot() {
      return Buffer.from("png");
    },
  });
  const view = (scroll?: string) => ({ key: "a", label: "A", path: "/a", ...(scroll ? { scroll } : {}) }) as never;
  assert.equal((await shoot(page({ x: 0, y: 10, w: 5, h: 5 }) as never, "http://x.test", view(), {} as never)).part, null, "no part named: none measured");
  assert.equal((await shoot(page({ x: 0, y: 10, w: 0, h: 5 }) as never, "http://x.test", view(".a"), {} as never)).part, null, "an empty box");
  assert.equal((await shoot(page({ x: "0", y: 10, w: 5, h: 5 }) as never, "http://x.test", view(".a"), {} as never)).part, null, "not numbers");
  assert.deepEqual((await shoot(page({ x: -3.4, y: 10.6, w: 5.2, h: 5 }) as never, "http://x.test", view(".a"), {} as never)).part, { x: 0, y: 11, w: 5, h: 5 }, "rounded, never off the page's left");
});
