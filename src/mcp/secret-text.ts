// PLA-I76-5: an agent's words never carry a secret. Every MCP write (notes, comments, results, thread posts, scopes,
// docs, finish) reaches the screen, the event log and every agent that reads the ticket; a run that quoted its
// environment or an env file would publish the value to all of them. A write whose text holds a token of a known
// shape, a private key, a real password in a URL or one of Plania's own secret values is refused with SECRET_IN_TEXT,
// naming the field and never the value. The owner's screen is not checked: it is the owner's own text.
import { knownSecrets, patternHits } from "../lib/scan/delivery.js";
import { ToolError } from "./errors.js";

const SKIP = new Set(["actor", "request_id", "verbose"]);
const MAX_DEPTH = 8;

/** The first field whose text holds a secret, as a path (scope, result.cite, ops.2.text), with the rule; or null. */
export function secretField(input: unknown, known: string[] = knownSecrets(process.env)): { field: string; rule: string } | null {
  const walk = (v: unknown, at: string, depth: number): { field: string; rule: string } | null => {
    if (depth > MAX_DEPTH) return null;
    if (typeof v === "string") {
      const rule = patternHits(v)[0] ?? (known.some((k) => v.includes(k)) ? "plania-known-secret" : null);
      return rule ? { field: at, rule } : null;
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const hit = walk(v[i], at ? `${at}.${i}` : String(i), depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (depth === 0 && SKIP.has(k)) continue;
        const hit = walk(x, at ? `${at}.${k}` : k, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(input, "", 0);
}

// PLA-298: extra: other values to refuse too (every project's app keys, src/mcp/app-secrets.ts).
export function refuseSecretText(input: unknown, extra: string[] = []): void {
  const hit = secretField(input, extra.length ? [...knownSecrets(process.env), ...extra] : knownSecrets(process.env));
  if (hit) {
    throw new ToolError("SECRET_IN_TEXT", {
      field: hit.field,
      rule: hit.rule,
      hint: "Write what happened without the value: name the variable (e.g. GITHUB_TOKEN is set) instead of quoting it. Never copy a token, a key, a password or an env file's line into Plania.",
    });
  }
}
