// PLA-I3-14: how a run says it belongs to a night mission. The mission writes this mark at the start of every reason it
// queues (src/runner/night/missions.ts); the runner reads it to start the run with a clean context (no resume of an
// earlier session on the same work, src/runner/runner.ts). No imports: runner.ts reads it without a cycle.
export const MISSION_MARK = "[night mission]";

export const isMissionRun = (run: { reason: string | null }): boolean => (run.reason ?? "").includes(MISSION_MARK);

// PLA-I3-19: of Plania's tools, the only one a simulated user's walk is offered (src/runner/night/people.ts).
export const SIMULATED_TOOLS = ["record_simulated_result"] as const;
