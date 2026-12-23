// PLA-383: the Mapa kept micasa's loading screen (/wallets) and its 404 (/admin, answered 200 under its own title) as
// good photos. Here: a page that says it is loading is waited for, a map photo still loading at the limit fails with
// its reason, progress bars are content, and Next's not-found marker fails the photo. Fake browser and DOM.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import vm from "node:vm";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { LOADING_SCRIPT, untilLoaded } = await import("../src/captures/loading.js");
const { notFoundOf, PAGE_HEADS_SCRIPT } = await import("../src/captures/not-found.js");
const { shoot } = await import("../src/captures/run.js");
const { viewOf } = await import("../src/screen/map/fotos.js");
type Page = Parameters<typeof shoot>[0];

type El = { sel: string; label?: string; text?: string; top?: number; hidden?: boolean };
type Moving = { pseudo?: (string | null)[]; state?: string; active?: boolean };
/** Runs a browser-side script on a pretend page of these elements and React comments. */
const inPage = (script: string, els: El[], comments: string[] = [], title = "MiCasa", moving: Moving = {}) => {
  const all = els.map((e) => ({
    ...e,
    content: "not-found",
    innerText: e.text ?? "",
    textContent: e.text ?? "",
    getAttribute: (n: string) => (n === "aria-label" ? (e.label ?? null) : null),
    getBoundingClientRect: () => ({ width: 100, height: 40, top: e.top ?? 0, bottom: (e.top ?? 0) + 40, left: 0, right: 100 }),
    checkVisibility: () => !e.hidden,
  }));
  let i = -1;
  const walker = { nextNode: () => ++i < comments.length, get currentNode() { return { data: comments[i] }; } };
  const pick = (sel: string) => all.filter((e) => sel.split(", ").includes(e.sel));
  const getAnimations = () => (moving.pseudo ?? []).map((pseudoElement) => ({ playState: moving.state ?? "running", effect: { pseudoElement } }));
  const document = { title, body: {}, getAnimations, activeViewTransition: moving.active ? {} : null, querySelectorAll: pick, querySelector: (s: string) => pick(s)[0] ?? null, createTreeWalker: () => walker };
  return vm.runInNewContext(script, { document, NodeFilter: { SHOW_COMMENT: 128 }, innerHeight: 900, innerWidth: 1440 });
};
const loading = (els: El[], comments?: string[]) => inPage(LOADING_SCRIPT, els, comments);

describe("PLA-383: what counts as loading", () => {
  test("aria-busy, a status that says so, and a waiting Suspense boundary", () => {
    assert.equal(loading([{ sel: '[aria-busy="true"]', label: "Cargando billeteras" }]), true);
    assert.equal(loading([{ sel: '[role="status"]', label: "Cargando MiCasa" }]), true);
    assert.equal(loading([{ sel: '[role="status"]', text: "Loading…" }]), true);
    assert.equal(loading([], ["$?"]), true);
    assert.equal(loading([], ["$~"]), true);
  });
  test("not a progress bar, another status, a settled boundary, or what is hidden or off screen", () => {
    assert.equal(loading([{ sel: '[role="progressbar"]', label: "3 de 6 cuotas" }]), false);
    assert.equal(loading([{ sel: '[role="status"]', text: "2 fotos nuevas" }]), false);
    assert.equal(loading([], ["$", "/$", "$!"]), false);
    assert.equal(loading([{ sel: '[aria-busy="true"]', hidden: true }]), false);
    assert.equal(loading([{ sel: '[aria-busy="true"]', top: 2000 }]), false);
  });
});

describe("PLA-384: a fade between screens", () => {
  const fading = (m: Moving) => inPage(LOADING_SCRIPT, [], [], "MiCasa", m);
  test("a view transition still paints the screen the page removed, so it is loading", () => {
    assert.equal(fading({ active: true }), true, "before its animations start");
    assert.equal(fading({ pseudo: ["::view-transition-old(splash)"] }), true);
  });
  test("a finished one, and the page's own animations, are not", () => {
    assert.equal(fading({ pseudo: ["::view-transition-old(splash)"], state: "finished" }), false);
    assert.equal(fading({ pseudo: [null, "::before"] }), false);
  });
});

