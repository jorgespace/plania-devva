// PLA-I110-3: the Mapa door drawn by the owner's rule. The layout (ui/src/lib/mapa-layout.ts) puts the home page at the
// centre, the menu bar's tabs on a ring in their order, each other part next to the tab that opens it most, outside and
// few-use parts in the corners, sizes by screen count, lines by links, and nothing overlapping, on the sample shop and
// on a larger app (11 parts, 65 screens) at the stage sizes of 1440x800 and 1280x720. The side card's facts, «Ver las
// sin camino», each screen's latest photo, and the door showing no change, step or initiative.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";
import type { MapInput } from "../src/screen/map/store.js";
import type { MapaMap } from "../ui/src/lib/mapa-door.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { saveMap, mapRead } = await import("../src/screen/map/store.js");
const { routePattern } = await import("../src/screen/map/photos.js");
const { SAMPLE_MAP, SAMPLE_MAP_LARGE } = await import("../src/screen/map/sample.js");
const L = await import("../ui/src/lib/mapa-layout.js");
const D = await import("../ui/src/lib/mapa-door.js");
const corr = await import("../ui/src/lib/corriente.js");

/** A map as the door reads it, from a sample saveMap takes. */
const toMap = (m: MapInput): MapaMap => ({
  status: "ok",
  framework: m.framework ?? null,
  commit: m.commit ?? null,
  home: m.home ?? null,
  error: null,
  readAt: "2026-01-02T03:04:05.000Z",
  parts: m.parts!.map((p) => ({ ...p, nameBy: "reader" as const, screens: m.screens!.filter((s) => s.part === p.key).length })),
  screens: m.screens!,
  links: m.links!,
  pieces: m.pieces!,
});
const es = D.mapaDoorWords("es");
const words = { screens: es.screens, homeSub: es.homeSub, ringTag: es.ringTag, fueraTag: es.fueraTag, pocosTag: es.pocosTag };
// The drawing's room at 1440x800 and 1280x720: the project body less the head and the side card (measured in the demo).
const SIZES = [
  { name: "1440x800", w: 1032, h: 579 },
  { name: "1280x720", w: 916, h: 499 },
];
const small = toMap(SAMPLE_MAP);
const large = toMap(SAMPLE_MAP_LARGE);

