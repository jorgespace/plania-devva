// PLA-I102-2 (PLA-IDEA46): «No cuadra» and «Supuestos» as data (ui/src/lib/ficha-cuadra.ts) and the two tabs rendered
// with react-dom/server. No database. Clicks and measures run in the real-browser pass.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const cuadra = await load("lib/ficha-cuadra.ts");
const tabs = await load("components/corriente/ficha-mesa-cuadra.tsx");
const deck = await load("components/corriente/ficha-mesa-baraja.tsx");
const mesa = await load("lib/ficha-mesa.ts");
const h = React.createElement;

const ans = (stop: string, by: string, answer: string) => ({ stop, by, answer, at: "2026-12-10T08:00:00.000Z" });
// The real failure: the Idea assumed 10 s on by default, Research and Design chose off, the Plan went back to 10 s.
const TIMER = (over: Json = {}) => ({
  id: "d1",
  n: 1,
  question: "¿El reloj viene encendido?",
  by: "product-owner",
  importance: "high",
  evidence: "low",
  answers: [ans("entendido", "product-owner", "10 s por defecto"), ans("investigacion", "research", "Sin límite"), ans("diseno", "artist", "sin límite."), ans("plan", "product-owner", "10 s por defecto")],
  owner: null,
  ...over,
});
const AGREE = { id: "d2", n: 2, question: "¿Solo en el juego en grupo?", by: "product-owner", importance: "low", evidence: "high", answers: [ans("entendido", "product-owner", "Sí"), ans("investigacion", "research", "sí"), ans("plan", "product-owner", "SÍ!")], owner: null };

test("I102-2: the 10 s case disagrees; case, accents, spaces and punctuation do not count", () => {
  const off = cuadra.disagreements({ assumptions: [TIMER(), AGREE] });
  assert.equal(off.length, 1, "«Sí», «sí» and «SÍ!» agree");
  assert.equal(off[0].id, "d1");
  assert.deepEqual(off[0].choices, ["10 s por defecto", "Sin límite"], "one choice per distinct answer, as first written");
  assert.deepEqual(off[0].answers.map((a: Json) => a.stop), ["entendido", "investigacion", "diseno", "plan"]);
  assert.equal(cuadra.norm("  Sin  LÍMITE. "), "sin limite");
  assert.equal(cuadra.cuadraLine({ assumptions: [TIMER(), AGREE] }), "Una cosa no cuadra todavía: «¿El reloj viene encendido?». Puedes construirla igual: Taller seguirá el plan.");
  assert.match(cuadra.cuadraLine({ assumptions: [TIMER(), { ...TIMER(), id: "q1" }] }), /^2 cosas no cuadran/);
  assert.equal(cuadra.cuadraLine({ assumptions: [AGREE] }), null);
  assert.equal(cuadra.cuadraLine({}), null);
});

test("I102-2: each stop's latest answer counts; once the docs agree it clears, his pick alone does not", () => {
  // A stop that answered twice: only its latest answer counts.
  const twice = TIMER({ answers: [...TIMER().answers, ans("investigacion", "research", "10 s por defecto"), ans("diseno", "artist", "10 s por defecto")] });
  assert.deepEqual(cuadra.latestPerStop(twice).map((a: Json) => a.answer), ["10 s por defecto", "10 s por defecto", "10 s por defecto", "10 s por defecto"]);
  assert.deepEqual(cuadra.disagreements({ assumptions: [twice] }), [], "fixed: not listed, so the badge clears");
  const picked = TIMER({ owner: { answer: "Sin límite", at: "2026-12-10T09:00:00.000Z" } });
  const off = cuadra.disagreements({ assumptions: [picked] });
  assert.equal(off.length, 1, "his pick is not a fix: the PO still has to fix the docs");
  assert.deepEqual(off[0].owner, { answer: "Sin límite", at: "2026-12-10T09:00:00.000Z" });
  assert.equal(cuadra.currentAnswer(picked), "Sin límite");
  assert.equal(cuadra.currentAnswer(TIMER()), "10 s por defecto", "else the latest stop's");
  assert.equal(cuadra.supuestosCount({ assumptions: [TIMER(), AGREE] }), 2);
  assert.equal(cuadra.supuestosCount({ assumptions: [] }), null);
});

