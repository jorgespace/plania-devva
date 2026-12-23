// PLA-I86-10 (fork PLA-I3-15): which kind of work a change is (src/asking/levels.ts has the list). Pure: the caller reads the facts.
//
// The base kind comes from the ticket's work_type and what finish read from the diff (tasks.cambio):
//   research, decision-needed       research
//   ops                             releases (fixed: an ops change ships or moves something; in doubt, it asks)
//   code, bug, debt (or unset)      screen (se_ve, or unknown), behaviour (se_comporta), internal (no_se_ve)
// Then the four fixed kinds are looked for, conservatively: when in doubt a change counts as one of them.
//   payments        a changed file or the ticket's words name payments, charges, billing or refunds
//   sign_in         a changed file or the words name login, sessions, passwords, tokens or OAuth
//   deleting_data   a SQL file that drops, deletes or rewrites rows, or one that could not be read; a migration that
//                   is code rather than plain SQL; a file named for deleting; code the diff adds that deletes rows
//                   (bulk deletes, raw DELETE/TRUNCATE/DROP); or the words name deleting or purging data
//   releases        work_type ops; a deploy, workflow or release file; or the words name publishing or deploying
// A code change whose files are not known at all is unsure: it keeps «Siempre» whatever its kind.
// PLA-I101-1: the ticket's words count only while the files are unknown. Once the diff is read (PLA-317) it is the
// evidence: in a week words alone flagged 8 merged deliveries and 6 were wrong («tarjeta» for a UI card, «session»
// for a game session). A migration folder's bookkeeping (Drizzle's meta/*.json, Prisma's migration_lock.toml) is
// not a migration: every add-only migration on one project was held for its snapshot file.
import { sqlChanges } from "../camino/prod.js";
import type { FixedKind, WorkKind } from "./levels.js";

export type ChangeFacts = {
  workType: string | null;
  cambio: string | null;
  title: string;
  scope?: string | null;
  // The files the change touched; null when nothing recorded them.
  files: string[] | null;
  // PLA-I101-1: the lines the diff adds, per file; null or undefined when not read.
  added?: Map<string, string[]> | null;
  // A SQL file's text; null or undefined when it could not be read (counts as deleting data).
  sqlText?: (file: string) => string | null | undefined;
};

export type Classification = {
  kind: WorkKind; // the first fixed kind it counts as, else its base kind
  base: WorkKind;
  fixed: FixedKind[];
  unsure: string | null; // why the kind is not sure ("files_unknown"), else null
  reasons: string[]; // what made each fixed kind, for the record ("payments:file:src/pay.ts")
  // PLA-352: the first added line that made a kind, when code did (the hold quotes it so the owner sees why).
  matched?: Partial<Record<FixedKind, string>>;
};

const CODE = new Set(["code", "bug", "debt"]);
const RESEARCH = new Set(["research", "decision-needed"]);

