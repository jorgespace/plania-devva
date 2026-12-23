// PLA-I116: finished work lives in one place, Publicar. Seen on Filmia's map on 2026-12-18 (fictional data here): two
// initiatives with every step merged into the test copy showed twice, inside «11 cambios listos para publicar» and as
// their own «listo · en fila» glyphs, while landed loose steps showed only inside the release.
// PLA-I116-1: an initiative whose steps all landed and ride in the release folds into Publicar; one that is not in the
// release says what it waits for. PLA-I116-2: Publicar lists and names its changes by initiative.
import assert from "node:assert/strict";
import { test } from "node:test";

const { cosasOf, landedOnly } = (await import(new URL("../ui/src/lib/cosas.ts", import.meta.url).href)) as Record<string, any>;
const { orbitasOf } = (await import(new URL("../ui/src/lib/orbitas.ts", import.meta.url).href)) as Record<string, any>;
const { publishRows, publishGroups, publishLine } = (await import(new URL("../ui/src/lib/publicar.ts", import.meta.url).href)) as Record<string, any>;
const { subOf } = (await import(new URL("../ui/src/components/orbitas/glifo.tsx", import.meta.url).href)) as Record<string, any>;

const etapa = (e: string) => ({ etapa: e, qa: null, holder: null, live: false, since: "2026-12-18T05:33:00Z", ci: null, reason: null });
const tk = (key: string, e: string) => ({ key, title: `Paso ${key}`, status: e === "integrado" ? "Merged" : e === "publicado" ? "Released" : "Ready", phase: 1, parent_key: null, etapa: etapa(e) });
const ini = (key: string, title: string, tickets: any[]) => ({ key, title, status: "Active", done: tickets.length, total: tickets.length, can_close: false, version: 3, tickets });
const project = (initiatives: any[]): any => ({
  slug: "filmia",
  title: "Filmia",
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 0, in_progress: 0 },
  tablero: { initiatives, loose: [], loose_done: 2, done_initiatives: [] },
  pedidos: [],
});
const release = (tickets: { key: string; title: string }[]) => ({
  id: "r1",
  project: "filmia",
  title: "11 cambios listos para publicar",
  kind: "release",
  options: null,
  actions: [],
  state: null,
  at: "2026-12-18T06:00:00Z",
  ref: null,
  detail: null,
  release: { from: "sandbox", into: "main", env: "prod", ahead: 11, tickets, open_checks: 0, before: 0 },
});
const all = (c: any) => c.grupos.flatMap((g: any) => g.cosas);

const juntos = ini("FIL-I83", "Que Ver juntos funcione de verdad", ["FIL-I83-1", "FIL-I83-2", "FIL-I83-3", "FIL-I83-4", "FIL-I83-5"].map((k) => tk(k, "integrado")));
const historial = ini("FIL-I81", "Tu historial al entrar a Buscar", ["FIL-I81-1", "FIL-I81-2", "FIL-I81-3", "FIL-I81-4"].map((k) => tk(k, "integrado")));
const shipping = [...juntos.tickets, ...historial.tickets, tk("FIL-84", "integrado"), tk("FIL-85", "integrado")].map((t) => ({ key: t.key, title: t.title }));

test("PLA-I116-1: initiatives whose steps all landed and ride in the release fold into Publicar, the only place they show", () => {
  const p = project([juntos, historial]);
  const c = cosasOf({ p, decisions: [release(shipping)], ficha: { ideas: [], promoted: [] } });
  const keys = all(c).map((x: any) => x.key);
  assert.deepEqual(keys, ["publicar"], "only the release is a thing: the two initiatives are inside it");
  assert.equal(c.abiertas, 1);
  // The orbits draw one glyph and count nothing «en fila».
  const o = orbitasOf(c, { now: Date.parse("2026-12-18T06:10:00Z"), paused: false, language: "es" });
  assert.deepEqual(o.puntos.filter((x: any) => !x.folded).map((x: any) => x.id), ["publicar"]);
  assert.equal(o.counts.queued, 0);
});

