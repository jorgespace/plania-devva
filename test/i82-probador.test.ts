// PLA-I82 (guided test 4): El Probador's photo pass at the capture level. A slow copy's retake waits longer and warms
// the pages first (PLA-I82-2). Fake browser, fake fetch, test DB only.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i82-probador-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const { makeDb } = await import("../src/db/client.js");
const { runCapture } = await import("../src/captures/run.js");
type Browser = import("../src/captures/chrome.js").Browser;
type Json = Record<string, any>;

let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
const actor = { agent: "t", session_id: "s-i82", machine: "ci" };
const BASE = "http://localhost:3997";

function png(h = 800): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(1440, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

// A pretend app that records what the pass asked of it.
type Seen = { gotos: [string, number | undefined][]; shots: boolean[]; scripts: string[] };
const fakeBrowser = (seen: Seen, opts: { land?: (url: string) => string } = {}) => async (): Promise<Browser> => {
  let at = `${BASE}/`;
  return {
    page: {
      async setViewport() {},
      async goto(url: string, ms?: number) {
        seen.gotos.push([url, ms]);
        at = opts.land ? opts.land(url) : url;
        return { status: 200, url: at };
      },
      async evaluate<T>(js: string): Promise<T> {
        seen.scripts.push(js);
        if (js === "location.href") return at as T;
        if (js === "location.pathname") return new URL(at).pathname as T;
        if (js.includes("a ? a.href")) return `${BASE}/panel/novias/n1` as T;
        if (js.includes("overlay")) return { overlay: "", body: "ok" } as T;
        if (js.includes("__planiaScroll")) return (js.includes("no-existe") ? "missing" : "ok") as T;
        throw new Error(`unexpected script ${js.slice(0, 40)}`);
      },
      async screenshot(full: boolean) {
        seen.shots.push(full);
        return png(full ? 2400 : 800);
      },
    },
    async close() {},
  } as unknown as Browser;
};
const exec = async () => ({ code: 0, stdout: "x\n", stderr: "" });
const newSeen = (): Seen => ({ gotos: [], shots: [], scripts: [] });

before(async () => {
  raw = await resetTestStore();
  ({ db } = makeDb());
  const repo = path.join(TMP, "repo");
  mkdirSync(repo, { recursive: true });
  const capture = { start_command: "npm run dev", port: 3997, ready_path: "/", pages: [{ key: "inicio", path: "/", label: "Inicio" }] };
  await raw.fix(async (u) => {
    const z = (await u.get("projects", { slug: "zigzag" }))!;
    await u.update("projects", { slug: "zigzag" }, { settings: { ...((z.settings as object) ?? {}), capture } });
  });
});
after(async () => {
  rmSync(TMP, { recursive: true, force: true });
});

describe("PLA-I82-2: a retake on a slow copy", () => {
  test("warm asks each page once before Chrome; nav_ms reaches every page load", async () => {
    const fetched: [string, Json][] = [];
    const fetch = (async (url: string, init: Json) => (fetched.push([url, init]), new Response("ok", { status: 200 }))) as unknown as typeof globalThis.fetch;
    const seen = newSeen();
    const views = [{ key: "lista", label: "Lista", path: "/panel" }];
    const sum = await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, views, side: "despues", actor, viewports: ["desktop"], nav_ms: 90_000, warm: true }, { exec, fetch, launch: fakeBrowser(seen) });
    assert.equal(sum.ok, 1);
    assert.deepEqual(fetched.map(([u]) => u), [`${BASE}/`, `${BASE}/panel`], "the ready check, then the warm-up of the view");
    assert.deepEqual(seen.gotos, [[`${BASE}/panel`, 90_000]]);
  });

  test("without nav_ms the usual wait stays and nothing is warmed", async () => {
    const fetched: string[] = [];
    const fetch = (async (url: string) => (fetched.push(url), new Response("ok", { status: 200 }))) as unknown as typeof globalThis.fetch;
    const seen = newSeen();
    await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, views: [{ key: "lista", label: "Lista", path: "/panel" }], side: "despues", actor, viewports: ["desktop"] }, { exec, fetch, launch: fakeBrowser(seen) });
    assert.deepEqual(fetched, [`${BASE}/`]);
    assert.deepEqual(seen.gotos, [[`${BASE}/panel`, undefined]]);
  });
});

