// PLA-I98-9: the loop's seeded simulation on every pull request (test/critical.txt): 200 histories by default, a few
// seconds. The simulation plays production's own loop pass (planPass) and admission (admission.ts), so a change that
// breaks either, as the PLA-I92-5 resume bug did, fails here with its seed. PLANIA_SIM_SEEDS and PLANIA_SIM_SEED: see
// test/loop-sim-check.ts. The full 1,000 run in test/loop-sim.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { failureText, playOn, simSeeds } from "./loop-sim-check.js";

const seeds = simSeeds(200);

test(`${seeds.length} seeded histories: invariants hold, the owner's request goes first after a resume, the loop converges`, () => {
  const { results, failures } = playOn(seeds, "test/loop-sim-pr.test.ts");
  if (failures.length) console.error(failureText(failures, seeds.length));
  assert.equal(failures.length, 0, failureText(failures, seeds.length));
  // The faults and the resume cases really happened (unless one seed is replayed).
  if (seeds.length >= 100) {
    assert.ok(results.filter((r) => r.counts.lostWakes > 0).length > seeds.length * 0.8, "lost nudges in most histories");
    assert.ok(results.filter((r) => r.counts.leftovers > 0).length > seeds.length * 0.1, "resume leftovers in some histories");
    assert.ok(results.some((r) => r.counts.ownerAsks > 0 && r.counts.leftovers > 0), "an owner's request beside a resume's leftovers");
    // PLA-I99-7: runs that claimed and ended without moving their step, and steps left to the owner after two in a row.
    assert.ok(results.filter((r) => r.counts.noProgressTurns > 0).length > seeds.length * 0.2, "no-progress turns in many histories");
    assert.ok(results.some((r) => r.counts.stalledSteps > 0), "a step its seat stalled on");
  }
});
