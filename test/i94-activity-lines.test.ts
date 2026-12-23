// PLA-I94-5: the initiative's activity as the owner reads it (src/api/idea-activity.ts lineOf). Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lineOf, type LineIn } from "../src/api/idea-activity.js";

const ev = (x: Partial<LineIn>): LineIn => ({ type: "task.status", payload: {}, owner: false, system: false, isInit: false, n: 2, steps: 4, pr: null, ...x });

test("I94-5: a step's moves read as plain lines naming its place, never its key", () => {
  assert.deepEqual(lineOf(ev({ payload: { from: "Ready", to: "In progress" } })), { text: "Empezó el paso 2", machine: false, pr: null });
  assert.deepEqual(lineOf(ev({ payload: { from: "In progress", to: "In review" }, pr: 306 })), { text: "Entregó el paso 2 · PR #306", machine: false, pr: 306 });
  assert.equal(lineOf(ev({ payload: { from: "In review", to: "Merged" }, owner: true }))!.text, "Aceptaste el paso 2");
  assert.equal(lineOf(ev({ payload: { from: "In review", to: "Ready" }, owner: true }))!.text, "Pediste cambios en el paso 2");
  assert.equal(lineOf(ev({ type: "probador.returned", payload: { error: "una prueba del menú falló" }, n: 1 }))!.text, "Le regresó el paso 1 a Taller: una prueba del menú falló");
  // A reason that carries a key or a branch is left out rather than shown.
  assert.equal(lineOf(ev({ type: "probador.returned", payload: { error: "ABC-12 on jl/x failed" }, n: 1 }))!.text, "Le regresó el paso 1 a Taller");
  assert.equal(lineOf(ev({ type: "task.created", isInit: true, n: null }))!.text, "Creó la iniciativa con 4 pasos");
  assert.equal(lineOf(ev({ type: "task.created", isInit: true, n: null, payload: { steps: 3 } }))!.text, "Creó la iniciativa con 3 pasos", "the count it was born with");
  // Only a change request reads as one; any other note of his (a move, a blocker resolved) is a note.
  assert.equal(lineOf(ev({ type: "note", owner: true, payload: { text: "Cambios: x", owner_changes: "x" } }))!.text, "Pediste cambios en el paso 2");
  assert.equal(lineOf(ev({ type: "note", owner: true, payload: { text: "Lo muevo a Backlog" } }))!.text, "Dejaste una nota en el paso 2");
  assert.equal(lineOf(ev({ type: "note", owner: true, payload: { text: "Resuelto", blocker_id: "b1" } }))!.text, "Dejaste una nota en el paso 2");
  assert.equal(lineOf(ev({ type: "pr.merged", payload: { by: "auto", number: 9 } }))!.text, "El paso 2 se aceptó solo, con las pruebas en verde");
});

test("I94-5: Plania's own machinery is marked machine; a person's unknown event says nothing", () => {
  for (const type of ["claim.acquired", "claim.expired", "wake.queued", "run.ended", "pr.status_drift", "verify.started", "probador.started", "task.updated"]) assert.equal(lineOf(ev({ type, system: true }))!.machine, true, type);
  assert.equal(lineOf(ev({ type: "verify.done", payload: { pass: true } }))!.machine, true, "a green check is a notice");
  assert.equal(lineOf(ev({ type: "verify.done", payload: { pass: false } }))!.machine, false, "a red one matters");
  assert.equal(lineOf(ev({ type: "probador.pass", payload: { ok: true } }))!.machine, true);
  assert.equal(lineOf(ev({ type: "something.new" })), null);
  for (const type of ["claim.acquired", "task.status", "pr.merged", "verify.done", "note"]) {
    const l = lineOf(ev({ type, payload: { to: "In progress", pass: true } }));
    if (l) assert.doesNotMatch(l.text, /[A-Z]{2,}-\d|sandbox/, type);
  }
});
