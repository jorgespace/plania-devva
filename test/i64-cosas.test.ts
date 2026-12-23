// PLA-I64-1: a project's things in one list (ui/src/lib/cosas.ts), pure. Cases shaped like Mianovia and Filmia on
// 2026-11-17 (fictional data): a quiet thing with its reason, a paused project, a pedido stuck at the valve with no
// live run, deliveries waiting inside an initiative, a loose step in review; a promoted idea never shows twice and
// never waits on «Constrúyelo»; groups and rows keep their order from one read to the next.
import assert from "node:assert/strict";
import { test } from "node:test";

const { cosasOf, GRUPOS, PARADAS } = (await import(new URL("../ui/src/lib/cosas.ts", import.meta.url).href)) as Record<string, any>;

const etapa = (e: string, over: Record<string, unknown> = {}) => ({ etapa: e, qa: null, holder: null, live: false, since: "2026-11-17T10:00:00Z", ci: null, reason: null, ...over });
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
const member = (agent: string, role: string, ticket: string | null = null, run = "run-1") => ({ agent, role, template: role, state: ticket ? "running" : "idle", now: ticket ? { ticket, since: "2026-11-17T18:00:00Z", run_id: run } : null, last: null, produced: null, waiting: null });
const project = (slug: string, over: Record<string, unknown> = {}): any => ({
  slug,
  title: slug,
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [member(`po-${slug}`, "product-owner"), member(`taller-${slug}`, "taller")],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 0, in_progress: 0 },
  tablero: { initiatives: [], loose: [], loose_done: 0, done_initiatives: [] },
  pedidos: [],
  ...over,
});
const fIdea = (key: string, over: Record<string, unknown> = {}) => ({ key, title: `Idea ${key}`, stage: "ready", waits: "Lista para promover", updated_at: "2026-11-17T08:53:00Z", docs: { Idea: null, Research: null, Design: null, Plan: null }, summary: "", unseen: 0, promoted_to: null, origin: null, stop: null, state: null, guardada: false, question: null, ...over });
const delivery = (id: string, ref: string, slug: string) => ({ id, project: slug, title: `Entrega ${ref}`, kind: "deliverable", options: null, actions: ["aceptar", "cambios"], state: null, at: "2026-11-17T12:00:00Z", ref, detail: null });
const flat = (c: any) => c.grupos.flatMap((g: any) => g.cosas.map((x: any) => `${g.grupo}:${x.key}`));
const find = (c: any, key: string) => c.grupos.flatMap((g: any) => g.cosas).find((x: any) => x.key === key);

// Mianovia: a pedido stuck at the valve, two quiet initiatives (one in Backlog, one postponed), two done.
const mianovia = () => {
  const p = project("mianovia", {
    tablero: {
      initiatives: [
        ini("MIA-I1", [tk("MIA-1", "hecho"), tk("MIA-2", "hecho"), tk("MIA-3", "despues", { status: "Backlog", phase: 2, title: "Hosting, dominio y despliegue" }, { reason: "Está en Backlog: nadie la pasó a Lista." })]),
        ini("MIA-I5", [tk("MIA-10", "hecho"), tk("MIA-11", "pospuesto", { status: "Backlog", phase: 2, title: "Puesta en marcha en la boutique" }, { reason: "Espera a «Hosting, dominio y despliegue»" })]),
      ],
      loose: [],
      loose_done: 16,
      loose_done_title: "Arreglo del logo",
      done_initiatives: [
        { key: "MIA-I7", title: "Toda la app con piezas", done_at: "2026-11-17T15:00:00Z" },
        { key: "MIA-I2", title: "Formulario de bienvenida", done_at: "2026-11-16T12:00:00Z" },
      ],
    },
    pedidos: [{ key: "MIA-IDEA2", title: "Usuarios en el panel", stop: "lista", state: "valvula", who: "product-owner", images: 0, understood: null, question: null, guardada: false, at: "2026-11-17T08:53:00Z" }],
  });
  const ficha = {
    ideas: [fIdea("MIA-IDEA2", { origin: "owner", stop: "lista", state: "valvula" }), fIdea("MIA-IDEA1", { origin: "owner", promoted_to: "MIA-I7" })],
    promoted: [{ idea: "MIA-IDEA1", initiative: "MIA-I7" }, { idea: "MIA-IDEA0", initiative: "MIA-I1" }],
  };
  return { p, ficha };
};

