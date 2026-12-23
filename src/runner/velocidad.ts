// PLA-I73: how building goes fast, with its defaults. Measured on guided test 3: of 200 minutes after «Constrúyelo»,
// Taller built 85; the rest was waiting between steps (photos, the owner's review, stalls). settings.velocidad turns
// each part off for a project; absent, it is on.
import type { ProjectSettings, VelocidadSettings } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";

export type Velocidad = Required<VelocidadSettings>;
// PLA-I99-12 (ADR 0022): una_rama is on by default now that an initiative's one pull request lands by itself after its
// close (src/api/landing.ts). It only decides initiatives none of whose steps has started (src/runner/one-branch.ts).
// PLA-I108-11: una_sesion: a small initiative is built in one builder session, each step's run continuing the session
// that built the step before it (src/runner/one-session.ts). una_sesion_pasos: how many steps is still small.
// PLA-I108-12 (ADR 0024): pasos_a_la_vez: the steps of an initiative on one branch that do not depend on each other are
// built at the same time, each in a folder of its own, and joined onto the initiative's branch when delivered
// (src/runner/parallel-steps.ts). Off: one step of an initiative at a time, as ADR 0022 had it.
export const VELOCIDAD_DEFAULT: Velocidad = { apilar: true, revision: "por_modulo", carriles: 2, esqueleto_temprano: true, verificar: true, una_rama: true, una_sesion: true, una_sesion_pasos: 3, pasos_a_la_vez: true };
export const MAX_CARRILES = 4;
export const MAX_SESION_PASOS = 6;

/** PLA-I108-11: is this initiative small enough to be built in one session? Its step count is within una_sesion_pasos
 *  and none of its steps is large (the plan's effort high, or many files: src/runner/motor.ts isLargeStep). The
 *  planner's `size` is a free line of text, so it is not read. */
export function smallInitiative(v: Pick<Velocidad, "una_sesion" | "una_sesion_pasos">, plan: { steps: number; large: boolean }): boolean {
  return v.una_sesion && plan.steps >= 1 && plan.steps <= v.una_sesion_pasos && !plan.large;
}

export function velocidadOf(s: Pick<ProjectSettings, "velocidad"> | null | undefined): Velocidad {
  const v = s?.velocidad ?? {};
  return {
    apilar: v.apilar ?? VELOCIDAD_DEFAULT.apilar,
    revision: v.revision ?? VELOCIDAD_DEFAULT.revision,
    carriles: Math.max(1, Math.min(MAX_CARRILES, Math.round(v.carriles ?? VELOCIDAD_DEFAULT.carriles))),
    esqueleto_temprano: v.esqueleto_temprano ?? VELOCIDAD_DEFAULT.esqueleto_temprano,
    verificar: v.verificar ?? VELOCIDAD_DEFAULT.verificar,
    una_rama: v.una_rama ?? VELOCIDAD_DEFAULT.una_rama,
    una_sesion: v.una_sesion ?? VELOCIDAD_DEFAULT.una_sesion,
    una_sesion_pasos: Math.max(1, Math.min(MAX_SESION_PASOS, Math.round(v.una_sesion_pasos ?? VELOCIDAD_DEFAULT.una_sesion_pasos))),
    pasos_a_la_vez: v.pasos_a_la_vez ?? VELOCIDAD_DEFAULT.pasos_a_la_vez,
  };
}

/** Refuses a malformed settings.velocidad (set_project and the screen). */
export function checkVelocidad(v: unknown): void {
  const bad = (field: string, allowed: unknown) => new ToolError("INVALID_FILTER", { field: `settings.velocidad.${field}`, allowed });
  if (v === undefined) return;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ToolError("INVALID_FILTER", { field: "settings.velocidad", hint: "an object" });
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === "apilar" || k === "esqueleto_temprano" || k === "verificar" || k === "una_rama" || k === "una_sesion" || k === "pasos_a_la_vez") {
      if (typeof x !== "boolean") throw bad(k, [true, false]);
    } else if (k === "revision") {
      if (x !== "por_paso" && x !== "por_modulo") throw bad(k, ["por_paso", "por_modulo"]);
    } else if (k === "carriles") {
      if (typeof x !== "number" || !Number.isInteger(x) || x < 1 || x > MAX_CARRILES) throw bad(k, `1 to ${MAX_CARRILES}`);
    } else if (k === "una_sesion_pasos") {
      if (typeof x !== "number" || !Number.isInteger(x) || x < 1 || x > MAX_SESION_PASOS) throw bad(k, `1 to ${MAX_SESION_PASOS}`);
    } else throw bad(k, ["apilar", "revision", "carriles", "esqueleto_temprano", "verificar", "una_rama", "una_sesion", "una_sesion_pasos", "pasos_a_la_vez"]);
  }
}
