// PLA-I3-15: which kind of work a change is (src/asking/levels.ts has the list). Pure: the caller reads the facts.
//
// The base kind comes from the ticket's work_type and what finish read from the diff (tasks.cambio):
//   research, decision-needed       research
//   ops                             releases (fixed: an ops change ships or moves something; in doubt, it asks)
//   code, bug, debt (or unset)      screen (se_ve, or unknown), behaviour (se_comporta), internal (no_se_ve)
// Then the four fixed kinds are looked for, conservatively: when in doubt a change counts as one of them.
//   payments        a changed file or the ticket's words name payments, charges, billing or refunds
//   sign_in         a changed file or the words name login, sessions, passwords, tokens or OAuth
//   deleting_data   a SQL file that drops, deletes or rewrites rows, or one that could not be read; a migration that
//                   is not plain SQL; a file named for deleting; or the words name deleting or purging data
//   releases        work_type ops; a deploy, workflow or release file; or the words name publishing or deploying
// A code change whose files are not known at all is unsure: it keeps «Siempre» whatever its kind.
import { sqlChanges } from "../camino/prod.js";
import type { FixedKind, WorkKind } from "./levels.js";

export type ChangeFacts = {
  workType: string | null;
  cambio: string | null;
  title: string;
  scope?: string | null;
  // The files the change touched; null when nothing recorded them.
  files: string[] | null;
  // A SQL file's text; null or undefined when it could not be read (counts as deleting data).
  sqlText?: (file: string) => string | null | undefined;
};

export type Classification = {
  kind: WorkKind; // the first fixed kind it counts as, else its base kind
  base: WorkKind;
  fixed: FixedKind[];
  unsure: string | null; // why the kind is not sure ("files_unknown"), else null
  reasons: string[]; // what made each fixed kind, for the record ("payments:file:src/pay.ts")
};

const CODE = new Set(["code", "bug", "debt"]);
const RESEARCH = new Set(["research", "decision-needed"]);

// Path segments. Shared shape with src/api/riesgo.ts, wider on purpose.
// A camelCase name is split first (PaymentForm.tsx reads payment-form.tsx), so a word is matched as a whole segment.
const seg = (words: string) => new RegExp(`(^|[\\/._-])(${words})([\\/._-]|$)`, "i");
const segments = (p: string) => p.replace(/([a-z0-9])([A-Z])/g, "$1-$2");
const MONEY_FILE = seg("pay|payment|payments|pago|pagos|cobro|cobros|stripe|paypal|mercadopago|checkout|billing|factura|facturas|invoice|invoices|refund|refunds|reembolso|subscription|suscripcion|wallet|charge|charges");
const AUTH_FILE = seg("auth|login|logout|session|sessions|sesion|password|passwords|contrase|token|tokens|oauth|signin|signup|sign-in|sign-up|middleware|jwt|cookie|cookies|credential|credentials|2fa|otp|mfa");
const DELETE_FILE = seg("delete|deletes|purge|cleanup|wipe|truncate|borrar|eliminar|vaciar|retention");
const RELEASE_FILE = /(^|\/)(\.github\/workflows\/|deploy\/|release\/|releases\/|Dockerfile|docker-compose[^/]*$|vercel\.json$|netlify\.toml$|fly\.toml$|Procfile$|eas\.json$|app\.json$|render\.yaml$|railway\.json$)/i;
const MIGRATION_DIR = /(^|\/)(migrations?|migrate|db\/migrate|prisma\/migrations|drizzle)\//i;
const SQL_FILE = /\.sql$/i;

// Words in the ticket's title and scope, Spanish and English, accents optional.
const MONEY_WORDS = /\b(pag(o|os|ar|ue)|cobr(o|os|ar)|factur\w*|reembols\w*|suscripci\w*|tarjeta|payments?|pay|billing|invoices?|refunds?|checkout|stripe|paypal|mercado ?pago|subscriptions?)\b/i;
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
  const words = `${f.title}\n${f.scope ?? ""}`;
  if (MONEY_WORDS.test(words)) add("payments", "words");
  if (AUTH_WORDS.test(words)) add("sign_in", "words");
  if (DELETE_WORDS.test(words)) add("deleting_data", "words");
  if (RELEASE_WORDS.test(words)) add("releases", "words");
  const code = CODE.has(wt) || wt === "ops";
  const files = f.files ?? [];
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
    } else if (MIGRATION_DIR.test(p)) add("deleting_data", `migration:${p}`);
  }
  // A code change with nothing recorded about its files: what it touched is not known, so it is not sure.
  const unsure = code && files.length === 0 ? "files_unknown" : null;
  const fixed = (["payments", "deleting_data", "sign_in", "releases"] as const).filter((k) => hit.has(k));
  return { kind: fixed[0] ?? base, base, fixed, unsure, reasons: [...new Set(reasons)] };
}
