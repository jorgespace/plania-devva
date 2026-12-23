// Mapa redesign (the canvas «Todo, Mapa y Marca»): the map takes the whole screen and a part or a screen opens in a
// floating drawer. The rules behind it, without a browser: the chips on top, which drawer shows (the address wins),
// what stands out on the map, the photo pass's strips, the phone's split, a part's photo, and the words.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MapInput } from "../src/screen/map/store.js";
import type { MapaMap } from "../ui/src/lib/mapa-door.js";
import type { MapaFotos } from "../ui/src/lib/mapa.js";

const { SAMPLE_MAP, SAMPLE_MAP_LARGE } = await import("../src/screen/map/sample.js");
const V = await import("../ui/src/lib/mapa-vista.js");
const D = await import("../ui/src/lib/mapa-door.js");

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
const small = toMap(SAMPLE_MAP);
const large = toMap(SAMPLE_MAP_LARGE);
const photo = (url: string, takenAt = "2026-01-02T00:00:00.000Z") => ({ url, takenAt });
const fotos = (over: Partial<MapaFotos>): MapaFotos => ({
  state: "done",
  asked: 4,
  total: 4,
  taken: 4,
  failed: 0,
  needExample: [],
  failedRoutes: [],
  error: null,
  startedAt: "2026-01-02T00:00:00.000Z",
  endedAt: "2026-01-02T00:02:00.000Z",
  ...over,
} as MapaFotos);

test("the chips count screens, parts, the ones with no way in, and photos out of those that can have one", () => {
  const [a, b, c] = small.screens;
  const map: MapaMap = { ...small, photos: { [a!.route]: photo("/a.png") }, redirects: { [b!.route]: c!.route } };
  const chips = V.mapaChips(map);
  assert.equal(chips.screens, small.screens.length);
  assert.equal(chips.parts, small.parts.length);
  assert.equal(chips.sin, D.sinCamino(map).length);
  assert.equal(chips.withPhoto, 1);
  // A screen that only leads elsewhere cannot have its own photo, and is not asked for.
  assert.equal(chips.photographable, small.screens.length - 1);
  assert.deepEqual(chips.missing, D.missingRoutes(map));
  assert.ok(!chips.missing.includes(a!.route) && !chips.missing.includes(b!.route));
  assert.equal(chips.missing.length, small.screens.length - 2);
});

test("the address wins over the screen's own drawer, and an unknown part or screen falls back to it", () => {
  const part = small.parts[0]!.key;
  const route = small.screens[0]!.route;
  assert.deepEqual(V.cajonOf(small, { kind: "parte", key: part }, { kind: "hecha" }), { kind: "parte", key: part });
  assert.deepEqual(V.cajonOf(small, { kind: "pantalla", route }, { kind: "sin" }), { kind: "pantalla", route });
  assert.deepEqual(V.cajonOf(small, { kind: "parte", key: "no-such-part" }, { kind: "leyenda" }), { kind: "leyenda" });
  assert.equal(V.cajonOf(small, { kind: "pantalla", route: "/no/such" }, null), null);
  assert.equal(V.cajonOf(small, null, null), null);
});

test("a chip opens its drawer and closes it when pressed again", () => {
  assert.deepEqual(V.toggleOwn(null, "hecha"), { kind: "hecha" });
  assert.equal(V.toggleOwn({ kind: "hecha" }, "hecha"), null);
  assert.deepEqual(V.toggleOwn({ kind: "hecha" }, "renombrar"), { kind: "renombrar" });
});

test("what stands out: a part and its neighbours, a screen's part and the parts around it, the parts with no way in", () => {
  assert.deepEqual(V.mapaFocus(large, null), { sel: null, keep: null, warn: new Set() });
  const key = D.homePart(large)!.key;
  const part = V.mapaFocus(large, { kind: "parte", key });
  assert.equal(part.sel, key);
  const linked = D.partLinks(large).flatMap((l) => (l.a === key ? [l.b] : l.b === key ? [l.a] : []));
  assert.deepEqual([...part.keep!].sort(), [...new Set([key, ...linked])].sort());

  const route = large.screens.find((s) => s.part === key)!.route;
  const screen = V.mapaFocus(large, { kind: "pantalla", route });
  assert.equal(screen.sel, key);
  assert.ok(screen.keep!.has(key));
  assert.deepEqual(V.mapaFocus(large, { kind: "pantalla", route: "/no/such" }).keep, null);

  const sin = V.mapaFocus(large, { kind: "sin" });
  assert.deepEqual([...sin.warn].sort(), [...new Set(D.sinCamino(large).map((s) => s.part))].sort());
  assert.equal(sin.sel, null);

  // Renaming: the part whose field has focus; nothing fades.
  assert.deepEqual(V.mapaFocus(large, { kind: "renombrar" }, key), { sel: key, keep: null, warn: new Set() });
  assert.deepEqual(V.mapaFocus(large, { kind: "hecha" }).keep, null);
  assert.deepEqual(V.mapaFocus(large, { kind: "leyenda" }).keep, null);
});

