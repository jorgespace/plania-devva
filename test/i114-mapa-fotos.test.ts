// PLA-I114: photos in the Mapa and asking with a photo. Pedir floats only on Panel and Todo (1), a screen's photo opens
// big (2), «Pedir un cambio aquí» opens Pedir with the screen's card (3), and the Mapa takes the missing photos (4).
// Server-rendered with fake data, and the pure parts without a browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/corriente.ts");
const flota = await load("components/corriente/pedir-flota.tsx");
// Every module loads before the first test: a load between two tests may outlive them, and the run ends without the rest.
const { SAMPLE_MAP } = await import("../src/screen/map/sample.js");
const D = await import("../ui/src/lib/mapa-door.js");
const A = await load("lib/pedir-aqui.ts");
const pedir = await load("components/corriente/pedir.tsx");
const h = React.createElement;
const html = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: ["/ceo?proyecto=filmia"] }, el)));
const pageSrc = readFileSync(new URL("../ui/src/pages/corriente.tsx", import.meta.url), "utf8");

const project = (over: Record<string, unknown> = {}): any => ({ slug: "filmia", title: "Filmia", paused: false, light: "ok", ...over });
const props = (over: Record<string, unknown> = {}) => ({
  p: project(),
  onAsk: async () => ({ ok: true }),
  onPictures: () => {},
  onResume: async () => {},
  pedidosTo: (s: string) => `/ceo?proyecto=${s}`,
  dudaTo: (s: string, id: string) => `/ceo?proyecto=${s}&ver=duda:${id}`,
  ...over,
});

test("I114-1: the floating Pedir button shows on Panel and Todo only", () => {
  assert.equal(lib.pedirFlotaShows("panel"), true);
  assert.equal(lib.pedirFlotaShows("todo"), true);
  for (const tab of ["mapa", "equipo", "maquinas", "marca", "camino", "ajustes", "hecho", "motores"]) assert.equal(lib.pedirFlotaShows(tab), false, tab);
  assert.equal(lib.pedirFlotaShows(null), false);
  // The page passes the tab's answer; without the button the panel still waits hidden, so it can be opened on purpose.
  const at = pageSrc.indexOf("<PedirFlota");
  assert.match(pageSrc.slice(at, at + 200), /fab=\{pedirFlotaShows\(at\.tab\)\}/);
  const off = html(h(flota.PedirFlota, props({ fab: false })));
  assert.ok(!/class="cor-flota( quiet)?"/.test(off) && !off.includes("data-pedir-flota="), "no button");
  assert.match(off, /class="cor-portal cor-flota-back[^"]*" hidden=""/);
  assert.match(html(h(flota.PedirFlota, props())), /<button type="button" class="cor-flota"/);
});

// ---- 2: a screen's photo, big
const NOW = Date.parse("2026-01-03T03:04:05.000Z");
const shot = (n: number) => ({ url: `/api/projects/tienda/captures/${n}.png`, takenAt: "2026-01-01T03:04:05.000Z" });
const mapOf = (photos: Record<string, { url: string; takenAt: string }>): any => ({
  status: "ok",
  framework: null,
  commit: null,
  home: SAMPLE_MAP.home ?? null,
  error: null,
  readAt: "2026-01-02T03:04:05.000Z",
  parts: SAMPLE_MAP.parts!.map((p: any) => ({ ...p, nameBy: "reader", screens: SAMPLE_MAP.screens!.filter((s: any) => s.part === p.key).length })),
  screens: SAMPLE_MAP.screens!,
  links: SAMPLE_MAP.links!,
  pieces: SAMPLE_MAP.pieces!,
  photos,
});

test("I114-2: the big view steps through the part's photographed screens, in the part's order, wrapping", () => {
  const map = mapOf({ "/cuenta": shot(1), "/cuenta/pedidos": shot(2), "/cesta": shot(3) });
  const t = D.photoTour(map, "/cuenta/pedidos", NOW, "es");
  assert.deepEqual(
    t.list.map((x: any) => x.route),
    ["/cuenta", "/cuenta/pedidos"],
    "only the part's own screens with a photo",
  );
  assert.equal(t.at, 1);
  assert.equal(t.list[0]!.url, "/api/projects/tienda/captures/1.png");
  assert.equal(D.tourStep(1, 2, 1), 0, "past the end wraps to the first");
  assert.equal(D.tourStep(0, 2, -1), 1, "before the first wraps to the last");
  assert.equal(D.tourStep(0, 0, 1), 0);
  // A screen with no photo opens nothing of its own: the tour starts at the part's first photo.
  assert.equal(D.photoTour(mapOf({ "/cuenta": shot(1) }), "/cuenta/pedidos", NOW, "es").at, 0);
  assert.deepEqual(D.photoTour(mapOf({}), "/nope", NOW, "es"), { list: [], at: 0 });
});

