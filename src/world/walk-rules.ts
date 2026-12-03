// PLA-I3-9 (Tu uso es la ley): how a saved walk changes the way a behaviour's scenarios count (src/world/records.ts
// views). Pure, over rows already read, so records.ts and walks.ts share it without importing each other.
//
//   superseded    a scenario «Así está bien» replaced: kept as history, never counted.
//   needs_review  a walk-made scenario whose replay on the new version could not find a step's target («sin
//                 revisar»): not passing, not proof, until a verifier repairs the step or replays every step again.
//   since         a walk-made scenario counts only the results recorded since its steps last changed (saved or
//                 repaired), so a repair always needs a fresh old-fails / new-passes.
import type { ScenarioResultRow, WalkRow } from "../db/schema.js";

/** The check a walk-made scenario carries: the verifier replays the walk's steps in the preview. */
export const WALK_CHECK_PREFIX = "plania:replay-walk ";

/** The scenario ids saved walks replaced. */
export const supersededIds = (walks: WalkRow[]): Set<string> => new Set(walks.filter((w) => w.state === "saved").flatMap((w) => w.supersedes ?? []));

/** The saved walk a scenario was made from, if any. */
export const walkOfScenario = (walks: WalkRow[], scenarioId: string): WalkRow | undefined => walks.find((w) => w.state === "saved" && w.scenarioId === scenarioId);

/** The results that count: for a walk-made scenario, only those recorded since its steps last changed. */
export const countingResults = (results: ScenarioResultRow[], walk: WalkRow | undefined): ScenarioResultRow[] =>
  walk ? results.filter((r) => r.at.getTime() >= walk.changedAt.getTime()) : results;
