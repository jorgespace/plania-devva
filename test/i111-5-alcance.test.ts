// PLA-I111-5 («La ruta a medida»: what reaches the owner), the pure parts: an initiative of only internal steps needs
// no look (ownerLooks), lands on green with no review (landingDecision), the summary counts its internal steps, and
// «Lo que alcanza» draws the app's parts as named tiles with words. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { ownerLooks } = await import("../src/asking/at-end.js");
const { landingDecision } = await import("../src/api/landing.js");
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const { alcanceView } = await load("lib/lo-que-alcanza.ts");
const { internosLine } = await load("lib/al-final.ts");

test("ownerLooks: only a set of no_se_ve steps with no route mismatch needs no look", () => {
  assert.equal(ownerLooks([{ cambio: "no_se_ve" }, { cambio: "no_se_ve" }]), false);
  assert.equal(ownerLooks([{ cambio: "no_se_ve" }, { cambio: "se_ve" }]), true);
  assert.equal(ownerLooks([{ cambio: "se_comporta" }]), true, "a behaviour is tried by him");
  assert.equal(ownerLooks([{ cambio: null }]), true, "a step finish could not read is not assumed invisible");
  assert.equal(ownerLooks([{ cambio: "no_se_ve", mismatch: true }]), true, "a route that turned out wrong is shown");
});

test("landing: only internal steps land on green checks with no review card; anything else is asked as before", () => {
  const s = (by: string) => ({ status: "In review", accepted: { commit: "a".repeat(40), by } });
  const base = { steps: [s("auto"), s("auto")], closeCleared: true, pr: true, ci: "success", revision: "por_modulo" as const, review: "none" as const, paused: false };
  assert.deepEqual(landingDecision(base), { do: "ask" });
  assert.deepEqual(landingDecision({ ...base, nothingToSee: true }), { do: "land", by: "auto" });
  assert.deepEqual(landingDecision({ ...base, nothingToSee: true, paused: true }), { do: "wait", why: "paused" });
  assert.deepEqual(landingDecision({ ...base, nothingToSee: true, ci: "failure" }), { do: "wait", why: "ci" }, "never over red checks");
  assert.deepEqual(landingDecision({ ...base, nothingToSee: true, review: "open" }), { do: "wait", why: "review_open" }, "a review already asked stands");
  assert.deepEqual(landingDecision({ ...base, nothingToSee: true, closeCleared: false }), { do: "wait", why: "close" });
  // Under «Al final» too.
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", steps: [s("po")], nothingToSee: true }), { do: "land", by: "auto" });
});

test("the summary counts the internal steps that went in by themselves", () => {
  assert.equal(internosLine([{ internal: true, sola_at: "x" }, { internal: true, sola_at: "y" }, { internal: true, sola_at: "z" }, { internal: false, sola_at: "w" }]), "3 pasos internos entraron solos: no cambian nada que veas y sus comprobaciones pasaron.");
  assert.equal(internosLine([{ internal: true, sola_at: "x" }]), "1 paso interno entró solo: no cambia nada que veas y sus comprobaciones pasaron.");
  assert.equal(internosLine([{ internal: true, sola_at: null }]), null, "accepted by him: not counted");
  assert.equal(internosLine(null), null);
});

test("«Lo que alcanza»: named tiles with their words, what changes first, one line for the kind of step", () => {
  assert.equal(alcanceView(null), null, "no map read: nothing drawn");
  assert.equal(alcanceView({ parts: [] }), null);
  // PasoVisible.
  const visible = alcanceView({
    parts: [
      { name: "Clientas", screens: 6, changed: 0 },
      { name: "Agenda", screens: 22, changed: 1 },
      { name: "Panel", screens: 4, changed: 0, shown: true },
      { name: "Pagos", screens: 3, changed: 0, maybe: true },
    ],
  }) as Json;
  assert.equal(visible.title, "Lo que alcanza");
  assert.deepEqual(
    visible.tiles.map((t: Json) => [t.name, t.state, t.words]),
    [
      ["Agenda", "cambia", "cambia 1 de 22"],
      ["Pagos", "puede", "puede cambiar"],
      ["Panel", "muestra", "muestra · igual"],
      ["Clientas", "sin_tocar", "sin tocar"],
    ],
  );
  assert.equal(visible.line, "Cambia una parte de la app; el resto queda igual.");
  assert.equal(visible.tiles[0].tip, "El paso cambia una pantalla de las 22 de «Agenda».");
  // PasoBase: a shared file, nothing changed on purpose.
  const base = alcanceView({ parts: [{ name: "Agenda", screens: 22, changed: 0, maybe: true }, { name: "Clientas", screens: 6, changed: 0, maybe: true }] }) as Json;
  assert.equal(base.line, "Toca algo compartido: 2 partes pueden cambiar sin ser su objetivo.");
  // PasoInterno.
  const interno = alcanceView({ parts: [{ name: "Agenda", screens: 22, changed: 0 }] }) as Json;
  assert.equal(interno.line, "No alcanza ninguna pantalla: cambia lo que no se ve.");
  assert.deepEqual(interno.tiles.map((t: Json) => t.words), ["sin tocar"]);
  // Never a dot: every tile has a name and words.
  for (const t of visible.tiles) assert.ok(t.name && t.words);
});
