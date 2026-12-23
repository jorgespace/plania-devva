// Inicio's sections by the first-delivery guide's stage (ui/src/lib/inicio-secciones.ts): while the wizard runs the
// page is the guide and whatever already holds something; once the guide is gone every section shows as before.
// Pure, no database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { maquinaEnUso, modoDe, seccionesDe } from "../ui/src/lib/inicio-secciones.js";
import type { GuiaRead } from "../ui/src/lib/primera-entrega.js";
import type { Machine } from "../ui/src/lib/types.js";

const guia: GuiaRead = {
  visible: true,
  proyecto: null,
  maquina: "sin_revisar",
  company_paused: true,
  project_paused: true,
  iniciado: false,
  pedido: false,
  plan: "nada",
  entrega: "nada",
  fallo: null,
  est_pct_per_run: 3,
};
const proyecto = { slug: "zeep", title: "zeep" };
const corre = { company_paused: false, project_paused: false };

test("mode: no project is the welcome, a project before its first task is the start, then the usual page", () => {
  assert.equal(modoDe(guia, 0), "bienvenida");
  assert.equal(modoDe({ ...guia, maquina: "lista", proyecto }, 1), "arranque", "a project, paused");
  assert.equal(modoDe({ ...guia, maquina: "lista", proyecto, ...corre }, 1), "arranque", "started, the first task not sent");
  assert.equal(modoDe({ ...guia, maquina: "lista", proyecto, ...corre, pedido: true }, 1), "normal", "the first task went out");
  // A project the guide does not follow (no team) has nothing to start from the line: the usual page.
  assert.equal(modoDe(guia, 2), "normal");
  assert.equal(modoDe({ ...guia, visible: false }, 0), "normal");
  assert.equal(modoDe(undefined, 0), "normal", "a failed /api/guia never hides an established owner's page");
});

test("sections: the welcome is the guide alone; La máquina and Metas come with the first project", () => {
  const base = { proyectos: 1, metas: 0, maquinaEnUso: false };
  assert.deepEqual(seccionesDe({ ...base, modo: "arranque" }), { metas: true, maquina: true, cifrasMaquina: false });
  assert.deepEqual(seccionesDe({ ...base, modo: "normal" }), { metas: true, maquina: true, cifrasMaquina: false });
  // Whatever already holds something shows.
  const lleno = seccionesDe({ ...base, modo: "arranque", metas: 1, maquinaEnUso: true });
  assert.deepEqual([lleno.metas, lleno.maquina, lleno.cifrasMaquina], [true, true, true]);
  // The welcome: no project block, no empty goals; goals the owner already has still show.
  assert.deepEqual(seccionesDe({ ...base, modo: "bienvenida", proyectos: 0 }), { metas: false, maquina: false, cifrasMaquina: false });
  assert.equal(seccionesDe({ ...base, modo: "bienvenida", proyectos: 0, metas: 2 }).metas, true);
  // No project and no guide: goals as Inicio always had them.
  assert.deepEqual(seccionesDe({ ...base, modo: "normal", proyectos: 0, metas: null }), { metas: true, maquina: false, cifrasMaquina: false });
});

test("machine: in use once it runs, stores or found anything", () => {
  const m = (over: Partial<Machine["totals"]> = {}, findings = 0): Machine =>
    ({ machine: "mac", totals: { servers: 0, databases: 0, worktree_kb: 0, orphan: 0, stale: 0, ...over }, findings: Array.from({ length: findings }, () => ({ code: "x", key: null, detail: "", fix_hint: "" })), items: [] }) as Machine;
  assert.equal(maquinaEnUso(undefined, 0), false);
  assert.equal(maquinaEnUso(m(), 0), false);
  assert.equal(maquinaEnUso(m(), 1), true, "a live port");
  assert.equal(maquinaEnUso(m({ databases: 1 }), 0), true);
  assert.equal(maquinaEnUso(m({ worktree_kb: 10 }), 0), true);
  assert.equal(maquinaEnUso(m({}, 1), 0), true);
});

