// PLA-101 (guided test PLA-86): Pedir's confirmation says «al PO» (F-26). (F-23's phone stage went with the
// before-and-after pair in PLA-I109; the change's gallery shows phone photos at a phone's width.)
import assert from "node:assert/strict";
import { test } from "node:test";

const { askedLine } = (await import(new URL("../ui/src/lib/edificio.ts", import.meta.url).href)) as { askedLine: (r: Record<string, unknown>, p?: string) => string };

test("PLA-101 #2: «Le llegó al PO de Mianovia», never «a el»", () => {
  const base = { key: "MIA-40", title: "x", po: "po-mianovia", mode: "ya", woke: null };
  assert.equal(askedLine({ ...base, wake: "queued" }, "Mianovia"), "Le llegó al PO de Mianovia; lo toma en su turno.");
  assert.equal(askedLine({ ...base, wake: "busy" }), "Le llegó al PO; lo toma al terminar lo que corre.");
  assert.equal(askedLine({ ...base, wake: "off", woke: { woke: true, reason: "", ticket: null, summary: "" } }, "Mianovia"), "Le llegó al PO de Mianovia y ya está en ello.");
});
