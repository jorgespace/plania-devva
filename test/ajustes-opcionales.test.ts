// The project's optional settings (lib/ajustes-opcionales.ts): out of the first-delivery wizard, into the project's
// Ajustes as a checklist that ticks itself, with a count on the Ajustes door.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LISTO_AJUSTE, type ListoItem } from "../ui/src/lib/listo.js";
import { OPCIONALES, ajustesOpcionalesWords, opcionalesDe, porHacer } from "../ui/src/lib/ajustes-opcionales.js";

const item = (id: string, state: ListoItem["state"], blocks = false): ListoItem => ({ id, state, blocks });

test("optional settings: every item set in Ajustes has its words in both languages, what it is and how to set it", () => {
  assert.deepEqual(OPCIONALES, Object.keys(LISTO_AJUSTE));
  for (const lang of ["es", "en"] as const) {
    const w = ajustesOpcionalesWords(lang);
    for (const id of OPCIONALES) {
      const t = w.items[id];
      assert.ok(t && t.titulo && t.que && t.como, `${lang} ${id}`);
    }
  }
  // «Cómo arranca la app» is not the start of the project: the item says so.
  assert.match(ajustesOpcionalesWords("es").items.capture!.que, /No es «Iniciar proyecto»/);
});

test("optional settings: read from the readiness list, done when ready, left out when not sent or not needed", () => {
  const items = [item("code", "missing", true), item("capture", "ready"), item("verify", "missing"), item("context.glossary", "not_needed"), item("context.map", "missing")];
  const o = opcionalesDe(items, "es");
  assert.deepEqual(o.map((x) => [x.id, x.hecho, x.sec]), [["capture", true, "arranque"], ["verify", false, "pruebas"], ["context.map", false, "contexto"]]);
  assert.equal(porHacer(o), 2);
  assert.equal(ajustesOpcionalesWords("es").porHacer(2), "2 por hacer");
  // A blocking item is never one of them: those stay in the wizard and on the project's readiness line.
  assert.ok(!o.some((x) => x.id === "code"));
});

test("optional settings: the checklist sits at the top of Ajustes, links down to each section, hides on request, leaves once done; the door counts them", () => {
  const ajustes = readFileSync(new URL("../ui/src/components/corriente/ajustes.tsx", import.meta.url), "utf8");
  const lista = readFileSync(new URL("../ui/src/components/corriente/ajustes-opcionales.tsx", import.meta.url), "utf8");
  const strip = readFileSync(new URL("../ui/src/components/corriente/strip.tsx", import.meta.url), "utf8");
  // Ajustes redesign: the checklist is the first section of the rail, open by default while something is left.
  assert.match(ajustes, /if \(s === "opcionales"\) return <AjustesOpcionales slug=\{p\.slug\} \/>;/);
  assert.match(readFileSync(new URL("../ui/src/lib/ajustes-rail.ts", import.meta.url), "utf8"), /SECCIONES_AJUSTES = \["opcionales",/);
  assert.match(lista, /if \(faltan === 0\) return null;/);
  assert.match(lista, /hash: `#ajustes-\$\{sec\}`/);
  assert.match(lista, /plania:opcionales-ocultos:\$\{slug\}/);
  // The same cache as the rest of the screen: a save in Ajustes reads the readiness list again and the row ticks.
  assert.match(lista, /queryKey: \["readiness", slug\]/);
  assert.match(ajustes, /invalidateQueries\(\{ queryKey: \["readiness", slug\] \}\)/);
  assert.match(strip, /\{t === "ajustes" && <AjustesCount slug=\{slug\} \/>\}/);
});
