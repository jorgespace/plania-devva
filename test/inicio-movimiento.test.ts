// Inicio sits open all day, so its motion only marks a change while the owner watches: a window that changes state,
// a count that moves, a decision that arrives, a headline that changes, a tile's signal. The one entrance is the city
// lighting up, once per app load; coming back to Inicio it is just there. The sky's loops hold still off screen.
// Read from the sources; no browser, no database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string) => readFileSync(new URL(`../ui/src/${p}`, import.meta.url), "utf8");

test("a city window eases into its new colour, never a motion, so it stays with reduced motion", () => {
  const css = read("index.css");
  assert.match(css, /\.city-win \{[^}]*transition: background-color 300ms ease, box-shadow 300ms ease, border-color 300ms ease;/);
});

test("the city lights up once per app load; after it only a window whose ticket changed relights", () => {
  const ciudad = read("components/home/ciudad.tsx");
  const css = read("index.css");
  // Once: a module flag, read when the city is first drawn and set after it.
  assert.match(ciudad, /const encendida = \{ inicio: false, oficina: false \};/);
  assert.match(ciudad, /useState\(\(\) => !encendida\[cual\]\)/);
  assert.match(ciudad, /data-enciende=\{enciende \|\| undefined\}/);
  // The entrance is fixed when a tower mounts, so a re-render while it plays never cuts it short.
  assert.match(ciudad, /const \[entra\] = useState\(enciende\);/);
  assert.match(css, /\.city\[data-enciende\] \.city-bld \{ animation: city-build/);
  assert.match(css, /\.city-win\[data-switch\]:not\(\[data-tone="dark"\]\) \{ animation: city-switch/);
  // Later a changed window relights through the Web Animations API, skipped under reduced motion.
  assert.match(ciudad, /prev\.get\(n\) === tone\) return;/);
  assert.match(ciudad, /el\.animate\(/);
  assert.match(ciudad, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches\) return;/);
  // The flash stays in the window's own colour: no brightness filter, which clips amber to lemon.
  const sw = css.slice(css.indexOf("@keyframes city-switch"), css.indexOf("@keyframes city-after"));
  assert.doesNotMatch(sw, /brightness/);
  assert.match(sw, /var\(--tone\)/);
  // Windows are keyed by their ticket's place, not their grid cell, so a new ticket never redraws the tower.
  assert.match(ciudad, /key=\{c\.n\}/);
  // Clip, filter and opacity only: nothing that moves the layout.
  const kf = css.slice(css.indexOf("@keyframes city-build"), css.indexOf("@keyframes city-after"));
  assert.doesNotMatch(kf, /\b(width|height|top|left|margin)\s*:/);
});

test("the sky's loops hold still off screen or in a hidden tab, and reduced motion has no entrance", () => {
  const ciudad = read("components/home/ciudad.tsx");
  const css = read("index.css");
  assert.match(ciudad, /new IntersectionObserver/);
  assert.match(ciudad, /toggleAttribute\("data-quiet", !seen \|\| document\.hidden\)/);
  assert.match(css, /\.city\[data-quiet\] \*, \.city\[data-quiet\] \*::after \{ animation-play-state: paused !important; \}/);
  const reduce = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)", css.indexOf(".city[data-enciende] .city-bld, .city[data-enciende] .city-tower > *")));
  assert.match(reduce, /\.city-win[^{]*\{ animation: none !important; \}/);
  // No entrance at all under reduced motion: the city is just there.
  assert.match(reduce, /\.city\[data-enciende\] \.city-bld, \.city\[data-enciende\] \.city-tower > \*, \.city-win\[data-switch\] \{ animation: none !important; \}/);
});

// PLA-373: the old nav and its animated Bandeja badge are gone (Bandeja's count sits in the «…» menu); the header's one
// count is Te toca's.
test("the Te toca count: it rolls, and nothing loops on a page open all day", () => {
  const nav = read("components/main-nav.tsx");
  const badge = nav.slice(nav.indexOf("const ScreenBadge"), nav.indexOf("export const ScreenHeaderNav"));
  assert.match(badge, /<Cifra value=\{n\} \/>/);
  assert.doesNotMatch(badge, /repeat|animate-ping|infinite/, "no loop on a page open all day");
});

test("a tile's signals crossfade or fold when they change, and not on first paint", () => {
  const parts = read("components/home/parts.tsx");
  const cambia = parts.slice(parts.indexOf("function Cambia"), parts.indexOf("function fmtKb"));
  assert.match(cambia, /<AnimatePresence initial=\{false\} mode="popLayout">/);
  // PLA-I77-1: Inicio's sky has no headline any more.
  assert.doesNotMatch(parts, /headline[.=}]/);
  // Signals are keyed by their kind, so «2 decisiones» → «3 decisiones» is the same line changing its words.
  assert.match(parts, /<motion\.span key=\{s\.kind\}/);
  assert.match(parts, /<AnimatePresence initial=\{false\}>\s*\{signals\.map/);
});

test("PLA-I77: Inicio's city keeps its legend in view (board Inicio); the Oficina keeps the «i»", () => {
  const ciudad = read("components/home/ciudad.tsx");
  const inicio = ciudad.slice(ciudad.indexOf("export function Ciudad("), ciudad.indexOf("export function CiudadOficina("));
  assert.match(inicio, /<LeyendaNoche \/>/);
  assert.doesNotMatch(inicio, /<LegendButton/);
  assert.doesNotMatch(inicio, /headline[.=}]/);
  const oficina = ciudad.slice(ciudad.indexOf("export function CiudadOficina("));
  assert.match(oficina, /<LegendButton id="city-legend" \/>/);
  const button = ciudad.slice(ciudad.indexOf("function LegendButton("), ciudad.indexOf("const FLOOR_TONE"));
  assert.match(button, /aria-expanded=\{open\}/);
  assert.match(button, /aria-label=\{w\.legendButton\}/);
  assert.match(button, /e\.key !== "Escape"/);
  assert.match(button, /hidden=\{!open\}/);
});
