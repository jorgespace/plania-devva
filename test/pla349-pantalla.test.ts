// PLA-349: small screen defects, the pure parts. A bare key in the address opens its ficha; a failed start says why on
// the ficha and the step's page; «Ver grande» on a phone opens the phone's photo; the final card's foot stays in view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { atOf, verOf, verOfKey } from "../ui/src/lib/corriente.js";
import { arranqueAviso, arranqueAvisoDe } from "../ui/src/lib/arranque.js";
import { pieFijo } from "../ui/src/lib/al-final.js";

test("a bare key in ver opens its ficha: idea, initiative, step", () => {
  assert.deepEqual(verOf("APP-IDEA7"), { kind: "idea", key: "APP-IDEA7" });
  assert.deepEqual(verOf("APP-I12"), { kind: "iniciativa", key: "APP-I12" });
  assert.deepEqual(verOf("APP-I12-3"), { kind: "paso", key: "APP-I12-3" });
  assert.deepEqual(verOf("APP-45"), { kind: "paso", key: "APP-45" });
  assert.deepEqual(atOf("?proyecto=app&ver=APP-I12"), { view: "corriente", slug: "app", tab: "todo", ver: { kind: "iniciativa", key: "APP-I12" } });
  // The addresses with a kind read as before, and words that are not keys open nothing.
  assert.deepEqual(verOf("iniciativa:APP-I12"), { kind: "iniciativa", key: "APP-I12" });
  assert.deepEqual(verOf("sumar"), { kind: "sumar" });
  assert.equal(verOf("guardadas"), null);
  assert.equal(verOf("nada"), null);
  assert.equal(verOf("APP-"), null);
  assert.equal(verOfKey("idea:APP-IDEA7"), null);
});

const FAIL = { summary: "fail: worktree add (fatal: already checked out)", at: "2026-01-01T10:00:00.000Z" };

test("a step whose start failed says what happened and what fixes it", () => {
  const a = arranqueAviso({ key: "APP-I1-1", status: "Ready", phase: 1, arranque: FAIL }, "es");
  assert.ok(a);
  assert.equal(a.cap, "No pudo arrancar");
  assert.equal(a.capPaso, "El paso 1 no pudo arrancar");
  assert.match(a.text, /^No pudo crear la carpeta de trabajo\. .+/);
  assert.equal(a.at, FAIL.at);
  assert.doesNotMatch(`${a.cap} ${a.capPaso} ${a.text}`, /worktree|fatal|APP-I1/);
  // A cause Plania has no words for is said as such, never as the raw summary.
  assert.equal(arranqueAviso({ key: "APP-2", status: "Ready", arranque: { summary: "fail: something new", at: null } }, "es")?.text, "Plania no guardó la causa. El detalle está en Historial.");
  assert.equal(arranqueAviso({ key: "APP-2", status: "Ready", arranque: { summary: "fail: something new", at: null } }, "es")?.capPaso, null);
});

test("no notice when the newest run did start, or the step already went on", () => {
  assert.equal(arranqueAviso(null), null);
  assert.equal(arranqueAviso({ key: "APP-I1-1", status: "Ready", arranque: null }), null);
  for (const status of ["In review", "Merged", "Released", "Done", "Won't do"]) assert.equal(arranqueAviso({ key: "APP-I1-1", status, arranque: FAIL }), null, status);
});

test("the initiative's notice is its first step, in plan order, whose start failed", () => {
  const steps = [
    { key: "APP-I1-3", status: "Backlog", phase: 3, arranque: FAIL },
    { key: "APP-I1-1", status: "Merged", phase: 1, arranque: FAIL },
    { key: "APP-I1-2", status: "Ready", phase: 2, arranque: FAIL },
  ];
  assert.equal(arranqueAvisoDe(steps, "es")?.key, "APP-I1-2");
  assert.equal(arranqueAvisoDe(steps, "es")?.n, 2);
  assert.equal(arranqueAvisoDe([{ key: "APP-I1-1", status: "Ready", phase: 1 }]), null);
  assert.equal(arranqueAvisoDe([]), null);
});


test("the final card keeps its answer at the foot of the view only when it carries photos", () => {
  const final = { assumed: [], by_po: 3, steps: 3 };
  assert.equal(pieFijo({ kind: "question", final, fotos: { pasos: [{ fotos: [{}] }] } }), true);
  assert.equal(pieFijo({ kind: "question", final, fotos: { pasos: [{ fotos: [] }] } }), false);
  assert.equal(pieFijo({ kind: "question", final, fotos: null }), false);
  assert.equal(pieFijo({ kind: "question", final: null, fotos: { pasos: [{ fotos: [{}] }] } }), false);
  assert.equal(pieFijo({ kind: "question", final, state: { action: "elegir" }, fotos: { pasos: [{ fotos: [{}] }] } }), false);
});


test("the screen's source: the card's title is an h3 in a ficha, the photo captions use the small label, the command has the row", () => {
  const read = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");
  assert.doesNotMatch(read("components/corriente/pendiente.tsx"), /<h4 className="cor-pend-title"/);
  // PLA-I109-3: the final card's photos are the gallery of the change, under the small label.
  assert.match(read("components/corriente/fotos-final.tsx"), /<Label>\{w\.title\}<\/Label>/);
  const css = read("index.css");
  assert.match(css, /\.cor-ajustes-cuando-fila code \{ flex: 1 1 100%;/);
  assert.match(css, /\.cor-pend-pie \{ position: sticky; bottom: 0;/);
  // In the answer panel of Proyectos the pinned answers are solid, in the panel's own colour: the night --cor-surface is
  // see-through and the card read through the buttons.
  const todos = read("todos.css");
  const panel = /\n\.tds-pop \{[^}]*background: (#[0-9a-f]{6});/.exec(todos)?.[1];
  assert.ok(panel);
  assert.match(todos, new RegExp(`\\.tds-pop-card \\.cor-pend-pie \\{ position: sticky;[^}]*background: ${panel};`));
});
