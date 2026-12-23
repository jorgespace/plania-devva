// PLA-I53-3: a ticket's stage on the floor. The stage comes from the server (etapa, PLA-I53-2); lib/etapas.ts places
// it at its station and gives the card's word and colour. Pure; no browser, no database. Fake names only.
//   #1  each stage stands at its station, with the card's word from the Design doc
import assert from "node:assert/strict";
import { test } from "node:test";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/etapas.ts");

type Json = Record<string, any>;
const etapa = (id: string, patch: Json = {}): Json => ({ etapa: id, qa: null, holder: null, live: false, since: "2026-11-15T19:00:00Z", ci: null, reason: null, ...patch });

test("I53-3 #1: each stage stands at its station, with the card's word from the Design doc", () => {
  const want: Record<string, [string, string]> = {
    despues: ["por", "Después"],
    lista: ["por", "Lista para empezar"],
    en_espera: ["por", "En espera"],
    pospuesto: ["por", "Pospuesto a propósito"],
    bloqueado: ["por", "Bloqueado"],
    construyendo: ["taller", "Construyendo"],
    sin_dueno: ["taller", "Sin dueño"],
    en_revision: ["rev", "En revisión"],
    te_toca: ["toca", "Te toca"],
    integrado: ["hecho", "Integrado"],
    publicado: ["hecho", "Publicado"],
    hecho: ["hecho", "Hecho"],
  };
  for (const [id, [col, word]] of Object.entries(want)) {
    assert.equal(lib.columnOf(etapa(id)), col, id);
    assert.equal(lib.wordOf(etapa(id)), word, id);
  }
  assert.equal(lib.columnOf(etapa("devuelto")), "taller");
  assert.equal(lib.wordOf(etapa("devuelto", { live: true })), "Devuelto · arreglando");
  assert.equal(lib.wordOf(etapa("devuelto", { live: false })), "Devuelto · espera arreglo", "says arreglando only while someone is on it");
  assert.equal(lib.wordOf(etapa("en_qa", { qa: "running" })), "En QA · probando");
  assert.equal(lib.wordOf(etapa("en_qa", { qa: "queued" })), "En QA · en cola");
  assert.equal(lib.toneOf(etapa("en_qa", { qa: "queued" })), "pending");
});