test("I114-2: the big view's words, and the screen panel's photo is a button that opens it", () => {
  const es = D.mapaDoorWords("es");
  assert.equal(es.grandePos(2, 6), "Pantalla 2 de 6");
  assert.equal(es.grandeOf("Mis listas"), "Foto de Mis listas, en grande");
  assert.equal(D.mapaDoorWords("en").verGrande, "View large");
  const src = readFileSync(new URL("../ui/src/components/corriente/mapa.tsx", import.meta.url), "utf8");
  // Mapa redesign: the photo in the screen drawer opens the big view over the map; Esc closes it first.
  assert.match(src, /<button type="button" className="mpn-photo" onClick=\{onGrande\}[^>]*data-control="foto-grande">/);
  assert.match(src, /onGrande=\{\(\) => setGrande\(drawer\.route\)\}/);
  assert.match(src, /e\.key === "Escape"[\s\S]{0,80}shut\(\)/);
  assert.match(src, /e\.key === "ArrowRight" \|\| e\.key === "ArrowLeft"/);
});

// ---- 3: «Pedir un cambio aquí» opens Pedir with the screen's card
const inicio = { route: "/", name: "Inicio", part: "Inicio", where: "La pantalla de inicio", photo: "/api/projects/filmia/captures/1.png" };

test("I114-3: the request names the screen in a closing line and stays within the limit", () => {
  assert.equal(A.pedirAquiText(inicio, "  El botón se ve pequeño  ", "es"), "El botón se ve pequeño\n\n— Pantalla «Inicio» (parte Inicio, dirección /).");
  assert.equal(A.pedirAquiText(null, "  Hola ", "es"), "Hola", "without a screen the words go as typed");
  const long = A.pedirAquiText(inicio, "x".repeat(5000), "es");
  assert.equal(long.length <= lib.ASK_MAX, true);
  assert.match(long, /— Pantalla «Inicio»/, "the screen's line is never cut");
  assert.equal(A.pedirAquiText(inicio, "hi", "en"), "hi\n\n— Screen «Inicio» (part Inicio, address /).");
  assert.equal(A.pedirAquiFileName({ ...inicio, name: "Ficha de película" }, "image/png", "es"), "pantalla-ficha-de-pelicula.png");
  assert.equal(A.pedirAquiFileName(inicio, "image/jpeg", "es"), "pantalla-inicio.jpg");
});

test("I114-3: Pedir shows the screen's card with its photo, part and address, an empty box and «Quitar»", () => {
  const out = html(h(pedir.Pedir, { projects: [project()], initial: "filmia", onAsk: async () => ({ ok: true }), onPictures: () => {}, pedidosTo: () => "/t", onResume: async () => {}, panel: true, aqui: inicio, onQuitar: () => {} }));
  assert.match(out, /data-pedir-aqui="\/"/);
  assert.match(out, /<img alt="" src="\/api\/projects\/filmia\/captures\/1\.png"\/>/);
  assert.match(out, /<b>Inicio<\/b><span>Parte Inicio · La pantalla de inicio<\/span><code>\/<\/code>/);
  assert.match(out, /La foto de esta pantalla va con el pedido\./);
  assert.match(out, /data-control="pedir-aqui-quitar"/);
  assert.match(out, /placeholder="¿Qué quieres cambiar en Inicio\?"/);
  assert.match(out, /<textarea id="pedir-texto"[^>]*><\/textarea>/, "the box starts empty");
  // No photo yet: said, and nothing to attach.
  assert.match(html(h(pedir.Pedir, { projects: [project()], initial: "filmia", onAsk: async () => ({ ok: true }), onPictures: () => {}, pedidosTo: () => "/t", onResume: async () => {}, panel: true, aqui: { ...inicio, photo: null } })), /Esta pantalla aún no tiene foto\./);
  // Without a screen, no card.
  assert.ok(!html(h(pedir.Pedir, { projects: [project()], initial: "filmia", onAsk: async () => ({ ok: true }), onPictures: () => {}, pedidosTo: () => "/t", onResume: async () => {}, panel: true })).includes("data-pedir-aqui"));
});

test("I114-3: the Mapa opens the project's floating Pedir on the left instead of the Pedir page", () => {
  const mapaSrc = readFileSync(new URL("../ui/src/components/corriente/mapa.tsx", import.meta.url), "utf8");
  assert.match(mapaSrc, /onClick=\{\(\) => onPedirAqui\(pedirAquiOf\(sv\)\)\} data-control="pedir-aqui"/);
  assert.match(pageSrc, /onPedirAqui=\{setAqui\}/);
  const at = pageSrc.indexOf("<PedirFlota");
  assert.match(pageSrc.slice(at, at + 300), /aqui=\{aqui\}\s+onAqui=\{setAqui\}/);
  const flotaSrc = readFileSync(new URL("../ui/src/components/corriente/pedir-flota.tsx", import.meta.url), "utf8");
  assert.match(flotaSrc, /cor-flota-back\$\{izq \? " izq" : ""\}/);
  const css = readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
  assert.match(css, /\.cor-flota-back\.izq \.cor-flota-panel \{ right: auto; left: 16px; \}/);
  // The request goes with the screen's line and photo, and the card is let go once it went.
  const pedirSrc = readFileSync(new URL("../ui/src/components/corriente/pedir.tsx", import.meta.url), "utf8");
  assert.match(pedirSrc, /text: pedirAquiText\(about, withAnswer\.text\)/);
  assert.match(pedirSrc, /const pictures = shot \? \[shot, \.\.\.sentFiles\] : sentFiles;/);
  assert.match(pedirSrc, /if \(about\) onSent\?\.\(\);/);
});
