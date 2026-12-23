// NEWPROJ-5: the ways a run can fail before its process starts. Each is a run summary "fail: <reason>" written by
// runner.ts start(), the preflight, worktree.ts or the admission reaper, with nothing done on the step. The screen
// words each one (ui/src/lib/arranque.ts) and the project's read marks a step whose newest run ended this way
// (src/api/etapa.ts). test/newproj5-start-failures.test.ts reads every "fail: …" the runner code writes and fails
// when one is in neither list here, so a new start-up failure cannot reach the screen without words.
export const START_FAILURES = [
  "missing env PLANIA_RUNNER_TOKEN",
  "no prompt doc",
  // PLA-I86-1: a function seat's prompt file (kit/functions/<name>.md) is missing, or the server's own tool list,
  // from which its run is offered its allow-list, could not be read (runner.ts start()).
  "no prompt",
  "the tool list could not be read",
  // PLA-158 (F-31): a builder run never falls back to the app's own database.
  "no taller database",
  // PLA-I103-16: a run of Plania itself whose own test database would be the live one (runner.ts).
  "the run's test database would be the live database",
  "base not allowed",
  "bad worktree name",
  "worktree inside the repo",
  "no repo",
  "worktree unreadable",
  "fetch origin/sandbox",
  "worktree add",
  // PLA-339: the step's branch is checked out in a folder that is not Plania's to move, or that something works in.
  "branch in another folder",
  "read copy checkout",
  "start lost",
  // PLA-I67-6: a «Probar» run whose trial row is gone before it starts (runner.ts).
  "no such trial",
  // PLA-I67-6: the trial's copy of the work: a base that is not a commit, or a copy git could not make (trial.ts).
  "trial base",
  "trial copy",
  // PLA-I86-9 (closing): a sketch run whose sketch row is gone (runner.ts), whose branch is not a sketch branch, or
  // whose throwaway copy git could not make (sketch-run.ts).
  "no such sketch",
  "sketch branch",
  "sketch copy",
  // start() threw before the process ran: "fail: start (<error>)" (runner.ts, where admitted runs start).
  "start",
] as const;
export type StartFailure = (typeof START_FAILURES)[number];

// Failures of a run that did start: they are not the step's start-up problem. Claude's own result subtypes
// ("fail: error_max_turns (…)") are written from a variable and are after-start too.
// PLA-I2-12: "signed out" is Claude Code signed out on this machine (src/runner/signed-out.ts).
// PLA-301: "plan server unreachable", the process started but its connection to Plania never came up (a server restart):
// the loop retries it (CRASH_STOPS), so it is no start-up card either.
// PLA-I103-8: "model refusal" is a run the model declined to go on with (stop reason refusal).
export const AFTER_START_FAILURES = ["no result", "signed out", "orphaned", "worker lost", "pack file in the diff", "plan server unreachable", "model refusal"] as const;

// "fail: no prompt doc (Prompt: QA)" → "no prompt doc"; "fail: base not allowed (branch main)" → "base not allowed".
export const failReason = (summary: string): string | null => {
  const m = /^fail:\s*(.*)$/i.exec(summary.trim());
  return m ? m[1]!.split("(")[0]!.trim() : null;
};

export const startFailureOf = (summary: string | null | undefined): StartFailure | null => {
  const r = summary ? failReason(summary) : null;
  return r && (START_FAILURES as readonly string[]).includes(r) ? (r as StartFailure) : null;
};
