// PLA-I110-4: opening a part and a screen on the Mapa door. A part shows its groups of screens (by the start of their
// address), the parts it is reached from, its screens with no way in and the pieces its screens share; a screen shows
// its photo, address, files (and how many are its own), the screens that lead to it and those it leads to, what it
// shares, and «Pedir un cambio aquí» opens Pedir with the screen named.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import type { MapInput } from "../src/screen/map/store.js";
import type { MapaMap } from "../ui/src/lib/mapa-door.js";

const { SAMPLE_MAP, SAMPLE_MAP_LARGE } = await import("../src/screen/map/sample.js");
const D = await import("../ui/src/lib/mapa-door.js");
const corr = await import("../ui/src/lib/corriente.js");

const toMap = (m: MapInput, photos: MapaMap["photos"] = {}): MapaMap => ({
  status: "ok",
  framework: null,
  commit: null,
  home: m.home ?? null,
  error: null,
  readAt: "2026-01-02T03:04:05.000Z",
  parts: m.parts!.map((p) => ({ ...p, nameBy: "reader" as const, screens: m.screens!.filter((s) => s.part === p.key).length })),
  screens: m.screens!,
  links: m.links!,
  pieces: m.pieces!,
  photos,
});
const NOW = Date.parse("2026-01-03T03:04:05.000Z");
const small = toMap(SAMPLE_MAP, { "/producto/[id]": { url: "/api/projects/tienda/captures/x.png", takenAt: "2026-01-01T03:04:05.000Z" } });
const large = toMap(SAMPLE_MAP_LARGE);
const es = D.mapaDoorWords("es");

describe("a part opened", () => {
  test("its groups, by the start of their address", () => {
    const g = D.partGroups(large, "juegos", "es");
    assert.deepEqual(
      g.map((x) => [x.name, x.screens.length]),
      [
        ["Porras", 6],
        ["Adivina", 3],
        ["Las demás pantallas", 13],
      ],
    );
    assert.equal(g.reduce((n, x) => n + x.screens.length, 0), 22, "every screen in one group");
    assert.ok(g[2]!.screens.some((s) => s.route === "/reto/[token]"), "a screen outside the part's start goes with the rest");
    assert.deepEqual(
      D.partGroups(small, "cuenta", "es").map((x) => x.name),
      ["Sus pantallas"],
    );
  });

  test("where you arrive from, what has no way in, the pieces they share", () => {
    const v = D.partView(large, "juegos", "es")!;
    assert.equal(v.main?.route, "/juegos");
    assert.deepEqual(v.from, ["Perfil", "Inicio", "Estantes"]);
    assert.ok(v.outside.length > 0);
    assert.deepEqual(new Set(v.outside.map((s) => s.route)), new Set(D.sinCamino(large).filter((s) => s.part === "juegos").map((s) => s.route)));
    assert.deepEqual(v.pieces[0], { name: "El reloj en aro", file: "src/components/reloj.tsx", n: 15 });
    const p = D.partView(small, "producto", "es")!;
    assert.deepEqual(p.from, ["Buscar", "Inicio"]);
    assert.deepEqual(p.outside, []);
    assert.deepEqual(p.pieces.map((x) => [x.name, x.n]), [["Cabecera", 2]]);
    assert.equal(p.photos, 1);
    assert.equal(D.partView(small, "nada", "es"), null);
    assert.equal(es.comeFromLine(p.from), "Llegan desde Buscar y Inicio");
    assert.equal(es.photosLine(1, 2), "1 pantalla tiene foto; la otra todavía no");
    assert.equal(es.photosLine(2, 22), "2 pantallas tienen foto; las otras 20 todavía no");
  });
});

describe("a screen opened", () => {
  test("its photo, address, files, ways in and out, what it shares", () => {
    const v = D.screenView(small, "/producto/[id]", NOW, "es")!;
    assert.equal(v.name, "Ficha de producto");
    assert.equal(v.part.name, "Producto");
    assert.deepEqual(v.photo, { url: "/api/projects/tienda/captures/x.png", ago: "hace 2 días" });
    assert.deepEqual(v.screen.files, ["src/app/producto/[id]/page.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"]);
    assert.equal(v.own, 1, "only its page is its own");
    assert.equal(es.filesLine(3, 1), "3 archivos · 1 solo suyo");
    assert.deepEqual(v.from.map((s) => s.route), ["/", "/buscar"]);
    assert.deepEqual(v.to.map((s) => s.route), ["/producto/[id]/opiniones", "/cesta"]);
    assert.deepEqual(v.shares, [{ name: "Cabecera", others: 6 }]);
    assert.equal(es.shareLine("Cabecera", 6), "Cabecera, con 6 pantallas más");
    const entrar = D.screenView(small, "/entrar", NOW, "es")!;
    assert.equal(entrar.photo, null);
    assert.deepEqual([entrar.from, entrar.to, entrar.shares], [[], [], []]);
    assert.equal(D.screenView(small, "/nada", NOW, "es"), null);
  });

  test("names from addresses", () => {
    assert.equal(D.screenName("/", "es"), "Inicio");
    assert.equal(D.screenName("/cuenta/pedidos", "es"), "Pedidos");
    assert.equal(D.screenName("/producto/[id]/opiniones", "es"), "Opiniones");
    assert.equal(D.screenName("/juegos/adivina/diaria", "es"), "Diaria");
    assert.equal(D.screenName("/(tienda)/mis-cosas", "es"), "Mis cosas");
    assert.equal(D.screenName("/producto/[id]", "en"), "Producto page");
  });

  test("«Pedir un cambio aquí» opens Pedir with the screen named", () => {
    const text = D.pedirFromScreen("/producto/[id]", "es");
    assert.equal(text, "En la pantalla «Ficha de producto» (/producto/[id]): ");
    assert.equal(es.pedir, "Pedir un cambio aquí");
    // The address the door builds (corriente.tsx: hrefOf pedir with p and texto) is the one Pedir reads back.
    const href = corr.hrefOf({ view: "pedir", extra: { p: "tienda", texto: text } });
    const q = new URLSearchParams(href.slice(href.indexOf("?")));
    assert.equal(corr.atOf(href.slice(href.indexOf("?"))).view, "pedir");
    assert.equal(q.get("p"), "tienda");
    assert.equal(q.get("texto"), text);
    const page = readFileSync(path.resolve(import.meta.dirname, "../ui/src/pages/corriente.tsx"), "utf8");
    assert.match(page, /pedirHref=\{\(texto\) => hrefOf\(\{ view: "pedir", extra: \{ p: p\.slug, texto \} \}\)\}/);
    assert.match(page, /initialText=\{new URLSearchParams\(location\.search\)\.get\("texto"\)\}/);
  });

  test("the words, in Spanish and in English", () => {
    const en = D.mapaDoorWords("en");
    assert.equal(en.pedir, "Ask for a change here");
    assert.equal(es.backPart("Producto"), "Volver a Producto");
    assert.equal(es.partTitle(22, 3), "22 pantallas en 3 grupos");
    assert.deepEqual(D.namesUpTo(["a", "b", "c", "d", "e"], 3, "es"), ["a", "b", "c", "2 más"]);
    assert.equal(es.comeFromLine(D.namesUpTo(["a", "b", "c", "d", "e"], 3, "es")), "Llegan desde a, b, c y 2 más");
  });
});
