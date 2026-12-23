// PLA-I86-11 (fork PLA-I3-17): the new screen's words and pure logic (ui/src/lib/pantalla.ts, ui/src/lib/pantalla-words.ts), with no browser
// and no store: the setting's nav, «Antes de empezar» with its sketches and no approve-all, Publicar's database warning and undo,
// Borrar's name and code, «Parar todo»'s list, the header lines, pins, and that no ticket key or branch reaches a word.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as s from "../ui/src/lib/pantalla.js";
import { PANTALLA_WORDS } from "../ui/src/lib/pantalla-words.js";
import type { RoundRead, WhatHappensRead } from "../ui/src/lib/borradores.js";

type Antes = Extract<s.CardFacts, { kind: "antes" }>;
const sk = (id: string, n: number, status: "done" | "running", summary = `Borrador en borrador/mic-12-${n}`) => ({ id, n, angle: "simple", branch: `borrador/mic-12-${n}`, status, summary, output: null, diff: null, run_id: null, worktree: null, ended_at: null });
// PLA-I93: the card only carries an open sketch round now (El mundo's behaviours went with it).
const roundOf = (sketches: ReturnType<typeof sk>[]) => ({ id: "r1", key: "MIC-12", status: "open", count: 3, kept: null, pins: [], planner_run_id: null, created_at: "", closed_at: null, sketches }) as unknown as RoundRead;
const antes = (over: Partial<Antes> = {}): Antes => ({
  kind: "antes",
  id: "a-1",
  project: "mic",
  project_title: "Micasa",
  key: "MIC-12",
  title: "Lista de favoritas",
  what_happens: null,
  round: roundOf([sk("s1", 1, "done"), sk("s2", 2, "done")]),
  ...over,
});
const undo = (over: Partial<s.UndoFacts> = {}): s.UndoFacts => ({ data_changes: 0, service: null, manual_rollback: false, env: "prod", ...over });

test("check 5 (PLA-373): one screen, its nav is Proyectos then Te toca, none of them the home", () => {
  const nav = s.screenNav("es");
  assert.deepEqual(
    nav.map((n) => n.to),
    ["/ceo", "/te-toca"],
  );
  assert.deepEqual(
    nav.map((n) => n.label),
    ["Proyectos", "Te toca"],
  );
  // The home stays Inicio: no place of the nav takes "/".
  assert.ok(!nav.some((n) => n.to === "/"));
  assert.deepEqual(
    s.screenNav("en").map((n) => n.place),
    ["compania", "teToca"],
  );
});

test("check 2: no word anywhere offers to approve everything at once", () => {
  for (const lang of ["es", "en"] as const) {
    const all = JSON.stringify(PANTALLA_WORDS[lang]).toLowerCase();
    for (const banned of ["aprobar todo", "aprobar todos", "aceptar todo", "approve all", "accept all", "todos a la vez"]) assert.ok(!all.includes(banned), `${lang}: ${banned}`);
  }
});

test("«Antes de empezar» shows «Qué va a pasar» and the open round's finished sketches with their own keep", () => {
  const wh: WhatHappensRead = { id: "w", key: "MIC-12", kind: "payments", fixed: ["payments"], changes: "Cobra con tarjeta (MIC-12)", worst_case: "Un cobro doble", undo: "Se devuelve", dry_run: null, service_check: null, created_at: "2026-12-03T10:00:00Z" };
  const round = roundOf([sk("s1", 1, "done"), sk("s2", 2, "running")]);
  const v = s.antesCard(antes({ what_happens: wh, round }), "es");
  assert.equal(v.whatHappens!.title, PANTALLA_WORDS.es.whatHappens);
  assert.ok(v.whatHappens!.sections.length >= 3);
  assert.deepEqual(v.borradores!.sketches.map((x) => x.id), ["s1"]);
  assert.equal(v.borradores!.sketches[0]!.keep, PANTALLA_WORDS.es.keep);
});

