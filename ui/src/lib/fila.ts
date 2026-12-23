// PLA-I3-3: the row of the project's list (components/corriente/todo.tsx), tested without a browser: the token line
// under an initiative's name, and the counts above the list that filter it.
// PLA-I2-10: the words are in FILA_WORDS, in both languages; numbers follow the screen's locale (lib/locale.ts).
import type { Tokens } from "./api";
import { GRUPO_NAME, grupoName, paradaName, type Cosa, type Cosas, type Grupo, type Hilo, type Parada } from "./cosas";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { LOCALE } from "./locale.js";

export const FILA_WORDS = defineWords({
  es: {
    todo: "Todo",
    title: (used: string, read: string, written: string, runs: string) => `Todos los tokens: ${used} · de ellos releídos: ${read} · guardados para releer: ${written} (${runs})`,
    runs: (n: number, whole: string) => (n === 1 ? "1 corrida" : `${whole} corridas`),
  },
  en: {
    todo: "All",
    title: (used: string, read: string, written: string, runs: string) => `Every token: ${used} · of them re-read: ${read} · stored to re-read: ${written} (${runs})`,
    runs: (n: number, whole: string) => (n === 1 ? "1 run" : `${whole} runs`),
  },
});

// ---- tokens

/** Drops a trailing «.0» so 2.0 reads «2». */
const trim = (x: number) => String(Number(x.toFixed(1)));

/** One figure for what an initiative spent: «0 tokens», «950 tokens», «96 k tokens», «2.4 M tokens». Under ten
 *  thousand and under ten million it keeps one decimal; above, a whole number. The same in both languages. */
export function tokensLabel(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v < 1000) return `${v} tokens`;
  if (v < 999_500) {
    const k = v / 1000;
    return `${k < 10 ? trim(k) : Math.round(k)} k tokens`;
  }
  const m = v / 1_000_000;
  return `${m < 10 ? trim(m) : Math.round(m)} M tokens`;
}

const whole = (n: number) => new Intl.NumberFormat(LOCALE).format(Math.max(0, Math.round(n)));

/** The split, for the figure's title: the runner keeps input and output as one sum, the prompt cache apart. */
export function tokensTitle(t: Tokens, language: Language = getLanguage()): string {
  const w = words(FILA_WORDS, language);
  return w.title(whole(t.used), whole(t.cache_read), whole(t.cache_write), w.runs(t.runs, whole(t.runs)));
}

// ---- the counts that filter the list

export type Filtro = "todo" | Exclude<Grupo, "hecho">;
export const FILTROS = ["todo", "toca", "mueve", "fila", "quieto"] as const satisfies readonly Filtro[];
/** The Spanish names, kept for their readers; the screen reads filtroName(). */
export const FILTRO_NAME: Record<Filtro, string> = { todo: FILA_WORDS.es.todo, toca: GRUPO_NAME.toca, mueve: GRUPO_NAME.mueve, fila: GRUPO_NAME.fila, quieto: GRUPO_NAME.quieto };
export const filtroName = (f: Filtro, language: Language = getLanguage()): string => (f === "todo" ? words(FILA_WORDS, language).todo : grupoName(f, language));

export type Cuenta = { id: Filtro; label: string; n: number };

/** The row of counts: Todo (every open thing), then each group's. Hecho is a door, counted apart. */
export function cuentasOf(c: Cosas, language: Language = getLanguage()): { cuentas: Cuenta[]; hecho: number } {
  const n = (g: Exclude<Grupo, "hecho">) => c.grupos.find((x) => x.grupo === g)?.cosas.length ?? 0;
  return {
    cuentas: FILTROS.map((id) => ({ id, label: filtroName(id, language), n: id === "todo" ? c.abiertas : n(id) })),
    hecho: c.hecho.iniciativas.length + c.hecho.sueltos,
  };
}

/** The list a count shows: Todo leaves it whole; a group's count keeps only that group (empty or not) and leaves Hecho
 *  and the shelf out. */
export function filtrar(c: Cosas, f: Filtro): Cosas {
  if (f === "todo") return c;
  const grupos = c.grupos.filter((g) => g.grupo === f);
  return {
    ...c,
    grupos,
    hecho: { iniciativas: [], sueltos: 0, ultimo_suelto: null },
    guardadas: 0,
    guardadasList: [],
    abiertas: grupos.reduce((s, g) => s + g.cosas.length, 0),
  };
}

