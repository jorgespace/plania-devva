// PLA-I3-18: Producto's words and pure logic (ui/src/lib/producto.ts, ui/src/lib/producto-words.ts), with no browser and
// no store: a tile's colour word, «38 de 40» and its clip date; opening a part lists only red and amber and this week's
// changes; search in the owner's own words, accents aside; «Copia de prueba»; and check 4: plain Spanish, no ticket key,
// branch name or file path reaches any string, even when the facts are full of them.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as m from "../ui/src/lib/producto.js";
import { PRODUCTO_WORDS } from "../ui/src/lib/producto-words.js";
import type { CopiasRead, Copia } from "../ui/src/lib/cuarto.js";

const KEYLIKE = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+/;
const BRANCHLIKE = /\bjl\/|\bfeat\/|\bplania2\b|\bplania\/|borrador\//;
const PATHLIKE = /\bsrc\/|\bui\/|\.tsx?\b|\.sql\b/;

const b = (id: string, text: string, color: m.MapColor, reason: m.MapReason): m.MapBehaviourFacts => ({ id, text, color, reason });
const part = (over: Partial<m.PartFacts> = {}): m.PartFacts => ({
  id: "p1",
  kind: "part",
  name: "Agenda de visitas (MIC-I7) jl/agenda-7",
  color: "rojo",
  green: 38,
  total: 40,
  last_clip_at: "2026-12-01T15:00:00Z",
  behaviours: [
    b("b1", "Cuando guardo una visita, la veo en la agenda (MIC-12)", "verde", "works"),
    b("b2", "Cuando cambio la hora, me llega el aviso feat/avisos-2", "rojo", "broken"),
    b("b3", "Cuando borro una visita (ver src/agenda/borrar.ts), desaparece", "ambar", "no_scenario"),
    b("b4", "Cuando abro el lunes veo las visitas", "ambar", "stale"),
  ],
  changes: [
    { behaviour_id: "b2", text: "Cuando cambio la hora, me llega el aviso feat/avisos-2", kind: "broken", at: "2026-12-02T10:00:00Z" },
    { behaviour_id: "b3", text: "Cuando borro una visita (ver src/agenda/borrar.ts), desaparece", kind: "approved", at: "2026-12-01T10:00:00Z" },
  ],
  ...over,
});
const read = (parts: m.PartFacts[]): m.MapRead => ({ now: "2026-12-03T12:00:00Z", projects: [{ slug: "micasa", title: "MiCasa (MIC-1)", parts }] });

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

test("PLA-I3-19: the simulated users' number on a tile, in Spanish and English, beside the colour and never in it", () => {
  const es = m.tileView(part({ people: { reached: 7, total: 10 } }), "es", "UTC");
  assert.equal(es.people, "7 de 10 personas lo logran");
  assert.equal(m.tileView(part({ people: { reached: 1, total: 1 } }), "es").people, "1 de 1 persona lo logra");
  assert.equal(m.tileView(part({ people: { reached: 0, total: 3 } }), "es").people, "0 de 3 personas lo logran");
  assert.equal(m.tileView(part({ people: { reached: 7, total: 10 } }), "en").people, "7 of 10 people make it");
  assert.equal(m.tileView(part({ people: { reached: 1, total: 1 } }), "en").people, "1 of 1 person makes it");
  assert.equal(m.tileView(part({ people: { reached: 0, total: 0 } }), "es").people, null, "no walk yet: nothing shown");
  assert.equal(m.tileView(part({ people: null }), "es").people, null);
  // The colour is the behaviours' alone: every one reaching the goal leaves a red part red, none leaves a green one green.
  assert.equal(m.tileView(part({ color: "rojo", people: { reached: 10, total: 10 } }), "es").colorWord, "Se rompió");
  assert.equal(m.tileView(part({ color: "verde", people: { reached: 0, total: 10 } }), "es").colorWord, "Funciona");
  for (const s of [es.people!, m.tileView(part({ people: { reached: 2, total: 5 } }), "en").people!]) assert.ok(!KEYLIKE.test(s) && !BRANCHLIKE.test(s) && !PATHLIKE.test(s));
});