test("check 3: Publicar shows the database warning and whether the release can be undone; Deshacer shows only when it can", () => {
  const pub = (u: s.UndoFacts) => s.publicarCard({ kind: "publicar", id: "r-mic", project: "mic", project_title: "Micasa", steps: 2, undo: u, from: "plania2", into: "main" }, "es");
  const data = pub(undo({ data_changes: 3, service: "vercel" }));
  assert.equal(data.dbWarning, "Cambia la base de datos: lleva 3 cambios de datos.");
  assert.equal(data.canUndo, false);
  assert.equal(data.undo, PANTALLA_WORDS.es.cannotUndoData);
  const plain = pub(undo({ service: "vercel" }));
  assert.equal(plain.dbWarning, null);
  assert.equal(plain.canUndo, true);
  assert.equal(plain.undo, PANTALLA_WORDS.es.canUndo);
  assert.equal(pub(undo({ manual_rollback: true })).undo, PANTALLA_WORDS.es.canUndoManual);
  const unknown = pub(undo({ service: "fly" }));
  assert.equal(unknown.canUndo, false);
  assert.equal(unknown.undo, PANTALLA_WORDS.es.cannotUndoService);
  // An empty release still says whether it can be undone.
  assert.ok(pub(undo()).undo.length > 0);

  const at = "2026-12-03T10:00:00Z";
  const now = Date.parse("2026-12-03T10:05:00Z");
  const des = (u: s.UndoFacts) => s.deshacerCard({ kind: "deshacer", id: "u-1", project: "mic", project_title: "Micasa", at, undo: u }, now, "es");
  assert.equal(des(undo({ data_changes: 1, service: "vercel" })), null);
  assert.equal(des(undo({ service: "fly" })), null);
  const ok = des(undo({ service: "netlify" }))!;
  assert.equal(ok.act, PANTALLA_WORDS.es.undo);
  assert.match(ok.lead, /5 min/);
});

test("Siempre me pregunta: deleting data asks for the name and a code before Borrar, and has no plain Aceptar", () => {
  const card = (fixed: s.CardFacts extends infer C ? C extends { kind: "siempre"; fixed: infer F } ? F : never : never) =>
    s.siempreCard({ kind: "siempre", id: "m-123", project: "mic", project_title: "Micasa", key: "MIC-7", title: "Borrar cuentas viejas (MIC-7)", fixed, actions: ["fusionar", "cambios"], branch: "jl/mic-7" }, "es");
  const del = card(["deleting_data"]);
  assert.equal(del.borrar!.name, "Borrar cuentas viejas");
  assert.equal(del.borrar!.code, s.deleteCode("m-123"));
  assert.match(del.borrar!.code, /^[A-Z0-9]{4}$/);
  assert.deepEqual(del.acts.map((a) => a.action), ["cambios"]);
  assert.deepEqual(del.why, [PANTALLA_WORDS.es.fixedWhy.deleting_data]);
  const pay = card(["payments"]);
  assert.equal(pay.borrar, null);
  assert.deepEqual(pay.acts.map((a) => a.action), ["fusionar", "cambios"]);
  // The code is the same on both sides and differs between cards.
  assert.equal(s.deleteCode("m-123"), s.deleteCode("m-123"));
  assert.notEqual(s.deleteCode("m-123"), s.deleteCode("m-124"));
  const code = s.deleteCode("m-123");
  assert.equal(s.deleteConfirmed({ name: "borrar  CUENTAS viejas", code: code.toLowerCase() }, "Borrar cuentas viejas", "m-123"), true);
  assert.equal(s.deleteConfirmed({ name: "Borrar cuentas", code }, "Borrar cuentas viejas", "m-123"), false);
  assert.equal(s.deleteConfirmed({ name: "Borrar cuentas viejas", code: "ZZZZ" }, "Borrar cuentas viejas", "m-123"), false);
  assert.equal(s.deleteConfirmed({ name: "", code }, "", "m-123"), false);
  // Accents aside.
  assert.equal(s.deleteConfirmed({ name: "Sesion unica", code: s.deleteCode("x") }, "Sesión única", "x"), true);
});

