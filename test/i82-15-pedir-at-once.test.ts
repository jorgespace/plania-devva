// PLA-I82-15 (guided test 4): Pedir took 8 to 20 s with only «Enviando…»; Marca's «Pedírselo a Taller» showed nothing
// for about 8 s. Pedir now clears the box and confirms at once (the answer replaces the line when it arrives, a failure
// puts the words back), and both Marca buttons say they are sending while the request is on its way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const lib = (f: string) => new URL(`../ui/src/lib/${f}`, import.meta.url).href;
const { onItsWayLine, restoreText } = (await import(lib("pedir-envio.ts"))) as typeof import("../ui/src/lib/pedir-envio.js");
const { MARCA_WORDS } = (await import(lib("marca.ts"))) as { MARCA_WORDS: Record<"es" | "en", { sheet: { send: string; sending: string } }> };
const { ESTILO_WORDS } = (await import(lib("estilo.ts"))) as { ESTILO_WORDS: Record<"es" | "en", { send: { go: string; going: string } }> };
const src = (f: string) => readFileSync(new URL(`../ui/src/components/corriente/${f}`, import.meta.url), "utf8");

test("PLA-I82-15: the line shown the moment Pedir is pressed names the request, not a key", () => {
  assert.equal(onItsWayLine("Que el cliente pague en dos partes. Con abonos.", false, "es"), "Tu pedido «Que el cliente pague en dos partes» va en camino al PO…");
  assert.equal(onItsWayLine("¿Cuántos clientes pagan con tarjeta?", true, "es"), "Tu pregunta «¿Cuántos clientes pagan con tarjeta?» va en camino al PO…");
  assert.match(onItsWayLine("Pay in two parts", false, "en"), /^Your request «Pay in two parts» is on its way/);
});

test("PLA-I82-15: a failed send puts the words back, unless the owner already typed new ones", () => {
  assert.equal(restoreText("mi pedido", ""), "mi pedido");
  assert.equal(restoreText("mi pedido", "  "), "mi pedido");
  assert.equal(restoreText("mi pedido", "otro"), "otro");
});

// The order inside submit: the box is cleared and the pending line set before the request is awaited.
function beforeAwait(file: string, call: string): string {
  const s = src(file);
  const at = s.indexOf(call);
  assert.ok(at > 0, `${file} calls ${call}`);
  const start = s.lastIndexOf("const submit = async", at);
  return s.slice(start, at);
}

test("PLA-I82-15: Pedir's page clears and confirms before it waits for the server", () => {
  const head = beforeAwait("pedir.tsx", "await onAsk(");
  assert.match(head, /setSent\(\{ text: onItsWayLine\(/);
  assert.match(head, /setText\(""\)/);
  assert.match(head, /setFiles\(\[\]\)/);
  const s = src("pedir.tsx");
  assert.match(s, /setText\(\(now\) => restoreText\(input\.text, now\)\)/, "a failure restores the words");
});

test("PLA-I82-15: the Pedir bar clears and confirms before it waits for the server", () => {
  const head = beforeAwait("pedir-bar.tsx", "await onAsk(");
  assert.match(head, /setSaid\(\{ text: onItsWayLine\(/);
  assert.match(head, /setText\(""\)/);
  assert.match(src("pedir-bar.tsx"), /setText\(\(now\) => restoreText\(sentText, now\)\)/);
});

test("PLA-I82-15: both Marca buttons say they are sending while the request is on its way", () => {
  for (const l of ["es", "en"] as const) {
    assert.ok(MARCA_WORDS[l].sheet.sending && MARCA_WORDS[l].sheet.sending !== MARCA_WORDS[l].sheet.send);
    assert.ok(ESTILO_WORDS[l].send.going && ESTILO_WORDS[l].send.going !== ESTILO_WORDS[l].send.go);
  }
  assert.match(src("marca.tsx"), /\{busy \? w\.sheet\.sending : w\.sheet\.send\}/);
  assert.match(src("marca-estilo.tsx"), /\{sending \? w\.send\.going : w\.send\.go\}/);
});
