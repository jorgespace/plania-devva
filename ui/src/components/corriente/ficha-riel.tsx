// PLA-I94-1 (PLA-IDEA44, canvas pass 2): the initiative ficha's frame. Under the project's bars (kept as they are),
// a header (what it is, its key and the idea it came from, its name, the state chip, who worked on it, Acciones and
// Cerrar) and a rail on the left: Resumen, the idea's stops with their time, «Dijiste Constrúyelo», Construcción with
// its steps, Publicado, and Historial and Docs at its foot. Each stop has an icon for its state, styled only by class
// names (pass 1's purple dots were a bare `span` rule hiding the names). A page's head carries the previous/next
// arrows. The pages themselves are ficha.tsx's; the rail's data is lib/ficha-riel.ts.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { words } from "@/lib/i18n";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { pageLabel, type PageId, type Riel, type RielIcon, type RielItem, type RielStep } from "@/lib/ficha-riel";

const say = () => words(FICHA_RIEL_WORDS);

const Check = () => (
  <svg className="fi-ck" viewBox="0 0 10 10" aria-hidden>
    <path d="M2.2 5.2 4.2 7.2 7.8 3" />
  </svg>
);

/** The icon of a stop: a filled check, a ring with a check, a pulsing amber core, a spinner, a ring with a turning
 *  arrow (to redo, PLA-351), or an empty ring. */
export const Icon = ({ icon }: { icon: RielIcon }) => (
  <i className={`fi-ic ${icon}`} aria-hidden>
    {(icon === "done" || icon === "ok") && <Check />}
    {icon === "you" && <i className="fi-core" />}
    {icon === "live" && <i className="fi-spin" />}
    {icon === "skip" && <i className="fi-skip" />}
    {icon === "redo" && (
      <svg className="fi-redo" viewBox="0 0 10 10" aria-hidden>
        <path d="M7.6 3.6A3 3 0 1 0 8 5.6M7.8 1.8v2h-2" />
      </svg>
    )}
  </i>
);

const Item = ({ it, on, go, two }: { it: RielItem | RielStep; on: boolean; go: (id: PageId) => void; two: boolean }) => (
  <button type="button" className={`fi-ri${two ? " two" : ""}${on ? " on" : ""}${it.icon === "skip" ? " skip" : ""}`} aria-current={on ? "page" : undefined} title={it.tip} onClick={() => go(it.id)} data-control={`ficha-parada-${it.id}`} data-icon={it.icon}>
    <i className={`fi-ln ${it.line}`} aria-hidden />
    <Icon icon={it.icon} />
    <span className="fi-ri-txt">
      <span className="fi-ri-name">{"n" in it ? `${it.n} · ${it.name}` : it.name}</span>
      {two && it.meta && <span className={`fi-ri-meta ${it.tone}`}>{it.meta}</span>}
    </span>
    {it.time && <time className="fi-ri-time">{it.time}</time>}
  </button>
);

const Clock = () => (
  <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
    <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M7 4v3.2l2 1.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);
