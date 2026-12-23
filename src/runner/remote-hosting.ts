// PLA-I60-8 (T8): which runs a worker on another machine may take. Kept apart from runner.ts so admission and the
// remote routes read the same rule without importing each other.
//
// A remote worker hosts some projects (runner_workers.serving: those it last said it has a copy of, within the
// projects its token was issued for). While it is
// fresh (seen in the last two minutes) and not draining, the runs of those projects that can run there are its own:
// this server's admission leaves them queued. Runs that need something only this machine has stay here:
//   sketch lane          its own copy and branch, sealed as a worker (src/runner/sketch-run.ts)
//   skill trials         a throwaway copy from this machine's checkout (src/runner/trial.ts)
//   QA                   the review's brief and browser are this machine's (src/runner/qa.ts)
//   sealed runs          the Mac wall is this machine's sandbox profile (src/runner/sealed.ts)
//   delivery questions   the head check reads this machine's copy (PLA-I52-6)
//   logo marks           the drawings go to this machine's upload folder (PLA-I66-5)
import type { AgentRun, Project } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { marksRequestOfRun } from "../brand/marks.js";
import { PREGUNTA_MARK } from "../captures/preguntas.js";
import { readerOf } from "../store/port.js";
import { gte, ne, notNull } from "../store/types.js";
import { sealedModeOf } from "./sealed.js";

export const REMOTE_FRESH_MS = 2 * 60_000;

type RunShape = Pick<AgentRun, "lane" | "role" | "workKey" | "trigger" | "reason">;

export function remotePortable(run: RunShape, project: Pick<Project, "slug" | "settings">): boolean {
  if (run.lane !== "work" && run.lane !== "consulta") return false;
  if (run.trigger === "trial" || run.workKey.startsWith("trial:")) return false;
  if (run.role === "qa") return false;
  if (sealedModeOf(project.settings) !== "off") return false;
  if ((run.reason ?? "").includes(PREGUNTA_MARK)) return false;
  if (run.role === "artist" && marksRequestOfRun(project.slug, run.reason)) return false;
  return true;
}

/** Project ids hosted by a fresh remote worker other than `me`. */
export async function hostedProjects(tx: Q, me: string, now: Date): Promise<Set<string>> {
  const rows = await readerOf(tx).find("runnerWorkers", { remote: true, draining: false, serving: notNull(), id: ne(me), seenAt: gte(new Date(now.getTime() - REMOTE_FRESH_MS)) });
  return new Set(rows.flatMap((r) => r.serving ?? []));
}
