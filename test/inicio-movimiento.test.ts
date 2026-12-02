// Inicio sits open all day, so its motion only marks a change while the owner watches: a window that changes state,
// a count that moves, a decision that arrives, a headline that changes, a tile's signal. Nothing plays on load and
// nothing loops. Read from the sources; no browser, no database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string) => readFileSync(new URL(`../ui/src/${p}`, import.meta.url), "utf8");

test("a city window eases into its new colour, never a motion, so it stays with reduced motion", () => {
  const css = read("index.css");
  assert.match(css, /\.city-win \{[^}]*transition: background-color 300ms ease, box-shadow 300ms ease, border-color 300ms ease;/);
});

test("the Bandeja badge: the count rolls, the badge comes and goes once, and its count is still in the markup", () => {
  const nav = read("components/main-nav.tsx");
  const badge = nav.slice(nav.indexOf("const Badge"), nav.indexOf("export const Logo"));
  assert.match(badge, /<AnimatePresence initial=\{false\}>/);
  assert.match(badge, /<Cifra value=\{n\} \/>/);
  assert.doesNotMatch(badge, /repeat|animate-ping|infinite/, "no loop on a page open all day");
});

test("Hoy: an arriving decision folds in, keyed by the decision and never by its position", () => {
  const hoy = read("components/home/hoy.tsx");
  const lista = hoy.slice(hoy.indexOf("waiting.slice(0, 6).map"), hoy.indexOf("</AnimatePresence>", hoy.indexOf("waiting.slice(0, 6).map")));
  assert.match(lista, /key=\{`\$\{i\.project\}-\$\{i\.kind\}-\$\{i\.key \?\? i\.title\}`\}/);
  assert.doesNotMatch(lista, /\$\{n\}/);
  assert.match(hoy, /<AnimatePresence initial=\{false\}>\s*\{waiting\.slice/);
});

test("PLA-I77: Inicio's sky shows the date and opens its legend from an «i», shared with the Oficina", () => {
  const ciudad = read("components/home/ciudad.tsx");
  const inicio = ciudad.slice(ciudad.indexOf("export function Ciudad("), ciudad.indexOf("export function CiudadOficina("));
  assert.match(inicio, /<LegendButton id="home-city-legend" \/>/);
  assert.doesNotMatch(inicio, /<Legend \/>/);
  assert.doesNotMatch(inicio, /headline[.=}]/);
  const button = ciudad.slice(ciudad.indexOf("function LegendButton("), ciudad.indexOf("export function Ciudad("));
  assert.match(button, /aria-expanded=\{open\}/);
  assert.match(button, /aria-label=\{w\.legendButton\}/);
  assert.match(button, /e\.key !== "Escape"/);
  assert.match(button, /hidden=\{!open\}/);
});