test("I64-1 #1 Mianovia: the stuck pedido is yours with Despertar; quiet things say what they wait for", () => {
  const { p, ficha } = mianovia();
  const c = cosasOf({ p, decisions: [], ficha });
  assert.deepEqual(flat(c), ["toca:MIA-IDEA2", "quieto:MIA-I1", "quieto:MIA-I5"]);
  const stuck = find(c, "MIA-IDEA2");
  assert.equal(stuck.tipo, "pedido");
  assert.equal(stuck.hilo.valvula, "atorada");
  assert.equal(stuck.hilo.at, "valvula");
  assert.deepEqual(stuck.palanca, { kind: "despertar", key: "MIA-IDEA2" });
  const i1 = find(c, "MIA-I1");
  assert.equal(i1.espera, "Falta «Hosting, dominio y despliegue». Está en Backlog: nadie la pasó a Lista.");
  assert.deepEqual(i1.palanca, { kind: "lista", key: "MIA-3" }, "Pasar a Lista on a step that only sits in Backlog");
  assert.equal(i1.cap, "2 DE 3 · DESPUÉS");
  assert.equal(i1.idea_key, "MIA-IDEA0");
  assert.deepEqual(i1.hilo.tramos.map((t: any) => t.tono), ["hecho", "hecho", "quieto"]);
  const i5 = find(c, "MIA-I5");
  assert.match(i5.espera, /^Falta «Puesta en marcha en la boutique»\. Espera a «Hosting/);
  assert.equal(i5.palanca, null, "a step that waits on another is not passed to Lista from here");
  assert.deepEqual(c.hecho.iniciativas.map((h: any) => [h.key, h.idea_key]), [["MIA-I7", "MIA-IDEA1"], ["MIA-I2", null]]);
  assert.equal(c.hecho.sueltos, 16);
  assert.equal(c.abiertas, 3);
});

test("I64-1 #1 a valve with a live run moves; a pedido at Lista waits for «Constrúyelo»; a question is yours", () => {
  const { p, ficha } = mianovia();
  p.team = [member("po-mianovia", "product-owner", "MIA-IDEA2", "run-po")];
  const moving = find(cosasOf({ p, decisions: [], ficha }), "MIA-IDEA2");
  assert.equal(moving.grupo, "mueve");
  assert.deepEqual(moving.palanca, { kind: "detener", run: "run-po" });
  const p2 = project("mianovia");
  const f2 = { ideas: [fIdea("MIA-IDEA3", { origin: "owner", stop: "lista", state: "quieta" }), fIdea("MIA-IDEA4", { stage: "design", stop: "diseno", state: "espera", question: { id: "q1", text: "¿Azul o verde?" } }), fIdea("MIA-IDEA5", { stage: "research", stop: "investigacion", state: "quieta", waits: "Doc Research" }), fIdea("MIA-IDEA6", { stage: null, stop: "buzon", state: "cola", origin: "owner" })], promoted: [] };
  const c = cosasOf({ p: p2, decisions: [], ficha: f2 });
  assert.deepEqual(find(c, "MIA-IDEA3").palanca, { kind: "construir", key: "MIA-IDEA3" });
  assert.equal(find(c, "MIA-IDEA3").grupo, "toca");
  assert.deepEqual([find(c, "MIA-IDEA4").grupo, find(c, "MIA-IDEA4").espera, find(c, "MIA-IDEA4").tipo], ["toca", "¿Azul o verde?", "idea"]);
  assert.deepEqual([find(c, "MIA-IDEA5").grupo, find(c, "MIA-IDEA5").espera], ["quieto", "Nadie la trabaja. Falta el doc Research."]);
  assert.deepEqual(find(c, "MIA-IDEA5").palanca, { kind: "despertar", key: "MIA-IDEA5" });
  assert.equal(find(c, "MIA-IDEA6").grupo, "fila");
  assert.equal(find(c, "MIA-IDEA6").hilo.idea, 0);
});

