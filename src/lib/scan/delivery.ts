// PLA-I76-2: what may not leave the machine in a delivery. Narrower than the diff scanner's full set (no personal-data
// rules: product code holds emails and names on purpose): tokens of known shapes, private keys, a password in a URL
// that is not a placeholder, Plania's own token shape, a committed env file, and every secret value Plania holds (its
// own environment and the project's app env file). A finding names the file, the line and the rule, never the value.
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { AddedLine } from "./diff.js";
import { addedLines } from "./diff.js";
import { envFile, PRIVATE_KEY, TOKENS } from "./patterns.js";

export type DeliveryFinding = { file: string; line: number; rule: string };
/** A pattern as plain data, so the run's hook script (plain JavaScript) applies exactly these. */
export type PatternSpec = { rule: string; source: string; flags: string };

// A password slot that only shows the shape of a URL.
const PLACEHOLDER_PASSWORD = /^(?:password|passwd|pass|pw|pwd|secret|contrase.a|changeme|change-me|postgres|root|admin|user|test|example|x+|\*+|\.\.\.|<[^>]*>|\$\{[^}]*\}|\$[A-Z_]+|\{[^}]*\}|\[[^\]]*\]|%[A-Z_]+%|REDACTED|\(oculto\))$/i;

export const DELIVERY_PATTERNS: PatternSpec[] = [
  ...TOKENS.map((t) => ({ rule: t.rule, source: t.re.source, flags: "g" })),
  { rule: "private-key", source: PRIVATE_KEY.source, flags: "g" },
  // Plania's own agent and run tokens (src/auth/tokens.ts).
  { rule: "plania-token", source: "\\bpla_[A-Za-z0-9_-]{36,}", flags: "g" },
];
const CREDENTIAL_URL = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@'"`]+):([^\s@/'"`]+)@[^\s'"`]+/gi;

/** The pattern hits in one line (rules only). */
export function patternHits(text: string, patterns: PatternSpec[] = DELIVERY_PATTERNS): string[] {
  const out: string[] = [];
  for (const p of patterns) if (new RegExp(p.source, p.flags).test(text)) out.push(p.rule);
  for (const m of text.matchAll(CREDENTIAL_URL)) {
    let pw = m[2]!;
    try {
      pw = decodeURIComponent(pw);
    } catch {
      // keep it as written
    }
    if (!PLACEHOLDER_PASSWORD.test(pw)) out.push("credential-url");
  }
  return out;
}

// Names whose value is secret; public ones (shipped to the browser on purpose) are left out.
const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|API_?KEY|ACCESS_?KEY|AUTH|DSN|_KEY$|^KEY$|DATABASE_URL|_URI$|_URL$/i;
const PUBLIC_NAME = /^(?:NEXT_PUBLIC_|VITE_|PUBLIC_|EXPO_PUBLIC_|REACT_APP_|NUXT_PUBLIC_|GATSBY_)/;
const MIN_VALUE = 8;

/**
 * The secret values in these environments: a URL contributes its password only (its host and path are not secret),
 * anything else its whole value. Short values (under 8 characters) are left out: they would match ordinary code.
 */
export function knownSecrets(...envs: (NodeJS.ProcessEnv | Map<string, string> | Record<string, string>)[]): string[] {
  const out = new Set<string>();
  for (const e of envs) {
    const entries = e instanceof Map ? [...e.entries()] : Object.entries(e);
    for (const [k, raw] of entries) {
      const v = typeof raw === "string" ? raw.trim() : "";
      if (!v || !SECRET_NAME.test(k) || PUBLIC_NAME.test(k)) continue;
      let url: URL | null = null;
      try {
        url = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? new URL(v) : null;
      } catch {
        url = null;
      }
      if (url) {
        const pw = url.password ? decodeURIComponent(url.password) : "";
        if (pw.length >= 6 && !PLACEHOLDER_PASSWORD.test(pw)) out.add(pw);
        continue;
      }
      if (v.length >= MIN_VALUE && !/^(?:true|false|null|undefined|\d+)$/i.test(v)) out.add(v);
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/** Findings in a unified diff's added lines and added files. */
export function scanDelivery(diff: string, known: string[]): DeliveryFinding[] {
  const { lines, files } = addedLines(diff);
  const out: DeliveryFinding[] = [];
  for (const f of files) if (envFile(f)) out.push({ file: f, line: 0, rule: "env-file" });
  for (const l of lines) for (const rule of lineFindings(l, known)) out.push({ file: l.file, line: l.line, rule });
  const seen = new Set<string>();
  return out.filter((f) => {
    const k = `${f.file}:${f.line}:${f.rule}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// A fixture line marked as one (the gitleaks convention) skips the shape rules; a value Plania holds never does.
