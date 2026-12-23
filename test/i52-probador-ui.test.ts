// PLA-I52-4: El Probador on the floor, rendered with react-dom/server and fake data (no browser, no database; fake
// names only). The strip in Ahora's card, the viewer in the «Al frente» layer, and the pure helpers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { nextMove } from "../src/api/company-move.js";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;



const pb = await load("lib/probador.ts");

type Json = Record<string, any>;
const h = React.createElement;
const TZ = "America/Mexico_City";

const member = (role: string, patch: Json = {}): Json => ({ agent: `${role}-demo`, role, template: role, state: "idle", now: null, last: null, produced: null, waiting: null, queue: [], next_start: null, ...patch });
const PR = "https://github.com/example/demo/pull/7";



const still = (id: string, w = 1280, hgt = 800) => ({ id, image_url: `/api/projects/demo/captures/${id}.png`, width: w, height: hgt, taken_at: "2026-11-15T09:00:00Z" });
const side = (s: Json | null, patch: Json = {}) => ({ still: s, error: null, missing: false, ...patch });

test("PLA-I109-3 helpers: the card's photo is the builder's, and «Si aceptas»", () => {
  const foto = (viewport: string, current: boolean, id: string) => ({ id, key: "lista", label: "Lista", path: "/panel", viewport, image_url: `/api/projects/zigzag/captures/${id}.png`, width: 1440, height: 2400, part: { x: 0, y: 1600, w: 1440, h: 300 }, commit: "c0ffee1", dirty: false, taken_at: "2026-12-14T10:00:00Z", current });
  assert.equal(pb.shotOf({ mira: [foto("phone", true, "p"), foto("desktop", false, "old"), foto("desktop", true, "new")] }).id, "new", "the current desktop photo first");
  assert.equal(pb.shotOf({ mira: [foto("phone", true, "p"), foto("desktop", false, "old")] }).id, "old", "else any desktop photo");
  assert.equal(pb.shotOf({ mira: [foto("phone", true, "p")] }), null, "a phone photo alone is not the card's thumbnail");
  assert.equal(pb.hasShots({ mira: [] }), false);
  assert.equal(pb.hasShots(null), false);
  assert.match(pb.siAceptas(null, "MIA-28")[0], /^Pasa a tu copia de prueba; lo publicado no cambia\. A producción solo llega cuando tú lances\./);
  assert.equal(pb.siAceptas(null, "MIA-28")[1], "Si no: MIA-28 espera a esta.");
  assert.equal(pb.frameOf, undefined, "no before-and-after frames any more");
  // The delivery card no longer draws a before and after, a retake or a blind sample: it shows the builder's photos of
  // the change (test/i109-1-fotos-entrega.test.ts).
  const entrega = readFileSync(new URL("../ui/src/components/corriente/entrega.tsx", import.meta.url), "utf8");
  assert.match(entrega, /<FotosCambio fotos=\{fotos\} pins=\{pinsHere\} onPin=\{pinning \? addPin : undefined\} \/>/);
  assert.doesNotMatch(entrega, /data-photo-fail|tomar-aqui|isBlind|data-muestra-quieta|Frame/);
});
