import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { Link } from "react-router";
import { GoalDialog } from "@/components/goals/goal-dialog";
import type { Goal } from "@/components/goals/model";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { GOALS_WORDS } from "@/lib/goals-words";
import { metasLinea, metasLineaTexto, metasLineaWords, metasPrincipales, porcentaje, segmentosMeta, type Segmento } from "@/lib/metas-linea";
import { dayText } from "@/lib/due";
import { Cifra } from "@/components/home/cifra";
import { cn } from "@/lib/utils";

function useGoalNames() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  return { projects: (projects.data ?? []).map((project) => ({ slug: project.slug, title: project.title })) };
}

/**
 * Inicio's goals. Below the wide breakpoint, one line under La máquina: «Metas», how many company goals are active
 * and their tasks done, a thin bar, «Ver metas» and «Nueva». From xl it is the narrow column beside La máquina: the
 * same summary, then the first three active goals each with its own bar, and it stays in view while the
 * projects scroll. «Nueva» opens the same dialog in place. Nothing shows until the list is read.
 * Bars grow from the left when a value changes, never on load.
 */
// Inicio's goals card. From xl, a 320px column beside La máquina: the first goal in the board's order leads (its title
// in the display face, its why in the headline's serif, its share done large, and one segment per initiative so it
// shows where the work stands), and the others follow as one quiet line each. Below xl it folds to one strip: the
// main goal and its share. «Ver metas» and «Nueva» close it either way.
// Inicio's goals in the night look: a glass card under La máquina (the same title and foot), the main goal with its
// share and its initiatives as segments, the others as a short list. Styles: barra-inicio.css (in-metas).
export function GoalsHome() {
  const w = words(GOALS_WORDS);
  const l = metasLineaWords();
  const list = useQuery({ queryKey: ["goals"], queryFn: () => api.goals() });
  const { projects } = useGoalNames();
  const [open, setOpen] = useState(false);
  if (!list.data) return null;
  const goals = list.data.goals;
  const m = metasLinea(goals);
  const partes = metasLineaTexto(m);
  const { lista, mas } = metasPrincipales(goals);
  const [principal, ...resto] = lista;
  const otras = resto.length + mas;
  return (
    <section aria-labelledby="metas-titulo" className="in-card in-metas" data-metas-linea>
      <div className="in-card-cabeza">
        <h2 id="metas-titulo" className="in-h3">{w.goals}</h2>
      </div>

      {principal ? (
        <>
          <MetaPrincipal goal={principal} />
          {otras > 0 ? (
            <ul className="in-metas-resto" data-metas-resto>
              {resto.map((g) => (
                <li key={g.id}>
                  <span className="min-w-0 truncate" title={g.title}>{g.title}</span>
                  {g.progress.total > 0 ? (
                    <span className="in-metas-pct" title={w.progress(g.progress.done, g.progress.total)}>
                      {porcentaje(g.progress.done, g.progress.total)}%
                    </span>
                  ) : null}
                </li>
              ))}
              {mas > 0 ? <li className="in-metas-mas">{w.more(mas)}</li> : null}
            </ul>
          ) : null}
        </>
      ) : (
        // No active goal: the line says so (none yet, or none active).
        <p className="in-metas-nada">{partes.join(" · ")}</p>
      )}

      <span className="in-metas-pie">
        <button type="button" className="in-b sm" onClick={() => setOpen(true)} data-control="metas-nueva">
          <PlusIcon className="size-4" aria-hidden /> {l.nueva}
        </button>
        {m.hay ? <Link to="/goals" className="in-enlace">{w.seeGoals}</Link> : null}
      </span>
      <GoalDialog open={open} goal={null} projects={projects} parents={goals.filter((g) => g.project === null)} onOpenChange={setOpen} />
    </section>
  );
}

const SEG_CLASE: Record<Segmento, string> = {
  hecha: "hecha",
  enCurso: "curso",
  porEmpezar: "luego",
};

/** The main goal: title, why, share done, and its initiatives as segments (or the tasks' bar when it has none). */
function MetaPrincipal({ goal }: { goal: Goal }) {
  const l = metasLineaWords();
  const segs = segmentosMeta(goal);
  const cuenta = (s: Segmento) => segs.filter((x) => x === s).length;
  const { done, total } = goal.progress;
  const detalle = [total > 0 && l.tareasDe(done, total), goal.target_on && l.para(dayText(goal.target_on))].filter(Boolean).join(" · ");
  return (
    <div className="in-meta" data-meta-principal>
      <h3 className="in-meta-titulo">{goal.title}</h3>
      {goal.why.trim() ? <p className="in-meta-por">{goal.why}</p> : null}
      {total > 0 ? (
        <span className="in-meta-cifra">
          <Cifra value={`${porcentaje(done, total)}%`} className="in-meta-pct" />
          {detalle ? <span className="in-meta-det">{detalle}</span> : null}
        </span>
      ) : detalle ? (
        <span className="in-meta-det">{detalle}</span>
      ) : null}
      {segs.length > 0 ? (
        <span className="grid gap-1.5">
          {/* Each segment's colour eases when its initiative moves on; the order (done first) keeps it filling left to right. */}
          <span className="in-segs" role="img" aria-label={l.iniciativas(cuenta("hecha"), segs.length)}>
            {segs.map((s, k) => (
              <span key={k} className={cn("in-seg", SEG_CLASE[s])} />
            ))}
          </span>
          {/* The key carries the counts, only for the kinds there are. */}
          <span aria-hidden className="in-segs-ley">
            {(["hecha", "enCurso", "porEmpezar"] as const).map((s) =>
              cuenta(s) > 0 ? (
                <span key={s}>
                  <span className={cn("in-seg mini", SEG_CLASE[s])} />
                  {l.segmento[s](cuenta(s))}
                </span>
              ) : null,
            )}
          </span>
        </span>
      ) : total > 0 ? (
        <span aria-hidden className="in-barra">
          <span style={{ transform: `scaleX(${total > 0 ? done / total : 0})` }} />
        </span>
      ) : null}
    </div>
  );
}
