// PLA-201: a step In progress whose PR is open and green but whose finish was refused is the owner's call: the row says
// the PR is ready and why the delivery did not go through, and offers «Entregar así» instead of only «Detener».
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const cosasLib = await load("lib/cosas.ts");
const todo = await load("components/corriente/todo.tsx");
const palanca = await load("components/corriente/palanca.tsx");
const h = React.createElement;
const html = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: ["/ceo"] }, el)));

const etapa = (e: string, live = false) => ({ etapa: e, qa: null, holder: { agent: "taller", role: "taller" }, live, since: "2026-11-30T01:00:00Z", ci: "success", reason: null });
const rota = { check: "test", line: "2 failing", at: "2026-11-30T01:05:00Z", pr: "https://github.com/o/app/pull/12" };
const step = (over: Record<string, unknown> = {}) => ({ key: "APP-7", title: "Quitar el flujo viejo", status: "In progress", phase: 1, parent_key: null, etapa: etapa("construyendo", true), ...over });
const project = (loose: any[], team: any[] = []): any => ({
  slug: "app",
  title: "App",
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team,
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 0, in_progress: 1 },
  tablero: { initiatives: [], loose, loose_done: 0, done_initiatives: [] },
  pedidos: [],
});
const links = { open: (c: any) => `/x/${c.key}`, hecha: (k: string) => `/h/${k}`, idea: (k: string) => `/i/${k}`, hecho: "/hecho" };
const running = [{ slug: "taller-app", role: "taller", state: "running", now: { ticket: "APP-7", run_id: "run-1", since: "2026-11-30T01:00:00Z" } }];
const rowOf = (p: any) => cosasLib.cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }).grupos.flatMap((g: any) => g.cosas).find((c: any) => c.key === "APP-7");

test("PLA-201: a step with a green PR and a refused finish is «Te toca», says why, and offers Entregar así", () => {
  const p = project([step({ entrega_rota: rota })], running);
  const c = rowOf(p);
  assert.equal(c.grupo, "toca");
  assert.deepEqual(c.palanca, { kind: "entregar", key: "APP-7" });
  assert.equal(c.espera, "El PR está listo, pero la entrega no pasó: la revisión local «test» falló (2 failing).");
  assert.doesNotMatch(c.espera, /APP-7|jl\//, "no ticket keys or branch names on screen");
  const out = html(h(todo.TodoList, { p, cosas: cosasLib.cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }), links, companyPaused: false }));
  assert.match(out, /la entrega no pasó/);
  // The lever: «Entregar así», which calls the delivery for that step.
  const calls: string[] = [];
  const acts = { busy: null, failed: {}, decisions: { errors: {} }, entregar: (slug: string, key: string) => calls.push(`${slug}/${key}`) };
  const lever = html(h(palanca.Palanca, { p, c, primary: true, acts, decisions: [], links: { entrega: () => "", tetoca: () => "", idea: () => "", publicar: "", ahora: {} }, onFijar: () => undefined }));
  assert.match(lever, /data-control="entregar-asi"[^>]*>Entregar así</);
  assert.equal(palanca.busyKey("app", c.palanca), "entregar-APP-7");
});

test("PLA-201: without a refused finish the same step still reads «Se mueve» with Detener", () => {
  const c = rowOf(project([step()], running));
  assert.equal(c.grupo, "mueve");
  assert.deepEqual(c.palanca, { kind: "detener", run: "run-1" });
});

test("PLA-201: a step that is Needs owner with a green PR and a refused finish also gets the merge path", () => {
  const c = rowOf(project([step({ status: "Needs owner", etapa: etapa("te_toca"), entrega_rota: rota })]));
  assert.equal(c.grupo, "toca");
  assert.deepEqual(c.palanca, { kind: "entregar", key: "APP-7" });
});
