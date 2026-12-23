// PLA-I102-3 (PLA-IDEA46): «De dónde sale» as data (ui/src/lib/ficha-fuentes.ts) and the column and cite chips rendered
// with react-dom/server. No database. Clicks and measures run in the real-browser pass.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fuentes = await load("lib/ficha-fuentes.ts");
const col = await load("components/corriente/ficha-mesa-fuentes.tsx");
const h = React.createElement;

const src = (n: number, kind: string, line: string, over: Json = {}) => ({ n, kind, line, url: null, secondhand: false, parts: [], stop: null, by: "owner", at: null, ...over });
const SOURCES = [
  src(1, "pedido", "Tu pedido y 1 imagen", { parts: ["problem", "who"], stop: "buzon" }),
  src(2, "app", "La pregunta espera sin fin", { parts: ["problem"], stop: "investigacion", by: "research" }),
  src(3, "web", "Kahoot: de 5 s a 4 min", { url: "https://example.com/kahoot", secondhand: true, parts: ["proposal"], stop: "investigacion", by: "research" }),
  src(4, "web", "Un enlace raro", { url: "javascript:alert(1)", parts: ["proposal"] }),
  src(5, "diseno", "10 marcos de Artist", { parts: ["look"], stop: "diseno", by: "artist" }),
];
const props = (d: Json, acts: Json = {}) => ({ d: { key: "APP-IDEA7", status: "Open", promoted_to: null, ...d }, p: { slug: "app" }, acts: { busy: null, ...acts } });

test("I102-3: sources group by kind in order and each part cites its numbers", () => {
  const d = { sources: SOURCES };
  assert.deepEqual(fuentes.groupsOf(d).map((g: Json) => [g.kind, g.items.map((s: Json) => s.n)]), [["pedido", [1]], ["app", [2]], ["web", [3, 4]], ["diseno", [5]]]);
  assert.deepEqual(fuentes.citesOf(d, "problem"), [1, 2]);
  assert.deepEqual(fuentes.citesOf(d, "proposal"), [3, 4]);
  assert.deepEqual(fuentes.citesOf(d, "inout"), []);
  assert.deepEqual(fuentes.groupsOf({}), []);
  assert.equal(fuentes.safeUrl("javascript:alert(1)"), null);
  assert.equal(fuentes.safeUrl("https://example.com"), "https://example.com");
  assert.equal(fuentes.canAddSource({ status: "Open", promoted_to: null }), true);
  assert.equal(fuentes.canAddSource({ status: "Open", promoted_to: "APP-I9" }), false);
  assert.equal(fuentes.canAddSource({ status: "Won't do", promoted_to: null }), false);
});

test("I102-3: the column lists «n · line» under small headings, links open in a new tab, secondhand says so", () => {
  const html = renderToStaticMarkup(h(col.FuentesCol, { props: props({ sources: SOURCES }) }));
  assert.match(html, /De dónde sale/);
  assert.match(html, /5 fuentes/);
  for (const k of ["Tu pedido", "En la app", "Afuera", "Del diseño"]) assert.match(html, new RegExp(`>${k}<`));
  assert.match(html, /<a class="ff-a" href="https:\/\/example.com\/kahoot" target="_blank" rel="noreferrer noopener"/);
  assert.doesNotMatch(html, /javascript:/, "only http and https links");
  assert.match(html, /de segunda mano/);
  assert.match(html, /data-fuente="3"/);
  assert.match(html, /\+ Agregar una fuente/);
  assert.doesNotMatch(renderToStaticMarkup(h(col.FuentesCol, { props: props({ sources: SOURCES, promoted_to: "APP-I9" }) })), /Agregar una fuente/, "built: nothing to add");
  assert.equal(renderToStaticMarkup(h(col.FuentesCol, { props: props({}) })), "", "an older server sends none: no column");
  assert.match(renderToStaticMarkup(h(col.FuentesCol, { props: props({ sources: [] }) })), /Todavía nadie citó/);
});

test("I102-3: a part's cite chips: a link opens it, the rest mark their source", () => {
  const html = renderToStaticMarkup(h(col.Cites, { props: props({ sources: SOURCES }), part: "proposal" }));
  assert.match(html, /<a class="fi-mono ff-cite" href="https:\/\/example.com\/kahoot" target="_blank"[^>]*title="Fuente 3: Kahoot: de 5 s a 4 min"[^>]*>3<\/a>/);
  assert.match(html, /<button type="button" class="fi-mono ff-cite" title="Fuente 4: Un enlace raro"[^>]*>4<\/button>/);
  assert.equal(renderToStaticMarkup(h(col.Cites, { props: props({ sources: SOURCES }), part: "inout" })), "");
});