const Doc = () => (
  <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
    <path d="M3.5 1.5h5l2.5 2.5v8.5h-7.5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);
const Link2 = () => (
  <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
    <path d="M6 8a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 8 2.5l-.8.8M8 6a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 6 11.5l.8-.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);
const Grid = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
    <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="1.5" y="9" width="13" height="5.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

/** The rail. Up and down arrows move between its stops; each opens its page. PLA-325: under 640px it folds behind one
 *  button that names the open page (the CSS shows that button only there); picking a stop folds it again. */
export const Rail = ({ riel, page, go: open_, compact }: { riel: Riel; page: PageId; go: (id: PageId) => void; compact: boolean }) => {
  const w = say();
  const nav = useRef<HTMLElement>(null);
  const navId = useId();
  const [open, setOpen] = useState(false);
  const go = (id: PageId) => {
    setOpen(false);
    open_(id);
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(nav.current?.querySelectorAll<HTMLButtonElement>("button[data-control^='ficha-parada-']") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const j = Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
    all[j]?.focus();
    // In the open fold the arrows only move; Enter picks (a click would fold the list away under the finger).
    if (!open) all[j]?.click();
  };
  const obraOn = page === "construccion";
  // PLA-I106-1: the rail scrolls as one; the open stop (or else the step that waits for you, or the one being built)
  // stays in sight between the pinned Resumen and the pinned foot.
  const steps = useRef<HTMLDivElement>(null);
  const focusKey = page !== "resumen" ? page : (riel.steps.find((s) => s.icon === "you")?.id ?? riel.steps.find((s) => s.icon === "live")?.id ?? null);
  useEffect(() => {
    const box = nav.current;
    const el = focusKey ? box?.querySelector<HTMLElement>(`[data-control='ficha-parada-${focusKey}']`) : null;
    if (!box || !el || box.scrollHeight <= box.clientHeight) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const head = (box.querySelector<HTMLElement>(".fi-resumen")?.offsetHeight ?? 0) + 18;
    const foot = (box.querySelector<HTMLElement>(".fi-foot")?.offsetHeight ?? 0) + 8;
    if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top;
    else if (r.bottom > b.bottom - foot) box.scrollTop += r.bottom - (b.bottom - foot);
  }, [focusKey]);
  const label = pageLabel(riel, page, w);
  // PLA-I106-3: «Fuentes» opens the sources themselves: the idea's desk (its Resumen) holds them in its left column
  // (ficha-mesa-fuentes.tsx, #ficha-fuentes), so it goes there, brings the block into view and puts the focus on it.
  const toSources = () => {
    go("resumen");
    const show = (tries: number) => {
      const el = nav.current?.closest(".fi")?.querySelector<HTMLElement>("#ficha-fuentes");
      if (!el) {
        if (tries > 0) requestAnimationFrame(() => show(tries - 1));
        return;
      }
      // PLA-I117-6: the sources sit folded at the foot of the sheet; open them first.
      const fold = el.closest("details");
      if (fold) fold.open = true;
      if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
      el.scrollIntoView({ block: "start" });
      el.focus({ preventScroll: true });
      // A click gives no focus ring, so the block lights up for a moment to say «here».
      if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) el.animate?.([{ backgroundColor: "rgba(139, 92, 246, 0.18)" }, { backgroundColor: "transparent" }], { duration: 900, easing: "ease-out" });
    };
    requestAnimationFrame(() => show(20));
  };
  return (
    <>
    <button type="button" className="fi-fold" aria-expanded={open} aria-controls={navId} onClick={() => setOpen((o) => !o)} data-control="ficha-paradas-fold">
      <Grid />
      <span className="fi-fold-txt">
        <span className="fi-mono">{w.stopsFold}</span>
        <span className="fi-fold-name">{label}</span>
      </span>
      {riel.toca > 0 && (
        <span className="fi-badge you" title={w.tocaCount(riel.toca)}>
          {riel.toca}
        </span>
      )}
      <svg className="fi-fold-chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden>
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </button>
    <nav ref={nav} id={navId} className={`fi-rail${riel.idea ? " idea" : ""}${open ? " open" : ""}`} aria-label={riel.idea ? w.ideaRail : w.rail} onKeyDown={onKey}>
      <button type="button" className={`fi-resumen${page === "resumen" ? " on" : ""}`} aria-current={page === "resumen" ? "page" : undefined} onClick={() => go("resumen")} data-control="ficha-parada-resumen">
        <Grid />
        <span className="fi-resumen-name">{w.resumen}</span>
        {riel.toca > 0 && (
          <span className="fi-badge you" title={w.tocaCount(riel.toca)}>
            {riel.toca}
          </span>
        )}
      </button>
      {riel.camino.length > 0 && (
        <>
          <div className="fi-sec">
            <span className="fi-mono">{riel.idea ? w.darleForma : w.ideaToPlan}</span>
            {riel.caminoTime && <span className="fi-mono fi-num">{riel.caminoTime}</span>}
          </div>
          {riel.camino.map((it) => (
            <Item key={it.id} it={it} on={page === it.id} go={go} two={it.icon === "skip"} />
          ))}
          {riel.construyelo && (
            <div className="fi-yes" title={w.construyeloTip} data-construyelo>
              <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
                <path d="M2 7.5 5.2 10.5 12 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="fi-yes-txt">{w.construyelo}</span>
              <time className="fi-ri-time">{riel.construyelo}</time>
            </div>
          )}
        </>
      )}
      {riel.idea ? (
        <div className="fi-ahead" data-ahead>
          <span className="fi-mono fi-ahead-t">{w.ahead}</span>
          <span className="fi-ahead-row">
            <Icon icon="todo" />
            {w.construccion}
          </span>
          <span className="fi-ahead-row">
            <Icon icon="todo" />
            {w.publicado}
          </span>
          <span className="fi-ahead-line">{w.aheadLine}</span>
        </div>
      ) : (
        <>
      <button type="button" className={`fi-obra${obraOn ? " on" : ""}`} aria-current={obraOn ? "page" : undefined} onClick={() => go("construccion")} data-control="ficha-parada-construccion">
        <span className="fi-obra-top">
          <span className="fi-mono">{w.construccion}</span>
          <span className="fi-mono fi-num">{w.nOfM(riel.done, riel.total)}</span>
        </span>
        {riel.steps.length > 0 && (
          <span className="fi-segs" aria-hidden>
            {riel.steps.map((s) => (
              <i key={s.key} className={`fi-seg ${s.icon}`} />
            ))}
          </span>
        )}
      </button>
      <div className="fi-steps" ref={steps}>
        {riel.steps.map((s) => (
          <Item key={s.key} it={s} on={page === s.id} go={go} two={!compact || s.icon === "you" || s.icon === "live"} />
        ))}
        <Item it={riel.publicado} on={page === "publicado"} go={go} two={!compact} />
      </div>
        </>
      )}
      <div className="fi-foot">
        <button type="button" className={`fi-foot-b${page === "historial" ? " on" : ""}`} aria-current={page === "historial" ? "page" : undefined} onClick={() => go("historial")} data-control="ficha-parada-historial">
          <Clock />
          <span className="fi-foot-name">{w.historial}</span>
          <span className="fi-mono fi-num">{riel.historial}</span>
        </button>
        <button type="button" className={`fi-foot-b${page === "docs" ? " on" : ""}`} aria-current={page === "docs" ? "page" : undefined} onClick={() => go("docs")} data-control="ficha-parada-docs">
          <Doc />
          <span className="fi-foot-name">{w.docs}</span>
          <span className="fi-mono fi-num">{riel.docs}</span>
        </button>
        {riel.fuentes !== null && (
          <button type="button" className="fi-foot-b" onClick={toSources} title={w.fuentesTip} data-control="ficha-fuentes">
            <Link2 />
            <span className="fi-foot-name">{w.fuentes}</span>
            <span className="fi-mono fi-num">{riel.fuentes}</span>
          </button>
        )}
      </div>
    </nav>
    </>
  );
};

/** PLA-365: the head's close, an ✕ the same size as «Acciones». A word «Cerrar» beside an idea read as closing the
 *  idea itself; the icon and its tooltip say it closes this window (Esc does the same). */
export const CloseFicha = ({ onClose, label }: { onClose: () => void; label: string }) => (
  <button type="button" className="fi-btn sq fi-close" onClick={onClose} aria-label={label} title={say().closeTip} aria-keyshortcuts="Escape" data-control="ficha-cerrar">
    <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
      <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  </button>
);

/** A page's head: what it is (the eyebrow), its title, a chip, a doc link and the previous/next arrows. */
export const PageHead = ({ eye, title, chip, doc, prev, next, go }: { eye?: string | null; title: string; chip?: { tone: RielIcon; text: string } | null; doc?: ReactNode; prev: PageId | null; next: PageId | null; go: (id: PageId) => void }) => {
  const w = say();
  return (
    <div className="fi-ph">
      <div className="fi-ph-t">
        {eye && <div className="fi-mono fi-num fi-ph-eye">{eye}</div>}
        <h3 className="fi-ph-title">{title}</h3>
      </div>
      {chip && (
        <span className={`fi-chip ${chip.tone}`}>
          <i className="fi-dt" aria-hidden />
          {chip.text}
        </span>
      )}
      {doc}
      <span className="fi-arrows">
        <button type="button" className="fi-btn sq" disabled={!prev} onClick={() => prev && go(prev)} aria-label={w.prev} data-control="ficha-anterior">
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
            <path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <button type="button" className="fi-btn sq" disabled={!next} onClick={() => next && go(next)} aria-label={w.next} data-control="ficha-siguiente">
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
            <path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </span>
    </div>
  );
};

/** Esc closes the ficha, unless something open inside it (a lightbox, a menu, a field) takes it first. */
export function useEscCloses(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
      if (document.querySelector("[role='dialog'][aria-modal='true'], [role='menu']")) return;
      ref.current();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}
