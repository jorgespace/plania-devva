// PLA-I86-10 (fork PLA-I3-15): the owner's data for «Cuándo me pregunta» (src/api/asking.ts serves it, cookie only),
// and his one write: the switch of a kind's level. The words are in ui/src/lib/cuando-pregunta.ts.
import type { Db } from "../db/client.js";
import { findProject } from "../mcp/queries.js";
import { setProject } from "../mcp/project.js";
import type { Ctx } from "../mcp/tx.js";
import { ASK_LEVELS, FIXED_KINDS, OFFER_AFTER, WORK_KINDS, isFixed, storedLevel, type AskLevel, type WorkKind } from "./levels.js";
import { offersOf } from "./offers.js";
import { priceOf, type KindPrice } from "./price.js";

export type KindRead = {
  kind: WorkKind;
  fixed: boolean;
  level: AskLevel; // what holds for a sure change of this kind
  stored: AskLevel; // what is stored; differs from level when it is ignored
  ignored: "fixed_kind" | null;
  // The levels the owner may switch to now: a fixed kind none.
  choices: AskLevel[];
  streak: number;
  needed: number;
  offer: AskLevel | null;
  price: KindPrice;
};
export type AskingRead = { project: string; version: number; offer_after: number; fixed: readonly string[]; kinds: KindRead[]; unknown_runs: number };

export async function askingRead(db: Db, slug: string): Promise<AskingRead> {
  const p = await findProject(db, slug);
  const [offers, price] = await Promise.all([offersOf(db, p), priceOf(db, p)]);
  const kinds = WORK_KINDS.map((kind): KindRead => {
    const stored = storedLevel(p.settings, kind);
    const fixed = isFixed(kind);
    const level: AskLevel = fixed ? "always" : stored;
    const o = offers.find((x) => x.kind === kind)!;
    return {
      kind,
      fixed,
      level,
      stored,
      ignored: fixed && stored !== "always" ? "fixed_kind" : null,
      choices: fixed ? [] : [...ASK_LEVELS],
      streak: o.streak,
      needed: o.needed,
      offer: o.offer,
      price: price.kinds.find((x) => x.kind === kind)!,
    };
  });
  return { project: p.slug, version: p.version, offer_after: OFFER_AFTER, fixed: FIXED_KINDS, kinds, unknown_runs: price.unknown_runs };
}

export type SwitchRefusal = { error: "UNKNOWN_KIND" | "INVALID_LEVEL" | "FIXED_KIND"; status: 400 | 409; hint: string };

/** The owner's switch from the screen (ctx is the cookie's). Goes through set_project, which checks it again. */
export async function switchLevel(db: Db, slug: string, kind: string, level: string, ctx: Ctx): Promise<AskingRead | SwitchRefusal> {
  if (!(WORK_KINDS as readonly string[]).includes(kind)) return { error: "UNKNOWN_KIND", status: 400, hint: `a kind of work: ${WORK_KINDS.join(", ")}` };
  if (!(ASK_LEVELS as readonly string[]).includes(level)) return { error: "INVALID_LEVEL", status: 400, hint: ASK_LEVELS.join(", ") };
  if (isFixed(kind) && level !== "always") return { error: "FIXED_KIND", status: 409, hint: "payments, deleting data, sign-in and releases always ask" };
  const p = await findProject(db, slug);
  // Every stored kind as it holds now, so a value no parser allows (a stored on_failure, PLA-I93-3, or a fixed kind
  // below always) is written back as what it reads as, and the owner's switch is never refused for it.
  const levels: Partial<Record<WorkKind, AskLevel>> = {};
  for (const k of Object.keys(p.settings.asking?.levels ?? {}) as WorkKind[]) if ((WORK_KINDS as readonly string[]).includes(k)) levels[k] = isFixed(k) ? "always" : storedLevel(p.settings, k);
  levels[kind as WorkKind] = level as AskLevel;
  await setProject(db, { project: slug, version: p.version, settings: { asking: { ...(p.settings.asking ?? {}), levels } } }, ctx);
  return askingRead(db, slug);
}
