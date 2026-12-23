// PLA-I65 (Una sola ficha), the screen side: the current's model and geometry, its still frame, and the ficha and
// rows rendered with react-dom/server. Clicks, measures and axe run in the real-browser pass (PLA-I65-6).
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const geo = await load("components/corriente/rio-geo.ts");

type Json = Record<string, any>;
const STOPS = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
// An idea read at a stop: everything before it delivered.
const at = (stop: string, extra: Json = {}): Json => {
  const i = STOPS.indexOf(stop);
  return {
    stop,
    state: "quieta",
    guardada: false,
    promoted_to: null,
    question: null,
    plan_steps: i >= 4 ? Array.from({ length: 12 }, (_, k) => `Paso ${k + 1}`) : [],
    stops: STOPS.map((s, k) => ({ stop: s, delivered: k < i || (k === i && k < 5) || s === "buzon", state: k < i ? "done" : k === i ? "here" : "todo" })),
    built: null,
    ...extra,
  };
};
const step = (status: string, etapa: string | null) => ({ key: "K", title: "t", status, phase: 1, etapa, pr: null });

test("I65-2: the thickness grows one notch per delivered stop; what is missing stays dry", () => {
  const ws = (stop: string) => geo.widths(geo.rioOf(at(stop)).delivered);
  assert.deepEqual(ws("buzon"), [7, 7, 7, 7, 7, 7], "only his words");
  assert.deepEqual(ws("entendido"), [7, 11, 11, 11, 11, 11]);
  assert.deepEqual(ws("plan"), [7, 11, 15, 19, 23, 23]);
  // A stop that delivered nothing adds nothing.
  const gap = at("diseno");
  gap.stops[2].delivered = false;
  assert.deepEqual(geo.widths(geo.rioOf(gap).delivered), [7, 11, 11, 15, 15, 15]);
  // Width before the first stop is the thread, and it eases up after each stop.
  const w = geo.widths([true, true, false, false, false, false]);
  assert.equal(geo.widthAt(geo.X0, w), 2);
  assert.ok(geo.widthAt(geo.SX(1) + 60, w) === 11);
});

test("I65-2: the front, the dam and each channel for an idea at each stop, building and published", () => {
  for (const [i, s] of STOPS.entries()) {
    const m = geo.rioOf(at(s));
    assert.equal(m.here, i, s);
    assert.equal(m.dam, s === "lista" ? "wait" : "closed", s);
    assert.ok(m.chans.every((c: string) => c === "todo"), "dry delta before it is built");
  }
  assert.equal(geo.rioOf(at("lista")).front, "you", "Lista waits on his Constrúyelo");
  assert.equal(geo.rioOf(at("investigacion", { state: "trabajando" })).front, "live");
  assert.equal(geo.rioOf(at("entendido", { state: "espera" })).front, "you");
  assert.equal(geo.rioOf(at("buzon", { state: "cola" })).front, "quiet");
  // Constrúyelo said: the PO is creating the initiative, the dam still waits.
  const valve = geo.rioOf(at("lista", { state: "valvula" }));
  assert.equal(valve.dam, "wait");
  assert.equal(valve.front, "live");
  // Saved: no dam waiting.
  assert.equal(geo.rioOf(at("lista", { guardada: true })).dam, "closed");
  // Building: the dam is open and each step has its channel.
  const steps = [step("Done", "hecho"), step("Merged", "integrado"), step("In review", "te_toca"), step("In progress", "construyendo"), step("Ready", "lista"), step("Backlog", "despues")];
  const b = geo.rioOf(at("lista", { promoted_to: "MIA-I8", built: { steps, published_at: null } }));
  assert.equal(b.here, 6);
  assert.equal(b.dam, "open");
  assert.deepEqual(b.chans, ["done", "done", "you", "live", "todo", "todo"]);
  assert.equal(b.front, "you");
  assert.deepEqual(b.steps, { done: 2, total: 6 });
  const pub = geo.rioOf(at("lista", { built: { steps: steps.map(() => step("Released", "publicado")), published_at: "2026-11-17T21:00:00Z" } }));
  assert.equal(pub.here, 7);
  assert.ok(pub.chans.every((c: string) => c === "fin"));
  assert.equal(geo.isAlive(pub), false, "nothing moves once published");
  // An initiative with no idea: no stop delivered, the delta complete.
  const alone = geo.rioOf({ ...at("lista"), stops: STOPS.map((s) => ({ stop: s, delivered: false, state: "done" })), built: { steps, published_at: null } });
  assert.deepEqual(alone.delivered, [false, false, false, false, false, false]);
  assert.equal(alone.chans.length, 6);
});

