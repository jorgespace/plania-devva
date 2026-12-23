// PLA-I82-27 (guided test 4): «Aceptar» on a delivery whose PR clashed sent it back to Taller with no word on the card,
// and the note was signed by the owner. The server side (Plania as the actor, the message closed as «cambios» by
// plania) is in test/i32-thread-actions.test.ts; this file covers the card's words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { stateText } = (await import(new URL("../ui/src/lib/v2.ts", import.meta.url).href)) as { stateText: (s: { action: string; at: string; result: Record<string, unknown> }, language?: "es" | "en") => string };

test("PLA-I82-27: the card says it is being brought up to date and why", () => {
  const s = { action: "cambios", at: "2026-12-01T10:00:00Z", result: { conflict: true, by: "plania", ticket: "X-1" } };
  const es = stateText(s, "es");
  assert.match(es, /poniendo al día/);
  assert.match(es, /choca con lo último que aceptaste/);
  assert.doesNotMatch(es, /X-1/, "no key");
  assert.match(stateText(s, "en"), /brought up to date/);
  // An owner's own «Pedir cambios» still reads as before.
  assert.equal(stateText({ action: "cambios", at: s.at, result: {} }, "es"), "Cambios pedidos · vuelve al equipo");
});

test("PLA-I82-27: a MERGE_CONFLICT keeps the card in place with that state, not an error; no check mark", () => {
  const acts = readFileSync(new URL("../ui/src/components/corriente/acts.ts", import.meta.url), "utf8");
  assert.match(acts, /e\.code === "MERGE_CONFLICT"\) \{\s*setActed\(/);
  const card = readFileSync(new URL("../ui/src/components/corriente/pendiente.tsx", import.meta.url), "utf8");
  // PLA-299: the done-line moved into DoneLine; the conflict still drops the check mark.
  assert.match(card, /const conflict = !!state\.result\?\.conflict;/);
  assert.match(card, /\{conflict \? "" : "✓ "\}/);
});

test("PLA-I82-27: Plania's return is never counted as the owner's word against QA", () => {
  const qa = readFileSync(new URL("../src/runner/qa.ts", import.meta.url), "utf8");
  assert.match(qa, /result\.by === "plania"\) continue;/);
});
