// The project's optional settings, at the top of Ajustes (lib/ajustes-opcionales.ts for the words and the rules): a
// checklist of the five things that never stop a run but each spare the team a guess. Each row says what it is, what
// happens without it and how to set it, with a link down to its section on this page; it ticks itself once the
// readiness list reads it ready (a save here reads that list again). Done, the block leaves. The owner can hide it;
// it then folds to one line that opens it again, and the count stays on the Ajustes door (strip.tsx).
// Ajustes redesign: it is the rail's first section while something is left (canvas board Main).
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import { api } from "@/lib/api";
import { ajustesOpcionalesWords, opcionalesDe, porHacer } from "@/lib/ajustes-opcionales";
import { tituloSeccion, type SeccionAjustes } from "@/lib/ajustes-rail";

const KEY = (slug: string) => `plania:opcionales-ocultos:${slug}`;
const leido = (slug: string): boolean => {
  try {
    return window.localStorage.getItem(KEY(slug)) === "1";
  } catch {
    return false;
  }
};

/** The project's readiness, read once for the door's count and this block (the same cache as the rest of the screen). */
export const useOpcionales = (slug: string) => {
  const q = useQuery({ queryKey: ["readiness", slug], queryFn: () => api.readiness(slug), staleTime: 30_000, refetchInterval: 60_000, retry: 0 });
  return q.data ? opcionalesDe(q.data.items) : null;
};

export const AjustesOpcionales = ({ slug }: { slug: string }) => {
  const w = ajustesOpcionalesWords();
  const items = useOpcionales(slug);
  const location = useLocation();
  const [oculto, setOculto] = useState(() => leido(slug));
  if (!items) return null;
  const faltan = porHacer(items);
  if (faltan === 0) return null;
  const ocultar = (v: boolean) => {
    setOculto(v);
    try {
      if (v) window.localStorage.setItem(KEY(slug), "1");
      else window.localStorage.removeItem(KEY(slug));
    } catch {
      // A browser that keeps nothing: hidden for this visit only.
    }
  };
  // Ajustes redesign: each link opens its section in the rail (the address's hash, #ajustes-<section>) and names it.
  const ir = (sec: string) => ({ search: location.search, hash: `#ajustes-${sec}` });
  return (
    <section className="aj-card" aria-labelledby="ajustes-opcionales-h" id="ajustes-opcionales" data-ajustes="opcionales" data-opcionales={faltan}>
      <div className="aj-card-head">
        <div className="aj-card-tx">
          <h2 id="ajustes-opcionales-h" className="aj-h2">
            {w.titulo}
          </h2>
          <p className="aj-lead">{w.intro}</p>
        </div>
        {!oculto && (
          <div className="aj-opc-n">
            <span aria-label={w.hechos(items.length - faltan, items.length)} data-opcionales-cuenta>
              <b>{items.length - faltan}</b> {w.hechosResto(items.length)}
            </span>
            <button type="button" className="aj-btn quiet" onClick={() => ocultar(true)} data-control="opcionales-ocultar">
              {w.ocultar}
            </button>
          </div>
        )}
      </div>
      {oculto ? (
        <div className="aj-acts">
          <button type="button" className="aj-opc-mostrar" onClick={() => ocultar(false)} data-control="opcionales-mostrar">
            {w.mostrar(faltan)}
          </button>
        </div>
      ) : (
        <ul className="aj-opc-list">
          {/* What is left first; the done ones gather at the end, ticked. */}
          {[...items.filter((o) => !o.hecho), ...items.filter((o) => o.hecho)].map((o) => (
            <li key={o.id} className="aj-opc-item" data-opcional={o.id} data-hecho={o.hecho || undefined}>
              <span className="aj-opc-mark" aria-hidden>
                {o.hecho ? (
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2.5 6.2 5 8.6l4.5-5" />
                  </svg>
                ) : null}
              </span>
              {o.hecho ? (
                <span className="aj-opc-hecho">
                  {o.titulo}
                  <span className="ok"> · {w.hecho}</span>
                </span>
              ) : (
                <div className="aj-opc-body">
                  <h3 className="aj-h3">{o.titulo}</h3>
                  <p className="aj-p muted">{o.que}</p>
                  <p className="aj-p">{o.como}</p>
                  <Link className="aj-link aj-opc-ir" to={ir(o.sec)} data-control={`opcional-ir-${o.id}`}>
                    {w.irA(tituloSeccion(o.sec as SeccionAjustes))}
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

/** The Ajustes door's count: how many optional settings are left, gone once none is. */
export const AjustesCount = ({ slug }: { slug: string }) => {
  const items = useOpcionales(slug);
  const n = items ? porHacer(items) : 0;
  if (n === 0) return null;
  return (
    <span className="n" data-ajustes-count={n}>
      {ajustesOpcionalesWords().porHacer(n)}
    </span>
  );
};
