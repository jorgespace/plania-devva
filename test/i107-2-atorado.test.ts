// PLA-I107-2: a stuck loose step says so. Its head said «Lista para empezar. Nadie lo trabaja ahora.» and «Quién lo
// tiene: Nadie» after its PO had tried it again and again; now the head says «Atorado», who tried and for how long, the
// station it stands at says who tried it, and «Quién lo tiene» names its seat. Pure (lib/ficha-suelto.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fu = await load("lib/ficha-suelto.ts");
const src = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");

const NOW = Date.parse("2026-12-12T12:00:00Z");
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const etapa = (e: string, extra: Record<string, unknown> = {}) => ({ etapa: e, qa: null, holder: null, live: false, since: null, ci: null, reason: null, ...extra });
const po = { agent: { slug: "po-x", name: "PO de X", role: "product-owner" }, turns: 24, since: at(710), said: "No puedo abrir el PR." };
const taller = { agent: { slug: "taller-x", name: "Taller de X", role: "taller" }, turns: 2, since: at(30), said: null };

test("PLA-I107-2: the head of a stuck step says Atorado, who tried, how many times and how long it has stood still", () => {
  const a = fu.atoradoAhora(po, NOW, null, "es");
  assert.equal(a.tone, "bad");
  assert.equal(a.label, "Atorado");
  assert.equal(a.text, "El PO lo intentó 24 veces y no pudo seguir.");
  assert.equal(a.detail, "Lleva 11 h 50 sin moverse.");
  assert.doesNotMatch(`${a.text} ${a.detail}`, /Nadie lo trabaja/);
  assert.equal(fu.atoradoAhora(taller, NOW, null, "es").text, "Taller lo intentó 2 veces y no pudo seguir.");
  assert.equal(fu.atoradoAhora({ ...taller, since: null }, NOW, null, "es").detail, "");
  assert.equal(fu.atoradoAhora(po, NOW, null, "en").text, "The PO tried it 24 times and could not go on.");
  // With the page's clock it says since when, in the same words as the rest of the page.
  assert.equal(fu.atoradoAhora(po, NOW, () => "hoy 17:58", "es").detail, "Lleva 11 h 50 sin moverse, desde hoy 17:58.");
});

test("PLA-I107-2: the station it stands at turns red and says who tried it; the rest of the rail is as before", () => {
  const plain = fu.recorridoOf(etapa("listo"), "calm", [], NOW, null, "es");
  const stuck = fu.atoradoStops(fu.recorridoOf(etapa("listo"), "bad", [], NOW, null, "es"), po, "es");
  const here = stuck.find((s: any) => s.on);
  assert.equal(here.icon, "bad");
  assert.equal(here.meta, "PO · 24 intentos sin avance");
  assert.deepEqual(
    stuck.filter((s: any) => !s.on).map((s: any) => [s.id, s.icon, s.meta]),
    plain.filter((s: any) => !s.on).map((s: any) => [s.id, s.icon, s.meta]),
  );
});

test("PLA-I107-2: «Quién lo tiene» names who works it, else the seat that cannot go on, else the owner", () => {
  assert.equal(fu.quienLoTiene("Taller", { name: "PO de X", role: "product-owner" }, po, "es"), "Taller");
  assert.equal(fu.quienLoTiene(null, { name: "PO de X", role: "product-owner" }, po, "es"), "PO · no puede seguir");
  assert.equal(fu.quienLoTiene(null, { name: "PO de X", role: "product-owner" }, null, "es"), "PO");
  assert.equal(fu.quienLoTiene(null, null, null, "es"), null);
  const rows = fu.tableroOf({ status: "Ready", priority: "P2", blocked_note: null }, fu.quienLoTiene(null, null, po, "es"), () => null, null, "es");
  assert.equal(rows.find((r: any) => r.id === "quien").value, "PO · no puede seguir");
});

test("PLA-I107-2: the step ficha uses the stuck read for its head, its rail and its board", () => {
  const view = src("components/corriente/paso-ficha.tsx");
  assert.match(view, /t\.stalled\s*\?\s*atoradoAhora\(t\.stalled/);
  assert.match(view, /atoradoStops\(stops0, t\.stalled\)/);
  assert.match(view, /quienLoTiene\(/);
  // The head carries how long it stood still; no second box repeats it.
  assert.match(view, /\{stuck && !t\.stalled && \(/);
});

test("PLA-I107: a step in review that nobody needs to work says it was delivered and waits, never «Nadie lo trabaja ahora»", async () => {
  const pf = await import(new URL("../ui/src/lib/paso-ficha.ts", import.meta.url).href);
  const e = { etapa: "en_revision", qa: null, holder: null, live: false, since: null, ci: null, reason: null };
  const a = pf.ahoraOf(e, { status: "In review", delivery: false, now: NOW, pr: true }, "es");
  assert.equal(a.text, "En revisión.");
  assert.equal(a.detail, "Ya se entregó en su PR; espera la revisión.");
  assert.equal(pf.ahoraOf(e, { status: "In review", delivery: false, now: NOW }, "es").detail, "Ya se entregó; espera la revisión.");
  // A reason from the server still wins (CI running, photos being taken…).
  assert.equal(pf.ahoraOf({ ...e, reason: "Corren sus pruebas." }, { status: "In review", delivery: false, now: NOW, pr: true }, "es").detail, "Corren sus pruebas.");
  // Another stage keeps its words.
  assert.equal(pf.ahoraOf({ ...e, etapa: "lista" }, { status: "Ready", delivery: false, now: NOW }, "es").detail, "Nadie lo trabaja ahora.");
});