test("a tile: plain name, one colour word, «38 de 40» and the last clip's date; room left for the users' number", () => {
  const t = m.tileView(part(), "es", "UTC");
  assert.equal(t.name, "Agenda de visitas");
  assert.equal(t.colorWord, "Se rompió");
  assert.equal(t.tone, "bad");
  assert.equal(t.count, "38 de 40");
  assert.equal(t.clip, "Último video: 1 dic");
  assert.equal(t.kind, null);
  assert.equal(t.people, null);
  assert.equal(m.tileView(part({ color: "verde" }), "es").colorWord, "Funciona");
  assert.equal(m.tileView(part({ color: "ambar" }), "es").colorWord, "Sin revisar");
  assert.equal(m.tileView(part({ last_clip_at: null }), "es").clip, "Sin video todavía");
  assert.equal(m.tileView(part({ kind: "goal", total: 0, green: 0, behaviours: [] }), "es").count, "Sin pruebas todavía");
  assert.equal(m.tileView(part({ kind: "goal" }), "es").kind, "Meta");
  const marca = m.tileView(part({ kind: "marca", name: "", color: "ambar", total: 0, green: 0, behaviours: [] }), "es");
  assert.deepEqual([marca.name, marca.kind, marca.colorWord], ["Marca", "Marca", "Sin revisar"]);
  const en = m.tileView(part(), "en", "UTC");
  assert.deepEqual([en.colorWord, en.count, en.clip], ["Broke", "38 of 40", "Last clip: Dec 1"]);
});

test("the colour rules: the worst behaviour wins, nothing is amber, never green", () => {
  assert.equal(m.worstColor(["verde", "ambar", "verde"]), "ambar");
  assert.equal(m.worstColor(["verde", "rojo", "ambar"]), "rojo");
  assert.equal(m.worstColor(["verde"]), "verde");
  assert.equal(m.worstColor([]), "ambar");
});

test("check 3: opening a part lists only its red and amber behaviours (red first) and this week's changes", () => {
  const d = m.partDetail(part(), "es", "UTC");
  assert.deepEqual(
    d.attention.map((x) => x.id),
    ["b2", "b3", "b4"],
  );
  assert.equal(
    d.attention.some((x) => x.id === "b1"),
    false,
  );
  assert.deepEqual(
    d.attention.map((x) => x.why),
    ["Se rompió: la última prueba falló.", "Todavía no tiene prueba.", "El código cambió después de la última prueba."],
  );
  assert.deepEqual(d.changes, ["Se rompió «Cuando cambio la hora, me llega el aviso».", "Aprobaste «Cuando borro una visita (ver), desaparece»."]);
  assert.equal(d.attentionEmpty, null);
  assert.equal(d.changesEmpty, null);
  const ok = m.partDetail(part({ color: "verde", green: 1, total: 1, behaviours: [b("b1", "Veo la agenda", "verde", "works")], changes: [] }), "es");
  assert.deepEqual([ok.attention.length, ok.attentionEmpty, ok.changesEmpty], [0, "Todo lo de esta parte funciona.", "Nada cambió esta semana."]);
  const goal = m.partDetail(part({ kind: "goal", color: "ambar", green: 0, total: 0, behaviours: [], changes: [] }), "es");
  assert.equal(goal.why, "Ninguna prueba cubre esta meta todavía: queda sin revisar.");
  assert.equal(goal.attentionEmpty, null);
  assert.equal(m.partDetail(part({ kind: "marca", color: "ambar", green: 0, total: 0, behaviours: [], changes: [] }), "es").why, "Ninguna prueba revisa la marca todavía: queda sin revisar.");
});

test("search: the owner's own words over part names and behaviour texts, accents and case aside", () => {
  const r = read([part(), part({ id: "p2", name: "Favoritas", color: "verde", behaviours: [b("f1", "Cuando marco una casa, aparece en favoritas", "verde", "works")], changes: [] })]);
  const ids = (q: string) => m.mapView(r, q, "es").projects.flatMap((p) => p.tiles.map((t) => t.id));
  assert.deepEqual(ids(""), ["p1", "p2"]);
  assert.deepEqual(ids("AGENDA"), ["p1"]);
  assert.deepEqual(ids("aviso hora"), ["p1"]);
  assert.deepEqual(ids("casá"), ["p2"]);
  assert.deepEqual(ids("Favorítas"), ["p2"]);
  assert.deepEqual(ids("visita"), ["p1"]);
  // A match inside a green behaviour shows what it says on the tile.
  const tile = m.mapView(r, "guardo", "es").projects[0]!.tiles[0]!;
  assert.deepEqual(tile.matched, ["Dice: «Cuando guardo una visita, la veo en la agenda»"]);
  const none = m.mapView(r, "pagos", "es");
  assert.deepEqual([none.projects.length, none.empty], [0, "Nada en tu producto dice «pagos»."]);
  // A key or a branch is not something the owner searches by: it was never in the words.
  assert.deepEqual(ids("MIC-12"), []);
  assert.equal(m.fold("  Árbol   ÑANDÚ "), "arbol nandu");
});

