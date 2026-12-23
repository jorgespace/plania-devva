// Plania Light: the words that may leave the machine. Every title and line in a snapshot goes through cleanText
// (the secret scanner's shapes, the values Plania holds, URLs that are not github.com), and the whole snapshot goes
// through finalCheck before it is sent: one finding there and nothing is sent (fail-closed, src/jobs/light-sync.ts).
import { HIDDEN, knownSecrets, patternHits, scrubText } from "../lib/scan/delivery.js";
import { scanLine } from "../lib/scan/patterns.js";
import { storedBriefToken, storedLight, storedRunnerToken } from "../install-state.js";

/** The marker that replaces anything cut out of a line. */
export const CUT = "…";

// Any URL (a scheme and a host, or a bare www. host). Only https://github.com/... survives cleaning.
const URL_RE = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>\x22\x27\x60)\]}]+/gi;
const GITHUB_URL = /^https:\/\/github\.com(?:[/?#]|$)/i;
// The scanner's digit run (src/lib/scan/patterns.ts), to cut a card or CLABE as written.
const DIGIT_RUN = /(?<![\dA-Za-z])\d(?:[ -]?\d){12,18}(?![\dA-Za-z])/g;

/**
 * The secret values Plania holds, longest first: its own environment, and the ones it keeps in install_state (the
 * Light secret saved on the screen, the runner and brief tokens first start made).
 */
export const plainKnownSecrets = (env: NodeJS.ProcessEnv = process.env): string[] => {
  const held: Record<string, string> = { PLANIA_LIGHT_SECRET: storedLight().secret, PLANIA_RUNNER_TOKEN: storedRunnerToken(env), PLANIA_BRIEF_TOKEN: storedBriefToken(env) };
  return knownSecrets(env, held);
};

/**
 * One title or line, safe to send: known secret values, token shapes, private keys and passwords in URLs become
 * (oculto) (scrubText); anything else the diff scanner names (cards, CLABE, CURP, RFC, emails, wallets, balances)
 * is cut; URLs that are not github.com are cut; whitespace collapses to single spaces; the result is cut to `max`.
 */
export function cleanText(text: string, max: number, known: string[] = []): string {
  let t = scrubText(String(text ?? ""), known);
  t = t.replace(URL_RE, (u) => (GITHUB_URL.test(u) ? u : CUT));
  const found = scanLine(t);
  for (const f of found) t = t.split(f.value).join(CUT);
  // A card or CLABE is found with its spaces and dashes taken out: cut the run as it was written.
  const digits = new Set(found.filter((f) => f.kind === "card" || f.kind === "clabe").map((f) => f.value));
  if (digits.size) t = t.replace(DIGIT_RUN, (m) => (digits.has(m.replace(/[ -]/g, "")) ? CUT : m));
  // Hidden values read as a cut on Light: «(oculto)» is the word Plania uses for the same thing.
  t = t.split(HIDDEN).join(CUT);
  t = t.replace(/\s+/g, " ").trim();
  return cut(t, max);
}

/**
 * PLA-I122: a longer text, safe to send with its paragraphs kept. Secrets are cut in the whole text first (a private
 * key spans lines), then each line goes through cleanText; blank lines collapse to one. When the lines read as one still
 * hold something (a card number broken over two), the text goes as that one clean line.
 */
export function cleanBlock(text: string, max: number, known: string[] = []): string {
  const whole = scrubText(String(text ?? ""), known);
  const lines = whole.split(/\r?\n/).map((l) => cleanText(l, Math.max(max, 1), known));
  const flat = lines.filter(Boolean).join(" ");
  const clean = cleanText(flat, Math.max(flat.length, 1), known);
  if (clean !== flat) return cut(clean, max);
  return cut(lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), max);
}

/** At most `max` UTF-16 units (what the contract's max counts), a cut line ending in «…», never half an emoji. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = Math.max(0, max - CUT.length);
  // A high surrogate at the end would leave half a character.
  if (end > 0 && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1;
  return `${text.slice(0, end).trimEnd()}${CUT}`;
}

/** A URL kept only when it is https://github.com/...; null otherwise. */
export const githubUrlOrNull = (url: string | null | undefined): string | null => (url && GITHUB_URL.test(url) && !/\s/.test(url) ? url : null);

export type LeakFinding = { field: string; rule: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The fail-closed check: every string in the payload, by its path (projects[2].data.ideas[0].title), through the
 * scanner's full set, the delivery patterns and the values Plania holds. Only the rule and the field come back,
 * never the value. Ids and timestamps the contract already pins to a UUID or an ISO date are not text and skip the
 * digit rules (a UUID can hold 13 digits in a row).
 */
export function finalCheck(payload: unknown, known: string[] = []): LeakFinding[] {
  const out: LeakFinding[] = [];
  const walk = (v: unknown, at: string) => {
    if (typeof v === "string") {
      if (known.some((k) => k && v.includes(k))) out.push({ field: at, rule: "plania-known-secret" });
      if (UUID.test(v) || ISO.test(v)) return;
      const rules = new Set([...scanLine(v).map((f) => f.rule), ...patternHits(v)]);
      for (const u of v.match(URL_RE) ?? []) if (!GITHUB_URL.test(u)) rules.add("url-not-github");
      for (const rule of rules) out.push({ field: at, rule });
      return;
    }
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, at ? `${at}.${k}` : k);
  };
  walk(payload, "");
  return out;
}
