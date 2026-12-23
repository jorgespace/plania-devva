// PLA-I98-9: the seeds a simulation test plays, and its check, shared by test/loop-sim-pr.test.ts (200 seeds, every pull
// request) and test/loop-sim.test.ts (1,000, the full suite).
//   PLANIA_SIM_SEEDS=<n>  plays seeds 1..n instead of the file's default (PLANIA_SIM_SEEDS=1000 is the full run);
//   PLANIA_SIM_SEED=<n>   plays that one seed only, to reproduce a failure.
// A failure names every seed that failed, its first violations, and the line that replays it.
import { runHistory, type HistoryResult } from "../src/runner/loop/sim.js";

export function simSeeds(fallback: number, env: NodeJS.ProcessEnv = process.env): number[] {
  const one = Number(env.PLANIA_SIM_SEED);
  if (env.PLANIA_SIM_SEED && Number.isInteger(one) && one > 0) return [one];
  const n = Number(env.PLANIA_SIM_SEEDS);
  const count = env.PLANIA_SIM_SEEDS && Number.isInteger(n) && n > 0 ? n : fallback;
  return Array.from({ length: count }, (_, i) => i + 1);
}

export type Played = { results: HistoryResult[]; failures: string[] };

// Plays every seed in mode "on"; a seed fails when it broke an invariant (owner_first included) or did not converge.
export function playOn(seeds: number[], file: string): Played {
  const results: HistoryResult[] = [];
  const failures: string[] = [];
  for (const seed of seeds) {
    const r = runHistory(seed, { mode: "on" });
    results.push(r);
    if (r.violations.length || !r.converged) {
      const why = r.violations.length ? JSON.stringify(r.violations.slice(0, 3)) : "did not converge";
      failures.push(`seed ${seed}: ${why}\n  replay: PLANIA_SIM_SEED=${seed} node --import tsx --test --test-force-exit ${file}`);
    }
  }
  return { results, failures };
}

export function failureText(failures: string[], played: number): string {
  return `${failures.length} of ${played} seeded histories failed:\n${failures.slice(0, 5).join("\n")}${failures.length > 5 ? `\n… and ${failures.length - 5} more` : ""}`;
}