test("the map's order: parts worst first, then goals, then the brand; an empty store says how parts appear", () => {
  const parts = [
    part({ id: "m", kind: "marca", name: "", color: "ambar" }),
    part({ id: "g", kind: "goal", name: "Meta", color: "rojo" }),
    part({ id: "v", name: "Verde", color: "verde" }),
    part({ id: "r", name: "Roja", color: "rojo" }),
    part({ id: "a", name: "Ámbar", color: "ambar" }),
  ];
  assert.deepEqual(
    m.mapView(read(parts), "", "es").projects[0]!.tiles.map((t) => t.id),
    ["r", "a", "v", "g", "m"],
  );
  const empty = m.mapView({ now: "x", projects: [] }, "", "es");
  assert.equal(empty.empty, "Todavía no hay partes. Aparecen cuando apruebas cómo debe funcionar un cambio y su prueba pasa.");
  assert.equal(m.mapView(undefined, "", "es").empty, empty.empty);
});

test("«Copia de prueba»: the test copy's own address when it answers, else Máquinas where it is turned on", () => {
  const copia = (over: Partial<Copia>): Copia => ({ id: "inicio", kind: "inicio", key: null, title: "x", status: null, branch: "sandbox", phase: "off", managed: true, port: 4100, url: "http://localhost:4100", started_at: null, error: null, detail: null, keep: false, database: null, worktree: null, made: true, ...over });
  const r = (c: Copia[], configured = true): CopiasRead => ({ project: "micasa", configured, own_bases: false, no_code: false, copias: c });
  assert.deepEqual(m.copiaLink(r([copia({ phase: "live" })]), "/ceo?proyecto=micasa&t=maquinas", "es"), { label: "Abrir la copia de prueba", href: "http://localhost:4100", external: true });
  assert.deepEqual(m.copiaLink(r([copia({ phase: "off" })]), "/ceo?proyecto=micasa&t=maquinas", "es"), { label: "Encender la copia de prueba en Máquinas", href: "/ceo?proyecto=micasa&t=maquinas", external: false });
  // An initiative's own copy is not the product's test copy.
  assert.equal(m.copiaLink(r([copia({ id: "MIC-I7", kind: "iniciativa", key: "MIC-I7", phase: "live", url: "http://localhost:4200" })]), "/m", "es").href, "/m");
  assert.deepEqual(m.copiaLink(r([], false), "/m", "es"), { label: "Esta app todavía no tiene copia de prueba en esta Mac.", href: null, external: false });
  assert.equal(m.copiaLink(undefined, "/m", "en").label, "Turn on the test copy in Machines");
});

test("check 4: every string the builders make is plain words: no ticket key, branch name or file path, in both languages", () => {
  const facts = read([
    part(),
    part({ id: "g", kind: "goal", name: "Meta MIC-I9 de jl/goals-2 en src/goals.ts", color: "ambar", total: 0, green: 0, behaviours: [], changes: [] }),
    part({ id: "m", kind: "marca", name: "MIC-3 borrador/x", color: "ambar", total: 0, green: 0, behaviours: [], changes: [] }),
  ]);
  for (const language of ["es", "en"] as const) {
    const all = [
      ...strings(m.mapView(facts, "", language, "UTC")),
      ...strings(m.mapView(facts, "visita", language, "UTC")),
      ...strings(m.mapView(facts, "pagos MIC-3", language, "UTC")),
      ...facts.projects[0]!.parts.flatMap((p) => strings(m.partDetail(p, language, "UTC"))),
      ...strings(m.copiaLink(undefined, "", language)),
    ].filter((s) => !/^(p1|g|m|b\d)$/.test(s) && !s.startsWith("/"));
    for (const s of all) {
      assert.doesNotMatch(s, KEYLIKE, s);
      assert.doesNotMatch(s, BRANCHLIKE, s);
      assert.doesNotMatch(s, PATHLIKE, s);
    }
    assert.ok(all.length > 20);
  }
  assert.equal(m.mapLine("Arreglar src/screen/read.ts y ui/x"), "Arreglar y");
  assert.equal(m.mapLine("Ver docs/screen.md (MIC-4) en jl/x-1"), "Ver en");
  assert.equal(m.mapLine("Pagar la mitad y/o todo"), "Pagar la mitad y/o todo", "a slash in plain words stays");
});

test("check 4: Spanish and English have the same words, and the Spanish has no English or internal terms", () => {
  const es = strings(Object.values(PRODUCTO_WORDS.es).map((v) => (typeof v === "function" ? (v as (...a: unknown[]) => string)("x", 1) : v)));
  const flat = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? flat(v).map((x) => `${k}.${x}`) : [k]));
  assert.deepEqual(flat(PRODUCTO_WORDS.es).sort(), flat(PRODUCTO_WORDS.en).sort());
  for (const s of es) {
    assert.doesNotMatch(s, /\b(scenario|check|behaviour|branch|sandbox|ticket|commit|test copy|gate)\b/i, s);
    assert.doesNotMatch(s, KEYLIKE, s);
  }
  const fns = PRODUCTO_WORDS.es.change;
  assert.equal(fns.fixed("Veo la agenda"), "Se arregló «Veo la agenda».");
  assert.equal(fns.proven("Veo la agenda"), "Quedó probado «Veo la agenda».");
});
