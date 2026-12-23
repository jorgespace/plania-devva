// PLA-351: the idea rail after he sends a stop back. Seen: all stops delivered up to Lista (Diseño 09:47, Plan 09:50),
// one note pinned on a Diseño frame and sent; Artist was redoing it, yet the rail still showed Diseño and Plan with a
// check and their old times. A stop sent back reads live with the time he asked; the stops after it read «to redo»
// with no check and no time; once it delivers again it is done with the new time. Pure, no browser.
import assert from "node:assert/strict";
import { test } from "node:test";

type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const riel = await load("lib/ficha-riel.ts");
const words = await load("lib/ficha-riel-words.ts");

const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
const T0 = Date.parse("2026-12-14T09:30:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const fmt = (iso: string) => new Date(iso).toISOString().slice(11, 16);
// Delivered at 09:30, 09:35, 09:40, 09:47, 09:50 (Lista not delivered: the idea is not «ready» once sent back).
const MIN = [0, 5, 10, 17, 20, 25];
const BY = ["owner", "product-owner", "research", "artist", "product-owner", "product-owner"];
const stop = (s: string, i: number, here: number, over: Json = {}) => ({
  stop: s,
  state: i < here ? "done" : i === here ? "here" : "todo",
  by: BY[i],
  at: s === "lista" ? null : at(MIN[i]!),
  delivered: s !== "lista",
  doc: null,
  seen: true,
  answer: null,
  ...over,
});
const answer = (verdict: string, min: number) => ({ verdict, text: "x", option: null, notes: [], at: at(min) });
const idea = (here: string, state: string, over: Record<string, Json> = {}): Json => {
  const h = STOPS.indexOf(here);
  return { kind: "idea", stop: here, state, built: null, trail: [{ at: at(0), who: "owner", kind: "pedido", text: "x" }], sources: [], stops: STOPS.map((s, i) => stop(s, i, h, over[s] ?? {})) };
};
const icons = (r: Json) => Object.fromEntries(r.camino.map((c: Json) => [c.id, c.icon]));
const item = (r: Json, id: string) => r.camino.find((c: Json) => c.id === id);

test("PLA-351 #1: sent back to Diseño after Plan delivered: Diseño live with the time he asked, Plan to redo", () => {
  // 10:57: one note on a Diseño frame; the idea went back to design, Artist works it.
  const r = riel.rielOf(idea("diseno", "trabajando", { diseno: { answer: answer("cambios", 87) } }), fmt);
  assert.deepEqual(icons(r), { buzon: "done", entendido: "done", investigacion: "done", diseno: "live", plan: "redo", lista: "todo" });
  assert.equal(item(r, "diseno").time, "10:57", "the time he asked, not 09:47");
  assert.equal(item(r, "plan").time, null, "no old 09:50 on a stop to redo");
  assert.match(item(r, "diseno").tip, /se rehace con los cambios que pediste a las 10:57/);
  assert.match(item(r, "plan").tip, /por rehacer: lo entregado a las 09:50/);
  assert.equal(item(r, "entendido").line, "solid");
  assert.equal(item(r, "investigacion").line, "dash", "into a stop being worked, as for any live stop");
  assert.equal(item(r, "diseno").line, "dash", "nothing solid into a stop to redo");
  assert.equal(r.toca, 0, "Artist has it: nothing waits for him");
});

test("PLA-351 #2: once Artist delivers Diseño again it is done with the new time; Plan never keeps its old check", () => {
  const D2 = 120; // 11:30
  // Still at design (Artist delivered, the stage not moved yet): Plan is ahead, to redo.
  const still = riel.rielOf(idea("diseno", "quieta", { diseno: { at: at(D2) } }), fmt);
  assert.equal(item(still, "diseno").icon, "done");
  assert.equal(item(still, "diseno").time, "11:30");
  assert.equal(item(still, "plan").icon, "redo");
  // Moved on to Plan: the PO redoes it (live), or it waits on him (you); never done at 09:50.
  const working = riel.rielOf(idea("plan", "trabajando", { diseno: { at: at(D2) } }), fmt);
  assert.equal(item(working, "diseno").icon, "done");
  assert.equal(item(working, "plan").icon, "live");
  assert.notEqual(item(working, "plan").time, "09:50");
  const waits = riel.rielOf(idea("plan", "espera", { diseno: { at: at(D2) } }), fmt);
  assert.equal(item(waits, "plan").icon, "you");
  // And Plan delivered again after Diseño: done with its new time.
  const redone = riel.rielOf(idea("plan", "quieta", { diseno: { at: at(D2) }, plan: { at: at(D2 + 10) } }), fmt);
  assert.equal(item(redone, "plan").icon, "done");
  assert.equal(item(redone, "plan").time, "11:40");
});

test("PLA-351 #3: Entendido «Corregir», Investigación changes or an option, and Plan changes read the same way", () => {
  const e = riel.rielOf(idea("entendido", "trabajando", { entendido: { answer: answer("corregir", 60) } }), fmt);
  assert.deepEqual(icons(e), { buzon: "done", entendido: "live", investigacion: "redo", diseno: "redo", plan: "redo", lista: "todo" });
  for (const verdict of ["cambios", "opcion"]) {
    const r = riel.rielOf(idea("investigacion", "cola", { investigacion: { answer: answer(verdict, 60) } }), fmt);
    assert.deepEqual(icons(r), { buzon: "done", entendido: "done", investigacion: "live", diseno: "redo", plan: "redo", lista: "todo" }, verdict);
  }
  const p = riel.rielOf(idea("plan", "trabajando", { plan: { answer: answer("cambios", 60) } }), fmt);
  assert.deepEqual(icons(p), { buzon: "done", entendido: "done", investigacion: "done", diseno: "done", plan: "live", lista: "todo" });
  // «Me gusta» is not a send-back.
  const ok = riel.rielOf(idea("plan", "trabajando", { diseno: { answer: answer("ok", 60) } }), fmt);
  assert.equal(item(ok, "diseno").icon, "done");
});

test("PLA-351 #4: an idea never sent back draws its rail as before", () => {
  // Working at Diseño, nothing delivered there yet.
  const r = riel.rielOf(idea("diseno", "trabajando", { diseno: { delivered: false, at: null }, plan: { delivered: false, at: null } }), fmt);
  assert.deepEqual(icons(r), { buzon: "done", entendido: "done", investigacion: "done", diseno: "live", plan: "todo", lista: "todo" });
  assert.equal(item(r, "investigacion").time, "09:40");
  // Waiting on him at Plan, delivered.
  const w = riel.rielOf(idea("plan", "espera"), fmt);
  assert.equal(item(w, "plan").icon, "you");
  assert.equal(item(w, "diseno").icon, "done");
});

test("PLA-351 #5: the to-redo words are plain Spanish with an English twin", () => {
  const es = words.FICHA_RIEL_WORDS.es;
  const en = words.FICHA_RIEL_WORDS.en;
  assert.equal(es.redo("Plan", "09:50"), "Plan · por rehacer: lo entregado a las 09:50 se rehace después de tus cambios");
  assert.equal(es.redoing("Diseño", "10:57"), "Diseño · se rehace con los cambios que pediste a las 10:57");
  assert.match(en.redo("Plan", null), /to redo/);
  assert.match(en.redoing("Design", null), /being redone/);
});