export const ALLOW_MARKER = /\b(?:gitleaks|plania-scan):allow\b/;
function lineFindings(l: AddedLine, known: string[]): string[] {
  const rules = ALLOW_MARKER.test(l.text) ? [] : patternHits(l.text);
  if (known.some((v) => l.text.includes(v))) rules.push("plania-known-secret");
  return rules;
}

// ---- for the run's hook: the known values as salted hashes, never the values

export type HashedSecrets = { salt: string; hashes: string[] };
export const secretHash = (salt: string, value: string): string => createHash("sha256").update(salt, "utf8").update(value, "utf8").digest("hex");
export function hashSecrets(known: string[], salt = randomBytes(16).toString("hex")): HashedSecrets {
  return { salt, hashes: [...new Set(known.map((v) => secretHash(salt, v)))].sort() };
}
/** The pieces of a line the hook hashes: runs of token characters, and each of them split at = : / @ too. */
export function secretCandidates(text: string): string[] {
  const out = new Set<string>();
  for (const run of text.split(/[^A-Za-z0-9_\-+/=.~%:@!#$^&*]+/)) {
    if (run.length < 6) continue;
    out.add(run);
    for (const part of run.split(/[=:/@]+/)) if (part.length >= 6) out.add(part);
  }
  return [...out];
}

// ---- the run's hook

export const DELIVERY_HOOK_SCRIPT = path.resolve(import.meta.dirname, "../../../scripts/secret-delivery-hook.mjs");
type Hook = { matcher: string; hooks: { type: "command"; command: string; timeout: number }[] };
/** Writes the hook's rules (patterns and hashed values, never a value) into the run's temp folder; the Bash hook. */
export function deliveryHook(tmp: string, base: string, known: string[]): Hook {
  const file = path.join(tmp, "secret-rules.json");
  const { salt, hashes } = hashSecrets(known);
  writeFileSync(file, JSON.stringify({ base, patterns: DELIVERY_PATTERNS, credentialUrl: CREDENTIAL_URL.source, placeholder: PLACEHOLDER_PASSWORD.source, allowMarker: ALLOW_MARKER.source, salt, hashes }), { mode: 0o600 });
  return { matcher: "Bash", hooks: [{ type: "command", command: `node ${JSON.stringify(DELIVERY_HOOK_SCRIPT)} ${JSON.stringify(file)}`, timeout: 60 }] };
}

// ---- PLA-I76-4: one scrubber for text that reaches the screen, a ticket or a log

export const HIDDEN = "(oculto)";
/**
 * The text with every known secret value, every token of a known shape, every private-key header and every real
 * password in a URL replaced by (oculto). Placeholders stay, so a docs line still reads as one.
 */
export function scrubText(text: string, known: string[] = []): string {
  let t = text;
  for (const v of [...known].sort((a, b) => b.length - a.length)) if (v && v.length >= 6) t = t.split(v).join(HIDDEN);
  for (const p of DELIVERY_PATTERNS) t = t.replace(new RegExp(p.source, p.flags), HIDDEN);
  t = t.replace(CREDENTIAL_URL, (all, user: string, pw: string) => {
    let plain = pw;
    try {
      plain = decodeURIComponent(pw);
    } catch {
      // as written
    }
    return PLACEHOLDER_PASSWORD.test(plain) ? all : all.replace(`${user}:${pw}@`, `${user}:${HIDDEN}@`);
  });
  // A secret passed as a flag (--token X, --authtoken=X) or an assignment (API_KEY=X, password: X).
  const NAME = "[A-Za-z0-9_-]*?(?:token|secret|password|passwd|api[_-]?key|access[_-]?key|private(?:[_-]?key)?|auth[_-]?key|authtoken|credential|session[_-]?secret)[A-Za-z0-9_-]*";
  // A value that reads as a secret: 8+ characters with letters and digits, not a placeholder, a variable or a call.
  const keepValue = (v: string) => v === HIDDEN || v.length < 8 || !/[0-9]/.test(v) || !/[A-Za-z]/.test(v) || PLACEHOLDER_PASSWORD.test(v) || /^\$/.test(v) || /^process\.env/.test(v) || /^-/.test(v) || /[()]/.test(v);
  t = t.replace(new RegExp(`(?<![A-Za-z0-9/_.-])(--?${NAME})(=|\\s+)(["']?)([^\\s"'\\\\]{6,})\\3`, "gi"), (all, n: string, sep: string, q: string, v: string) => (keepValue(v) ? all : `${n}${sep}${q}${HIDDEN}${q}`));
  t = t.replace(new RegExp(`\\b(${NAME})(\\s*[=:]\\s*)(["']?)([^\\s"'\\\\,;]{6,})\\3`, "gi"), (all, n: string, sep: string, q: string, v: string) => (keepValue(v) ? all : `${n}${sep}${q}${HIDDEN}${q}`));
  return t;
}
