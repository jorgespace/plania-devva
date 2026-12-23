// PLA-I90-1 (PLA-IDEA42): a project's Panel as orbits (ui/src/lib/orbitas.ts), pure. Fictional data: a shop with an
// initiative being built, a stopped loose step, a request just made, an idea in design, a queued initiative and a
// delivery waiting on the owner.
import assert from "node:assert/strict";
import { test } from "node:test";

const load = async (rel: string) => (await import(new URL(`../ui/src/${rel}`, import.meta.url).href)) as Record<string, any>;
const { cosasOf } = await load("lib/cosas.ts");
const orb = await load("lib/orbitas.ts");
const { ORBITAS } = await load("lib/orbitas-words.ts");

const NOW = Date.parse("2026-12-04T12:00:00Z");
const H = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const etapa = (e: string, over: Record<string, unknown> = {}) => ({ etapa: e, qa: null, holder: null, live: false, since: H(30), ci: null, reason: null, ...over });
const tk = (key: string, e: string, over: Record<string, unknown> = {}, et: Record<string, unknown> = {}) => ({ key, title: `Paso ${key}`, status: "Ready", phase: 1, parent_key: null, etapa: etapa(e, et), ...over });
const ini = (key: string, tickets: any[], over: Record<string, unknown> = {}) => ({
  key,
  title: `Iniciativa ${key}`,
  status: "Active",
  done: tickets.filter((t) => ["hecho", "publicado", "integrado"].includes(t.etapa.etapa)).length,
  total: tickets.length,
  tickets,
  ...over,
});
const member = (agent: string, role: string, ticket: string | null = null) => ({ agent, role, template: role, state: ticket ? "running" : "idle", now: ticket ? { ticket, since: H(0.1), run_id: `run-${agent}` } : null, last: null, produced: null, waiting: null });
const project = (over: Record<string, unknown> = {}): any => ({
  slug: "tienda",
  title: "Tienda",
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [member("po-tienda", "product-owner"), member("taller-tienda", "taller", "TND-3"), member("artist-tienda", "artist", "TND-IDEA4")],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 0, in_progress: 0 },
  tablero: { initiatives: [], loose: [], loose_done: 0, done_initiatives: [] },
  pedidos: [],
  ...over,
});
const fIdea = (key: string, over: Record<string, unknown> = {}) => ({ key, title: `Idea ${key}`, stage: "idea", waits: null, updated_at: H(2), docs: { Idea: null, Research: null, Design: null, Plan: null }, summary: "", unseen: 0, promoted_to: null, origin: null, stop: null, state: null, guardada: false, question: null, ...over });
const delivery = (id: string, ref: string) => ({ id, project: "tienda", title: `Entrega ${ref}`, kind: "deliverable", options: null, actions: ["aceptar", "cambios"], state: null, at: H(0.3), ref, detail: null });

const shop = (over: Record<string, unknown> = {}) => {
  const p = project({
    tablero: {
      initiatives: [
        // Being built: two steps done, the third under construction right now.
        ini("TND-I1", [tk("TND-1", "hecho"), tk("TND-2", "hecho"), tk("TND-3", "construyendo", {}, { live: true, since: H(0.1) }), tk("TND-4", "lista"), tk("TND-5", "lista")]),
        // Queued: four steps, none taken yet.
        ini("TND-I2", [tk("TND-6", "despues", { status: "Backlog" }), tk("TND-7", "despues", { status: "Backlog" }), tk("TND-8", "despues", { status: "Backlog" }), tk("TND-9", "despues", { status: "Backlog" })], { status: "Planning" }),
        // Its last step waits for the owner's acceptance.
        ini("TND-I3", [tk("TND-10", "hecho"), tk("TND-11", "hecho"), tk("TND-12", "te_toca", { status: "In review" })]),
      ],
      loose: [tk("TND-20", "bloqueado", { title: "Fecha en recibos" }, { reason: "Falta una llave", since: H(50) })],
      loose_done: 3,
      loose_done_title: "Arreglo del logo",
      done_initiatives: [
        { key: "TND-I0", title: "Catálogo", done_at: H(24 * 6) },
        { key: "TND-I9", title: "Carrito", done_at: H(24 * 20) },
      ],
    },
    pedidos: [{ key: "TND-IDEA5", title: "Compartir la lista", stop: "buzon", state: "cola", who: "product-owner", images: 0, understood: null, question: null, guardada: false, at: H(0.05) }],
    ...over,
  });
  const ficha = { ideas: [fIdea("TND-IDEA4", { stage: "design", stop: "diseno", state: "trabajando", title: "Recordatorios" }), fIdea("TND-IDEA5", { origin: "owner", stop: "buzon", state: "cola", updated_at: H(0.05) })], promoted: [] };
  return { p, ficha, decisions: [delivery("d1", "TND-12")] };
};

const read = (over: Record<string, unknown> = {}, paused = false) => {
  const { p, ficha, decisions } = shop(over);
  const cosas = cosasOf({ p, decisions, ficha }, "es");
  return { cosas, o: orb.orbitasOf(cosas, { now: NOW, paused, language: "es" }) };
};
const at = (o: any, key: string) => o.puntos.find((p: any) => p.cosa?.key === key);