/** The words on a count for screen readers: «Te toca: 2». */
export const cuentaAria = (k: Cuenta): string => `${k.label}: ${k.n}`;

// ---- the redesigned row (canvas «Todo, Mapa y Marca redesign»): its tone, its steps as segments, an idea's stops

/** The row's tone: what colours its border, its caps line and its done steps. A stuck row is «parado» (red, board
 *  Main): a step nobody took (its lever is Reenviar), or a quiet row whose first open step is blocked or has lost its
 *  owner. A quiet row that only waits (después, pospuesto, en espera) and a quiet idea stay grey. */
export type FilaTono = "toca" | "mueve" | "parado" | "fila" | "quieto";
const STUCK: ReadonlySet<string> = new Set(["bloqueado", "sin_dueno"]);
export function filaTono(c: Pick<Cosa, "grupo" | "palanca"> & { hilo?: Pick<Hilo, "tramos"> }): FilaTono {
  if (c.palanca?.kind === "reenviar") return "parado";
  if (c.grupo === "quieto") {
    const first = c.hilo?.tramos.find((t) => t.tono !== "hecho");
    if (first && STUCK.has(first.etapa)) return "parado";
  }
  return c.grupo;
}

/** The caps line without the count the steps already show beside them: «3 DE 4 · TE ESPERA» → «TE ESPERA». */
export const capSolo = (cap: string): string => cap.replace(/^\d+ (?:DE|OF) \d+ · /i, "");

/** Each step as a segment: done (in the row's tone), now (white; red on a stopped row), or still to come. */
export type Segmento = "hecho" | "ahora" | "resto";
export function segmentosOf(c: Pick<Cosa, "grupo" | "palanca" | "hilo">): Segmento[] {
  const tono = filaTono(c);
  const ts = c.hilo.tramos;
  const first = ts.findIndex((t) => t.tono !== "hecho");
  return ts.map((t, i) => {
    if (t.tono === "hecho") return "hecho";
    if (tono === "parado") return i === first ? "ahora" : "resto";
    if ((tono === "toca" || tono === "mueve") && (t.tono === "vivo" || t.tono === "toca")) return "ahora";
    return "resto";
  });
}

/** The ring after the steps: solid while every step is done and it waits to be published, dashed before. */
export const anilloOf = (c: Pick<Cosa, "hilo">): "espera" | "abierto" => (c.hilo.tramos.length > 0 && c.hilo.tramos.every((t) => t.tono === "hecho") ? "espera" : "abierto");

/** An idea's six stops as dots: passed, the one it stands at, still to come. */
export type Punto = "hecho" | "ahora" | "resto";
export const puntosOf = (h: Pick<Hilo, "idea">): Punto[] => Array.from({ length: 6 }, (_, i) => (h.idea === null || i > h.idea ? "resto" : i < h.idea ? "hecho" : "ahora"));
export const IDEA_PARADAS: readonly Parada[] = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
/** The stop an idea stands at, by name. */
export const paradaDe = (h: Pick<Hilo, "idea">, language: Language = getLanguage()): string | null => (h.idea === null ? null : paradaName(IDEA_PARADAS[Math.min(5, Math.max(0, h.idea))]!, language));

/** How many rows each group shows before it folds, in the room the list has. Every group with rows shows one first
 *  (Te toca shows all of its own); what room is left goes to the groups in order, up to `cap` rows each. Fixed lines:
 *  the column head, each group's head, and the Hecho and Guardadas lines when they show. */
export type FoldPx = { row: number; head: number; group: number; tail: number };
export function foldRows(groups: { grupo: Exclude<Grupo, "hecho">; n: number }[], open: ReadonlySet<string>, height: number, px: FoldPx, tails: number, cap = 3): Record<Exclude<Grupo, "hecho">, number> {
  const out = { toca: 0, mueve: 0, fila: 0, quieto: 0 } as Record<Exclude<Grupo, "hecho">, number>;
  const shown = groups.filter((g) => g.n > 0);
  let left = height - px.head - shown.length * px.group - tails * px.tail;
  for (const g of shown) {
    out[g.grupo] = open.has(g.grupo) ? g.n : g.grupo === "toca" ? g.n : 1;
    left -= out[g.grupo] * px.row;
  }
  for (const g of shown) {
    if (open.has(g.grupo) || g.grupo === "toca") continue;
    while (out[g.grupo] < Math.min(g.n, cap) && left >= px.row) {
      out[g.grupo]++;
      left -= px.row;
    }
  }
  return out;
}
