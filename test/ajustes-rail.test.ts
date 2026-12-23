// Ajustes redesign: the rail of sections and its summary lines (ui/src/lib/ajustes-rail.ts), the QA command rows
// (ui/src/lib/ajustes.ts), and the three bugs the canvas found: «Otros ajustes de QA» showed an English default,
// «Orden en las listas» was refused with the minutes message, and the checklist named things the screen doesn't show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SECCIONES_AJUSTES,
  comandoSolo,
  cuentasPorSeccion,
  resumenArranque,
  resumenAvanzado,
  resumenDocs,
  resumenPregunta,
  resumenPruebas,
  seccionElegida,
  tituloSeccion,
} from "../ui/src/lib/ajustes-rail.js";
import { filasGuardar, MAX_COMANDOS } from "../ui/src/lib/ajustes.js";
import { avanzadoValor } from "../ui/src/lib/ajustes-avanzado.js";
import { ajustesOpcionalesWords } from "../ui/src/lib/ajustes-opcionales.js";
import { SETTING_WORDS, SETTINGS } from "../src/mcp/settings-registry.js";
import { avanzadoRead } from "../src/api/settings-avanzado.js";
import { say } from "../src/words.js";

const ctx = (id: string, doc_id: string | null) => ({ id, title: "", doc_id, version: null, markdown: "", template: "", updated_at: null });

test("the rail: eight sections in the canvas' order, each titled as its own heading", () => {
  assert.deepEqual([...SECCIONES_AJUSTES], ["opcionales", "contexto", "pruebas", "vista", "pregunta", "arranque", "avanzado", "borrar"]);
  assert.equal(tituloSeccion("contexto", "es"), "Docs del proyecto");
  for (const s of SECCIONES_AJUSTES) assert.ok(tituloSeccion(s, "es") && tituloSeccion(s, "en"), s);
});

test("the rail: the hash picks the section; with none, the checklist while something is left, else the docs", () => {
  const both = { opcionales: true, borrar: true };
  assert.deepEqual(seccionElegida("#ajustes-pruebas", both), { sec: "pruebas", elegida: true });
  assert.deepEqual(seccionElegida("", both), { sec: "opcionales", elegida: false });
  assert.deepEqual(seccionElegida("", { opcionales: false, borrar: true }), { sec: "contexto", elegida: false });
  // A section the door doesn't show falls back, still as a chosen address (the phone shows a section, not the list).
  assert.deepEqual(seccionElegida("#ajustes-opcionales", { opcionales: false, borrar: true }), { sec: "contexto", elegida: true });
  assert.deepEqual(seccionElegida("#ajustes-borrar", { opcionales: true, borrar: false }), { sec: "opcionales", elegida: true });
  assert.deepEqual(seccionElegida("#otra-cosa", both), { sec: "opcionales", elegida: false });
});

test("the rail: the amber counts land on the checklist and on each section where an item is set", () => {
  const items = [
    { id: "capture", hecho: false, sec: "arranque" },
    { id: "verify", hecho: true, sec: "pruebas" },
    { id: "context.map", hecho: false, sec: "contexto" },
    { id: "context.glossary", hecho: false, sec: "contexto" },
  ] as Parameters<typeof cuentasPorSeccion>[0];
  assert.deepEqual(cuentasPorSeccion(items), { opcionales: 3, arranque: 1, contexto: 2 });
  assert.deepEqual(cuentasPorSeccion(null), {});
});

