// PLA-I82-33 (guided test 4): a lesson waiting for approval showed on the Panel as «DECISIÓN … Decidir»; the owner could
// not tell it was a lesson until he opened it. It is labelled «Lección» now, with whose it is and its text.
import assert from "node:assert/strict";
import { test } from "node:test";

const { cosasOf, tipoName } = (await import(new URL("../ui/src/lib/cosas.ts", import.meta.url).href)) as Record<string, any>;

const project = (over: Record<string, unknown> = {}): any => ({
  slug: "tienda",
  title: "Tienda",
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [{ agent: "taller-tienda", role: "taller", template: "taller", state: "idle", now: null, last: null, produced: null, waiting: null }],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 0, in_progress: 0 },
  tablero: { initiatives: [], loose: [], loose_done: 0, done_initiatives: [] },
  pedidos: [],
  ...over,
});
const lesson = (ref: string | null) => ({
  id: "l-1",
  project: "tienda",
  title: "Antes de entregar, correr las pruebas del carrito",
  kind: "leccion",
  options: null,
  actions: ["aprobar", "once", "rechazar"],
  state: null,
  at: "2026-12-01T09:00:00Z",
  ref,
  detail: "De «Carrito»: dijiste «faltaron las pruebas»",
  asker: { agent: "taller-tienda", role: "taller" },
});
const all = (c: any) => c.grupos.flatMap((g: any) => g.cosas);

test("PLA-I82-33: a lesson with no row of its own is a «Lección» row with its text, not a «Decisión»", () => {
  const c = cosasOf({ p: project(), decisions: [lesson(null)], ficha: { ideas: [], promoted: [] } });
  const row = all(c).find((x: any) => x.decisions.includes("l-1"));
  assert.equal(row.tipo, "leccion");
  assert.equal(tipoName("leccion", "es"), "Lección");
  assert.match(row.cap, /^LECCIÓN DE TALLER$/);
  assert.equal(row.title, "Antes de entregar, correr las pruebas del carrito");
  assert.equal(row.palanca.label, "Revisar la lección");
  assert.doesNotMatch(JSON.stringify(row), /Decisión|DECISIÓN|"Decidir"/);
});

test("PLA-I82-33: a lesson on one of an initiative's steps labels that row a lesson, with the lesson's text", () => {
  const p = project({
    tablero: {
      initiatives: [{ key: "TND-I1", title: "Carrito", status: "Active", done: 0, total: 1, tickets: [{ key: "TND-1", title: "Carrito", status: "Ready", phase: 1, parent_key: "TND-I1", etapa: { etapa: "en_fila", qa: null, holder: null, live: false, since: "2026-11-30T10:00:00Z", ci: null, reason: null } }] }],
      loose: [],
      loose_done: 0,
      done_initiatives: [],
    },
  });
  const c = cosasOf({ p, decisions: [lesson("TND-1")], ficha: { ideas: [], promoted: [] } });
  const row = all(c).find((x: any) => x.decisions.includes("l-1"));
  assert.ok(row, "the lesson is on a row");
  assert.doesNotMatch(String(row.cap), /DECISI[OÓ]N/i, row.cap);
  if (row.tipo === "leccion") assert.match(row.cap, /LECCIÓN/);
  else {
    assert.match(row.cap, /LECCIÓN DE TALLER/);
    assert.equal(row.espera, "Antes de entregar, correr las pruebas del carrito");
  }
  assert.equal(row.palanca.label, "Revisar la lección");
});