test("the photo pass's strips: blue while taking, red when it failed, green for what came out, amber for no address", () => {
  assert.deepEqual(V.fotosNews(null, "es"), []);
  const taking = V.fotosNews(fotos({ state: "taking", taken: 0 }), "es");
  assert.deepEqual(taking.map((n) => n.tone), ["blue"]);
  assert.match(taking[0]!.text, /4/);
  const failed = V.fotosNews(fotos({ state: "failed", error: "la copia de prueba no arrancó" }), "es");
  assert.deepEqual(failed.map((n) => n.tone), ["red"]);
  assert.match(failed[0]!.text, /no arrancó/);
  assert.deepEqual(V.fotosNews(fotos({ taken: 3, failed: 1 }), "es").map((n) => n.tone), ["green"]);
  // Every photo failed: the summary turns red.
  assert.deepEqual(V.fotosNews(fotos({ taken: 0, failed: 4 }), "es").map((n) => n.tone), ["red"]);
  const amber = V.fotosNews(fotos({ taken: 3, failed: 1, needExample: ["/a/[id]"], datosPedidos: true }), "es");
  assert.deepEqual(amber.map((n) => n.tone), ["green", "amber"]);
  assert.ok(amber[1]!.text.endsWith(D.mapaDoorWords("es").datosPedidos));
  // Only screens with no address: no green line about zero photos.
  assert.deepEqual(V.fotosNews(fotos({ total: 0, taken: 0, needExample: ["/a/[id]"] }), "es").map((n) => n.tone), ["amber"]);
});

test("a pass's strips are told once: their key changes with the pass and its state", () => {
  assert.equal(V.newsKey(null), null);
  const a = V.newsKey(fotos({ state: "taking" }));
  assert.notEqual(a, V.newsKey(fotos({ state: "done" })));
  assert.notEqual(a, V.newsKey(fotos({ state: "taking", startedAt: "2026-01-03T00:00:00.000Z" })));
  assert.equal(a, V.newsKey(fotos({ state: "taking", taken: 2 })));
});

test("on a phone the map keeps the home page and the ring; the rest go in lists by place, biggest first", () => {
  for (const map of [small, large]) {
    const { ring, lists } = V.phoneSplit(map);
    const inRing = new Set([D.homePart(map)?.key, ...D.barParts(map).map((p) => p.key)].filter(Boolean));
    assert.deepEqual(new Set(ring.parts.map((p) => p.key)), inRing);
    assert.ok(ring.screens.every((s) => inRing.has(s.part)));
    const routes = new Set(ring.screens.map((s) => s.route));
    assert.ok(ring.links.every((l) => routes.has(l.from) && routes.has(l.to)));
    const listed = lists.flatMap((l) => l.parts);
    assert.equal(listed.length + ring.parts.length, map.parts.length);
    for (const l of lists) {
      assert.ok(["abre", "fuera", "pocos"].includes(l.place));
      assert.ok(l.parts.length > 0 && l.parts.every((p) => p.place === l.place));
      assert.ok(l.parts.every((p, i) => i === 0 || l.parts[i - 1]!.screens >= p.screens));
    }
  }
});

test("a part's photo: its main screen's, else the newest of its screens, else none", () => {
  const key = large.parts.find((p) => large.screens.filter((s) => s.part === p.key).length >= 2)!.key;
  const [one, two] = large.screens.filter((s) => s.part === key);
  assert.equal(V.partPhoto(large, key, one!.route), null);
  const map: MapaMap = { ...large, photos: { [one!.route]: photo("/old.png", "2026-01-01T00:00:00.000Z"), [two!.route]: photo("/new.png", "2026-01-05T00:00:00.000Z") } };
  assert.equal(V.partPhoto(map, key, one!.route), "/old.png");
  assert.equal(V.partPhoto(map, key, null), "/new.png");
  assert.equal(V.partPhoto(map, key, "/no/such"), "/new.png");
});

test("the words: the same keys in Spanish and English, plurals, and nothing the owner should not read", () => {
  const es = V.mapaVistaWords("es");
  const en = V.mapaVistaWords("en");
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  assert.equal(es.screensNoun(1), "pantalla");
  assert.equal(es.screensNoun(3), "pantallas");
  assert.equal(es.partsNoun(1), "parte");
  assert.equal(en.partsNoun(2), "parts");
  const text = JSON.stringify(Object.values(es).map((v) => (typeof v === "function" ? String(v.length ? (v as (...a: unknown[]) => unknown)(2, "x", 2) : (v as () => unknown)()) : v)));
  assert.doesNotMatch(text, /sandbox|PLA-|ticket/i);
});
