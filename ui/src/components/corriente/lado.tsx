// PLA-I3-5 (board «Un paso abierto»): a step of a row's thread opens in a panel beside the list, 480 px on the right,
// from under the project's bar to above the Pedir bar. The list behind stays usable (no scrim). Head: the key, «PASO n
// DE m», previous and next (inert at the ends), the full step and Cerrar; the initiative's steps as a strip; the state;
// the title; the summary; «Qué espera»; the initiative and the priority; «Abrir el paso». ←/→ move while focus is in
// the panel; Esc closes it and focus goes back to the step's button in its row. Words in lib/lado.ts.
// On a phone (639 px and under) there is no panel: the step's click goes to the step. PLA-I3-7: there an initiative's
// card shows its steps as one control that opens a sheet of them (tramos.tsx).
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type Etapa } from "@/lib/api";
import type { Tramo } from "@/lib/cosas";
import { ladoMove, ladoOf, ladoWords, prioridadWord } from "@/lib/lado";
import { tramoTip } from "@/lib/tramo";

// PLA-I2-10: the panel's words in the screen's language (fixed for the page's life).
const LW = ladoWords();

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** PLA-I3-5: the panel is drawn only above this width; under it a step's click goes to the step. */
export const LADO_MIN_PX = 640;
export const ladoFits = () => typeof window === "undefined" || !window.matchMedia || !window.matchMedia(`(max-width: ${LADO_MIN_PX - 1}px)`).matches;

/** The step's button in its row (the list's thread), if the row shows. */
const rowButton = (k: string) => document.querySelector<HTMLButtonElement>(`.cor-todo-list [data-pasos] button[data-paso="${CSS.escape(k)}"]`);

export type LadoLinks = { full: (k: string) => string; iniciativa: (k: string) => string };

const Arrow = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

