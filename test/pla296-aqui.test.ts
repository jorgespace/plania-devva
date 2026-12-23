// PLA-296, PLA-297: inside a project a question opens where it lives (its idea, request, initiative or step), never on
// the company's Te toca; the initiative's bar and the step's bar say the same thing about what waits. Pure parts here;
// the clicks and the answer run in the real-browser pass.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const aqui = await load("lib/aqui.ts");
const view = await load("components/corriente/aqui.tsx");
const pf = await load("lib/paso-ficha.ts");

type Json = Record<string, any>;
const dec = (x: Json): Json => ({ id: "q-1", project: "demo", title: "¿Qué hacemos?", kind: "question", options: null, actions: ["responder", "descartar"], state: null, at: "2026-12-07T10:00:00.000Z", ref: null, detail: null, links: [], asker: { agent: "taller-demo", role: "taller" }, ...x });

test("every kind of thing a question hangs on has its own in-project target", () => {
  const cases: [Json, Json][] = [
    [dec({ ref: "DEMO-I4-2" }), { ver: { kind: "paso", key: "DEMO-I4-2" }, extra: { decision: "q-1" } }],
    [dec({ ref: "DEMO-12" }), { ver: { kind: "paso", key: "DEMO-12" }, extra: { decision: "q-1" } }],
    [dec({ ref: "DEMO-I4" }), { ver: { kind: "iniciativa", key: "DEMO-I4" }, extra: { decision: "q-1" } }],
    // A request is an idea on the server: its own ficha.
    [dec({ ref: "DEMO-IDEA7" }), { ver: { kind: "idea", key: "DEMO-IDEA7" }, extra: { decision: "q-1" } }],
    // A PO proposal or plan carries no ref: the thing it links.
    [dec({ id: "m-9", kind: "proposal", links: [{ kind: "idea", ref: "DEMO-IDEA3", title: "x" }] }), { ver: { kind: "idea", key: "DEMO-IDEA3" }, extra: { decision: "m-9" } }],
    [dec({ id: "m-8", kind: "plan", links: [{ kind: "pr", ref: "https://github.com/x/y/pull/1", title: "PR" }, { kind: "ticket", ref: "DEMO-I2", title: "x" }] }), { ver: { kind: "iniciativa", key: "DEMO-I2" }, extra: { decision: "m-8" } }],
    // A consulta answer or anything that hangs on nothing: the project's own decision view.
    [dec({ id: "m-7", kind: "proposal" }), { ver: { kind: "entrega", id: "m-7" }, extra: {} }],
    // A delivery keeps its Entrega (before/after, Aceptar, Así no).
    [dec({ id: "m-6", kind: "pr", ref: "DEMO-I4-1", actions: ["fusionar", "cambios"] }), { ver: { kind: "entrega", id: "m-6" }, extra: {} }],
  ];
  for (const [d, want] of cases) assert.deepEqual(aqui.answerAt(d), want, `${d.kind} ${d.ref}`);
  assert.equal(aqui.answerAt(dec({ kind: "release" })), null);
  // A URL in ref is never a key.
  assert.equal(aqui.thingKeyOf({ ref: "https://github.com/x/y/pull/3", links: [] }), null);
});

test("the address stays in the project and opens the card", () => {
  const href = view.answerHref("demo", dec({ ref: "DEMO-I4-2" }), "panel");
  const q = new URLSearchParams(href.split("?")[1]);
  assert.equal(q.get("proyecto"), "demo");
  assert.equal(q.get("ver"), "paso:DEMO-I4-2");
  assert.equal(q.get("decision"), "q-1");
  assert.equal(q.get("v"), null, "never the company's Te toca view");
  const none = new URLSearchParams(view.answerHref("demo", dec({ id: "m-7", kind: "proposal" })).split("?")[1]);
  assert.equal(none.get("proyecto"), "demo");
  assert.equal(none.get("ver"), "entrega:m-7");
  assert.equal(aqui.withDecision("/ceo?proyecto=demo&ver=paso%3AX", "q-2"), "/ceo?proyecto=demo&ver=paso%3AX&decision=q-2");
});

