// Mapa redesign (canvas «Todo, Mapa y Marca», board Mapa): an app with no menu bar. Its parts used to crowd round the
// home page in the middle third of the stage, names over circles and lines through names. Now, for 5 to 20 parts, on
// the full stage and on the narrower one a drawer or the legend leaves: the home page at the centre of the free stage,
// the parts spread over it, no name over a circle, a name or a tag, each name on the outer side of its circle, no line
// off the stage, and a corner part's extra lines kept quiet. Checked without a browser.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MapaMap } from "../ui/src/lib/mapa-door.js";

const L = await import("../ui/src/lib/mapa-layout.js");
const D = await import("../ui/src/lib/mapa-door.js");

const es = D.mapaDoorWords("es");
const words = { screens: es.screens, homeSub: es.homeSub, ringTag: es.ringTag, fueraTag: es.fueraTag, pocosTag: es.pocosTag, sin: "sin camino" };
const NAMES = ["Catalogo", "Personas", "Contratos", "Resguardo", "Altas", "App", "Auditoria", "Conexiones", "Empresa", "Miembros", "Reportes", "Plantillas de contrato", "Sucursales", "Regiones", "Puestos", "Motivos de baja", "Importaciones", "Constancias", "Rotacion"];

/** A made-up app with no menu bar: a home page, `n - 3` parts opened from it, one that arrives from outside and links to
 *  nearly everything, one used by few; links drawn from a fixed seed, so every run sees the same app. */
function noBarApp(n: number): MapaMap {
  let seed = n * 7919;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const abre = NAMES.slice(0, n - 3).map((name, i) => ({ key: `p${i}`, name, screens: 1 + Math.floor(rnd() * 7) }));
  const parts: MapaMap["parts"] = [
    { key: "inicio", name: "Inicio", place: "inicio", menuOrder: null, nameBy: "reader", screens: 1 },
    ...abre.map((p) => ({ key: p.key, name: p.name, place: "abre" as const, menuOrder: null, nameBy: "reader" as const, screens: p.screens })),
    { key: "login", name: "Login", place: "fuera", menuOrder: null, nameBy: "reader", screens: 1 },
    { key: "admin", name: "Admin", place: "pocos", menuOrder: null, nameBy: "reader", screens: 4 },
  ];
  const screens: MapaMap["screens"] = parts.flatMap((p) =>
    Array.from({ length: p.screens }, (_, j) => {
      const route = p.key === "inicio" ? "/" : `/${p.key}${j ? `/s${j}` : ""}`;
      return { route, file: `src/app${route}/page.tsx`, part: p.key, files: [`src/app${route}/page.tsx`] };
    }),
  );
  const first = (k: string) => screens.find((s) => s.part === k)!.route;
  const links: MapaMap["links"] = [];
  for (const a of abre) for (const b of abre) if (a.key < b.key && rnd() < 0.18) links.push({ from: first(a.key), to: first(b.key) });
  for (const a of abre) if (rnd() < 0.8) links.push({ from: "/login", to: first(a.key) });
  links.push({ from: "/admin", to: first(abre[0]!.key) });
  return { status: "ok", framework: "next-app", commit: null, home: "/", error: null, readAt: "2026-01-02T03:04:05.000Z", parts, screens, links, pieces: [] };
}

// The stage at 1440 wide: whole, with a drawer open (440 + gaps), with the legend open (348 + gaps).
const STAGES = [
  { name: "whole", w: 1380, h: 640 },
  { name: "drawer open", w: 920, h: 640 },
  { name: "legend open", w: 976, h: 640 },
];