export const PasoLado = ({
  slug,
  k,
  tramos,
  etapa,
  iniciativa,
  links,
  onMove,
  onClose,
  now,
}: {
  slug: string;
  k: string;
  /** The row's steps (an initiative's, or the loose step alone). */
  tramos: Tramo[];
  etapa: Etapa | null;
  iniciativa: { key: string; title: string } | null;
  links: LadoLinks;
  onMove: (k: string) => void;
  onClose: () => void;
  now?: number;
}) => {
  const ref = useRef<HTMLElement>(null);
  const open = useRef(k);
  open.current = k;
  // The summary and the priority are not in the list's read: the step's own read (the one the Paso view uses, so the
  // cache is shared).
  const q = useQuery({ queryKey: ["task", slug, k], queryFn: () => api.task(slug, k), staleTime: 30_000 });
  const l = ladoOf(k, tramos, etapa, now);
  // Focus comes into the panel when it opens (so ←/→ and Esc work at once).
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  // When it closes (Esc, Cerrar, Back) with focus inside, focus goes back to the open step's button in its row.
  useLayoutEffect(() => {
    const root = ref.current;
    return () => {
      const had = !!root && (root.contains(document.activeElement) || document.activeElement === document.body);
      const key = open.current;
      // Not when the panel is still there (React's dev double mount, or another step opened in its place).
      if (had) window.requestAnimationFrame(() => !document.querySelector("[data-lado]") && rowButton(key)?.focus());
    };
  }, []);
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (!l) return;
    const t = e.target as HTMLElement;
    if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    // The page's own keys never see an arrow pressed here.
    e.preventDefault();
    e.stopPropagation();
    const to = ladoMove(e.key, l);
    if (to) onMove(to);
  };
  const t = q.data;
  const tag = l ? (l.tono === "vivo" ? "mueve" : l.tono === "toca" ? "toca" : l.tono === "hecho" ? "hecho" : "") : "";
  // Redesign (canvas «Todo, Mapa y Marca redesign», boards TodoPaso and TodoPasoError): the drawer floating at the
  // right of the list, the same one a thing's quick look opens in (todo-cajon.tsx).
  return (
    <>
      <aside ref={ref} className="td-cajon cor-lado" tabIndex={-1} aria-label={l ? `${l.pos}: ${l.title}` : (t?.title ?? k)} onKeyDown={onKey} data-lado={k}>
        <header className="td-cajon-h">
          <div className="td-cajon-ht">
            <h2>{l ? LW.pos(l.i + 1, l.n) : (t?.title ?? LW.suelto)}</h2>
            <span>{iniciativa ? iniciativa.title : LW.suelto}</span>
          </div>
          <button type="button" className="td-ico" aria-label={LW.prev} aria-disabled={!l?.prev} onClick={() => l?.prev && onMove(l.prev)} data-control="lado-prev">
            <Arrow d="M9.5 3.5 5 8l4.5 4.5" />
          </button>
          <button type="button" className="td-ico" aria-label={LW.next} aria-disabled={!l?.next} onClick={() => l?.next && onMove(l.next)} data-control="lado-next">
            <Arrow d="M6.5 3.5 11 8l-4.5 4.5" />
          </button>
          <button type="button" className="td-ico" aria-label={LW.close} onClick={onClose} data-control="lado-close">
            <Arrow d="M4 4l8 8M12 4l-8 8" />
          </button>
        </header>
        <div className="td-cajon-b">
          {tramos.length > 1 && (
            <div className="td-strip" role="group" aria-label={LW.strip}>
              {tramos.map((s, i) => (
                <button key={s.key} type="button" className={cls("td-strip-sg", s.tono, s.key === k && "open")} aria-current={s.key === k ? "step" : undefined} aria-label={tramoTip(s, i, tramos.length, now).aria} onClick={() => s.key !== k && onMove(s.key)} data-lado-paso={s.key}>
                  <i aria-hidden />
                </button>
              ))}
            </div>
          )}
          {q.isError ? (
            <div className="td-notice red sm" role="status">
              <i aria-hidden />
              <span>{LW.readFailed}</span>
              <button type="button" className="td-b danger sm" onClick={() => void q.refetch()} data-control="lado-reintentar">
                {LW.retry}
              </button>
            </div>
          ) : (
            <>
              <div className="td-paso-head">
                {l && (
                  <p className="td-paso-state" data-lado-st>
                    <span className={cls("td-tag", tag)}>
                      {tag && tag !== "hecho" && <i aria-hidden />}
                      {l.word}
                    </span>
                    {l.who && <span className="td-paso-who">{l.who}</span>}
                  </p>
                )}
                <h3 className="td-paso-t">{l?.title ?? t?.title ?? k}</h3>
                {!t ? <span className="td-skel" style={{ height: 40, borderRadius: 10 }} role="status" aria-busy="true" aria-label={LW.reading} /> : t.summary && <p className="td-paso-sum">{t.summary}</p>}
              </div>
              {l && (
                <section className="td-card" aria-label={LW.espera}>
                  <h4 className="td-sect">
                    <span>{LW.espera}</span>
                  </h4>
                  <p>{l.espera}</p>
                </section>
              )}
            </>
          )}
          <dl className="td-facts">
            <dt>{LW.iniciativa}</dt>
            <dd>
              {iniciativa ? (
                <Link to={links.iniciativa(iniciativa.key)} data-control="lado-iniciativa">
                  {iniciativa.title}
                </Link>
              ) : (
                LW.suelto
              )}
            </dd>
            {!q.isError && (
              <>
                <dt>{LW.prioridad}</dt>
                <dd>{t ? prioridadWord(t.priority) : "…"}</dd>
              </>
            )}
          </dl>
        </div>
        <footer className="td-cajon-f">
          <Link to={links.full(k)} className="td-b primary" data-control="lado-abrir">
            {LW.abrir}
          </Link>
          <span className="td-cajon-cap">{LW.abrirCap}</span>
        </footer>
      </aside>
      <p className="td-keys" aria-hidden>
        {LW.keys}
      </p>
    </>
  );
};
