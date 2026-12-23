// Plania Light: what Plomería and the limits page show about light-sync (ui/src/lib/plania-light.ts says it).
import type { Db } from "../db/client.js";
import type { LightStatusView } from "../../ui/src/lib/plania-light.js";
import { isLightConfig, lightConfig, lightSource } from "./sign.js";
import { readSync } from "./state.js";

/** Null when Light was never set up and never ran: the screens then say nothing about it. */
export async function lightStatus(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<LightStatusView | null> {
  const config = lightConfig(env);
  const s = await readSync(db);
  if (config === null && !s.last_attempt_at) return null;
  return {
    on: isLightConfig(config),
    source: lightSource(env),
    config_error: config && "error" in config ? config.error : null,
    config_code: config && "error" in config ? config.code : null,
    last_ok_at: s.last_ok_at,
    last_attempt_at: s.last_attempt_at,
    projects: s.projects,
    error: s.error,
    blocked: s.blocked.map((b) => b.field),
  };
}
