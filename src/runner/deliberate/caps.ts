// PLA-I3-16 «Pensarlo mejor»: the caps, in code. A use over either is refused with DELIBERATE_CAP before any run starts.
//
// Runs per use. Two or three drafts, one critic, one judge: at most five, and the procedure counts every run it starts
// against this number as well, so no code path can add a sixth (no debate rounds, no retry of a run).
export const DRAFTS_MIN = 2;
export const DRAFTS_MAX = 3;
export const RUNS_PER_USE = 5;
export const runsFor = (drafts: number): number => drafts + 2;

// PLA-284: no weekly cap. There was one (three uses a week for the whole company, not a setting); it refused work the
// owner asked for and guarded nothing the company's plan-usage guard (plan_guard_pct) does not. RUNS_PER_USE above is
// the shape of one use, not a quota, and stays.

// A use still running after this long lost its process (a restart of the server): it is ended as failed the next time
// a use is asked for, so it neither blocks its ticket nor stays "running" forever. Five runs of at most ten minutes each.
export const STALE_AFTER_MS = 60 * 60_000;
export const RUN_TIMEOUT_MS = 10 * 60_000;
