// PLA-I106-6: text an agent or the owner wrote is drawn through the named-link helper in every page of the ficha,
// so a raw address never reaches the screen («PR #345 ↗» instead). Static: the repo's tests never open a browser.
// Also: a failure is said where it happened with «Reintentar», and a control that is off points at its reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const DIR = path.resolve(import.meta.dirname, "../ui/src/components/corriente");
const read = (f: string) => readFileSync(path.join(DIR, f), "utf8");
// The classes that hold running text someone wrote (a question, an answer, a reason, a finding, a quote, a row).
const PROSE = ["fp-quote-text", "fp-txt", "fp-dec-q", "fp-ans-t", "fp-why", "fp-dot", "fp-io-i", "fm-txt", "fm-opt-x", "fr-toca-body", "fr-dec-a", "fr-dec-b", "fr-feed-t", "fh-what", "fs-text", "fs-check-t", "fs-step-t", "fs-why", "fs-how"];

test("I106-6: no prose element of the ficha prints its text bare", () => {
  const bare = new RegExp(`className="(?:${PROSE.join("|")})(?: [a-z-]+)*">\\s*\\{(?!\\/\\*)[^}]*\\}\\s*<\\/`, "g");
  for (const f of ["ficha-paradas-idea.tsx", "ficha-paradas-obra.tsx", "ficha-mesa.tsx", "ficha-resumen.tsx", "ficha-historial.tsx", "ficha-paso.tsx"]) {
    const hits = [...read(f).matchAll(bare)].map((m) => m[0].replace(/\s+/g, " ")).filter((x) => !/\{w\.|\{t\.[a-zA-Z]+\}|words\(|&& </.test(x));
    assert.deepEqual(hits, [], `${f}: draw it with <Enlazado text={…} />`);
  }
  for (const f of ["ficha-paradas-idea.tsx", "ficha-mesa.tsx", "ficha-resumen.tsx", "ficha-historial.tsx"]) assert.match(read(f), /import \{ Enlazado \} from "\.\/ficha-texto"/, f);
});

test("I106-6: a failed test-copy start and spend read say so in place, with «Reintentar»", () => {
  const paso = read("ficha-paso.tsx");
  assert.doesNotMatch(paso, /probadorTomar/, "PLA-I109-4: no retake: nothing photographs a step after finish");
  assert.match(paso, /catch \(e\) \{[\s\S]{0,160}setFallo\(falloText\(e, w\.copiaFallo\)\)/);
  assert.match(paso, /<Fallo text=\{fallo\} onRetry=\{\(\) => void on\(\)\} control="paso-copia" \/>/);
  const fallo = read("ficha-fallo.tsx");
  assert.match(fallo, /role="alert"/);
  assert.match(fallo, /data-control=\{`\$\{control\}-reintentar`\}/);
  const gasto = read("gasto.tsx");
  assert.match(gasto, /!g && q\.isError \? \(\s*<Fallo q=\{q\} \/>/);
  assert.match(gasto, /if \(!g\) return q\.isError \? <Fallo q=\{q\} row \/> : null;/);
  assert.match(gasto, /data-control="gasto-reintentar"/);
  assert.match(read("mando.tsx"), /data-control="mando-reintentar"/);
});

test("I106-6: a control that is off points at the visible text that says why", () => {
  const paso = read("ficha-paso.tsx");
  assert.match(paso, /<p className="fs-hold" id=\{`paso-espera-\$\{v\.key\}`\} data-espera-por>/);
  assert.match(paso, /aria-describedby=\{dl\.hold \? `paso-espera-\$\{v\.key\}` : undefined\}/);
  const resumen = read("ficha-resumen.tsx");
  assert.match(resumen, /<p className="fr-hold" id="resumen-espera" data-espera-por>/);
  assert.match(resumen, /aria-describedby=\{dl\.hold \? "resumen-espera" : undefined\}/);
  // PLA-365: Guardar moved into Acciones, where a disallowed action shows dimmed with its reason beside it.
  assert.match(read("ficha.tsx"), /id: "guardar", label: w\.save, key: "G", why: d\.state === "valvula" \? w\.saveOff : null/);
  assert.match(read("mando.tsx"), /\{a\.why && <span className="cor-mando-why">\{a\.why\}<\/span>\}/);
});

test("I106-6: the words for all of it exist in both languages, in plain Spanish", async () => {
  const { pathToFileURL } = await import("node:url");
  const lib = (f: string) => import(pathToFileURL(path.resolve(DIR, "../../lib", f)).href);
  const paso = (await lib("ficha-paso-words.ts")).FICHA_PASO_WORDS;
  for (const k of ["copiaFallo", "reintentar", "reintentando"]) assert.ok(paso.es[k] && paso.en[k], k);
  assert.equal(paso.es.reintentar, "Reintentar");
  const gasto = (await lib("gasto.ts")).GASTO_WORDS;
  assert.equal(gasto.es.readFailed, "No se pudo leer lo que gastó.");
  assert.equal(gasto.es.retry, "Reintentar");
  const mando = (await lib("mando-words.ts")).MANDO_WORDS ?? Object.values(await lib("mando-words.ts"))[0];
  assert.equal(mando.es.retry, "Reintentar");
  const ficha = Object.values(await lib("ficha-words.ts")).find((x: any) => x?.es?.saveOff) as any;
  assert.match(ficha.es.saveOff, /no se guarda/);
  assert.ok(ficha.en.saveOff);
});
