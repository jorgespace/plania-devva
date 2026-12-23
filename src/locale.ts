// PLA-I2-3: the one place the server reads its time zone and locale from. Nothing here names a place.
//   time zone   PLANIA_TZ, which first start fills from the zone the owner's browser sent (src/install-state.ts
//               copies install_state.time_zone into it at load); the machine's own zone when neither is set
//               (PLA-I108-7: it was UTC, so a Mac at UTC-6 showed 05:44 at 23:44), and UTC only when the
//               machine cannot say.
//   locale      PLANIA_LOCALE, else the install's language's own (PLA-I2-10, src/language.ts): es-MX ("." for
//               decimals) for Spanish, en-US for English.
// The screen has its twin in ui/src/lib/locale.ts.
import { installLanguage } from "./language.js";
import { FALLBACK_LOCALES } from "../ui/src/lib/locale.js";

export const FALLBACK_TZ = "UTC";
export const FALLBACK_LOCALE = FALLBACK_LOCALES.es;

/** PLA-I108-7: the zone this machine's clock is set to (its system setting, or TZ), else UTC. */
export const machineTz = (): string => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || FALLBACK_TZ;
  } catch {
    return FALLBACK_TZ;
  }
};

/** The zone days and hours are counted in: PLANIA_TZ when set, else the machine's own (PLA-I108-7). */
export const screenTz = (env: NodeJS.ProcessEnv = process.env, machine: () => string = machineTz): string => env.PLANIA_TZ?.trim() || machine();

/** The locale numbers and dates are written in. */
export const screenLocale = (env: NodeJS.ProcessEnv = process.env): string => env.PLANIA_LOCALE?.trim() || FALLBACK_LOCALES[installLanguage(env)];