/** Where a node sits on the ring: its angle, measured from the left, clockwise over the top. */
const ringAngle = (n: { x: number; y: number }, ring: { cx: number; cy: number; rx: number; ry: number }) => {
  const a = Math.atan2(-(n.y - ring.cy) / ring.ry, (n.x - ring.cx) / ring.rx); // math angle, 0 at the right
  return (((Math.PI - a) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
};

function checkRule(map: MapaMap, w: number, h: number) {
  const lay = L.mapaLayout(map, { w, h, words });
  assert.deepEqual(L.mapaConflicts(lay), [], "names, parts, tags and lines never overlap");
  assert.equal(lay.nodes.length, map.parts.length, "every part is drawn");
  assert.ok(lay.ring, "the menu bar is a ring");
  const ring = lay.ring!;
  const at = new Map(lay.nodes.map((n) => [n.key, n]));
  // The home page at the centre of the ring.
  const home = lay.nodes.find((n) => n.home)!;
  assert.equal(home.key, D.homePart(map)!.key);
  assert.ok(Math.abs(home.x - ring.cx) < 1 && Math.abs(home.y - ring.cy) < 1, "home at the centre");
  // The tabs on the ring, in their menu order, clockwise from the left.
  const tabs = D.barParts(map).map((p) => at.get(p.key)!);
  for (const t of tabs) assert.ok(Math.abs(((t.x - ring.cx) / ring.rx) ** 2 + ((t.y - ring.cy) / ring.ry) ** 2 - 1) < 0.01, `${t.key} on the ring`);
  const angles = tabs.map((t) => ringAngle(t, ring));
  assert.deepEqual([...angles].sort((a, b) => a - b), angles, "tabs in menu order");
  // Each other part next to its tab: nearer to it than to any other tab.
  const anchors = L.anchors(map);
  for (const n of lay.nodes.filter((x) => x.place === "abre")) {
    const a = at.get(anchors.get(n.key)!)!;
    assert.equal(n.anchor, a.key);
    const dist = (m: { x: number; y: number }) => Math.hypot(m.x - n.x, m.y - n.y);
    for (const t of tabs) if (t !== a) assert.ok(dist(a) <= dist(t), `${n.key} nearer to ${a.key} than to ${t.key}`);
  }
  // Outside on the left, few-use on the right, in the corners.
  for (const n of lay.nodes.filter((x) => x.place === "fuera")) assert.ok(n.x < Math.min(...tabs.map((t) => t.x)), `${n.key} left of the ring`);
  for (const n of lay.nodes.filter((x) => x.place === "pocos")) assert.ok(n.x > Math.max(...tabs.map((t) => t.x)), `${n.key} right of the ring`);
  const corner = (k: string) => lay.nodes.find((x) => x.place === k);
  if (corner("fuera")) assert.ok(corner("fuera")!.y < h / 3, "the first outside part in the top corner");
  if (corner("pocos")) assert.ok(corner("pocos")!.y < h / 3, "the first few-use part in the top corner");
  // Size by screen count only.
  for (const a of lay.nodes) for (const b of lay.nodes) if (a.screens > b.screens) assert.ok(a.r >= b.r, `${a.key} at least as big as ${b.key}`);
  for (const a of lay.nodes) for (const b of lay.nodes) if (a.screens === b.screens) assert.equal(a.r, b.r);
  // The ring's label and the corners' labels.
  assert.deepEqual(lay.tags.map((t) => t.text).sort(), [es.fueraTag, es.pocosTag, es.ringTag].sort());
  return lay;
}

describe("the layout keeps the owner's rule", () => {
  for (const s of SIZES) {
    test(`the sample shop at ${s.name}`, () => {
      const lay = checkRule(small, s.w, s.h);
      assert.equal(lay.scale, 1);
      // Producto is opened from Buscar (one link from the bar's tabs; the home page's link does not count as a tab).
      assert.equal(L.anchors(small).get("producto"), "buscar");
    });
    test(`a larger app (11 parts, 65 screens) at ${s.name}`, () => {
      assert.equal(large.parts.length, 11);
      assert.equal(large.screens.length, 65);
      const lay = checkRule(large, s.w, s.h);
      assert.ok(lay.scale >= 0.6, "readable: circles not shrunk below 60%");
      // Juegos is opened from Perfil most (31 links), Leer juntos only from the home page.
      assert.equal(L.anchors(large).get("juegos"), "perfil");
      assert.equal(L.anchors(large).get("juntos"), "inicio");
      // Lines are the links between parts, thicker for more.
      const line = (a: string, b: string) => lay.lines.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))!;
      assert.equal(line("perfil", "juegos").n, 31);
      assert.ok(line("perfil", "juegos").width > line("inicio", "juntos").width);
      assert.equal(lay.lines.some((l) => l.a === l.b), false, "a part's own links are not drawn");
    });
  }

  test("a stage too small still lists every part", () => {
    const lay = L.mapaLayout(large, { w: 300, h: 220, words });
    assert.equal(lay.nodes.length, 11);
  });

  test("mapaConflicts sees an overlap", () => {
    const lay = L.mapaLayout(small, { w: 1032, h: 579, words });
    const [a, b] = lay.nodes;
    const moved = { ...lay, nodes: lay.nodes.map((n) => (n === b ? { ...n, x: a!.x, y: a!.y, label: a!.label } : n)) };
    assert.ok(L.mapaConflicts(moved).length > 0);
  });
});

describe("the side card", () => {
  test("the bar, the biggest part, the most repeated pieces", () => {
    const f = D.mapaFacts(large);
    assert.deepEqual(f.bar, ["Inicio", "Para ti", "Buscar y fichas", "Estantes", "Clubes", "Perfil"]);
    assert.equal(f.biggest?.part.name, "Juegos");
    assert.deepEqual(f.biggest?.from, ["Perfil", "Inicio", "Estantes"]);
    assert.equal(es.biggest("Juegos", 22, f.biggest!.from), "Juegos, 22 pantallas: se abre sobre todo desde Perfil, y también desde Inicio y Estantes");
    assert.deepEqual(f.pieces, [
      { name: "La hoja que sube desde abajo", n: 32 },
      { name: "La cabecera de página", n: 25 },
      // Mapa redesign: «Cómo está hecha» names three.
      { name: "El reloj en aro", n: 15 },
    ]);
    assert.equal(es.piece("La cabecera de página", 25), "La cabecera de página, en 25 pantallas");
  });

  test("«Ver las sin camino» lists exactly the screens no link or tab leads to", () => {
    // In the shop: links lead to Producto, its Opiniones, Cesta and Pedidos; the bar opens Inicio, Buscar, Cesta, Cuenta.
    assert.deepEqual(D.sinCamino(small).map((s) => s.route), ["/entrar", "/admin"]);
    const reached = new Set(large.links.filter((l) => l.from !== l.to).map((l) => l.to));
    const doors = new Set(["/", ...D.barParts(large).map((p) => D.mainScreen(large, p.key)!.route)]);
    const expected = large.screens.filter((s) => !reached.has(s.route) && !doors.has(s.route)).map((s) => s.route);
    assert.deepEqual(D.sinCamino(large).map((s) => s.route), expected);
    assert.ok(expected.includes("/entrar") && !expected.includes("/estantes") && !expected.includes("/juegos/bingo"));
    assert.equal(es.verSin(2), "Ver las 2 sin camino");
    assert.equal(es.sinCount(2), "2 pantallas");
  });

  test("a part's main screen is the one its tab opens", () => {
    assert.equal(D.mainScreen(large, "estantes")?.route, "/estantes");
    assert.equal(D.mainScreen(large, "juntos")?.route, "/juntos");
    assert.equal(D.mainScreen(small, "producto")?.route, "/producto/[id]");
  });

  test("the words, in Spanish and in English", () => {
    const en = D.mapaDoorWords("en");
    assert.equal(es.noPhoto, "sin foto todavía");
    assert.equal(es.ringTag, "La barra de la app");
    assert.equal(es.rename, "Renombrar partes");
    assert.equal(en.ringTag, "The app's menu bar");
    assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
  });
});

