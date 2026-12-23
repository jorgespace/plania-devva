// Plania Light set up from the screen: the Plania Light page (⋯ menu) saves the address of the owner's own Light and
// the secret both sides sign with, so connecting a Light takes no .env edit and no restart.
//   - Stored in install_state beside the tokens first start makes; read through src/install-state.ts.
//   - .env wins as a whole (src/light/sign.ts lightSource): with PLANIA_LIGHT_URL or PLANIA_LIGHT_SECRET set there,
//     the page shows the settings and changes nothing.
//   - Only a browser on this machine may change them (fromLoopback, like first start): a session reached through
//     tailscale serve, or a stolen cookie on the phone, cannot point the plan at someone else's Light.
//   - The secret is written once and never read back to the screen; the page only says whether one is saved.
//   - Saving checks the pair the way light-sync does (checkLight), forgets the old Light's sync state, and starts the
//     job again on the new settings (reloadLightSync); the job's first send goes out at once.
import type { Db } from "../db/client.js";
import { loadInstallState, storedLight } from "../install-state.js";
import { lightPromisedIn, lightSyncHosted, reloadLightSync, syncLight, type LightFetch } from "../jobs/light-sync.js";
import { storeOf } from "../store/port.js";
import type { LightSettingsView, LightTestResult } from "../../ui/src/lib/plania-light.js";
import { checkLight, isLightConfig, lightConfig, lightSource, type LightConfigError } from "./sign.js";
import { EMPTY_SYNC, writeSync } from "./state.js";
import { lightStatus } from "./status.js";

export type LightSettingsRefusal = { error: "LIGHT_SET_IN_ENV" | "NOT_LOOPBACK"; status: 403 | 409 } | { error: "LIGHT_SETTINGS_INVALID"; code: LightConfigError; status: 400 };

export type LightSettingsDeps = { env?: NodeJS.ProcessEnv; loopback: boolean; reload?: () => boolean; hosted?: () => boolean };

/** What the page shows: where the settings come from, the address, whether a secret is saved, and the status line. */
export async function lightSettingsView(db: Db, deps: LightSettingsDeps): Promise<LightSettingsView> {
  const env = deps.env ?? process.env;
  const source = lightSource(env);
  const url = source === "env" ? env.PLANIA_LIGHT_URL?.trim() || null : storedLight().url || null;
  const secretSet = source === "env" ? !!env.PLANIA_LIGHT_SECRET?.trim() : !!storedLight().secret;
  return {
    source,
    url,
    secret_set: secretSet,
    can_change: source !== "env" && deps.loopback,
    why_not: source === "env" ? "ENV" : deps.loopback ? null : "NOT_LOOPBACK",
    hosted: (deps.hosted ?? lightSyncHosted)(),
    status: await lightStatus(db, env),
  };
}

function refuse(deps: LightSettingsDeps): LightSettingsRefusal | null {
  if (lightSource(deps.env ?? process.env) === "env") return { error: "LIGHT_SET_IN_ENV", status: 409 };
  if (!deps.loopback) return { error: "NOT_LOOPBACK", status: 403 };
  return null;
}

async function store(db: Db, url: string | null, secret: string | null): Promise<void> {
  // Install settings, not the plan: no task, no event (like first start's row).
  await storeOf(db).write("", {}, async (uow) => {
    const next = { lightUrl: url, lightSecret: secret, updatedAt: uow.now };
    if (await uow.get("installState", { id: 1 })) await uow.update("installState", { id: 1 }, next);
    else await uow.insert("installState", { id: 1, ...next });
  });
}

/**
 * Saves a Light address and secret. An empty secret keeps the one already saved (changing only the address). The
 * pair is checked first; the old Light's sync state is forgotten and the job starts again on the new settings.
 */
export async function saveLightSettings(db: Db, input: { url: string; secret?: string }, deps: LightSettingsDeps): Promise<LightSettingsView | LightSettingsRefusal> {
  const no = refuse(deps);
  if (no) return no;
  const env = deps.env ?? process.env;
  const secret = input.secret?.trim() || storedLight().secret;
  const checked = checkLight(input.url, secret, env);
  if (!isLightConfig(checked)) return { error: "LIGHT_SETTINGS_INVALID", code: checked.code, status: 400 };
  await store(db, checked.url, checked.secret);
  await loadInstallState(db, env);
  await writeSync(db, { ...EMPTY_SYNC });
  (deps.reload ?? reloadLightSync)();
  return lightSettingsView(db, deps);
}

/** Disconnects: the address and secret are removed, the job stops, and the screens stop talking about Light. */
export async function clearLightSettings(db: Db, deps: LightSettingsDeps): Promise<LightSettingsView | LightSettingsRefusal> {
  const no = refuse(deps);
  if (no) return no;
  await store(db, null, null);
  await loadInstallState(db, deps.env ?? process.env);
  await writeSync(db, { ...EMPTY_SYNC });
  (deps.reload ?? reloadLightSync)();
  return lightSettingsView(db, deps);
}

/**
 * «Probar conexión»: one send now, with the settings in force, and what came of it in a word the page says plainly.
 * Any session may ask (it changes nothing but the sync state the job writes anyway).
 */
export async function testLight(db: Db, deps: { env?: NodeJS.ProcessEnv; fetch?: LightFetch; now?: () => Date } = {}): Promise<LightTestResult> {
  const env = deps.env ?? process.env;
  const config = lightConfig(env);
  if (!config) return { result: "OFF" };
  if (!isLightConfig(config)) return { result: "BAD_SETTINGS", code: config.code };
  // PLA-366: the same next_beat_by the job promised, so this send does not move Light's warning (none: the longest gap).
  const out = await syncLight(db, { config, fetch: deps.fetch ?? ((url, init) => fetch(url, init)), env, now: deps.now }, { gapMs: lightPromisedIn() ?? undefined });
  if (out.sent) return { result: "OK", projects: out.projects };
  if (out.reason === "unreachable") return { result: "UNREACHABLE" };
  if (out.reason === "blocked") return { result: "BLOCKED" };
  if (out.reason === "contract") return { result: "CONTRACT" };
  if (out.status === 401 || out.status === 403) return { result: "SIGNATURE" };
  if (out.status === 409) return { result: "VERSION" };
  if (out.status === 429) return { result: "TOO_OFTEN" };
  // A page that is not a Light: no /api/sync there, or an answer that is not a sync answer.
  if (out.status === 404 || out.status === 405 || out.status === 200) return { result: "NOT_LIGHT" };
  return { result: "REFUSED", status: out.status };
}
