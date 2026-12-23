// PLA-I86-10 (fork PLA-I3-15) «Cuándo me pregunta»: the one definition of the kinds of work, the two levels, and how a stored level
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
//               as for always). It changes nothing asked before the build.
// PLA-I93-3: a third level, on_failure («Solo si falla»), let Plania land a change by itself on El mundo's proof. It is
// gone with El mundo: a stored on_failure reads as at_end, and set_project refuses it.

export const WORK_KINDS = ["screen", "behaviour", "internal", "research", "payments", "deleting_data", "sign_in", "releases"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** PLA-I3-15: never below «Siempre», from any path: the parser, set_project, the route and the landing check. */
export const FIXED_KINDS = ["payments", "deleting_data", "sign_in", "releases"] as const satisfies readonly WorkKind[];
export type FixedKind = (typeof FIXED_KINDS)[number];
export const isFixed = (k: string): k is FixedKind => (FIXED_KINDS as readonly string[]).includes(k);

export const ASK_LEVELS = ["always", "at_end"] as const;
export type AskLevel = (typeof ASK_LEVELS)[number];
/** How much is skipped: 0 asks the most. A lighter level has a larger weight. */
export const LEVEL_WEIGHT: Record<AskLevel, number> = { always: 0, at_end: 1 };

/**
 * PLA-I3-15: the offer of a lighter level comes after this many deliveries of one kind in a row that the owner accepted
 * on the screen without asking for changes, counted since that kind's last send-back or level switch. Ten, because
 * the lighter level skips his look: a kind he sends back one time in three would reach ten clean ones by luck under
 * 3% of the time (0.7^10), and at a few deliveries a day ten is still reachable in two or three weeks.
 */
export const OFFER_AFTER = 10;

export type AskingSettings = { levels?: Partial<Record<WorkKind, AskLevel>> };

type Parsed = { ok: true; settings: AskingSettings } | { ok: false; field: string; hint: string };

/** set_project's check of settings.asking. A fixed kind takes only always; an unknown kind or level is refused. */
export function parseAskingSettings(v: unknown): Parsed {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, field: "settings.asking", hint: "an object: {levels: {<kind>: always | at_end}}" };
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

/** The level stored for a kind (a valid level), else always. A stored on_failure (PLA-I93-3, gone) reads as at_end. */
export function storedLevel(settings: { asking?: AskingSettings } | null | undefined, kind: WorkKind): AskLevel {
  const v = String(settings?.asking?.levels?.[kind]);
  if (v === "on_failure") return "at_end";
  return (ASK_LEVELS as readonly string[]).includes(v) ? (v as AskLevel) : "always";
}

// Why a stored level does not hold: a fixed kind (or a change that counts as one), or a kind that is not sure, is always.
export type Ignored = "fixed_kind" | "unsure";
export type Effective = { level: AskLevel; stored: AskLevel; ignored: Ignored | null };

/**
 * The level that holds for a change of `kind`, given the fixed kinds it also counts as and whether its kind was sure.
 * stored is the lighter of what is stored for its kind and for its base kind (a screen change that also touches
 * sign-in is a sign_in change; the screen's level is what the owner set, and what gets ignored).
 */
export function effectiveLevel(settings: { asking?: AskingSettings } | null | undefined, c: { kind: WorkKind; base?: WorkKind; fixed: readonly FixedKind[]; unsure: string | null }): Effective {
  const own = storedLevel(settings, c.kind);
  const base = c.base ? storedLevel(settings, c.base) : own;
  const stored = LEVEL_WEIGHT[base] > LEVEL_WEIGHT[own] ? base : own;
  if (isFixed(c.kind) || c.fixed.length) return { level: "always", stored, ignored: stored === "always" ? null : "fixed_kind" };
  if (c.unsure) return { level: "always", stored, ignored: stored === "always" ? null : "unsure" };
  return { level: stored, stored, ignored: null };
}

/** The next lighter level the owner may be offered from `level`, or null. */
export function nextLighter(level: AskLevel): AskLevel | null {
  return level === "always" ? "at_end" : null;
}

/** PLA-I108-6: the kinds the owner may set a level for (the other four are fixed at «Siempre»). */
export const FREE_KINDS = WORK_KINDS.filter((k) => !isFixed(k));

/** PLA-I108-6: whether the owner put any kind of work at «Al final»: its steps are approved by the product owner. */
export const anyAtEnd = (settings: { asking?: AskingSettings } | null | undefined): boolean => FREE_KINDS.some((k) => storedLevel(settings, k) === "at_end");