test("the rail: each row's line says the state in a few words", () => {
  assert.equal(resumenDocs({ context: [ctx("glossary", "g1"), ctx("map", null)], library: [] } as never, "es"), "1 nota · biblioteca vacía");
  assert.equal(resumenPruebas({ verify: [{ command: "pnpm test" }, { command: "pnpm lint" }], build: { command: "pnpm build", off_reason: null } } as never, "es"), "2 comandos · construcción de producción");
  assert.equal(resumenPruebas({ verify: [], build: { command: "pnpm build", off_reason: "lenta" } } as never, "es"), "Sin comandos");
  const kinds = [
    { fixed: false, stored: "always" },
    { fixed: false, stored: "always" },
    { fixed: false, stored: "at_end" },
    { fixed: false, stored: "never" },
    { fixed: true, stored: "always" },
  ];
  assert.match(resumenPregunta(kinds, "es"), /^\S.* en 2 · .* en 1$/);
  assert.equal(comandoSolo("pnpm dev --port {port}"), "pnpm dev");
  assert.equal(comandoSolo("PORT={port} npm start"), "PORT={port} npm start", "a command that is all options stays whole");
  assert.equal(resumenArranque({ start_command: "pnpm dev --port {port}", port: 5173 } as never, "es"), "pnpm dev · puerto 5173");
  assert.equal(resumenArranque(null as never, "es"), "Todavía no sabe cómo arrancarla");
  assert.equal(resumenAvanzado([{ value: null }, { value: 3 }] as never, 0, "es"), "1 ajuste cambiado");
  assert.equal(resumenAvanzado([{ value: null }] as never, 0, "es"), "Todo como viene");
  assert.equal(resumenAvanzado([{ value: 3 }] as never, 2, "es"), "2 cambios sin guardar", "a half-edited row says so first");
});

test("QA's rows: an empty row is not saved, a repeated command saves once with the first row's choices", () => {
  const out = filasGuardar([
    { id: 1, cmd: " pnpm test ", cuando: "quick", rapido: "pnpm test --changed" },
    { id: 2, cmd: "", cuando: "step", rapido: "" },
    { id: 3, cmd: "pnpm test", cuando: "close", rapido: "" },
    { id: 4, cmd: "pnpm lint", cuando: "close", rapido: "" },
  ]);
  assert.deepEqual(out, { cmds: ["pnpm test", "pnpm lint"], cuando: { "pnpm test": "quick", "pnpm lint": "close" }, rapido: { "pnpm test": "pnpm test --changed" } });
  assert.equal(MAX_COMANDOS, 8);
});

test("bug: «Otros ajustes de QA» says its default in the owner's words, not the registry's English", () => {
  assert.equal(SETTING_WORDS.es.defecto.qa, "sin lista de comprobación; los demás interruptores de QA, apagados.");
  assert.ok(SETTING_WORDS.en.defecto.qa);
  assert.equal((SETTINGS.qa as { defecto?: string }).defecto, say(SETTING_WORDS).defecto.qa);
  const qa = avanzadoRead({} as never).find((f) => f.field === "qa");
  assert.ok(qa);
  assert.equal(qa.defecto, say(SETTING_WORDS).defecto.qa);
  assert.notEqual(qa.defecto, SETTINGS.qa.default);
});

test("bug: «Orden en las listas» takes any whole number and says so, not the minutes message", () => {
  for (const lang of ["es", "en"] as const) {
    const bad = avanzadoValor("number", "x", lang, "identity");
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.doesNotMatch(bad.aviso, /minut/i, lang);
      assert.match(bad.aviso, lang === "es" ? /número entero/ : /whole number/);
    }
  }
  assert.deepEqual(avanzadoValor("number", "0", "es", "identity"), { ok: true, value: 0 });
  assert.deepEqual(avanzadoValor("number", "-3", "es", "identity"), { ok: true, value: -3 });
  assert.equal(avanzadoValor("number", "1.5", "es", "identity").ok, false);
  // The team's minutes keep their own rule.
  assert.equal(avanzadoValor("number", "0", "es", "team").ok, false);
});

test("bug: the checklist names the section and the button the screen shows", () => {
  for (const id of ["context.glossary", "context.commands", "context.map"] as const) {
    const como = ajustesOpcionalesWords("es").items[id]!.como;
    assert.match(como, /«Docs del proyecto»/, id);
    assert.match(como, /«Guardar»/, id);
    assert.doesNotMatch(como, /Contexto del equipo|Crear desde la plantilla/, id);
    assert.doesNotMatch(ajustesOpcionalesWords("en").items[id]!.como, /Team context|Create from the template/i, id);
  }
  const editor = readFileSync(new URL("../ui/src/components/corriente/docs-proyecto.tsx", import.meta.url), "utf8");
  assert.match(editor, /w\.guardar/, "the reader's save button is the «Guardar» the checklist names");
});
