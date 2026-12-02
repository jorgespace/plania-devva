// PLA-I82-1 follow-up (owner's call, 2026-12-01): admission counts what runs really take. Free memory is read as macOS
// memory pressure reads it, one run's share is the live runs' process trees (resident memory), and one more run starts
// only if the floor is still free after it takes its share. Pure rules with a fake `ps`; no real process is read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { parsePs, treeRssMb, runFootprintMb, memoryRoom, machineRoom, runShareMb, RUN_MB, RUN_MB_MIN, RUN_MB_MAX } = await import("../src/runner/admission.js");

// pid ppid rss(KB): run 100 (claude 300 MB) started a dev server 101 (500 MB) that has a child 102 (100 MB);
// run 200 is claude alone (300 MB); 300 is unrelated.
const PS = ["100 1 307200", "101 100 512000", "102 101 102400", "200 1 307200", "300 1 2048000", "garbage line"].join("\n");

test("PLA-I82-1b #1: a run's tree is the process and every descendant", () => {
  const rows = parsePs(PS);
  assert.equal(rows.length, 5, "a line that is not three numbers is skipped");
  assert.equal(treeRssMb(rows, 100), 900);
  assert.equal(treeRssMb(rows, 200), 300);
  assert.equal(treeRssMb(rows, 999), 0, "a pid that is gone counts nothing");
});

test("PLA-I82-1b #2: the share is the average of the live runs, kept between its bounds", async () => {
  const ps = async () => PS;
  assert.equal(await runFootprintMb([100, 200], ps), 600);
  assert.equal(await runFootprintMb([], ps), null, "nothing live: no measure");
  assert.equal(await runFootprintMb([999], ps), null, "only gone pids: no measure");
  assert.equal(await runFootprintMb([100], async () => null), null, "ps failed: no measure");
  assert.equal(await runFootprintMb([1], async () => "1 0 10240"), RUN_MB_MIN, "a run just started reads small");
  assert.equal(await runFootprintMb([1], async () => "1 0 9999999"), RUN_MB_MAX, "one stray tree cannot stop everything");
});

test("PLA-I82-1b #3: one more starts only if the floor is still free after it, and each start this pass counts", () => {
  // Guided test 4's case: about 2.7 GB free by macOS's reading, one build live taking 600 MB, floor 1.5 GB.
  const f = { freeMb: 2700, freeDiskGb: 40, runMb: 600 };
  assert.equal(memoryRoom(f, 1500), true, "a second build fits: 2.7 − 0.6 ≥ 1.5");
  assert.equal(memoryRoom(f, 1500, 1), true, "a third fits too: 2.7 − 1.2 ≥ 1.5");
  assert.equal(memoryRoom(f, 1500, 2), false, "a fourth would eat into the floor");
  assert.equal(machineRoom(f, 1, 12, 1500, 10).holds, 3);
  // Unmeasured: RUN_MB stands in.
  assert.equal(runShareMb({ freeMb: 2000, freeDiskGb: 40 }), RUN_MB);
  assert.equal(memoryRoom({ freeMb: 1800, freeDiskGb: 40 }, 1500), false, "1.8 − 0.4 is under 1.5");
  // A big run's measured share holds the next one back sooner than the old fixed guess did.
  assert.equal(memoryRoom({ freeMb: 3000, freeDiskGb: 40, runMb: 2000 }, 1500), false);
  assert.equal(machineRoom({ freeMb: 3000, freeDiskGb: 40, runMb: 2000 }, 1, 12, 1500, 10).short, "memory");
});
