// PLA-183: every run prompt tells the run its exact actor, so its first write is not lost to ACTOR_MISMATCH.
import { test } from "node:test";
import assert from "node:assert/strict";

const { userPrompt } = await import("../src/runner/runner.js");
const { consultaPrompt } = await import("../src/pedidos/consultas.js");
const { marksPrompt } = await import("../src/brand/marks.js");
const { runActor } = await import("../src/runner/run-actor.js");

const said = /actor session_id run-1 \(leave agent and machine out: this run's token fills them, and any other agent name is refused\)/;
const base = { agent: "Taller", role: "taller" as const, project: { slug: "tienda", title: "Tienda" }, goal: null, workspace: null, sessionId: "run-1" };

test("PLA-183 #1: a ticket run, an idea run and a run with no ticket are each told to leave agent out", () => {
  const ticket = userPrompt({ ...base, task: { key: "TND-7", title: "Algo" } } as any);
  const idea = userPrompt({ ...base, agent: "Research", role: "research", task: { key: "TND-IDEA3", title: "Idea" } } as any);
  const none = userPrompt({ ...base, agent: "PO", role: "product-owner", task: null } as any);
  for (const p of [ticket, idea, none]) assert.match(p, said);
  // the canary and the brief e2e read the session from this prefix
  for (const p of [ticket, idea, none]) assert.equal(/actor session_id (run-[0-9a-f]+)/.exec(p)?.[1], "run-1");
});

test("PLA-183 #2: a question run and a marks run say it the same way", () => {
  const q = consultaPrompt({ agent: "PO", project: { slug: "tienda", title: "Tienda" }, consulta: { id: "c1", text: "¿Qué falta?" }, cwd: "/w", sessionId: "run-1" } as any);
  const hints = { about: "Una tienda", feel: [], avoid: [], colors: [], images: [], like: null };
  const m = marksPrompt({ agent: "Artist", project: { slug: "tienda", title: "Tienda" }, request: { id: "x", hints } as any, sessionId: "run-1", imageDir: "/x" });
  assert.match(q, said);
  assert.match(m, said);
  assert.ok(!runActor("run-1").includes("plania-runner"), "the token's name is the server's, never written into a prompt");
});