describe("the door shows how the app is built, nothing else", () => {
  test("no change, step or initiative is drawn on the door", () => {
    const src = readFileSync(path.resolve(import.meta.dirname, "../ui/src/components/corriente/mapa.tsx"), "utf8");
    // The only reads are the map's; the writes rename a part and (PLA-I114-4) take the screens' photos.
    assert.deepEqual([...new Set([...src.matchAll(/api\.(\w+)/g)].map((m) => m[1]!))].sort((a, b) => a.localeCompare(b)), ["mapa", "mapaFotos", "mapaLeer", "mapaRenombrar"]);
    for (const word of ["paso", "iniciativa", "entrega", "reach", "alcance", "task", "ticket"]) assert.equal(new RegExp(`\\b${word}\\b`, "i").test(src), false, `no ${word} on the door`);
  });

  test("a part and a screen keep their place in the address", () => {
    assert.deepEqual(corr.verOf("parte:producto"), { kind: "parte", key: "producto" });
    assert.deepEqual(corr.verOf("pantalla:/producto/[id]"), { kind: "pantalla", route: "/producto/[id]" });
    assert.equal(corr.tabOfVer({ kind: "parte", key: "producto" }), "mapa");
    const href = corr.linkTo({ slug: "tienda", tab: "mapa", ver: { kind: "pantalla", route: "/producto/[id]" } });
    const at = corr.atOf(href.slice(href.indexOf("?")));
    assert.equal(at.tab, "mapa");
    assert.deepEqual(at.ver, { kind: "pantalla", route: "/producto/[id]" });
    assert.equal(corr.atOf(corr.linkTo({ slug: "tienda", tab: "mapa", ver: null }).split("/ceo")[1]!).tab, "mapa");
  });
});

describe("each screen's latest photo", () => {
  let raw: TestDb;
  let handle: ReturnType<typeof makeDb>;
  let projectId: string;
  before(async () => {
    raw = await resetTestDb();
  });
  after(async () => {
    await handle?.close();
    await raw.end();
  });
  beforeEach(async () => {
    await handle?.close();
    await raw.end();
    raw = await resetTestDb();
    handle = makeDb();
    const { rows } = await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id");
    projectId = rows[0].id;
  });

  test("a route matches the paths of its pages", () => {
    assert.ok(routePattern("/producto/[id]").test("/producto/42"));
    assert.ok(!routePattern("/producto/[id]").test("/producto"));
    assert.ok(!routePattern("/producto/[id]").test("/producto/42/opiniones"));
    assert.ok(routePattern("/").test("/"));
    assert.ok(routePattern("/(tienda)/cesta").test("/cesta"));
    assert.ok(routePattern("/docs/[...slug]").test("/docs/a/b"));
    assert.ok(routePattern("/c/:id").test("/c/7"));
  });

  test("the newest good desktop still of the test copy, by route; none for the rest", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    const still = async (path: string, at: string, more: { viewport?: string; status?: string; side?: string | null; url?: string | null } = {}) =>
      (
        await raw.query(
          `insert into capture_stills (project_id, run_id, page_key, page_label, path, viewport, width, status, file, url, side, actor, taken_at)
           values ($1, gen_random_uuid(), $2, $2, $2, $3, 1440, $4, $5, $6, $7, '{"agent":"plania"}', $8) returning id`,
          [projectId, path, more.viewport ?? "desktop", more.status ?? "ok", more.status === "error" ? null : `${"a".repeat(64)}.png`, more.url ?? null, more.side ?? null, at],
        )
      ).rows[0].id as string;
    await still("/", "2026-01-01T00:00:00Z");
    const newer = await still("/?x=1", "2026-01-03T00:00:00Z");
    await still("/", "2026-01-04T00:00:00Z", { viewport: "phone" });
    await still("/", "2026-01-05T00:00:00Z", { status: "error" });
    await still("/", "2026-01-06T00:00:00Z", { side: "mira" });
    const product = await still("/p", "2026-01-02T00:00:00Z", { url: "http://localhost:3000/producto/42" });
    const r = (await mapRead(handle.db, "tienda"))!;
    assert.deepEqual(r.read?.photos, {
      "/": { url: `/api/projects/tienda/captures/${newer}.png`, takenAt: "2026-01-03T00:00:00.000Z" },
      "/producto/[id]": { url: `/api/projects/tienda/captures/${product}.png`, takenAt: "2026-01-02T00:00:00.000Z" },
    });
  });
});
