// PLA-298: the secret values of every project's app env file (the one Llaves reads), so an agent's words are checked
// against them too, not only against Plania's own (PLA-I76-5). Once Llaves can hand a key to a build, the build's agent
// may see it; this keeps it out of every note, comment, result and post. Values stay in this process: never logged,
// never returned. Read at most every 30 s, and again right after the owner saves a key.
import type { Db } from "../db/client.js";
import { readerOf } from "../store/port.js";
import { knownSecrets } from "../lib/scan/delivery.js";
import { appEnvOf } from "../maquinas/machines.js";

const TTL_MS = 30_000;
let cache: { at: number; values: Promise<string[]> } | null = null;

async function load(db: Db): Promise<string[]> {
  const out = new Set<string>();
  for (const p of await readerOf(db).find("projects")) {
    try {
      for (const v of knownSecrets(appEnvOf(p).env.values)) out.add(v);
    } catch {
      // no app folder on this machine: nothing to add
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/** Every project's app secret values, longest first. A failed read counts as none, never as a refusal. */
export function appSecrets(db: Db, now = Date.now()): Promise<string[]> {
  if (!cache || now - cache.at > TTL_MS) {
    const values = load(db).catch(() => [] as string[]);
    cache = { at: now, values };
  }
  return cache.values;
}

/** After a key is saved: the next check reads the files again. */
export function forgetAppSecrets(): void {
  cache = null;
}
