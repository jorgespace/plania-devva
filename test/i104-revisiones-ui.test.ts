// PLA-I104: Equipo › Revisiones on the screen, rendered with react-dom/server and the pure address model. The clicks
// and measures at 1440x800 and 390 wide run in the real-browser pass and are recorded as Plania results.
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
const rev = await load("components/corriente/revisiones.tsx");
const eq = await load("components/corriente/equipo.tsx");
const { REVISIONES_WORDS } = await load("lib/revisiones-words.ts");
const h = React.createElement;
const html = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: ["/ceo"] }, el)));
const links = { check: (id: string) => `/ceo?p=tienda&ver=revisiones:${id}`, home: "/ceo?p=tienda&ver=revisiones", lessons: "/ceo?p=tienda&t=equipo" };
const css = readFileSync(new URL("../ui/src/revisiones.css", import.meta.url), "utf8");
const index = readFileSync(new URL("../ui/src/index.css", import.meta.url), "utf8");

export const sampleCheck = (over: Record<string, unknown> = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Fechas con zona horaria",
  what: "Que toda fecha que se guarda lleve su zona horaria",
  runs_on: "plania_step",
  command: "node scripts/fechas.mjs",
  test_file: null,
  message: "Guarda la fecha con su zona horaria.",
  state: "active",
  timeout_s: 300,
  lesson: null,
  seat: "taller",
  task_key: null,
  off_reason: null,
  fix: null,
  postponed: false,
  counts: { caught: 0, passed: 0, not_useful: 0, caught_month: 0 },
  last: [],
  created_at: "2026-12-11T10:00:00.000Z",
  approved_at: "2026-12-11T10:00:00.000Z",
  ...over,
});

test("I104-1: Revisiones has its address inside Equipo, with a check open or none", () => {
  assert.deepEqual(lib.verOf("revisiones"), { kind: "revisiones", check: null });
  assert.deepEqual(lib.verOf("revisiones:abc"), { kind: "revisiones", check: "abc" });
  assert.equal(lib.verParam({ kind: "revisiones", check: null }), "revisiones");
  assert.equal(lib.verParam({ kind: "revisiones", check: "abc" }), "revisiones:abc");
  assert.equal(lib.tabOfVer({ kind: "revisiones", check: null }), "equipo");
  assert.ok(lib.isBuilt({ slug: "tienda", ver: { kind: "revisiones", check: null } }));
});

