// PLA-I106-5: a question asked from Pedir · Preguntar opens in the ficha's frame (ver=duda:<id>), with no rail. The
// pure part (lib/ficha-duda.ts), the address and the view server-rendered with fake data. The states, the sizes and
// the requests it sends are checked in a browser and reported on the ticket.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const fd = await load("lib/ficha-duda.ts");
const co = await load("lib/corriente.ts");
const view = await load("components/corriente/ficha-duda.tsx");
const { FICHA_DUDA_WORDS } = await load("lib/ficha-duda-words.ts");
const h = React.createElement;
const src = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");

const NOW = Date.parse("2026-11-30T12:00:00Z");
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const fmt = (iso: string) => `@${iso.slice(11, 16)}`;
const LONG = "How many group games were played this week and how many were left before the third round? I want to know whether the new clock helps.";
const answer = (over: Record<string, unknown> = {}) => ({ short: "41 games were played and 9 were left.", why: ["I counted the games of the week.", " "], sources: [{ path: "src/games/group.ts", line: 42, missing: false }, { path: "src/games/clock.ts", line: null, missing: true }], branch: "main", commit: "4c1e9a2", sure: "seen", tried: false, fix: "Add a weekly counter to the panel.", by: "product-owner", ...over });
const duda = (over: Record<string, unknown> = {}) => ({ id: "q-1", text: LONG, asked_at: at(10), state: "lista", trail: ["Opened src/games/group.ts", "Searched for the third round"], started_at: at(8), answered_at: at(5), answer: answer(), held: null, ...over });

test("PLA-I106-5: the head's title is the question's first sentence, or its first words; the page keeps it whole", () => {
  assert.equal(fd.dudaTitle("Is the clock on?  It looks off."), "Is the clock on?");
  const t = fd.dudaTitle(LONG);
  assert.ok(t.length <= 81 && t.endsWith("…"), t);
  assert.ok(LONG.startsWith(t.slice(0, -1)), "cut at a word, nothing rewritten");
  assert.ok(!/\s…$/.test(t));
  assert.equal(fd.dudaTitle("short one"), "short one");
  assert.equal(fd.dudaTitle("x".repeat(200)).length, 81);
});

test("PLA-I106-5: the chip, the eyebrow and how long the answer took", () => {
  assert.deepEqual(fd.dudaHead({ state: "lista" }, "es"), { tone: "ok", text: "El PO respondió" });
  assert.equal(fd.dudaHead({ state: "leyendo" }, "es").tone, "live");
  assert.equal(fd.dudaHead({ state: "cola" }, "es").tone, "calm");
  assert.equal(fd.dudaHead({ state: "sin_respuesta" }, "es").tone, "bad");
  assert.equal(fd.tardo(duda()), "3 min");
  assert.equal(fd.tardo(duda({ started_at: null })), "5 min");
  assert.equal(fd.tardo(duda({ answered_at: null })), null);
  assert.equal(fd.dudaEye(duda(), fmt, "es"), `Duda · el PO respondió · ${fmt(at(5))} · tardó 3 min`);
  assert.equal(fd.dudaEye(duda({ state: "cola", answered_at: null }), fmt, "es"), `Duda · en cola · preguntaste ${fmt(at(10))}`);
  assert.equal(fd.dudaEye(duda({ state: "leyendo", answered_at: null }), fmt, "es"), `Duda · el PO lee el código · desde ${fmt(at(8))}`);
  assert.match(fd.dudaEye(duda({ state: "sin_respuesta", answered_at: null }), fmt, "es"), /sin respuesta/);
});

test("PLA-I106-5: a question with no answer yet says who has it, in one line; an answered one says nothing", () => {
  assert.equal(fd.esperaLine(duda(), "PO", fmt, "es"), null);
  assert.match(fd.esperaLine(duda({ state: "cola" }), "PO de Demo", fmt, "es"), /^PO de Demo ya tiene tu pregunta desde @/);
  const held = fd.esperaLine(duda({ state: "cola", held: "The team is full" }), "PO", fmt, "es");
  assert.match(held, /todavía no la empieza: The team is full\. Espera desde @/);
  assert.match(fd.esperaLine(duda({ state: "leyendo" }), "PO", fmt, "es"), /está leyendo el código desde @/);
  assert.match(fd.esperaLine(duda({ state: "sin_respuesta" }), "PO", fmt, "es"), /terminó sin contestar/);
});

