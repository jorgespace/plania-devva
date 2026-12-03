// PLA-I3-8 (El mundo): the per-project setting, settings.world. Owner-only as a whole (src/mcp/settings-registry.ts):
// an agent's set_project gets INVALID_FILTER for it, so no agent turns real data on or the world off.
//
//   on         false (default, or the key unset): the project flows exactly as before. true: behaviours approved by the
//              owner hold a ticket's workers until a verifier has written hidden scenarios for them, and a ticket with
//              approved behaviours reaches In review only on proven scenarios (docs/world.md).
//   real_data  false (default): the data copy is an empty database migrated to the change and filled from the template
//              with invented people. true: a copy of the app's own local database instead (real personal data).
//   people     how many invented people the template is filled with (1..200, default 12).
//   seed       the seed of the invented people; default the ticket's key, so each change always gets the same people.
//   template   the data template (src/world/template.ts), up to 20 000 characters.

export type WorldSettings = { on?: boolean; real_data?: boolean; people?: number; seed?: string; template?: string };

export const WORLD_PEOPLE_DEFAULT = 12;
export const WORLD_PEOPLE_MAX = 200;
export const WORLD_TEMPLATE_MAX = 20_000;

type Parsed = { ok: true; settings: WorldSettings } | { ok: false; field: string; hint: string };

/** set_project's check of settings.world. */
export function parseWorldSettings(v: unknown): Parsed {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, field: "settings.world", hint: "an object: {on, real_data, people, seed, template}" };
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!["on", "real_data", "people", "seed", "template"].includes(k)) return { ok: false, field: `settings.world.${k}`, hint: "on, real_data, people, seed or template" };
  const out: WorldSettings = {};
  for (const k of ["on", "real_data"] as const) {
    if (o[k] === undefined) continue;
    if (typeof o[k] !== "boolean") return { ok: false, field: `settings.world.${k}`, hint: "true or false" };
    out[k] = o[k] as boolean;
  }
  if (o.people !== undefined) {
    if (!Number.isInteger(o.people) || (o.people as number) < 1 || (o.people as number) > WORLD_PEOPLE_MAX) return { ok: false, field: "settings.world.people", hint: `a whole number from 1 to ${WORLD_PEOPLE_MAX}` };
    out.people = o.people as number;
  }
  if (o.seed !== undefined) {
    if (typeof o.seed !== "string" || !o.seed.trim() || o.seed.length > 100) return { ok: false, field: "settings.world.seed", hint: "a short text, up to 100 characters" };
    out.seed = o.seed;
  }
  if (o.template !== undefined) {
    if (typeof o.template !== "string" || o.template.length > WORLD_TEMPLATE_MAX) return { ok: false, field: "settings.world.template", hint: `the template's text, up to ${WORLD_TEMPLATE_MAX} characters` };
    out.template = o.template;
  }
  return { ok: true, settings: out };
}

/** Whether the project runs with the world on. Anything but on: true is off. */
export const worldOn = (settings: { world?: WorldSettings } | null | undefined): boolean => settings?.world?.on === true;

/** Whether the data copy may hold the app's real data: only when the owner turned it on. */
export const realDataOn = (settings: { world?: WorldSettings } | null | undefined): boolean => settings?.world?.real_data === true;
