// PLA-I3-4: the loop's seeded simulation. Pure (src/runner/loop/sim.ts): no store, no engine, no timers. Each seed plays
// one history of random writes, lost nudges, crashes before a write commits, crashes between a run's end and its pass,
// and process crashes. In "on" the loop must keep every invariant and converge; in "shadow" it must change nothing.
// PLA-I98-9: the full run, 1,000 histories (PLANIA_SIM_SEEDS and PLANIA_SIM_SEED: test/loop-sim-check.ts); every pull
// request plays 200 of them in test/loop-sim-pr.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHistory } from "../src/runner/loop/sim.js";
import { failureText, playOn, simSeeds } from "./loop-sim-check.js";

const seeds = simSeeds(1000);
const HISTORIES = seeds.length;

test("the same seed plays the same history", () => {
  for (const seed of [1, 42, 977]) assert.deepEqual(runHistory(seed), runHistory(seed));
});

test(`${HISTORIES} seeded histories with lost nudges and crashes mid-write: invariants hold and the loop converges`, () => {
  const { results, failures } = playOn(seeds, "test/loop-sim.test.ts");
  if (failures.length) console.error(failureText(failures, HISTORIES));
  assert.equal(failures.length, 0, failureText(failures, HISTORIES));
  const totals = { lostWakes: 0, crashes: 0, crashesMidWrite: 0, crashesBeforeWake: 0, loopTicks: 0, differences: 0, landings: 0, leftovers: 0, ownerAsks: 0, noProgressTurns: 0, stalledSteps: 0 };
  for (const r of results) for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r.counts[k];
  const withLost = results.filter((r) => r.counts.lostWakes > 0).length;
  const withMidWrite = results.filter((r) => r.counts.crashesMidWrite > 0).length;
  if (HISTORIES >= 100) {
    // The faults really happened, in most histories.
    assert.ok(withLost > HISTORIES * 0.8, `lost nudges in ${withLost} histories`);
    assert.ok(withMidWrite > HISTORIES * 0.8, `crashes mid-write in ${withMidWrite} histories`);
    assert.ok(totals.crashesBeforeWake > 0 && totals.landings > 0 && totals.differences > 0 && totals.leftovers > 0 && totals.ownerAsks > 0);
    // PLA-I99-7: the fault «a run claims and ends without moving» happened in many histories, steps did stall (two in a
    // row by one seat), and no seat got a third such run (no_progress_bounded is among the invariants checked above).
    const withNoProgress = results.filter((r) => r.counts.noProgressTurns > 0).length;
    assert.ok(withNoProgress > HISTORIES * 0.25, `no-progress turns in ${withNoProgress} histories`);
    assert.ok(totals.stalledSteps > HISTORIES * 0.01, `${totals.stalledSteps} steps stalled`);
  }
  console.log(`# ${HISTORIES} histories: ${JSON.stringify(totals)}; lost nudges in ${withLost}, crashes mid-write in ${withMidWrite}`);
});

test(`in shadow, ${HISTORIES} histories: the loop sees differences and never changes the world`, () => {
  let differences = 0;
  for (const seed of seeds) {
    const r = runHistory(seed, { mode: "shadow" });
    assert.equal(r.counts.shadowChanges, 0, `seed ${seed}: a shadow pass changed the world`);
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

test("PLA-I99-7: without the count of no-progress turns the same fault wakes a seat a third time (the check has teeth)", () => {
  let third = 0;
  for (const seed of seeds) {
    const r = runHistory(seed, { countless: true });
    third += r.violations.filter((v) => v.rule === "no_progress_bounded").length;
    assert.deepEqual(r.violations.filter((v) => v.rule !== "no_progress_bounded"), [], `seed ${seed}`);
  }
  if (HISTORIES >= 100) assert.ok(third > 0, "no seat was ever woken a third time");
  // With the count, never (the histories above): a third run in a row that ends holding its step is a violation.
});

test("PLA-I99-10: two steps of one initiative on one branch never write at once; the check has teeth when admission locks each step's own folder", () => {
  let clash = 0;
  for (const seed of seeds) {
    // With the initiative's folder and branch as the lock keys (production's placeOf), the histories above hold one_writer.
    const r = runHistory(seed, { stepLocks: true });
    clash += r.violations.filter((v) => v.rule === "one_writer").length;
    assert.deepEqual(r.violations.filter((v) => v.rule !== "one_writer"), [], `seed ${seed}`);
  }
  if (HISTORIES >= 100) assert.ok(clash > 0, "two steps of one initiative never ran at once even with per-step locks");
});

test("PLA-I99-12: an initiative on one branch lands once, each step as it was accepted; landing it on deliveries alone breaks the level rule (the check has teeth)", () => {
  // The histories above hold «level» with the landing rule of production (src/api/landing.ts): every step accepted, by
  // the owner or by Plania at the project's level then. Here the one pull request lands as soon as every step is
  // delivered, whoever accepted what.
  let above = 0;
  let landed = 0;
  for (const seed of seeds) {
    const r = runHistory(seed, { landUnaccepted: true });
    above += r.violations.filter((v) => v.rule === "level").length;
    assert.deepEqual(r.violations.filter((v) => v.rule !== "level"), [], `seed ${seed}`);
    landed += runHistory(seed).counts.landings;
  }
  assert.ok(landed > 0, "nothing ever landed under the real rule");
  if (HISTORIES >= 100) assert.ok(above > 0, "no step ever landed above its project's level without its accept");
});