test("PLA-I106-5: «Cómo lo sabe» is only what the answer carries, and nothing when it carries nothing", () => {
  const c = fd.comoOf(duda(), "es");
  assert.deepEqual(c.why, ["I counted the games of the week."]);
  assert.equal(c.sure, "Lo vio en el código. No lo probó en vivo.");
  assert.equal(c.trail.length, 2);
  assert.deepEqual(c.sources, [
    { path: "src/games/group.ts", note: "línea 42" },
    { path: "src/games/clock.ts", note: "ya no existe" },
  ]);
  assert.equal(fd.comoOf(duda({ answer: null }), "es"), null);
  assert.equal(fd.comoOf(duda({ trail: [], answer: answer({ why: [], sources: [], sure: "" }) }), "es"), null);
  assert.ok(fd.comoOf(duda({ trail: [], answer: { short: "x" } }), "es") === null, "an answer of an older shape does not break the page");
  assert.equal(fd.canAsk("  ab "), false);
  assert.equal(fd.canAsk("abc"), true);
});

test("PLA-I106-5: the address is one kind more of the same helpers, in the Todo tab", () => {
  assert.equal(co.verParam({ kind: "duda", id: "q-1" }), "duda:q-1");
  assert.deepEqual(co.verOf("duda:q-1"), { kind: "duda", id: "q-1" });
  assert.equal(co.verOf("duda:"), null);
  assert.equal(co.verOf("dudas:q-1"), null);
  const to = co.linkTo({ slug: "demo", tab: "todo", ver: { kind: "duda", id: "q-1" } });
  assert.match(to, /proyecto=demo/);
  assert.match(decodeURIComponent(to), /ver=duda:q-1/);
  const page = src("pages/corriente.tsx");
  assert.match(page, /at\.ver\?\.kind === "duda"/);
  assert.match(page, /<DudaFicha\b/);
  assert.match(page, /onAsk=\{ask\}/, "the ficha sends through the thread's own handler");
  assert.match(page, /dudaTo=\{/);
});

const project = { slug: "demo", title: "Demo", team: [], orders: [], paused: false, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const draw = (list: any[] | null, id = "q-1") => {
  const qc = new QueryClient();
  if (list) qc.setQueryData(["consultas", "demo"], { consultas: list });
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, null, h(view.DudaFicha, { p: project, id, now: NOW, timeZone: "UTC", onAsk: async () => ({}), links: { duda: (x: string) => `/duda/${x}`, thing: (k: string) => `/cosa/${k}` }, onClose: () => {} }))));
};
const inOrder = (out: string, order: string[]) => {
  let i = -1;
  for (const s of order) {
    const j = out.indexOf(s, i + 1);
    assert.ok(j > i, `${s} comes after the one before it`);
    i = j;
  }
};