test("I64-1 #1 Filmia paused: seven deliveries in one initiative are yours; the rest waits in line; a loose step in review needs nothing", () => {
  const steps = [1, 2, 3, 4, 5, 6, 7].map((n) => tk(`FIL-${n}`, "te_toca", { phase: n }, { reason: "Entregada: espera que la aceptes." }));
  const p = project("filmia", {
    paused: true,
    team: [member("taller-filmia", "taller", "FIL-40")],
    tablero: {
      initiatives: [ini("FIL-I60", [...steps, tk("FIL-8", "lista", { phase: 8 })]), ini("FIL-I50", [tk("FIL-20", "hecho"), tk("FIL-21", "lista", { phase: 2 })]), ini("FIL-I42", [tk("FIL-40", "despues", { status: "Backlog" }, { reason: "Está en Backlog: nadie la pasó a Lista.", live: true })])],
      loose: [tk("FIL-35", "en_revision", {}, { reason: "Las pruebas del PR corren." }), tk("FIL-36", "hecho")],
      loose_done: 3,
      done_initiatives: [],
    },
  });
  const decisions = [1, 2, 3, 4, 5, 6, 7].map((n) => delivery(`d${n}`, `FIL-${n}`, "filmia"));
  const c = cosasOf({ p, decisions, ficha: { ideas: [], promoted: [{ idea: "FIL-IDEA9", initiative: "FIL-I50" }] } });
  assert.deepEqual(flat(c), ["toca:FIL-I60", "fila:FIL-35", "fila:FIL-I50", "quieto:FIL-I42"]);
  const i60 = find(c, "FIL-I60");
  assert.deepEqual(i60.palanca, { kind: "entregas", ids: ["d1", "d2", "d3", "d4", "d5", "d6", "d7"] });
  assert.equal(i60.cap, "0 DE 8 · 7 TE ESPERAN");
  assert.equal(i60.decisions.length, 7);
  assert.equal(find(c, "FIL-I50").espera, "«Paso FIL-21» está lista: arranca cuando reanudes.");
  assert.equal(find(c, "FIL-I50").idea_key, "FIL-IDEA9");
  assert.equal(find(c, "FIL-I50").hilo.idea, 5, "born from an idea: the idea stops are behind it");
  assert.equal(find(c, "FIL-35").tipo, "suelto");
  assert.equal(find(c, "FIL-35").espera, "Las pruebas del PR corren. No te necesita.");
  assert.equal(find(c, "FIL-I42").grupo, "quieto", "a paused project moves nothing, even with a run still marked live");
  assert.equal(c.grupos.find((g: any) => g.grupo === "mueve").cosas.length, 0);
});

test("I64-1 #1 the server's move, Cerrar, a request nobody took, a stray question and Publicar", () => {
  const p = project("micasa", {
    next_move: { verbo: "aceptar", texto: "Acepta MIC-5", accion: { kind: "decision", id: "d5", action: "aceptar", label: "Aceptar" }, origen: { kind: "decision", id: "d5", decision: "deliverable" } },
    stale_requests: [{ key: "MIC-9", title: "Cambiar el color", since: "2026-11-16T10:00:00Z" }],
    tablero: { initiatives: [ini("MIC-I1", [tk("MIC-5", "te_toca")]), ini("MIC-I2", [tk("MIC-6", "hecho")], { can_close: true, version: 4 })], loose: [], loose_done: 0, done_initiatives: [] },
  });
  const decisions = [delivery("d5", "MIC-5", "micasa"), { ...delivery("q1", "", "micasa"), ref: null, kind: "question", actions: ["responder"], title: "¿Qué dominio?", asker: { agent: "po", role: "product-owner" } }, { ...delivery("r1", "", "micasa"), ref: null, kind: "release", actions: [], title: "Publicar MiCasa" }];
  const c = cosasOf({ p, decisions, ficha: { ideas: [], promoted: [] } });
  assert.deepEqual(find(c, "MIC-I1").palanca, { kind: "jugada", action: p.next_move.accion, decision: "d5" });
  assert.equal(c.grupos[0].cosas[0].key, "MIC-I1", "the server's move leads Te toca (one white button, the sentence's)");
  assert.deepEqual(find(c, "MIC-I2").palanca, { kind: "cerrar", key: "MIC-I2", version: 4 });
  assert.deepEqual(find(c, "MIC-9").palanca, { kind: "reenviar", key: "MIC-9" });
  assert.equal(find(c, "q1").tipo, "decision");
  assert.equal(find(c, "q1").cap, "PO PREGUNTA");
  assert.deepEqual(find(c, "publicar").palanca, { kind: "publicar" });
  assert.ok(c.grupos[0].cosas.every((x: any) => x.grupo === "toca"));
  assert.equal(c.grupos[0].cosas.length, 5);
});

