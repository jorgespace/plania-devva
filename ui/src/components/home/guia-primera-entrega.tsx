import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { GuiaWizard } from "@/components/home/guia-wizard";
import { Ico } from "@/components/noche-ico";
import { api } from "@/lib/api";
import type { Modo } from "@/lib/inicio-secciones";
import { PASOS_ASISTENTE, PASOS_DE_ASISTENTE, alcanzable, consumoLinea, falloWords, pasosDe, pedidoSugerido, primeraEntregaWords, tarjetaDe, type GuiaRead } from "@/lib/primera-entrega";
import { cn } from "@/lib/utils";

// The night look: boards InicioPrimera (bienvenida) and the canvas's amber notice (arranque). Styles: barra-inicio.css.
// PLA-I2-16: the guide to a first delivery on Inicio, in the shape the page's mode asks for (lib/inicio-secciones.ts).
// bienvenida, no project yet: the guide leads the page. The headline, what the three steps are for, the three steps
// with the current one's sentence, «Empezar» that opens the wizard (guia-wizard.tsx), and the example for an owner with
// no repository at hand. arranque, a project whose first task is not sent: one line in the owner's light, «Continuar»
// opens the same wizard. Once the task goes out the guide leaves Inicio (the wizard says so in a toast). Each step comes
// from GET /api/guia and ticks itself; words and rules in lib/primera-entrega.ts.

