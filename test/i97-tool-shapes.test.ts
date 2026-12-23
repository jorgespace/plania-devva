// PLA-I97-2: deliver_stage refused 59 of 119 calls in a month on shape and size. The five most common failing inputs
// from the run logs (~/Library/Logs/plania-runs, 8 Nov to 11 Dec) are accepted now, or refused with the field, the
// limit, what was sent and the fix. No database: the size walk and the stage check are pure.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { checkSizes, SCHEMA_SIZED } = await import("../src/mcp/limits.js");
const { checkStageData, LIM } = await import("../src/mcp/stage-docs.js");
const { parseMuestra } = await import("../src/captures/muestra.js");

type Json = Record<string, any>;
const refused = (fn: () => unknown): Json => {
  try {
    fn();
  } catch (e) {
    return { code: (e as Json).code, ...(e as Json).detail };
  }
  assert.fail("it was not refused");
};
// What writeCtx does before the tool runs, then what the tool does.
const deliver = (stage: string, data: Json) => {
  checkSizes({ project: "micasa", key: "MIC-IDEA1", stage, data }, SCHEMA_SIZED.deliver_stage);
  return checkStageData(stage as never, data);
};
const sentence = (n: number) => ("La lista muestra cada pedido con su fecha y su estado, y se filtra por semana. ".repeat(Math.ceil(n / 80))).slice(0, n).trim() + ".";

const IDEA = {
  title: "Recordar la prueba",
  problem: "Las clientas olvidan su prueba de vestido y la tienda pierde la cita.",
  who: "Recepción de MiCasa",
  why_now: "En noviembre se duplican las pruebas y hoy se avisa a mano.",
  decisions: [],
};
const RESEARCH = {
  learned: ["La API de WhatsApp pide plantillas aprobadas.", "El 80% de las citas tiene celular guardado."],
  options: [
    { title: "Twilio", text: "Pago por mensaje y alta rápida." },
    { title: "Aviso manual asistido", text: "Un botón que abre WhatsApp con el texto listo." },
  ],
  recommendation: { option: 1, why: "No depende de un tercero." },
  unknowns: [],
};
const DESIGN = { approach: "Un recordatorio la víspera.", scope: ["Mensaje la víspera"], out_of_scope: ["Avisos por correo"] };
const STEP = { title: "Envío la víspera", done_when: "Una cita de mañana recibe el WhatsApp a las 18:00 de hoy.", try_it: "Crea una cita para mañana con tu número y espera el mensaje.", se_ve: false };
const PLAN = { steps: [STEP], risks: ["Meta puede tardar en aprobar la plantilla."] };
const MUESTRA = { frase: "La recepción ve las citas de mañana.", vistas: [{ label: "Citas de mañana", path: "/citas" }], pasos: ["Abre Citas", "Mira mañana", "Cambia de día"] };

describe("deliver_stage takes the shapes runs send (PLA-I97-2)", () => {
  test("1. a design approach of 501 to 2000 characters (20 refusals: the size walk capped it at 500)", () => {
    for (const n of [518, 1062, 1896]) assert.equal((deliver("design", { ...DESIGN, approach: sentence(n) }) as Json).approach.length > 500, true);
  });

  test("2. a research finding of 401 to 800 characters (13 of 15 refusals)", () => {
    const out = deliver("research", { ...RESEARCH, learned: [sentence(509), sentence(726)] }) as Json;
    assert.equal(out.learned.length, 2);
  });

  test("3. a step's done_when of 301 to 400 characters (17 refusals, longest 375)", () => {
    const out = deliver("planning", { ...PLAN, steps: [{ ...STEP, done_when: `Una cita de mañana recibe el WhatsApp a las 18:00. ${sentence(320)}` }] }) as Json;
    assert.ok(out.steps[0].done_when.length > 300);
  });

  test("4. a step's muestra with a view that has no key: the key comes from its label", () => {
    const out = deliver("planning", { ...PLAN, steps: [{ ...STEP, se_ve: true, muestra: MUESTRA }] }) as Json;
    assert.equal(out.steps[0].muestra.vistas[0].key, "citas-de-manana");
  });

  test("5. a step's muestra sent as a JSON string", () => {
    const out = deliver("planning", { ...PLAN, steps: [{ ...STEP, se_ve: true, muestra: JSON.stringify(MUESTRA) }] }) as Json;
    assert.equal(out.steps[0].muestra.frase, MUESTRA.frase);
  });

  test("an idea problem over 500 characters passes the size walk (the schema's 1500 holds)", () => {
    assert.ok((deliver("idea", { ...IDEA, problem: sentence(601) }) as Json).problem.length > 600);
  });

  test("over a limit: the error names the field, the limit, what was sent and the fix", () => {
    const e = refused(() => deliver("research", { ...RESEARCH, learned: [sentence(1238)] }));
    assert.equal(e.code, "INVALID_FILTER");
    assert.equal(e.field, "learned[0]");
    assert.equal(e.max, LIM.learned);
    assert.equal(e.sent, 1239);
    assert.match(e.hint, /^at most 800 characters, you sent 1239$/);
    assert.match(e.fix, /shorten it to 800 characters or fewer/);
    const items = refused(() => deliver("design", { ...DESIGN, scope: Array.from({ length: 13 }, (_, i) => `Parte ${i + 1}`) }));
    assert.equal(items.field, "scope");
    assert.equal(items.max, 12);
    assert.match(items.fix, /keep the 12 that matter most/);
  });

  test("the size walk's own refusal names the fix too", () => {
    const e = refused(() => checkSizes({ note: "x".repeat(4001) }));
    assert.deepEqual(e, { code: "TOO_LARGE", field: "note", max: 4000, sent: 4001, fix: "shorten note to 4000 characters or fewer and send again" });
  });

  test("a view key a run did send is kept, and two views with one label get distinct keys", () => {
    const m = parseMuestra({ ...MUESTRA, vistas: [{ label: "Citas", path: "/citas" }, { label: "Citas", path: "/citas?d=1" }, { key: "mia", label: "Otra", path: "/x" }] });
    assert.ok(m.ok);
    if (m.ok) assert.deepEqual(m.muestra.vistas.map((v) => v.key), ["citas", "citas-2", "mia"]);
  });
});