test("I65-2: more than sixteen steps are grouped, the most urgent state wins", () => {
  const list = [...Array(18).fill("done"), "you", ...Array(9).fill("todo")];
  const g = geo.groupChans(list);
  assert.equal(g.per, 2);
  assert.equal(g.chans.length, 14);
  assert.equal(g.chans[9], "you");
  assert.equal(g.chans[0], "done");
  assert.deepEqual(geo.groupChans(["done", "live"]), { chans: ["done", "live"], per: 1 });
});

test("I65-2: the text says the stop, the state and the steps done", () => {
  assert.equal(geo.rioLabel(geo.rioOf(at("diseno", { state: "espera" }))), "Corriente: parada Diseño, te toca.");
  assert.equal(geo.rioLabel(geo.rioOf(at("lista"))), "Corriente: parada Lista, te toca; espera tu «Constrúyelo»; 12 pasos en el plan.");
  const b = geo.rioOf(at("lista", { built: { steps: [step("Done", "hecho"), step("In progress", "construyendo")], published_at: null } }));
  assert.equal(geo.rioLabel(b), "Corriente: en construcción, alguien la trabaja; 1 de 2 pasos hechos.");
  const pub = geo.rioOf(at("lista", { built: { steps: [step("Released", "publicado")], published_at: "x" } }));
  assert.equal(geo.rioLabel(pub), "Corriente: publicada, nada pendiente; 1 de 1 pasos hechos.");
});

// PLA-I98-4: the river canvas (rio.tsx) was replaced by the timeline (PLA-I94-3) and is gone; so is its drawing test.

// ---- PLA-I65-3/4/5: the ficha and the rows, rendered on the server with a seeded read.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const fichaMod = await load("components/corriente/ficha.tsx");
const h = React.createElement;
const acts = new Proxy({ busy: null, decisions: { busy: null, decide: () => undefined, withActed: (x: Json[]) => x, errors: {} } } as Json, { get: (t, k: string) => (k in t ? t[k] : () => undefined) });
const proj: Json = { slug: "mianovia", title: "Mianovia", team: [], orders: [], next_first: null, tablero: { initiatives: [], loose: [], loose_done: 0 } };
const links = { doc: (id: string) => `/doc/${id}`, paso: (k: string) => `/paso/${k}`, entrega: (d: Json) => `/e/${d.id}`, pedir: "/pedir" };
function ficha(d: Json, parte?: string) {
  const qc = new QueryClient();
  qc.setQueryData(["idea", "mianovia", d.key], d);
  // PLA-I94: an initiative opens on Resumen; ?parte= opens another page of it, as an old step link does.
  // PLA-I102-1: an idea opens in the same frame; these tests read its stop's page (the delivery), as the old ficha did.
  const page = parte ?? (!d.built && d.stop ? d.stop : undefined);
  const at = { initialEntries: [page ? `/ceo?parte=${page}` : "/ceo"] };
  return renderToStaticMarkup(h(QueryClientProvider, { client: qc }, h(MemoryRouter, at, h(fichaMod.Ficha, { p: proj, k: d.key, now: Date.parse("2026-11-17T22:00:00Z"), timeZone: "America/Mexico_City", acts, decisions: [], links, onClose: () => undefined }))));
}
const stopRow = (stop: string, i: number, here: number, over: Json = {}) => ({ stop, state: i < here ? "done" : i === here ? "here" : "todo", by: i === 0 ? "owner" : "product-owner", at: "2026-11-17T21:00:00Z", delivered: i < here || (i === here && i < 5) || i === 0, doc: null, seen: true, answer: null, ...over });
const detail = (stop: string, over: Json = {}): Json => {
  const here = STOPS.indexOf(stop);
  return {
    key: "MIA-IDEA5",
    title: "Si quieres manejar cuentas sin terminal",
    short: "Cuentas sin terminal",
    stop,
    state: stop === "lista" ? "quieta" : "espera",
    who: "product-owner",
    images: 0,
    understood: "Entendí: quieres una pantalla",
    understood_text: "quieres una pantalla de usuarios",
    question: null,
    guardada: false,
    at: "2026-11-17T21:00:00Z",
    summary: "Cuentas sin terminal",
    text: "Una pantalla de usuarios",
    status: "Open",
    stage: "planning",
    promoted_to: null,
    pedido: true,
    question_options: [],
    stops: STOPS.map((s, i) => stopRow(s, i, here)),
    ficha: { problema: "Sin **lista**", tamano: "Chico", solucion: "Pantalla", riesgos: null, fuera: null },
    research: { recommendation: "La opción 2", options: [{ n: 1, title: "Una página", text: "x" }, { n: 2, title: "Lista con acciones", text: "y" }], unknown: [] },
    plan_steps: ["Ruta", "Lista", "Crear"],
    frames: [{ id: "f1", frame: "1", name: "Lista", url: "/f1.png", width: 480, height: 300, hace: "Muestra", porque: "Ver" }],
    unseen: 0,
    quiet_since: null,
    queued: null,
    trail: [],
    pictures: [],
    kind: "idea",
    gist: { buzon: "Una pantalla", entendido: "quieres una pantalla", investigacion: "Recomienda: Lista", diseno: "1 marco de Artist", plan: "3 pasos", lista: null },
    built: null,
    ...over,
  };
};
const primaries = (out: string) => (out.match(/cor-btn primary/g) ?? []).length;

