// PLA-I106-2: the two readings of a text an agent wrote (ui/src/lib/ficha-texto.ts): «Para probarlo» as numbered
// steps, and an address as a named link. Pure, no browser.
import assert from "node:assert/strict";
import { test } from "node:test";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const { stepsOf, linkParts, linkName, prNumberOf } = await load("lib/ficha-texto.ts");

test("PLA-I106-2: several sentences become steps; one sentence stays one", () => {
  assert.deepEqual(stepsOf("Abre la caja y cobra una venta. Pide el recibo por correo. ¿Llegó? Entonces está bien."), ["Abre la caja y cobra una venta.", "Pide el recibo por correo.", "¿Llegó?", "Entonces está bien."]);
  assert.deepEqual(stepsOf("Abre Mayor o menor con dos equipos, empieza la partida y mira la parte de arriba: lees en qué vuelta vas."), ["Abre Mayor o menor con dos equipos, empieza la partida y mira la parte de arriba: lees en qué vuelta vas."]);
  // A semicolon or a colon does not end a sentence: the half after it would read as a step that starts mid-phrase.
  assert.equal(stepsOf("Juega con un equipo de una persona; en el de dos, mira el aro.").length, 1);
  assert.deepEqual(stepsOf("Espera… Luego abre la mesa."), ["Espera…", "Luego abre la mesa."]);
  assert.deepEqual(stepsOf("Di «listo». Después cierra."), ["Di «listo».", "Después cierra."]);
  assert.deepEqual(stepsOf("  "), []);
  assert.deepEqual(stepsOf(null), []);
  assert.deepEqual(stepsOf("Una sola."), ["Una sola."]);
});

test("PLA-I106-2: an address, a decimal and an abbreviation are never cut", () => {
  assert.deepEqual(stepsOf("Cobra $ 120.50 con terminal. Mira el total."), ["Cobra $ 120.50 con terminal.", "Mira el total."]);
  assert.deepEqual(stepsOf("Abre https://example.test/caja.html?venta=1.5 y cobra. Listo."), ["Abre https://example.test/caja.html?venta=1.5 y cobra.", "Listo."]);
  assert.deepEqual(stepsOf("Usa un correo de prueba (p. ej. Ana) y envía. Revisa la bandeja."), ["Usa un correo de prueba (p. ej. Ana) y envía.", "Revisa la bandeja."]);
  assert.deepEqual(stepsOf("Prueba con tarjeta, efectivo, etc. Todo debe cuadrar."), ["Prueba con tarjeta, efectivo, etc. Todo debe cuadrar."]);
  assert.deepEqual(stepsOf("Abre a las 9 a. m. Cierra a las 6 p. m. Revisa el reporte."), ["Abre a las 9 a. m. Cierra a las 6 p. m. Revisa el reporte."]);
  // A number before the period is a sentence end like any other («en la vuelta 2. Luego…»).
  assert.deepEqual(stepsOf("Llega a la vuelta 2. Luego mira el bote."), ["Llega a la vuelta 2.", "Luego mira el bote."]);
  // No capital after the period: not a new sentence.
  assert.equal(stepsOf("Entra a ajustes. luego guarda").length, 1);
});

test("PLA-I106-2: the writer's own structure wins: lines and a written numbering", () => {
  assert.deepEqual(stepsOf("1. Abre la mesa\n2. Empieza la partida\n3. Mira arriba"), ["Abre la mesa", "Empieza la partida", "Mira arriba"]);
  assert.deepEqual(stepsOf("- Abre la mesa. Espera.\n- Mira arriba\n\n"), ["Abre la mesa. Espera.", "Mira arriba"]);
  assert.deepEqual(stepsOf("1. Abre la mesa. Espera a que cargue. 2. Empieza la partida 3) Mira arriba"), ["Abre la mesa. Espera a que cargue.", "Empieza la partida", "Mira arriba"]);
  // Numbers that do not count from 1 at the start are part of the text.
  assert.deepEqual(stepsOf("Juega la vuelta 1. Luego la 2. Mira el bote."), ["Juega la vuelta 1.", "Luego la 2.", "Mira el bote."]);
  assert.deepEqual(stepsOf("1. Solo esto"), ["Solo esto"]);
});

test("PLA-I106-2: an address reads as a named link, never as itself", () => {
  const parts = linkParts("Ya están subidos (https://example.test/pr/345), pero no pude medirlos.");
  assert.deepEqual(parts, [{ text: "Ya están subidos (" }, { text: "PR #345 ↗", href: "https://example.test/pr/345", pr: 345 }, { text: "), pero no pude medirlos." }]);
  assert.equal(parts.map((x: { text: string }) => x.text).join(""), "Ya están subidos (PR #345 ↗), pero no pude medirlos.");
  assert.equal(prNumberOf("https://github.com/acme/app/pull/12"), 12);
  assert.equal(prNumberOf("https://github.com/acme/app/pull/12/files"), 12);
  assert.equal(prNumberOf("https://example.test/pr/7?x=1#top"), 7);
  assert.equal(prNumberOf("https://example.test/prs/7"), null);
  assert.equal(prNumberOf("https://example.test/spull/7"), null);
  assert.equal(linkName("https://www.example.test/docs/mesa?x=1"), "example.test ↗");
  assert.equal(linkName("https://github.com/acme/app/pull/12"), "PR #12 ↗");
  // The sentence's own period, and a bracket the address did not open, stay text.
  assert.deepEqual(linkParts("Mira https://example.test/a."), [{ text: "Mira " }, { text: "example.test ↗", href: "https://example.test/a", pr: null }, { text: "." }]);
  assert.deepEqual(linkParts("https://example.test/wiki/Mesa_(juego) y más")[0], { text: "example.test ↗", href: "https://example.test/wiki/Mesa_(juego)", pr: null });
  // Several, and none.
  assert.equal(linkParts("a https://a.test/pull/1 b http://b.test c").filter((x: { href?: string }) => x.href).length, 2);
  assert.deepEqual(linkParts("sin enlaces"), [{ text: "sin enlaces" }]);
  assert.deepEqual(linkParts(""), []);
  assert.deepEqual(linkParts(null), []);
  // Only web addresses become links.
  assert.deepEqual(linkParts("javascript:alert(1) y ftp://x.test/a"), [{ text: "javascript:alert(1) y ftp://x.test/a" }]);
  assert.deepEqual(linkParts("https:// roto"), [{ text: "https:// roto" }]);
});
