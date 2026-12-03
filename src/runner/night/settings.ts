// PLA-I3-14 (El turno de noche): the owner's setting for night work, settings.night (docs/night-shift.md). Owner-only
// (src/mcp/settings-registry.ts). Unset, or share_pct 0, means no night work: nothing changes for a project that never
// set it.
//   share_pct    the share of the plan's seven-day window that night missions of this project may use, 0..100.
//   from_hour    when the night starts, an hour 0..23 on the server's clock (screenTz). Default 23.
//   to_hour      when the night ends, 0..23. Default 7. from_hour == to_hour is a night of no hours.
//   attempts     a mission's budget of attempts (one worker run and one verifier run each), 1..10. Default 3.
//   plan_tokens  a mission's budget of plan used (input + output tokens of its runs), 10 000..50 000 000. Default 2 000 000.
import { screenTz } from "../../locale.js";

export type NightSettings = { share_pct?: number; from_hour?: number; to_hour?: number; attempts?: number; plan_tokens?: number };

export const NIGHT_DEFAULTS = { share_pct: 0, from_hour: 23, to_hour: 7, attempts: 3, plan_tokens: 2_000_000 } as const;
const BOUNDS: Record<keyof NightSettings, [number, number]> = {
  share_pct: [0, 100],
  from_hour: [0, 23],
  to_hour: [0, 23],
  attempts: [1, 10],
  plan_tokens: [10_000, 50_000_000],
};

type Parsed = { ok: true; settings: NightSettings | null } | { ok: false; field: string; hint: string };

/** settings.night as set_project takes it: null clears it; each field a whole number within its bounds. */
export function parseNightSettings(v: unknown): Parsed {
  if (v === null) return { ok: true, settings: null };
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, field: "settings.night", hint: "an object: {share_pct, from_hour, to_hour, attempts, plan_tokens}" };
  const out: NightSettings = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const bounds = BOUNDS[k as keyof NightSettings];
    if (!bounds) return { ok: false, field: `settings.night.${k}`, hint: `unknown field; allowed: ${Object.keys(BOUNDS).join(", ")}` };
    if (typeof x !== "number" || !Number.isInteger(x) || x < bounds[0] || x > bounds[1]) return { ok: false, field: `settings.night.${k}`, hint: `a whole number from ${bounds[0]} to ${bounds[1]}` };
    out[k as keyof NightSettings] = x;
  }
  return { ok: true, settings: out };
}

/** The setting with its defaults filled in. */
export function nightOf(settings: { night?: NightSettings | null } | null | undefined): Required<NightSettings> {
  const n = settings?.night ?? {};
  return {
    share_pct: n.share_pct ?? NIGHT_DEFAULTS.share_pct,
    from_hour: n.from_hour ?? NIGHT_DEFAULTS.from_hour,
    to_hour: n.to_hour ?? NIGHT_DEFAULTS.to_hour,
    attempts: n.attempts ?? NIGHT_DEFAULTS.attempts,
    plan_tokens: n.plan_tokens ?? NIGHT_DEFAULTS.plan_tokens,
  };
}

/** Night work is on for a project: the owner gave it a share above zero. */
export const nightOn = (settings: { night?: NightSettings | null } | null | undefined): boolean => nightOf(settings).share_pct > 0;

/** The hour (0..23) an instant has on the server's clock. */
export function hourAt(now: Date, tz = screenTz()): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit" }).formatToParts(now).find((p) => p.type === "hour")?.value;
  return Number(h ?? 0) % 24;
}

/** Whether `now` falls in the project's night hours. A night that crosses midnight (23 → 7) wraps. */
export function isNight(settings: { night?: NightSettings | null } | null | undefined, now: Date, tz = screenTz()): boolean {
  const n = nightOf(settings);
  if (n.from_hour === n.to_hour) return false;
  const h = hourAt(now, tz);
  return n.from_hour < n.to_hour ? h >= n.from_hour && h < n.to_hour : h >= n.from_hour || h < n.to_hour;
}
