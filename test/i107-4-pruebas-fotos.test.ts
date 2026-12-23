// PLA-I107-4: evidence and photos that do not mislead. A result of a branch the step no longer uses showed red beside
// the green ones, with no word; a ticked check did not say what ticked it; a step in review with no photos said
// «Cuando Taller entregue este paso…» after Taller had delivered. Pure (lib/ficha-suelto.ts, lib/ficha-paso.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fu = await load("lib/ficha-suelto.ts");
const fp = await load("lib/ficha-paso.ts");
const view = await load("components/corriente/ficha-suelto.tsx");

const results = [
  { id: "1", verdict: "fail", cite: "CI: la compilación falló", at: "2026-12-12T07:01:00Z", branch: "rama-vieja", stale_for_head: false, ticked_checks: [] },
  { id: "2", verdict: "pass", cite: "Pruebas: 41 pasan, 0 fallan", at: "2026-12-12T07:09:00Z", branch: "rama-nueva", stale_for_head: false, ticked_checks: [1] },
  { id: "3", verdict: "pass", cite: "finish completo, revisado en el navegador a 1440×800", at: "2026-12-12T07:10:00Z", branch: "rama-nueva", stale_for_head: false, ticked_checks: [1, 2] },
];

test("PLA-I107-4: a result of a branch the step no longer uses is marked as such; none is without the step's branch", () => {
  const rows = fu.evidenciaOf(results, "rama-nueva");
  assert.deepEqual(rows.map((r: any) => [r.id, r.otherBranch]), [["3", false], ["2", false], ["1", true]]);
  assert.equal(fu.evidenciaOf(results, null).some((r: any) => r.otherBranch), false);
  assert.equal(fu.evidenciaOf([{ ...results[0], branch: null }], "rama-nueva")[0].otherBranch, false);
});

test("PLA-I107-4: Evidencia fades that result and says why, without the branch's name", () => {
  const t = { key: "X-1", status: "In review", branch: "rama-nueva", results, pr: null, checks: [] };
  const html = renderToStaticMarkup(React.createElement(view.Evidencia, { t, fmt: (iso: string) => iso.slice(11, 16) }));
  assert.equal((html.match(/data-otra-rama="true"/g) ?? []).length, 1);
  assert.match(html, /Ya no cuenta: es de un intento anterior que este paso ya no usa\./);
  assert.doesNotMatch(html.replace(/<[^>]+>/g, " "), /rama-vieja|rama-nueva/);
});

test("PLA-I107-4: a result that no longer counts goes last, even when it is the newest", () => {
  const late = [...results, { id: "4", verdict: "fail", cite: "CI vieja", at: "2026-12-12T08:00:00Z", branch: "rama-vieja", ticked_checks: [] }];
  assert.deepEqual(fu.evidenciaOf(late, "rama-nueva").map((r: any) => r.id), ["3", "2", "4", "1"]);
});

test("PLA-I107-4: each ticked check says which result ticked it (the newest) and when; open ones say nothing", () => {
  const at = (iso: string) => iso.slice(11, 16);
  // Two results closed different checks: each check names its own.
  const two = fu.cierreOf([{ n: 1, done: true }, { n: 2, done: true }, { n: 3, done: false }], [results[1], { ...results[2], ticked_checks: [2] }], at, "es");
  assert.deepEqual(two, { each: ["Lo cerró: «Pruebas: 41 pasan, 0 fallan» · 07:09", "Lo cerró: «finish completo, revisado en el navegador a 1440×800» · 07:10", null], all: null });
  // One result closed every ticked check: said once, under the list, not three times.
  const same = fu.cierreOf([{ n: 1, done: true }, { n: 2, done: true }, { n: 3, done: false }], results, at, "es");
  assert.deepEqual(same, { each: [null, null, null], all: "Los 2 los cerró la misma prueba: «finish completo, revisado en el navegador a 1440×800» · 07:10" });
  // A long text is cut at a word, never in the middle of one.
  const words = "La entrega pasó la lista completa de finish con install lint typecheck test verify build y nada más que agregar aquí";
  const long = fu.cierreOf([{ n: 1, done: true }], [{ ...results[1], cite: words }], null, "es").each[0];
  assert.ok(long.length < 110 && long.endsWith("…»"), long);
  const cut = long.slice("Lo cerró: «".length, -2);
  assert.ok(words.startsWith(cut) && words[cut.length] === " ", `cut at a word: ${cut}`);
});

test("PLA-I107-4: a step in review without photos never says «Cuando Taller entregue»; the delivery's reason wins", () => {
  const notYet = /Cuando Taller entregue/;
  const v = { icon: "live", evidence: [{ kind: "test", cite: "Pruebas: 41 pasan" }] };
  assert.match(fp.sinFotosOf(null, { ...v, delivered: false }).why, notYet, "before delivery it still may come");
  assert.doesNotMatch(fp.sinFotosOf(null, { ...v, delivered: true }).why, notYet);
  assert.doesNotMatch(fp.sinFotosOf(null, { icon: "live", evidence: [], delivered: true }).why, notYet);
  const note = "Esa pantalla necesita una partida guardada y El Probador no puede crearla.";
  assert.equal(fp.sinFotosOf(null, { ...v, delivered: true }, { note }).why, note);
  assert.match(fp.sinFotosOf(null, { ...v, delivered: false }, { note }).why, notYet, "the note is a delivery's");
  assert.equal(fp.deliveredStatus("In review"), true);
  assert.equal(fp.deliveredStatus("In progress"), false);
});

test("PLA-I107-4: the loose step's view says whether it was delivered", () => {
  const t = { key: "X-1", title: "t", status: "In review", checks: [], results: [], log: [], pr: null };
  assert.equal(fu.sueltoPaso(t, null, { tone: "calm", label: "En revisión" }, { now: Date.now() }).delivered, true);
  assert.equal(fu.sueltoPaso({ ...t, status: "Ready" }, null, { tone: "calm", label: "Lista" }, { now: Date.now() }).delivered, false);
});

test("PLA-I107-4: «verified with» cites the current delivery's pass, never the failure of a branch the step left", () => {
  const t = { key: "X-1", title: "t", status: "In review", branch: "rama-nueva", checks: [], log: [], pr: null, results: [...results].map((r) => ({ ...r, kind: "test" })) };
  const v = fu.sueltoPaso(t, null, { tone: "calm", label: "En revisión" }, { now: Date.now() });
  assert.deepEqual(v.evidence.map((e: any) => e.cite), [results[2]!.cite, results[1]!.cite]);
  assert.match(fp.sinFotosOf(null, v).how, /finish completo/);
});
