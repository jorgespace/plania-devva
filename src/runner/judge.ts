// PLA-I3-12 (PLA-I86-1): who may judge a change (docs/functions.md). The worker can never judge its own work.
//   judgesAsVerifier: a run of the verifier function, or a run of role qa that plays no function (the ten roles' QA
//                     seat). A run of any other function (a worker above all) never does, whatever its role.
//   judgeRefusal:     why a run may not judge a ticket's change: not a verifier, or the run whose session holds the
//                     ticket's claim (the one building it). Both spellings of a run's session count (isSessionOf), so a
//                     claim taken under the older 8-hex session is caught too: stricter than the fork, never looser.
// Read by the QA lane (src/runner/qa.ts driveReview).
import type { AgentRun, Task } from "../db/schema.js";
import { isSessionOf } from "./run-session.js";

export type JudgeRefusal = "not_verifier" | "built_by_this_run";

export const judgesAsVerifier = (run: Pick<AgentRun, "role"> & { function?: string | null }): boolean =>
  run.function ? run.function === "verifier" : run.role === "qa";

/** Whether the run holds the ticket's claim (its session is the claim's owner). */
export const holdsClaim = (runId: string, t: Pick<Task, "owner">): boolean => {
  const holder = (t.owner as { session_id?: unknown } | null)?.session_id;
  return typeof holder === "string" && isSessionOf(holder, runId);
};

/** Why a run may not judge this ticket's change, or null when it may. */
export function judgeRefusal(run: Pick<AgentRun, "id" | "role"> & { function?: string | null }, t: Pick<Task, "owner">): JudgeRefusal | null {
  if (!judgesAsVerifier(run)) return "not_verifier";
  return holdsClaim(run.id, t) ? "built_by_this_run" : null;
}
