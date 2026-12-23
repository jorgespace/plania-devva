// PLA-I3-7 (the project page on a phone): at 639 px and under an initiative's card does not draw one button per step.
// Its steps are ONE 44 px control: the segments in the row's tone and «3 de 8». Tapping it opens a sheet from the foot:
// the initiative's title, «Pasos de la iniciativa · 3 de 8», then one row per step (todo-cajon.tsx PasosLista). A row
// opens the step (ver=paso:<K>). Cerrar (44 px), Esc and a tap on the scrim close it. Redesign: canvas «Todo, Mapa y
// Marca redesign», boards TodoMovil and TodoMovilPasos. Above 639 px the control is not drawn (todo-night.css) and the
// row keeps its segments of buttons (hilo.tsx). Words in lib/tramo.ts and lib/todo-words.ts.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { Cosa } from "@/lib/cosas";
import { segmentosOf } from "@/lib/fila";
import { words } from "@/lib/i18n";
import { TODO_WORDS } from "@/lib/todo-words";
import { tramoWords, tramosAria, tramosCuenta } from "@/lib/tramo";
import { PasosLista } from "./todo-cajon";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

type Iniciativa = Pick<Cosa, "key" | "title" | "hilo" | "grupo" | "palanca">;

/** The one control on the card: the segments and «3 de 8». */
export const TramosBoton = ({ c, onOpen, open }: { c: Iniciativa; onOpen: () => void; open: boolean }) => {
  const ts = c.hilo.tramos;
  const segs = segmentosOf(c);
  return (
    <button type="button" className={cls("cor-tramos td-tramos", open && "on")} aria-haspopup="dialog" aria-expanded={open} aria-label={tramosAria(c.title, ts)} onClick={onOpen} data-tramos={c.key}>
      <span className="td-segs" aria-hidden>
        {segs.map((s, i) => (
          <i key={i} className={s} />
        ))}
      </span>
      <span aria-hidden>{tramosCuenta(ts)}</span>
    </button>
  );
};

/** The sheet with one row per step. paso is where a step opens (ver=paso:<K>). */
export const TramosHoja = ({ c, paso, onClose, now }: { c: Iniciativa; paso: (key: string) => string; onClose: () => void; now?: number }) => {
  const ts = c.hilo.tramos;
  const x = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    x.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      back?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sheet = (
    <div className="td-sheet-wrap">
      <div className="td-scrim" aria-hidden onClick={onClose} />
      <aside className="td-sheet" role="dialog" aria-modal="true" aria-label={c.title} data-tramos-hoja={c.key}>
        <span className="td-grip" aria-hidden />
        <header className="td-sheet-h">
          <div className="td-cajon-ht">
            <h2>{c.title}</h2>
            <span>{words(TODO_WORDS).sheetSub(tramosCuenta(ts))}</span>
          </div>
          <button ref={x} type="button" className="td-ico big" aria-label={tramoWords().cerrar} onClick={onClose} data-control="tramos-cerrar">
            <X size={16} aria-hidden />
          </button>
        </header>
        <div className="td-sheet-b">
          <PasosLista tramos={ts} href={paso} now={now} open={(ts.find((t) => t.tono === "vivo") ?? ts.find((t) => t.tono === "toca"))?.key ?? null} />
        </div>
      </aside>
    </div>
  );
  // On <body>, above the page's bar and the phone's tab bar; drawn in place where there is no document (a server render).
  return typeof document === "undefined" ? sheet : createPortal(sheet, document.body);
};
