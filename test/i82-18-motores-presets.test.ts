// PLA-I82-18 (guided test 4): «Rápido» set Sonnet·bajo, changed only the Preguntar seat (from Haiku to Sonnet, dearer)
// and did not say what it set. The «Compañía» row sits on a project tab but changes every project. A plan step's
// effort overrode the seat's without a word.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

type Strip = { agent: string; sub: boolean; model: string | null; effort: string | null; ownModel: boolean; ownEffort: boolean };
type Draft = { company: unknown; strips: Strip[] };
const lib = (await import(new URL("../ui/src/lib/motores.ts", import.meta.url).href)) as {
  draftOf: (team: never, def: unknown) => Draft;
  applyPreset: (d: Draft, id: string) => Draft;
  presetsOf: (l: "es" | "en") => { id: string; label: string; note: string }[];
  presetsLine: (l: "es" | "en") => string;
};
const { MOTORES } = (await import(new URL("../ui/src/lib/motores-words.ts", import.meta.url).href)) as { MOTORES: Record<"es" | "en", Record<string, unknown>> };

const seat = (agent: string, role: string, model: string | null = null, effort: string | null = null) => ({
  agent,
  role,
  motor: model || effort ? { model, effort, own_model: !!model, own_effort: !!effort } : null,
  consulta_motor: role === "product-owner" ? { model: "haiku", effort: "low", own_model: true, own_effort: true } : null,
});
const TEAM = [seat("po-x", "product-owner"), seat("research-x", "research"), seat("taller-x", "taller"), seat("artist-x", "artist")] as never;

// What one hour of a seat costs, relatively: Haiku < Sonnet < Opus, and effort on top.
const PRICE: Record<string, number> = { haiku: 1, sonnet: 3, opus: 15, fable: 15 };
const EFF: Record<string, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
const cost = (d: Draft) => d.strips.reduce((n, s) => n + PRICE[s.model!]! * EFF[s.effort!]!, 0);

test("PLA-I82-18: every preset sets every seat, Preguntar included", () => {
  const saved = lib.draftOf(TEAM, { model: null, effort: null });
  for (const id of ["rapido", "equilibrado", "fondo"] as const) {
    const d = lib.applyPreset(saved, id);
    assert.equal(d.strips.length, 5, "four seats and the PO's Preguntar");
    assert.ok(d.strips.every((s) => s.ownModel && s.ownEffort && s.model && s.effort), id);
  }
});

test("PLA-I82-18: «Rápido» is the cheapest preset and never makes Preguntar dearer than Haiku", () => {
  const saved = lib.draftOf(TEAM, { model: null, effort: null });
  const fast = lib.applyPreset(saved, "rapido");
  assert.ok(cost(fast) < cost(lib.applyPreset(saved, "equilibrado")));
  assert.ok(cost(lib.applyPreset(saved, "equilibrado")) < cost(lib.applyPreset(saved, "fondo")));
  const ask = fast.strips.find((s) => s.sub)!;
  assert.deepEqual([ask.model, ask.effort], ["haiku", "low"]);
  assert.equal(fast.strips.find((s) => s.agent === "research-x")!.model, "haiku");
  assert.equal(fast.strips.find((s) => s.agent === "taller-x")!.model, "sonnet");
});

test("PLA-I82-18: each preset says its models, and the line says they change every seat", () => {
  for (const l of ["es", "en"] as const) {
    const ps = lib.presetsOf(l);
    for (const p of ps.filter((x) => x.id !== "compania")) assert.match(p.note, /Haiku|Sonnet|Opus/, `${l} ${p.id}`);
    assert.match(lib.presetsOf(l).find((p) => p.id === "rapido")!.note, /^Haiku/);
  }
  assert.match(lib.presetsLine("es"), /^Cambian todos los puestos de este proyecto: Rápido: Haiku/);
});

test("PLA-I82-18: the company row says it applies to every project; Motores says a step's effort wins", () => {
  assert.equal(MOTORES.es.inherited, "vale para todos los proyectos");
  assert.match(String(MOTORES.es.companyAll), /todos los proyectos/);
  assert.match(String(MOTORES.es.stepEffort), /paso del plan.*no con el de su puesto/);
  assert.match(String(MOTORES.en.stepEffort), /plan step/);
  const src = readFileSync(new URL("../ui/src/components/corriente/motores.tsx", import.meta.url), "utf8");
  assert.match(src, /\{w\.stepEffort\}/);
  assert.match(src, /\{w\.companyAll\}/);
  assert.match(src, /\{presetsLine\(\)\}/);
});
