// PLA-I82-12 (guided test 4): what «Constrúyelo» tells the owner before he says it. The steps and a rough size, whether
// the plan changes the database (a migration), and the decisions the PO took for him at the Idea stage, each one he can
// still change. Pure; the ficha (components/corriente/ficha.tsx) draws it.
// No "@/" imports: tests read lib files with node directly.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export const CONSTRUIR_WORDS = defineWords({
  es: {
    lead: "Pasa al tablero y Taller empieza por el primer paso.",
    size: (steps: number, size: string | null) => `${steps === 1 ? "1 paso" : `${steps} pasos`}${size ? ` · ${size}` : ""}`,
    migration: "Cambia la base de datos: lleva una migración.",
    noMigration: "No toca la base de datos.",
    assumedHead: (n: number) => (n === 1 ? "El PO decidió esto por ti; puedes cambiarlo:" : `El PO decidió estas ${n} cosas por ti; puedes cambiarlas:`),
    assumed: (question: string, option: string) => `${question} → ${option}`,
    confirmedHead: (n: number) => (n === 1 ? "Ya confirmaste esto:" : `Ya confirmaste estas ${n} cosas:`),
    confirmed: (question: string, option: string) => `${question} → ${option} · confirmado`,
    change: "Cambiar",
    changeAria: (question: string) => `Cambiar lo que el PO decidió: ${question}`,
    // PLA-I82-36: folded to one line so the bar fits the ficha; it opens the list.
    fold: (assumed: number, confirmed: number) =>
      [assumed ? (assumed === 1 ? "El PO decidió 1 cosa por ti" : `El PO decidió ${assumed} cosas por ti`) : null, confirmed ? (confirmed === 1 ? "ya confirmaste 1" : `ya confirmaste ${confirmed}`) : null]
        .filter(Boolean)
        .join(" · ")
        .replace(/^y/, "Y"),
    open: "Ver y cambiar",
    close: "Ocultar",
  },
  en: {
    lead: "It goes to the board and Taller starts on the first step.",
    size: (steps: number, size: string | null) => `${steps === 1 ? "1 step" : `${steps} steps`}${size ? ` · ${size}` : ""}`,
    migration: "It changes the database: it carries a migration.",
    noMigration: "It does not touch the database.",
    assumedHead: (n: number) => (n === 1 ? "The PO decided this for you; you can change it:" : `The PO decided these ${n} things for you; you can change them:`),
    assumed: (question: string, option: string) => `${question} → ${option}`,
    confirmedHead: (n: number) => (n === 1 ? "You already confirmed this:" : `You already confirmed these ${n} things:`),
    confirmed: (question: string, option: string) => `${question} → ${option} · confirmed`,
    change: "Change",
    changeAria: (question: string) => `Change what the PO decided: ${question}`,
    fold: (assumed: number, confirmed: number) =>
      [assumed ? (assumed === 1 ? "The PO decided 1 thing for you" : `The PO decided ${assumed} things for you`) : null, confirmed ? `you already confirmed ${confirmed}` : null]
        .filter(Boolean)
        .join(" · ")
        .replace(/^y/, "Y"),
    open: "See and change",
    close: "Hide",
  },
});

export type PlanStepLike = { title: string; done_when?: string; files?: string[]; esqueleto?: boolean };
// PLA-I92-7: chosen is the option NUMBER as the API sends it (1-based, src/api/company-idea.ts decisionView), so the
// option in force is options[chosen - 1]. Indexing options[chosen] showed the next option, not the applied one.
export type DecisionLike = { n: number; question: string; options: string[]; state: "assumed" | "decided"; chosen: number };

/** PLA-I92-7: the option in force on a decision (chosen is 1-based), or null when the number is out of range. */
export function chosenOption(x: Pick<DecisionLike, "options" | "chosen">): string | null {
  return Number.isInteger(x.chosen) && x.chosen >= 1 ? (x.options[x.chosen - 1] ?? null) : null;
}

// A file a migration lives in (any stack: drizzle, prisma, supabase, rails, django, knex, plain .sql).
const MIGRATION_FILE = /(^|\/)(migrations?|migrate)(\/|$)|drizzle|prisma\/schema|schema\.(prisma|sql|rb)$|\.sql$/i;
// A step that says it changes the database in words.
const MIGRATION_WORDS = /\bmigraci[oó]n|\bmigration|\btabla(s)? nueva|\bnueva(s)? tabla|\bnew table|\bcolumna|\bcolumn\b|\bschema\b|\besquema de la base/i;

/** Whether the plan changes the database: a step touches a migration file, or says so in its words. */
export function touchesDatabase(steps: PlanStepLike[]): boolean {
  return steps.some((s) => (s.files ?? []).some((f) => MIGRATION_FILE.test(f)) || MIGRATION_WORDS.test(`${s.title} ${s.done_when ?? ""}`));
}

/** The plan's size in a few words: «4 pasos · mediano». The PO's own size, its first sentence, lower case. */
export function sizeLine(steps: number, size: string | null | undefined, language: Language = getLanguage()): string {
  const s = (size ?? "").split(/[.\n]/)[0]!.trim().replace(/^(tamaño|size)\s*[:：-]\s*/i, "");
  const short = s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s;
  return words(CONSTRUIR_WORDS, language).size(steps, short ? short[0]!.toLowerCase() + short.slice(1) : null);
}

export type BuildFacts = {
  /** «4 pasos · mediano», or null when the plan is not known as data. */
  size: string | null;
  /** true / false when the plan is known as data; null when it is not (a plan written by hand). */
  migration: boolean | null;
  /** The decisions the PO took by default (the owner never marked another option). */
  assumed: { n: number; line: string; question: string }[];
  /** PLA-I92-7: the decisions the owner already confirmed (or changed): they stay in the summary, marked confirmed. */
  confirmed: { n: number; line: string; question: string }[];
};

export function buildFacts(
  d: { plan?: { steps: PlanStepLike[]; size: string | null } | null; plan_steps?: string[]; decisions?: DecisionLike[] },
  language: Language = getLanguage(),
): BuildFacts {
  const w = words(CONSTRUIR_WORDS, language);
  const steps = d.plan?.steps ?? null;
  const n = steps?.length ?? d.plan_steps?.length ?? 0;
  return {
    size: n ? sizeLine(n, d.plan?.size, language) : null,
    migration: steps ? touchesDatabase(steps) : null,
    assumed: (d.decisions ?? [])
      .filter((x) => x.state === "assumed" && chosenOption(x) !== null)
      .map((x) => ({ n: x.n, question: x.question, line: w.assumed(x.question, chosenOption(x)!) })),
    confirmed: (d.decisions ?? [])
      .filter((x) => x.state === "decided" && chosenOption(x) !== null)
      .map((x) => ({ n: x.n, question: x.question, line: w.confirmed(x.question, chosenOption(x)!) })),
  };
}
