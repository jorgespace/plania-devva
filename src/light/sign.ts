// Plania Light: how a sync is signed. Light's POST /api/sync checks x-plania-timestamp (13-digit milliseconds, within
// 5 minutes, newer than the last one it accepted) and x-plania-signature, the hex HMAC-SHA256 of
// `${timestamp}.${rawBody}` with the Light secret (PLANIA_LIGHT_SECRET, or the one saved on the screen). The secret is
// Light's own: never another of Plania's.
import { createHmac } from "node:crypto";
import { storedBriefToken, storedLight, storedRunnerToken } from "../install-state.js";
import type { LightConfigError } from "../../ui/src/lib/plania-light.js";

const TIMESTAMP_HEADER = "x-plania-timestamp";
const SIGNATURE_HEADER = "x-plania-signature";

export function signBody(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest("hex");
}

/** The headers of one signed POST. The timestamp is this process's clock: Light compares it with its own. */
export function signedHeaders(secret: string, rawBody: string, at: Date): Record<string, string> {
  const timestamp = String(at.getTime()).padStart(13, "0");
  return {
    "content-type": "application/json",
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: signBody(secret, timestamp, rawBody),
  };
}

export type LightConfig = { url: string; secret: string };

/** Where the settings come from: .env (either variable set), the screen (install_state, migration 0109), or nowhere. */
export type LightSource = "env" | "screen";
export type LightStored = { url: string; secret: string };

/** Why a setting does not work, as a code the screen says in words (ui/src/lib/plania-light.ts). */
export type { LightConfigError };

/** .env wins as a whole: either variable set there means the screen's values are not read. */
export function lightSource(env: NodeJS.ProcessEnv = process.env, stored: LightStored = storedLight()): LightSource | null {
  if (env.PLANIA_LIGHT_URL?.trim() || env.PLANIA_LIGHT_SECRET?.trim()) return "env";
  if (stored.url || stored.secret) return "screen";
  return null;
}

// Plania's own secrets, by the name the reuse message gives: a Light secret must be none of them.
const OWN_SECRETS = ["SESSION_SECRET", "MCP_BEARER_TOKEN", "MCP_READ_TOKEN", "PLANIA_CI_TOKEN", "PLANIA_RUNNER_TOKEN", "PLANIA_BRIEF_TOKEN", "GITHUB_TOKEN", "VERCEL_TOKEN", "PLANIA_VAPID_PRIVATE"];

/**
 * Checks one address and secret (from .env or from the screen) the same way: the URL must be https (http only for a
 * localhost Light under development); the secret at least 32 characters, and not one Plania uses for anything else
 * (its .env secrets and the tokens first start made).
 */
export function checkLight(url: string, secret: string, env: NodeJS.ProcessEnv = process.env): LightConfig | { error: string; code: LightConfigError } {
  url = url.trim();
  secret = secret.trim();
  if (!url || !secret) return { error: "the Light URL and the Light secret are both needed", code: "HALF" };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: "the Light URL is not a URL", code: "NOT_URL" };
  }
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname);
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) return { error: "the Light URL must be https", code: "NOT_HTTPS" };
  if (secret.length < 32) return { error: "the Light secret must be at least 32 characters", code: "SHORT_SECRET" };
  const reused = OWN_SECRETS.find((k) => env[k]?.trim() === secret) ?? (storedRunnerToken(env) === secret ? "the runner token" : storedBriefToken(env) === secret ? "the brief token" : undefined);
  if (reused) return { error: `the Light secret is the same value as ${reused}: give Light a secret of its own`, code: "REUSED_SECRET" };
  return { url: url.replace(/\/+$/, ""), secret };
}

/**
 * The settings light-sync runs with, or null (off): PLANIA_LIGHT_URL and PLANIA_LIGHT_SECRET when either is set in
 * .env, else the address and secret saved on the screen.
 */
export function lightConfig(env: NodeJS.ProcessEnv = process.env, stored: LightStored = storedLight()): LightConfig | { error: string; code: LightConfigError } | null {
  const source = lightSource(env, stored);
  if (!source) return null;
  const out = source === "env" ? checkLight(env.PLANIA_LIGHT_URL ?? "", env.PLANIA_LIGHT_SECRET ?? "", env) : checkLight(stored.url, stored.secret, env);
  return "error" in out && source === "env" ? { ...out, error: out.error.replace(/the Light URL/g, "PLANIA_LIGHT_URL").replace(/the Light secret/g, "PLANIA_LIGHT_SECRET") } : out;
}

export const isLightConfig = (c: ReturnType<typeof lightConfig>): c is LightConfig => !!c && !("error" in c);
