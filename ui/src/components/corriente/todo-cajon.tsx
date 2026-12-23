// Redesign (canvas «Todo, Mapa y Marca redesign», boards TodoCosa and TodoMovilPasos): a thing's quick look, in the
// drawer that floats at the right of the list. What it waits for, its lever, and its steps, each a row that opens the
// step in the same drawer; «Abrir ficha» leads to its whole page. Esc and ✕ close it; focus comes to ✕ when it opens
// and goes back to the row's name when it closes. The steps' list is the phone's sheet too (tramos.tsx).
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { Check, ChevronRight, X } from "lucide-react";
import { grupoName, tipoName, type Cosa, type Tramo } from "@/lib/cosas";
import { filaTono, tokensLabel, tokensTitle } from "@/lib/fila";
import { words } from "@/lib/i18n";
import { TODO_WORDS } from "@/lib/todo-words";
import { tramoState, tramosCuenta, tramoWords } from "@/lib/tramo";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** One row per step: a done check or its number, its title, «Paso n de m · state», a chevron. Each opens the step. */
export const PasosLista = ({ tramos, open, onPaso, href, now }: { tramos: Tramo[]; open?: string | null; onPaso?: (k: string) => void; href?: (k: string) => string; now?: number }) => {
  const w = words(TODO_WORDS);
  const n = tramos.length;
  return (
    <ol className="td-pasos" aria-label={tramoWords().lista}>
      {tramos.map((t, i) => {
        const inner = (
          <>
            <span className={cls("td-paso-n", t.tono)} aria-hidden>
              {t.tono === "hecho" ? <Check size={12} strokeWidth={3} /> : i + 1}
            </span>
            <span className="td-paso-tx">
              <b>{t.title}</b>
              <span className={cls("td-paso-st", t.tono)}>{w.stepLine(i + 1, n, tramoState(t, now))}</span>
            </span>
            <ChevronRight size={14} aria-hidden />
          </>
        );
        return (
          <li key={t.key}>
            {href ? (
              <Link to={href(t.key)} className={cls("td-paso", open === t.key && "on")} aria-current={open === t.key ? "step" : undefined} data-tramo={t.key} data-tono={t.tono}>
                {inner}
              </Link>
            ) : (
              <button type="button" className={cls("td-paso", open === t.key && "on")} aria-pressed={open === t.key} onClick={() => onPaso?.(t.key)} data-tramo={t.key} data-tono={t.tono}>
                {inner}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
};

/** The group a thing is in, as the drawer's chip: amber Te toca, violet Se mueve, red when stopped, grey otherwise. */
export const GrupoTag = ({ c }: { c: Cosa }) => {
  const t = filaTono(c);
  return (
    <span className={cls("td-tag", t)}>
      {(t === "toca" || t === "mueve" || t === "parado") && <i aria-hidden />}
      {grupoName(c.grupo)}
    </span>
  );
};

export const CosaCajon = ({ c, act, mando, href, onPaso, onClose }: { c: Cosa; act?: ReactNode; mando?: ReactNode; href: string; onPaso?: (k: string) => void; onClose: () => void }) => {
  const w = words(TODO_WORDS);
  const ref = useRef<HTMLElement>(null);
  const x = useRef<HTMLButtonElement>(null);
  const ts = c.hilo.tramos;
  const live = ts.some((t) => t.tono === "vivo");
  useEffect(() => {
    x.current?.focus({ preventScroll: true });
  }, [c.key]);
  // Esc closes it wherever focus is (the row's name keeps focus after a click), before the page's own Esc, which
  // would leave the tab: caught on window in the capture phase and marked as used.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=dialog], [role=menu]")) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // Focus goes back to the row's name when it closes with focus inside.
  useLayoutEffect(() => {
    const root = ref.current;
    const key = c.key;
    return () => {
      if (root && (root.contains(document.activeElement) || document.activeElement === document.body))
        window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`.td-row[data-cosa="${CSS.escape(key)}"] .td-nm`)?.focus());
    };
  }, [c.key]);
  return (
    <aside
      ref={ref}
      className="td-cajon"
      aria-label={c.title}
      data-cosa-cajon={c.key}
    >
      <header className="td-cajon-h">
        <div className="td-cajon-ht">
          <h2>{c.title}</h2>
          <span>{w.drawerSub(tipoName(c.tipo), ts.length ? tramoWords().pasos(tramosCuenta(ts), ts.length) : null)}</span>
        </div>
        {mando}
        <button ref={x} type="button" className="td-ico" aria-label={w.close} onClick={onClose} data-control="cerrar-cajon">
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="td-cajon-b">
        <div className="td-cajon-que">
          <div className="td-cajon-tags">
            <GrupoTag c={c} />
            {c.tokens && (c.tokens.used > 0 || live) && (
              <span className={cls("td-tokens", live && "live")} title={tokensTitle(c.tokens)}>
                {live && <i aria-hidden />}
                {tokensLabel(c.tokens.used)}
              </span>
            )}
          </div>
          <p>{c.espera}</p>
          {c.trabaja && <p className="td-trabaja">{c.trabaja}</p>}
        </div>
        {ts.length > 0 && (
          <>
            <div className="td-sect">
              <span>{w.drawerSteps}</span>
              {onPaso && <span className="td-sect-r">{w.drawerClick}</span>}
            </div>
            <PasosLista tramos={ts} onPaso={onPaso} />
          </>
        )}
      </div>
      <footer className="td-cajon-f">
        <Link to={href} className="td-b primary" data-control="abrir-ficha">
          {w.openFicha}
        </Link>
        {act}
      </footer>
    </aside>
  );
};
