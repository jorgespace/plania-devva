// PLA-I3-15: what must hold before Plania's server lands a change by itself under «Solo si falla». Checked by the sweep
// (src/asking/land.ts) and again at the moment of landing, inside Aceptar's own code path (src/api/thread-actions.ts,
// by "level"), so a stored level below «Siempre» for a fixed kind is ignored there too. Every hold is a code; the
// screen's words for them live in ui/src/lib/cuando-pregunta.ts.
//
// All of these, or the change waits for the owner as always:
//   - the ticket is a code ticket In review with its PR, and the level that holds for its kind is on_failure
//     (effectiveLevel: not a fixed kind, its kind sure, the world on);
//   - El mundo's proof rule (PLA-I3-8) holds for every approved behaviour, and it has at least one;
//   - a verifier's clip (PLA-I3-10) shows every approved behaviour, citing its latest proof;
//   - nothing is failing: the latest result passes with no failures, CI is not failing or running, no check was
//     waived, the photos were not taken on the wrong page;
//   - the PR is open into the project's start branch, a pass stands on its head, and no step under it waits.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { passOnHead } from "../api/company-decisions.js";
import { stackHold } from "../runner/stack.js";
import { startBranchOf } from "../runner/start-branch.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { clipsRead } from "../world/clips.js";
import { assertScenarioProof } from "../world/records.js";
import { worldOn } from "../world/settings.js";
import { classifyTask } from "./facts.js";
import type { Classification } from "./kinds.js";
import { effectiveLevel, type Effective } from "./levels.js";

export const LANDING_HOLDS = [
  "not_in_review",
  "not_code",
  "level",
  "world_off",
  "no_behaviours",
  "not_proven",
  "no_clip",
  "clip_stale",
  "photo_wrong",
  "waived",
  "failing",
  "ci",
  "no_pr",
  "pr_closed",
  "wrong_base",
  "no_pass_on_head",
  "stack",
] as const;
export type LandingHold = (typeof LANDING_HOLDS)[number];

export type LandingCheck = { ok: true; c: Classification; effective: Effective } | { ok: false; hold: LandingHold; c: Classification | null; effective: Effective | null };

const CODE = new Set(["code", "bug", "debt"]);

export async function landingCheck(db: Db, p: Project, t: Task): Promise<LandingCheck> {
  const no = (hold: LandingHold, c: Classification | null = null, effective: Effective | null = null): LandingCheck => ({ ok: false, hold, c, effective });
  if (t.status !== ST.inReview) return no("not_in_review");
  if (!CODE.has(t.workType ?? "code") || !t.prUrl) return no("not_code");
  const c = await classifyTask(db, p, t, { readSql: true });
  const effective = effectiveLevel(p.settings, c);
  if (effective.level !== "on_failure") return no(effective.ignored === "world_off" ? "world_off" : "level", c, effective);
  if (!worldOn(p.settings)) return no("world_off", c, effective);
  const r = readerOf(db);
  const approved = await r.find("behaviours", { taskId: t.id, state: "approved" });
  if (!approved.length) return no("no_behaviours", c, effective);
  try {
    await assertScenarioProof(db, p, t);
  } catch (e) {
    if (e instanceof ToolError && e.code === "SCENARIO_NOT_PROOF") return no("not_proven", c, effective);
    throw e;
  }
  const clips = await clipsRead(db, { project: p.slug, key: t.key });
  for (const b of approved) {
    const clip = clips.clips.find((x) => x.behaviour_id === b.id);
    if (!clip) return no("no_clip", c, effective);
    if (!clip.current) return no("clip_stale", c, effective);
  }
  if (t.probador?.wrong) return no("photo_wrong", c, effective);
  if ((await r.count("checks", { taskId: t.id, waivedAt: notNull() })) > 0) return no("waived", c, effective);
  const [last] = await r.find("results", { taskId: t.id }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  if (!last || last.verdict !== "pass" || ((last.counts as { fail?: number } | null)?.fail ?? 0) > 0) return no("failing", c, effective);
  const [pr] = await r.find("pullRequests", { url: t.prUrl }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 });
  if (!pr) return no("no_pr", c, effective);
  if (pr.state !== "open") return no("pr_closed", c, effective);
  if (pr.ciState === "failure" || pr.ciState === "pending") return no("ci", c, effective);
  if (pr.baseBranch !== startBranchOf(p.settings)) return no("wrong_base", c, effective);
  if (!(await passOnHead(db, t, pr.headSha, pr.headBranch))) return no("no_pass_on_head", c, effective);
  if (await stackHold(db, t.id)) return no("stack", c, effective);
  return { ok: true, c, effective };
}
