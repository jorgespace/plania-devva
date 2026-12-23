// PLA-I3-2: the project view's one bar, the list's head (meta above the sentence, Reanudar under it while paused, the
// pulse's figure) and Borrar in Ajustes. Words from ui/src/lib/barra.ts; components server-rendered with fake data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const words = await load("lib/barra.ts");
const ajustesWords = await load("lib/ajustes.ts");
const todo = await load("components/corriente/todo.tsx");
const ajustes = await load("components/corriente/ajustes.tsx");
const h = React.createElement;
const html = (el: React.ReactElement, client = new QueryClient()) => renderToStaticMarkup(h(QueryClientProvider, { client }, h(MemoryRouter, { initialEntries: ["/ceo"] }, el)));
const page = readFileSync(new URL("../ui/src/pages/corriente.tsx", import.meta.url), "utf8");
const strip = readFileSync(new URL("../ui/src/components/corriente/strip.tsx", import.meta.url), "utf8");

test("I3-2: the bar's words", () => {
  assert.deepEqual(words.barState(false), { label: "En marcha", pausar: "Pausar", reanudar: null });
  assert.deepEqual(words.barState(true), { label: "En pausa", pausar: null, reanudar: "Reanudar" });
  assert.equal(words.todoCount(0), null);
  assert.equal(words.todoCount(1), "1 ABIERTA");
  assert.equal(words.todoCount(7), "7 ABIERTAS");
  // PLA-135: Archivo and its count are gone.
  assert.equal((words as Record<string, unknown>).archivoCount, undefined);
  // PLA-I71-1: the door counts agents, not who works (that shows on the list).
  assert.equal(words.teamWord(4), "4 AGENTES");
  assert.equal(words.teamWord(1), "1 AGENTE");
  assert.equal(words.teamWord(4, "en"), "4 AGENTS");
  // PLA-I77-5: the meta line above the head is gone.
  assert.equal((words as Record<string, unknown>).metaLine, undefined);
  assert.equal(words.pulsoLabel(14), "Pasos hechos en 14 días");
});

const pulso = { days: Array.from({ length: 14 }, (_, i) => ({ day: `2026-11-${String(5 + i).padStart(2, "0")}`, n: i % 3 })), total: 13, tz: "UTC" };
const withPulso = () => {
  const c = new QueryClient();
  c.setQueryData(["pulso", "filmia"], pulso);
  return c;
};

test("I3-2, PLA-I77-5: the head holds no meta line, no sentence and no pulse", () => {
  const out = html(h(todo.Cabeza, { slug: "filmia" }), withPulso());
  assert.ok(!out.includes("data-pmeta") && !out.includes("data-frase") && !out.includes("<h2"), "no meta line, no sentence");
  assert.ok(!out.includes("cor-pulso") && !out.includes("<i "), "the pulse is gone");
  assert.ok(!out.includes("data-reanudar"), "running: no Reanudar");
});

test("PLA-I77-6: paused, the head shows no Reanudar and no nudge; the bar resumes it", () => {
  assert.match(page, /resumeHref=\{pausaDe\(paused, project\.paused\) === "proyecto" \? hojaHref\("reanudar", project\.slug\) : undefined\}/);
  assert.equal((words as Record<string, unknown>).reanudarLabel, undefined);
  assert.doesNotMatch(page, /reanudar=\{/);
  assert.match(page, /nudge=\{pausaDe\(paused, p\.paused\) === "proyecto" \? undefined : nudge\}/);
  assert.match(page, /primary=\{!p\.paused && c\.grupo === "toca"/);
  // PLA-I112-1: the floating Pedir keeps the rule: white only while nothing in the project waits on the owner.
  assert.match(page, /primary=\{!project\.paused && !decisions\.some\(\(d\) => d\.project === project\.slug && pending\(d\)\)\}/);
});

test("I3-2: Borrar opens from Ajustes (the same ?hoja=borrar sheet), not from the bar", () => {
  const out = html(h(ajustes.AjustesBorrar, { title: "Café Lindo", to: "/ceo?proyecto=cafe-lindo&t=ajustes&hoja=borrar:cafe-lindo" }));
  assert.ok(out.includes(ajustesWords.SECCIONES.borrar.titulo));
  assert.match(out, /<a class="aj-btn red big" data-control="borrar" href="\/ceo\?proyecto=cafe-lindo&amp;t=ajustes&amp;hoja=borrar:cafe-lindo"[^>]*>Borrar Café Lindo<\/a>/);
  assert.equal(ajustesWords.borrarBoton("Café Lindo"), "Borrar Café Lindo");
  assert.match(page, /<Ajustes p=\{p\} borrarTo=\{hojaHref\("borrar", p\.slug\)\} docTo=/);
  assert.ok(!/data-control="borrar"/.test(strip), "the bar has no Borrar");
  assert.ok(!/deleteHref/.test(page));
});

test("I3-2: the page draws one bar for a project and keeps its keys", () => {
  assert.ok(!/\bStrip\b/.test(page.replace(/cor-strip-back/g, "")), "the strip is gone");
  assert.equal((page.match(/<ProjectBar\b/g) ?? []).length, 1);
  // ↑/↓ walk the lanes, E/M open doors, Esc steps out. PLA-135: A opened Archivo, which is gone.
  assert.match(page, /e\.key === "ArrowUp" \|\| e\.key === "ArrowDown"/);
  assert.match(page, /const door: Tab \| null = k === "e" \? "equipo" : k === "m" \? "maquinas" : null;/);
  assert.match(page, /go\(escFrom\(at\), true\)/);
  // PLA-129: no project menu in the bar any more (nothing to close on Esc): the name links to its home (PLA-I81-1: the Panel).
  assert.ok(!/aria-haspopup/.test(strip), "no menu");
  assert.match(strip, /data-control="abrir-panel"/);
});
