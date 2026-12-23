// PLA-I117-4/5/6: the idea's Resumen as one thing at a time. The deck joins the PO's decisions and the assumptions
// (lib/ficha-baraja.ts): what does not add up first, then what matters a lot with no proof. The deck's card keeps
// Entendido's calls («Así está bien», «Cambiar», the why) and «Pídele pruebas». Rendered with react-dom/server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const baraja = await load("lib/ficha-baraja.ts");
const deckMod = await load("components/corriente/ficha-mesa-baraja.tsx");
const h = React.createElement;

const ans = (stop: string, by: string, answer: string) => ({ stop, by, answer, at: "2026-12-10T08:00:00.000Z" });
const A = (id: string, n: number | null, importance: string | null, evidence: string | null, answers = [ans("entendido", "product-owner", "Sí")], over: Json = {}) => ({ id, n, question: `¿${id}?`, by: "product-owner", importance, evidence, answers, owner: null, ...over });
const Q = (n: number, over: Json = {}) => ({ n, question: `¿${n}?`, options: ["Uno", "Dos"], recommended: 1, why: "Porque sí.", state: "assumed", chosen: 1, at: null, ...over });
const OFF = [ans("entendido", "product-owner", "10 s"), ans("plan", "product-owner", "Sin límite")];

test("PLA-I117-5: the deck puts what does not add up first, then what matters a lot with no proof", () => {
  const d = {
    assumptions: [A("low", 1, "low", "high"), A("hot", 2, "high", "low"), A("off", 3, "low", "high", OFF), A("loose", null, "high", null)],
    decisions: [Q(1), Q(2), Q(3)],
  };
  const deck = baraja.deckOf(d);
  assert.deepEqual(deck.map((c: Json) => c.id), ["c-off", "d-2", "s-loose", "d-1"]);
  assert.equal(deck[1].hot, true);
  assert.equal(deck[0].kind, "cuadra");
  assert.ok(!deck.some((c: Json) => c.id === "d-3"), "the decision that does not add up shows once, as its no-cuadra card");
  assert.deepEqual(baraja.deckCounts({ decisions: [Q(1), Q(2, { state: "decided" })] }), { total: 2, decided: 1 });
  assert.deepEqual(baraja.deckOf({ assumptions: [], decisions: [] }), []);
});

const props = (d: Json, acts: Json = {}) => ({ d: { key: "APP-IDEA7", status: "Open", promoted_to: null, stage: null, decisions: [], assumptions: [], ...d }, p: { slug: "app" }, acts: { busy: null, ...acts } });

test("PLA-I117-5: a decision card keeps Entendido's words and calls, and asks Research for proof", () => {
  const html = renderToStaticMarkup(h(deckMod.Baraja, { props: props({ assumptions: [A("a", 1, "high", "low")], decisions: [Q(1), Q(2)] }) }));
  assert.match(html, /El PO decidió 2 cosas por ti · 1 de 2/);
  assert.match(html, /Revisa primero/);
  assert.match(html, /Se aplica «Uno» si no la cambias\. Porque sí\./);
  assert.match(html, /Lo supuso el PO\. Importa mucho y no tiene pruebas\./);
  for (const c of ["idea-decision-confirmar", "baraja-cambiar", "baraja-pruebas", "baraja-siguiente", "baraja-todas"]) assert.match(html, new RegExp(`data-control="${c}"`), c);
  assert.match(html, /Ver las 2 ›/);
  assert.match(html, /La marcada se aplica si no la cambias; nada te espera\./);
  // A closed idea reads the same and offers nothing.
  const closed = renderToStaticMarkup(h(deckMod.Baraja, { props: props({ status: "Done", decisions: [Q(1)] }) }));
  assert.doesNotMatch(closed, /data-control="(idea-decision-confirmar|baraja-cambiar|baraja-pruebas)"/);
  // A decided one says so, and nothing is left to confirm.
  const decided = renderToStaticMarkup(h(deckMod.Baraja, { props: props({ decisions: [Q(1, { state: "decided", chosen: 2 })] }) }));
  assert.match(decided, /✓ Confirmada/);
  assert.match(decided, /Tú decidiste «Dos»\. El PO recomendaba «Uno»\./);
  assert.doesNotMatch(decided, /idea-decision-confirmar/);
});

