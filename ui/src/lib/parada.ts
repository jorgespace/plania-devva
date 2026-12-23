// PLA-I101-5: the owner found a delivery waiting «I don't know since when» and «I don't know why». The reason was the
// last line of the card's side panel, under the switches and below the fold, and it named files by their path
// («Por drizzle/meta/0050_snapshot.json»). The «Tu decisión» box now leads with one line: how long it has waited and
// why it stopped, in plain words; the paths sit behind «Ver archivos»; a reason Plania clears by itself says so.
// Pure; test/pla-i101-5-parada.test.ts reads it with node. No "@/" imports.
import { getLanguage, words, defineWords, type Language } from "./i18n.js";

export const PARADA_WORDS = defineWords({
  es: {
    waits: (span: string) => `Te espera desde hace ${span}`,
    because: (lead: string, why: string) => `${lead}: ${why}`,
    alone: (lead: string) => `${lead}.`,
    selfClearing: "Plania lo resuelve solo: no tienes que hacer nada todavía.",
    files: (n: number) => (n === 1 ? "Ver el archivo" : `Ver los ${n} archivos`),
    // PLA-359: a question for the owner; the rule and the code behind it, behind a click.
    ask: "¿Te parece bien?",
    code: "Ver el código",
    ifAccepted: "Aceptar la pasa a tu copia de prueba; producción no cambia hasta que lances.",
    span: { moment: "un momento", min: (n: number) => `${n} min`, h: (n: number) => `${n} h`, hm: (h: number, m: number) => `${h} h ${m} min`, d: (n: number) => (n === 1 ? "1 día" : `${n} días`) },
  },
  en: {
    waits: (span: string) => `Waiting for you for ${span}`,
    because: (lead: string, why: string) => `${lead}: ${why}`,
    alone: (lead: string) => `${lead}.`,
    selfClearing: "Plania clears this by itself: nothing to do yet.",
    files: (n: number) => (n === 1 ? "See the file" : `See the ${n} files`),
    ask: "Does that look right?",
    code: "See the code",
    ifAccepted: "Accepting puts it in your test copy; production does not change until you release.",
    span: { moment: "a moment", min: (n: number) => `${n} min`, h: (n: number) => `${n} h`, hm: (h: number, m: number) => `${h} h ${m} min`, d: (n: number) => (n === 1 ? "1 day" : `${n} days`) },
  },
});

export type ParadaInput = {
  state: unknown | null;
  at: string;
  hold?: string | null;
  sola?: { entra: boolean; motivo: string | null; pregunta?: { pregunta: string; si_falla: string | null; detalle: string } } | null;
  checks?: { ci?: string | null } | null;
  verify?: { state: string } | null;
};
// PLA-359: question, when the hold is one of the four fixed kinds: the sentence the owner answers (the builder's, or
// the kind's), the worst case, and the technical line (rule and code) with its files behind «Ver el código».
export type ParadaQuestion = { text: string; worst: string | null; detail: string };
export type ParadaView = { line: string; files: string[]; selfClearing: boolean; reason: string | null; question?: ParadaQuestion };

// A path or a bare file name: «drizzle/meta/0050_snapshot.json», «src/app/pagos/page.tsx», «0050_x.sql».
const FILE = /(?:[\w.@[\]-]+\/)+[\w.@[\]-]+\.\w+|\b[\w-]+\.(?:sql|tsx?|jsx?|mjs|cjs|json|rb|py|go|php|ex|exs|java|kt|cs|ya?ml|toml)\b/g;

/** Splits a hold reason into the plain line and the files it named. «Por a, b.» and «(a)» with only files go. */
export function plainReason(reason: string): { text: string; files: string[] } {
  const files = [...new Set(reason.match(FILE) ?? [])];
  if (!files.length) return { text: reason.trim(), files };
  let text = reason.replace(FILE, "\u0000");
  text = text
    .replace(/\s*\((?:\u0000[\s,y]*)+\)/g, "")
    .replace(/\s*(?:Por|Because of)\s+(?:\u0000[\s,y]*)+\.?/g, "")
    .replace(/\u0000/g, "")
    .replace(/\s+([.,:;])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
  return { text, files };
}

/** «1 h 05 min», «20 min», «2 días». */
export function waitSpan(ms: number, language: Language = getLanguage()): string {
  const w = words(PARADA_WORDS, language).span;
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return w.moment;
  if (m < 60) return w.min(m);
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? w.hm(h, m % 60) : w.h(h);
  return w.d(Math.floor(h / 24));
}

/** The lead line of an open delivery's decision box, or null once decided or when it goes in by itself. */
export function paradaOf(d: ParadaInput, now: number = Date.now(), language: Language = getLanguage()): ParadaView | null {
  if (d.state || d.sola?.entra) return null;
  const w = words(PARADA_WORDS, language);
  const lead = w.waits(waitSpan(now - Date.parse(d.at), language));
  const reason = (d.sola?.motivo ?? d.hold ?? "").trim();
  // PLA-359: a fixed-kind hold leads with the question, never with the rule or the code; it waits for the owner whatever
  // CI does, so «Plania lo resuelve solo» is never said of it.
  const q = d.sola?.pregunta;
  if (q) {
    const { files } = plainReason(q.detalle);
    return { line: w.alone(lead), files, selfClearing: false, reason: reason || null, question: { text: q.pregunta, worst: q.si_falla, detail: q.detalle } };
  }
  const selfClearing = !!reason && (d.checks?.ci === "pending" || d.verify?.state === "queued" || d.verify?.state === "running");
  if (!reason) return { line: w.alone(lead), files: [], selfClearing: false, reason: null };
  const { text, files } = plainReason(reason);
  const why = text ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : "";
  return { line: why ? w.because(lead, why) : w.alone(lead), files, selfClearing, reason };
}