test("PLA-I116-1: an initiative still building stays on the map even when one of its steps rides in the release", () => {
  const building = ini("FIL-I90", "Algo a medias", [tk("FIL-I90-1", "integrado"), tk("FIL-I90-2", "lista")]);
  const c = cosasOf({ p: project([building]), decisions: [release([{ key: "FIL-I90-1", title: "Paso FIL-I90-1" }])], ficha: { ideas: [], promoted: [] } });
  assert.ok(all(c).some((x: any) => x.key === "FIL-I90"));
});

test("PLA-I116-1: a landed initiative not in the release says what it waits for, never «listo · en fila»", () => {
  const merged = ini("FIL-I81", "Tu historial al entrar a Buscar", [tk("FIL-I81-1", "integrado"), tk("FIL-I81-2", "integrado")]);
  const published = ini("FIL-I70", "Ya en producción", [tk("FIL-I70-1", "publicado"), tk("FIL-I70-2", "hecho")]);
  const c = cosasOf({ p: project([merged, published]), decisions: [], ficha: { ideas: [], promoted: [] } }, "es");
  const m = all(c).find((x: any) => x.key === "FIL-I81");
  const pub = all(c).find((x: any) => x.key === "FIL-I70");
  assert.ok(landedOnly(m) && landedOnly(pub));
  assert.equal(m.espera, "Sus pasos están hechos: espera publicarse.");
  assert.equal(pub.espera, "Ya está publicada: se cierra sola cuando sus pasos queden comprobados.");
  const o = orbitasOf(c, { now: Date.parse("2026-12-18T06:10:00Z"), paused: false, language: "es" });
  const sub = (id: string) => subOf(o.byId.get(id));
  assert.equal(sub("FIL-I81"), "por publicar");
  assert.equal(sub("FIL-I70"), "publicada · por cerrar");
  for (const x of o.puntos) assert.ok(!subOf(x).includes("listo"), `${x.id}: ${subOf(x)}`);
});

test("PLA-I116-2: Publicar groups its changes by initiative, then the loose ones; n still counts every change", () => {
  const g = publishGroups(shipping, [juntos, historial]);
  assert.deepEqual(g.initiatives, [
    { key: "FIL-I83", title: "Que Ver juntos funcione de verdad", steps: 5 },
    { key: "FIL-I81", title: "Tu historial al entrar a Buscar", steps: 4 },
  ]);
  assert.deepEqual(g.loose.map((t: any) => t.key), ["FIL-84", "FIL-85"]);
  const rows = publishRows({ tickets: shipping, extra: [{ title: "Cambio sin ticket", reviewed: false }] }, 4, [juntos, historial]);
  assert.equal(rows.n, 12, "every change still counts");
  assert.deepEqual(
    rows.shown.map((x: any) => [x.title, x.steps ?? null, x.reviewed]),
    [
      ["Que Ver juntos funcione de verdad", 5, true],
      ["Tu historial al entrar a Buscar", 4, true],
      ["Paso FIL-84", null, true],
      ["Paso FIL-85", null, true],
      ["Cambio sin ticket", null, false],
    ],
  );
  assert.equal(rows.unreviewed, 1);
  // Without the board (Lanzar, older callers) the list stays flat, as before.
  assert.equal(publishRows({ tickets: shipping }, Infinity).shown.length, 11);
});

test("PLA-I116-2: the Publicar glyph's line names up to two initiatives and how many more changes", () => {
  assert.equal(publishLine({ tickets: shipping }, [juntos, historial], "es"), "Lleva «Que Ver juntos funcione de verdad», «Tu historial al entrar a Buscar» y 2 más.");
  assert.equal(publishLine({ tickets: juntos.tickets.map((t: any) => ({ key: t.key, title: t.title })) }, [juntos], "es"), "Lleva «Que Ver juntos funcione de verdad».");
  assert.equal(publishLine({ tickets: shipping }, [], "es"), null, "no initiative: the server's own line stays");
  const c = cosasOf({ p: project([juntos, historial]), decisions: [release(shipping)], ficha: { ideas: [], promoted: [] } }, "es");
  assert.equal(all(c)[0].espera, "Lleva «Que Ver juntos funcione de verdad», «Tu historial al entrar a Buscar» y 2 más.");
});
