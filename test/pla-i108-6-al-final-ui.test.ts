// PLA-I108-6 «Al final», the screen's pure logic (ui/src/lib/al-final.ts): the prediction's lines, «Lo que asumí» as
// rows, a step's recorded hold, and that the three screens draw them. No browser, no database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import * as ui from "../ui/src/lib/al-final.js";
import { setLanguageForTests as setLanguage } from "../ui/src/lib/i18n.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

test("check 6: the prediction says whether the initiative needs the owner before the end, and at which step", () => {
  setLanguage("es");
  assert.equal(ui.previsionLines(null), null);
  const calm = ui.previsionLines({ kind: "al_final", po: true })!;
  assert.equal(calm.tone, "calm");
  assert.match(calm.lines[0]!, /no te va a necesitar hasta el final: PO aprueba cada paso/);
  assert.match(calm.note, /previsión/);
  const you = ui.previsionLines({ kind: "pasos", resto: 2, pasos: [{ title: "Entrar con correo", n: 2, motivo: "fijo", kinds: ["sign_in", "payments"] }, { title: "Lista de citas", n: 3, motivo: "siempre", kinds: [] }] })!;
  assert.equal(you.tone, "you");
  assert.deepEqual(you.lines, [
    "El paso 2, «Entrar con correo», te va a preguntar: toca el inicio de sesión y toca pagos.",
    "El paso 3, «Lista de citas», te va a pedir que lo aceptes: lo tienes en «Siempre».",
    "Los otros 2 pasos siguen sin ti.",
  ]);
  setLanguage("en");
  assert.match(ui.previsionLines({ kind: "al_final", po: false })!.lines[0]!, /will not need you until the end/);
  setLanguage("es");
});

test("check 2: «Lo que asumí» lists what was decided for the owner, and the card that carries it offers Publicar", () => {
  setLanguage("es");
  const f: ui.FinalCard = { by_po: 2, steps: 3, assumed: [{ question: "¿Orden?", answer: "Por fecha.", step: null, from: "plan" }, { question: "¿Texto del botón?", answer: "«Guardar».", step: "Formulario", from: "build" }] };
  assert.deepEqual(ui.asumidoRows(f), [
    { where: "Del plan", question: "¿Orden?", answer: "Por fecha." },
    { where: "En «Formulario»", question: "¿Texto del botón?", answer: "«Guardar»." },
  ]);
  assert.deepEqual(ui.asumidoRows(null), []);
  assert.equal(ui.esFinal({ kind: "question", final: f }), true);
  assert.equal(ui.esFinal({ kind: "question", final: f, state: { kind: "answered" } }), false, "an answered card offers nothing");
  assert.equal(ui.esFinal({ kind: "question" }), false);
  const card = src("ui/src/components/corriente/pendiente.tsx");
  assert.match(card, /data-action="aprobar-publicar"/);
  assert.match(card, /<Asumido f=\{d\.final\} \/>/);
  // Publishing stays his: the button answers the review and opens the release sheet; it never publishes.
  assert.match(card, /decide\(d, \{ action: "elegir", option: OK_OPTION \}, "aprobar-publicar"\);\s*void navigate\(publicar\);/);
});

test("check 7: a step's page shows why the automatic accept stopped, the newest reason first", () => {
  setLanguage("es");
  const fmt = (iso: string) => `hoy ${iso.slice(11, 16)}`;
  assert.equal(ui.holdView([], fmt, false), null);
  const v = ui.holdView([{ at: "2026-01-02T10:05:00.000Z", reason: "Toca el inicio de sesión.", waits: false }, { at: "2026-01-02T09:00:00.000Z", reason: "Las comprobaciones siguen corriendo.", waits: true }], fmt, false)!;
  assert.deepEqual(v, { cap: "Por qué no se aceptó solo", reason: "Toca el inicio de sesión.", at: "(hoy 10:05)", more: "Antes se detuvo 1 vez más" });
  const wait = [{ at: "2026-01-02T09:00:00.000Z", reason: "Las comprobaciones siguen corriendo.", waits: true }];
  assert.equal(ui.holdView(wait, fmt, false)!.cap, "Por qué todavía no se aceptó solo");
  assert.equal(ui.holdView(wait, fmt, true), null, "a wait that ended is no longer news");
  assert.match(src("ui/src/components/corriente/paso-ficha.tsx"), /holdView\(t\.accept_holds/);
  // A step of an initiative opens in its initiative's ficha (ficha-paso.tsx): the hold is drawn there too.
  assert.match(src("ui/src/components/corriente/ficha-paso.tsx"), /holdView\(t\.accept_holds, props\.fmt/);
  assert.match(src("ui/src/components/corriente/ficha-resumen.tsx"), /previsionLines\(d\.prevision\)/);
});

test("the words the owner reads carry no ticket key, no branch and neither forbidden word, in both languages", () => {
  for (const lang of ["es", "en"] as const) {
    const flat = JSON.stringify(ui.AL_FINAL_WORDS[lang], (_k, v) => (typeof v === "function" ? String(v) : v));
    assert.doesNotMatch(flat, /\bgate\b|sandbox|[A-Z]{2,5}-I?\d+|plania\//i, lang);
  }
});