test("PLA-I88-7: a request nobody took that is a step of an initiative is that initiative's row, counted once", () => {
  const board = { initiatives: [ini("MIC-I3", [tk("MIC-11", "lista"), tk("MIC-12", "lista")])], loose: [], loose_done: 0, done_initiatives: [] };
  const quiet = cosasOf({ p: project("micasa", { tablero: board }), decisions: [], ficha: { ideas: [], promoted: [] } });
  const stale = cosasOf({ p: project("micasa", { tablero: board, stale_requests: [{ key: "MIC-12", title: "Paso MIC-12", since: "2026-11-16T10:00:00Z" }] }), decisions: [], ficha: { ideas: [], promoted: [] } });
  assert.equal(stale.abiertas, quiet.abiertas, "the count does not move when the server's list does");
  assert.equal(find(stale, "MIC-12"), undefined);
  assert.deepEqual(find(stale, "MIC-I3").palanca, { kind: "reenviar", key: "MIC-12" });
});

test("I64-1 #2 #3 a promoted idea is not a row of its own and never waits on «Constrúyelo»", () => {
  const { p, ficha } = mianovia();
  const c = cosasOf({ p, decisions: [], ficha });
  const all = c.grupos.flatMap((g: any) => g.cosas);
  assert.ok(!all.some((x: any) => x.key === "MIA-IDEA1"), "MIA-IDEA1 became MIA-I7: no row of its own");
  assert.ok(!all.some((x: any) => x.palanca?.kind === "construir" && x.key === "MIA-IDEA1"));
  // Even if the tube still lists it (an older server), a promoted idea in the ficha hides its pedido.
  const p2 = { ...p, pedidos: [...p.pedidos, { key: "MIA-IDEA1", title: "x", stop: "lista", state: "quieta", who: "po", images: 0, understood: null, question: null, guardada: false, at: "2026-11-10T10:00:00Z" }] };
  const c2 = cosasOf({ p: p2, decisions: [], ficha });
  const rows2 = c2.grupos.flatMap((g: any) => g.cosas);
  assert.ok(!rows2.some((x: any) => x.key === "MIA-IDEA1"));
  assert.ok(!rows2.some((x: any) => /Constrúyelo/.test(x.espera) && x.key !== "MIA-IDEA2"));
});

test("I64-1 #4 groups always in one order; rows stable between reads (input order does not matter)", () => {
  assert.deepEqual([...GRUPOS], ["toca", "mueve", "fila", "quieto", "hecho"]);
  assert.equal(PARADAS.length, 9);
  const { p, ficha } = mianovia();
  const a = cosasOf({ p, decisions: [], ficha });
  const b = cosasOf({ p: { ...p, tablero: { ...p.tablero, initiatives: [...p.tablero.initiatives].reverse() } }, decisions: [], ficha: { ...ficha, ideas: [...ficha.ideas].reverse() } });
  assert.deepEqual(a.grupos.map((g: any) => g.grupo), ["toca", "mueve", "fila", "quieto"]);
  assert.deepEqual(flat(a), flat(b));
  assert.deepEqual(a, cosasOf({ p, decisions: [], ficha }));
});

test("I64-1 while the ficha loads, the pedidos stand in; a shelved request is counted, not listed", () => {
  const { p } = mianovia();
  p.pedidos.push({ key: "MIA-IDEA8", title: "Guardada", stop: "plan", state: "quieta", who: "po", images: 0, understood: null, question: null, guardada: true, at: "2026-11-10T10:00:00Z" });
  const c = cosasOf({ p, decisions: [], ficha: null });
  assert.equal(find(c, "MIA-IDEA2").grupo, "toca");
  assert.equal(c.guardadas, 1);
  assert.ok(!find(c, "MIA-IDEA8"));
});

// PLA-I64-3's sentence on top is gone (PLA-I77-5); its tests went with it.

