// PLA-I102-5 (PLA-IDEA46): «Llegando», pure. The live block's data (arrivingOf, llegandoView), one stop's kept findings
// (findingsOf), the bar's usual line (usualLine), and the block rendered with react-dom/server: never empty while a
// stage runs, nothing when none runs. Real failure: an empty «Investigación en curso» panel for minutes.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/ficha-llegando.ts");
const comp = await load("components/corriente/ficha-mesa-llegando.tsx");
const h = React.createElement;

const T0 = Date.parse("2026-12-10T08:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const finding = (stop: string, n: number, over: Json = {}): Json => ({ stop, line: `Hallazgo ${n}`, source: `fuente ${n}`, url: null, by: "research", at: at(n), ...over });
const idea = (over: Json = {}): Json => ({
  key: "APP-IDEA7",
  kind: "idea",
  stop: "investigacion",
  state: "trabajando",
  who: "research",
  status: "Open",
  promoted_to: null,
  findings: [],
  searching: null,
  usual_ms: {},
  working_since: at(0),
  ...over,
});
const props = (d: Json) => ({ d, fmt: (iso: string) => iso.slice(11, 16) }) as never;
const html = (d: Json) => renderToStaticMarkup(h(comp.Llegando, { props: props(d) }));

test("arrivingOf: the stop being worked, only while it runs; the idea stage fills Entendido", () => {
  const d = idea({ findings: [finding("entendido", 1, { by: "product-owner" }), finding("investigacion", 2), finding("investigacion", 3)] });
  assert.deepEqual(lib.arrivingOf(d).map((f: Json) => f.line), ["Hallazgo 2", "Hallazgo 3"]);
  assert.deepEqual(lib.arrivingOf({ ...d, state: "quieta" }), []);
  assert.deepEqual(lib.arrivingOf({ ...d, stop: "buzon" }).map((f: Json) => f.line), ["Hallazgo 1"], "Buzón: the PO is writing Entendido");
  assert.deepEqual(lib.arrivingOf({ stop: "investigacion", state: "trabajando" }), [], "an older server sends none");
});

test("findingsOf: one stop's findings, oldest first, whatever the idea does now", () => {
  const d = idea({ state: "quieta", stop: "diseno", findings: [finding("investigacion", 2), finding("entendido", 1), finding("investigacion", 4)] });
  assert.deepEqual(lib.findingsOf(d, "investigacion").map((f: Json) => f.line), ["Hallazgo 2", "Hallazgo 4"]);
  assert.deepEqual(lib.findingsOf(d, "plan"), []);
  assert.deepEqual(lib.findingsOf({}, "plan"), []);
});

test("usualLine: who and how long, for the stop it sits on; null without enough deliveries or when closed", () => {
  assert.equal(lib.usualLine(idea({ usual_ms: { investigacion: 6 * 60_000 } })), "Research suele tardar unos 6 min");
  assert.equal(lib.usualLine(idea({ stop: "plan", usual_ms: { plan: 30_000 } })), "El PO suele tardar menos de un minuto");
  assert.equal(lib.usualLine(idea({ stop: "buzon", usual_ms: { entendido: 60_000 } })), "El PO suele tardar un minuto");
  assert.equal(lib.usualLine(idea({ stop: "diseno", usual_ms: { diseno: 2.4 * 3600_000 } })), "Artist suele tardar unas 2 h");
  assert.equal(lib.usualLine(idea({ usual_ms: { diseno: 60_000 } })), null, "nothing known for this stop");
  assert.equal(lib.usualLine(idea({ usual_ms: undefined })), null);
  assert.equal(lib.usualLine(idea({ status: "Done", usual_ms: { investigacion: 60_000 } })), null);
  assert.equal(lib.usualLine(idea({ promoted_to: "APP-I3", usual_ms: { investigacion: 60_000 } })), null);
});

test("llegandoView: newest first, at most three shown and the rest counted; searching only for this stop", () => {
  const d = idea({ findings: [1, 2, 3, 4, 5].map((n) => finding("investigacion", n)), searching: { stop: "investigacion", line: "cómo lo hacen otros juegos", at: at(6) }, usual_ms: { investigacion: 120_000 } });
  const v = lib.llegandoView(d);
  assert.equal(v.who, "Research");
  assert.equal(v.since, at(0));
  assert.equal(v.usual, "suele tardar unos 2 min");
  assert.equal(v.searching, "cómo lo hacen otros juegos");
  assert.deepEqual(v.shown.map((f: Json) => f.line), ["Hallazgo 5", "Hallazgo 4", "Hallazgo 3"]);
  assert.equal(v.more, 2);
  assert.equal(v.total, 5);
  assert.equal(lib.llegandoView({ ...d, searching: { stop: "entendido", line: "x", at: at(1) } }).searching, null);
  assert.equal(lib.llegandoView({ ...d, state: "cola" }), null);
  assert.equal(lib.llegandoView({ ...d, who: "product-owner", stop: "plan" }).who, "El PO");
});

test("Llegando renders nothing when no stage runs, and is never empty while one does", () => {
  assert.equal(html(idea({ state: "quieta" })), "");
  assert.equal(html(idea({ state: "espera" })), "");
  // No findings, no searching line, no usual time: still who, since when, and that findings will show here.
  const bare = html(idea({ working_since: null }));
  assert.match(bare, /data-llegando="APP-IDEA7"/);
  assert.match(bare, /Research trabaja/);
  assert.match(bare, /Todavía sin hallazgos/);
  const started = html(idea({ usual_ms: { investigacion: 6 * 60_000 } }));
  assert.match(started, /Research trabaja · desde 08:00 · suele tardar unos 6 min/);
  // Searching with no findings: the line, not the empty hint.
  const looking = html(idea({ searching: { stop: "investigacion", line: "las reglas de accesibilidad", at: at(1) } }));
  assert.match(looking, /Buscando:<\/b> las reglas de accesibilidad/);
  assert.doesNotMatch(looking, /Todavía sin hallazgos/);
  // Findings: newest first, «y N más», sources as safe links only.
  const full = html(idea({ findings: [finding("investigacion", 1, { url: "https://example.com/a" }), finding("investigacion", 2, { url: "javascript:alert(1)" }), finding("investigacion", 3), finding("investigacion", 4)] }));
  assert.ok(full.indexOf("Hallazgo 4") < full.indexOf("Hallazgo 2"), "newest first");
  assert.doesNotMatch(full, /Hallazgo 1</);
  assert.match(full, /y 1 más/);
  assert.match(full, /4 hallazgos/);
  assert.doesNotMatch(full, /javascript:/);
  assert.doesNotMatch(full, /Todavía sin hallazgos/);
});

test("HallazgosDe: one stop's findings with their links; nothing for a stop without any", () => {
  const d = idea({ state: "quieta", stop: "diseno", findings: [finding("investigacion", 1, { url: "https://example.com/r", source: null }), finding("investigacion", 2), finding("entendido", 3, { by: "product-owner" })] });
  const out = renderToStaticMarkup(h(comp.HallazgosDe, { props: props(d), stop: "investigacion" }));
  assert.match(out, /data-hallazgos="investigacion"/);
  assert.match(out, /href="https:\/\/example.com\/r"[^>]*>example.com</, "a link with no source name shows its host");
  assert.match(out, /Hallazgo 1[\s\S]*Hallazgo 2/, "oldest first");
  assert.match(out, /2 hallazgos/);
  assert.match(out, /Research · 08:01/);
  assert.doesNotMatch(out, /Hallazgo 3/);
  assert.equal(renderToStaticMarkup(h(comp.HallazgosDe, { props: props(d), stop: "plan" })), "");
});
