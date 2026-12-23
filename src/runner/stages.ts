// PLA-I60-4: who owns each idea stage, and the sweep that keeps an idea from sitting in a stage nobody works on.
//   idea → PO (darle forma), research → Research, design → Artist, planning → PO (pasos y tamaño), ready → nobody
//   (it waits for the owner's «Constrúyelo»). PLA-I85-1: the loop's idea-stage rule wants the stage's owner while it
//   has had no run on the idea since the stage last changed (src/runner/loop/); the table and the sweep that did it
//   are gone.
import { ownerEs } from "../owner.js";
import { defineWords, ownersEn, say } from "../words.js";

// PLA-I2-10: the idea stage's wake reason (the owner reads it in the queue, the PO in its prompt), in the install's
// language; the Spanish is unchanged.
export const STAGE_WORDS = defineWords({
  es: {
    idea: () =>
      `pedido ${ownerEs("de")} para darle forma: entrega la etapa con deliver_stage (stage idea: problem, who, why_now, tus dudas como decisions con la opción que recomiendas, y touches y route: las paradas que necesita) y muévela a la siguiente parada de su ruta`,
  },
  en: {
    idea: () =>
      `${ownersEn({ capital: true })} request to shape: deliver the stage with deliver_stage (stage idea: problem, who, why_now, your doubts as decisions with the option you recommend, and touches and route: the stops it needs) and move it to the next stop on its route`,
  },
});

export type IdeaStage = "idea" | "research" | "design" | "planning" | "ready";

// AUDIT-8: each owner is told to deliver its stage as data (deliver_stage writes the doc), then to move the idea.
// The first words stay as they were: the queue's summaries and the prompts are matched on them.
export const STAGE_REASON: Record<IdeaStage, string> = {
  // PLA-I2-14: a getter, so it names the owner as they are called now. PLA-I2-10: and in the install's language.
  get idea() {
    return say(STAGE_WORDS).idea();
  },
  research: "idea stage research: deliver it with deliver_stage (stage research: learned, options, recommendation, unknowns) and move the idea to design",
  design: "idea stage design: deliver it with deliver_stage (stage design: approach, scope, out_of_scope) and move the idea to planning",
  planning: "idea stage planning: deliver it with deliver_stage (stage planning: steps with done_when and try_it, risks, size) and move the idea to ready",
  ready: "",
};


// PLA-I111-2: the wake reason for a stage, told where the idea goes next when its route leaves the usual next stage out
// (Research is told «move it to planning» on an idea whose route skips Design).
const FULL_NEXT: Record<IdeaStage, IdeaStage | null> = { idea: "research", research: "design", design: "planning", planning: "ready", ready: null };
export function stageReason(stage: IdeaStage, route: readonly string[] | null | undefined): string {
  const base = STAGE_REASON[stage];
  if (!base || !route?.length || stage === "idea") return base;
  const order: IdeaStage[] = ["idea", "research", "design", "planning", "ready"];
  const on = order.filter((s) => s === "idea" || s === "planning" || s === "ready" || route.includes(s));
  const next = on[on.indexOf(stage) + 1] ?? null;
  if (!next || next === FULL_NEXT[stage]) return base;
  const left = order.filter((s) => !on.includes(s));
  return `${base}. Its route leaves out ${left.join(" and ")}: move it to ${next} instead`;
}