test("what waits on a thing: open ones only, questions before deliveries", () => {
  const list = [
    dec({ id: "m-1", kind: "pr", ref: "K", actions: ["fusionar"], at: "2026-12-07T09:00:00.000Z" }),
    dec({ id: "q-2", ref: "K", at: "2026-12-07T11:00:00.000Z" }),
    dec({ id: "q-3", ref: "K", state: { action: "responder", at: "x", result: {} } }),
    dec({ id: "m-4", kind: "plan", ref: "K", actions: ["empezar"], plan: { later_at: "2026-12-07T08:00:00.000Z" } }),
    dec({ id: "r-5", kind: "release", ref: "K" }),
    dec({ id: "q-6", ref: "OTHER" }),
  ];
  assert.deepEqual(aqui.waitingOn("K", list).map((d: Json) => d.id), ["q-2", "m-1"]);
  assert.equal(aqui.nextWaiting("demo", list, "q-2").id, "m-1");
  assert.equal(aqui.nextWaiting("demo", [list[1]], "q-2"), null);
});

test("one sentence about what waits, shared by the initiative's bar and the step's", () => {
  assert.equal(aqui.waitLine(dec({ title: "Me falta la llave para los pósters." }), "es"), "Taller te pregunta: «Me falta la llave para los pósters».");
  assert.equal(aqui.waitLine(dec({ kind: "pr" }), "es"), "Su entrega espera que la aceptes o la devuelvas.");
  assert.equal(aqui.waitLine(dec({ kind: "proposal", asker: { agent: "po", role: "product-owner" } }), "es"), "PO te propone opciones: «¿Qué hacemos?».");
  // The initiative never says «acéptalo» for a question.
  assert.equal(aqui.stepWaitLine(2, "Quiniela", dec({}), false, "es"), "El paso 2, «Quiniela», tiene algo para ti.");
  assert.equal(aqui.stepWaitLine(2, "Quiniela", dec({ kind: "pr" }), true, "es"), "El paso 2, «Quiniela», espera que lo aceptes.");
  assert.equal(aqui.stepWaitLine(2, "Quiniela", null, false, "es"), "El paso 2, «Quiniela», espera tu decisión.");
});

test("the step's bar names what waits and never says the same thing twice", () => {
  const e = { etapa: "te_toca", reason: "Necesita tu decisión.", holder: null, since: null, live: false };
  const plain = pf.ahoraOf(e, { status: "In review", delivery: false, now: 0 }, "es");
  assert.equal(plain.text, "Espera tu decisión.");
  assert.equal(plain.detail, "", "«Espera tu decisión. Necesita tu decisión.» is gone");
  const asked = pf.ahoraOf(e, { status: "In review", delivery: false, now: 0, waiting: "Taller te pregunta: «x»." }, "es");
  assert.equal(asked.text, "Taller te pregunta: «x».");
  assert.equal(asked.detail, "");
  assert.equal(asked.label, "Te toca");
});

test("the new initiative ficha's Resumen names a step's question, never «acéptalo»", async () => {
  const fr = await load("lib/ficha-resumen.ts");
  const step = { key: "DEMO-I4-2", n: 2, full: "Quiniela", icon: "you", pr: null };
  const b = { published_at: null, can_close: false, deploy: null };
  const asked = fr.tocaOf({ steps: [step] }, b, { asked: dec({ ref: "DEMO-I4-2", title: "¿Con o sin fotos?" }) });
  assert.equal(asked.kind, "you");
  assert.equal(asked.title, "El paso 2, «Quiniela», tiene algo para ti.");
  assert.equal(asked.body, "Taller te pregunta: «¿Con o sin fotos?».");
  const delivered = fr.tocaOf({ steps: [step] }, b, { dl: dec({ kind: "pr", ref: "DEMO-I4-2" }), asked: dec({ ref: "DEMO-I4-2" }) });
  assert.doesNotMatch(delivered.title, /tiene algo para ti/, "a delivery keeps its accept card");
});
