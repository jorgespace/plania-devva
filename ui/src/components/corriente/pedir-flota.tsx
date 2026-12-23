// PLA-I112-1: the floating Pedir of a project. The bar at the foot of the Panel and Todo is gone; a «Pedir» button sits
// at the bottom right of every project tab and opens a side panel (a sheet from the bottom on a phone) with the Pedir
// form for the open project: modes, words, pictures, what happens next, past questions and a question's thread. Nothing
// leaves the project. The form stays mounted while the panel is closed, so a draft survives; the button marks it.
// `/` opens it (slashFocuses: no field focused, no other dialog open); Esc, the close button or the backdrop close it,
// and focus goes back to the button. Moving to another place in the app closes it. The panel lives in a portal on
// <body> (.cor isolates its stacking, and the app bar would cover the panel's top), like the lightbox.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import type { AskResult, OrgProject } from "@/lib/api";
import { slashFocuses, type AskInput } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { PEDIR } from "@/lib/pedir-words";
import type { PedirAqui } from "@/lib/pedir-aqui";
import { Pedir } from "./pedir";
import { Logo } from "./parts";

// The Panel redesign (artboards «Piezas», «Pedir»): the speech bubble with a plus, and a thin ✕.
const Bubble = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    <path d="M12 7v6M9 10h6" />
  </svg>
);
const X = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

/** Server rendering (the tests) has no <body> to portal into: the panel renders in place there. */
const portal = (node: ReactNode) => (typeof document === "undefined" ? node : createPortal(node, document.body));

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)";

export const PedirFlota = ({
  p,
  fab = true,
  primary = true,
  disabled,
  onAsk,
  onPictures,
  onResume,
  pedidosTo,
  dudaTo,
  aqui = null,
  onAqui,
}: {
  p: OrgProject;
  /** PLA-I114-1: the floating button (and `/`) only where it covers nothing: a project's Panel and Todo. */
  fab?: boolean;
  /** One white button per screen: dark while something in the project waits on the owner (as the bar was). */
  primary?: boolean;
  disabled?: boolean;
  onAsk: (slug: string, input: AskInput) => Promise<AskResult>;
  onPictures: () => void;
  onResume: (slug: string) => Promise<void>;
  pedidosTo: (slug: string) => string;
  dudaTo: (slug: string, id: string) => string;
  /** PLA-I114-3: a screen of the Mapa asked about («Pedir un cambio aquí»): the panel opens on the left with its card. */
  aqui?: PedirAqui | null;
  /** PLA-I114-3: the card is done with (closed, removed or sent). */
  onAqui?: (a: PedirAqui | null) => void;
}) => {
  const w = words(PEDIR);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(false);
  const fabRef = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);
  const location = useLocation();
  // PLA-I114-3: closing the panel also lets go of the screen it was opened for.
  const close = () => {
    setOpen(false);
    onAqui?.(null);
  };
  // It stays on the left until it closes, even once the card is sent or removed.
  const [izq, setIzq] = useState(false);
  useEffect(() => {
    if (!aqui) return;
    setOpen(true);
    setIzq(true);
  }, [aqui]);
  useEffect(() => {
    if (!open) setIzq(false);
  }, [open]);

  // `/` opens the panel from anywhere in the project.
  useEffect(() => {
    if (open || !fab) return;
    const onKey = (e: KeyboardEvent) => {
      const a = document.activeElement;
      const active = a instanceof HTMLElement && a !== document.body ? { tag: a.tagName, editable: a.isContentEditable } : null;
      if (!slashFocuses({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey }, active, !!document.querySelector("[role=dialog]"))) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, fab]);

  // Open: the words take focus; Esc closes; Tab stays inside. Closed: focus back on the button.
  useEffect(() => {
    if (!open) return;
    const panel = box.current;
    // The words when Nuevo shows; on «Lo pedido» or a thread, the panel's first control after its close button.
    (panel?.querySelector<HTMLElement>("[data-pedir-area]") ?? panel?.querySelector<HTMLElement>(`[role=tab], ${FOCUSABLE}`))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        onAqui?.(null);
        return;
      }
      if (e.key === "Tab" && panel) {
        const f = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (!f.length) return;
        const edge = e.shiftKey ? f[0] : f.at(-1);
        if (document.activeElement !== edge) return;
        e.preventDefault();
        (e.shiftKey ? f.at(-1) : f[0])!.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      fabRef.current?.focus();
    };
  }, [open]);

  // A link inside the panel (Ver en Pedidos, a question's ficha) moves the page: the panel closes.
  const where = `${location.pathname}${location.search}`;
  const shown = useRef(where);
  useEffect(() => {
    if (shown.current === where) return;
    shown.current = where;
    setOpen(false);
    onAqui?.(null);
  }, [where]);

  const onBack = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) close();
  };

  return (
    <>
      {!open && fab && (
        <button ref={fabRef} type="button" className={`cor-flota${primary ? "" : " quiet"}`} aria-label={draft ? w.flotaDraftAria(p.title) : w.flota(p.title)} onClick={() => setOpen(true)} data-pedir-flota={draft ? "borrador" : ""}>
          <Bubble />
          <span className="cor-flota-t">{draft ? w.flotaDraft : w.pedir}</span>
          {!draft && (
            <kbd className="cor-flota-key" aria-hidden>
              /
            </kbd>
          )}
          {draft && <span className="cor-flota-dot" aria-hidden />}
        </button>
      )}
      {portal(
      <div className={`cor-portal cor-flota-back${izq ? " izq" : ""}`} hidden={!open} onMouseDown={onBack} data-pedir-flota-back>
        <section ref={box} className="cor-flota-panel" role={open ? "dialog" : undefined} aria-modal={open ? true : undefined} aria-labelledby="pedir-flota-t">
          <header className="cor-flota-head">
            <Logo slug={p.slug} title={p.title} size="sm" />
            <h2 id="pedir-flota-t" className="cor-flota-h">
              {w.flota(p.title)}
            </h2>
            <button type="button" className="cor-flota-x" aria-label={w.closeKeeps} title={w.closeKeeps} onClick={close} data-control="pedir-flota-cerrar">
              <X />
            </button>
          </header>
          <Pedir
            projects={[p]}
            initial={p.slug}
            disabled={disabled}
            onAsk={onAsk}
            onPictures={onPictures}
            pedidosTo={pedidosTo}
            dudaTo={dudaTo}
            onResume={onResume}
            onDraft={setDraft}
            panel
            aqui={aqui}
            onQuitar={() => onAqui?.(null)}
            onSent={() => onAqui?.(null)}
          />
        </section>
      </div>,
      )}
    </>
  );
};