test("I90-1 #1: ring, angle, size, state and steps for each kind of thing", () => {
  const { o } = read();
  const building = at(o, "TND-I1");
  assert.equal(building.ring, "now");
  assert.equal(building.estado, "moving");
  assert.equal(building.forma, "initiative");
  assert.deepEqual(building.pasos.map((x: any) => x.s), ["done", "done", "now", "next", "next"]);
  assert.equal(building.done, 2);
  assert.equal(building.size, orb.sizeOf("now"));
  assert.equal(building.trail, 60, "moved six minutes ago: the longest tail");

  const queued = at(o, "TND-I2");
  assert.equal(queued.ring, "next");
  assert.equal(queued.forma, "initiative");
  assert.equal(queued.estado, "queued", "parked in Backlog is grey, not red");
  assert.ok(queued.size < building.size + 1);

  const stopped = at(o, "TND-20");
  assert.equal(stopped.ring, "next");
  assert.equal(stopped.estado, "stopped");
  assert.equal(stopped.forma, "step");
  assert.equal(stopped.stoppedDays, 2);
  assert.equal(stopped.trail, 0);

  const request = at(o, "TND-IDEA5");
  assert.equal(request.ring, "idea");
  assert.equal(request.estado, "new");
  assert.equal(request.forma, "new");

  const idea = at(o, "TND-IDEA4");
  assert.equal(idea.ring, "idea");
  assert.equal(idea.estado, "moving");
  assert.equal(idea.forma, "idea");
  assert.deepEqual(idea.pasos.map((x: any) => x.s), ["done", "done", "now", "next", "next"], "understood, researched, now in design");
  // The angle is how far inside its ring: an idea in design stands past the middle of the outer ring.
  assert.ok(idea.angle > 180 && idea.angle < 300, String(idea.angle));
  for (const p of o.puntos) assert.ok(p.angle >= 0 && p.angle < 360, `${p.id} ${p.angle}`);
});

test("I90-1 #2: what waits on the owner stays on its ring, in amber, and «Te toca» lists it in the list's own order", () => {
  const { cosas, o } = read();
  const toca = cosas.grupos.find((g: any) => g.grupo === "toca").cosas.map((c: any) => c.key);
  assert.deepEqual(o.toca.map((c: any) => c.key), toca);
  const owner = o.puntos.filter((p: any) => p.estado === "owner");
  assert.deepEqual(owner.map((p: any) => p.cosa.key).sort(), [...toca].sort(), "every owner thing is a glyph on its ring");
  assert.ok(owner.some((p: any) => p.cosa.key === "TND-I3"));
  for (const p of owner) assert.ok(orb.RINGS.includes(p.ring) && p.angle >= 0 && p.angle < 360);
  assert.equal(o.first, owner.find((p: any) => p.cosa.key === toca[0]).id, "the first owner thing is first");
});

test("I90-1 #3: a crowded project folds past six per ring and no two glyphs on a ring touch", () => {
  const many = Array.from({ length: 12 }, (_, i) => ini(`TND-I${30 + i}`, [tk(`TND-${100 + i * 2}`, "despues", { status: "Backlog" }), tk(`TND-${101 + i * 2}`, "despues", { status: "Backlog" })], { status: "Planning" }));
  const loose = Array.from({ length: 6 }, (_, i) => tk(`TND-${200 + i}`, "construyendo", {}, { live: true, since: H(1) }));
  const ideas = Array.from({ length: 9 }, (_, i) => fIdea(`TND-IDEA${40 + i}`, { stop: "entendido", state: "quieta" }));
  const { p, ficha, decisions } = shop();
  p.tablero.initiatives.push(...many);
  p.tablero.loose.push(...loose);
  ficha.ideas.push(...(ideas as any[]));
  const cosas = cosasOf({ p, decisions, ficha }, "es");
  assert.ok(cosas.abiertas >= 25, String(cosas.abiertas));
  const o = orb.orbitasOf(cosas, { now: NOW, paused: false, language: "es" });
  for (const ring of orb.RINGS) {
    const on = o.puntos.filter((x: any) => x.ring === ring);
    assert.ok(on.length <= orb.RING_CAP, `${ring}: ${on.length}`);
    const cluster = on.find((x: any) => x.folded);
    if (cluster) assert.equal(cluster.title, `+${cluster.folded.length}`);
    const circ = 2 * Math.PI * orb.RADIUS[ring];
    const sorted = [...on].sort((a: any, b: any) => a.angle - b.angle);
    sorted.forEach((a: any, i: number) => {
      const b = sorted[(i + 1) % sorted.length];
      if (a === b) return;
      const gap = ((b.angle - a.angle + 360) % 360) * (circ / 360);
      assert.ok(gap + 0.5 >= (a.size + b.size) / 2, `${ring}: ${a.id} and ${b.id} are ${gap.toFixed(1)} px apart`);
    });
  }
  // Everything open is somewhere: on a ring or in a cluster.
  const shown = o.puntos.reduce((s: number, x: any) => s + (x.folded ? x.folded.length : 1), 0);
  assert.equal(shown, cosas.grupos.reduce((s: number, g: any) => s + g.cosas.length, 0));
});

