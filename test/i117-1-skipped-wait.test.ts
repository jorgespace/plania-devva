// PLA-I117-1: a part whose stop the route skipped says it was not needed, never «Llega con la investigación».
import assert from "node:assert/strict";
import { test } from "node:test";

type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const mesa = await load("lib/ficha-mesa.ts");

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const SEAT = ["owner", "product-owner", "research", "artist", "product-owner", "owner"];
const at = (min: number) => new Date(Date.parse("2026-12-10T08:00:00Z") + min * 60_000).toISOString();

/** FIL-IDEA48's shape: research skipped, the idea at `stop`. */
function idea(stop: string, over: Json = {}): Json {
  const n = STOPS.indexOf(stop);
  return {
    key: "APP-IDEA9", kind: "idea", title: "Un solo mazo", summary: "Un solo mazo", text: "Un solo mazo", pedido: true, who: "owner",
    stop, state: "trabajando", status: "Open", promoted_to: null, guardada: false, question: null, question_options: [], images: 0, pictures: [],
    understood: null, at: at(0), unseen: 0, quiet_since: null,
    stops: STOPS.map((s, i) => ({
      stop: s, state: i < n ? "done" : i === n ? "here" : "todo", by: SEAT[i], at: i <= n ? at(i * 3) : null,
      delivered: i < n && s !== "investigacion", doc: null, seen: true, answer: null, data: null,
      skipped: s === "investigacion" ? { why: "No hay nada que averiguar.", by: "product-owner", at: at(1) } : null,
    })),
    ficha: { problema: null, solucion: null, fuera: null, tamano: null, riesgos: null },
    research: { recommendation: null, options: [], unknown: [], recommended: null, learned: [] },
    plan_steps: [], plan: null, decisions: [], frames: [], trail: [], built: null,
    ...over,
  };
}
const part = (m: Json, key: string) => m.sheet.find((p: Json) => p.key === key);

test("PLA-I117-1: a skipped stop's part says it was not needed", () => {
  for (const stop of ["entendido", "diseno", "lista"]) {
    const d = idea(stop);
    assert.equal(mesa.waitLine(d, "investigacion"), "No hizo falta.", `at ${stop}`);
    assert.equal(part(mesa.mesaOf(d), "proposal").wait, "No hizo falta.");
    assert.doesNotMatch(JSON.stringify(mesa.mesaOf(d).sheet), /Llega con la investigación/);
  }
  // A stop on the route still waits as before.
  assert.equal(mesa.waitLine(idea("diseno"), "plan"), "Llega con el plan.");
  assert.equal(mesa.waitLine(idea("diseno"), "diseno"), "Artist la está escribiendo.");
});
