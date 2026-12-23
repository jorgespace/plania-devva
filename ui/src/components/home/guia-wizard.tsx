import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, Loader2Icon, MinusIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { toast } from "sonner";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { CopyCommand } from "@/components/copy-command";
import { useAgregarProyecto } from "@/components/agregar/use-agregar-proyecto";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Fix } from "@/pages/falta";
import { Aviso } from "@/components/home/aviso";
import { FALTA, MACHINE_ITEMS, MACHINE_ITEMS_BY_NEED, REQUIRED, type MachineCheckReading } from "@/lib/falta";
import { localTime } from "@/lib/time";
import { api } from "@/lib/api";
import { githubAvisoWords } from "@/lib/github-aviso";
import { HOJAS_WORDS } from "@/lib/hojas-words";
import { words } from "@/lib/i18n";
import { irHref } from "@/components/listo";
import { listoGrupos, listoIrA, listoSeccionWords } from "@/lib/listo";
import { opcionalesDe, porHacer } from "@/lib/ajustes-opcionales";
import { META_MAX, NOMBRE_MAX, agregarError, agregarWords, codigoOpciones } from "@/lib/nuevo-proyecto";
import { PASOS_ASISTENTE, aReanudar, alcanzable, asistenteHecho, pasoInicial, pasosDe, pedidoSugerido, primeraEntregaWords, puedeEnviar, puedeSeguir, requisitosFase, type GuiaRead, type PasoAsistente, type RequisitosFase } from "@/lib/primera-entrega";
import { hueOf, seatName } from "@/lib/corriente";
import { cn } from "@/lib/utils";
import styles from "./guia-wizard.module.css";

// PLA-181: the first-delivery wizard, the guide's first four steps in three (requisitos, proyecto, iniciar: start the project and
// send its first task), after the form-wizard-dialog pattern. A compact, centered stepper whose steps open once the
// required ones before them are done, one step at a time, Atrás and the step's own action at the foot, and no closing on a stray click outside (Escape and the close button still close).
// Steps 5 and 6 wait for the team and stay on the card (guia-primera-entrega.tsx). It never opens on its own.

// Motion. The wizard is seen a handful of times, so it may take a little care, but never hold the owner up: entrances
// ease out under 250ms, exits are quicker, and only opacity, transform and a 2px blur move. Reduced motion keeps the
// fades and drops every movement. Entrances of rows and fields are CSS (guia-wizard.module.css).
const entra = { duration: motionTokens.duration.standard, ease: [...motionTokens.ease.enter] } as const;
const sale = { duration: motionTokens.duration.exit, ease: [...motionTokens.ease.standard] } as const;
const blur = `blur(${motionTokens.blur.subtle}px)`;

/** A step's body slides in from the side it comes from (forward from the right, Atrás from the left) and leaves the other way. */
function pasoMotion(reducido: boolean): Variants {
  return {
    entra: (dir: number) => (reducido ? { opacity: 0 } : { opacity: 0, x: dir * 20, filter: blur }),
    queda: { opacity: 1, x: 0, filter: "blur(0px)", transition: entra, transitionEnd: { filter: "none" } },
    sale: (dir: number) => (reducido ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, x: dir * -12, filter: blur, transition: sale }),
  };
}

/** A small swap in place (a number for a tick, one label for another): the new one grows in from 0.6, never from nothing. */
function swap(reducido: boolean) {
  return reducido
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.1 } }
    : {
        initial: { opacity: 0, scale: 0.6, filter: blur },
        animate: { opacity: 1, scale: 1, filter: "blur(0px)" },
        exit: { opacity: 0, scale: 0.6, filter: blur, transition: sale },
        transition: { ...motionTokens.spring.snappy, opacity: entra, filter: entra },
      };
}

/**
 * The wizard's progress, the header's widest element: one segment per step with its number and name under it. Done is
 * green with a tick, the current step is the primary colour and named in full, the steps ahead stay faint. A segment
 * fills from the left when its step is reached (a transition, so it moves only when the step changes). A reachable
 * step opens on a press.
 */
