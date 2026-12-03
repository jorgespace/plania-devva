// PLA-I3-4: the loop's seeded simulation. Pure (src/runner/loop/sim.ts): no store, no engine, no timers. Each seed plays
// one history of random writes, lost wakes, crashes before a write commits, crashes between a run's end and its wake,
// and process crashes. In "on" the loop must keep every invariant and converge; in "shadow" it must change nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHistory } from "../src/runner/loop/sim.js";

const HISTORIES = 1000;

test("the same seed plays the same history", () => {
  for (const seed of [1, 42, 977]) assert.deepEqual(runHistory(seed), runHistory(seed));
});

test(`${HISTORIES} seeded histories with lost wakes and crashes mid-write: invariants hold and the loop converges`, () => {
  const totals = { lostWakes: 0, crashes: 0, crashesMidWrite: 0, crashesBeforeWake: 0, loopTicks: 0, differences: 0, landings: 0 };
  let withLost = 0;
  let withMidWrite = 0;
  for (let seed = 1; seed <= HISTORIES; seed++) {
    const r = runHistory(seed, { mode: "on" });
    assert.deepEqual(r.violations, [], `seed ${seed}: ${JSON.stringify(r.violations.slice(0, 3))}`);
    assert.ok(r.converged, `seed ${seed} did not converge`);
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r.counts[k];
    if (r.counts.lostWakes > 0) withLost++;
    if (r.counts.crashesMidWrite > 0) withMidWrite++;
  }
  // The faults really happened, in most histories.
  assert.ok(withLost > HISTORIES * 0.8, `lost wakes in ${withLost} histories`);
  assert.ok(withMidWrite > HISTORIES * 0.8, `crashes mid-write in ${withMidWrite} histories`);
  assert.ok(totals.crashesBeforeWake > 0 && totals.landings > 0 && totals.differences > 0);
  console.log(`# ${HISTORIES} histories: ${JSON.stringify(totals)}; lost wakes in ${withLost}, crashes mid-write in ${withMidWrite}`);
});

test(`in shadow, ${HISTORIES} histories: the loop sees differences and never changes the world`, () => {
  let differences = 0;
  for (let seed = 1; seed <= HISTORIES; seed++) {
    const r = runHistory(seed, { mode: "shadow" });
    assert.equal(r.counts.shadowChanges, 0, `seed ${seed}: a shadow tick changed the world`);
    assert.deepEqual(r.violations, [], `seed ${seed}: ${JSON.stringify(r.violations.slice(0, 3))}`);
    differences += r.counts.differences;
  }
  assert.ok(differences > 0);
});

test("without the loop the same faults leave steps nobody's and histories that never settle (the checks have teeth)", () => {
  let nobody = 0;
  let unsettled = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const r = runHistory(seed, { mode: "off" });
    nobody += r.violations.filter((v) => v.rule === "open_step_has_turn").length;
    if (!r.converged) unsettled++;
    // The other rules are the store's and admission's, not the loop's: they hold without it too.
    assert.deepEqual(r.violations.filter((v) => v.rule !== "open_step_has_turn"), [], `seed ${seed}`);
  }
  assert.ok(nobody > 0, "no step was ever nobody's");
  assert.ok(unsettled > 0, "every history settled without the loop");
});
