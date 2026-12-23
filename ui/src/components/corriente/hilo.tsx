// PLA-I64-2: a thing's thread (PLA-IDEA27's hilo). PLA-I3-4: its construction segments are buttons in a toolbar (one
// tab stop per row, ←/→ inside it, ↑/↓ to the same step of the row above or below), each with a tooltip that names the
// step. Redesign (canvas «Todo, Mapa y Marca redesign»): the row draws the rest itself (todo.tsx: the ring, the count,
// an idea's dots), so only the steps' toolbar and its tooltip live here; the old thread and its stop-name header went.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { type Tramo, type TramoTono } from "@/lib/cosas";
import { firstOpen, rovingNext, tramoTip } from "@/lib/tramo";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

const SEG: Record<TramoTono, string> = { hecho: "on", vivo: "live", toca: "you", fila: "fila", quieto: "" };

/** PLA-I3-4: the tooltip waits this long before the first step shows it; once one shows, its neighbours show at once. */
export const TIP_DELAY_MS = 50;
/** How long after a tooltip hides the next one still shows at once (moving to the next row's steps). */
const TIP_WARM_MS = 300;
let warmUntil = 0;

type Tip = { i: number; el: HTMLElement };

const TramoTooltip = ({ t, i, n, el }: { t: Tramo; i: number; n: number; el: HTMLElement }) => {
  const ref = useRef<HTMLDivElement>(null);
  const tip = tramoTip(t, i, n);
  // Above the step; below it when the window has no room above (the list's first row). Fixed on <body>, so the list's
  // scroll box never clips it; kept inside the window sideways.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const r = el.getBoundingClientRect();
    const bar = el.firstElementChild?.getBoundingClientRect() ?? r;
    const w = box.offsetWidth;
    const hgt = box.offsetHeight;
    const left = Math.min(window.innerWidth - 8 - w, Math.max(8, r.left + r.width / 2 - w / 2));
    const above = bar.top - 10 - hgt >= 8;
    box.style.left = `${left}px`;
    box.style.top = `${above ? bar.top - 10 - hgt : bar.bottom + 10}px`;
    box.dataset.place = above ? "above" : "below";
    box.style.visibility = "visible";
  });
  return createPortal(
    <div ref={ref} className={cls("cor-tip", t.tono)} aria-hidden data-tip={t.key} style={{ visibility: "hidden" }}>
      <span className="cor-tip-top">
        <span className="cor-tip-key">{tip.key}</span>
        <span className="cor-tip-pos">{tip.pos}</span>
      </span>
      <b className="cor-tip-t">{tip.title}</b>
      <span className="cor-tip-st">
        <i aria-hidden />
        {tip.state}
      </span>
      <span className="cor-tip-hint">{tip.hint}</span>
    </div>,
    document.body,
  );
};

/** The construction segments as buttons. segOf: the class of segment i (the redesigned row colours them by its tone). */
export const Pasos = ({ tramos, fin, label, onOpen, openKey, segOf }: { tramos: Tramo[]; fin: boolean; label: string; onOpen: (key: string) => void; openKey?: string | null; segOf?: (i: number) => string }) => {
  const [active, setActive] = useState(() => firstOpen(tramos));
  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hovering = useRef(false);
  const n = tramos.length;
  const at = Math.min(active, n - 1);
  const show = (i: number, el: HTMLElement, wait: boolean) => {
    window.clearTimeout(timer.current);
    if (!wait || Date.now() < warmUntil || tip) setTip({ i, el });
    else timer.current = window.setTimeout(() => setTip({ i, el }), TIP_DELAY_MS);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    if (tip) warmUntil = Date.now() + TIP_WARM_MS;
    setTip(null);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // A scroll moves the step away from its tooltip: hide it.
  useEffect(() => {
    if (!tip) return;
    const off = () => hide();
    window.addEventListener("scroll", off, true);
    return () => window.removeEventListener("scroll", off, true);
  });
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === "Escape") return hide();
    const bar = e.currentTarget.parentElement;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // The same step (or the last one) of the next or previous row with steps, in the list's order.
      const scope = bar?.closest(".cor-todo-list") ?? document;
      const bars = [...scope.querySelectorAll<HTMLElement>("[data-pasos]")];
      const next = bars[bars.indexOf(bar as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      const bs = next.querySelectorAll<HTMLButtonElement>("button");
      bs[Math.min(i, bs.length - 1)]?.focus();
      return;
    }
    const j = rovingNext(e.key, i, n);
    if (j === null) return;
    e.preventDefault();
    bar?.querySelectorAll<HTMLButtonElement>("button")[j]?.focus();
  };
  return (
    <span
      className="cor-h-sg pasos"
      role="toolbar"
      aria-label={label}
      data-pasos={n}
      onPointerEnter={() => (hovering.current = true)}
      onPointerLeave={() => {
        hovering.current = false;
        hide();
      }}
    >
      {tramos.map((t, i) => {
        const tt = tramoTip(t, i, n);
        return (
          <button
            key={t.key}
            type="button"
            className={cls("cor-paso", tip?.i === i && "on", openKey === t.key && "open")}
            tabIndex={i === at ? 0 : -1}
            aria-pressed={openKey === undefined ? undefined : openKey === t.key}
            aria-label={tt.aria}
            data-paso={t.key}
            data-tono={t.tono}
            onClick={() => onOpen(t.key)}
            onPointerEnter={(e) => show(i, e.currentTarget, true)}
            onFocus={(e) => {
              setActive(i);
              show(i, e.currentTarget, true);
            }}
            onBlur={() => {
              if (!hovering.current) hide();
            }}
            onKeyDown={(e) => onKey(e, i)}
          >
            <i className={(segOf ? segOf(i) : fin ? "fin" : SEG[t.tono]) || undefined} />
          </button>
        );
      })}
      {tip && tramos[tip.i] && <TramoTooltip t={tramos[tip.i]!} i={tip.i} n={n} el={tip.el} />}
    </span>
  );
};
