// PLA-I111-3 («Cada paso dice lo que toca»): a plan step says its kind of change in three kinds, extending the se_ve
// mark of PLA-I109 (no second field): se_ve needs a muestra, no_se_ve refuses one, se_comporta needs a prueba. The
// prediction asks the owner to look only at visible steps, and never asks for a step that shows nothing; the plan shows
// «se ve», «se comporta» or «no se ve» on each step. Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { checkStageData, cambioOfStep } = await import("../src/mcp/stage-docs.js");
const { predictAsks } = await import("../src/asking/at-end.js");
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const paradas = await load("lib/ficha-paradas.ts");
const alFinal = await load("lib/al-final.ts");

const refused = (fn: () => unknown): Json => {
  try {
    fn();
  } catch (e) {
    return { code: (e as Json).code, ...(e as Json).detail };
  }
  assert.fail("it was not refused");
};
const MU = { frase: "La lista muestra el aviso.", vistas: [{ key: "citas", label: "Citas", path: "/citas", scroll: "#aviso" }], pasos: ["Abre Citas", "Mira el aviso", "Ciérralo"] };
const STEP = { title: "Aviso la víspera", done_when: "Una cita de mañana recibe el aviso a las 18:00 de hoy.", try_it: "Crea una cita para mañana con tu número y espera el aviso.", work_type: "code" };
const plan = (step: Json) => ({ steps: [{ ...STEP, ...step }], risks: ["Puede llegar tarde."] });

test("a plan step's cambio: se_ve needs a muestra, no_se_ve refuses one, se_comporta needs a prueba", () => {
  assert.deepEqual(refused(() => checkStageData("planning", plan({ cambio: "se_ve" }))).missing, ["steps[0].muestra"]);
  const off = refused(() => checkStageData("planning", plan({ cambio: "no_se_ve", muestra: MU })));
  assert.deepEqual([off.code, off.field], ["INVALID_FILTER", "steps[0].muestra"]);
  const bare = refused(() => checkStageData("planning", plan({ cambio: "se_comporta" })));
  assert.deepEqual(bare.missing, ["steps[0].prueba"]);
  assert.match(bare.fix["steps[0].prueba"], /how to check it/);
  assert.deepEqual(refused(() => checkStageData("planning", plan({}))).missing, ["steps[0].cambio"]);
  const seen = checkStageData("planning", plan({ cambio: "se_ve", muestra: MU })).steps[0]!;
  assert.deepEqual([seen.cambio, seen.se_ve], ["se_ve", true]);
  const job = checkStageData("planning", plan({ cambio: "se_comporta", prueba: "Crea una cita para mañana: a las 18:00 llega el WhatsApp." })).steps[0]!;
  assert.deepEqual([job.cambio, job.se_ve, job.prueba], ["se_comporta", undefined, "Crea una cita para mañana: a las 18:00 llega el WhatsApp."]);
  // A behaviour step may still carry a muestra.
  assert.ok(checkStageData("planning", plan({ cambio: "se_comporta", prueba: "Exporta el mes: baja un Excel con las citas.", muestra: MU })).steps[0]!.muestra);
  const data = checkStageData("planning", plan({ cambio: "no_se_ve" })).steps[0]!;
  assert.deepEqual([data.cambio, data.se_ve], ["no_se_ve", false]);
});

test("the older se_ve mark is still read, and one that says the opposite of cambio is refused", () => {
  const yes = checkStageData("planning", plan({ se_ve: true, muestra: MU })).steps[0]!;
  assert.deepEqual([yes.cambio, yes.se_ve], ["se_ve", true]);
  const no = checkStageData("planning", plan({ se_ve: false })).steps[0]!;
  assert.deepEqual([no.cambio, no.se_ve], ["no_se_ve", false]);
  assert.equal(cambioOfStep({ se_ve: true }), "se_ve");
  assert.equal(cambioOfStep({ se_ve: false }), "no_se_ve");
  assert.equal(cambioOfStep({}), undefined);
  assert.equal(cambioOfStep({ cambio: "se_comporta" }), "se_comporta");
  const clash = refused(() => checkStageData("planning", plan({ cambio: "no_se_ve", se_ve: true })));
  assert.deepEqual([clash.code, clash.field], ["INVALID_FILTER", "steps[0].se_ve"]);
  // An ops step carries no mark.
  assert.equal(checkStageData("planning", plan({ work_type: "ops" })).steps[0]!.cambio, undefined);
});

test("predictAsks asks the owner to look only at visible steps; a step that shows nothing lands on green", () => {
  const perStep = { velocidad: { revision: "por_paso" as const } };
  const steps = [
    { title: "Pantalla del aviso", workType: "code", cambio: "se_ve", files: ["src/app/aviso/**"] },
    { title: "Envío la víspera", workType: "code", cambio: "se_comporta", files: ["src/jobs/aviso.ts"] },
    { title: "Tabla de avisos", workType: "code", cambio: "no_se_ve", files: ["src/db/avisos.ts"] },
  ];
  assert.deepEqual(predictAsks(perStep, steps), {
    kind: "pasos",
    pasos: [
      { title: "Pantalla del aviso", n: 1, motivo: "siempre", kinds: [], mira: true },
      { title: "Envío la víspera", n: 2, motivo: "siempre", kinds: [], mira: false },
    ],
    resto: 1,
  });
  // Only internal steps: nothing asks before the end.
  assert.deepEqual(predictAsks(perStep, [steps[2]!]), { kind: "al_final", po: false });
  // A fixed kind asks whatever the step's mark says.
  const pay = predictAsks(perStep, [{ title: "Cobro", workType: "code", cambio: "no_se_ve", files: ["src/payments/stripe.ts"] }]) as Json;
  assert.deepEqual(pay.pasos, [{ title: "Cobro", n: 1, motivo: "fijo", kinds: ["payments"] }]);
  // On the screen: look at its photos, try it without a screen.
  const lines = alFinal.previsionLines(predictAsks(perStep, steps)).lines as string[];
  assert.match(lines[0]!, /mires sus fotos/);
  assert.match(lines[1]!, /no tiene pantalla, se comprueba con su prueba/);
  assert.equal(lines[2], "El otro paso sigue sin ti.");
});

test("the plan shows «se ve», «se comporta» or «no se ve» on each step, with the prueba of a behaviour step", () => {
  const d = {
    plan: {
      steps: [
        { ...STEP, title: "Pantalla", cambio: "se_ve" },
        { ...STEP, title: "Envío", cambio: "se_comporta", prueba: "Crea una cita para mañana: llega el aviso." },
        { ...STEP, title: "Tabla", se_ve: false },
        { ...STEP, title: "Ajuste", work_type: "ops" },
      ],
      risks: ["x"],
      size: null,
    },
    plan_steps: [],
    ficha: null,
    built: null,
  };
  const v = paradas.planView(d);
  assert.deepEqual(
    v.steps.map((s: Json) => s.cambio && [s.cambio.kind, s.cambio.label]),
    [["se_ve", "se ve"], ["se_comporta", "se comporta"], ["no_se_ve", "no se ve"], null],
  );
  assert.equal(v.steps[1].cambio.prueba, "Crea una cita para mañana: llega el aviso.");
  assert.equal(v.steps[0].cambio.prueba, null);
  assert.match(v.steps[2].cambio.tip, /entra solo con sus comprobaciones en verde/);
});
