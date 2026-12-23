// PLA-I96-3: what a step, an initiative and an agent spent, in the owner's words. Tested without a browser
// (test/i96-gasto-ui.test.ts). One figure everywhere: every token of the runs, each run counted once (the server's
// helper, src/lib/run-tokens.ts). The split and the list price sit behind a click; the price always says the owner
// pays the subscription, never that figure.
// No "@/" imports: tests read lib files with node directly.
import type { RunSpend, SeatWeek, SpendSum } from "./api";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { LOCALE } from "./locale.js";
import { roleName } from "./org.js";

export const GASTO_WORDS = defineWords({
  es: {
    title: "Lo que gastó",
    // PLA-I106-2: the control names what it opens, in the owner's words.
    open: "Ver el detalle",
    close: "Ocultar el detalle",
    // The agent's week (Equipo) counts its runs in Equipo's own word.
    runs: (n: number) => (n === 1 ? "1 corrida" : `${n} corridas`),
    // PLA-I106-6: inside the ficha the owner reads how many times an agent tried, never «corrida».
    tries: (n: number) => (n === 1 ? "1 intento" : `${n} intentos`),
    spent: (tokens: string, tries: string, time: string) => `Gastó ${tokens} de tokens en ${tries}${time ? ` · ${time}` : ""}`,
    nothing: "Todavía no gastó tokens: ningún agente trabajó en esto.",
    // PLA-I106-6: the read failed; said where it happened, with «Reintentar».
    readFailed: "No se pudo leer lo que gastó.",
    retry: "Reintentar",
    retrying: "Leyendo…",
    reading: "Leyendo lo que gastó…",
    parts: (read: string, reread: string, wrote: string) => `Leyó al empezar ${read} · releyó mientras trabajaba ${reread} · escribió ${wrote}`,
    price: (usd: string) => `≈ US$ ${usd} a precio de lista; tú pagas la suscripción.`,
    priceFloor: (usd: string) => `≈ US$ ${usd} o más a precio de lista (algún intento no lo anotó); tú pagas la suscripción.`,
    noPrice: "Sin precio de lista: no quedó anotado. Tú pagas la suscripción.",
    running: "sigue trabajando",
    // The initiative
    tokens: "Tokens",
    before: "Antes de construir",
    beforeHint: "idea, investigación y diseño",
    // The agent
    week: "Esta semana",
    weekLine: (tokens: string, runs: string) => `${tokens} · ${runs}`,
    weekNone: "Nada esta semana",
    perRun: "Por corrida",
    share: "Parte del proyecto",
    working: "Tiempo trabajando",
    hours: (h: number, m: number) => (m ? `${h} h ${m} min` : `${h} h`),
    minutes: (m: number) => `${m} min`,
  },
  en: {
    title: "What it spent",
    open: "See the detail",
    close: "Hide the detail",
    runs: (n: number) => (n === 1 ? "1 run" : `${n} runs`),
    tries: (n: number) => (n === 1 ? "1 run" : `${n} runs`),
    spent: (tokens: string, tries: string, time: string) => `Spent ${tokens} tokens in ${tries}${time ? ` · ${time}` : ""}`,
    nothing: "No tokens spent yet: no agent has worked on this.",
    readFailed: "What it spent could not be read.",
    retry: "Retry",
    retrying: "Reading…",
    reading: "Reading what it spent…",
    parts: (read: string, reread: string, wrote: string) => `Read at the start ${read} · re-read while working ${reread} · wrote ${wrote}`,
    price: (usd: string) => `≈ US$ ${usd} at list price; you pay the subscription.`,
    priceFloor: (usd: string) => `≈ US$ ${usd} or more at list price (some runs did not record it); you pay the subscription.`,
    noPrice: "No list price: it was not recorded. You pay the subscription.",
    running: "still working",
    tokens: "Tokens",
    before: "Before building",
    beforeHint: "idea, research and design",
    week: "This week",
    weekLine: (tokens: string, runs: string) => `${tokens} · ${runs}`,
    weekNone: "Nothing this week",
    perRun: "Per run",
    share: "Share of the project",
    working: "Time working",
    hours: (h: number, m: number) => (m ? `${h} h ${m} min` : `${h} h`),
    minutes: (m: number) => `${m} min`,
  },
});