test("I104-1: Equipo's places put Revisiones after Equipos and before Motores", () => {
  const out = html(h(eq.EquipoNav, { links: { equipo: "/e", motor: "/m", store: "/s", teams: "/t", checks: "/r" }, at: "checks" }));
  const order = [...out.matchAll(/data-control="lugar-([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["organigrama", "habilidades", "equipos", "revisiones", "motores"]);
  assert.match(out, /aria-current="page"[^>]*data-control="lugar-revisiones"[^>]*>Revisiones</);
});

test("I104-1 #3: the empty, loading and error states say it in plain Spanish", () => {
  const w = REVISIONES_WORDS.es;
  const empty = html(h(rev.RevisionesBody, { checks: [], open: null, links }));
  assert.match(empty, /data-rev-state="empty"/);
  assert.ok(empty.includes(w.emptyTitle) && empty.includes("Todavía no hay revisiones."));
  assert.match(empty, /lección que se repite/);
  assert.match(empty, /data-control="ver-lecciones" href="\/ceo\?p=tienda&amp;t=equipo"/);
  const loading = html(h(rev.RevisionesLoading));
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /role="status">Leyendo las revisiones…</);
  const err = html(h(rev.RevisionesError, { onRetry: () => {} }));
  assert.match(err, /role="alert"/);
  assert.ok(err.includes("No se pudieron leer las revisiones.") && err.includes("Reintentar"));
  // No ticket keys, branch names or the word sandbox in what the owner reads.
  for (const s of [empty, loading, err]) assert.doesNotMatch(s.replace(/<[^>]+>/g, " "), /PLA-|sandbox|jl\//i);
  // The page itself starts loading.
  const page = html(h(rev.RevisionesPage, { p: { slug: "tienda", title: "Tienda", team: [] }, open: null, nav: null, links }));
  assert.match(page, /Lo que tus agentes ya no pueden olvidar/);
  assert.match(page, /Cada revisión nació de una corrección que volvió\./);
  assert.match(page, /data-rev-state="loading"/);
});

test("I104-1: a project with checks lists them with state and place", () => {
  const out = html(h(rev.RevisionesBody, { checks: [sampleCheck(), sampleCheck({ id: "22222222-2222-4222-8222-222222222222", name: "Foto del carrito", runs_on: "photo", state: "off" })], open: "22222222-2222-4222-8222-222222222222", links }));
  assert.match(out, /Fechas con zona horaria/);
  assert.match(out, /Activa · Plania, en cada paso/);
  assert.match(out, /Apagada · Foto de la pantalla/);
  assert.match(out, /class="rev-chk sel"/);
});

test("I104-1: the CSS is reached from index.css and draws no left accent stripe", () => {
  assert.match(index, /@import "\.\/revisiones\.css";/);
  assert.doesNotMatch(css, /border-left\s*:/);
});

// ---- PLA-I104-2: a lesson's history tells the owner's corrections and QA's send-backs apart
const { historyLine, pastLine, suggestedLine } = await import("../ui/src/lib/oficio-lessons.js");

test("I104-2 #3: the lesson history shows owner and QA corrections apart, in plain Spanish", () => {
  const qa = { id: "1", task_key: "TND-07", task_title: "Envío gratis", words: "El resumen muestra 99.9.", source: "qa" as const, at: "2026-12-03T10:00:00Z" };
  const own = { ...qa, id: "2", task_title: "Cupones", source: "owner" as const };
  assert.equal(pastLine(qa, "3 dic", "es"), "3 dic · Envío gratis · QA lo devolvió");
  assert.equal(pastLine(own, "26 nov", "es"), "26 nov · Cupones · pediste cambios");
  assert.equal(pastLine({ ...own, task_title: null }, "26 nov", "es"), "26 nov · pediste cambios");
  assert.equal(suggestedLine(qa, "es"), "QA devolvió «Envío gratis». ¿Es lo mismo que dice esta lección?");
  assert.equal(suggestedLine({ ...qa, task_title: null }, "es"), "QA lo devolvió. ¿Es lo mismo que dice esta lección?");
  assert.equal(historyLine({ at: "", kind: "lesson_repeat_qa", what: "Precios con dos decimales.", by: "plania" }, "es"), "QA devolvió algo que ya decía «Precios con dos decimales».");
  // No ticket key reaches the owner in the new lines.
  for (const line of [pastLine(qa, "3 dic", "es"), suggestedLine(qa, "es")]) assert.doesNotMatch(line, /TND-07/);
});

// ---- PLA-I104-3: «Volverla revisión» and the proposal card (frame A2)
const revLib = await load("lib/revisiones.ts");

test("I104-3 #1: only a flagged lesson with no check offers «Volverla revisión»", () => {
  const offer = revLib.lessonCheckOffer;
  assert.deepEqual(offer({ repeats: { flagged: false } }), { kind: "none" });
  assert.deepEqual(offer({ repeats: { flagged: true } }), { kind: "ask" });
  assert.deepEqual(offer({ repeats: { flagged: true }, check_asked: true }), { kind: "asked" });
  assert.deepEqual(offer({ repeats: { flagged: true }, check: { id: "c1", state: "proposed", name: "Precios" } }), { kind: "proposal", id: "c1" });
  assert.deepEqual(offer({ repeats: { flagged: true }, check: { id: "c1", state: "active", name: "Precios" } }), { kind: "check", id: "c1", name: "Precios" });
  const w = REVISIONES_WORDS.es;
  assert.equal(w.toCheck, "Volverla revisión");
  assert.equal(revLib.askError("AGENT_NOT_FOUND", "es"), "Este proyecto no tiene PO que la escriba. Súmalo en Equipo.");
  assert.match(revLib.checkError("REVIEW_CHECK_INVALID", "command", "es"), /una sola línea/);
  assert.equal(revLib.checkError("OTRO", "", "es"), "No se pudo (OTRO).");
});

test("I104-3 #4: the proposal card says what it checks, where it runs, the message, what approving does and why, with its four decisions", () => {
  const c = sampleCheck({ state: "proposed", runs_on: "product_test", command: null, name: "Ningún precio sin dos decimales", what: "Que todo precio pase por el mismo formato.", message: "Hay un precio sin formato.\nUsa formatoPrecio(valor).", why: "Corregiste lo mismo dos veces y QA una más.", lesson: { id: "l1", text: "Los precios llevan dos decimales.", state: "active" }, seat_role: "taller", approved_at: null });
  const out = html(h(rev.RevisionesBody, { checks: [c], open: c.id, links, project: "Tienda", slug: "tienda" }));
  for (const text of ["Propuesta de revisión · de tu PO", "Ningún precio sin dos decimales", "Qué revisa", "Dónde corre", "Prueba en el producto", "la que recomienda tu PO", "Plania, en cada paso", "Lo que le dice a Taller cuando lo atrapa", "Si la apruebas", "Taller recibe un paso para escribirla", "Por qué la propone", "Corregiste lo mismo dos veces y QA una más.", "Nunca te frena a ti"]) assert.ok(out.includes(text), text);
  const controls = [...out.matchAll(/data-control="([a-z-_]+)"/g)].map((m) => m[1]);
  for (const cta of ["aprobar-revision", "editar-revision", "todavia-no", "siga-leccion", "donde-product_test", "donde-plania_step", "cerrar-revision"]) assert.ok(controls.includes(cta), cta);
  assert.match(out, /data-control="donde-product_test"[^>]*|aria-pressed="true"[^>]*data-control="donde-product_test"/);
  // Plain Spanish: no keys, branches or English labels reach the owner.
  assert.doesNotMatch(out.replace(/data-[a-z-]+="[^"]*"/g, ""), /product_test|plania_step|TND-\d|branch/);
  // A check that is on shows its own short card, not the proposal's decisions.
  const on = html(h(rev.RevisionesBody, { checks: [sampleCheck({ seat_role: "taller" })], open: sampleCheck().id, links, project: "Tienda", slug: "tienda" }));
  assert.doesNotMatch(on, /aprobar-revision/);
  assert.match(on, /data-check-card=/);
  // The new CSS draws no left accent stripe.
  assert.doesNotMatch(index.slice(index.indexOf("PLA-I104-3")), /border-left\s*:/);
});

// ---- PLA-I104-5: Revisiones drawn (frames B1 and B2)
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const aCatch = (n: number, over: Record<string, unknown> = {}) => ({ id: `c${n}000000-0000-4000-8000-000000000000`, task_key: `TND-${n}`, task_title: `Paso ${n} del carrito`, outcome: "caught", detail: `src/carrito-${n}.tsx: «Checkout»\nmás líneas`, not_useful: null, at: "2026-12-09T10:00:00.000Z", ...over });

test("I104-5 #3: the stream draws one grate per check that is on or off, with the month's count, and the page its three totals", () => {
  const checks = [
    sampleCheck({ id: "a1111111-1111-4111-8111-111111111111", name: "Precios con $ y dos decimales", runs_on: "product_test", seat_role: "taller", counts: { caught: 4, passed: 30, not_useful: 0, caught_month: 4 } }),
    sampleCheck({ id: "a2222222-2222-4222-8222-222222222222", name: "Nada en inglés", state: "off", off_reason: "noisy", seat_role: "artist", counts: { caught: 6, passed: 9, not_useful: 2, caught_month: 6 } }),
    sampleCheck({ id: "a3333333-3333-4333-8333-333333333333", name: "La foto muestra lo que cambió", runs_on: "photo", counts: { caught: 3, passed: 1, not_useful: 0, caught_month: 3 } }),
    sampleCheck({ id: "a4444444-4444-4444-8444-444444444444", name: "Una propuesta", state: "proposed" }),
    sampleCheck({ id: "a5555555-5555-4555-8555-555555555555", name: "Una retirada", state: "retired" }),
  ];
  assert.deepEqual(revLib.streamOf(checks).grates.map((g: { kind: string; caught: number }) => [g.kind, g.caught]), [["active", 4], ["off", 6], ["photo", 3]]);
  // Many checks: six grates at most, the rest counted.
  const many = Array.from({ length: 12 }, (_x, i) => sampleCheck({ id: `b${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`, name: `Revisión ${i}` }));
  assert.deepEqual([revLib.streamOf(many).grates.length, revLib.streamOf(many).more], [6, 6]);
  const out = html(h(rev.RevisionesBody, { checks, open: null, links }));
  assert.equal([...out.matchAll(/data-grate="/g)].length, 3);
  assert.match(out, /data-grate="a2222222-2222-4222-8222-222222222222" data-kind="off"/);
  assert.match(out, /href="\/ceo\?p=tienda&amp;ver=revisiones:a1111111-1111-4111-8111-111111111111"/);
  assert.match(out, /aria-label="Nada en inglés: atrapó 6 este mes, apagada"/);
  assert.match(text(out), /TALLER · ARTIST/);
  assert.match(text(out), /TÚ/);
  assert.match(text(out), /solo frena la aceptación automática/);
  assert.match(html(h(rev.RevisionesBody, { checks: many, open: null, links })), /y 6 más en la lista/);
  // All five stay in the list, each with what it caught.
  assert.equal([...out.matchAll(/data-check="/g)].length, 5);
  assert.match(text(out), /atrapó 6/);
  const totals = text(html(h(rev.Totals, { t: { caught_month: 13, reached_you: 0, off: 1 } })));
  assert.match(totals, /13 atrapados este mes 0 te llegaron a ti 1 apagada/);
  assert.match(text(html(h(rev.Totals, { t: { caught_month: 0, reached_you: 2, off: 3 } }))), /3 apagadas/);
  // Motion moves position only and stops under reduced motion; no stripe on a card's left edge.
  const mine = index.slice(index.indexOf("/* PLA-I104-5: Revisiones drawn"));
  const block = mine.slice(0, mine.indexOf("\n/* ", 10) > 0 ? mine.indexOf("\n/* ", 10) : undefined);
  assert.match(block, /@keyframes rev-flow \{ from \{ transform: translateX\([^)]*\); \} to \{ transform: translateX\(.*\); \} \}/);
  assert.match(block, /prefers-reduced-motion: reduce\) \{ \.cor \.rev-flow i \{ animation: none;/);
  assert.doesNotMatch(block, /border-left\s*:/);
});

test("I104-5 #3: an active check's card shows where it runs, its three counts, its last catches with «No sirve», «Apagarla» and «Retirarla»", () => {
  const c = sampleCheck({ runs_on: "product_test", seat_role: "taller", counts: { caught: 4, passed: 31, not_useful: 1, caught_month: 4 }, last: [aCatch(1), aCatch(2, { not_useful: { by: "owner", at: "2026-12-09T11:00:00.000Z" } }), aCatch(3, { not_useful: { by: "taller", at: "2026-12-09T11:00:00.000Z" } }), aCatch(4, { task_title: null })] });
  const out = html(h(rev.RevisionesBody, { checks: [c], open: c.id, links, project: "Tienda", slug: "tienda" }));
  const t = text(out);
  assert.match(t, /Activa · Prueba en el producto/);
  assert.match(t, /corre con las demás pruebas de Tienda/);
  assert.match(t, /4 atrapó 31 dejó pasar 1 no sirvieron/);
  assert.match(t, /Lo último que atrapó/);
  assert.match(t, /Paso 1 del carrito src\/carrito-1\.tsx: «Checkout» No sirve/);
  assert.match(t, /no sirvió · lo marcaste tú/);
  assert.match(t, /no sirvió · lo marcó Taller/);
  // A catch with no step title is named by the line the check printed, never by a key.
  assert.match(t, /src\/carrito-4\.tsx: «Checkout» No sirve/);
  assert.doesNotMatch(t, /TND-|PLA-|sandbox/);
  assert.equal([...out.matchAll(/data-control="no-sirve"/g)].length, 2, "only catches nobody marked offer it");
  assert.match(out, /aria-label="No sirve: Paso 1 del carrito"/);
  for (const control of ["apagar-revision", "retirar-revision", "cerrar-revision"]) assert.match(out, new RegExp(`data-control="${control}"`));
  assert.doesNotMatch(out, /encender-|editar-arreglo/);
  // The stream steps aside while a card is open.
  assert.doesNotMatch(out, /data-stream/);
});

test("I104-5 #3: a check that turned itself off says why, shows its last catches, that the lesson rides again, and the PO's fix with its three decisions", () => {
  const base = { state: "off", off_reason: "noisy", off_at: "2026-12-09T18:00:00.000Z", seat_role: "artist", name: "Nada en inglés en pantalla", noise: { window: 10, not_useful: 2 }, lesson: { id: "l1", text: "Nada en inglés en pantalla.", state: "active" }, last: [aCatch(1), aCatch(2, { not_useful: { by: "owner", at: "x" } }), aCatch(3, { not_useful: { by: "taller", at: "x" } })] };
  const withFix = sampleCheck({ ...base, fix: { note: "Que no avise por «OK», «email» ni otras palabras que ya usas en Tienda.", command: "node scripts/idioma.mjs --permitidas" } });
  const out = html(h(rev.RevisionesBody, { checks: [withFix], open: withFix.id, links, project: "Tienda", slug: "tienda" }));
  const t = text(out);
  assert.match(t, /Apagada sola · 9 dic/);
  assert.match(t, /2 de sus últimos 10 avisos no servían\./);
  assert.match(t, /más de 1 de cada 10 veces estorba más de lo que ayuda/);
  assert.match(t, /Sus últimos avisos/);
  assert.match(t, /Paso 1 del carrito .* sirvió/);
  assert.match(t, /no sirvió · lo marcaste tú/);
  assert.match(t, /no sirvió · lo marcó Taller/);
  assert.match(t, /Mientras está apagada, la lección de Artist vuelve a ir en cada corrida\./);
  assert.match(t, /Tu PO propone el arreglo Que no avise por «OK»/);
  assert.deepEqual([...out.matchAll(/data-control="(encender-con-arreglo|editar-arreglo|retirar-revision|pedir-arreglo|encender-revision|apagar-revision|no-sirve)"/g)].map((m) => m[1]), ["encender-con-arreglo", "editar-arreglo", "retirar-revision"]);
  assert.match(t, /Encenderla con el arreglo Editar el arreglo Retirarla/);
  // While the PO writes: no button to ask again, the owner may still turn it on as it was.
  const writing = text(html(h(rev.CheckCard, { c: sampleCheck({ ...base, fix: null, fix_asked: true }), project: "Tienda", home: "/x", slug: "tienda" })));
  assert.match(writing, /Tu PO está escribiendo el arreglo/);
  assert.deepEqual(revLib.offActions({ fix: null, fix_asked: true }), ["on", "retire"]);
  assert.deepEqual(revLib.offActions({ fix: null, fix_asked: false }), ["ask-fix", "on", "retire"]);
  assert.deepEqual(revLib.offActions({ fix: { note: "x" } }), ["on-fix", "edit-fix", "retire"]);
  // The owner's own «Apagarla» is not blamed on noise.
  const mine = text(html(h(rev.CheckCard, { c: sampleCheck({ ...base, off_reason: "owner", fix: null }), project: "Tienda", home: "/x", slug: "tienda" })));
  assert.match(mine, /La apagaste · 9 dic/);
  assert.doesNotMatch(mine, /no servían|Tu PO propone/);
  assert.match(mine, /Encenderla como estaba/);
  assert.equal(revLib.offHead({ off_reason: "noisy", off_at: null }), "Apagada sola");
  // Retired: nothing left to press but closing.
  const gone = html(h(rev.CheckCard, { c: sampleCheck({ state: "retired" }), project: "Tienda", home: "/x", slug: "tienda" }));
  assert.match(text(gone), /Retirada\. Ya no corre\./);
  assert.deepEqual([...gone.matchAll(/data-control="([a-z-]+)"/g)].map((m) => m[1]), ["cerrar-revision"]);
});
