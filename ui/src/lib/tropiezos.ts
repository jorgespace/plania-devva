// PLA-I100-1: what runs trip on that is the machine's, not the product's, by kind. The kinds, their names and the
// lines Máquinas shows. Pure, no "@/" imports: the server (src/runner/env-failures.ts, the card it raises) and the
// node tests (test/i100-1-env-failures.test.ts) load this file.
import { defineWords, words, type Language } from "./i18n.js";

/** Every kind, in the order a tie is shown. */
export const TROPIEZO_KINDS = [
  "sample_spec",
  "copy_sign_in",
  "copy_start",
  "checks_cut",
  "plan_tool",
  "missing_key",
  "test_timeout",
  "no_browser",
  "tool_missing",
  "database",
  "env_file",
  "denied",
] as const;
export type TropiezoKind = (typeof TROPIEZO_KINDS)[number];
export const isTropiezoKind = (v: unknown): v is TropiezoKind => typeof v === "string" && (TROPIEZO_KINDS as readonly string[]).includes(v);

/** One kind's count over the window: how many times, in how many runs or passes, and when last. */
export type TropiezoRow = { kind: TropiezoKind; count: number; times: number; last_at: string | null; card: string | null };
export type TropiezosRead = { project: string; days: number; total: number; kinds: TropiezoRow[] };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const TROPIEZO_WORDS = defineWords({
  es: {
    kind: {
      sample_spec: "La muestra para las fotos venía mal armada",
      copy_sign_in: "No se pudo entrar a la copia de prueba",
      copy_start: "La copia de prueba no arrancó o no contestó",
      checks_cut: "La máquina cortó las revisiones a medias",
      plan_tool: "Una herramienta de Plania faltó o se negó",
      missing_key: "Faltó una llave",
      test_timeout: "Las pruebas se quedaron sin tiempo",
      no_browser: "No había navegador para mirar la pantalla",
      tool_missing: "Faltó un programa en la máquina",
      database: "La base de datos no contestó",
      env_file: "Se le negó leer el archivo de llaves",
      denied: "Se le negó un comando",
    } satisfies Record<TropiezoKind, string>,
    title: "Tropiezos de la máquina",
    aside: (days: number) => `últimos ${days} días`,
    none: "Ninguna corrida tropezó con la máquina en estos días.",
    count: (n: number) => plural(n, "vez", "veces"),
    times: (n: number) => `en ${plural(n, "corrida", "corridas")}`,
    chip: (n: number) => plural(n, "tropiezo de la máquina", "tropiezos de la máquina"),
    note: "No son fallas de tu producto: es lo que la máquina o Plania le pusieron en el camino a una corrida. Lo que se repite queda anotado para quien cuida Plania.",
    noted: "Anotado",
    more: (n: number) => `y ${plural(n, "tipo más", "tipos más")}`,
    card: {
      title: (project: string, kind: string) => `Tropiezo que se repite en ${project}: ${kind}`,
      summary: (count: number, times: number, days: number) => `${plural(count, "vez", "veces")} en ${plural(times, "corrida", "corridas")} de los últimos ${days} días`,
      scope: (project: string, kind: string, count: number, times: number, days: number) =>
        `En ${project}, las corridas tropezaron con lo mismo: «${kind}». Pasó ${plural(count, "vez", "veces")} en ${plural(times, "corrida o pasada", "corridas o pasadas")} de los últimos ${days} días.\n\n` +
        `No es una falla del producto: es algo de la máquina o de Plania. Hay que arreglar la causa en Plania para que ninguna corrida vuelva a tropezar con esto. Esta tarjeta es una sola por tipo y proyecto, pase las veces que pase.`,
      example: (text: string) => `Un ejemplo de lo que la corrida recibió: «${text}»`,
      check: "Las corridas de ese proyecto dejan de tropezar con esto",
    },
  },
  en: {
    kind: {
      sample_spec: "The sample for the photos was put together wrong",
      copy_sign_in: "Signing in to the test copy failed",
      copy_start: "The test copy did not start or did not answer",
      checks_cut: "The machine cut the checks short",
      plan_tool: "A Plania tool was missing or refused",
      missing_key: "A key was missing",
      test_timeout: "The tests ran out of time",
      no_browser: "There was no browser to look at the screen",
      tool_missing: "A program was missing on the machine",
      database: "The database did not answer",
      env_file: "Reading the keys file was refused",
      denied: "A command was refused",
    } satisfies Record<TropiezoKind, string>,
    title: "Machine trouble",
    aside: (days: number) => `last ${days} days`,
    none: "No run tripped on the machine these days.",
    count: (n: number) => plural(n, "time", "times"),
    times: (n: number) => `in ${plural(n, "run", "runs")}`,
    chip: (n: number) => plural(n, "machine stumble", "machine stumbles"),
    note: "These are not faults in your product: they are what the machine or Plania put in a run's way. What repeats is noted for whoever looks after Plania.",
    noted: "Noted",
    more: (n: number) => `and ${plural(n, "more kind", "more kinds")}`,
    card: {
      title: (project: string, kind: string) => `Trouble that repeats in ${project}: ${kind}`,
      summary: (count: number, times: number, days: number) => `${plural(count, "time", "times")} in ${plural(times, "run", "runs")} over the last ${days} days`,
      scope: (project: string, kind: string, count: number, times: number, days: number) =>
        `In ${project}, runs tripped on the same thing: "${kind}". It happened ${plural(count, "time", "times")} in ${plural(times, "run or pass", "runs or passes")} over the last ${days} days.\n\n` +
        `It is not a fault in the product: it is the machine's or Plania's. Fix the cause in Plania so no run trips on it again. There is one card per kind and project, however many times it happens.`,
      example: (text: string) => `An example of what the run got back: "${text}"`,
      check: "Runs of that project stop tripping on this",
    },
  },
});

/** How many rows Máquinas shows before «y N tipos más». */
export const TROPIEZO_ROWS = 6;

export type TropiezoLine = { kind: TropiezoKind; name: string; count: string; times: string; noted: boolean };

/** The lines of the section: the largest first, at most TROPIEZO_ROWS, and how many kinds were left out. */
export function tropiezoLines(read: Pick<TropiezosRead, "kinds"> | null | undefined, language?: Language): { lines: TropiezoLine[]; more: number; total: number } {
  const w = words(TROPIEZO_WORDS, language);
  const kinds = (read?.kinds ?? []).filter((k) => isTropiezoKind(k.kind) && k.count > 0);
  const sorted = [...kinds].sort((a, b) => b.count - a.count || TROPIEZO_KINDS.indexOf(a.kind) - TROPIEZO_KINDS.indexOf(b.kind));
  const shown = sorted.slice(0, TROPIEZO_ROWS);
  return {
    lines: shown.map((k) => ({ kind: k.kind, name: w.kind[k.kind], count: w.count(k.count), times: w.times(k.times), noted: !!k.card })),
    more: sorted.length - shown.length,
    total: sorted.reduce((n, k) => n + k.count, 0),
  };
}