test("the page reads the rules; the city is never gated", () => {
  const src = readFileSync(new URL("../ui/src/pages/home.tsx", import.meta.url), "utf8");
  assert.match(src, /seccionesDe\(\{/);
  assert.match(src, /<Seccion show=\{ver\.metas\} id="metas"/);
  // Pedir left Inicio for the palette (ADR 0008).
  assert.doesNotMatch(src, /PedirHome/);
  assert.doesNotMatch(src, /ver\.ciudad/);
  // Same cache as the card: no request of its own.
  assert.match(src, /queryKey: \["guia"\]/);
});

test("the guide takes the page's mode: the welcome leads with no project, a line until the first task; the wizard stays mounted", () => {
  const card = readFileSync(new URL("../ui/src/components/home/guia-primera-entrega.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../ui/src/pages/home.tsx", import.meta.url), "utf8");
  assert.match(page, /const modo = modoDe\(guia\.data, listed\.length\);/);
  assert.match(page, /<GuiaPrimeraEntrega modo=\{modo\} \/>/);
  assert.match(card, /\{modo === "bienvenida" \? \(\s*<motion\.section key="bienvenida"/);
  assert.match(card, /\) : modo === "arranque" && r\.proyecto \? \(\s*<motion\.div key="linea"/);
  // The page's greeting is its one h1 (board InicioPrimera); the guide is a card under it, the example makes a first
  // project in one press.
  assert.match(card, /<h2 id="guia-titulo" className="in-guia-titulo">/);
  assert.doesNotMatch(card, /<h1/);
  assert.match(card, /mutationFn: api\.guiaEjemplo/);
  // The line is the owner's light: it waits on the owner.
  assert.match(card, /<div className="in-aviso ambar" role="status">/);
  // The dialog sits after the card's presence, so hiding the card never cuts the dialog's close short.
  assert.ok(card.indexOf("<GuiaWizard") > card.lastIndexOf("</AnimatePresence>"));
});

test("La máquina is a card of labelled rows beside the city, the projects a row of tiles under them (board Inicio)", () => {
  const parts = readFileSync(new URL("../ui/src/components/home/parts.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../ui/src/pages/home.tsx", import.meta.url), "utf8");
  const bloque = parts.slice(parts.indexOf("export function LaMaquina"), parts.indexOf("export function Proyectos"));
  assert.match(bloque, /<dl className="in-filas">/);
  assert.match(bloque, /data-fila="puertos"/);
  // The audit's warning: one row with each kind's count, the first finding as its title; the total rides on
  // «Ver la máquina». Nothing in the card opens on its own.
  assert.match(bloque, /data-fila="orden" role="status" title=\{avisos\?\.primero\?\.detail\} data-aviso-maquina/);
  assert.doesNotMatch(bloque, /<button/);
  assert.equal(bloque.match(/to="\/machine"/g)?.length, 1, "one way to the machine");
  assert.match(bloque, /\{warn > 0 \? w\.seeMachineWarnings\(warn\) : w\.seeMachine\}/);
  // Each tile carries its own ports.
  const proyectos = parts.slice(parts.indexOf("export function Proyectos"));
  assert.match(proyectos, /<TileCard t=\{x\} puertos=\{porProyecto\.get\(x\.slug\) \?\? \[\]\} \/>/);
  // In the plan's order: La máquina, then the goals beside the city, then the projects (PLA-I77-4: Próximo is gone).
  assert.doesNotMatch(page, /<Proximo/);
  const orden = ["<Ciudad", "<LaMaquina", "<Seccion show={ver.metas}", "<Proyectos"].map((t) => page.indexOf(t));
  assert.ok(orden.every((n, k) => n > 0 && (k === 0 || n > orden[k - 1]!)), String(orden));
});

test("La máquina and Metas read the same way: a title, labelled content, the way in at the foot", () => {
  const parts = readFileSync(new URL("../ui/src/components/home/parts.tsx", import.meta.url), "utf8");
  const goals = readFileSync(new URL("../ui/src/components/goals/goals-board.tsx", import.meta.url), "utf8");
  const bloque = parts.slice(parts.indexOf("export function LaMaquina"), parts.indexOf("export function Proyectos"));
  const metas = goals.slice(goals.indexOf("export function GoalsHome"), goals.indexOf("function MetaPrincipal"));
  assert.match(bloque, /<h2 id="la-mac-titulo" className="in-h3">\{w\.machine\}<\/h2>/);
  assert.match(metas, /<h2 id="metas-titulo" className="in-h3">\{w\.goals\}<\/h2>/);
  assert.match(bloque, /<Link to="\/machine" className="in-enlace">/);
  assert.match(metas, /<Link to="\/goals" className="in-enlace">\{w\.seeGoals\}<\/Link>/);
  // Neither card's title links anywhere on its own.
  for (const src of [bloque, metas]) {
    const cabeza = src.slice(src.indexOf("<h2"), src.indexOf("</h2>"));
    assert.doesNotMatch(cabeza, /<Link/);
  }
});
