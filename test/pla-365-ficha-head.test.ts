// PLA-365: the ficha's head keeps «Acciones» and an ✕. Nota, Guardar and Descartar moved into Acciones: Nota opens the
// ficha's own note page (pictures on a request), Guardar is an action only the ficha adds, Descartar closes the ficha.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../ui/src/components/corriente");
const read = (f: string) => readFileSync(path.join(DIR, f), "utf8");

test("PLA-365: the menu takes the place's own actions, its own note and a hook after a discard", () => {
  const mando = read("mando.tsx");
  // The place's actions sit after the registry's and before Descartar / Reabrir, which stay last.
  assert.match(mando, /const rows = \[\.\.\.actions\.filter\(\(a\) => !last\(a\)\)\.map\(row\), \.\.\.extra\.map\([^\n]*\.\.\.actions\.filter\(last\)\.map\(row\)\]/);
  // A disallowed one does nothing; an allowed one closes the menu and runs.
  assert.match(mando, /const doExtra = \(x: MandoExtra\) => \{\n\s+if \(x\.why \|\| busy\) return;\n\s+setOpen\(false\);\n\s+x\.run\(\);/);
  // Its key works like the registry's.
  assert.match(mando, /extra\.find\(\(y\) => y\.key\.toLowerCase\(\) === e\.key\.toLowerCase\(\)\)/);
  // Nota goes to the caller's note when it gives one.
  assert.match(mando, /case "note":\n\s+if \(onNote\) \{\n\s+setOpen\(false\);\n\s+return onNote\(\);/);
  assert.match(mando, /writes\.discard\(item, line\)\.then\(\(\) => onDiscarded\?\.\(\)\)/);
  // The head's trigger has the ficha buttons' size.
  assert.match(mando, /trigger === "head" \? \([\s\S]*?className="fi-btn cor-mando-label"/);
});

test("PLA-365: the ficha's head passes Nota, Guardar and the close after a discard to Acciones", () => {
  const ficha = read("ficha.tsx");
  // PLA-I117, PLA-I118-1: the slim top bar of an idea and of an initiative uses the dots.
  assert.doesNotMatch(ficha, /\{mando\("head"\)\}/);
  assert.match(ficha, /\{mando\("dots"\)\}/);
  assert.match(ficha, /trigger=\{trigger\}/);
  assert.match(ficha, /onNote=\{idea && open \? \(\) => set\(\{ sub: "nota" \}\) : undefined\}/);
  assert.match(ficha, /onDiscarded=\{idea \? onClose : undefined\}/);
  assert.match(ficha, /extra=\{idea && open && d\.pedido && !d\.guardada \? \[\{ id: "guardar"/);
  for (const c of ["ficha-nota", "ficha-guardar", "ficha-descartar"]) assert.ok(!ficha.includes(`data-control="${c}"`), c);
  // The step's sheet uses the same ✕.
  assert.match(read("paso-ficha.tsx"), /<CloseFicha onClose=\{onClose\} label=\{pw\.closeAria\} \/>/);
});
