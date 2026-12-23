// PLA-I99-6: the time a run waits inside finish while Plania runs the project's checks is Plania's, not the run's.
// finish runs the whole verify list inside one tool call (up to 1,562 seconds in a real run), and a run's time limit
// kept counting meanwhile: one run was killed while it waited there, its work done and its delivery about to land.
//
// finish opens a clock for the run that called it (its run session) around the list, the wait for the heavy lane
// included; the runner's limit timer adds what the clock holds before it stops a run (src/runner/process.ts, extraMs).
// In memory only: a restart ends the tool call too, so nothing is owed after one.
type Clock = { doneMs: number; open: number; since: number };
const clocks = new Map<string, Clock>();

/** Starts counting for a run session; the function returned stops it. No session (a person's own client): a no-op. */
export function beginVerify(session: string | null | undefined, now: () => number = Date.now): () => void {
  if (!session) return () => undefined;
  const c = clocks.get(session) ?? { doneMs: 0, open: 0, since: 0 };
  if (c.open === 0) c.since = now();
  c.open += 1;
  clocks.set(session, c);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    c.open -= 1;
    if (c.open === 0) c.doneMs += Math.max(0, now() - c.since);
  };
}

/** Milliseconds the run has spent inside finish's checks so far, a list still running included. */
export function verifyCreditMs(sessions: readonly string[], now: () => number = Date.now): number {
  let ms = 0;
  for (const s of sessions) {
    const c = clocks.get(s);
    if (c) ms += c.doneMs + (c.open > 0 ? Math.max(0, now() - c.since) : 0);
  }
  return ms;
}

/** The run ended: its clock is no longer needed. */
export function dropVerifyCredit(sessions: readonly string[]): void {
  for (const s of sessions) clocks.delete(s);
}
