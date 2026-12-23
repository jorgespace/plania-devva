// Inicio in the night look (boards Inicio, InicioPrimera, InicioDuerme, MovilInicio): a kicker, the greeting and how the
// projects go; la ciudad of open initiatives beside what the machine runs (and the company's goals); the projects as a
// row of tiles under them. The data comes from the same queries the other screens use. The layout follows the company's
// mode (lib/inicio-secciones.ts): with no project the first-delivery guide is the page; with one, the page is the usual
// one and the guide is a line on top until the first task goes out. Styles: barra-inicio.css (in-).
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { GoalsHome } from "@/components/goals/goals-board";
import { Ciudad } from "@/components/home/ciudad";
import { GuiaPrimeraEntrega } from "@/components/home/guia-primera-entrega";
import { LaMaquina, Proyectos, resumenProyectos } from "@/components/home/parts";
import { Ico } from "@/components/noche-ico";
import { abrirPaleta } from "@/components/paleta/paleta";
import { api } from "@/lib/api";
import { cityOf, looseInbox, waitingOf, workingCity } from "@/lib/city";
import { liveServersOf, tileOf } from "@/lib/home";
import { HOME_PAGE } from "@/lib/home-words";
import { HOME_PARTS } from "@/lib/home-pieces-words";
import { words } from "@/lib/i18n";
import { listedProjects } from "@/lib/proyectos-visibles";
import { maquinaEnUso, modoDe, seccionesDe } from "@/lib/inicio-secciones";
import { cn } from "@/lib/utils";

/**
 * A section the guide's stage brings or takes away. On the page's first paint it is just there (its own entrance
 * runs); when it comes later, because the stage changed, it fades up 8px in 240ms, and it leaves in 150ms, height
 * folding with it so what is under it closes the gap instead of jumping. Reduced motion: the fade only.
 */
function Seccion({ show, id, children, className }: { show: boolean; id: string; children: ReactNode; className?: string }) {
  const reducido = useReducedMotion() ?? false;
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <motion.div
          key={id}
          className={cn("min-w-0", className)}
          data-seccion={id}
          initial={reducido ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0, height: "auto", transition: { duration: 0.24, ease: [...motionTokens.ease.enter] } }}
          exit={reducido ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, height: 0, transition: { duration: 0.15, ease: [...motionTokens.ease.standard] } }}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

// Re-render now and then so "hace 42 min" keeps moving without a refetch.
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function HomePage() {
  const w = words(HOME_PAGE);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const inboxQuery = useQuery({ queryKey: ["inbox"], queryFn: () => api.inbox(), staleTime: 15_000 });
  // The city counts decisiones and pasos; Limpieza (things left on the machine) lives in the Máquina.
  const decisions = useMemo(() => (inboxQuery.data?.items ?? []).filter((i) => i.group !== "limpieza"), [inboxQuery.data]);
  const machine = useQuery({ queryKey: ["machine"], queryFn: api.machine, staleTime: 15_000 });
  const nowMs = useNow();
  // The guide and the goals, from the caches the card and the goals block already fill: no extra request.
  const guia = useQuery({ queryKey: ["guia"], queryFn: api.guia, refetchInterval: 15_000, retry: false });
  const goals = useQuery({ queryKey: ["goals"], queryFn: () => api.goals() });

  const model = useMemo(() => {
    // F7: the home project stays off Inicio while it holds no work.
    const list = listedProjects(projects.data ?? []);
    const items = machine.data?.items ?? [];
    const all = cityOf(list, decisions);
    // The tiles count every open initiative waiting on the owner, shown or not.
    const waiting = waitingOf(all, decisions);
    // The sky shows only what is En curso or En revisión; decisions on hidden towers go to the loose pile.
    const districts = workingCity(all);
    return {
      districts,
      loose: looseInbox(districts, decisions),
      servers: liveServersOf(items, nowMs),
      tiles: list.map((p) => tileOf(p, waiting.by_project[p.slug] ?? 0, nowMs)).sort((a, b) => a.rank - b.rank || a.slug.localeCompare(b.slug)),
    };
  }, [projects.data, decisions, machine.data, nowMs]);

  const listed = useMemo(() => listedProjects(projects.data ?? []), [projects.data]);
  const modo = modoDe(guia.data, listed.length);
  const ver = seccionesDe({
    modo,
    proyectos: listed.length,
    metas: goals.data ? goals.data.goals.filter((g) => g.project === null).length : null,
    maquinaEnUso: maquinaEnUso(machine.data, model.servers.length),
  });

  // The head: the kicker, the greeting (the welcome while there is no project) and how the projects go.
  const cabeza = (linea: string | null, bienvenida = false) => (
    <header className="in-cabeza">
      <p className="in-kicker">{w.kicker}</p>
      <h1>{bienvenida ? w.welcome : w.greeting}</h1>
      {linea ? <p className="in-resumen">{linea}</p> : null}
    </header>
  );

  if (projects.isError) {
    return (
      <div className="in-page">
        {cabeza(null)}
        <p role="alert" className="in-aviso rojo">
          <Ico name="warn" size={16} />
          <span>{w.failed}</span>
        </p>
      </div>
    );
  }
  // Wait for the guide too (it fails fast, retry off), so a new owner never sees the full page fold into the guide.
  if (!projects.data || guia.isPending) {
    return (
      <div className="in-page">
        {cabeza(null)}
        <div className="in-skel in-skel-ciudad" aria-hidden />
        <p className="in-kicker">{words(HOME_PARTS).projects}</p>
        <div className="in-skel-fila" role="status" aria-busy="true" aria-label={w.loading}>
          <span className="in-skel" />
          <span className="in-skel" />
          <span className="in-skel" />
        </div>
      </div>
    );
  }

  return (
    <div className="in-page" data-modo={modo}>
      {modo === "bienvenida" ? cabeza(null, true) : cabeza(resumenProyectos(model.tiles))}

      {/* PLA-I2-16: the guide to a first delivery: the page itself with no project, a line on top until the first task. */}
      <GuiaPrimeraEntrega modo={modo} />

      {/* With no project the guide is the one thing to do: no city, no machine (board InicioPrimera). */}
      {modo !== "bienvenida" ? (
        <div className={cn("in-fila-ciudad", !(ver.maquina || ver.metas) && "sola")} data-fila-maquina-metas>
          {/* Pedir is no longer a field here: the palette (⌘K, or the header's button) asks from every screen. ADR 0008. */}
          <Ciudad districts={model.districts} loose={model.loose} onPedir={listed.length > 0 ? abrirPaleta : undefined} />
          {ver.maquina || ver.metas ? (
            <div className="in-lado">
              {ver.maquina ? <LaMaquina machine={machine.data} servers={model.servers} cifras={ver.cifrasMaquina} nowMs={nowMs} /> : null}
              <Seccion show={ver.metas} id="metas">
                <GoalsHome />
              </Seccion>
            </div>
          ) : null}
        </div>
      ) : null}

      {ver.maquina ? <Proyectos tiles={model.tiles} servers={model.servers} /> : null}
    </div>
  );
}