const props = (d: Json, acts: Json = {}) => ({ d: { key: "APP-IDEA7", status: "Open", promoted_to: null, decisions: [], ...d }, p: { slug: "app" }, acts: { busy: null, ...acts } });

// PLA-I117-5: the two tabs are one deck under the turn now; the same promises, read from its cards.
test("I102-2: «No cuadra» shows each stop's answer and one «Quedarme con esta» per answer; after his pick, the line", () => {
  const html = renderToStaticMarkup(h(deck.Baraja, { props: props({ assumptions: [TIMER(), AGREE] }) }));
  assert.match(html, /¿El reloj viene encendido\?/);
  for (const s of ["Entendido", "Investigación", "Diseño", "Plan"]) assert.match(html, new RegExp(`>${s}<`));
  assert.equal((html.match(/data-control="cuadra-quedarme"/g) ?? []).length, 2);
  assert.match(html, /aria-label="Quedarme con esta: Sin límite"/);
  const picked = renderToStaticMarkup(h(deck.Baraja, { props: props({ assumptions: [TIMER({ owner: { answer: "Sin límite", at: "x" } })] }) }));
  assert.match(picked, /Elegiste «Sin límite»; el PO está corrigiendo los docs\./);
  assert.doesNotMatch(picked, /cuadra-quedarme/);
  // A built idea cannot be settled from here.
  assert.doesNotMatch(renderToStaticMarkup(h(deck.Baraja, { props: props({ assumptions: [TIMER()], promoted_to: "APP-I9" }) })), /cuadra-quedarme/);
});

test("I102-2: each assumption is a card: who assumed it, how much it matters, «Cambiar» for a decision, «Pídele pruebas» asks Research", () => {
  const d = { assumptions: [AGREE, TIMER({ answers: [ans("entendido", "product-owner", "10 s por defecto")] })], decisions: [{ n: 1, question: "¿El reloj viene encendido?", options: ["10 s por defecto", "Sin límite"], recommended: 1, why: "x", state: "assumed", chosen: 1, at: null }] };
  const html = renderToStaticMarkup(h(deck.Baraja, { props: props(d) }));
  assert.match(html, /Revisa primero/);
  assert.match(html, /Lo supuso el PO\. Importa mucho y no tiene pruebas\./, "the hot one opens first");
  assert.match(html, /baraja-cambiar/);
  assert.match(html, /baraja-pruebas/);
  // An assumption of a later stage that is no decision has no «Cambiar».
  const own = renderToStaticMarkup(h(deck.Baraja, { props: props({ assumptions: [{ ...AGREE, id: "q1", n: null, by: "research" }] }) }));
  assert.doesNotMatch(own, /baraja-cambiar/);
  assert.match(own, /Lo supuso Research\./);
  assert.match(own, /Hoy dice: «SÍ!»/);
  assert.equal(renderToStaticMarkup(h(deck.Baraja, { props: props({ assumptions: [] }) })), "");
  // «Pídele pruebas» is one function: a question to Research about the idea (PLA-I102-4, «Investigar»).
  const asked: Json[] = [];
  tabs.pidelePruebas({ investigar: (...a: unknown[]) => asked.push(a) }, "app", "APP-IDEA7", TIMER());
  assert.deepEqual(asked, [["app", "APP-IDEA7", "Busca pruebas de este supuesto: «¿El reloj viene encendido?». Hoy la idea dice «10 s por defecto». Dime si se sostiene."]]);
});

test("I102-2: the desk's No cuadra tab counts the disagreements and leaves once the docs agree", () => {
  const tabsOf = (assumptions: Json[]) => mesa.toolsOf({ assumptions }, 0).map((t: Json) => [t.id, t.count, !!t.badge]);
  assert.deepEqual(tabsOf([TIMER(), TIMER({ id: "q2" }), AGREE]), [["supuestos", 3, false], ["investigar", null, false], ["opciones", null, false], ["nocuadra", 2, true]]);
  assert.deepEqual(tabsOf([AGREE]).map((x: Json[]) => x[0]), ["supuestos", "investigar", "opciones"]);
});