test("I64-7: a server move that is no decision (start, plan, goal) is a Te toca row; an empty project gets none", () => {
  const p = project("workia", {
    next_move: { verbo: "arrancar", texto: "Que Taller empiece «Alta».", accion: { kind: "start", agent: "taller-workia", label: "Que empiece ya" }, origen: { kind: "hold", agent: "taller-workia", hold: "rest" } },
    tablero: { initiatives: [ini("WRK-I1", [tk("WRK-1", "lista")])], loose: [], loose_done: 0, done_initiatives: [] },
  });
  const c = cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } });
  assert.deepEqual(find(c, "jugada").palanca, { kind: "jugada", action: p.next_move.accion, decision: null });
  assert.equal(c.grupos[0].cosas[0].key, "jugada");
  const e = project("nueva", { next_move: { verbo: "planear", texto: "Pide el plan.", accion: { kind: "plan", text: "x", label: "Arma el plan" }, origen: { kind: "route", leg: "x" } } });
  assert.equal(cosasOf({ p: e, decisions: [], ficha: { ideas: [], promoted: [] } }).abiertas, 0);
});

test("PLA-62 #4: a stuck pedido's clock is its «Constrúyelo», not the idea's last edit", () => {
  const p = project("mianovia");
  const ficha = { ideas: [fIdea("MIA-IDEA2", { origin: "owner", stop: "lista", state: "valvula", updated_at: "2026-11-17T17:00:00Z", ordered_at: "2026-11-17T08:53:00Z" })], promoted: [] };
  const c = cosasOf({ p, decisions: [], ficha });
  assert.equal(find(c, "MIA-IDEA2").since, "2026-11-17T08:53:00Z");
  // PLA-I88-2 #4: with nobody on it, the stuck order is the owner's turn, with «Despertar».
  assert.deepEqual([find(c, "MIA-IDEA2").grupo, find(c, "MIA-IDEA2").palanca], ["toca", { kind: "despertar", key: "MIA-IDEA2" }]);
  // Without the event (an older server) it falls back to the idea's time.
  const f2 = { ideas: [fIdea("MIA-IDEA2", { origin: "owner", stop: "lista", state: "valvula", updated_at: "2026-11-17T12:00:00Z" })], promoted: [] };
  assert.equal(find(cosasOf({ p, decisions: [], ficha: f2 }), "MIA-IDEA2").since, "2026-11-17T12:00:00Z");
});

// PLA-I68-1: a release that carries migrations with nobody named to migrate production waits: its row says so and its
// lever is the setting, never Publicar.
test("Publicar espera: migrations and no production path turn the row's lever into the setting", () => {
  const p = project("micasa");
  const rel = (prod: string | null) => ({ ...delivery("r1", "", "micasa"), ref: null, kind: "release", actions: [], title: "Publicar MiCasa", release: { from: "sandbox", into: "main", env: "prod", ahead: 2, tickets: [], open_checks: 0, before: 0, migrations: ["0007"], migrate: null, prod_migrations: prod } });
  const waits = cosasOf({ p, decisions: [rel(null)], ficha: { ideas: [], promoted: [] } }, "es").grupos[0].cosas.find((x: any) => x.key === "publicar");
  assert.equal(waits.title, "Publicar espera");
  assert.equal(waits.espera, "Lleva cambios a la base y nadie dijo quién migra producción.");
  // PLA-132: the setting is Despliegue's production environment.
  assert.deepEqual(waits.palanca, { kind: "camino", sec: "resumen", label: "Decir quién migra" });
  const ok = cosasOf({ p, decisions: [rel("deploy")], ficha: { ideas: [], promoted: [] } }, "es").grupos[0].cosas.find((x: any) => x.key === "publicar");
  assert.equal(ok.title, "Publicar MiCasa");
  assert.deepEqual(ok.palanca, { kind: "publicar" });
});

