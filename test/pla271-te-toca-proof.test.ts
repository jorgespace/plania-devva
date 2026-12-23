// PLA-271 (guided test): the new screen's delivery card. It showed no photos, no test copy and no counts, and a «Hacerlo
// ya» delivery sat under «Siempre me pregunta» tagged as a publish although its Aceptar only takes it into the test copy.
// Pure: ui/src/lib (pantalla, pantalla-prueba, pantalla-words) and the server's deliveryFixed, fed plain objects.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify } from "../src/asking/kinds.js";
import { deliveryFixed } from "../src/screen/read.js";

const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const s = await load("lib/pantalla.ts");
const prueba = await load("lib/pantalla-prueba.ts");
const { PANTALLA_WORDS } = await load("lib/pantalla-words.ts");
const es = PANTALLA_WORDS.es;
const KEYISH = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+/;

test("PLA-271: a delivery counts as «releases» only when it touches a deploy file, never from its work type or its words", () => {
  const ops = classify({ workType: "ops", cambio: null, title: "Pon el botón Entrar en verde oscuro", files: ["src/panel/boton.tsx"] });
  assert.ok(ops.fixed.includes("releases"), "the landing rules still count it");
  assert.deepEqual(deliveryFixed(ops), []);
  const words = classify({ workType: "code", cambio: "se_ve", title: "Publicar el aviso en la portada", files: ["src/home.tsx"] });
  assert.deepEqual(deliveryFixed(words), []);
  const file = classify({ workType: "code", cambio: "no_se_ve", title: "Ajusta el flujo", files: [".github/workflows/deploy.yml"] });
  assert.deepEqual(deliveryFixed(file), ["releases"]);
  const pay = classify({ workType: "ops", cambio: null, title: "Cobrar con tarjeta", files: ["src/pay.ts"] });
  assert.deepEqual(deliveryFixed(pay), ["payments"], "the other fixed kinds are untouched");
});

test("PLA-271: a delivery card is never told it publishes; Publicar keeps its own line", () => {
  const card = { kind: "siempre", id: "m-1", project: "mic", project_title: "Micasa", key: "MIC-12", title: "Ajusta el flujo", fixed: ["releases"], actions: ["fusionar", "cambios"], tests: { pass: 617, fail: 0 } };
  const v = s.siempreCard(card, "es");
  assert.deepEqual(v.why, [es.deliveryReleases]);
  assert.doesNotMatch(v.why.join(" "), /Publica o despliega/);
  assert.match(v.why[0], /copia de prueba/);
  assert.equal(s.peekOf(card, "es").tag, es.tagDeliveryReleases);
  assert.equal(es.fixedWhy.releases, "Publica o despliega: siempre te pregunta.", "Publicar's card still says it");
  assert.match(PANTALLA_WORDS.en.deliveryReleases, /test copy/);
});

test("PLA-270: a delivery card carries its test counts, in plain words", () => {
  const card = { kind: "listo", id: "m-2", project: "mic", project_title: "Micasa", key: "MIC-13", title: "Pon el botón verde (MIC-13)", actions: ["fusionar", "cambios"], preview_url: null, tests: { pass: 617, fail: 0 } };
  assert.equal(s.listoCard(card, "es").tests, "617 pasan · 0 fallan");
  assert.equal(s.listoCard({ ...card, tests: { pass: 1, fail: 1 } }, "es").tests, "1 pasa · 1 falla");
  assert.equal(s.listoCard({ ...card, tests: null }, "es").tests, null);
  assert.equal(s.listoCard({ ...card, tests: { pass: null, fail: null } }, "es").tests, null);
  assert.equal(s.listoCard(card, "en").tests, "617 pass · 0 fail");
  assert.doesNotMatch(s.listoCard(card, "es").title, KEYISH);
});

// PLA-I109-3: the card shows the first photo of the change (desktop first), framed on the part that changed.
const foto = (id: string, viewport: string) => ({ id, key: "login", label: "Entrar al panel", path: "/login", viewport, image_url: `/${id}.png`, width: 1440, height: 2000, part: { x: 0, y: 900, w: 1440, h: 200 }, current: true });
const LIVE = { phase: "live", port: 4100, url: "http://copia.local:4100", error: null, key: null, branch: null, commit: null };

test("PLA-271: the card shows the photo of the change when there is one, with «Ver las fotos del cambio» and the live copy", () => {
  const v = prueba.deliveryProof({ mira: [foto("p", "phone"), foto("d", "desktop")], entrega: LIVE }, "es");
  assert.equal(v.foto.id, "d", "the desktop photo first");
  assert.equal(v.label, "Entrar al panel");
  assert.equal(v.see, "Ver las fotos del cambio");
  assert.deepEqual(v.live, { url: "http://copia.local:4100", label: "Pruébala en vivo" });
  assert.equal(prueba.deliveryProof({ mira: [foto("p", "phone")], entrega: null }, "en").see, "See the pictures of the change");
});

test("PLA-271: with no photos the card still offers the live copy; nothing otherwise", () => {
  const a = prueba.deliveryProof({ mira: [], entrega: LIVE }, "es");
  assert.deepEqual([a.foto, a.see, a.live.label], [null, null, "Pruébala en vivo"]);
  const off = prueba.deliveryProof({ mira: [], entrega: { ...LIVE, phase: "starting" } }, "es");
  assert.deepEqual(off, { foto: null, label: null, see: null, live: null }, "a copy still starting is not offered");
  assert.deepEqual(prueba.deliveryProof(null, "es"), { foto: null, label: null, see: null, live: null });
});
