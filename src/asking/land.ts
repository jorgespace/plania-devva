// PLA-I3-15: Plania's server lands a change by itself under «Solo si falla», on the heartbeat tick (src/jobs/heartbeat.ts),
// right after the existing automatic accept. Never from a run: no MCP tool and no agent route calls this.
//
// For every project with the world on and some kind at on_failure, each delivery card still waiting (a teammate's PR,
// nothing the screen holds it for) goes through src/asking/landing-check.ts. When the check passes, it is landed by Aceptar's own
// code path (threadAction, by "level"), which checks the check again before merging. Then one row of level_landings:
// the server draws the sample with the injectable random source (src/asking/facts.ts), so a share SAMPLE_RATE of them
// reaches the owner one by one; the rest are listed in the day's reel (src/asking/read.ts).
//
// A stored level the check ignores (a fixed kind, or a kind that is not sure, set below always) is reported once per
// ticket and stored value as an asking.level_ignored event, and the delivery waits for the owner.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { decisionsRead, type Decision } from "../api/company-decisions.js";
import { threadAction } from "../api/thread-actions.js";
import { SYSTEM_ACTOR, writeTx } from "../mcp/tx.js";
import { loadSettings } from "../runner/limits.js";
import { resolveThread } from "../runner/threads.js";
import { readerOf, uowOf } from "../store/port.js";
import { worldOn } from "../world/settings.js";
import { askingRandom } from "./facts.js";
import { landingCheck } from "./landing-check.js";
import { SAMPLE_RATE, WORK_KINDS, storedLevel } from "./levels.js";

const UUID = /^m-([0-9a-f-]{36})$/;
const pending = (d: Decision) => d.state === null && d.actions.some((a) => a === "fusionar" || a === "aceptar");

export const LEVEL_IGNORED = "asking.level_ignored";
export const LEVEL_LANDED = "asking.landed";

/** Whether any kind of this project is stored at on_failure: only then does the sweep look at it. */
const anyOnFailure = (p: Project) => WORK_KINDS.some((k) => storedLevel(p.settings, k) === "on_failure");

export type SweepOut = { landed: string[]; sampled: string[]; held: { ref: string | null; hold: string }[]; ignored: string[] };

export async function sweepLevels(db: Db, now = new Date()): Promise<SweepOut> {
  const out: SweepOut = { landed: [], sampled: [], held: [], ignored: [] };
  if ((await loadSettings(db)).companyPaused) return out;
  const projects = (await readerOf(db).find("projects")).filter((p) => !p.runsPaused && anyOnFailure(p));
  if (!projects.length) return out;
  const decisions = await decisionsRead(db, now);
  for (const p of projects) {
    for (const d of decisions.filter((x) => x.project === p.slug && x.kind === "pr" && pending(x))) {
      const id = UUID.exec(d.id)?.[1];
      // A teammate's delivery that nothing on the card holds (CI, an open check): the rest is the check's.
      if (!id || !d.asker || d.hold) continue;
      const r = readerOf(db);
      const msg = await r.get("threadMessages", { id });
      const key = msg?.links.find((l) => l.kind === "ticket")?.ref;
      const t = key ? await r.get("tasks", { projectId: p.id, key }) : undefined;
      if (!t) continue;
      try {
        const check = await landingCheck(db, p, t);
        if (check.effective?.ignored === "fixed_kind" || check.effective?.ignored === "unsure") {
          if (await reportIgnored(db, p, t.id, t.key, check.c!.kind, check.effective.stored, check.effective.ignored)) out.ignored.push(t.key);
        }
        if (!check.ok) {
          if (check.hold !== "level") out.held.push({ ref: t.key, hold: check.hold });
          continue;
        }
        const res = await threadAction(db, await resolveThread(db, p.slug), { message_id: id, action: "fusionar" }, "level");
        if ("error" in res) {
          out.held.push({ ref: t.key, hold: String(res.hold ?? res.error) });
          continue;
        }
        const sampled = askingRandom() < SAMPLE_RATE;
        const result = res.action_state.result as { pr?: string; sha?: string | null };
        await writeTx(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "level.land" }, async (tx, emit) => {
          await uowOf(tx).insert("levelLandings", { projectId: p.id, taskId: t.id, taskKey: t.key, kind: check.c.kind, prUrl: result.pr ?? t.prUrl ?? "", mergeSha: result.sha ?? null, sampled });
          await emit(LEVEL_LANDED, { id: t.id, key: t.key }, { kind: check.c.kind, sampled });
        });
        out.landed.push(t.key);
        if (sampled) out.sampled.push(t.key);
      } catch (e) {
        out.held.push({ ref: t.key, hold: e instanceof Error ? e.message.split("\n")[0]! : String(e) });
      }
    }
  }
  return out;
}

// Once per ticket and stored value: the event says which kind, what was stored and why it was ignored.
async function reportIgnored(db: Db, p: Project, taskId: string, key: string, kind: string, stored: string, why: string): Promise<boolean> {
  const seen = await readerOf(db).find("events", { taskId, type: LEVEL_IGNORED });
  if (seen.some((e) => e.payload.kind === kind && e.payload.stored === stored)) return false;
  await writeTx(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "level.ignored" }, async (_tx, emit) => {
    await emit(LEVEL_IGNORED, { id: taskId, key }, { kind, stored, why });
  });
  return true;
}
