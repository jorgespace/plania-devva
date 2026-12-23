// PLA-I98-10: seeded randomness for tests that need some, so a failure can be replayed. Math.random has no seed: a load
// test that failed once could not be run again the same way.
//   mulberry32(seed)        a small 32-bit generator, numbers in [0, 1) like Math.random
//   streamOf(seed, label)   one generator per consumer, so concurrent consumers each get the same sequence whatever order
//                           they happen to draw in (the order of async work is timing, not the seed)
//   seedFor(name, ...)      the seed from an env var, else from the clock; printed either way with how to replay it

/** mulberry32: a 32-bit seed, a period of 2^32, good enough for scheduling noise. Returns numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A generator of its own for one consumer (a worker loop, the fake children): the seed mixed with the label (FNV-1a). */
export function streamOf(seed: number, label: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193);
  return mulberry32((seed ^ h) >>> 0);
}

/** An integer in [min, max] from a generator. */
export const intIn = (rng: () => number, min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));

/** The seed a test runs with: env[name] when it is an integer, else one from the clock. Printed at start, with how to
 * run it again. */
export function seedFor(name: string, env: NodeJS.ProcessEnv = process.env, now: () => number = Date.now, log: (line: string) => void = console.log): number {
  const raw = env[name]?.trim();
  const fromEnv = raw !== undefined && raw !== "" && Number.isInteger(Number(raw));
  const seed = fromEnv ? Number(raw) >>> 0 : now() >>> 0;
  log(`[seed] ${name}=${seed} (${fromEnv ? "from the environment" : "from the clock"}; replay with ${name}=${seed})`);
  return seed;
}

// ---- The runner load test's schedule (test/runner-load.test.ts)

/** One fake Claude process: how long it runs and how it exits (one in twenty fails). */
export type ChildPlan = { ms: number; code: 0 | 1 };
export const nextChild = (rng: () => number): ChildPlan => ({ ms: intIn(rng, 50, 399), code: rng() < 0.05 ? 1 : 0 });

/** The load test's random choices for a seed, drawn as the test draws them: the nth fake child, each admitter's and each
 * note writer's pauses. Same seed, same schedule; which run gets the nth child still depends on timing. */
export function loadSchedule(seed: number, sizes: { children: number; admitters: string[]; notes: number; draws: number }) {
  const children = streamOf(seed, "children");
  return {
    children: Array.from({ length: sizes.children }, () => nextChild(children)),
    admitters: Object.fromEntries(sizes.admitters.map((w) => [w, Array.from({ length: sizes.draws }, admitPause(seed, w))])),
    notes: Array.from({ length: sizes.notes }, (_, i) => Array.from({ length: sizes.draws }, notePause(seed, i))),
  };
}
/** An admitter's pause between passes, 20-39 ms. */
export const admitPause = (seed: number, worker: string): (() => number) => {
  const rng = streamOf(seed, `admit:${worker}`);
  return () => intIn(rng, 20, 39);
};
/** A note writer's pause between writes, 200-299 ms. */
export const notePause = (seed: number, writer: number): (() => number) => {
  const rng = streamOf(seed, `note:${writer}`);
  return () => intIn(rng, 200, 299);
};