test("Listo para ver: the decision's own accept and Pedir cambios, never both accepts", () => {
  const v = s.listoCard({ kind: "listo", id: "m-1", project: "mic", project_title: "Micasa", key: "MIC-3", title: "Exportar a CSV", actions: ["fusionar", "aceptar", "cambios"], preview_url: "https://x" }, "es");
  assert.deepEqual(v.acts.map((a) => a.action), ["fusionar", "cambios"]);
  assert.equal(v.acts[0]!.label, PANTALLA_WORDS.es.accept);
  assert.equal(v.previewLabel, PANTALLA_WORDS.es.seeIt);
  assert.equal(s.listoCard({ kind: "listo", id: "m-1", project: "mic", project_title: "Micasa", key: "K-1", title: "x", actions: ["aceptar"], preview_url: null }, "es").previewLabel, null);
});

test("Te toca groups the cards in three kinds, in order; a question is in Siempre me pregunta", () => {
  const cards: s.CardFacts[] = [
    { kind: "pregunta", id: "q-1", project: "mic", project_title: "Micasa", key: "MIC-1", question: "¿Qué proveedor de pagos uso?", options: [{ n: 1, label: "Sí" }] },
    antes(),
    { kind: "listo", id: "m-1", project: "mic", project_title: "Micasa", key: "MIC-3", title: "CSV", actions: ["aceptar"], preview_url: null },
  ];
  const g = s.teTocaGroups(cards, "es");
  assert.deepEqual(g.map((x) => x.place), ["antes", "listo", "siempre"]);
  assert.deepEqual(g.map((x) => x.title), ["Antes de empezar", "Listo para ver", "Siempre me pregunta"]);
  assert.equal(s.teTocaHead([], "es"), PANTALLA_WORDS.es.teTocaEmpty);
  assert.deepEqual(s.teTocaGroups([], "es"), []);
});

test("check 1 words: «Parar todo» lists who stopped on what and «Pensarlo mejor»; a second press says nothing was working", () => {
  const lines = s.stopLines(
    {
      stopped: [
        { kind: "run", who: "Taller", what: "Lista de favoritas", project: "Micasa" },
        { kind: "queued", who: null, what: null, project: "Micasa" },
        { kind: "thinking", what: "¿Qué proveedor elijo?", project: "Micasa" },
      ],
    },
    "es",
  );
  assert.equal(lines[0], PANTALLA_WORDS.es.stopDone(3));
  assert.ok(lines.some((l) => l.includes("Taller") && l.includes("Lista de favoritas")));
  assert.ok(lines.some((l) => l.includes("¿Qué proveedor elijo?") && l.includes("Pensarlo mejor")));
  assert.deepEqual(s.stopLines({ stopped: [] }, "es"), [PANTALLA_WORDS.es.stopNothing]);
  assert.ok(s.stopLines({ stopped: [] }, "en")[0]!.length > 0);
});

test("the header: the plan's window and week, and «Nada atascado · revisado hace N s» or who things wait for", () => {
  assert.equal(s.planLine({ five_hour_pct: 42.4, seven_day_pct: 18, resets_at: null, state: "ok" }, "es").tone, "ok");
  assert.match(s.planLine({ five_hour_pct: 42.4, seven_day_pct: 18, resets_at: null, state: "ok" }, "es").text, /42%.*18%/);
  const stop = s.planLine({ five_hour_pct: 100, seven_day_pct: 60, resets_at: "2026-12-03T15:00:00Z", state: "stopped" }, "es", "UTC");
  assert.equal(stop.tone, "stop");
  assert.match(stop.text, /15:00/);
  assert.equal(s.planLine(null, "es").tone, "idle");

  const now = Date.parse("2026-12-03T10:00:40Z");
  assert.equal(s.watchLine({ checked_at: "2026-12-03T10:00:00Z", nobody: [] }, now, "es").text, PANTALLA_WORDS.es.calm(PANTALLA_WORDS.es.seconds(40)));
  const stuck = s.watchLine({ checked_at: "2026-12-03T10:00:00Z", nobody: [{ project: "Micasa", title: "x", who: "Taller" }, { project: "Micasa", title: "y", who: null }] }, now, "es");
  assert.equal(stuck.stuck, true);
  assert.equal(stuck.detail, `${PANTALLA_WORDS.es.stuckFor(1, "Taller")} · ${PANTALLA_WORDS.es.stuckNobody(1)}`);
  assert.equal(s.watchLine({ checked_at: null, nobody: [] }, now, "es").text, PANTALLA_WORDS.es.calmUnknown);
  assert.equal(s.stoppedLine({ paused: false, since: null }, "es"), null);
  assert.equal(s.stoppedLine({ paused: true, since: null }, "es"), PANTALLA_WORDS.es.stoppedNoClock);
});

