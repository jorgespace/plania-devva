// PLA-I86-3 «Tres borradores»: the screen's words and pure logic for sketches (ui/src/lib/borradores.ts), the runner's
// queue preview for the sketch lane (ui/src/lib/a-la-vez.ts), with no browser and no store.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as b from "../ui/src/lib/borradores.js";
import * as alv from "../ui/src/lib/a-la-vez.js";
import { SKETCH_SLOTS as SERVER_SLOTS } from "../src/runner/hold.js";
import { isSketchBranch as serverIsSketchBranch, sketchBranchFor } from "../src/runner/sketch-run.js";

test("«Borrador» marks a sketch wherever its run, branch or copy shows, and nothing else", () => {
  assert.equal(b.sketchMark("Lista de favoritas", { lane: "sketch" }, "es"), "Borrador · Lista de favoritas");
  assert.equal(b.sketchMark("", { kind: "borrador" }, "es"), "Borrador");
  assert.equal(b.sketchMark("borrador/mic-1-2", { branch: "borrador/mic-1-2" }, "es"), "Borrador · borrador/mic-1-2");
  assert.equal(b.sketchMark("Lista", { lane: "sketch" }, "en"), "Draft · Lista");
  assert.equal(b.sketchMark("MIC-12", { lane: "work", kind: "ticket", branch: "plania/mic-12" }, "es"), "MIC-12");
  assert.equal(b.runLabel({ lane: "sketch", title: null, ticket: null }, "Un paso", "es"), "Borrador");
  assert.equal(b.runLabel({ lane: "work", title: "CSV", ticket: "X-2" }, "Un paso", "es"), "CSV");
  assert.equal(b.runLabel({ lane: "work", title: null, ticket: null }, "Un paso", "es"), "Un paso");
  // The screen and the server agree on what a sketch's branch is.
  const branch = sketchBranchFor("MIC-IDEA1", 2);
  assert.equal(branch, "borrador/mic-idea1-2");
  assert.equal(b.isSketchBranch(branch), true);
  assert.equal(serverIsSketchBranch(branch), true);
  assert.equal(b.isSketchBranch("plania/mic-idea1"), false);
  assert.equal(b.isSketchBranch(null), false);
});

test("a sketch's title, status words and keep rule", () => {
  assert.equal(b.sketchTitle({ n: 2, angle: "b" }, "es"), "Borrador 2 · Otra forma");
  assert.equal(b.sketchTitle({ n: 1, angle: "z" }, "es"), "Borrador 1");
  assert.equal(b.sketchTitle({ n: 3, angle: "c" }, "en"), "Draft 3 · The boldest");
  const es = b.BORRADOR_WORDS.es;
  for (const s of ["queued", "running", "done", "failed", "stopped", "kept", "discarded"] as const) assert.ok(es.status[s] && b.BORRADOR_WORDS.en.status[s], s);
  assert.equal(b.canKeep({ status: "open" }, { status: "done" }), true);
  assert.equal(b.canKeep({ status: "open" }, { status: "running" }), false);
  assert.equal(b.canKeep({ status: "kept" }, { status: "done" }), false);
  assert.deepEqual(b.pinsOf("  El corazón es chico \r\n\n Falta el precio\n"), ["El corazón es chico", "Falta el precio"]);
  // Words the owner reads: plain Spanish, no ticket keys, branch names or the word sandbox.
  const text = JSON.stringify(es);
  assert.doesNotMatch(text, /sandbox|PLA-|borrador\//i);
});

test("«Qué va a pasar»: its sections in order, the dry run's rows with changed tables first", () => {
  const record: b.WhatHappensRead = {
    id: "w1",
    key: "MIC-DEL",
    kind: "behaviour",
    fixed: ["deleting_data"],
    changes: "Cambia cómo se borran los clientes.",
    worst_case: "Se pierden datos guardados.",
    undo: "Se vuelve atrás desde la copia de seguridad.",
    dry_run: { status: "done", database: "x_ensayo", tables: [{ table: "public.visits", before: 40, after: 40 }, { table: "public.clients", before: 120, after: 95 }, { table: "public.new", before: null, after: 0 }], changed: 2, note: "Ensayado en una copia." },
    service_check: { service: "WhatsApp", twin: false, ok: null, note: "WhatsApp todavía no tiene gemelo." },
    created_at: "2026-12-03T10:00:00Z",
  };
  assert.deepEqual(b.whatHappensSections(record, "es").map((s) => s.title), ["Qué cambia", "Lo peor que puede pasar", "Cómo se deshace", "Ensayo en una copia de tus datos", "Conexión de prueba"]);
  assert.deepEqual(b.whatHappensSections({ ...record, dry_run: null, service_check: null }, "en").map((s) => s.title), ["What changes", "The worst that can happen", "How to undo it"]);
  assert.deepEqual(b.dryRunRows(record.dry_run, "es"), [
    { table: "public.clients", before: "120", after: "95", changed: true },
    { table: "public.new", before: "—", after: "0", changed: true },
    { table: "public.visits", before: "40", after: "40", changed: false },
  ]);
  assert.deepEqual(b.dryRunRows(null), []);
});

test("the queue preview: a sketch waits only for the other sketches and the plan, never the project's limit", () => {
  assert.equal(alv.SKETCH_SLOTS, SERVER_SLOTS);
  const team = [{ agent: "taller-x", role: "taller" }] as never;
  const q = (id: string, lane: string) => ({ run_id: id, agent: "taller-x", lane, ticket: null, title: null, kind: lane === "sketch" ? "borrador" : "ticket", waited_min: 1, held_code: null, held_detail: null, weight: 1 });
  const view = (sketch: number, pct: number) =>
    ({
      limits: { max_concurrent: 1, consulta_slots: 1, max_per_agent: 1, serialize_areas: false },
      live: { work: 1, consulta: 0, sketch },
      ceiling: { max: 1, live: 1, live_other_projects: 0, reserved: 0, capacity: 12 },
      plan: { pct, guard: 70, state: "ok", override: false, est_pct: 1, live_weight: 0 },
      queue: [q("s1", "sketch"), q("s2", "sketch"), q("w1", "work")],
      seats: [{ agent: "taller-x", max_parallel: null, cap: 1, live: [{ run_id: "l1" }], queued: 1 }],
    }) as never;
  let r = view(1, 10);
  let p = alv.previewAdmission(r, alv.countsOf(r, team)!, team, "MiCasa", "es");
  assert.equal(p.verdicts[0]!.starts, true, "the project and the machine are full, the sketch still starts");
  assert.equal(p.verdicts[1]!.starts, true);
  assert.notEqual(p.verdicts[2]!.starts, true, "ordinary work still waits");
  r = view(2, 10);
  p = alv.previewAdmission(r, alv.countsOf(r, team)!, team, "MiCasa", "es");
  assert.equal(p.verdicts[0]!.starts, true);
  assert.equal(p.verdicts[1]!.code, "project_cap");
  assert.equal(p.verdicts[1]!.text, "Borrador esperando: ya hay 3 borradores armándose");
  r = view(0, 69.5);
  p = alv.previewAdmission(r, alv.countsOf(r, team)!, team, "MiCasa", "es");
  assert.equal(p.verdicts[0]!.code, "plan");
});
