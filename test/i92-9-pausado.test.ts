// PLA-I92-9: Pedir's picker dropped paused projects without a word. It now lists them, marked «pausado», and choosing
// one sends as «Reanudar y pedir» (resume, then the request). Readiness of a paused project is in test/readiness.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const lib = (await import(new URL("../ui/src/lib/pedir-picker.ts", import.meta.url).href)) as typeof import("../ui/src/lib/pedir-picker.js");

const projects = [
  { slug: "tienda", title: "Tienda", paused: true, light: "paused" },
  { slug: "agenda", title: "Agenda", paused: false, light: "ok" },
  { slug: "blog", title: "Blog", paused: false, light: "paused" },
  { slug: "fotos", title: "Fotos", paused: false, light: "quiet" },
];

test("PLA-I92-9: the Pedir picker keeps paused projects, marked, after the running ones", () => {
  const e = lib.pedirPicker(projects);
  assert.deepEqual(
    e.map((x) => [x.project.slug, x.paused]),
    [
      ["agenda", false],
      ["fotos", false],
      ["tienda", true],
      ["blog", true],
    ],
  );
  assert.equal(lib.pedirPickerWords("es").option("Tienda", true), "Tienda · pausado");
  assert.equal(lib.pedirPickerWords("es").option("Agenda", false), "Agenda");
  assert.equal(lib.pedirPickerWords("es").resumeAndAsk, "Reanudar y pedir");
  assert.match(lib.pedirPickerWords("es").pausedNote("Tienda"), /^Tienda está pausado/);
});

test("PLA-I92-9: the first pick is the one asked for, even paused; else the first running one", () => {
  const e = lib.pedirPicker(projects);
  assert.equal(lib.firstPick(e, "tienda"), "tienda", "a link to a paused project opens it, marked");
  assert.equal(lib.firstPick(e, null), "agenda");
  assert.equal(lib.firstPick(e, "nope"), "agenda");
  assert.equal(lib.firstPick(lib.pedirPicker([projects[0]!]), null), "tienda", "only paused ones: the first, never empty");
  assert.equal(lib.firstPick(lib.pedirPicker([]), null), "");
});

test("PLA-I92-9: the Pedir page and bar use the picker and resume before they send", () => {
  const read = (f: string) => readFileSync(new URL(`../ui/src/components/corriente/${f}`, import.meta.url), "utf8");
  for (const f of ["pedir.tsx", "pedir-bar.tsx"]) {
    const src = read(f);
    assert.match(src, /pedirPicker\(/, f);
    assert.doesNotMatch(src, /filter\(\(p\) => !p\.paused && p\.light !== "paused"\)/, `${f} no longer drops paused projects`);
    assert.match(src, /resumeAndAsk/, f);
  }
  assert.match(read("pedir.tsx"), /await onResume\(p\.slug\)/);
  assert.match(read("pedir-bar.tsx"), /await api\.setProjectPaused\(project\.slug, false\)/);
  const page = readFileSync(new URL("../ui/src/pages/corriente.tsx", import.meta.url), "utf8");
  assert.match(page, /onResume=\{async \(slug\) => \(await api\.setProjectPaused\(slug, false\), refresh\(\)\)\}/);
});

test("PLA-I92-9 (review): a question to a paused project does not resume it; a request does", () => {
  assert.equal(lib.resumesOnSend(true, "forma"), true);
  assert.equal(lib.resumesOnSend(true, "pregunta"), false, "a read-only question leaves the project paused");
  assert.equal(lib.resumesOnSend(false, "forma"), false);
  assert.equal(lib.resumesOnSend(false, "pregunta"), false);
  const read = (f: string) => readFileSync(new URL(`../ui/src/components/corriente/${f}`, import.meta.url), "utf8");
  assert.match(read("pedir.tsx"), /if \(resumesOnSend\(held, input\.mode\)\) \{/);
  assert.match(read("pedir-bar.tsx"), /if \(resumesOnSend\(pickedPaused, sentMode\)\) \{/);
});