const fmt = (n: number, digits: number) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);

/** A short count: «950», «71 k», «1.6 M» (the locale's decimal mark). One decimal under ten, whole above. */
export function cuanto(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v < 1000) return fmt(v, 0);
  if (v < 999_500) {
    const k = v / 1000;
    return `${fmt(k, k < 10 ? 1 : 0)} k`;
  }
  const m = v / 1_000_000;
  return `${fmt(m, m < 10 ? 1 : 0)} M`;
}

/** Minutes as «29 min» or «2 h 7 min»; under a minute reads «1 min» once anything ran, «» when nothing did. */
export function duracion(minutes: number, language: Language = getLanguage()): string {
  const w = words(GASTO_WORDS, language);
  if (!(minutes > 0)) return "";
  const m = Math.max(1, Math.round(minutes));
  return m < 60 ? w.minutes(m) : w.hours(Math.floor(m / 60), m % 60);
}

/** Dollars with two decimals in the locale: «3.31». */
export const dolares = (usd: number): string => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(usd);

/** The closed line: «Gastó 1.6 M de tokens en 3 intentos · 29 min», or that nothing ran. */
export function gastoLine(s: Pick<SpendSum, "total" | "runs" | "minutes">, language: Language = getLanguage()): string {
  const w = words(GASTO_WORDS, language);
  if (s.runs === 0) return w.nothing;
  return w.spent(cuanto(s.total), w.tries(s.runs), duracion(s.minutes, language));
}

/** Where a run's tokens went: read at the start is the cache it wrote (the context loaded once), re-read is the cache
 *  it read back plus the fresh input of each turn, wrote is its output. The three add up to its total. */
export function partesOf(r: Pick<RunSpend, "input" | "output" | "cacheRead" | "cacheCreate">) {
  return { leyo: r.cacheCreate, releyo: r.cacheRead + r.input, escribio: r.output };
}
export function partesLine(r: Pick<RunSpend, "input" | "output" | "cacheRead" | "cacheCreate">, language: Language = getLanguage()): string {
  const p = partesOf(r);
  return words(GASTO_WORDS, language).parts(cuanto(p.leyo), cuanto(p.releyo), cuanto(p.escribio));
}

/** The list-price line, always saying the owner pays the subscription. A partial sum is a floor. */
export function precioLine(s: { cost_usd: number | null; cost_partial?: boolean }, language: Language = getLanguage()): string {
  const w = words(GASTO_WORDS, language);
  if (s.cost_usd == null) return w.noPrice;
  return s.cost_partial ? w.priceFloor(dolares(s.cost_usd)) : w.price(dolares(s.cost_usd));
}

/** Who ran it: the seat's name, else its role in plain words. */
export const quien = (r: Pick<RunSpend, "agent_name" | "role">, language: Language = getLanguage()): string => r.agent_name?.trim() || roleName(r.role, language);

/** One run's row: who, how much, how long (a running run says so). */
export function corridaRow(r: RunSpend, language: Language = getLanguage()) {
  const w = words(GASTO_WORDS, language);
  return { who: quien(r, language), tokens: cuanto(r.total), time: r.status === "running" ? w.running : duracion(r.minutes ?? 0, language), parts: partesLine(r, language) };
}

/** The agent's «Esta semana» row and what opens under it. */
export function semanaOf(wk: SeatWeek | null | undefined, language: Language = getLanguage()) {
  const w = words(GASTO_WORDS, language);
  if (!wk || !(wk.tokens > 0)) return { line: w.weekNone, open: null };
  const runs = wk.runs ?? 0;
  return {
    line: runs > 0 ? w.weekLine(cuanto(wk.tokens), w.runs(runs)) : cuanto(wk.tokens),
    open: {
      perRun: runs > 0 ? cuanto(wk.tokens / runs) : "—",
      share: `${Math.round((wk.share ?? 0) * 100)} %`,
      working: duracion(wk.minutes ?? 0, language) || "—",
      price: precioLine({ cost_usd: wk.cost_usd ?? null, cost_partial: wk.cost_partial }, language),
    },
  };
}