export function GuiaPrimeraEntrega({ modo }: { modo: Modo }) {
  const client = useQueryClient();
  const guia = useQuery({ queryKey: ["guia"], queryFn: api.guia, refetchInterval: 15_000, retry: false });
  const [abierto, setAbierto] = useState(false);
  const reducido = useReducedMotion() ?? false;
  const ejemplo = useMutation({
    mutationFn: api.guiaEjemplo,
    onSuccess: () => Promise.all(["guia", "projects", "company"].map((k) => client.invalidateQueries({ queryKey: [k] }))),
  });

  const r: GuiaRead | undefined = guia.data;
  if (!r) return null;
  const pasos = pasosDe(r);
  const t = tarjetaDe(pasos);
  const w = primeraEntregaWords();
  // PLA-I2-10: the server words the failure in Spanish; the screen words it again in its own language.
  const fallo = r.fallo ? (falloWords(r.fallo.summary) ?? r.fallo) : null;
  const pausado = r.company_paused || r.project_paused;

  // Each form fades and folds as it leaves (200ms), so the page moves up into its place; the welcome hands over to
  // the line when the first project lands. The wizard stays mounted outside, so its close is never cut short.
  const sale = reducido
    ? { opacity: 0, transition: { duration: 0.1 } }
    : { opacity: 0, height: 0, transition: { duration: 0.2, ease: [...motionTokens.ease.standard] as [number, number, number, number] } };
  const iniciarAlcanzable = alcanzable(PASOS_ASISTENTE.indexOf("iniciar"), pasos);
  return (
    <>
      <AnimatePresence initial={false} mode="wait">
        {modo === "bienvenida" ? (
          <motion.section key="bienvenida" className="min-w-0" exit={sale} aria-labelledby="guia-titulo" data-guia="bienvenida" data-paso-actual={t.actual?.id ?? "listo"}>
            {/* Board InicioPrimera: one card, the three steps as numbered rows, each with what it needs right there. */}
            <div className="in-card in-guia">
              <h2 id="guia-titulo" className="in-guia-titulo">{w.guia.titulo}</h2>
              <p className="in-guia-intro">{w.guia.intro}</p>
              <ol className="in-pasos" aria-label={w.asistente.titulo}>
                {PASOS_ASISTENTE.map((id, i) => {
                  const paso = pasos.find((p) => p.id === PASOS_DE_ASISTENTE[id][0])!;
                  const hecho = t.segmentos[i]!.hecho;
                  const ahora = t.n === i + 1 || (!hecho && paso.estado === "ahora");
                  return (
                    <li key={id} className="in-paso" aria-current={t.n === i + 1 ? "step" : undefined} data-estado={hecho ? "hecho" : t.n === i + 1 ? "ahora" : "luego"} data-paso-bienvenida={id}>
                      <span className="in-paso-n" aria-hidden>
                        {hecho ? <Ico name="check" size={14} /> : i + 1}
                      </span>
                      <div className="in-paso-cuerpo">
                        <b className="in-paso-titulo">{paso.titulo}</b>
                        {id === "maquina" && !hecho ? (
                          <>
                            <p className={cn("in-paso-texto", r.maquina === "falta" && "toca")}>{paso.texto}</p>
                            <Link to={paso.href} className="in-b sm self-start" data-control="guia-ver-falta">
                              {paso.boton}
                            </Link>
                          </>
                        ) : null}
                        {id === "proyecto" && !hecho ? (
                          <>
                            {ahora ? (
                              <div className="in-paso-botones">
                                <button type="button" className="in-b sm primary" onClick={() => setAbierto(true)} data-control="guia-empezar">
                                  {t.hechos === 0 ? w.tarjeta.empezar : w.tarjeta.continuar}
                                </button>
                                <button type="button" className="in-b sm" disabled={ejemplo.isPending} onClick={() => ejemplo.mutate()} data-control="guia-ejemplo-inicio">
                                  {w.guia.ejemplo}
                                </button>
                              </div>
                            ) : null}
                            <p className="in-paso-texto chico">{w.guia.ejemploTexto}</p>
                          </>
                        ) : null}
                        {id === "iniciar" && !hecho ? (
                          <>
                            <div className="in-pedido">
                              <p>{pedidoSugerido()}</p>
                            </div>
                            <div className="in-paso-botones">
                              <button type="button" className="in-b sm" disabled={!iniciarAlcanzable} onClick={() => setAbierto(true)} data-control="guia-pedir-sugerido">
                                {w.guia.pedirSugerido}
                              </button>
                              <p className="in-paso-texto chico">{consumoLinea(r.est_pct_per_run)}</p>
                            </div>
                          </>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <p className="in-guia-pausa">
                <Link to="/ceo?hoja=pausar">{w.guia.pausa}</Link>
              </p>
            </div>
            {fallo ? <Fallo titulo={w.guia.falloTitulo} por={fallo.por} arregla={fallo.arregla} ver={w.maquina.boton} /> : null}
          </motion.section>
        ) : modo === "arranque" && r.proyecto ? (
          <motion.div key="linea" className="min-w-0" exit={sale} data-guia="linea" data-paso-actual={t.actual?.id ?? "listo"}>
            {/* The owner's light: this line waits on the owner, and nothing else on it is amber. */}
            <div className="in-aviso ambar" role="status">
              <i aria-hidden />
              <span className="min-w-0 flex-1">{pausado && !r.iniciado ? w.tarjeta.lineaPausado(r.proyecto.title) : w.tarjeta.lineaSinTarea(r.proyecto.title)}</span>
              <button type="button" className="in-b sm amber" onClick={() => setAbierto(true)} data-control="guia-continuar-linea">
                {w.tarjeta.continuar}
              </button>
            </div>
            {fallo ? <Fallo titulo={w.guia.falloTitulo} por={fallo.por} arregla={fallo.arregla} ver={w.maquina.boton} /> : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      <GuiaWizard r={r} open={abierto} onOpenChange={setAbierto} />
    </>
  );
}

/** What kept the team from starting, as the canvas's red notice: the cause, the fix under it, the way to the check. */
function Fallo({ titulo, por, arregla, ver }: { titulo: string; por: string; arregla: string; ver: string }) {
  return (
    <div className="in-aviso rojo" role="status" data-guia-fallo>
      <Ico name="warn" size={16} />
      <span className="min-w-0 flex-1">
        {titulo}: {por}.
        <span className="in-aviso-sub">{arregla}</span>
      </span>
      <Link to="/machine/falta" className="in-enlace">
        {ver}
      </Link>
    </div>
  );
}