test("PLA-I117-5: a card that does not add up lists each stop's answer and one «Quedarme» per answer", () => {
  const html = renderToStaticMarkup(h(deckMod.Baraja, { props: props({ assumptions: [A("off", 3, "low", "high", OFF)], decisions: [Q(3)] }) }));
  assert.match(html, /No cuadra · las etapas responden distinto/);
  assert.equal((html.match(/data-control="cuadra-quedarme"/g) ?? []).length, 2);
  const picked = renderToStaticMarkup(h(deckMod.Baraja, { props: props({ assumptions: [A("off", 3, "low", "high", OFF, { owner: { answer: "10 s", at: "x" } })] }) }));
  assert.match(picked, /Elegiste «10 s»; el PO está corrigiendo los docs\./);
  assert.doesNotMatch(picked, /cuadra-quedarme/);
  assert.equal(renderToStaticMarkup(h(deckMod.Baraja, { props: props({}) })), "", "nothing taken for granted: no deck");
});

test("PLA-I117-4/6: the Resumen has no tabs; the paths open from the proposal and the sources fold at the foot", () => {
  const src = readFileSync(new URL("../ui/src/components/corriente/ficha-mesa.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /mesa-tab-|role="tablist"/);
  assert.match(src, /data-control="mesa-caminos"/);
  assert.match(src, /data-control="mesa-preguntar"/);
  assert.match(src, /<details className="fh-fuentes"/);
  // The rail's «Fuentes» opens the fold before it scrolls there.
  assert.match(readFileSync(new URL("../ui/src/components/corriente/ficha-riel.tsx", import.meta.url), "utf8"), /closest\("details"\)[\s\S]*fold\.open = true/);
});

test("PLA-I117-7: what an idea opens wears the idea's design: its portals carry fh-pop, and the old violet accent turns blue", () => {
  const src = (p: string) => readFileSync(new URL(`../ui/src/${p}`, import.meta.url), "utf8");
  const ficha = src("components/corriente/ficha.tsx");
  // The frame says so to what it opens; PLA-I118-1: an initiative wears the same frame.
  assert.match(ficha, /<EnHoja\.Provider value>\s*<section className=\{`fi\$\{idea \? " idea" : " obra"\} fh`\}/);
  // Acciones, «Ampliar» and the frame viewer render outside the frame, so they take the class from the context.
  const portals: [string, string][] = [
    ["components/corriente/mando.tsx", "cor-portal cor-mando"],
    // PLA-I119-3: «Ampliar» on Diseño is the review's own (ficha-diseno.tsx).
    ["components/corriente/ficha-diseno.tsx", "cor-portal"],
  ];
  for (const [p, cls] of portals) {
    const s = src(p);
    assert.match(s, /const hoja = useContext\(EnHoja\);/, p);
    // The Todo redesign's menu may add its own look after it (MandoLook, mando.tsx).
    assert.ok(s.includes(`className={\`${cls}\${hoja ? " fh-pop" : ""}`), p);
  }
  const css = src("ficha-hoja.css");
  // The old pages' violet is the page's blue inside the frame and its portals; work in progress keeps violet.
  const root = /\.fh, \.fh-pop \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  assert.match(root, /--cor-violet: #8fd0ff;/);
  assert.match(css, /\.fh \.fl-head, [^{]*\{ color: #c4b5fd; \}/);
  // Acciones and both viewers have their own rules.
  for (const sel of [".cor-mando.fh-pop", ".fh-pop .fp-lb", ".fh-pop .cor-lightbox"]) assert.ok(css.includes(sel), sel);
});
