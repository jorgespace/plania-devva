// PLA-356: whether Claude is signed out on this machine right now, as the runs tell it. A signed-out run fails before
// any work (src/runner/signed-out.ts), and every later run fails the same way until the owner signs in again. The app's
// header says it once (GET /api/inbox) and «Despertar» asks before it queues one more run that would fail.
// Nothing is stored: a later run in which Claude answered ends it. That is a run that went well, or one of more than
// one turn, since a signed-out Claude never gets past its first (isSignedOut).
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { SIGNED_OUT } from "./signed-out.js";

export type SignedOutNow = { since: string };

const FAILED_SIGNED_OUT = `fail: ${SIGNED_OUT}`;

export async function signedOutNow(db: Q): Promise<SignedOutNow | null> {
  const ended = await readerOf(db).find("agentRuns", { status: ["ok", "fail", "stopped"], endedAt: notNull() });
  const signedOut = (summary: string) => summary.startsWith(FAILED_SIGNED_OUT);
  // The newest run in which Claude answered.
  const answered = ended.reduce((max, r) => ((r.status === "ok" || r.turns > 1) && !signedOut(r.summary) ? Math.max(max, r.endedAt!.getTime()) : max), Number.NEGATIVE_INFINITY);
  const since = ended.reduce<number | null>((min, r) => {
    const at = r.endedAt!.getTime();
    return r.status === "fail" && signedOut(r.summary) && at > answered && (min === null || at < min) ? at : min;
  }, null);
  return since !== null ? { since: new Date(since).toISOString() } : null;
}
