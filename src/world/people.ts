// PLA-I3-8 (El mundo): invented people for a change's data copy. Generated here, from a seed, with no network and no
// list of real names: every name is built from syllables, so it belongs to nobody. The same seed always gives the same
// people, in the same order, on any machine: a change's data copy is the same each time it is made.
//
// Each person has: n (1-based), id (a uuid-shaped value derived from the seed and n), first, last, name, email (always
// at example.com, a domain reserved for examples), phone (in 555-01xx, the range kept for fiction), birthdate
// (YYYY-MM-DD, between 1950 and 2005) and city (also built from syllables).
import { createHash } from "node:crypto";

export type Person = { n: number; id: string; first: string; last: string; name: string; email: string; phone: string; birthdate: string; city: string };

const ONSET = ["b", "c", "d", "f", "g", "l", "m", "n", "p", "r", "s", "t", "v", "z", "br", "cr", "dr", "gl", "pl", "tr"];
const VOWEL = ["a", "e", "i", "o", "u", "ia", "ue", "ai"];
const CODA = ["", "", "", "n", "r", "s", "l"];

/** A small, fast generator (mulberry32) seeded from the text's hash. Deterministic across runs and machines. */
export function randomFrom(seed: string): () => number {
  let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function word(rnd: () => number, syllables: number): string {
  let w = "";
  for (let i = 0; i < syllables; i++) w += pick(rnd, ONSET) + pick(rnd, VOWEL) + (i === syllables - 1 ? pick(rnd, CODA) : "");
  return cap(w);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const ascii = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

function idOf(seed: string, n: number): string {
  const h = createHash("sha256").update(`${seed}#${n}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** count invented people from seed. */
export function inventPeople(seed: string, count: number): Person[] {
  const rnd = randomFrom(seed);
  const out: Person[] = [];
  for (let n = 1; n <= count; n++) {
    const first = word(rnd, 2 + Math.floor(rnd() * 2));
    const last = word(rnd, 2 + Math.floor(rnd() * 2));
    const year = 1950 + Math.floor(rnd() * 56);
    const month = 1 + Math.floor(rnd() * 12);
    const day = 1 + Math.floor(rnd() * 28);
    out.push({
      n,
      id: idOf(seed, n),
      first,
      last,
      name: `${first} ${last}`,
      email: `${ascii(first)}.${ascii(last)}.${n}@example.com`,
      phone: `555-01${pad(n % 100)}`,
      birthdate: `${year}-${pad(month)}-${pad(day)}`,
      city: word(rnd, 2 + Math.floor(rnd() * 2)),
    });
  }
  return out;
}