function Stepper({ actual, pasos, onIr, bloqueado }: { actual: number; pasos: ReturnType<typeof pasosDe>; onIr: (i: number) => void; bloqueado: boolean }) {
  const w = primeraEntregaWords().asistente;
  return (
    <ol className="grid grid-cols-3 gap-2 sm:gap-3" aria-label={w.titulo} data-stepper>
      {PASOS_ASISTENTE.map((id, i) => {
        const hecho = asistenteHecho(id, pasos);
        const aqui = i === actual;
        // Passed but not done: only the requirements can be (they never hold the rest back). It stays in the owner's
        // colour, so the bar never reads as if that step had not been visited (DESIGN.md, the Owner's Light Rule).
        const falta = !hecho && !aqui && i < actual;
        // A step opens once every required one before it is done; the requirements are optional and never hold it.
        const abre = !aqui && !bloqueado && alcanzable(i, pasos);
        return (
          <li key={id} className="min-w-0" data-paso-asistente={id} data-hecho={hecho ? "1" : undefined} data-falta={falta ? "1" : undefined}>
            <button
              type="button"
              className={cn(
                "grid w-full min-w-0 gap-2 rounded-lg p-1 text-left outline-none transition-[background-color,scale,translate] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                abre ? "cursor-pointer active:scale-[0.98] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-foreground/5" : "cursor-default",
              )}
              aria-current={aqui ? "step" : undefined}
              disabled={!abre}
              onClick={() => onIr(i)}
              data-control={`guia-ir-${id}`}
            >
              <span className="relative h-1.5 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
                <span
                  className={cn(
                    "absolute inset-0 origin-left transition-[scale,translate,background-color] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                    hecho || aqui || falta ? "scale-x-100" : "scale-x-0",
                    falta ? "bg-status-owner" : hecho && !aqui ? "bg-status-done" : "bg-primary",
                  )}
                  data-segmento={id}
                />
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-xs">
                <span
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold transition-colors duration-200 motion-reduce:transition-none",
                    aqui ? "bg-primary text-primary-foreground" : hecho ? "bg-status-done/15 text-ink-done" : falta ? "bg-status-owner/15 text-status-owner" : "bg-foreground/10 text-muted-foreground",
                  )}
                >
                  {hecho && !aqui ? <CheckIcon className="size-3" aria-hidden /> : i + 1}
                </span>
                <span className={cn("truncate", aqui ? "font-semibold text-foreground" : hecho || falta ? "text-foreground/80" : "text-muted-foreground")}>
                  {w.etiquetas[id]}
                  {falta ? <span className="sr-only">{` · ${w.etiquetaFalta}`}</span> : null}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** A sub-step's marker inside a step, the same as Inicio's welcome list: a tick when done, the number otherwise. */
function Marca({ n, estado }: { n: number; estado: "hecho" | "ahora" | "luego" }) {
  return (
    <span
      className={cn(
        "grid size-8 place-items-center rounded-full text-sm font-semibold transition-colors duration-300 motion-reduce:transition-none",
        estado === "ahora" ? "bg-primary text-primary-foreground" : estado === "hecho" ? "bg-status-done/15 text-ink-done" : "bg-muted text-muted-foreground",
      )}
      aria-hidden
    >
      {estado === "hecho" ? <CheckIcon className="size-4" /> : n}
    </span>
  );
}

/**
 * Step 1: the environment requirements. The check is the step's next action, so it is the foot's main button
 * («Revisar», with «Omitir» beside it: it is optional); the wizard holds its state (requisitosFase). Before it runs the
 * step names what it looks at. While it runs only its line shows. After it, each thing missing is its own card (what is
 * wrong and the fix); an optional one only says what is lost without it, in a tooltip on its mark on the board, and
 * what is ready folds into one line; «Reintentar» checks again.
 */
function PasoRequisitos({ fase, lectura, onReintentar }: { fase: RequisitosFase; lectura: MachineCheckReading | undefined; onReintentar: () => void }) {
  const w = primeraEntregaWords().asistente;
  const fw = words(FALTA);
  const corriendo = fase === "revisando" || fase === "revisando_otra_vez";
  // A reading shows on the board only once it is the answer to this opening's press (not while a new check runs).
  const leida = !corriendo && fase !== "sin_revisar" && fase !== "error" ? lectura : undefined;
  const reintentar = (
    <Button type="button" variant="outline" size="sm" className="transition-transform active:scale-[0.97] motion-reduce:transition-none" onClick={onReintentar} data-control="guia-reintentar" data-fase={fase}>
      <RefreshCwIcon className="size-4" aria-hidden />
      {w.reintentar}
    </Button>
  );
  const falta = leida?.items.filter((i) => i.state === "missing") ?? [];
  return (
    <div className="grid gap-3" data-requisitos data-fase={fase}>
      {fase === "error" ? <Aviso tono="bad" titulo={w.revisarFallo} accion={reintentar} className={styles.aparece} data-revisar-fallo /> : null}
      <Tablero fase={fase} lectura={leida} />
      {/* While it runs, how long it takes: the Claude test is the slow part. */}
      {corriendo ? (
        <p className={cn("flex items-center gap-2 px-1 text-sm text-muted-foreground", styles.aparece)} data-revisando>
          <Loader2Icon className="size-4 shrink-0 animate-spin" aria-hidden />
          {fase === "revisando" ? w.revisandoPrimera : w.revisandoOtraVez}
        </p>
      ) : null}
      {leida ? (
        // What the reading means and what comes next, then each missing item's fix: the reading lands row by row.
        <div className={cn("grid gap-2.5", styles.lectura)}>
          <p className={cn("flex items-start gap-2 text-sm", falta.length === 0 ? "text-foreground" : "text-muted-foreground")} data-siguiente={falta.length === 0 ? "proyecto" : "arreglar"}>
            {falta.length === 0 ? <CheckIcon className="mt-0.5 size-4 shrink-0 text-ink-done" aria-hidden /> : null}
            {falta.length === 0 ? w.maquinaLista : w.maquinaFalta}
          </p>
          {falta.map((i) => (
            <Aviso key={i.id} tono="bad" titulo={i.name} data-requisito={i.id}>
              <p>{i.sentence}</p>
              {i.fix ? <Fix fix={i.fix} /> : null}
            </Aviso>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {reintentar}
            <span className="text-xs text-muted-foreground">{fw.checkedAt(localTime(leida.checked_at))}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Step 1's board: the ten requirements as rows that stay put from the first look to the answer. Before the check a quiet
 * dot (optional ones say so); while it runs every dot breathes (they are checked together, so none is shown ahead of
 * the others); when the reading lands each row turns into its answer, one after another (45ms apart, about half a
 * second in all: the answer is already here, the stagger only lets the eye follow it). The count, in the display
 * face, says where it stands.
 */
function Tablero({ fase, lectura }: { fase: RequisitosFase; lectura: MachineCheckReading | undefined }) {
  const w = primeraEntregaWords().asistente;
  const fw = words(FALTA);
  const reducido = useReducedMotion() ?? false;
  const corriendo = fase === "revisando" || fase === "revisando_otra_vez";
  const porId = new Map(lectura?.items.map((i) => [i.id, i]) ?? []);
  const listas = lectura?.items.filter((i) => i.state === "ready").length ?? 0;
  const total = lectura?.items.length ?? MACHINE_ITEMS.length;
  const cuenta = corriendo ? w.revisandoCuenta : w.porRevisar(MACHINE_ITEMS.length);
  return (
    <section className="rounded-xl border bg-muted/20" aria-labelledby="guia-tablero" data-tablero={lectura ? "leido" : corriendo ? "revisando" : "sin_revisar"}>
      <div className="flex items-baseline justify-between gap-3 border-b px-4 py-2.5">
        <h3 id="guia-tablero" className="text-sm font-semibold">
          {w.tablero}
        </h3>
        <p className="text-sm text-muted-foreground" role="status" aria-live="polite" aria-label={lectura ? w.listas(listas, total) : undefined} data-cuenta>
          {lectura ? (
            <>
              <span className={cn("font-display text-base font-black tabular-nums", listas === total ? "text-ink-done" : "text-foreground")}>{listas}</span> {w.listasResto(total)}
            </>
          ) : (
            cuenta
          )}
        </p>
      </div>
      <ul className="grid gap-x-6 px-4 py-2 sm:grid-cols-2">
        {MACHINE_ITEMS_BY_NEED.map((id, n) => {
          const item = porId.get(id);
          const estado = item?.state ?? (corriendo ? "revisando" : "sin_revisar");
          // An optional item that is not there says what is lost without it in a tooltip on its mark, nothing more.
          const pista = estado === "optional" ? fw.optionalHint[id] : undefined;
          const marca = (icono: ReactNode) =>
            pista ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="grid size-5 shrink-0 cursor-help place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={pista} data-pista={id}>
                    {icono}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6} className="text-pretty">
                  {pista}
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className="grid size-5 shrink-0 place-items-center" aria-hidden>
                {icono}
              </span>
            );
          return (
            <li key={id} className="flex min-h-9 items-center gap-2.5 border-b border-border/50 py-1.5 text-sm last:border-b-0 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0" data-requisito-fila={id} data-estado={estado}>
              {marca(
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.span
                    key={estado}
                    className="grid place-items-center"
                    initial={reducido ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ duration: 0.3, delay: item && !reducido ? n * 0.045 : 0, ease: [...motionTokens.ease.enter] }}
                  >
                    {estado === "ready" ? (
                      <span className="grid size-5 place-items-center rounded-full bg-status-done/15 text-ink-done">
                        <CheckIcon className="size-3.5" />
                      </span>
                    ) : estado === "missing" ? (
                      <span className="grid size-5 place-items-center rounded-full bg-destructive/15 text-destructive">
                        <XIcon className="size-3.5" />
                      </span>
                    ) : estado === "optional" ? (
                      <span className="grid size-5 place-items-center rounded-full bg-muted text-muted-foreground">
                        <MinusIcon className="size-3.5" />
                      </span>
                    ) : (
                      <span className={cn("size-2 rounded-full bg-muted-foreground/40", estado === "revisando" && "animate-pulse bg-muted-foreground/70 motion-reduce:animate-none")} />
                    )}
                  </motion.span>
                </AnimatePresence>,
              )}
              <span className={cn("min-w-0 flex-1 truncate", estado === "missing" ? "font-medium text-foreground" : estado === "ready" ? "text-foreground" : "text-muted-foreground")}>{fw.names[id]}</span>
              <span className={cn("shrink-0 text-xs", estado === "missing" ? "font-medium text-destructive" : estado === "ready" ? "text-ink-done" : "text-muted-foreground")}>
                {item ? fw.states[item.state] : !REQUIRED[id] ? w.opcionalMarca : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Step 2: «Agregar un proyecto» in the app's look, the same state and rules as Compañía's sheet. */
function PasoProyecto({ r, a, onEjemplo, ejemploBusy }: { r: GuiaRead; a: ReturnType<typeof useAgregarProyecto>; onEjemplo: () => void; ejemploBusy: boolean }) {
  const w = primeraEntregaWords();
  const h = words(HOJAS_WORDS);
  const ag = agregarWords();
  const slug = a.make.data?.slug ?? r.proyecto?.slug ?? null;
  const listo = useQuery({ queryKey: ["readiness", slug], queryFn: () => api.readiness(slug!), enabled: !!slug });
  if (r.proyecto || a.make.data) {
    // Only what stops the team shows here, each with its sentence (the problem and its fix) and a link to where it is
    // fixed. The optional settings are the project's, not the wizard's: one line names how many, and they wait in the
    // project's Ajustes (lib/ajustes-opcionales.ts), with a count on its door.
    if (!slug) return null;
    const pendientes = listo.data ? (listoGrupos(listo.data.items).find((g) => g.key === "falta")?.lineas ?? []).filter((l) => l.para) : [];
    const opcionales = listo.data ? porHacer(opcionalesDe(listo.data.items)) : 0;
    const lw = listoSeccionWords();
    // The project arrives as a card with its team, then what stops it, if anything; the two centred together in the step.
    return (
      <div className="my-auto grid gap-3" data-agregado>
        <ProyectoAgregado slug={slug} title={r.proyecto?.title ?? a.name.trim()} activo={!r.company_paused && !r.project_paused} />
        {pendientes.length > 0 ? (
          <Aviso tono="owner" titulo={w.asistente.pendientes(pendientes.length)} data-pendientes={pendientes.length}>
            <p>{w.asistente.pendientesResumen}</p>
            <ul className="mt-2 grid divide-y divide-border/70 border-t border-border/70" data-filas>
              {pendientes.map((l) => {
                const ir = listoIrA(l.id);
                return (
                  <li key={l.key} className="grid gap-1 py-3 last:pb-0" data-pendiente={l.id}>
                    <p className="font-medium text-foreground">{l.titulo}</p>
                    <p>{l.texto}</p>
                    {ir ? (
                      <Link to={irHref(slug, ir)} className="justify-self-start rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring" data-control={`guia-ir-${l.id}`}>
                        {w.asistente.irA(lw.lugar[ir.tab])} ›
                      </Link>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Aviso>
        ) : null}
        {opcionales > 0 ? (
          <p className="text-sm text-pretty text-muted-foreground" data-opcionales={opcionales}>
            {w.asistente.opcionalesLuego(opcionales)}
          </p>
        ) : null}
      </div>
    );
  }
  const opcion = codigoOpciones().find((o) => o.key === a.codigo);
  const sinCodigo = a.codigo === "ninguno";
  const nombreListo = !!a.name.trim() && !(a.pideMeta && !a.goal.trim());
  const estados = {
    donde: a.codigo ? "hecho" : "ahora",
    ubicacion: !a.codigo ? "luego" : a.code ? "hecho" : "ahora",
    nombre: nombreListo && (sinCodigo || a.code) ? "hecho" : a.codigo && (sinCodigo || a.code) ? "ahora" : "luego",
  } as const;
  const parte = (n: number, estado: "hecho" | "ahora" | "luego", titulo: string, cuerpo: React.ReactNode, key: string) => (
    <li key={key} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3" aria-current={estado === "ahora" ? "step" : undefined} data-parte={key} data-parte-estado={estado}>
      <Marca n={n} estado={estado} />
      <div className="grid min-w-0 gap-2">
        <p className={cn("flex min-h-8 items-center font-display font-bold tracking-tight transition-colors duration-300", estado === "luego" && "text-muted-foreground")}>{titulo}</p>
        {cuerpo}
      </div>
    </li>
  );
  return (
    <form
      id="guia-agregar"
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        a.send(a.sinRama);
      }}
    >
      <ol className="grid gap-4">
        {parte(
          1,
          estados.donde,
          w.asistente.partes.donde,
          <>
            {/* A radio group the keyboard way: one Tab stop (the chosen option, else the first), arrows move and choose. */}
            <div
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
              role="radiogroup"
              aria-label={h.whereCodeLabel}
              onKeyDown={(e) => {
                const paso = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
                if (!paso) return;
                e.preventDefault();
                const ops = codigoOpciones();
                // From the option in focus: with nothing chosen yet, → from the first moves to the second.
                const enFoco = (document.activeElement as HTMLElement | null)?.dataset.codigoOpcion;
                const i = ops.findIndex((o) => o.key === (enFoco ?? a.codigo));
                const sig = ops[(i + paso + ops.length) % ops.length]!;
                a.elegir(sig.key);
                e.currentTarget.querySelector<HTMLButtonElement>(`[data-codigo-opcion="${sig.key}"]`)?.focus();
              }}
            >
              {codigoOpciones().map((o, i) => (
                <button
                  key={o.key}
                  type="button"
                  role="radio"
                  aria-checked={a.codigo === o.key}
                  tabIndex={a.codigo ? (a.codigo === o.key ? 0 : -1) : i === 0 ? 0 : -1}
                  onClick={() => a.elegir(o.key)}
                  data-codigo-opcion={o.key}
                  className={cn(
                    // Focus is a wider, offset ring in the focus colour, so a focused option never reads as the chosen one (a 1px ring).
                    "grid min-h-14 content-center gap-0.5 rounded-lg border px-3 py-2 text-center outline-none transition-[color,background-color,border-color,box-shadow,scale,translate] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover active:scale-[0.97] motion-reduce:transition-none",
                    a.codigo === o.key ? "border-foreground/70 bg-foreground/10 text-foreground ring-1 ring-foreground/40" : a.codigo ? "text-muted-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/30 [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground" : "text-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/30 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-foreground/5",
                  )}
                >
                  <span className="text-sm font-semibold">{o.label}</span>
                  <span className={cn("text-xs", a.codigo === o.key ? "text-foreground/75" : "text-muted-foreground")}>{w.asistente.opcionCorta[o.key]}</span>
                </button>
              ))}
            </div>
            {/* Keyed by the option, so the hint fades in again when the choice changes. */}
            {opcion ? (
              <p key={opcion.key} className={cn("text-xs text-pretty text-muted-foreground", styles.aparece)}>
                {opcion.hint}
              </p>
            ) : null}
          </>,
          "donde",
        )}

        {sinCodigo
          ? null
          : parte(
              2,
              estados.ubicacion,
              a.codigo ? w.asistente.partes.ubicacion[a.codigo]! : w.asistente.partes.ubicacionTitulo,
              !a.codigo ? (
                <p className="-mt-1 text-sm text-muted-foreground">{w.asistente.ubicacionAntes}</p>
              ) : a.codigo === "carpeta" ? (
                <div key="carpeta" className={cn("grid gap-2", styles.aparece)}>
                  <Label htmlFor="guia-carpeta" className="sr-only">
                    {h.folder}
                  </Label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input id="guia-carpeta" className="font-mono" value={a.carpeta} onChange={(e) => a.typeCarpeta(e.target.value)} placeholder={h.folderPlaceholder} autoComplete="off" spellCheck={false} data-campo="carpeta" />
                    <Button type="button" variant="outline" disabled={a.ventana.isPending} onClick={() => a.ventana.mutate()} data-control="elegir-carpeta">
                      {a.ventana.isPending ? ag.eligiendo : ag.elegir}
                    </Button>
                  </div>
                  {a.sinVentana ? <p className="text-xs text-muted-foreground">{ag.sinVentana}</p> : null}
                </div>
              ) : a.codigo === "github" ? (
                <div key="github" className={cn("grid gap-2", styles.aparece)}>
                  <Label htmlFor="guia-repo" className="sr-only">
                    {h.githubRepo}
                  </Label>
                  <Input id="guia-repo" className="font-mono" value={a.repo} onChange={(e) => a.typeRepo(e.target.value)} placeholder={ag.nubePlaceholder} autoComplete="off" spellCheck={false} data-campo="repo" />
                  {a.repo.trim() && !a.code ? <p className="text-xs text-muted-foreground">{ag.repoMal}</p> : null}
                </div>
              ) : (
                <div key="ssh" className={cn("grid gap-2", styles.aparece)}>
                  <Label htmlFor="guia-ssh" className="sr-only">
                    {ag.sshLabel}
                  </Label>
                  <Input id="guia-ssh" className="font-mono" value={a.ssh} onChange={(e) => a.typeSsh(e.target.value)} placeholder={ag.sshPlaceholder} autoComplete="off" spellCheck={false} data-campo="ssh" />
                  {a.ssh.trim() && !a.code ? <p className="text-xs text-muted-foreground">{ag.sshMal}</p> : null}
                </div>
              ),
              "ubicacion",
            )}

        {parte(
          sinCodigo ? 2 : 3,
          estados.nombre,
          w.asistente.partes.nombre,
          a.codigo ? (
            <div className={cn("grid gap-3 sm:grid-cols-[1fr_2fr]", styles.aparece)}>
              <div className="grid gap-2">
                <Label htmlFor="guia-nombre">{h.name}</Label>
                <Input id="guia-nombre" value={a.name} maxLength={NOMBRE_MAX} onChange={(e) => a.typeName(e.target.value)} placeholder={h.namePlaceholder} data-campo="nombre" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="guia-meta">{a.pideMeta ? h.goal : ag.metaOpcional}</Label>
                <Input id="guia-meta" value={a.goal} maxLength={META_MAX} onChange={(e) => a.setGoal(e.target.value)} placeholder={h.goalPlaceholder} data-campo="meta" />
              </div>
            </div>
          ) : (
            <p className="-mt-1 text-sm text-muted-foreground">{w.asistente.nombreAntes}</p>
          ),
          "nombre",
        )}
      </ol>

      {a.usaGithub && a.github.isPending ? (
        <p className={cn("flex items-center gap-2 text-xs text-muted-foreground", styles.aparece)} role="status">
          <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          {githubAvisoWords().revisando}
        </p>
      ) : null}
      {a.aviso ? (
        <Aviso tono="owner" titulo={`${githubAvisoWords().titulo} ${a.aviso.por}.`} accion={a.aviso.comando ? <CopyCommand command={a.aviso.comando} /> : undefined} className={styles.aparece} data-github-aviso>
          <p>{a.aviso.arregla}</p>
        </Aviso>
      ) : null}
      {a.make.isError ? (
        // A missing working branch is an offer (the foot's button makes it), not a failure.
        <Aviso tono={a.sinRama ? "info" : "bad"} titulo={a.err ? agregarError(a.err.code, a.err.detail) : agregarError(null)} className={styles.aparece} data-refusal={a.err?.code ?? "red"} />
      ) : null}

      <p className="text-xs text-muted-foreground">
        {w.asistente.ejemploO}{" "}
        <button type="button" className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground" disabled={ejemploBusy} onClick={onEjemplo} data-control="guia-ejemplo">
          {w.guia.ejemplo}
        </button>
      </p>
    </form>
  );
}

type Seat = { agent: string; role: string; state: string; next_start?: { text: string } | null };

/** The project's seats and their state, from the same company read the rest of the screen uses. */
function useSeats(slug: string | null | undefined): Seat[] {
  const company = useQuery({ queryKey: ["company"], queryFn: api.company, staleTime: 5_000, refetchInterval: 8_000, enabled: !!slug });
  return (company.data?.projects.find((x) => x.slug === slug)?.team ?? []) as Seat[];
}

/**
 * Step 2 once the project exists: it arrives as a card, its letter on its own hue (the one place a project's colour
 * shows), «Agregado» ticking in, and its team as windows, dark until step 3 starts it.
 */
function ProyectoAgregado({ slug, title, activo }: { slug: string; title: string; activo: boolean }) {
  const w = primeraEntregaWords().asistente;
  const reducido = useReducedMotion() ?? false;
  const seats = useSeats(slug);
  const nombre = title || slug;
  return (
    <motion.div
      className="grid gap-1 rounded-xl border bg-card p-4"
      initial={reducido ? false : { opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.35, ease: [...motionTokens.ease.enter] }}
      data-proyecto-agregado={slug}
    >
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg font-display text-lg font-black text-black/80" style={{ background: hueOf(slug) }}>
          {nombre.trim().charAt(0).toUpperCase()}
        </span>
        <p className="min-w-0 flex-1 truncate font-display text-lg font-bold tracking-tight">{nombre}</p>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-status-done/10 px-2.5 py-1 text-xs font-medium text-ink-done ring-1 ring-status-done/30">
          <motion.span initial={reducido ? false : { scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ duration: 0.4, delay: reducido ? 0 : 0.2, ease: [...motionTokens.ease.enter] }} className="grid">
            <CheckIcon className="size-3.5" aria-hidden />
          </motion.span>
          {w.agregadoMarca}
        </span>
      </div>
      <Equipo seats={seats} activo={activo} />
    </motion.div>
  );
}

/**
 * Step 3's team: the project's seats as a row of windows (DESIGN.md, the city). Dark while the project is paused; once
 * it runs they light one after another, each in its seat's real state (ready, working, waiting on the owner). The
 * stagger plays only on the change, so an already running team opens lit.
 */
function Equipo({ seats, activo, enviada = false }: { seats: Seat[]; activo: boolean; enviada?: boolean }) {
  const w = primeraEntregaWords().asistente;
  if (seats.length === 0) return null;
  return (
    <div className="grid gap-2 pt-3" data-equipo={activo ? "despierto" : "dormido"}>
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{w.equipo}</span> · {enviada ? w.equipoVivo : activo ? w.equipoDespierto : w.equipoDuerme}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {seats.map((m, i) => {
          const estado = !activo || m.state === "paused" ? "paused" : m.state;
          return (
            <li
              key={m.agent}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-[color,border-color] duration-500 motion-reduce:transition-none",
                estado === "paused" ? "border-border text-muted-foreground" : "border-foreground/15 text-foreground",
              )}
              style={{ transitionDelay: activo ? `${i * 90}ms` : "0ms" }}
              data-seat={m.role}
              data-seat-estado={estado}
            >
              <span
                aria-hidden
                className={cn(
                  "size-2.5 rounded-[3px] transition-[background-color,box-shadow] duration-500 motion-reduce:transition-none",
                  estado === "paused" && "bg-muted-foreground/25",
                  estado === "idle" && "bg-status-done shadow-[0_0_8px_color-mix(in_oklab,var(--status-done)_55%,transparent)]",
                  estado === "running" && "bg-status-now shadow-[0_0_9px_color-mix(in_oklab,var(--status-now)_65%,transparent)]",
                  estado === "waiting_owner" && "bg-status-owner shadow-[0_0_8px_color-mix(in_oklab,var(--status-owner)_55%,transparent)]",
                )}
                style={{ transitionDelay: activo ? `${i * 90}ms` : "0ms" }}
              />
              <span className="font-medium">{seatName(m.role)}</span>
              <span className="sr-only">: {w.seatEstado[estado] ?? estado}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What comes after the task: four beats, the owner's marked «Tú». en is the beat happening now: 0 while the task is
 * being written, 1 once it is sent, -1 while the project is still paused (starting it comes first). On the send the first beat ticks, the line to the next one fills, and the PO's beat
 * takes the current mark: the step's one authored moment.
 */
function LoQueSigue({ en }: { en: -1 | 0 | 1 }) {
  const w = primeraEntregaWords().asistente.sigue;
  const reducido = useReducedMotion() ?? false;
  return (
    <section className="grid gap-3 rounded-xl border bg-muted/30 p-4" aria-labelledby="guia-sigue" data-sigue={en}>
      <h3 id="guia-sigue" className="text-sm font-semibold">
        {w.titulo}
      </h3>
      <ol className="grid gap-3 sm:grid-cols-4 sm:gap-2">
        {w.pasos.map((p, i) => {
          const hecho = i < en;
          const ahora = i === en;
          return (
            <li key={p.titulo} className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 sm:grid-cols-1 sm:gap-y-2" aria-current={ahora ? "step" : undefined} data-beat={hecho ? "hecho" : ahora ? "ahora" : "luego"}>
              <div className="relative flex items-center sm:h-5">
                <span
                  className={cn(
                    "relative z-[1] grid size-5 shrink-0 place-items-center rounded-full transition-colors duration-300",
                    hecho ? "bg-status-done/15 text-ink-done" : ahora ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                  )}
                  aria-hidden
                >
                  {hecho ? (
                    <motion.span initial={reducido ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.35, ease: [...motionTokens.ease.enter] }}>
                      <CheckIcon className="size-3" />
                    </motion.span>
                  ) : (
                    <span className="text-[10px] font-semibold">{i + 1}</span>
                  )}
                  {ahora && en > 0 && !reducido ? <span className="absolute inset-0 animate-ping rounded-full bg-primary/40 [animation-iteration-count:2]" /> : null}
                </span>
                {/* The line to the next beat (wide screens): full once the beat is done, filling as it happens. */}
                {i < w.pasos.length - 1 ? (
                  <span className="ml-2 hidden h-px flex-1 overflow-hidden bg-border sm:block">
                    <motion.span
                      className="block h-full origin-left bg-status-done"
                      initial={false}
                      animate={{ scaleX: hecho ? 1 : 0 }}
                      transition={{ duration: reducido ? 0 : 0.5, ease: [...motionTokens.ease.enter], delay: reducido ? 0 : 0.15 }}
                    />
                  </span>
                ) : null}
              </div>
              <div className="grid min-w-0 gap-0.5 sm:pr-2">
                <p className={cn("text-sm leading-snug font-medium", !ahora && !hecho && "text-muted-foreground", hecho && "text-muted-foreground line-through decoration-muted-foreground/40")}>
                  {p.titulo}
                  {p.tuyo ? <span className="ml-1.5 rounded-full bg-foreground/8 px-1.5 py-px align-[1px] text-[10px] font-semibold tracking-wide text-foreground/80 uppercase no-underline">{w.tu}</span> : null}
                </p>
                <p className="text-xs text-pretty text-muted-foreground">{p.texto}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Step 3, in two parts shown as the current and the next: 1, the project's state (a badge, En pausa or Activo, the
 * team as windows that light when it starts, and while it is paused one line on what starting does); 2, the first
 * task, faint until the project runs, then the box. Under both, what comes after the task. Starting and sending are
 * the foot's main button. Both follow the real state from GET /api/guia, refreshed before the press settles, so a
 * failed start never reads as Activo. Once the task is sent the step stays open on «Tu tarea va en camino»: the PO's
 * real state and the beats ahead, until the owner closes it.
 */
function PasoIniciar(props: { r: GuiaRead; pedido: string; setPedido: (v: string) => void; meta: string; setMeta: (v: string) => void; busy: boolean }) {
  const { r, pedido, setPedido, meta, setMeta, busy } = props;
  const w = primeraEntregaWords().asistente;
  const reducido = useReducedMotion() ?? false;
  const s = swap(reducido);
  const tarea = useRef<HTMLTextAreaElement>(null);
  const p = r.proyecto;
  const activo = !r.company_paused && !r.project_paused;
  // The team's seats and their state, from the same read the rest of the screen uses (refreshed with the guide).
  const seats = useSeats(p?.slug);
  const po = seats.find((m) => m.role === "product-owner");
  // Once the start lands, focus moves on to the task, the step's next action. It waits for the box to be enabled (busy
  // ends after the guide's refresh), and only after a start seen here.
  const estabaPausado = useRef(!activo);
  useEffect(() => {
    if (!activo) estabaPausado.current = true;
    else if (estabaPausado.current && !busy && tarea.current) {
      estabaPausado.current = false;
      tarea.current.focus({ preventScroll: true });
    }
  }, [activo, busy]);
  if (!p) return null;
  const transicion = { duration: reducido ? 0 : 0.3, ease: "easeInOut" } as const;

  if (r.pedido) {
    return (
      <motion.div className="grid gap-5" initial={reducido ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [...motionTokens.ease.enter] }} data-enviada>
        <div className="grid gap-1.5">
          <p className="font-display text-2xl font-black tracking-tight text-balance">{w.enviada}</p>
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite" data-po={po?.state ?? "desconocido"}>
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", po?.state === "running" ? "animate-pulse bg-status-now" : "bg-status-done")} />
            {po?.state === "running" ? w.poTrabaja : (po?.next_start?.text ?? w.poEspera)}
          </p>
        </div>
        <Equipo seats={seats} activo={activo} enviada />
        <LoQueSigue en={1} />
        <p className="text-sm text-muted-foreground">{w.cierre}</p>
      </motion.div>
    );
  }

  return (
    <div className="grid gap-5">
      <ol className="grid gap-5">
        <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3" aria-current={activo ? undefined : "step"} data-iniciar={activo ? "activo" : "pausado"}>
          <Marca n={1} estado={activo ? "hecho" : "ahora"} />
          <div className="grid min-w-0">
            <div className="flex min-h-8 items-center justify-between gap-3">
              <p className="font-display font-bold tracking-tight">{w.iniciarTitulo}</p>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition-colors duration-300 ease-in-out motion-reduce:transition-none",
                  activo ? "bg-status-done/10 text-ink-done ring-status-done/30" : "bg-status-owner/10 text-ink-owner ring-status-owner/30",
                )}
                role="status"
                aria-live="polite"
                data-estado-proyecto={activo ? "activo" : "pausado"}
              >
                <span className="relative grid size-2 place-items-center" aria-hidden>
                  <span className={cn("size-2 rounded-full transition-colors duration-300 ease-in-out motion-reduce:transition-none", activo ? "bg-status-done" : "bg-status-owner")} />
                  {/* The moment it starts: one ring leaves the dot, once. Never on opening an already active project. */}
                  <AnimatePresence initial={false}>
                    {activo && !reducido ? (
                      <motion.span
                        key="arranca"
                        className="absolute inset-0 rounded-full bg-status-done"
                        initial={{ opacity: 0.55, scale: 1 }}
                        animate={{ opacity: 0, scale: 3 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.7, ease: [...motionTokens.ease.enter] }}
                      />
                    ) : null}
                  </AnimatePresence>
                </span>
                <span className="grid">
                  <AnimatePresence initial={false} mode="popLayout">
                    <motion.span key={activo ? "activo" : "pausado"} className="col-start-1 row-start-1" {...s}>
                      {activo ? w.activo : w.enPausa}
                    </motion.span>
                  </AnimatePresence>
                </span>
              </span>
            </div>
            {/* While paused, one line on what starting does; it folds away (300ms) once the project runs. */}
            <AnimatePresence initial={false}>
              {activo ? null : (
                <motion.p
                  key="cuerpo"
                  className="overflow-hidden text-sm text-muted-foreground"
                  initial={{ height: 0, opacity: 0, paddingTop: 0 }}
                  animate={{ height: "auto", opacity: 1, paddingTop: 4 }}
                  exit={{ height: 0, opacity: 0, paddingTop: 0 }}
                  transition={transicion}
                  data-iniciar-cuerpo
                >
                  {w.iniciarCuerpo(p.title)}
                </motion.p>
              )}
            </AnimatePresence>
            <Equipo seats={seats} activo={activo} />
          </div>
        </li>

        <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3" aria-current={activo ? "step" : undefined} data-tarea={activo ? "lista" : "espera"}>
          <Marca n={2} estado={activo ? "ahora" : "luego"} />
          <div className="grid min-w-0 gap-2">
            <p className={cn("flex min-h-8 items-center font-display font-bold tracking-tight transition-colors duration-300", !activo && "text-muted-foreground")}>{w.tareaTitulo}</p>
            {activo ? (
              <div className={cn("grid gap-2", styles.aparece)}>
                {/* PLA-I88-3: no goal yet: its one sentence comes first, saved with the task (the Panel's «Fijar meta» route). */}
                {r.sin_meta && (
                  <div className="grid gap-1.5" data-pide-meta>
                    <Label htmlFor="guia-meta-proyecto">{w.metaTitulo}</Label>
                    <p className="text-sm text-muted-foreground">{w.metaCuerpo}</p>
                    <Input id="guia-meta-proyecto" value={meta} maxLength={240} disabled={busy} onChange={(e) => setMeta(e.target.value)} data-campo="meta-proyecto" />
                  </div>
                )}
                <p className="text-sm text-muted-foreground">{w.tareaCuerpo}</p>
                <Label htmlFor="guia-pedido" className="sr-only">
                  {w.tareaTitulo}
                </Label>
                <Textarea ref={tarea} id="guia-pedido" rows={4} value={pedido} disabled={busy} onChange={(e) => setPedido(e.target.value)} data-campo="pedido" />
              </div>
            ) : (
              <p className="-mt-1 text-sm text-muted-foreground">{w.tareaAntes}</p>
            )}
          </div>
        </li>
      </ol>
      <LoQueSigue en={activo ? 0 : -1} />
    </div>
  );
}

const META_FALLO = "guia-meta-fallo";

export function GuiaWizard({ r, open, onOpenChange }: { r: GuiaRead; open: boolean; onOpenChange: (open: boolean) => void }) {
  const client = useQueryClient();
  const w = primeraEntregaWords();
  const pasos = pasosDe(r);
  const [actual, setActual] = useState(() => pasoInicial(pasos));
  const agregar = useAgregarProyecto();
  const [pedido, setPedido] = useState(() => pedidoSugerido());
  const [meta, setMeta] = useState("");
  const reducido = useReducedMotion() ?? false;
  const cuerpo = useRef<HTMLDivElement>(null);
  const principal = useRef<HTMLButtonElement>(null);
  // Which way the steps moved, kept until the step changes again, so a refetch mid-transition never flips it.
  const visto = useRef({ actual, dir: 1 });
  if (visto.current.actual !== actual) visto.current = { actual, dir: actual > visto.current.actual ? 1 : -1 };
  const dir = visto.current.dir;
  const refrescar = () => Promise.all([client.invalidateQueries({ queryKey: ["guia"] }), client.invalidateQueries({ queryKey: ["company"] })]);

  // Step 1's check lives here, so the foot can run it. The list the machine page also reads (same cache): never
  // fetched on its own, only by a press. Going to step 2 and back keeps the list; closing the wizard hides it again.
  const lectura = useQuery({ queryKey: ["machine-check"], queryFn: () => api.machineCheck(), enabled: false }).data;
  const [requisitos, setRequisitos] = useState(false);
  const [corriendo, setCorriendo] = useState(false);
  const [falloCheck, setFalloCheck] = useState(false);
  const revisar = async (fresh: boolean) => {
    if (corriendo) return;
    setRequisitos(true);
    setCorriendo(true);
    setFalloCheck(false);
    try {
      // First press: the reading of the last ten minutes when there is one; «Reintentar»: always a new check.
      client.setQueryData(["machine-check"], await api.machineCheck(fresh));
      void client.invalidateQueries({ queryKey: ["guia"] });
    } catch {
      setFalloCheck(true);
    } finally {
      setCorriendo(false);
    }
  };
  const fase = requisitosFase({ pedido: requisitos, corriendo, hayLectura: !!lectura, fallo: falloCheck });

  // Each opening starts at the first step not done, with a clean form: an abandoned draft is not resumed silently.
  useEffect(() => {
    if (open) {
      setActual(pasoInicial(pasosDe(r)));
      agregar.reset();
      setPedido(pedidoSugerido());
      setRequisitos(false);
      setFalloCheck(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const ejemplo = useMutation({ mutationFn: api.guiaEjemplo, onSuccess: () => refrescar() });
  const reanudar = useMutation({
    mutationFn: async (what: ReturnType<typeof aReanudar>) => {
      if (what.project) await api.setProjectPaused(what.project, false);
      if (what.company) await api.setCompanyPaused(false);
    },
    onError: () => toast.error(w.reanudar.fallo),
    onSuccess: () => refrescar(),
  });
  const pedir = useMutation({
    mutationFn: async (slug: string) => {
      // PLA-I88-3: the goal first (the same route as the Panel's «Fijar meta»), so the PO can start on the task.
      if (r.sin_meta) await api.createGoal({ project: slug, title: meta.trim(), why: "", status: "active", target_on: null }).catch(() => {
        throw new Error(META_FALLO);
      });
      return api.askProject(slug, { text: pedido.trim(), mode: "ya" });
    },
    onError: (e) => toast.error(e instanceof Error && e.message === META_FALLO ? w.asistente.metaFallo : w.asistente.pedidoFallo),
    // The task is out: the step turns to «Tu tarea va en camino» (the guide's refresh says r.pedido), the owner reads
    // what comes next and closes when ready. The guide leaves Inicio on its own.
    onSuccess: () => refrescar(),
  });

  // Once the task goes out, focus moves to «Terminar», the step's only action left; never on opening an already sent one.
  const pedidoAntes = useRef(r.pedido);
  useEffect(() => {
    if (r.pedido && !pedidoAntes.current && open) requestAnimationFrame(() => principal.current?.focus({ preventScroll: true }));
    pedidoAntes.current = r.pedido;
  }, [r.pedido, open]);

  const id: PasoAsistente = PASOS_ASISTENTE[actual]!;
  const paso = pasos.find((p) => p.id === id);
  const pausado = r.company_paused || r.project_paused;
  const agregado = id === "proyecto" && (!!r.proyecto || !!agregar.make.data);
  const busy = agregar.make.isPending || ejemplo.isPending || reanudar.isPending || pedir.isPending;
  // Once the project lands, focus moves to «Ir a Iniciar», the step's next action (the form it was in is gone).
  const agregadoAntes = useRef(agregado);
  useEffect(() => {
    if (agregado && !agregadoAntes.current && open && !busy) requestAnimationFrame(() => principal.current?.focus({ preventScroll: true }));
    if (!busy) agregadoAntes.current = agregado;
  }, [agregado, busy, open]);
  const sigue = () => setActual((i) => Math.min(i + 1, PASOS_ASISTENTE.length - 1));

  // The foot's main button is always the step's next action: the check, the project, the start, the task. A step
  // whose action is optional offers to skip it beside it.
  type Accion = { label: string; onClick?: () => void; form?: string; disabled?: boolean; control: string; pending?: boolean };
  let primary: Accion;
  let secondary: Accion | null = null;
  if (id === "maquina" && (fase === "sin_revisar" || fase === "revisando" || fase === "revisando_otra_vez")) {
    const revisando = fase !== "sin_revisar";
    primary = { label: revisando ? w.asistente.revisando : w.asistente.revisar, onClick: () => void revisar(false), disabled: busy || revisando, control: "guia-revisar", pending: revisando };
    secondary = { label: w.asistente.omitir, onClick: sigue, disabled: busy || revisando, control: "guia-omitir" };
  } else if (id === "proyecto" && !r.proyecto && !agregar.make.data) {
    primary = { label: agregar.busy ?? (agregar.sinRama ? agregarWords().crearRama : w.asistente.agregar), form: "guia-agregar", disabled: busy || !agregar.puedeEnviar, control: agregar.sinRama ? "crear-rama-y-agregar" : "guia-agregar", pending: agregar.make.isPending };
  } else if (id === "iniciar" && r.proyecto && !r.pedido && pausado) {
    primary = { label: reanudar.isPending ? w.asistente.iniciando : w.asistente.iniciar, onClick: () => reanudar.mutate(aReanudar(r)), disabled: busy, control: "guia-iniciar", pending: reanudar.isPending };
  } else if (id === "iniciar" && r.proyecto && !r.pedido) {
    primary = { label: pedir.isPending ? w.asistente.pidiendo : w.asistente.pedirYTerminar, onClick: () => pedir.mutate(r.proyecto!.slug), disabled: busy || !puedeEnviar(r, pedido, meta), control: "guia-pedir", pending: pedir.isPending };
  } else if (id === "iniciar") {
    primary = { label: w.asistente.terminar, onClick: () => onOpenChange(false), control: "guia-terminar" };
  } else {
    primary = { label: agregado ? w.asistente.irAIniciar : id === "maquina" && lectura ? w.asistente.irAProyecto : w.asistente.continuar, onClick: sigue, disabled: busy || !puedeSeguir(id, pasos), control: "guia-continuar" };
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      {/* Opens at 200ms and closes at 150ms on a strong ease-out, from 95% and centred (a modal has no trigger to grow
          from). At phone width it is a sheet from the bottom edge, full width, on the iOS drawer curve. */}
      <DialogContent
        className={cn(
          "flex h-[min(720px,calc(100svh-2rem))] flex-col gap-0 p-0 [&>[data-slot=dialog-close]]:top-[1.125rem] [&>[data-slot=dialog-close]]:right-3 max-sm:[&>[data-slot=dialog-close]]:right-2 duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-closed:duration-150 sm:max-w-3xl",
          "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:h-[min(720px,calc(100svh-1rem))] max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none",
          "max-sm:duration-300 max-sm:ease-[cubic-bezier(0.32,0.72,0,1)] max-sm:data-open:zoom-in-100 max-sm:data-open:slide-in-from-bottom max-sm:data-closed:duration-200 max-sm:data-closed:zoom-out-100 max-sm:data-closed:slide-out-to-bottom",
          "motion-reduce:data-open:zoom-in-100 motion-reduce:data-closed:zoom-out-100 motion-reduce:max-sm:data-open:slide-in-from-bottom-0 motion-reduce:max-sm:data-closed:slide-out-to-bottom-0",
        )}
        onInteractOutside={(e) => e.preventDefault()}
        // Focus opens on the step's next action (the foot's main button); when it cannot be pressed yet (the project's
        // form), on the step's first control. Never on the step bar, which only moves between steps already reached.
        onOpenAutoFocus={(e) => {
          const primero = principal.current && !principal.current.disabled ? principal.current : cuerpo.current?.querySelector<HTMLElement>("button:not([disabled]):not([tabindex='-1']), input:not([disabled]), textarea:not([disabled])");
          if (!primero) return;
          e.preventDefault();
          primero.focus({ preventScroll: true });
        }}
        data-guia-wizard
        data-paso-actual={id}
      >
        <DialogHeader className="gap-1 border-b px-4 pt-5 pb-4 text-left sm:px-5">
          {/* The title and where you are, on one line; clear of the close button. */}
          <div className="flex items-baseline justify-between gap-3 pr-8">
            <DialogTitle className="text-lg font-bold tracking-tight">{w.asistente.titulo}</DialogTitle>
            <p className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums" aria-live="polite" data-paso-contador>
              {w.tarjeta.paso(actual + 1, PASOS_ASISTENTE.length)}
            </p>
          </div>
          <DialogDescription>{w.asistente.intro}</DialogDescription>
          <div className="pt-4">
            <Stepper actual={actual} pasos={pasos} onIr={setActual} bloqueado={busy || corriendo} />
          </div>
        </DialogHeader>

        <div ref={cuerpo} className="min-h-0 flex-1 overflow-x-hidden overscroll-contain max-sm:px-4 overflow-y-auto px-5 py-5" data-paso-cuerpo={id}>
          {/* The dialog has one fixed height (720px, or the window's less a margin), sized to the tallest common step (step
              3 with the task box), so it never grows or shrinks between steps or states. A longer step (a reading with
              several fixes) scrolls here; a shorter one fills the height, so my-auto can centre what it holds. */}
          {/* One step at a time: the old one leaves (140ms), the scroller goes back to the top, the new one comes in. */}
          <AnimatePresence mode="wait" initial={false} custom={dir} onExitComplete={() => cuerpo.current?.scrollTo({ top: 0 })}>
            <motion.div key={id} className={cn("min-h-full", styles.paso)} custom={dir} variants={pasoMotion(reducido)} initial="entra" animate="queda" exit="sale">
              <div className="flex min-h-full flex-col gap-4" data-paso-alto>
                {id !== "iniciar" ? (
                  <div className="grid gap-1">
                    <p className="font-display text-lg font-bold tracking-tight">{agregado && pausado ? w.asistente.agregadoTitulo : paso?.titulo}</p>
                    <p className="text-sm text-pretty text-muted-foreground">
                      {id === "maquina" ? w.asistente.maquinaCuerpo : agregado ? (!r.proyecto || pausado ? w.asistente.agregadoSigue : w.asistente.agregadoCuerpo(r.proyecto.title, false)) : paso?.texto}
                    </p>
                  </div>
                ) : null}

                {id === "maquina" ? <PasoRequisitos fase={fase} lectura={lectura} onReintentar={() => void revisar(true)} /> : null}

                {id === "proyecto" ? <PasoProyecto r={r} a={agregar} onEjemplo={() => ejemplo.mutate()} ejemploBusy={busy} /> : null}

                {id === "iniciar" ? <PasoIniciar r={r} pedido={pedido} setPedido={setPedido} meta={meta} setMeta={setMeta} busy={busy} /> : null}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* The foot: Atrás, then the step's next action (and Omitir beside it when the step is optional). Clear of the
            home indicator on a phone. */}
        <div className="flex items-center justify-between gap-2 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4">
          {/* Once the task is sent there is no going back to change it: only Terminar is left. */}
          {/* Hidden where there is nothing to go back to: the first step, and once the task is sent. */}
          {actual === 0 || (id === "iniciar" && r.pedido) ? (
            <span aria-hidden />
          ) : (
            <Button type="button" variant="ghost" className="transition-[background-color,color,scale,translate] active:scale-[0.97] motion-reduce:transition-none" disabled={busy || corriendo} onClick={() => setActual((i) => Math.max(0, i - 1))} data-control="guia-atras">
              {w.asistente.atras}
            </Button>
          )}
          <div className="flex min-w-0 items-center gap-2">
            {secondary ? (
              <Button type="button" variant="ghost" className="text-muted-foreground transition-[background-color,color,scale,translate] active:scale-[0.97] motion-reduce:transition-none" disabled={secondary.disabled} onClick={secondary.onClick} data-control={secondary.control}>
                {secondary.label}
              </Button>
            ) : null}
            <Button
              ref={principal}
              type={primary.form ? "submit" : "button"}
              form={primary.form}
              className="min-w-28 transition-[background-color,color,opacity,scale,translate] active:scale-[0.97] motion-reduce:transition-none"
              disabled={primary.disabled}
              aria-busy={primary.pending || undefined}
              onClick={primary.onClick}
              data-control={primary.control}
            >
              {primary.pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {/* The label crossfades when the step's action changes (Revisar, Continuar, Agregar, Iniciar, Pedir y terminar). */}
              <AnimatePresence initial={false} mode="popLayout">
                <motion.span key={primary.label} initial={{ opacity: 0, filter: reducido ? "none" : blur }} animate={{ opacity: 1, filter: "blur(0px)", transitionEnd: { filter: "none" } }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={entra}>
                  {primary.label}
                </motion.span>
              </AnimatePresence>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
