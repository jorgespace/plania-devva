// PLA-I98-10: the runner load test (test/runner-load.test.ts) draws every random choice from a seed it prints, so a
// failure can be replayed. These check the pieces it uses, without running the load: the seed is read from
// PLANIA_LOAD_SEED or the clock and printed with how to replay it, and the same seed gives the same schedule.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadSchedule, mulberry32, seedFor, streamOf } from "./seeded-random.js";

const SIZES = { children: 1500, admitters: ["w1:main", "w2:main", "w3:main", "w4:main"], notes: 50, draws: 200 };

test("I98-10 seedFor: reads PLANIA_LOAD_SEED, else the clock, and prints the seed with how to replay it", () => {
  const lines: string[] = [];
  assert.equal(seedFor("PLANIA_LOAD_SEED", { PLANIA_LOAD_SEED: "12345" }, () => 999, (l) => lines.push(l)), 12345);
  assert.equal(seedFor("PLANIA_LOAD_SEED", {}, () => 1_765_432_100_123, (l) => lines.push(l)), 1_765_432_100_123 >>> 0);
  assert.equal(seedFor("PLANIA_LOAD_SEED", { PLANIA_LOAD_SEED: "not a number" }, () => 7, (l) => lines.push(l)), 7);
  assert.match(lines[0]!, /PLANIA_LOAD_SEED=12345 \(from the environment; replay with PLANIA_LOAD_SEED=12345\)/);
  assert.match(lines[1]!, new RegExp(`PLANIA_LOAD_SEED=${1_765_432_100_123 >>> 0} \\(from the clock; replay with PLANIA_LOAD_SEED=${1_765_432_100_123 >>> 0}\\)`));
  assert.match(lines[2]!, /PLANIA_LOAD_SEED=7 \(from the clock/);
});

test("I98-10 the same seed gives the same load schedule; another seed a different one", () => {
  const a = loadSchedule(20261211, SIZES);
  assert.deepEqual(loadSchedule(20261211, SIZES), a);
  assert.notDeepEqual(loadSchedule(20261212, SIZES), a);
  // The schedule stays within what the load test always had: runs of 50-399 ms, about one in twenty failing, admitters
  // pausing 20-39 ms and note writers 200-299 ms.
  assert.ok(a.children.every((c) => c.ms >= 50 && c.ms <= 399 && (c.code === 0 || c.code === 1)));
  const fails = a.children.filter((c) => c.code === 1).length / a.children.length;
  assert.ok(fails > 0.02 && fails < 0.09, `fail share ${fails}`);
  assert.ok(Object.values(a.admitters).every((ps) => ps.every((ms) => ms >= 20 && ms <= 39)));
  assert.ok(a.notes.every((ps) => ps.every((ms) => ms >= 200 && ms <= 299)));
});

test("I98-10 each consumer's stream is its own: draws on one never shift another's", () => {
  const alone = Array.from({ length: 50 }, streamOf(7, "admit:w1:main"));
  const w1 = streamOf(7, "admit:w1:main");
  const w2 = streamOf(7, "admit:w2:main");
  const mixed: number[] = [];
  for (let i = 0; i < 50; i++) {
    for (let j = 0; j < i % 4; j++) w2();
    mixed.push(w1());
  }
  assert.deepEqual(mixed, alone);
  assert.notDeepEqual(Array.from({ length: 50 }, streamOf(7, "admit:w2:main")), alone);
});

test("I98-10 mulberry32: numbers in [0, 1), the same sequence for the same seed", () => {
  const xs = Array.from({ length: 10_000 }, mulberry32(1));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
  assert.deepEqual(Array.from({ length: 10_000 }, mulberry32(1)), xs);
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  assert.ok(Math.abs(mean - 0.5) < 0.02, `mean ${mean}`);
});

test("I98-10 the load test takes its seed from PLANIA_LOAD_SEED and has no unseeded randomness left", () => {
  const src = readFileSync(new URL("./runner-load.test.ts", import.meta.url), "utf8");
  assert.match(src, /seedFor\("PLANIA_LOAD_SEED"\)/);
  assert.match(src, /failed with PLANIA_LOAD_SEED=\$\{SEED\}/);
  assert.doesNotMatch(src, /Math\.random/);
});