test("I90-1 #4: the sentence and the totals are the list's, in both languages; paused and empty", () => {
  const { cosas, o } = read();
  const n = (g: string) => cosas.grupos.find((x: any) => x.grupo === g).cosas.length;
  assert.equal(o.counts.total, cosas.abiertas);
  assert.equal(o.counts.owner, n("toca"));
  assert.equal(o.counts.moving, n("mueve") - cosas.grupos.find((x: any) => x.grupo === "mueve").cosas.filter((c: any) => orb.estadoOf(c, orb.ringOf(c)) === "new").length);
  assert.equal(o.counts.moving + o.counts.owner + o.counts.stopped + o.counts.queued + o.counts.ideas, cosas.grupos.reduce((s: number, g: any) => s + g.cosas.length, 0));
  assert.equal(o.core, o.counts.moving);
  const es = ORBITAS.es.frase(o.frase, "Tienda");
  assert.equal(es.main + es.owner + es.stopped, `${o.counts.moving} en marcha · 1 te espera · 1 parado`);
  const en = ORBITAS.en.frase(o.frase, "Tienda");
  assert.equal(en.main + en.owner + en.stopped, `${o.counts.moving} under way · 1 waiting on you · 1 stopped`);

  const paused = read({}, true).o;
  assert.equal(paused.frase.main, "paused");
  assert.equal(paused.core, 0);
  assert.ok(paused.puntos.every((x: any) => x.trail === 0), "nothing trails while paused");
  const pz = ORBITAS.es.frase(paused.frase, "Tienda");
  assert.equal(pz.main + pz.owner + pz.stopped, "Tienda está en pausa · 1 te espera");

  const empty = orb.orbitasOf({ grupos: [], hecho: { iniciativas: [], sueltos: 0, ultimo_suelto: null }, guardadas: 0, guardadasList: [], abiertas: 0 }, { now: NOW, paused: false, language: "es" });
  assert.equal(empty.frase.main, "empty");
  assert.equal(empty.first, null);
  assert.equal(ORBITAS.es.frase(empty.frase, "Tienda").main, "Nada en marcha");
});

test("I90-1 #6: the glyph's geometry: one arc per step, gaps between them, a shape per kind", () => {
  const pasos = [{ s: "done" }, { s: "done" }, { s: "now" }, { s: "next" }, { s: "next" }];
  const e = orb.edgeOf(pasos, 54, 3.6);
  assert.equal(e.done.split("M").length - 1, 2);
  assert.equal(e.now.split("M").length - 1, 1);
  assert.equal(e.next.split("M").length - 1, 2);
  const one = orb.edgeOf([{ s: "now" }], 30, 2.8);
  assert.match(one.now, /^M.* a.* a/, "a single step is the whole circle");
  assert.equal(orb.edgeOf([], 30, 2.8).done, "");
  assert.match(orb.corePath("step", 40), /Z$/);
  assert.match(orb.corePath("new", 40), /Q/);
  assert.equal(orb.arcPath(0, 0, 10, 0, 90), "M0 -10 A10 10 0 0 1 10 0");
  // spread keeps order and makes room.
  const items = [{ angle: 10, size: 40 }, { angle: 12, size: 40 }, { angle: 14, size: 40 }];
  orb.spread(items, 118);
  const circ = 2 * Math.PI * 118;
  for (let i = 0; i < 2; i++) assert.ok(((items[i + 1]!.angle - items[i]!.angle + 360) % 360) * (circ / 360) >= orb.needOf(40, 40) - 0.5);
});


test("PLA-312: a thing that waits on the owner while one of its steps is built still counts as in motion", () => {
  const { cosas } = read();
  const before = orb.orbitasOf(cosas, { now: NOW, paused: false, language: "es" });
  const mueve = cosas.grupos.find((g: any) => g.grupo === "mueve");
  const c = mueve.cosas[0];
  assert.ok(c, "the fixture has something moving");
  // The same thing, now held by a lesson for the owner while its step is still built.
  mueve.cosas = mueve.cosas.slice(1);
  cosas.grupos.find((g: any) => g.grupo === "toca").cosas.push({ ...c, grupo: "toca", trabaja: c.espera });
  const o = orb.orbitasOf(cosas, { now: NOW, paused: false, language: "es" });
  assert.equal(at(o, c.key).estado, "owner", "it keeps the owner's colour");
  assert.equal(o.frase.moving, before.frase.moving, "and still counts in the core and the sentence");
  assert.equal(o.core, before.core);
  assert.notEqual(o.frase.main, "still");
  // Paused, nothing counts as moving.
  assert.equal(orb.orbitasOf(cosas, { now: NOW, paused: true, language: "es" }).core, 0);
});
