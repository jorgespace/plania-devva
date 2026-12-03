// PLA-I3-16 «Pensarlo mejor»: the caps, in code. A use over either is refused with DELIBERATE_CAP before any run starts.
//
// Runs per use. Two or three drafts, one critic, one judge: at most five, and the procedure counts every run it starts
// against this number as well, so no code path can add a sixth (no debate rounds, no retry of a run).
export const DRAFTS_MIN = 2;
export const DRAFTS_MAX = 3;
export const RUNS_PER_USE = 5;
export const runsFor = (drafts: number): number => drafts + 2;

// Uses per week, for the whole company (Monday 00:00 in the screen's time zone, as the week's usage counts it). Three,
// because a use spends up to five plan runs that read and write long answers, and the plan is one sign-in shared by
// every project: three uses are at most fifteen such runs a week, small next to a working day of the team. And because
// a step that cannot be undone is rare: needing a fourth in a week says the plan is cut wrong, which is a talk with the
// owner, not more runs.
//
// Not a setting. The owner cannot raise it from the screen on purpose: what makes the procedure worth its cost is that
// it is kept for the few steps that need it, and every use already reaches him as a question; a number he would raise
// the first time it stops him guards nothing. Changing it is a code change, with its reason here.
export const USES_PER_WEEK = 3;

// A use still running after this long lost its process (a restart of the server): it is ended as failed the next time
// a use is asked for, so it neither blocks its ticket nor stays "running" forever. Five runs of at most ten minutes each.
export const STALE_AFTER_MS = 60 * 60_000;
export const RUN_TIMEOUT_MS = 10 * 60_000;