describe("PLA-I82-3: a view with follow lands anywhere under its path", () => {
  test("the rule: follow (path or selector) is under the path; an exact path without follow stays exact", async () => {
    const { landingOf, landsOn } = await import("../src/captures/settings.js");
    assert.equal(landingOf({ path: "/panel/novias/", follow: "a.ficha" }), "/panel/novias/**");
    assert.equal(landingOf({ path: "/panel", follow: "a.ficha", url: "/panel/novias/" }), "/panel/novias/**", "a plain url beside a follow is a prefix");
    assert.equal(landingOf({ path: "/panel", follow: "a.ficha", url: "/panel/novias/:id" }), "/panel/novias/:id", "a pattern keeps its own rule");
    assert.equal(landingOf({ path: "/panel", follow: "/panel/novias/" }), "/panel/novias/*");
    assert.equal(landingOf({ path: "/panel/novias/" }), "/panel/novias/");
    assert.ok(landsOn("/panel/novias/**", "http://x/panel/novias/abc-123"));
    assert.ok(landsOn("/panel/novias/**", "http://x/panel/novias/"));
    assert.ok(landsOn("/panel/novias/**", "http://x/panel/novias/abc/pagos"));
    assert.ok(!landsOn("/panel/novias/**", "http://x/panel/noviasx"));
    assert.ok(!landsOn("/panel/novias/**", "http://x/panel"));
    assert.ok(!landsOn("/panel/novias/", "http://x/panel/novias/abc-123"), "no follow: exact");
  });

  test("a selector follow from a list into a record is the right photo; the same landing without follow is wrong", async () => {
    const fetch = (async () => new Response("ok", { status: 200 })) as unknown as typeof globalThis.fetch;
    const withFollow = await runCapture(
      db,
      { project: "zigzag", checkout: TMP, base_url: BASE, views: [{ key: "ficha", label: "Ficha", path: "/panel/novias/", follow: "table a", url: "/panel/novias/" }], side: "despues", actor, viewports: ["desktop"] },
      { exec, fetch, launch: fakeBrowser(newSeen()) },
    );
    assert.equal(withFollow.ok, 1, JSON.stringify(withFollow.stills));
    const noFollow = await runCapture(
      db,
      { project: "zigzag", checkout: TMP, base_url: BASE, views: [{ key: "lista", label: "Lista", path: "/panel/novias/" }], side: "despues", actor, viewports: ["desktop"] },
      { exec, fetch, launch: fakeBrowser(newSeen(), { land: () => `${BASE}/panel/novias/n1` }) },
    );
    assert.equal(noFollow.ok, 0);
    assert.equal(noFollow.stills[0]!.wrong, true);
  });
});

describe("PLA-I82-4: whole-page photos and a part to scroll to", () => {
  const fetch = (async () => new Response("ok", { status: 200 })) as unknown as typeof globalThis.fetch;
  test("a muestra view is photographed whole and carries its scroll; a scroll selector is checked like the others", async () => {
    const { viewsOf } = await import("../src/captures/probador.js");
    const { muestraSchema, muestraSelectorIssue } = await import("../src/captures/muestra.js");
    const m = muestraSchema.parse({ frase: "f", vistas: [{ key: "ficha", label: "Ficha", path: "/panel", scroll: "#pagos" }], pasos: ["a", "b", "c"] });
    assert.deepEqual(viewsOf(m), [{ key: "ficha", label: "Ficha", path: "/panel", full_page: true, scroll: "#pagos" }]);
    const bad = muestraSchema.parse({ frase: "f", vistas: [{ key: "ficha", label: "Ficha", path: "/panel", scroll: 'div:has-text("Pagos")' }], pasos: ["a", "b", "c"] });
    assert.equal(muestraSelectorIssue(bad)?.field, "muestra.vistas.0.scroll");
  });

  test("the photo is the whole page, after scrolling to the named part; a missing part is the reason", async () => {
    const seen = newSeen();
    const ok = await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, views: [{ key: "ficha", label: "Ficha", path: "/panel", full_page: true, scroll: "section.pagos" }], side: "despues", actor, viewports: ["desktop"] }, { exec, fetch, launch: fakeBrowser(seen) });
    assert.equal(ok.ok, 1);
    assert.deepEqual(seen.shots, [true]);
    assert.ok(seen.scripts.some((s) => s.includes("__planiaScroll") && s.includes("section.pagos")));
    const missing = await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, views: [{ key: "ficha", label: "Ficha", path: "/panel", scroll: "#no-existe" }], side: "despues", actor, viewports: ["desktop"] }, { exec, fetch, launch: fakeBrowser(newSeen()) });
    assert.equal(missing.ok, 0);
    assert.match(missing.stills[0]!.error!, /no está #no-existe/);
  });

  test("a #anchor in the path is scrolled to, not navigated to; a hash route is kept", async () => {
    const { splitAnchor } = await import("../src/captures/run.js");
    assert.deepEqual(splitAnchor("/panel/x#pagos"), ["/panel/x", "pagos"]);
    assert.deepEqual(splitAnchor("/#/panel"), ["/#/panel", null]);
    assert.deepEqual(splitAnchor("/panel"), ["/panel", null]);
    const seen = newSeen();
    const sum = await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, views: [{ key: "ficha", label: "Ficha", path: "/panel#pagos" }], side: "despues", actor, viewports: ["desktop"] }, { exec, fetch, launch: fakeBrowser(seen) });
    assert.equal(sum.ok, 1, JSON.stringify(sum.stills));
    assert.deepEqual(seen.gotos.map(([u]) => u), [`${BASE}/panel`]);
    assert.ok(seen.scripts.some((s) => s.includes("__planiaScroll") && s.includes('"#pagos"')));
  });
});