test("PLA-190: a step worked inside an initiative that waits on the owner shows on its card", () => {
  const steps = [tk("ZZ-1", "te_toca", { title: "Teléfono tocable" }), tk("ZZ-2", "construyendo", { phase: 2, title: "Arreglar la construcción" }, { live: true })];
  const p = project("tienda", { team: [member("taller-tienda", "taller", "ZZ-2", "run-zz")], tablero: { initiatives: [ini("ZZ-I1", steps)], loose: [], loose_done: 0, done_initiatives: [] } });
  const c = cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } });
  const row = find(c, "ZZ-I1");
  assert.equal(row.grupo, "toca", "it still waits on him first");
  assert.equal(row.trabaja, "Taller trabaja «Arreglar la construcción».");
  assert.deepEqual(flat(c), ["toca:ZZ-I1"], "counted once");
  // The run ends: nobody works, the line goes.
  const idle = project("tienda", { tablero: { initiatives: [ini("ZZ-I1", [steps[0], tk("ZZ-2", "lista", { phase: 2 })])], loose: [], loose_done: 0, done_initiatives: [] } });
  assert.equal(find(cosasOf({ p: idle, decisions: [], ficha: { ideas: [], promoted: [] } }), "ZZ-I1").trabaja, undefined);
});

test("PLA-190: a moving row carries no extra line (its sentence already says who works)", () => {
  const p = project("tienda", { team: [member("taller-tienda", "taller", "ZZ-5", "run-5")], tablero: { initiatives: [ini("ZZ-I2", [tk("ZZ-5", "construyendo", {}, { live: true })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const row = find(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }), "ZZ-I2");
  assert.equal(row.grupo, "mueve");
  assert.equal(row.trabaja, undefined);
});

test("PLA-194: steps that wait on the owner with no delivery say their own reason and carry their question, never an empty Entrega", () => {
  const why = (t: string) => `Nadie mueve «${t}»: espera publicarse y Plania no ve ningún despliegue.`;
  const steps = [1, 2, 3].map((n) => tk(`TND-${n}`, "te_toca", { phase: n, status: "Needs owner" }, { reason: why(`Paso TND-${n}`) }));
  const p = project("tienda", { tablero: { initiatives: [ini("TND-I4", steps)], loose: [], loose_done: 0, done_initiatives: [] } });
  const question = (id: string, ref: string) => ({ ...delivery(id, ref, "tienda"), kind: "question", actions: ["responder"], title: why(`Paso ${ref}`) });

  const c = cosasOf({ p, decisions: [question("q1", "TND-1"), question("q2", "TND-2"), question("q3", "TND-3")], ficha: { ideas: [], promoted: [] } });
  const i4 = find(c, "TND-I4");
  assert.equal(i4.grupo, "toca");
  assert.equal(i4.cap, "0 DE 3 · 3 TE ESPERAN");
  assert.equal(i4.espera, `3 pasos esperan algo de ti. ${why("Paso TND-1")}`);
  assert.ok(!i4.espera.includes("Taller entregó"));
  assert.deepEqual(i4.palanca, { kind: "decision", id: "q1", action: "responder", label: "Responder" });

  // No question either: no lever, and never { kind: "entregas", ids: [] }.
  const bare = find(cosasOf({ p, decisions: [], ficha: { ideas: [], promoted: [] } }), "TND-I4");
  assert.equal(bare.palanca, null);
  const one = project("tienda", { tablero: { initiatives: [ini("TND-I5", [tk("TND-9", "te_toca", {}, { reason: "Falta tu llave de pagos." })])], loose: [], loose_done: 0, done_initiatives: [] } });
  const i5 = find(cosasOf({ p: one, decisions: [], ficha: { ideas: [], promoted: [] } }), "TND-I5");
  assert.equal(i5.espera, "«Paso TND-9»: Falta tu llave de pagos.");
  assert.equal(i5.cap, "0 DE 1 · TE ESPERA");
});

test("PLA-344: steps accepted on a one-branch initiative count as done on the Panel, also while QA runs; not when sent back", () => {
  const steps = [
    tk("ACC-1", "en_revision", { status: "In review", accepted: true }),
    tk("ACC-2", "en_qa", { status: "In review", accepted: true, phase: 2 }),
    tk("ACC-3", "devuelto", { status: "Ready", accepted: true, phase: 3 }),
    tk("ACC-4", "en_revision", { status: "In review", phase: 4 }),
  ];
  const p = project("acc", { tablero: { initiatives: [ini("ACC", steps)], loose: [], loose_done: 0, done_initiatives: [] } });
  const c = find(cosasOf({ p, decisions: [], ficha: null }), "ACC");
  assert.deepEqual(c.hilo.tramos.map((t: any) => t.tono === "hecho"), [true, true, false, false]);
  assert.equal(c.hilo.publicado, false);
  assert.match(JSON.stringify(c), /2 de 4/i);
});
