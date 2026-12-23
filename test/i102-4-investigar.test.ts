// PLA-I102-4 (PLA-IDEA46): «Investigar» on the idea's desk as data (lib/ficha-investigar.ts) and the tab rendered with
// react-dom/server. No database. The server side is test/i102-4-investigar-server.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const inv = await load("lib/ficha-investigar.ts");
const tab = await load("components/corriente/ficha-mesa-investigar.tsx");
const h = React.createElement;

const T0 = Date.parse("2026-12-10T08:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const consulta = (over: Json = {}): Json => ({ id: crypto.randomUUID(), question: "¿Alcanzan 5 s en grupo?", state: "waiting", answer: null, sources: [], at: at(0), answered_at: null, ...over });
const answered = consulta({
  state: "answered",
  question: "¿Cómo reparte Kahoot los puntos por rapidez?",
  answer: "Da más puntos a quien contesta antes. La escala baja hasta la mitad al final del tiempo.\nNo cambia el supuesto de la idea.",
  sources: [{ line: "Kahoot: cómo se calculan los puntos", url: "https://support.kahoot.com/points" }, { line: "La partida de hoy", url: null }],
  answered_at: at(5),
});
const idea = (over: Json = {}): Json => ({ key: "APP-IDEA7", status: "Open", promoted_to: null, research: { recommendation: null, options: [], unknown: [] }, consultas: [], ...over });

test("I102-4: the tab counts his questions, none is null", () => {
  assert.equal(inv.investigarCount(idea()), null);
  assert.equal(inv.investigarCount({}), null);
  assert.equal(inv.investigarCount(idea({ consultas: [consulta(), answered] })), 2);
});

test("I102-4: Research's unknowns become one-tap questions, trimmed, without repeats or ones already asked", () => {
  const d = idea({
    research: { recommendation: null, options: [], unknown: ["  ¿Alcanzan 5 s   en grupo? ", "¿Cómo reparte Kahoot los puntos?", "¿cómo reparte kahoot los puntos?", "", "x", "y".repeat(700)] },
    consultas: [consulta({ question: "¿Alcanzan 5 s en grupo?" })],
  });
  const chips = inv.unknownChips(d);
  assert.deepEqual(chips.slice(0, 1), ["¿Cómo reparte Kahoot los puntos?"]);
  assert.equal(chips.length, 2, "the asked one, the repeat, the empty and the too-short are out");
  assert.equal(chips[1].length, 500, "a long unknown is cut to what the route takes");
  assert.deepEqual(inv.unknownChips(idea({ research: undefined })), []);
});

test("I102-4: the box sends a trimmed question of 3 to 500 characters", () => {
  assert.equal(inv.questionOf("  ¿Y   en Retos? "), "¿Y en Retos?");
  assert.equal(inv.questionOf(" a "), null);
  assert.equal(inv.questionOf("a".repeat(501)), null);
  assert.equal(inv.canInvestigar(idea()), true);
  assert.equal(inv.canInvestigar(idea({ promoted_to: "APP-I9" })), false);
  assert.equal(inv.canInvestigar(idea({ status: "Done" })), false);
});

test("I102-4: an answered question is a finding of Investigación with its first sentence and first source", () => {
  const f = inv.consultaFindings(idea({ consultas: [consulta(), consulta({ state: "running" }), consulta({ state: "failed" }), answered] }));
  assert.deepEqual(f, [{ stop: "investigacion", line: "Da más puntos a quien contesta antes.", source: "Kahoot: cómo se calculan los puntos", url: "https://support.kahoot.com/points", by: "research", at: at(5) }]);
  const bare = inv.consultaFindings(idea({ consultas: [consulta({ state: "answered", answer: "Sin punto final", sources: [], answered_at: null, at: at(2) })] }));
  assert.deepEqual(bare, [{ stop: "investigacion", line: "Sin punto final", source: null, url: null, by: "research", at: at(2) }]);
  assert.equal(inv.firstSentence("¿Sirve? Sí."), "¿Sirve?");
  assert.equal(inv.firstSentence("v1.2 sigue igual. Otra."), "v1.2 sigue igual.");
});

const render = (d: Json, acts: Json = {}) => {
  const a = { busy: null, investigar: () => undefined, ...acts };
  return renderToStaticMarkup(h(tab.Investigar, { props: { p: { slug: "app" }, d, acts: a, fmt: (iso: string) => iso.slice(11, 16) } }));
};

test("I102-4: the tab shows the lead, the box, the unknowns and each question with its state", () => {
  const html = render(
    idea({
      research: { recommendation: null, options: [], unknown: ["¿Alcanzan 5 s cuando juegan por equipos?"] },
      consultas: [consulta({ question: "¿Se puede apagar?" }), consulta({ question: "¿Y en Retos?", state: "running" }), consulta({ question: "¿Hay ruido?", state: "failed" }), answered],
    }),
  );
  assert.match(html, /Pídele a Research que mire algo más/);
  assert.match(html, /<textarea[^>]*maxLength="500"/);
  assert.match(html, /data-control="investigar-preguntar"[^>]*>Preguntar</);
  assert.match(html, /Lo que quedó sin saber/);
  assert.match(html, /data-control="investigar-incognita"[^>]*>¿Alcanzan 5 s cuando juegan por equipos\?</);
  assert.match(html, />En cola</);
  assert.match(html, /Research está buscando…/);
  assert.match(html, /No llegó la respuesta\./);
  assert.match(html, /data-control="investigar-reintentar"/);
  assert.match(html, /Da más puntos a quien contesta antes/);
  assert.match(html, /<a href="https:\/\/support\.kahoot\.com\/points" target="_blank" rel="noreferrer noopener"/);
  assert.match(html, /<span>La partida de hoy<\/span>/, "a source with no address is plain text");
  assert.doesNotMatch(html, /APP-IDEA7|sandbox/, "no key on screen");
});

test("I102-4: nothing asked yet says so; a built idea shows the history and no box", () => {
  assert.match(render(idea()), /Todavía no le has preguntado nada\./);
  const built = render(idea({ promoted_to: "APP-I9", consultas: [answered], research: { unknown: ["¿Algo?"] } }));
  assert.doesNotMatch(built, /<textarea/);
  assert.doesNotMatch(built, /investigar-incognita|investigar-reintentar/);
  assert.match(built, /ya no se investiga/);
  assert.match(built, /Da más puntos/);
  // Busy: the buttons wait.
  assert.match(render(idea({ research: { unknown: ["¿Algo más?"] } }), { busy: "pedido-APP-IDEA7:investigar" }), /disabled=""[^>]*data-control="investigar-incognita"/);
});