test("check 4: no ticket key or branch name reaches any word the screen builds", () => {
  const KEY = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+(?:-\d+)*\b/;
  const BRANCHES = ["jl/pla-i3-17", "plania/mic-12", "borrador/mic-12-1", "feat/login", "plania2", "sandbox"];
  const dirty = "Lista PLA-I3-17 de favoritas (MIC-12) en jl/pla-i3-17";
  const cards: s.CardFacts[] = [
    antes({ title: dirty, project_title: "Micasa MIC-IDEA3", round: roundOf([sk("s1", 1, "done", "Guarda MIC-12 en plania/mic-12")]) }),
    { kind: "listo", id: "m-1", project: "mic", project_title: "Micasa", key: "PLA-I3-17", title: dirty, actions: ["fusionar", "cambios"], preview_url: "https://x", branch: "jl/pla-i3-17" },
    { kind: "siempre", id: "m-2", project: "mic", project_title: "Micasa", key: "PLA-I3-17", title: dirty, fixed: ["deleting_data", "payments", "sign_in", "releases"], actions: ["fusionar", "cambios"], branch: "jl/pla-i3-17" },
    { kind: "publicar", id: "r-mic", project: "mic", project_title: "Micasa (PLA-I3-17)", steps: 3, undo: undo({ data_changes: 2, env: "sandbox" }), from: "plania2", into: "main", env_name: "sandbox" },
    { kind: "deshacer", id: "u-1", project: "mic", project_title: "Micasa PLA-12", at: "2026-12-03T10:00:00Z", undo: undo({ service: "vercel", env: "sandbox" }) },
    { kind: "pregunta", id: "q-2", project: "mic", project_title: "Micasa", key: "PLA-I3-17", question: `Una duda sobre ${dirty}`, options: [{ n: 1, label: "Reintentar PLA-I3-17" }] },
  ];
  const outputs: unknown[] = [];
  for (const lang of ["es", "en"] as const) {
    for (const c of cards) {
      if (c.kind === "antes") outputs.push(s.antesCard(c, lang));
      if (c.kind === "listo") outputs.push(s.listoCard(c, lang));
      if (c.kind === "siempre") outputs.push(s.siempreCard(c, lang));
      if (c.kind === "publicar") outputs.push(s.publicarCard(c, lang));
      if (c.kind === "deshacer") outputs.push(s.deshacerCard(c, Date.parse("2026-12-03T11:00:00Z"), lang));
      outputs.push(s.peekOf(c, lang));
      if (c.kind === "pregunta") outputs.push(s.preguntaCard(c, lang));
    }
    outputs.push(s.teTocaGroups(cards, lang).map((g) => g.title), s.teTocaHead(cards, lang));
    outputs.push(
      s.stopLines(
        {
          stopped: [
            { kind: "run", who: "Taller (PLA-I3-17)", what: dirty, project: "Micasa jl/pla-i3-17" },
            { kind: "queued", who: "QA", what: "Probar MIC-3 en plania/mic-3", project: "Micasa" },
            { kind: "thinking", what: dirty, project: "Micasa" },
          ],
        },
        lang,
      ),
    );
    outputs.push(s.watchLine({ checked_at: "2026-12-03T10:00:00Z", nobody: [{ project: "Micasa", title: dirty, who: "Taller PLA-1" }] }, Date.parse("2026-12-03T10:01:00Z"), lang));
    outputs.push(s.screenNav(lang), s.planLine({ five_hour_pct: 1, seven_day_pct: 2, resets_at: null, state: "warn" }, lang));
  }
  // The strings come out of the views: drop object keys (ids and actions are not words) and urls.
  const strings: string[] = [];
  const walk = (v: unknown, field = ""): void => {
    if (typeof v === "string") {
      if (!["id", "action", "to", "place", "code"].includes(field)) strings.push(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, field));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(outputs);
  assert.ok(strings.length > 40, `only ${strings.length} strings`);
  for (const str of strings) {
    assert.doesNotMatch(str, KEY, `a key in «${str}»`);
    for (const b of BRANCHES) assert.ok(!str.includes(b), `«${b}» in «${str}»`);
    assert.ok(!/\bsandbox\b/i.test(str), `sandbox in «${str}»`);
  }
  // And none of the words themselves carries one.
  for (const lang of ["es", "en"] as const) {
    const all = JSON.stringify(PANTALLA_WORDS[lang]);
    assert.doesNotMatch(all, KEY);
    assert.ok(!/\bsandbox\b/i.test(all));
  }
});

test("ownerLine takes keys and branches out and mends the spaces, and keeps plain words with slashes", () => {
  assert.equal(s.ownerLine("Lista de favoritas (MIC-12)"), "Lista de favoritas");
  assert.equal(s.ownerLine("PLA-I3-17: La pantalla"), "La pantalla");
  assert.equal(s.ownerLine("Arreglo hecho en jl/pla-i3-17 hoy"), "Arreglo hecho en hoy");
  assert.equal(s.ownerLine("Entrada/salida de dinero"), "Entrada/salida de dinero");
  assert.equal(s.ownerLine(null), "");
});

test("I86-11: no word speaks of containers or an engine (there is no El motor on the Mac), in either language", () => {
  for (const lang of ["es", "en"] as const) {
    const all = JSON.stringify(PANTALLA_WORDS[lang], (_k, v) => (typeof v === "function" ? v.toString() : v));
    assert.doesNotMatch(all, /contenedor|container|motor\b|engine|encerrad|sealed/i, lang);
  }
});

test("I86-11: a pile's peek row: the card's title in the owner's words and a short tag of what it is", () => {
  const w = PANTALLA_WORDS.es;
  assert.deepEqual(s.peekOf(antes(), "es"), { title: "Lista de favoritas", project: "Micasa", tag: w.tagSketches(2) });
  const siempre: s.CardFacts = { kind: "siempre", id: "m-2", project: "mic", project_title: "Micasa", key: "MIC-1", title: "Cobrar (MIC-1)", fixed: ["payments"], actions: ["fusionar"] };
  assert.deepEqual(s.peekOf(siempre, "es"), { title: "Cobrar", project: "Micasa", tag: "toca pagos" });
  const pub: s.CardFacts = { kind: "publicar", id: "r", project: "mic", project_title: "Micasa", steps: 2, undo: undo() };
  assert.equal(s.peekOf(pub, "es").title, "Publicar Micasa");
  const q: s.CardFacts = { kind: "pregunta", id: "q", project: "mic", project_title: "Micasa", key: "MIC-1", question: "¿Seguimos con la lista nueva?", options: [] };
  assert.deepEqual(s.peekOf(q, "es"), { title: "¿Seguimos con la lista nueva?", project: "Micasa", tag: "una pregunta" });
  // Every card kind lands in one of the three piles, the questions with «Siempre me pregunta».
  assert.deepEqual([antes(), siempre, pub, q].map(s.placeOf), ["antes", "siempre", "siempre", "siempre"]);
  for (const place of ["antes", "listo", "siempre"] as const) assert.ok(w.kindHints[place].length > 0 && PANTALLA_WORDS.en.kindHints[place].length > 0);
});
