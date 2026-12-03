// PLA-I3-15 «Cuándo me pregunta»: the one definition of the kinds of work, the three levels, and how a stored level
// becomes the level that holds for a change. Pure: no store, no clock. docs/asking.md has the whole picture.
//
// Kinds of work: a short fixed list. Four of them are fixed at «Siempre» (FIXED_KINDS): payments, deleting data,
// sign-in and releases. src/asking/kinds.ts says which kind a change is.
//
// Levels (settings.asking.levels[kind], owner-only):
//   always      «Siempre» (the default, and what an unset kind means): the delivery flows exactly as before this step.
//               The project's existing switches (velocidad.revision por_modulo, auto_accept, auto_accept_invisible)
//               keep doing what they did; the level adds no way in and removes none.
//   at_end      «Al final»: the finished delivery reaches the owner and lands on his Aceptar (or an existing switch,
//               as for always). It is the step before on_failure; this step changes nothing asked before the build.
//   on_failure  «Solo si falla»: Plania's server lands the delivery itself when the proof holds (src/asking/landing-check.ts);
//               a delivery whose proof does not hold reaches the owner as always. Only offered, and only in force,
//               with the world on (settings.world.on); without it the level behaves as at_end.

export const WORK_KINDS = ["screen", "behaviour", "internal", "research", "payments", "deleting_data", "sign_in", "releases"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** PLA-I3-15: never below «Siempre», from any path: the parser, set_project, the route and the landing check. */
export const FIXED_KINDS = ["payments", "deleting_data", "sign_in", "releases"] as const satisfies readonly WorkKind[];
export type FixedKind = (typeof FIXED_KINDS)[number];
export const isFixed = (k: string): k is FixedKind => (FIXED_KINDS as readonly string[]).includes(k);

export const ASK_LEVELS = ["always", "at_end", "on_failure"] as const;
export type AskLevel = (typeof ASK_LEVELS)[number];
/** How much is skipped: 0 asks the most. A lighter level has a larger weight. */
export const LEVEL_WEIGHT: Record<AskLevel, number> = { always: 0, at_end: 1, on_failure: 2 };

/**
 * PLA-I3-15: the offer of a lighter level comes after this many deliveries of one kind in a row that the owner accepted
 * on the screen without asking for changes, counted since that kind's last send-back or level switch. Ten, because
 * the lighter level skips his look: a kind he sends back one time in three would reach ten clean ones by luck under
 * 3% of the time (0.7^10), and at a few deliveries a day ten is still reachable in two or three weeks.
 */
export const OFFER_AFTER = 10;

/**
 * PLA-I3-15: under «Solo si falla», the share of changes landed by Plania that still reach the owner one by one; the
 * rest go to the day's reel. One in five keeps him looking at real changes every day or two without asking for
 * each one. The server draws it with an injectable random source (src/asking/land.ts).
 */
export const SAMPLE_RATE = 0.2;

export type AskingSettings = { levels?: Partial<Record<WorkKind, AskLevel>> };

type Parsed = { ok: true; settings: AskingSettings } | { ok: false; field: string; hint: string };

/** set_project's check of settings.asking. A fixed kind takes only always; an unknown kind or level is refused. */
export function parseAskingSettings(v: unknown): Parsed {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, field: "settings.asking", hint: "an object: {levels: {<kind>: always | at_end | on_failure}}" };
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== "levels") return { ok: false, field: `settings.asking.${k}`, hint: "levels" };
  if (o.levels === undefined) return { ok: true, settings: {} };
  if (typeof o.levels !== "object" || o.levels === null || Array.isArray(o.levels)) return { ok: false, field: "settings.asking.levels", hint: `an object keyed by kind: ${WORK_KINDS.join(", ")}` };
  const levels: Partial<Record<WorkKind, AskLevel>> = {};
  for (const [k, lv] of Object.entries(o.levels as Record<string, unknown>)) {
    if (!(WORK_KINDS as readonly string[]).includes(k)) return { ok: false, field: `settings.asking.levels.${k}`, hint: `a kind of work: ${WORK_KINDS.join(", ")}` };
    if (!(ASK_LEVELS as readonly string[]).includes(String(lv))) return { ok: false, field: `settings.asking.levels.${k}`, hint: ASK_LEVELS.join(", ") };
    if (isFixed(k) && lv !== "always") return { ok: false, field: `settings.asking.levels.${k}`, hint: `${k} is fixed at always: payments, deleting data, sign-in and releases always ask` };
    levels[k as WorkKind] = lv as AskLevel;
  }
  return { ok: true, settings: { levels } };
}

/** The level stored for a kind, as stored (a valid level), else always. It may be one the landing check ignores. */
export function storedLevel(settings: { asking?: AskingSettings } | null | undefined, kind: WorkKind): AskLevel {
  const v = settings?.asking?.levels?.[kind];
  return (ASK_LEVELS as readonly string[]).includes(String(v)) ? (v as AskLevel) : "always";
}

// Why a stored level does not hold: a fixed kind (or a change that counts as one) is always; on_failure without the
// world is at_end.
export type Ignored = "fixed_kind" | "unsure" | "world_off";
export type Effective = { level: AskLevel; stored: AskLevel; ignored: Ignored | null };

/**
 * The level that holds for a change of `kind`, given the fixed kinds it also counts as and whether its kind was sure.
 * stored is the lighter of what is stored for its kind and for its base kind (a screen change that also touches
 * sign-in is a sign_in change; the screen's level is what the owner set, and what gets ignored).
 */
export function effectiveLevel(settings: { asking?: AskingSettings; world?: { on?: boolean } } | null | undefined, c: { kind: WorkKind; base?: WorkKind; fixed: readonly FixedKind[]; unsure: string | null }): Effective {
  const own = storedLevel(settings, c.kind);
  const base = c.base ? storedLevel(settings, c.base) : own;
  const stored = LEVEL_WEIGHT[base] > LEVEL_WEIGHT[own] ? base : own;
  if (isFixed(c.kind) || c.fixed.length) return { level: "always", stored, ignored: stored === "always" ? null : "fixed_kind" };
  if (c.unsure) return { level: "always", stored, ignored: stored === "always" ? null : "unsure" };
  if (stored === "on_failure" && settings?.world?.on !== true) return { level: "at_end", stored, ignored: "world_off" };
  return { level: stored, stored, ignored: null };
}

/** The next lighter level the owner may be offered from `level`, or null. on_failure only with the world on. */
export function nextLighter(level: AskLevel, worldOn: boolean): AskLevel | null {
  if (level === "always") return "at_end";
  if (level === "at_end") return worldOn ? "on_failure" : null;
  return null;
}
