// PLA-I82-17 (guided test 4): the words matched the opposite of what happened. Pausar said the running agents «terminan
// su paso y se cierran», but a pause stops them at once (stopLive). `pnpm server:restart` refused with «un reinicio corta
// ese trabajo», but runs are detached and survive a forced restart, adopted by the new server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { restartSays } from "../src/ops/in-flight.js";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const { HOJAS_WORDS } = (await import(new URL("../ui/src/lib/hojas-words.ts", import.meta.url).href)) as { HOJAS_WORDS: { es: { closesLive: (s: string, n?: number) => string } } };

test("PLA-I82-17: a pause stops runs at once, and the server code still does exactly that", () => {
  const company = read("src/runner/company.ts");
  assert.match(company, /const stopped = paused \? stopLive\(/, "a project or company pause stops the live runs");
  const runner = read("src/runner/runner.ts");
  assert.match(runner.slice(runner.indexOf("export function stopLive")), /run\.proc\.stop\(reason\)/, "stopLive stops the process, it does not wait for a step");
});

test("PLA-I82-17: no pause sheet says the runs finish their step", () => {
  // The old project page's stop sheet (compania/parts.tsx StopBody) went with that page; hojas is the pause sheet.
  for (const f of ["ui/src/lib/hojas-words.ts"]) {
    const s = read(f);
    assert.doesNotMatch(s, /termina(n)? su paso y se cierra|terminan su paso\)|finish(es)? (its|their) step and close|calmly/, f);
    assert.match(s, /sin terminar su paso/, `${f} says they stop without finishing`);
  }
  const hojas = read("ui/src/components/corriente/hojas.tsx");
  assert.doesNotMatch(hojas, /m\.now\?\.ticket \? ` \(/, "no ticket key beside the seat");
});

test("PLA-I82-17: the project pause sheet's line, singular and plural", () => {
  const { closesLive } = HOJAS_WORDS.es;
  assert.equal(closesLive("Taller", 1), "Taller: se detiene en este momento, sin terminar su paso.");
  assert.equal(closesLive("PO, Taller", 2), "PO, Taller: se detienen en este momento, sin terminar su paso.");
});

test("PLA-I82-17: a restart with runs in flight says they survive; the refusal says --force keeps them", () => {
  const r = restartSays([{ kind: "run" }, { kind: "run" }]);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0]!, /no se cortan|not cut/);
  assert.match(r.refused, /--force/);
  assert.doesNotMatch(r.refused, /corta ese trabajo|cuts that work/);
});

test("PLA-I82-17: a restart with QA, photos or tests in flight says those are cut", () => {
  const r = restartSays([{ kind: "run" }, { kind: "qa" }, { kind: "fotos" }]);
  assert.equal(r.notes.length, 2);
  assert.match(r.notes[1]!, /\(2\)/);
  assert.match(r.refused, /corta lo que no es una corrida|cuts what is not a run/);
  assert.deepEqual(restartSays([]).notes, []);
});

test("PLA-I82-17: scripts/restart.ts prints those lines, not the old refusal", () => {
  const s = read("scripts/restart.ts");
  assert.doesNotMatch(s, /un reinicio corta ese trabajo/);
  assert.match(s, /console\.log\(restartSays\(found\)\.refused\)/);
});
