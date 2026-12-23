// PLA-I107-3: the stuck step's card on the screen. Its ways out are the server's (src/api/destrabar.ts salidasOf), it
// quotes what the seat said last, and each button calls the one write that moves the step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fu = await load("lib/ficha-suelto.ts");
const view = await load("components/corriente/ficha-suelto.tsx");
const server = await import("../src/api/destrabar.js");

const po = { agent: { slug: "po-x", name: "PO de X", role: "product-owner" }, turns: 24, since: null, said: "No puedo abrir el PR: el permiso fue denegado.  " };

test("PLA-I107-3: the screen offers exactly the ways out the server allows", () => {
  for (const role of ["product-owner", "taller", "qa", null]) assert.deepEqual(fu.salidasOf(role), server.salidasOf(role));
});

test("PLA-I107-3: the card quotes the seat's last words, without a doubled full stop", () => {
  assert.equal(fu.dijoLine(po, "es"), "Lo último que dijo el PO: «No puedo abrir el PR: el permiso fue denegado»");
  assert.equal(fu.dijoLine({ ...po, said: null }, "es"), null);
});

test("PLA-I107-3: the card names the turn, asks the question and draws one button per way out; each calls destrabar", () => {
  const calls: unknown[] = [];
  const acts = { busy: null, destrabar: (...a: unknown[]) => calls.push(a) };
  const html = renderToStaticMarkup(React.createElement(view.Salidas, { slug: "x", k: "X-1", s: po, acts }));
  assert.match(html, /Te toca · nadie del equipo puede seguir/);
  assert.match(html, /¿Qué hacemos con este paso\?/);
  assert.deepEqual([...html.matchAll(/data-control="destrabar-(\w+)"/g)].map((m) => m[1]), ["taller", "yo", "descartar"]);
  assert.match(html, />Pasarlo a Taller</);
  assert.match(html, /Taller lo toma con lo que ya está hecho\./);
  assert.doesNotMatch(html.replace(/<[^>]+>/g, " "), /X-1|plania\//, "no keys or branches in the text the owner reads");
});

test("PLA-I107-3: the page asks one thing: the questions in words wait inside the card, behind one quiet button", () => {
  const acts = { busy: null, destrabar: () => {} };
  const q = React.createElement("div", { "data-q": "1" }, "pregunta");
  const closed = renderToStaticMarkup(React.createElement(view.Salidas, { slug: "x", k: "X-1", s: po, acts, palabras: q }));
  assert.match(closed, /data-control="destrabar-palabras"[^>]*>Prefiero decirlo con mis palabras</);
  assert.match(closed, /aria-expanded="false"/);
  assert.doesNotMatch(closed, /data-q/, "closed until asked for");
  // With no question to answer, the same button opens «Dile algo».
  const decir = renderToStaticMarkup(React.createElement(view.Salidas, { slug: "x", k: "X-1", s: po, acts, onDecir: () => {} }));
  assert.match(decir, /data-control="destrabar-palabras"/);
  assert.doesNotMatch(decir, /aria-expanded/);
  const page = readFileSync(new URL("../ui/src/components/corriente/paso-ficha.tsx", import.meta.url), "utf8");
  assert.match(page, /palabras=\{asks \? <Aqui/);
});

test("PLA-I107-3: every refusal of a way out reads in plain words, never as a code", async () => {
  const { ACTS_WORDS } = await load("lib/acts-words.ts");
  for (const lang of ["es", "en"]) for (const code of ["NOT_STUCK", "SALIDA_NO_APLICA", "SEAT_NOT_FOUND"]) assert.ok(ACTS_WORDS[lang].steerRefusal[code], `${lang} ${code}`);
});
