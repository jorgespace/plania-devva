// PLA-I68-6: what Publicar reads from Camino's production environment. Only the camino row: no key, no GitHub call.
import { createHash } from "node:crypto";
import type { ReleaseSettings } from "../db/schema.js";
import type { CaminoConfig, CaminoEnv, ProdMigrationsOf } from "./types.js";

// ---- production, as Publicar reads it
/** The environment a release reaches: the one whose record is the release's env, else the production one. */
export function prodEnvOf(config: CaminoConfig, release: ReleaseSettings | undefined | null): CaminoEnv | null {
  const envs = config.envs ?? [];
  return envs.find((e) => release && e.record === release.env) ?? envs.find((e) => e.kind === "produccion") ?? null;
}

/** Who migrates production, from its environment: a step of its own or the build → the deploy; by hand → the
 * owner; no database or never → nobody needs to. Null when no environment says. */
export function prodMigrationsFromEnv(env: CaminoEnv | null): ProdMigrationsOf {
  if (!env) return null;
  if (!env.database || !env.database.provider) return env.database === null ? "none" : null;
  const w = env.database.migrate_when;
  return w === "paso" || w === "build" || w === "llegar" ? "deploy" : w === "mano" ? "owner" : "none";
}

/** The freeze window: Friday from 18:00 (the server's clock). */
export const frozen = (env: CaminoEnv | null, now: Date): boolean => !!env?.freeze && now.getDay() === 5 && now.getHours() >= 18;

// ---- the SQL a release carries
// PLA-195: two kinds. LOSES holds a release for the owner's approval: rows or columns go, or what reads them by name
// or type breaks. RESHAPES loses no data (an index, a view, a type, a rule): shown beside a hold, never a reason for one.
const LOSES = [
  /^drop\s+(table|schema|database)\b/i,
  /^alter\s+table\b.*\bdrop\s+(column\s+)?(?!(constraint|default|not|identity|expression)\b)(if\s+exists\s+)?["\w.]+\s*(,|cascade|restrict|$)/i,
  /^truncate\b/i,
  /^delete\s+from\b(?!.*\bwhere\b)/i,
  /^alter\s+table\b.*\balter\s+(column\s+)?\S+\s+(set\s+data\s+)?type\b/i,
  /^alter\s+table\b.*\brename\b/i,
];
const RESHAPES = [/^drop\s+(view|materialized\s+view|type|index)\b/i, /^alter\s+table\b.*\bdrop\s+constraint\b/i];

const bare = (name: string) => name.replace(/"/g, "").split(".").pop()!.toLowerCase();

/** PLA-195: the constraints a file drops and adds back under the same name (a rule replaced, e.g. a CHECK that
 * allows one more value): `table.constraint`. */
function replacedRules(statements: string[]): Set<string> {
  const added = new Set<string>();
  for (const s of statements) {
    const t = /^alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(\S+)/i.exec(s);
    if (t) for (const m of s.matchAll(/\badd\s+constraint\s+(\S+)/gi)) added.add(`${bare(t[1]!)}.${bare(m[1]!)}`);
  }
  return added;
}

export type SqlChange = { sql: string; loses: boolean };

/** The statements of a migration that destroy or reshape existing data, as written; `loses` marks the ones the owner
 * approves before production gets them. A constraint dropped and added back in the same file is neither. */
export function sqlChanges(sql: string): SqlChange[] {
  const clean = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const statements = clean.split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  const replaced = replacedRules(statements);
  const out: SqlChange[] = [];
  for (const s of statements) {
    const loses = LOSES.some((re) => re.test(s));
    if (!loses && !RESHAPES.some((re) => re.test(s))) continue;
    if (!loses) {
      const t = /^alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(\S+)/i.exec(s);
      const dropped = [...s.matchAll(/\bdrop\s+constraint\s+(?:if\s+exists\s+)?(\S+?)(?:,|\s|$)/gi)].map((m) => bare(m[1]!));
      if (t && dropped.length && dropped.every((c) => replaced.has(`${bare(t[1]!)}.${c}`))) continue;
    }
    out.push({ sql: s.slice(0, 240), loses });
  }
  return out.filter((c, i) => out.findIndex((x) => x.sql === c.sql) === i);
}

/** The statements that hold a release for the owner's approval. */
export const destructive = (sql: string): string[] => sqlChanges(sql).filter((c) => c.loses).map((c) => c.sql);
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