describe("PLA-383: the wait", () => {
  const reads = (...xs: (boolean | Error)[]) => {
    let n = 0;
    const f = async () => {
      const x = xs[Math.min(n++, xs.length - 1)]!;
      if (x instanceof Error) throw x;
      return x;
    };
    return { f, n: () => n };
  };
  test("a page that is not loading is read once", async () => {
    const r = reads(false);
    assert.equal(await untilLoaded(r.f, 500, 1), true);
    assert.equal(r.n(), 1);
  });
  test("a splash that gives way to a skeleton: both are waited for", async () => {
    const r = reads(true, false, true, false);
    assert.equal(await untilLoaded(r.f, 2_000, 1), true);
    assert.equal(r.n(), 7, "four quiet reads in a row after the last loading one");
  });
  test("still loading at the limit is false; a read that fails is not loading", async () => {
    assert.equal(await untilLoaded(reads(true).f, 20, 1), false);
    assert.equal(await untilLoaded(reads(new Error("mid-navigation")).f, 20, 1), true);
  });
});

test("PLA-383: Next's marker is the not-found page, under any title and with no heading", () => {
  const heads = inPage(PAGE_HEADS_SCRIPT, [{ sel: 'meta[name="next-error"][content="not-found"]' }], [], "MiCasa | Admin");
  assert.equal(heads.next404, true);
  assert.equal(notFoundOf(heads), "404");
  assert.equal(notFoundOf(inPage(PAGE_HEADS_SCRIPT, [{ sel: "h1", text: "Billeteras" }])), null);
});

describe("PLA-383: the photo", () => {
  const BASE = "http://localhost:3999";
  /** A page that is loading for its first `busy` reads; its links show only once it is loaded. */
  const app = (busy: number, next404 = false) => {
    let left = busy;
    let at = BASE;
    const shotWhile: boolean[] = [];
    const page = {
      goto: async (url: string) => ((at = url), { status: 200, url }),
      evaluate: async (js: string) => {
        if (js.includes("__planiaLoading")) return left > 0 && left-- > 0;
        if (js.includes("__planiaHeads")) return { title: "MiCasa | Admin", heads: "", next404 };
        if (js === "location.href") return at;
        if (js.includes("a[href]")) return left > 0 ? [] : ["/wallets/7"];
        return { overlay: "", body: "ok" };
      },
      screenshot: async () => (shotWhile.push(left > 0), Buffer.from("png")),
    } as unknown as Page;
    return { page, shotWhile };
  };
  const settings = { pages: [] } as never;

  test("taken once the page stopped loading, with the links it has then", async () => {
    const a = app(2);
    const r = await shoot(a.page, BASE, viewOf("/wallets", "/wallets"), settings, 5_000);
    assert.deepEqual(a.shotWhile, [false]);
    assert.deepEqual(r.links, ["/wallets/7"]);
  });
  test("a map photo still loading at the limit fails with its reason; another pass keeps its photo", async () => {
    const a = app(Infinity);
    await assert.rejects(shoot(a.page, BASE, viewOf("/wallets", "/wallets"), settings, 20), /\/wallets seguía cargando cuando tocaba tomar la foto/);
    assert.deepEqual(a.shotWhile, []);
    const b = app(Infinity);
    await shoot(b.page, BASE, { key: "w", label: "Billeteras", path: "/wallets" }, settings, 20);
    assert.deepEqual(b.shotWhile, [true]);
  });
  test("a 200 that Next marked not-found is a failed photo", async () => {
    await assert.rejects(shoot(app(0, true).page, BASE, viewOf("/admin", "/admin"), settings, 20), /\/admin muestra la página de «no encontrada» \(404\)/);
  });
});