test("I65-3: an idea's stop page shows its delivery, with at most one white button, in the frame's rail (PLA-I102-1)", () => {
  const panels: Record<string, RegExp> = { buzon: /«Una pantalla de usuarios»/, entendido: /data-cell="problem"[\s\S]*Sin lista[\s\S]*data-po-celda="entendio"[\s\S]*quieres una pantalla de usuarios/, investigacion: /data-option="2" data-tags="Recomendó"[\s\S]*Lista con acciones[\s\S]*data-recomienda[\s\S]*La opción 2/, diseno: /Marco 1: Lista/, plan: /data-pasos="3"/, lista: /Tres pasos esperan|3 pasos esperan/ };
  for (const s of STOPS) {
    const out = ficha(detail(s));
    assert.match(out, new RegExp(`data-sel="${s}"`), s);
    assert.match(out, panels[s]!, s);
    assert.ok(primaries(out) <= 1, `${s}: ${primaries(out)} primaries`);
    assert.match(out, new RegExp(`data-page="${s}"`), s);
    assert.equal((out.match(/data-control="ficha-parada-(buzon|entendido|investigacion|diseno|plan|lista)"/g) ?? []).length, 6, "six stops on the rail");
    assert.match(out, /data-ahead/, "Construcción and Publicado only ahead");
    assert.doesNotMatch(out, /cor-ficha-rio|role="img" aria-label="Corriente: parada/, "no river");
  }
  assert.match(ficha(detail("lista")), /data-control="ficha-construir"[^>]*>Constrúyelo</);
  assert.match(ficha(detail("entendido")), /data-control="ficha-ok"[^>]*>Así es</);
  // A stop with nothing delivered says «Todavía no» and what unlocks it, never the doc's title.
  // PLA-67: a stop being worked on (nobody quiet) is «en curso»; quiet, it «no ha empezado».
  const empty = ficha({ ...detail("entendido"), quiet_since: "2026-11-17T20:00:00Z", stops: STOPS.map((s, i) => stopRow(s, i, 1, i === 1 ? { delivered: false } : {})) });
  // PLA-I106-4: one line in a card of the frame, under the head that says «todavía no».
  assert.match(empty, /Entendido · todavía no[\s\S]*data-stop-empty[^>]*><span><b>Entendido no ha empezado\.<\/b>/);
  const working = ficha({ ...detail("entendido"), stops: STOPS.map((s, i) => stopRow(s, i, 1, i === 1 ? { delivered: false } : {})) });
  assert.match(working, /Entendido en curso/);
  // PLA-82 (F-10): Entendido shows only the fields the PO wrote; no «Pendiente» filler.
  const und = ficha(detail("entendido"));
  // PLA-I106-4: the problem is the shared page's cell; the PO's other fields follow in the idea's own card, said once.
  assert.match(und, /data-cell="problem"[\s\S]*data-po-celda="solucion"[\s\S]*data-po-celda="tamano"/);
  assert.doesNotMatch(und, /data-po-celda="problema"|data-po-celda="fuera"|data-po-celda="riesgos"|Pendiente/);
  assert.doesNotMatch(ficha({ ...detail("entendido"), ficha: { problema: null, solucion: null, fuera: null, tamano: null, riesgos: null } }), /cor-ficha-cells/);
  // PLA-82 (F-16): after «Constrúyelo» the plan's steps no longer «esperan tu sí».
  const built = ficha({ ...detail("lista"), state: "valvula" });
  // PLA-I106-4: said by the page the initiative draws for Lista (his yes, then the steps he said yes to).
  assert.match(built, /Dijiste «Constrúyelo»[\s\S]*Le diste el sí para construirla[\s\S]*data-lista="pasos"/);
  assert.doesNotMatch(built, /esperan? tu sí/);
  // His question takes «Ahora»; PLA-63: it is read once (the bar), and the panel repeats it only when too long for the bar.
  const q = ficha({ ...detail("investigacion"), question: { id: "q1", text: "¿Un día antes o el mismo día? Una pregunta corta." }, question_options: ["Un día antes", "El mismo día"] });
  // PLA-I106-4: the bar says the whole question, once, whatever its length: no tooltip copy, no second copy in the panel.
  assert.equal((q.match(/Una pregunta corta/g) ?? []).length, 1, "the bar's text, once");
  assert.equal((q.match(/data-pregunta-texto/g) ?? []).length, 1);
  const long = ficha({ ...detail("investigacion"), question: { id: "q2", text: `¿${"Una pregunta larga que no se corta, ".repeat(4)}?` }, question_options: [] });
  assert.equal((long.match(/Una pregunta larga que no se corta/g) ?? []).length, 4, "whole, once");
  assert.match(long, /class="cor-ficha-ahora you"[\s\S]*data-pregunta-texto[\s\S]*Una pregunta larga que no se corta/);
  assert.doesNotMatch(long, /cor-ficha-ask/);
  assert.match(q, /data-control="ficha-contestar"/);
  assert.ok(primaries(q) <= 1);
  // Saved: Restaurar is «Ahora»'s button.
  assert.match(ficha({ ...detail("plan"), guardada: true }), /data-control="ficha-restaurar-ahora"[^>]*>Restaurar/);
});

test("I65-4: an initiative opens on Construcción with a channel per step; one with no idea opens too", () => {
  const steps = [
    { key: "MIA-I1-1", title: "Botón Cobrar", status: "Done", phase: 1, etapa: "hecho", pr: { number: 41, state: "merged", url: "u" } },
    { key: "MIA-I1-2", title: "Recibo", status: "In review", phase: 2, etapa: "te_toca", pr: { number: 44, state: "open", url: "u" } },
    { key: "MIA-I1-3", title: "Reembolso", status: "In progress", phase: 3, etapa: "construyendo", pr: null },
  ];
  const built = { key: "MIA-I1", title: "Cobro", status: "Active", version: 3, done: 1, total: 3, can_close: false, steps, prs: [{ number: 41, state: "merged", url: "u", key: "MIA-I1-1" }, { number: 44, state: "open", url: "u", key: "MIA-I1-2" }], published_at: null, evidence: [] };
  const out = ficha({ ...detail("lista"), promoted_to: "MIA-I1", built });
  assert.match(out, /data-ficha="MIA-I1"/);
  assert.match(out, /data-sel="construccion"/);
  assert.match(out, />Iniciativa</);
  // PLA-I118-1: the initiative opens in the idea's frame, on Resumen; its head shows no key.
  assert.doesNotMatch(out, /fi-key-born/);
  assert.match(out, /data-page="resumen"/);
  // PLA-I94-2: Resumen's card says what waits for him, with the step's photos and its PR.
  assert.match(out, /data-toca="you"[\s\S]*Te toca[\s\S]*Acepta el paso 2: Recibo\./);
  assert.match(out, /Ver las fotos[\s\S]*PR #44/);
  assert.ok(primaries(out) <= 1);
  // The old stops still open their delivery.
  assert.match(out, /data-control="ficha-parada-diseno"/);
  const alone = ficha({ ...detail("lista"), key: "MIA-I3", kind: "initiative", pedido: false, stops: STOPS.map((s) => ({ ...stopRow(s, 0, 9), delivered: false })), built: { ...built, key: "MIA-I3", steps: [steps[0]], total: 1, done: 1 } });
  assert.match(alone, /data-ficha="MIA-I3"/);
  // PLA-63: its idea stops are empty and quiet, as its row in the list draws them.
  assert.ok(!/Sin entrega/.test(alone));
  assert.ok(!/data-control="ficha-parada-buzon"/.test(alone), "no idea stops in the rail");
  const pub = ficha({ ...detail("lista"), promoted_to: "MIA-I2", built: { ...built, key: "MIA-I2", steps: steps.map((s) => ({ ...s, status: "Released", etapa: "publicado" })), published_at: "2026-11-17T21:00:00Z", evidence: [{ key: "MIA-I2-3", kind: "test", cite: "38 de 38", commit: "4c1e9a2abc", env: "prod", at: "x" }] } });
  assert.match(pub, /data-sel="publicado"/);
  assert.match(pub, /data-toca="published"[\s\S]*Nada te espera[\s\S]*Publicada a las/);
  assert.match(pub, /data-control="ficha-ajuste"[^>]*>Pedir un ajuste</);
  // Its evidence is on Publicado.
  assert.match(ficha({ ...detail("lista"), promoted_to: "MIA-I2", built: { ...built, key: "MIA-I2", steps: steps.map((s) => ({ ...s, status: "Released", etapa: "publicado" })), published_at: "2026-11-17T21:00:00Z", evidence: [] } }, "publicado"), /data-publicado="done"/);
});

test("I65-5, PLA-61: the old open panel, both copies of Journey and the retired Fila row are gone", () => {
  // PLA-I64 made the project's list the place a thing's row lives (components/corriente/todo.tsx).
  // The old open panel and both copies of Journey are gone.
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = `${d}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(f)) files.push(p);
    }
  };
  walk(fileURLToPath(new URL("../ui/src", import.meta.url)));
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    assert.ok(!src.includes("cor-opened"), `${f} still has cor-opened`);
    assert.ok(!src.includes("const Journey"), `${f} still has Journey`);
    assert.ok(!/cor-rail\b|cor-railstop|cor-stops-grid/.test(src), `${f} still has the rail`);
  }
});

test("PLA-63: an initiative that never was an idea is drawn born (no water before the dam); one from an idea is not", () => {
  const built = { key: "MIA-I3", steps: [{ status: "Done", etapa: "hecho" }], published_at: null, done: 1, total: 1 };
  const none = at("lista", { kind: "initiative", built, stops: at("lista").stops.map((s: Json) => ({ ...s, delivered: false })) });
  assert.equal(geo.rioOf(none).born, true);
  assert.equal(geo.rioOf(at("lista", { kind: "idea", built })).born, false);
});

test("PLA-I74-8, PLA-I94: a failed production build says so on Resumen; Publicado has the host's log and a red bar with «Pedir arreglo»; building and checking say so; a fix asked links to it", () => {
  const steps = [{ key: "MIA-I4-1", title: "Lista", status: "Merged", phase: 1, etapa: "integrado", pr: { number: 51, state: "merged", url: "u" } }];
  const deploy = { state: "error", sha: "abcdef1", url: "https://vercel.com/o/p/dpl_1", probe_url: null, log: "Type error: Property 'precio' does not exist", at: "2026-11-17T21:00:00Z", fix_key: null };
  const built = { key: "MIA-I4", title: "Lista", status: "Active", version: 2, done: 1, total: 1, can_close: false, steps, prs: [{ number: 51, state: "merged", url: "u", key: "MIA-I4-1" }], published_at: null, evidence: [], deploy };
  const d = { ...detail("lista"), promoted_to: "MIA-I4", built };
  const resumen = ficha(d);
  assert.match(resumen, /data-page="resumen"/);
  assert.match(resumen, /data-toca="failed"[\s\S]*Falló la publicación|Falló la publicación[\s\S]*data-toca="failed"/);
  assert.match(resumen, /data-control="resumen-publicado"/);
  const out = ficha(d, "publicado");
  assert.match(out, /data-page="publicado"/);
  assert.match(out, /data-deploy-log[\s\S]*Property &#x27;precio&#x27; does not exist/);
  assert.match(out, /data-ahora="bad"[\s\S]*Falló la publicación[\s\S]*El servicio no pudo construir la versión de producción/);
  assert.match(out, /data-control="ficha-pedir-arreglo"[^>]*>Pedir arreglo</);
  assert.match(out, /href="https:\/\/vercel.com\/o\/p\/dpl_1"/);
  assert.ok(!/espera publicarse/.test(out));
  const asked = ficha({ ...d, built: { ...built, deploy: { ...deploy, fix_key: "MIA-I4-2" } } }, "publicado");
  assert.match(asked, /Taller lo está arreglando[\s\S]*href="\/paso\/MIA-I4-2"[^>]*>Ver el arreglo/);
  const checking = ficha({ ...d, built: { ...built, deploy: { ...deploy, state: "checking", log: null } } }, "publicado");
  assert.match(checking, /data-ahora="live"[\s\S]*Comprobando[\s\S]*falta que la dirección de producción conteste/);
  assert.ok(!/data-deploy-log/.test(checking), "no log while checking");
  const building = ficha({ ...d, built: { ...built, deploy: { ...deploy, state: "building", log: null } } }, "publicado");
  assert.match(building, /Publicando[\s\S]*construye la versión de producción/);
  const live = ficha({ ...d, built: { ...built, steps: steps.map((s) => ({ ...s, status: "Released" })), published_at: "2026-11-17T21:00:00Z", deploy: null } }, "publicado");
  assert.ok(!/data-ahora=/.test(live), "no deploy bar once published");
  assert.match(live, /data-publicado="done"/);
});

test("PLA-I88-4: a promoted idea's address says it became the initiative, with a way to its own docs; others as before", () => {
  const steps = [{ key: "MIA-I1-1", title: "Botón Cobrar", status: "In progress", phase: 1, etapa: "construyendo", pr: null }];
  const built = { key: "MIA-I1", title: "Cobro", status: "Active", version: 3, done: 0, total: 1, can_close: false, steps, prs: [], published_at: null, evidence: [] };
  const viaIdea = ficha({ ...detail("lista"), promoted_to: "MIA-I1", built });
  assert.match(viaIdea, /data-idea-promovida="MIA-IDEA5"/);
  assert.match(viaIdea, /Abriste la idea MIA-IDEA5: pasó a ser esta iniciativa, MIA-I1\./);
  assert.match(viaIdea, /data-control="ficha-ver-idea"[^>]*>Ver lo que se escribió de la idea</);
  assert.equal(fichaMod.becameLine({ key: "MIA-IDEA5", kind: "idea", built }), "Abriste la idea MIA-IDEA5: pasó a ser esta iniciativa, MIA-I1.");
  // Opened through the initiative's own key, or an idea not promoted: no line.
  assert.equal(fichaMod.becameLine({ key: "MIA-I1", kind: "initiative", built }), null);
  assert.doesNotMatch(ficha(detail("plan")), /data-idea-promovida/);
});

test("PLA-I88-5: Diseño with no frames: an old design offers «Traer los marcos», a pressed one says Artist is on it, a new one keeps the notice", () => {
  const old = ficha({ ...detail("diseno"), frames: [], frames_old: true });
  assert.match(old, /data-marcos="antiguos"/);
  assert.match(old, /se diseñó antes de que Plania guardara los marcos/);
  assert.match(old, /data-control="ficha-traer-marcos"[^>]*>Traer los marcos</);
  assert.doesNotMatch(old, /no subió los marcos/, "it does not blame Artist");
  const asked = ficha({ ...detail("diseno"), frames: [], frames_old: true, frames_asked: true });
  assert.match(asked, /data-marcos="pedidos"/);
  assert.doesNotMatch(asked, /ficha-traer-marcos/);
  const fresh = ficha({ ...detail("diseno"), frames: [] });
  // PLA-I106-4: the notice is the shared page's line now.
  assert.match(fresh, /data-parada-vacia[^>]*>Artist no dejó marcos dibujados en esta parada\./);
  assert.doesNotMatch(fresh, /data-marcos=/);
});
