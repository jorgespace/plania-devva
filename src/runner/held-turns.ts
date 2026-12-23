// PLA-I99-7: a run that ends still holding its step. The loop frees that hold and wakes the same seat again (rule
// held-by-ended-run), and each claim moves the step's status time, so a seat whose runs kept ending that way was woken
// again without limit (22 runs on one step in 55 minutes, none of which moved it).
//
// When a run ends ok and its session still holds its ticket In progress, the runner records one turn.ended_holding event
// on the ticket (recordHeldTurn in runner.ts, from finishRun, with what heldTurnOf here read): who, which run, whether
// the run moved the step, and its closing lines.
// A run moved its step when it left something behind: a result or a question of its own on the ticket, or a commit on
// its branch made since it started. Anything else is a no-progress turn.
//
// noProgressOf (src/state/no-progress.ts) counts, per ticket, the no-progress turns one seat had in a row since the step last changed. After
// NO_PROGRESS_TURNS (src/runner/loop/model.ts) the loop wants no more runs of that seat there, and the step is the
// owner's: the turn watchdog (src/jobs/turns.ts) raises one card that quotes the last run's closing lines.
//
// The count starts again when the step changes, which is one of:
//   - a question on it was answered;
//   - it moved to a status other than Ready, In progress or Needs owner (delivered, blocked, parked, closed);
//   - anyone other than Plania's own jobs and runs wrote on it (the owner on screen, a person's own session);
//   - a run of that seat ended holding it and did move it.
// A run's own claims, the loop's release, a lapsed lease and the watchdog's card are not changes: they are the stall.
// Failed and stopped runs are not counted here: src/runner/failed.ts owns those (one retry, then Blocked).
import type { Db } from "../db/client.js";
import type { Agent, AgentRun, Project } from "../db/schema.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { gte } from "../store/types.js";
import { sessionsOf } from "./run-session.js";

// git as the runner calls it (GitFn in worktree.ts), without importing the runner's modules here.
type Git = (args: string[], cwd: string) => Promise<{ code: number; stdout: string }>;

// How much of the run's closing lines the event keeps (the card shows less: src/jobs/turns.ts).
const SAID_MAX = 600;
const SAID_LINES = 3;

/** The last lines of what a run said, as one line of plain text (markdown marks removed), or null. */
export function closingLines(text: string | null | undefined, max = SAID_MAX): string | null {
  const lines = (text ?? "")
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/[*`]+/g, "")
        .replace(/^\s*(?:[#>]+|[-•]\s)\s*/, "")
        .replace(/\|/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  const tail = lines.slice(-SAID_LINES).join(" ");
  if (!tail) return null;
  return tail.length > max ? `${tail.slice(0, max - 1).trimEnd()}…` : tail;
}

// A commit on the checked-out branch made since the run started. A folder that is not a checkout has none.
async function committedSince(git: Git, cwd: string, since: Date): Promise<boolean> {
  const r = await git(["log", "-1", "--format=%H", `--since=${since.toISOString()}`], cwd).catch(() => null);
  return !!r && r.code === 0 && /^[0-9a-f]{7,40}$/.test(r.stdout.trim());
}

export type HeldTurnInput = {
  run: Pick<AgentRun, "id" | "taskKey" | "startedAt" | "queuedAt">;
  agent: Pick<Agent, "id" | "slug">;
  project: Pick<Project, "id" | "slug">;
  cwd: string;
  git: Git;
  // The run's closing lines, secrets already replaced (closingLines of its final message).
  said: string | null;
};

export type HeldTurn = { task: { id: string; key: string }; moved: boolean; payload: Record<string, unknown> };

/**
 * For a run that ended ok: the turn.ended_holding event to record when the run's session still holds its ticket
 * In progress, with whether the run moved it. Null: the run holds nothing (it delivered, asked, handed back, or never
 * claimed). Reads only; the runner writes the event (recordHeldTurn in runner.ts).
 */
export async function heldTurnOf(db: Db, input: HeldTurnInput): Promise<HeldTurn | null> {
  const { run, agent, project } = input;
  if (!run.taskKey) return null;
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId: project.id, key: run.taskKey });
  const sessions = sessionsOf(run.id);
  if (!t || t.kind !== "ticket" || t.status !== ST.inProgress || !t.owner?.session_id || !sessions.includes(t.owner.session_id)) return null;
  const since = run.startedAt ?? run.queuedAt;
  const mine = (actor: { session_id?: string } | null) => !!actor?.session_id && sessions.includes(actor.session_id);
  const result = (await r.find("results", { taskId: t.id, createdAt: gte(since) })).some((x) => mine(x.actor));
  const asked = !result && (await r.find("questions", { taskId: t.id, askedAt: gte(since) })).some((x) => mine(x.askedBy));
  const by = result ? "result" : asked ? "question" : (await committedSince(input.git, input.cwd, since)) ? "commit" : null;
  return {
    task: { id: t.id, key: t.key },
    moved: by != null,
    payload: { agent: agent.slug, agent_id: agent.id, run_id: run.id, moved: by != null, ...(by ? { by } : {}), ...(input.said ? { said: input.said } : {}) },
  };
}