test("PLA-I106-5: an answered question: the head, the whole question, the answer, how it knows and the follow-up, with no rail", () => {
  const out = draw([duda()]);
  assert.doesNotMatch(out, /class="fi-crew"/);
  inOrder(out, [
    'class="fi fd-ficha"',
    'class="fi-head"',
    'data-kind="duda">Duda<',
    'data-estado="ok"',
    "El PO respondió",
    // PLA-365: the close is an ✕ whose tooltip names Esc; no team badge in the head.
    'title="Cerrar esta ventana (Esc)" aria-keyshortcuts="Escape" data-control="ficha-cerrar"',
    "Lo que preguntaste",
    "data-duda-pregunta",
    "whether the new clock helps.",
    "data-duda-respuesta",
    "La respuesta",
    "41 games were played and 9 were left.",
    "data-duda-como",
    "Cómo lo sabe",
    "I counted the games of the week.",
    "Lo vio en el código. No lo probó en vivo.",
    'data-control="consulta-rastro"',
    "src/games/group.ts",
    "línea 42",
    "data-duda-seguir",
    "Seguir con esto",
    'data-control="duda-mas"',
    'data-control="duda-preguntar"',
    'data-control="pedirlo-ya"',
    'data-control="pedirlo-forma"',
  ]);
  assert.ok(!/class="fi-rail|fi-fold/.test(out), "a question has no rail");
  assert.ok(!/>main<|4c1e9a2/.test(out), "no branch and no commit on the screen");
  assert.ok(!out.includes("data-duda-espera"));
  const noFix = draw([duda({ answer: answer({ fix: null }) })]);
  assert.ok(!/pedirlo-ya|pedirlo-forma/.test(noFix), "nothing to ask for, no «Pedirlo»: the same rule as the thread");
  assert.match(noFix, /data-control="duda-preguntar"/);
  const bare = draw([duda({ trail: [], answer: answer({ why: [], sources: [], sure: "" }) })]);
  assert.ok(!bare.includes("data-duda-como"), "the card is left out when there is nothing to put in it");
});

test("PLA-I106-5: waiting, being read, held and with no answer", () => {
  const cola = draw([duda({ state: "cola", answer: null, answered_at: null, started_at: null, trail: [] })]);
  assert.match(cola, /data-state="cola"/);
  assert.match(cola, /data-duda-espera[^>]*>[\s\S]*ya tiene tu pregunta/);
  assert.ok(!/data-duda-respuesta|duda-preguntar|consulta-otra-vez/.test(cola));
  const held = draw([duda({ state: "cola", answer: null, answered_at: null, held: "The team is full" })]);
  assert.match(held, /todavía no la empieza: The team is full\./);
  const reading = draw([duda({ state: "leyendo", answer: null, answered_at: null })]);
  assert.match(reading, /data-estado="live"/);
  inOrder(reading, ["data-duda-espera", "data-duda-rastro", "Lo que va leyendo", "Opened src/games/group.ts"]);
  const failed = draw([duda({ state: "sin_respuesta", answer: null, answered_at: null })]);
  assert.match(failed, /data-estado="bad"/);
  assert.match(failed, /terminó sin contestar/);
  assert.match(failed, /data-control="consulta-otra-vez"/);
});

test("PLA-I106-5: a read on its way and a question that is no longer listed are one line", () => {
  assert.match(draw(null), /class="fi-state" role="status" aria-busy="true"/);
  const gone = draw([duda()], "q-9");
  assert.match(gone, /data-duda-ausente/);
  assert.match(gone, /data-control="ficha-cerrar">Volver a la lista/);
});

test("PLA-I106-5: the ficha sends what the thread sends, and the thread links to it", () => {
  const ficha = src("components/corriente/ficha-duda.tsx");
  const thread = src("components/corriente/pedir.tsx");
  assert.match(ficha, /text: pw\.about\(c\.text\.slice\(0, 200\), more\.trim\(\)\)\.slice\(0, ASK_MAX\), mode: "pregunta"/);
  assert.match(thread, /about\(c\.text\.slice\(0, 200\), /, "the thread's follow-up is the same sentence");
  assert.match(ficha, /mode, consulta: c\.id \}/, "a request made from an answer carries the question, as the thread's does");
  assert.match(ficha, /useEscCloses\(onClose\)/);
  assert.match(thread, /className="cor-thread-open"[^>]*data-control="consulta-abrir"/);
  assert.match(src("corriente.css"), /\.cor-thread-open \{[^}]*min-height: 32px/);
  const css = src("ficha-duda.css");
  assert.ok(!/!important/.test(css));
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.match(m[1]!, /var\(--fi-t-|inherit/, `font-size ${m[1]} comes from the frame's tokens`);
  assert.match(css, /calc\(\(100% - 1080px\) \/ 2\)/, "one centred column, 1080px at most");
  assert.match(src("index.css"), /@import "\.\/ficha-duda\.css";/);
});

test("PLA-I106-5: every word in both languages, and none names the machinery", () => {
  const keys = (o: Record<string, unknown>): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Record<string, unknown>).map((x) => `${k}.${x}`) : [k]));
  assert.deepEqual(keys(FICHA_DUDA_WORDS.es).sort(), keys(FICHA_DUDA_WORDS.en).sort());
  const flat = (o: Record<string, unknown>): string[] => Object.values(o).flatMap((v) => (typeof v === "string" ? [v] : typeof v === "function" ? [String((v as (...a: unknown[]) => unknown)("x", "y", "z"))] : v && typeof v === "object" ? flat(v as Record<string, unknown>) : []));
  for (const s of flat(FICHA_DUDA_WORDS.es)) assert.doesNotMatch(s, /sandbox|\bgate\b|corrida|\brama\b|ticket/i, s);
});