// Path segments. Shared shape with src/api/riesgo.ts, wider on purpose.
// A camelCase name is split first (PaymentForm.tsx reads payment-form.tsx), so a word is matched as a whole segment.
export const seg = (words: string) => new RegExp(`(^|[\\/._-])(${words})([\\/._-]|$)`, "i");
export const segments = (p: string) => p.replace(/([a-z0-9])([A-Z])/g, "$1-$2");
export const MONEY_FILE = seg("pay|payment|payments|pago|pagos|cobro|cobros|stripe|paypal|mercadopago|checkout|billing|factura|facturas|invoice|invoices|refund|refunds|reembolso|subscription|suscripcion|wallet|charge|charges");
export const AUTH_FILE = seg("auth|login|logout|session|sessions|sesion|password|passwords|contrase|token|tokens|oauth|signin|signup|sign-in|sign-up|middleware|jwt|cookie|cookies|credential|credentials|2fa|otp|mfa");
const DELETE_FILE = seg("delete|deletes|purge|cleanup|wipe|truncate|borrar|eliminar|vaciar|retention");
const RELEASE_FILE = /(^|\/)(\.github\/workflows\/|deploy\/|release\/|releases\/|Dockerfile|docker-compose[^/]*$|vercel\.json$|netlify\.toml$|fly\.toml$|Procfile$|eas\.json$|app\.json$|render\.yaml$|railway\.json$)/i;
const MIGRATION_DIR = /(^|\/)(migrations?|migrate|db\/migrate|prisma\/migrations|drizzle)\//i;
const SQL_FILE = /\.sql$/i;
// PLA-I101-1: a file in a migrations folder runs as a migration only when it is code; data files beside it are the
// tool's bookkeeping (a schema snapshot, a journal, a lock) and change nothing in the database.
const MIGRATION_CODE = /\.(ts|tsx|js|mjs|cjs|rb|py|go|php|ex|exs|java|kt|cs)$/i;
// PLA-I101-1: code the diff adds that deletes or rewrites rows. Bulk ORM deletes and raw destructive SQL; a plain
// .delete( on a Map, a Set or a URL's params is not one (only a database handle's is).
const DELETE_CODE = [
  /\.deleteMany\s*\(/,
  /\b(db|tx|trx|database|knex)\s*\.\s*delete\s*\(/,
  /\bprisma\s*\.\s*\w+\s*\.\s*delete\s*\(/,
  /\.destroy\s*\(\s*\{\s*(where|truncate)\b/,
  /\.truncate\s*\(/,
  /\b(delete\s+from|truncate\s+table|drop\s+(table|column|schema|database))\b/i,
  /\bupdate\s+["\x60]?\w+["\x60]?\s+set\s+["\x60]?\w+["\x60]?\s*=/i,
];
// Tests and fixtures delete rows to clean up; they change no one's data.
const TEST_FILE = /(^|\/)(test|tests|__tests__|e2e|fixtures?|spec)\/|\.(test|spec)\.[a-z]+$/i;
const COMMENT_LINE = /^\s*(\/\/|#|\*|\/\*|--)/;
// Words in the ticket's title and scope, Spanish and English, accents optional.
// PLA-I101-1: «tarjeta» alone is a UI card far more often than a bank card.
const MONEY_WORDS = /\b(pag(o|os|ar|ue)|cobr(o|os|ar)|factur\w*|reembols\w*|suscripci\w*|tarjetas? de (cr[eé]dito|d[eé]bito)|payments?|pay|billing|invoices?|refunds?|checkout|stripe|paypal|mercado ?pago|subscriptions?)\b/i;
const AUTH_WORDS = /\b(login|logout|log in|sign[ -]?in|sign[ -]?up|iniciar sesi\w*|sesi.n(es)?|sessions?|contrase\w*|passwords?|auth(entication|enticate|orization|orize)?|oauth|access tokens?|tokens? de acceso|credencial\w*|credentials?|2fa|mfa|otp)\b/i;
const DELETE_WORDS = /\b(borr(ar|a|o|ado|ados)|elimin(ar|a|o|ado|ados)|vaciar|purg\w*|delete[sd]?|deleting|drop (table|column|database)|truncate|wipe|remove (all|every|the) (rows|records|data|users|accounts))\b/i;
const RELEASE_WORDS = /\b(publicar|publica|publicaci\w*|despliegue|desplegar|release[sd]?|deploy\w*|lanzar (la )?versi\w*|ship(ping)? to prod\w*)\b/i;
// Statements that lose or rewrite rows; with sqlChanges, Camino's own reading.
const REWRITES = /\b(delete\s+from|update\s+\S+\s+set|truncate|drop\s+(table|column|schema|database))\b/i;

/** The kind of a change, from its facts. Conservative: in doubt, a fixed kind or unsure. */
export function classify(f: ChangeFacts): Classification {
  const wt = f.workType ?? "code";
  const base: WorkKind = RESEARCH.has(wt) ? "research" : wt === "ops" ? "releases" : !CODE.has(wt) ? "screen" : f.cambio === "no_se_ve" ? "internal" : f.cambio === "se_comporta" ? "behaviour" : "screen";
  const reasons: string[] = [];
  const hit = new Set<FixedKind>();
  const add = (k: FixedKind, why: string) => {
    hit.add(k);
    reasons.push(`${k}:${why}`);
  };
  if (wt === "ops") add("releases", "work_type:ops");
  const code = CODE.has(wt) || wt === "ops";
  const files = f.files ?? [];
  // PLA-I101-1: words only while the diff is not known.
  if (files.length === 0) {
    const words = `${f.title}\n${f.scope ?? ""}`;
    if (MONEY_WORDS.test(words)) add("payments", "words");
    if (AUTH_WORDS.test(words)) add("sign_in", "words");
    if (DELETE_WORDS.test(words)) add("deleting_data", "words");
    if (RELEASE_WORDS.test(words)) add("releases", "words");
  }
  for (const file of files) {
    const p = file.replace(/\\/g, "/");
    const n = segments(p);
    if (MONEY_FILE.test(n)) add("payments", `file:${p}`);
    if (AUTH_FILE.test(n)) add("sign_in", `file:${p}`);
    if (DELETE_FILE.test(n)) add("deleting_data", `file:${p}`);
    if (RELEASE_FILE.test(p)) add("releases", `file:${p}`);
    if (SQL_FILE.test(p)) {
      const text = f.sqlText?.(p);
      if (text == null) add("deleting_data", `unread:${p}`);
      else {
        const body = text.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
        if (sqlChanges(body).length > 0 || REWRITES.test(body)) add("deleting_data", `sql:${p}`);
      }
    } else if (MIGRATION_DIR.test(p) && MIGRATION_CODE.test(p)) add("deleting_data", `migration:${p}`);
  }
  // PLA-I101-1: code that deletes rows without a SQL file of its own.
  const matched: Partial<Record<FixedKind, string>> = {};
  const fresh = createdTables(f.added);
  for (const [file, lines] of f.added ?? []) {
    const p = file.replace(/\\/g, "/");
    if (SQL_FILE.test(p) || TEST_FILE.test(p)) continue;
    const line = deletingLine(lines, fresh);
    if (line == null) continue;
    add("deleting_data", `code:${p}`);
    matched.deleting_data ??= quoteOf(line);
  }
  // A code change with nothing recorded about its files: what it touched is not known, so it is not sure.
  const unsure = code && files.length === 0 ? "files_unknown" : null;
  const fixed = (["payments", "deleting_data", "sign_in", "releases"] as const).filter((k) => hit.has(k));
  return { kind: fixed[0] ?? base, base, fixed, unsure, reasons: [...new Set(reasons)], ...(Object.keys(matched).length ? { matched } : {}) };
}

/** The first added line that deletes or rewrites rows, or null. PLA-352: a raw `delete from` pinned to one row of the
 *  signed-in owner (ownRowDelete) is not one. */
function deletingLine(lines: string[], fresh: ReadonlySet<string> = new Set()): string | null {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (COMMENT_LINE.test(l) || !DELETE_CODE.some((re) => re.test(l))) continue;
    if (ownRowDelete(lines, i)) continue;
    if (onFreshTable(l, fresh)) continue;
    return l;
  }
  return null;
}

// PLA-359: a table the same change creates holds nobody's data yet, so deleting its rows loses nothing. Seen: saving a
// list replaced its titles (db.delete(listItems)) on a table the step's own migration created, and the owner was
// asked about «datos guardados» that did not exist. Only a CREATE TABLE the diff adds counts (a schema line
// alone may be a table moved in the file); the ORM's name for it is read from the added schema line that names it
// (pgTable("list_items") as listItems), and names compare without case, quotes or underscores, so list_items,
// listItems and Prisma's ListItems meet.
const tableName = (s: string) => (s.split(".").pop() ?? s).replace(/[^a-z0-9]/gi, "").toLowerCase();
const CREATE_TABLE = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?((?:["\x60]?\w+["\x60]?\.)?["\x60]?\w+["\x60]?)/gi;
const ORM_TABLE = /\b(?:const|let|var)\s+(\w+)\s*=\s*\w*[tT]able\s*\(\s*["'\x60](\w+)["'\x60]/g;

/** The tables the change's added lines create, by normalized name, with the ORM variables that name them. */
export function createdTables(added: Map<string, string[]> | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!added) return out;
  const orm: Array<[string, string]> = [];
  for (const [file, lines] of added) {
    if (TEST_FILE.test(file.replace(/\\/g, "/"))) continue;
    const text = lines.filter((l) => !COMMENT_LINE.test(l)).join("\n");
    for (const m of text.matchAll(CREATE_TABLE)) out.add(tableName(m[1]!.replace(/["\x60]/g, "")));
    for (const m of text.matchAll(ORM_TABLE)) orm.push([m[1]!, m[2]!]);
  }
  for (const [name, table] of orm) if (out.has(tableName(table))) out.add(tableName(name));
  return out;
}

// The table a deleting line names: db.delete(x), prisma.x.delete…, x.deleteMany, delete from x, truncate x.
const TARGETS = [/\.\s*delete\s*\(\s*([\w.]+)\s*\)/, /\bprisma\s*\.\s*(\w+)\s*\.\s*delete/, /\b(\w+)\s*\.\s*deleteMany\s*\(/, /\bdelete\s+from\s+((?:["\x60]?\w+["\x60]?\.)?["\x60]?\w+["\x60]?)/i, /\btruncate\s+(?:table\s+)?((?:["\x60]?\w+["\x60]?\.)?["\x60]?\w+["\x60]?)/i];
function onFreshTable(line: string, fresh: ReadonlySet<string>): boolean {
  if (!fresh.size) return false;
  // An update or a drop is not a delete on a new table: it keeps counting.
  if (/\b(update\s+\S+\s+set|drop\s+(table|column|schema|database))\b/i.test(line)) return false;
  for (const re of TARGETS) {
    const m = re.exec(line);
    if (m) return fresh.has(tableName(m[1]!.replace(/["\x60]/g, "")));
  }
  return false;
}

const quoteOf = (line: string) => {
  const t = line.trim().replace(/\s+/g, " ");
  return t.length > 100 ? `${t.slice(0, 99)}…` : t;
};

// PLA-352: a value the code passes in (template, positional, named), never a column or a literal list.
const PARAM = String.raw`(\$\{[^}]+\}|\$\d+|\?|:\w+|@\w+)`;
const ID_PINNED = new RegExp(String.raw`(^|[\s.(])["\x60]?id["\x60]?\s*=\s*${PARAM}`, "i");
const OWNER_PINNED = new RegExp(String.raw`(^|[\s.(])["\x60]?(user_?id|owner_?id|account_?id)["\x60]?\s*=\s*${PARAM}`, "i");
const RAW_DELETE = /\bdelete\s+from\s+("[^"]+"|\x60[^\x60]+\x60|[\w.]+)(\s+(as\s+)?\w+)?\s+where\s+([\s\S]*)$/i;

/**
 * PLA-352: a raw `delete from <table> where …` whose top-level where pins one row by its id AND to its owner (both
 * compared with a value the code passes in), with no top-level `or`. Seen: undoing a «save for later» toggle removed
 * the empty row the toggle had made, and the step was held as «Toca datos guardados» under «Al final». Read across the
 * added lines from the match to the end of the statement (the quote that opened it, or a semicolon), at most
 * 30 lines. Subqueries in parentheses are dropped before the check, so a join inside one never counts as the pin.
 * Anything else (no where, a broad where, an id without an owner, an ORM delete, an update) still counts.
 */
function ownRowDelete(lines: string[], i: number): boolean {
  const first = lines[i]!;
  const start = first.search(/\bdelete\s+from\b/i);
  if (start < 0) return false;
  // The statement ends at the quote that opened it on this line (a template literal when none: it opened above).
  const before = first.slice(0, start);
  const quoteAt = Math.max(before.lastIndexOf('"'), before.lastIndexOf("'"), before.lastIndexOf("\x60"));
  const opener = quoteAt >= 0 ? before[quoteAt]! : "\x60";
  let text = [first.slice(start), ...lines.slice(i + 1, i + 30)].join("\n");
  const end = [opener, ";"].map((ch) => text.indexOf(ch)).filter((n) => n >= 0);
  if (end.length) text = text.slice(0, Math.min(...end));
  const m = RAW_DELETE.exec(text);
  if (!m) return false;
  let where = m[4]!;
  for (let prev = ""; prev !== where; ) {
    prev = where;
    where = where.replace(/\([^()]*\)/g, " ");
  }
  if (/\bor\b/i.test(where)) return false;
  return ID_PINNED.test(where) && OWNER_PINNED.test(where);
}
