// PLA-I120-3: a small panel beside the thing it is about (the answer to a question, what was done today). On a phone it
// is a sheet from the bottom over a dimmed page (todos.css). Esc, a click outside and the sheet's shade close it, and the
// focus goes back to the button that opened it. It is drawn on the body, so the page's own scroll never cuts it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const GAP = 10;
const EDGE = 16;

/** Where the panel goes: under its anchor, over it when there is no room, always inside the window. */
export function placeBy(anchor: { left: number; right: number; top: number; bottom: number }, panel: { width: number; height: number }, win: { width: number; height: number }): { left: number; top: number } {
  const left = Math.max(EDGE, Math.min(anchor.right - panel.width, win.width - panel.width - EDGE));
  const under = anchor.bottom + GAP;
  if (under + panel.height <= win.height - EDGE) return { left, top: under };
  const over = anchor.top - GAP - panel.height;
  return { left, top: over >= EDGE ? over : Math.max(EDGE, win.height - EDGE - panel.height) };
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export const Ancla = ({ anchor, label, className = "", onClose, children }: { anchor: HTMLElement; label: string; className?: string; onClose: () => void; children: ReactNode }) => {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current;
      if (el) setAt(placeBy((anchor.closest("[data-item]") ?? anchor).getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
    };
    place();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (box.current) ro?.observe(box.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);
  useEffect(() => {
    const el = box.current;
    (el?.querySelector<HTMLElement>("textarea") ?? el?.querySelector<HTMLElement>(FOCUSABLE) ?? el)?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const all = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = all[0];
      const last = all.at(-1);
      if (!first || !last) return;
      const here = document.activeElement;
      if (e.shiftKey ? here === first || !el.contains(here) : here === last || !el.contains(here)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!el?.contains(t) && !anchor.contains(t)) close.current();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown);
      // Back to the button, unless he already went somewhere else.
      if (!document.activeElement || document.activeElement === document.body || el?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    };
  }, [anchor]);
  return createPortal(
    <div className="cor cn tds-portal">
      <div className="tds-shade" aria-hidden />
      <div ref={box} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`tds-pop ${className}`} style={at ? { left: at.left, top: at.top } : { opacity: 0 }}>
        {children}
      </div>
    </div>,
    document.body,
  );
};