describe("an app with no menu bar spreads over the stage, nothing over anything", () => {
  for (const n of [5, 8, 12, 16, 20])
    for (const s of STAGES)
      test(`${n} parts, ${s.name}`, () => {
        const map = noBarApp(n);
        const lay = L.mapaLayout(map, { w: s.w, h: s.h, words });
        assert.equal(lay.nodes.length, n, "every part is drawn");
        assert.ok(lay.lines.length > 0, "not the last-resort grid");
        // No name over a circle, a name or a tag, nothing off the stage, no line over another circle or a tag. (A line
        // may pass behind a name: the drawing masks it there.)
        assert.deepEqual(L.mapaConflicts(lay).filter((c) => !/^line \S+ crosses name /.test(c)), []);
        for (const l of lay.lines) assert.ok(l.pts.every(([x, y]) => x >= 0 && y >= 0 && x <= s.w && y <= s.h), `line ${l.a}-${l.b} on the stage`);

        // The home page at the centre of the free stage (between the corner columns).
        const home = lay.nodes.find((x) => x.home)!;
        const corners = lay.nodes.filter((x) => x.place === "fuera" || x.place === "pocos");
        const left = Math.max(...corners.filter((x) => x.x < s.w / 2).map((x) => Math.max(L.nodeBox(x).x + L.nodeBox(x).w, x.label.x + x.label.w)));
        const right = Math.min(...corners.filter((x) => x.x > s.w / 2).map((x) => Math.min(L.nodeBox(x).x, x.label.x)));
        assert.ok(Math.abs(home.x - (left + right) / 2) < 30, `home at the centre (${Math.round(home.x)} of ${Math.round(left)}..${Math.round(right)})`);
        assert.ok(Math.abs(home.y - s.h / 2) < s.h * 0.08, "home at the middle height");

        // Spread: the parts opened from home, circles and names, reach out over most of the free stage (two or three
        // parts: across or down, one each side of the home page).
        const abre = lay.nodes.filter((x) => x.place === "abre");
        const boxes = abre.flatMap((x) => [L.nodeBox(x), x.label]);
        const across = (Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x))) / (right - left);
        const down = (Math.max(...boxes.map((b) => b.y + b.h)) - Math.min(...boxes.map((b) => b.y))) / s.h;
        if (abre.length >= 4) {
          assert.ok(across > 0.6, `spread across (${across.toFixed(2)})`);
          assert.ok(down > 0.6, `spread down (${down.toFixed(2)})`);
        } else assert.ok(Math.max(across, down) > 0.6, "spread one way");

        // Each name on the outer side of its circle: away from the home page, never towards it.
        for (const x of abre) {
          const lx = x.label.x + x.label.w / 2 - x.x;
          const ly = x.label.y + x.label.h / 2 - x.y;
          assert.ok(lx * (x.x - home.x) + ly * (x.y - home.y) >= 0, `${x.key}'s name faces out (${x.side})`);
        }

        // A corner part shows two lines at most; the others wait until it is chosen.
        for (const c of corners) assert.ok(lay.lines.filter((l) => !l.quiet && (l.a === c.key || l.b === c.key)).length <= 2, `${c.key}: two lines at most`);
      });

  test("a name is sized for its «sin camino» line, so showing it never grows into a neighbour", () => {
    const map = noBarApp(12);
    const sin = new Set(D.sinCamino(map).map((x) => x.part));
    assert.ok(sin.size > 0);
    const lay = L.mapaLayout(map, { w: 1380, h: 640, words });
    const plain = L.mapaLayout(map, { w: 1380, h: 640, words: { ...words, sin: undefined } });
    for (const k of sin) {
      const a = lay.nodes.find((x) => x.key === k)!;
      const b = plain.nodes.find((x) => x.key === k)!;
      assert.ok(a.label.w >= b.label.w, `${k}'s name has room for «sin camino»`);
      assert.ok(a.label.w * 6.5 >= `${a.sub} · sin camino`.length * 11.5 * 0.56 * 6.5 - 1);
    }
  });
});

test("the sides to try for a name start with the one facing away from the centre", () => {
  assert.equal(L.sidesOut(100, 0)[0], "right");
  assert.equal(L.sidesOut(-100, 0)[0], "left");
  assert.equal(L.sidesOut(0, 100)[0], "below");
  assert.equal(L.sidesOut(0, -100)[0], "above");
  assert.equal(L.sidesOut(70, 70)[0], "below-right");
  assert.equal(L.sidesOut(-70, -70)[0], "above-left");
  assert.equal(new Set(L.sidesOut(5, -9)).size, 8, "every side, once");
});
