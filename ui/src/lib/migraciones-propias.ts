// PLA-I2-9: the words for the migrations agents wrote in deliveries of Plania itself and the live database has not
// applied. No agent applies them (the deny rules stop it); the owner does, after accepting the delivery.
// Pure, tested without a browser.
// PLA-I2-10: in both languages (lib/i18n.ts); the MIGRACIONES_* constants stay the Spanish.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type AgentMigration = { key: string; title: string; branch: string; files: string[] };
export type AgentMigrations = { self: boolean; deliveries: AgentMigration[] };

export const MIGRACIONES = defineWords({
  es: {
    title: "Migraciones que escribió el equipo",
    lead: "Estas entregas de Plania cambian la base de datos. Ningún agente las aplica: las aplicas tú, después de aceptar la entrega y antes de reiniciar Plania.",
    how: "Para aplicarlas: pnpm db:migrate",
    line: (title: string, n: number, files: string) => `${title}: ${n} migraci${n === 1 ? "ón" : "ones"} (${files})`,
    // The redesign: a chip of Máquinas' summary and a drawer.
    detail: (n: number, files: string) => `${n} migraci${n === 1 ? "ón" : "ones"} (${files})`,
    chip: (n: number) => (n === 1 ? "1 migración espera" : `${n} migraciones esperan`),
    pill: (n: number) => (n === 1 ? "1 espera" : `${n} esperan`),
    sub: "Solo en el proyecto Plania",
    howLabel: "Para aplicarlas",
    howCmd: "pnpm db:migrate",
  },
  en: {
    title: "Migrations the team wrote",
    lead: "These deliveries of Plania change the database. No agent applies them: you do, after accepting the delivery and before restarting Plania.",
    how: "To apply them: pnpm db:migrate",
    line: (title: string, n: number, files: string) => `${title}: ${n} migration${n === 1 ? "" : "s"} (${files})`,
    detail: (n: number, files: string) => `${n} migration${n === 1 ? "" : "s"} (${files})`,
    chip: (n: number) => (n === 1 ? "1 migration waits" : `${n} migrations wait`),
    pill: (n: number) => (n === 1 ? "1 waits" : `${n} wait`),
    sub: "Only in the Plania project",
    howLabel: "To apply them",
    howCmd: "pnpm db:migrate",
  },
});

export const MIGRACIONES_TITLE = MIGRACIONES.es.title;
export const MIGRACIONES_LEAD = MIGRACIONES.es.lead;
export const MIGRACIONES_HOW = MIGRACIONES.es.how;

/** One line per delivery: «Título: 1 migración (0063_x.sql)». */
export function migracionLine(d: AgentMigration, language: Language = getLanguage()): string {
  return words(MIGRACIONES, language).line(d.title, d.files.length, d.files.join(", "));
}

/** Null when there is nothing to show (not Plania itself, or nothing pending). */
export type MigracionesView = {
  title: string;
  lead: string;
  how: string;
  howLabel: string;
  howCmd: string;
  chip: string;
  pill: string;
  sub: string;
  count: number;
  lines: { key: string; text: string; title: string; detail: string }[];
};
export function migracionesView(r: AgentMigrations | null | undefined, language: Language = getLanguage()): MigracionesView | null {
  if (!r?.self || r.deliveries.length === 0) return null;
  const w = words(MIGRACIONES, language);
  const count = r.deliveries.reduce((n, d) => n + d.files.length, 0);
  return {
    title: w.title,
    lead: w.lead,
    how: w.how,
    howLabel: w.howLabel,
    howCmd: w.howCmd,
    chip: w.chip(count),
    pill: w.pill(count),
    sub: w.sub,
    count,
    lines: r.deliveries.map((d) => ({ key: d.key, text: migracionLine(d, language), title: d.title, detail: w.detail(d.files.length, d.files.join(", ")) })),
  };
}
