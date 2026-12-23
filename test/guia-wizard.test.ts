// PLA-181: the first-delivery guide on Inicio as a short card and a three-step wizard (ui/src/components/home/guia-wizard.tsx,
// after the form-wizard-dialog pattern): requisitos, proyecto and iniciar (start the project, then its first task). The
// card counts those three; plan and entrega wait for the team and show on the card once they are done. Pure, no database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { listoSeccionWords } from "../ui/src/lib/listo.js";
import { FALTA, MACHINE_ITEMS, MACHINE_ITEMS_BY_NEED, REQUIRED } from "../ui/src/lib/falta.js";
import { test } from "node:test";
import { PASOS_ASISTENTE, PASOS_DE_ASISTENTE, alcanzable, pasoInicial, pasosDe, primeraEntregaWords, puedeSeguir, tarjetaDe, type GuiaRead } from "../ui/src/lib/primera-entrega.js";

const base: GuiaRead = {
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
const read = (over: Partial<GuiaRead>): GuiaRead => ({ ...base, ...over });
const proyecto = { slug: "zeep", title: "zeep" };

const corre = { company_paused: false, project_paused: false };

test("wizard: three steps; the third holds the start and the first task; plan and delivery stay out", () => {
  assert.deepEqual([...PASOS_ASISTENTE], ["maquina", "proyecto", "iniciar"]);
  assert.deepEqual(PASOS_DE_ASISTENTE.iniciar, ["reanudar", "pedido"]);
  for (const lang of ["es", "en"] as const) {
    const w = primeraEntregaWords(lang).asistente;
    assert.deepEqual(Object.keys(w.etiquetas), [...PASOS_ASISTENTE]);
  }
});

test("wizard: it opens at the first of its steps not done", () => {
  assert.equal(pasoInicial(pasosDe(base)), 0, "a fresh install: the requirements first");
  assert.equal(pasoInicial(pasosDe(read({ maquina: "lista" }))), 1);
  assert.equal(pasoInicial(pasosDe(read({ maquina: "lista", proyecto }))), 2);
  assert.equal(pasoInicial(pasosDe(read({ maquina: "lista", proyecto, ...corre }))), 2, "started, the first task still to send: the same step");
  // The requirements never hold the rest back: once a later step is done, the wizard opens at the next open one.
  assert.equal(pasoInicial(pasosDe(read({ maquina: "falta", proyecto }))), 2);
  assert.equal(pasoInicial(pasosDe(read({ maquina: "lista", proyecto, ...corre, pedido: true }))), 2, "all three done: the last one");
});

test("wizard: Continuar waits for its step, except the requirements'; the stepper opens what the required steps allow", () => {
  const fresh = pasosDe(base);
  assert.equal(puedeSeguir("maquina", fresh), true, "the requirements never hold the rest back");
  assert.equal(puedeSeguir("proyecto", fresh), false);
  const conProyecto = pasosDe(read({ proyecto }));
  assert.equal(puedeSeguir("proyecto", conProyecto), true);
  assert.equal(puedeSeguir("iniciar", conProyecto), false);
  assert.equal(puedeSeguir("iniciar", pasosDe(read({ proyecto, ...corre }))), false, "started but no task yet");
  assert.equal(puedeSeguir("iniciar", pasosDe(read({ proyecto, ...corre, pedido: true }))), true);
  // Clicking a step: the project step is always open (the requirements are optional), the third needs a project.
  assert.deepEqual([0, 1, 2].map((i) => alcanzable(i, fresh)), [true, true, false]);
  assert.deepEqual([0, 1, 2].map((i) => alcanzable(i, conProyecto)), [true, true, true]);
});

test("card: the wizard's three steps, the next one, and the team's turn after them", () => {
  const t1 = tarjetaDe(pasosDe(base));
  assert.deepEqual([t1.hechos, t1.total, t1.n, t1.actual?.id, t1.enAsistente], [0, 3, 1, "maquina", true]);
  assert.deepEqual(t1.segmentos, [{ id: "maquina", hecho: false }, { id: "proyecto", hecho: false }, { id: "iniciar", hecho: false }]);
  const t2 = tarjetaDe(pasosDe(read({ maquina: "lista" })));
  assert.deepEqual([t2.hechos, t2.n, t2.actual?.id, t2.enAsistente], [1, 2, "proyecto", true]);
  // Inside step 3 the card names the part it is on: the start, then the first task.
  const t3 = tarjetaDe(pasosDe(read({ maquina: "lista", proyecto })));
  assert.deepEqual([t3.hechos, t3.n, t3.actual?.id, t3.actual?.titulo], [2, 3, "reanudar", "Iniciar proyecto"]);
  const t3b = tarjetaDe(pasosDe(read({ maquina: "lista", proyecto, ...corre })));
  assert.deepEqual([t3b.hechos, t3b.n, t3b.actual?.id, t3b.actual?.titulo], [2, 3, "pedido", "Define una primera tarea"]);
  // After the three the team works: the card points at the plan, with no step number and outside the wizard.
  const t4 = tarjetaDe(pasosDe(read({ maquina: "lista", proyecto, ...corre, pedido: true })));
  assert.deepEqual([t4.hechos, t4.n, t4.actual?.id, t4.enAsistente], [3, null, "plan", false]);
  const t5 = tarjetaDe(pasosDe(read({ maquina: "lista", proyecto, ...corre, pedido: true, plan: "aprobado", entrega: "espera" })));
  assert.deepEqual([t5.n, t5.actual?.id, t5.enAsistente], [null, "entrega", false]);
  // Seen in the browser: the wizard done with the requirements never checked. The plan shows, the requirements aside.
  const sinMaquina = tarjetaDe(pasosDe(read({ maquina: "sin_revisar", proyecto, ...corre, pedido: true })));
  assert.deepEqual([sinMaquina.hechos, sinMaquina.n, sinMaquina.actual?.id, sinMaquina.maquinaPendiente], [2, null, "plan", true]);
  const conProyecto = tarjetaDe(pasosDe(read({ maquina: "falta", proyecto })));
  assert.deepEqual([conProyecto.n, conProyecto.actual?.id, conProyecto.maquinaPendiente], [3, "reanudar", true]);
  assert.deepEqual([t1.maquinaPendiente], [false]);
  for (const lang of ["es", "en"] as const) {
    const w = primeraEntregaWords(lang).tarjeta;
    assert.ok(w.paso(2, 3).includes("2"));
  }
  // The welcome lists the wizard's three steps (board InicioPrimera): a tick for each done, the current one marked, and
  // under each step not done its own way forward; Empezar only on the current one.
  const card = readFileSync(new URL("../ui/src/components/home/guia-primera-entrega.tsx", import.meta.url), "utf8");
  assert.match(card, /PASOS_ASISTENTE\.map\(\(id, i\) =>/);
  assert.match(card, /aria-current=\{t\.n === i \+ 1 \? "step" : undefined\}/);
  assert.match(card, /data-estado=\{hecho \? "hecho" : t\.n === i \+ 1 \? "ahora" : "luego"\}/);
  assert.match(card, /\{hecho \? <Ico name="check" size=\{14\} \/> : i \+ 1\}/);
  assert.match(card, /\{ahora \? \(\s*<div className="in-paso-botones">/);
});

test("wizard: the pattern's rules hold in the component", () => {
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  const card = readFileSync(new URL("../ui/src/components/home/guia-primera-entrega.tsx", import.meta.url), "utf8");
  // A stray click outside does not throw a half-filled step away; Escape and the close button still close.
  assert.match(src, /onInteractOutside=\{\(e\) => e\.preventDefault\(\)\}/);
  // The stepper: one labelled segment per step across the header (done green, current primary, ahead faint), and a
  // step is a button only where alcanzable allows it, never while something runs or the check is going.
  const stepper = src.slice(src.indexOf("function Stepper"), src.indexOf("function Marca"));
  assert.match(stepper, /<ol className="grid grid-cols-3 gap-2 sm:gap-3"/);
  assert.match(stepper, /hecho && !aqui \? "bg-status-done" : "bg-primary"/);
  assert.match(stepper, /\{w\.etiquetas\[id\]\}/);
  assert.match(stepper, /const abre = !aqui && !bloqueado && alcanzable\(i, pasos\);/);
  assert.match(stepper, /disabled=\{!abre\}/);
  assert.match(src, /<Stepper actual=\{actual\} pasos=\{pasos\} onIr=\{setActual\} bloqueado=\{busy \|\| corriendo\} \/>/);
  // Where you are sits beside the title, not at the foot.
  const cabecera = src.slice(src.indexOf("<DialogHeader"), src.indexOf("</DialogHeader>"));
  assert.match(cabecera, /data-paso-contador/);
  // Step 2 draws the form in place with the shared state: no second sheet opens from the dialog.
  assert.match(src, /useAgregarProyecto\(\)/);
  assert.doesNotMatch(src, /\?nuevo|NuevoProyecto/);
  // It never opens on its own: the card opens it from a button, closed at first.
  assert.match(card, /useState\(false\)/);
  assert.match(card, /onClick=\{\(\) => setAbierto\(true\)\}/);
});

test("wizard step 2: once added, the project's line and the pending items, centred in the step", () => {
  const w = primeraEntregaWords("es").asistente;
  assert.equal(w.agregadoCuerpo("CV", true), "El proyecto CV ya existe y está agregado, pero permanece en pausa junto con su equipo.");
  // Only what stops the team shows in the wizard; the optional settings are one line that points to the project's Ajustes.
  assert.equal(w.pendientes(1), "1 ajuste detiene al equipo.");
  assert.equal(w.pendientes(2), "2 ajustes detienen al equipo.");
  assert.equal(w.opcionalesLuego(4), "Quedan 4 ajustes opcionales: los encuentras en Ajustes del proyecto cuando quieras.");
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  const paso = src.slice(src.indexOf("function PasoProyecto"), src.indexOf("/**\n * Step 3"));
  // Added: the project arrives as a card with its team, then the pending items, the two centred together (my-auto).
  assert.match(paso, /<div className="my-auto grid gap-3" data-agregado>\s*<ProyectoAgregado /);
  assert.match(paso, /\.filter\(\(l\) => l\.para\)/);
  assert.match(paso, /<Aviso tono="owner" titulo=\{w\.asistente\.pendientes\(pendientes\.length\)\} data-pendientes/);
  assert.match(paso, /const opcionales = listo\.data \? porHacer\(opcionalesDe\(listo\.data\.items\)\) : 0;/);
  assert.doesNotMatch(paso, /\.que\b|\.como\b/);
  // The arrival card: the project's letter on its own hue, «Agregado», its team asleep until step 3 starts it.
  const card = src.slice(src.indexOf("function ProyectoAgregado"), src.indexOf("function Equipo"));
  assert.match(card, /style=\{\{ background: hueOf\(slug\) \}\}/);
  assert.match(card, /<Equipo seats=\{seats\} activo=\{activo\} \/>/);
  // Its next move is named on the foot, and focus goes there once the project lands.
  assert.match(src, /label: agregado \? w\.asistente\.irAIniciar : /);
  assert.equal(w.irAIniciar, "Ir a Iniciar");
  // The form in three parts, each ticking as it is filled and the next one lit; with no code, the second is skipped.
  assert.match(paso, /ubicacion: !a\.codigo \? "luego" : a\.code \? "hecho" : "ahora"/);
  assert.match(paso, /\{sinCodigo\s*\? null\s*: parte\(/);
  assert.match(paso, /parte\(\s*sinCodigo \? 2 : 3,/);
  // Each of the four options says in a few words what it means.
  for (const o of ["carpeta", "github", "ssh", "ninguno"]) assert.ok(w.opcionCorta[o], o);
  assert.match(paso, /<Link to=\{irHref\(slug, ir\)\}/);
  // GitHub's warning and a refused project are cards too: the owner's, and a failure (a missing branch is an offer).
  assert.match(paso, /<Aviso tono="owner" titulo=\{`\$\{githubAvisoWords\(\)\.titulo\}/);
  assert.match(paso, /<Aviso tono=\{a\.sinRama \? "info" : "bad"\}/);
  assert.match(src, /className="flex min-h-full flex-col gap-4" data-paso-alto/);
});

test("wizard step 3: «Estado del proyecto» with its badge, the start that folds away, then the first task", () => {
  const w = primeraEntregaWords("es").asistente;
  assert.equal(w.iniciarTitulo, "Estado del proyecto");
  assert.deepEqual([w.enPausa, w.activo, w.iniciar], ["En pausa", "Activo", "Iniciar proyecto"]);
  assert.equal(w.iniciarCuerpo("CV"), "El proyecto CV y su compañía ya están configurados y listos para iniciar su ejecución.");
  assert.equal(w.tareaTitulo, "Define una primera tarea");
  assert.equal(w.tareaCuerpo, "Establece una tarea sencilla y corta que permita completar una primera ejecución. El ejemplo puede modificarse.");
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  const paso = src.slice(src.indexOf("function PasoIniciar"), src.indexOf("export function GuiaWizard"));
  // The badge and the fold follow the server's state, never the press: a failed start never reads as Activo.
  assert.match(paso, /const activo = !r\.company_paused && !r\.project_paused;/);
  assert.match(paso, /\{activo \? w\.activo : w\.enPausa\}/);
  assert.match(paso, /\{activo \? null : \(\s*<motion\.p/);
  // 300 ms, ease-in-out, height, opacity and spacing together; none of it with reduced motion.
  assert.match(paso, /duration: reducido \? 0 : 0\.3, ease: "easeInOut"/);
  assert.match(paso, /exit=\{\{ height: 0, opacity: 0, paddingTop: 0 \}\}/);
  // Two parts, the current and the next: the start, then the task (faint, one line on when it opens, until it runs).
  assert.match(paso, /<Marca n=\{1\} estado=\{activo \? "hecho" : "ahora"\} \/>/);
  assert.match(paso, /<Marca n=\{2\} estado=\{activo \? "ahora" : "luego"\} \/>/);
  // The team as windows: dark while paused, each seat in its real state once it runs, the stagger only on the change.
  const equipo = src.slice(src.indexOf("function Equipo"), src.indexOf("function LoQueSigue"));
  assert.match(equipo, /const estado = !activo \|\| m\.state === "paused" \? "paused" : m\.state;/);
  assert.match(equipo, /transitionDelay: activo \? `\$\{i \* 90\}ms` : "0ms"/);
  // What comes after: four beats, the owner's marked; none is current while paused, the task while writing it, the
  // PO's plan once it is sent.
  const es = primeraEntregaWords("es").asistente;
  assert.deepEqual(es.sigue.pasos.map((p) => p.tuyo), [true, false, true, true]);
  assert.match(paso, /<LoQueSigue en=\{activo \? 0 : -1\} \/>/);
  assert.match(paso, /<LoQueSigue en=\{1\} \/>/);
  // Sent: the step stays open on «Tu tarea va en camino» with the PO's real state (the server's reason when it waits).
  assert.equal(es.enviada, "Tu tarea va en camino");
  assert.match(paso, /po\?\.state === "running" \? w\.poTrabaja : \(po\?\.next_start\?\.text \?\? w\.poEspera\)/);
  assert.match(src, /onSuccess: \(\) => refrescar\(\),\n/);
  assert.equal(es.pedirYTerminar, "Enviar tarea");
  assert.match(paso, /<p className="-mt-1 text-sm text-muted-foreground">\{w\.tareaAntes\}<\/p>/);
  // Starting is the foot's main button while the project is paused; the body holds no second one.
  assert.doesNotMatch(paso, /<Button|ActionButton/);
  assert.match(src, /primary = \{ label: reanudar\.isPending \? w\.asistente\.iniciando : w\.asistente\.iniciar, onClick: \(\) => reanudar\.mutate\(aReanudar\(r\)\)/);
});

test("wizard step 1: «Requisitos del entorno», its body, and Revisar that turns into Reintentar under the list", () => {
  const es = primeraEntregaWords("es");
  assert.equal(es.maquina.titulo, "Requisitos del entorno");
  assert.equal(es.asistente.maquinaCuerpo, "Valida los requisitos necesarios para iniciar el proyecto. Esta revisión no impide continuar con los siguientes pasos.");
  assert.equal(es.asistente.revisar, "Revisar");
  assert.equal(es.asistente.reintentar, "Reintentar");
  // The card names the step the same way.
  const t = tarjetaDe(pasosDe(base));
  assert.equal(t.actual?.titulo, "Requisitos del entorno");
  assert.match(es.tarjeta.maquina, /requisitos del entorno/);
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  const paso = src.slice(src.indexOf("function PasoRequisitos"), src.indexOf("function Tablero"));
  // «Revisar» is the step's next action: the foot's main button, with «Omitir» beside it (the step is optional).
  assert.match(src, /primary = \{ label: revisando \? w\.asistente\.revisando : w\.asistente\.revisar, onClick: \(\) => void revisar\(false\)/);
  assert.match(src, /secondary = \{ label: w\.asistente\.omitir, onClick: sigue/);
  // First press: the recent reading if any (no ?fresh); Reintentar: a new check, as «Revisar otra vez» does.
  assert.match(src, /api\.machineCheck\(fresh\)/);
  assert.match(src, /onReintentar=\{\(\) => void revisar\(true\)\}/);
  assert.match(src, /if \(corriendo\) return;/);
  // While a check runs only its line shows (a spinner and the state's words): no cards, no button to press twice.
  // While a check runs: the board's dots breathe and one line says how long it takes; no fix cards, no Reintentar.
  assert.match(paso, /const leida = !corriendo && fase !== "sin_revisar" && fase !== "error" \? lectura : undefined;/);
  const espera = paso.slice(paso.indexOf("{corriendo ? ("), paso.indexOf("{leida ? ("));
  assert.match(espera, /animate-spin/);
  assert.match(espera, /fase === "revisando" \? w\.revisandoPrimera : w\.revisandoOtraVez/);
  assert.doesNotMatch(espera, /<Button|Aviso|reintentar/);
  // The board: the ten requirements as rows that stay put, each turning into its answer when the reading lands, one
  // after another; the count in the display face; optional ones say so before the check, and sit after every required one.
  const tablero = src.slice(src.indexOf("function Tablero"), src.indexOf("/** Step 2"));
  assert.match(tablero, /\{MACHINE_ITEMS_BY_NEED\.map\(\(id, n\) =>/);
  assert.deepEqual([...MACHINE_ITEMS_BY_NEED].sort(), [...MACHINE_ITEMS].sort());
  assert.deepEqual(MACHINE_ITEMS_BY_NEED.slice(-4), ["gh", "isolation", "pg_dump", "chrome"]);
  assert.ok(MACHINE_ITEMS_BY_NEED.slice(0, -4).every((id) => REQUIRED[id]));
  assert.match(tablero, /delay: item && !reducido \? n \* 0\.045 : 0/);
  assert.match(tablero, /font-display text-base font-black tabular-nums/);
  assert.match(tablero, /!REQUIRED\[id\] \? w\.opcionalMarca : null/);
  assert.equal(es.asistente.listas(9, 10), "9 de 10 listas");
  // Then what it means and what comes next, then each missing item's fix card, then Reintentar.
  assert.match(paso, /falta\.length === 0 \? w\.maquinaLista : w\.maquinaFalta/);
  assert.match(es.asistente.maquinaLista, /Siguiente: agrega tu primer proyecto/);
  assert.match(paso, /<Aviso key=\{i\.id\} tono="bad" titulo=\{i\.name\}/);
  // An optional item has no card: one sentence in a tooltip on its mark on the board says what is lost without it.
  assert.doesNotMatch(paso, /tono="info"/);
  assert.match(tablero, /const pista = estado === "optional" \? fw\.optionalHint\[id\] : undefined;/);
  assert.match(tablero, /<TooltipContent[^>]*>\s*\{pista\}/);
  assert.equal(FALTA.es.optionalHint.chrome, "Las capturas de pantalla estarán deshabilitadas si Google Chrome no está instalado.");
  for (const id of MACHINE_ITEMS.filter((i) => !REQUIRED[i])) {
    assert.ok(FALTA.es.optionalHint[id] && FALTA.en.optionalHint[id], `${id} has a hint in both languages`);
  }
  // The foot names the next step once the machine is read.
  assert.match(src, /id === "maquina" && lectura \? w\.asistente\.irAProyecto : w\.asistente\.continuar/);
  // The dialog is wider than the shadcn default for this list (768px).
  assert.match(src, /sm:max-w-3xl/);
  // Every step keeps the project step's height, so going from 1 to 2 does not grow the dialog; it sits inside the
  // scroller, so a short window still scrolls instead of pushing the footer out.
  assert.match(src, /overflow-y-auto px-5 py-5" data-paso-cuerpo/);
  assert.ok(src.indexOf("data-paso-cuerpo") < src.indexOf("data-paso-alto"));
  // One fixed height for the dialog, so no step or state makes it grow or shrink; Atrás is hidden on the first step.
  assert.match(src, /"flex h-\[min\(720px,calc\(100svh-2rem\)\)\] flex-col/);
  assert.match(src, /max-sm:h-\[min\(720px,calc\(100svh-1rem\)\)\]/);
  assert.doesNotMatch(src, /max-h-\[min\(760px/);
  assert.match(src, /\{actual === 0 \|\| \(id === "iniciar" && r\.pedido\) \? \(\s*<span aria-hidden \/>/);
  assert.match(src, /className="flex min-h-full flex-col gap-4" data-paso-alto/);
  // Continuar stays at the foot and is never held by this step.
  assert.equal(puedeSeguir("maquina", pasosDe(read({ maquina: "falta" }))), true);
});

test("wizard step 1: one line per state; a check in progress never reads as a failed one", async () => {
  const { requisitosFase } = await import("../ui/src/lib/primera-entrega.js");
  const f = (o: Partial<{ pedido: boolean; corriendo: boolean; hayLectura: boolean; fallo: boolean }>) => requisitosFase({ pedido: false, corriendo: false, hayLectura: false, fallo: false, ...o });
  assert.equal(f({}), "sin_revisar");
  assert.equal(f({ pedido: true, corriendo: true }), "revisando", "first press: checking, not failed");
  assert.equal(f({ pedido: true, corriendo: true, fallo: true }), "revisando", "the case the owner saw: an earlier failure while a new check runs");
  assert.equal(f({ pedido: true, corriendo: true, hayLectura: true }), "revisando_otra_vez");
  assert.equal(f({ pedido: true, hayLectura: true }), "listo");
  assert.equal(f({ pedido: true, fallo: true }), "error");
  assert.equal(f({ pedido: true, fallo: true, hayLectura: true }), "error");
  for (const lang of ["es", "en"] as const) {
    const w = primeraEntregaWords(lang).asistente;
    const lines = [w.revisandoPrimera, w.revisandoOtraVez, w.revisarFallo];
    assert.equal(new Set(lines).size, 3, "each state says its own thing");
  }
  // The headline once nothing is missing.
  const { machineHeadline } = await import("../ui/src/lib/falta.js");
  assert.equal(machineHeadline([{ state: "ok" }] as never, "es"), "El entorno está listo para continuar.");
});

test("wizard polish: focus opens on the step's next action, the code options are one radio group, every warning is a card", () => {
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  const aviso = readFileSync(new URL("../ui/src/components/home/aviso.tsx", import.meta.url), "utf8");
  // Opening focuses the foot's main button (the step's next action), else the step's first control; never the stepper.
  assert.match(src, /const primero = principal\.current && !principal\.current\.disabled \? principal\.current : cuerpo\.current\?\.querySelector/);
  // One Tab stop in the options; arrows move from the option in focus and choose it.
  assert.match(src, /tabIndex=\{a\.codigo \? \(a\.codigo === o\.key \? 0 : -1\) : i === 0 \? 0 : -1\}/);
  assert.match(src, /ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1/);
  assert.match(src, /findIndex\(\(o\) => o\.key === \(enFoco \?\? a\.codigo\)\)/);
  // A focused option is a wider offset ring, never the chosen look.
  assert.match(src, /focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover/);
  // The card: three tones by whose move it is; a failure is read out at once, the rest in order.
  assert.match(aviso, /role=\{tono === "bad" \? "alert" : "status"\}/);
  assert.match(aviso, /tono === "owner" && "border-status-owner\/40 bg-status-owner\/5"/);
  // No hand-drawn warning boxes left in the wizard: every one goes through Aviso.
  assert.doesNotMatch(src, /border-destructive\/40|border-status-owner\/40/);
});

test("wizard polish: a passed step with something missing stays orange; options read pressable before a choice; the close sits on the title's line", () => {
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  // The requirements never hold the wizard back, so step 1 can be passed undone: its segment fills in the owner's colour
  // and a screen reader hears that something is missing, instead of the bar reading as if the step was never visited.
  assert.match(src, /const falta = !hecho && !aqui && i < actual;/);
  assert.match(src, /falta \? "bg-status-owner" : hecho && !aqui \? "bg-status-done" : "bg-primary"/);
  assert.match(src, /<span className="sr-only">\{` · \$\{w\.etiquetaFalta\}`\}<\/span>/);
  assert.equal(primeraEntregaWords("es").asistente.etiquetaFalta, "falta algo");
  // Before any choice every option is full strength; only after one do the others step back to muted.
  assert.match(src, /a\.codigo === o\.key \? "border-foreground\/70[^"]*" : a\.codigo \? "text-muted-foreground/);
  assert.match(src, /\[&>\[data-slot=dialog-close\]\]:top-\[1\.125rem\]/);
});

test("PLA-I88-3: step 3 asks for the goal when the project has none; «Enviar tarea» waits for it and saves it first", async () => {
  const { puedeEnviar } = await import("../ui/src/lib/primera-entrega.js");
  assert.equal(puedeEnviar({ sin_meta: true }, "Un documento", ""), false, "no goal typed: the send waits");
  assert.equal(puedeEnviar({ sin_meta: true }, "Un documento", "Lanzar la beta"), true);
  assert.equal(puedeEnviar({ sin_meta: false }, "Un documento", ""), true, "a project with a goal is not asked");
  assert.equal(puedeEnviar({}, "Un documento", ""), true, "an older server: as before");
  assert.equal(puedeEnviar({ sin_meta: true }, " ", "Meta"), false);
  const w = primeraEntregaWords("es").asistente;
  assert.equal(w.metaTitulo, "La meta del proyecto");
  const src = readFileSync(new URL("../ui/src/components/home/guia-wizard.tsx", import.meta.url), "utf8");
  const paso = src.slice(src.indexOf("function PasoIniciar"), src.indexOf("export function GuiaWizard"));
  assert.match(paso, /\{r\.sin_meta && \(\s*<div className="grid gap-1\.5" data-pide-meta>/);
  assert.match(src, /disabled: busy \|\| !puedeEnviar\(r, pedido, meta\), control: "guia-pedir"/);
  // Saved through the Panel's route, before the task goes out.
  assert.match(src, /if \(r\.sin_meta\) await api\.createGoal\(\{ project: slug, title: meta\.trim\(\)[^\n]*\n[\s\S]*?return api\.askProject\(slug/);
});
