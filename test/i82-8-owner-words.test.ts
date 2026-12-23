// PLA-I82-8 (guided test 4): the owner's text never shows a ticket key or the inside word «tubo». Pedir's confirmation
// names the request, the pause sheet names who and where, Marca's header says where the request is, and the step's
// header names the initiative by its title.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const lib = (f: string) => new URL(`../ui/src/lib/${f}`, import.meta.url).href;
const { askedLine } = (await import(lib("edificio.ts"))) as { askedLine: (r: Record<string, unknown>, project?: string, language?: "es" | "en") => string };
const { ESTILO_WORDS } = (await import(lib("estilo.ts"))) as { ESTILO_WORDS: Record<"es" | "en", unknown> };
const { MARCA_WORDS } = (await import(lib("marca.ts"))) as { MARCA_WORDS: Record<"es" | "en", Record<string, unknown>> };
const { PASO_FICHA_WORDS } = (await import(lib("paso-ficha-words.ts"))) as { PASO_FICHA_WORDS: { es: Record<string, unknown>; en: Record<string, unknown> } };

const KEY = "ZQX-I9-4";
const KEYLIKE = /\b[A-Z]{2,5}-(?:I\d+-)?\d+\b/;

test("PLA-I82-8: Pedir's «Darle forma» answer names the request, not its key, and never says «tubo»", () => {
  for (const wake of ["queued", "busy", "off"] as const) {
    for (const language of ["es", "en"] as const) {
      const line = askedLine({ key: KEY, title: "Que el cliente pague en dos partes", po: "po", mode: "forma", wake, woke: null }, "Tienda", language);
      assert.doesNotMatch(line, KEYLIKE, line);
      assert.doesNotMatch(line, /tubo|tube/i, line);
      assert.match(line, /Que el cliente pague en dos partes/);
    }
  }
});

test("PLA-I82-8: a long request is cut to its first line in the answer", () => {
  const line = askedLine({ key: KEY, title: `${"a".repeat(120)}\nsegunda línea`, po: "po", mode: "forma", wake: "queued", woke: null }, undefined, "es");
  assert.doesNotMatch(line, /segunda línea/);
  assert.ok(line.includes("…"));
});

test("PLA-I82-8: Marca's style bar and its toast carry no key", () => {
  for (const l of ["es", "en"] as const) {
    const w = ESTILO_WORDS[l] as { bar: { way: (k: string) => string }; send: { sent: (k: string) => string } };
    assert.doesNotMatch(w.bar.way(KEY), KEYLIKE);
    assert.doesNotMatch(w.send.sent(KEY), KEYLIKE);
  }
});

test("PLA-I82-8: Marca's icons request toasts carry no key", () => {
  const words = MARCA_WORDS;
  for (const l of ["es", "en"] as const) {
    const sheet = words[l].sheet as { sent: (k: string) => string };
    const solo = words[l].solo as { waits: (s: string, k: string) => string };
    assert.doesNotMatch(sheet.sent(KEY), KEYLIKE);
    assert.doesNotMatch(solo.waits("La pestaña", KEY), KEYLIKE);
  }
});

test("PLA-I82-8: the step's header names the initiative by title and the step by title", () => {
  for (const l of ["es", "en"] as const) {
    const w = PASO_FICHA_WORDS[l] as { ficha: (k: string, t: string) => string; stepOfAria: (t: string) => string };
    assert.doesNotMatch(w.ficha(KEY, "Cobrar en dos partes"), KEYLIKE);
    assert.match(w.stepOfAria("Pagos"), /Pagos/);
  }
  // PLA-I106-5: a step of an initiative no longer has a sheet of its own to name its initiative in: it opens inside
  // the initiative's ficha, whose head is the initiative's title. The loose step's frame names no initiative, and
  // its key sits in the head's quiet slot, as on every ficha.
  const src = readFileSync(new URL("../ui/src/components/corriente/paso-ficha.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /<Key>\{k\}<\/Key>/, "the step's key is not a chip of its own");
  assert.match(src, /<h2 className="fi-title">\{t\.title\}<\/h2>/, "the head is the step's title");
  assert.doesNotMatch(src, /parent_key|parentKey/, "the loose step names no initiative");
  const inIni = readFileSync(new URL("../ui/src/components/corriente/ficha-paso.tsx", import.meta.url), "utf8");
  assert.match(inIni, /if \(parent\) return <Navigate replace to=\{to\(parent\)\} \/>;/, "a step with an initiative opens inside it");
});

test("PLA-I82-8: the pause sheet lists who and where, not the ticket", () => {
  const src = readFileSync(new URL("../ui/src/components/compania/parts.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /r\.ticket \? ` \(\$\{r\.ticket\}\)`/);
});
