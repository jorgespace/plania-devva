// PLA-I88-17: the brief card once its idea is planned: one line per shape in both languages, the why under it, which of
// Empezar a construir / Cambiar forma / Deshacer show, and the «Cambiar forma» menu. Rendered with react-dom/server; no
// browser, no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const card = await load("lib/brief-plan-card.ts");
const { PlannedIdea } = await load("components/corriente/plan-card.tsx");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");

const row = (result: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({ code: "W1", slug: "workia", project: "Workia", title: "Renewals", state: "done", note: null, round: 1, request_id: "11111111-2222-4333-8444-555555555555", initiative_title: null, result, ...extra });
const made = (shape: string, more: Record<string, unknown> = {}) => row({ code: "W1", status: "created", shape, why: "it is one small change", ...more });

test("PLA-I88-17: the card's line per shape, in Spanish and English", () => {
  const cases: [unknown, string, string][] = [
    [made("ticket", { ticket_keys: ["WRK-31"] }), "Un ticket: WRK-31", "One ticket: WRK-31"],
    [row({ code: "W1", status: "created", shape: "extend", initiative_key: "WRK-I14", ticket_keys: ["WRK-I14-6", "WRK-I14-7"] }, { initiative_title: "Contratos" }), "Sumada a Contratos: 2 tickets", "Added to Contratos: 2 tickets"],
    [made("initiative", { initiative_key: "WRK-I19", ticket_keys: ["a", "b", "c", "d"] }), "Iniciativa nueva WRK-I19: 4 tickets", "New initiative WRK-I19: 4 tickets"],
    [made("sketch_first", { idea_key: "WRK-IDEA9" }), "Primero un boceto: Artist la tiene", "Sketch first: Artist has it"],
    [made("research_first", { idea_key: "WRK-IDEA9" }), "Primero investigar: Research la tiene", "Research first: Research has it"],
    [row({ code: "W1", status: "duplicate", shape: "duplicate", idea_key: "WRK-IDEA7" }), "Ya existe: WRK-IDEA7", "Already exists: WRK-IDEA7"],
    [row({ code: "W1", status: "not_now", shape: "not_now", why: "it costs money" }), "Ahora no: it costs money", "Not now: it costs money"],
    [row({ code: "W1", status: "undone" }), "Deshecha: lo que se había creado quedó cerrado", "Undone: what was made is closed"],
    [row(null, { round: 2, state: "queued" }), "El PO la está planeando otra vez con la forma que elegiste", "The PO is planning it again with the shape you chose"],
  ];
  for (const [p, es, en] of cases) {
    const l = card.cardLine(p);
    assert.equal(card.PLAN_CARD_WORDS.es.line(l), es);
    assert.equal(card.PLAN_CARD_WORDS.en.line(l), en);
  }
  assert.equal(card.cardLine(row(null)), null, "round 1 still queued: the plan line says it");
});

test("PLA-I88-17: which buttons show", () => {
  assert.deepEqual(card.cardActions(made("ticket", { ticket_keys: ["WRK-31"] })), { start: true, reshape: true, undo: true });
  assert.deepEqual(card.cardActions(made("ticket", { ticket_keys: ["WRK-31"], started: ["WRK-31"] })), { start: false, reshape: true, undo: true }, "started once");
  assert.deepEqual(card.cardActions(made("sketch_first", { idea_key: "WRK-IDEA9" })), { start: false, reshape: true, undo: true }, "a sketch has nothing to build yet");
  assert.deepEqual(card.cardActions(row({ code: "W1", status: "not_now", why: "x" })), { start: false, reshape: true, undo: false });
  assert.deepEqual(card.cardActions(row({ code: "W1", status: "undone" })), { start: false, reshape: false, undo: false });
  assert.deepEqual(card.cardActions(made("ticket", { ticket_keys: ["WRK-31"] }) && { ...made("ticket", { ticket_keys: ["WRK-31"] }), state: "running" }), { start: false, reshape: false, undo: false });
});

test("PLA-I88-17: the Cambiar forma menu leaves out the shape it has and names open initiatives", () => {
  const inis = [{ key: "WRK-I14", title: "Contratos" }, { key: "WRK-I19", title: "Renovaciones" }];
  const fromTicket = card.reshapeOptions(made("ticket", { ticket_keys: ["WRK-31"] }), inis, "es");
  assert.deepEqual(fromTicket.map((o: any) => [o.shape, o.initiative ?? null, o.label]), [
    ["extend", "WRK-I14", "Ponerla en Contratos"],
    ["extend", "WRK-I19", "Ponerla en Renovaciones"],
    ["initiative", null, "Que sea su propia iniciativa"],
    ["sketch_first", null, "Primero un boceto"],
  ]);
  const fromInitiative = card.reshapeOptions(made("initiative", { initiative_key: "WRK-I19", ticket_keys: ["x"] }), inis, "en");
  assert.deepEqual(fromInitiative.map((o: any) => o.label), ["Make it one ticket", "Put it in Contratos", "Sketch it first"], "its own initiative is not offered as a place to put it");
});

test("PLA-I88-17: the card renders the line, the why, the keys and the three buttons", () => {
  const html = (p: unknown, readOnly = false) =>
    renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        React.createElement(MemoryRouter, null, React.createElement(PlannedIdea, { plan: p, language: "es", readOnly, fallback: "En cola", links: { paso: (s: string, k: string) => `/p/${s}?task=${k}`, idea: (s: string, k: string) => `/p/${s}?task=${k}` } })),
      ),
    );
  const out = html(made("initiative", { initiative_key: "WRK-I19", ticket_keys: ["WRK-I19-1", "WRK-I19-2"] }));
  assert.match(out, /Iniciativa nueva WRK-I19: 2 tickets/);
  assert.match(out, /Por qué:<\/b> it is one small change/);
  assert.match(out, /href="\/p\/workia\?task=WRK-I19"/);
  for (const a of ["plan-start", "plan-reshape", "plan-undo"]) assert.match(out, new RegExp(`data-act="${a}"`), a);
  assert.match(out, /Empezar a construir/);
  assert.doesNotMatch(html(made("ticket", { ticket_keys: ["WRK-31"] }), true), /data-act="plan-/, "read only shows no button");
  assert.match(html(row(null)), /En cola/, "still queued: the plan line");
});
