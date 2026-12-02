// PLA-I81 (PLA-IDEA40): the circuit of a project's Panel. The geometry and the rules are lib/circuito.ts; this file
// only draws: the loop, its stops (each stop's name is its button), and what the Panel puts inside the loop.
import { useLayoutEffect, useState, type ReactNode } from "react";
import { GEO, geoOf, type Geo, type Pt, type Stop } from "@/lib/circuito";
import { words } from "@/lib/i18n";
import { PANEL } from "@/lib/panel-words";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
const at = (p: Pt) => ({ left: p[0], top: p[1] });

/** The box the circuit is drawn in. Before the first measure (and in the tests) it is the canvas's size. */
export const BOX = { w: 1000, h: 530 } as const;
/** `el` is the element itself (a callback ref's state), so the measure follows it when it mounts again: the Panel
 *  swaps the circuit for a list on a phone and back. */
export function useBox(el: HTMLElement | null): { w: number; h: number } {
  const [box, setBox] = useState<{ w: number; h: number }>(BOX);
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return box;
}

const TOP: Stop[] = ["buzon", "entender", "investigar", "disenar", "planear", "lista"];
const BOTTOM: Stop[] = ["pruebas", "visto", "integracion", "publicar", "produccion"];

const Arrow = ({ p, d }: { p: Pt; d: string }) => (
  <span className="pn-arw" style={at(p)} aria-hidden>
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  </span>
);

/** What a stop's button says under its name. */
export type StopLabel = { count?: number; countTone?: "toca"; line?: ReactNode; state?: ReactNode; extra?: ReactNode };

export const Circuito = ({
  geo,
  label,
  ring = {},
  picked = null,
  onPick,
  under,
  over,
  mid,
  children,
  paused = false,
  boxRef,
  widths,
  compact = false,
}: {
  geo: Geo;
  /** The words under each stop's name. */
  label?: (s: Stop) => StopLabel;
  /** How each stop's ring looks: someone works there, it waits on the owner, it is fine, it fails. */
  ring?: Partial<Record<Stop, "vivo" | "toca" | "ok" | "bad" | "">>;
  picked?: Stop | null;
  onPick?: (s: Stop) => void;
  /** Extra paths inside the track's drawing (the stretches where work moves, a failing stretch). */
  under?: ReactNode;
  /** What sits on the line over the rings: the things, the lanes' capsules. */
  over?: ReactNode;
  /** The stops inside the loop on its right side (Antes de construir, Construcción): between the top and the bottom
   *  stops, so the keyboard walks the loop in its order. */
  mid?: ReactNode;
  /** What else is written inside the loop. */
  children?: ReactNode;
  paused?: boolean;
  boxRef?: (el: HTMLElement | null) => void;
  /** How wide a stop's button may be on the top and on the bottom line (lib/circuito.ts fitOf). */
  widths?: { top: number; bottom: number };
  /** A short box (lib/circuito.ts fitOf). */
  compact?: boolean;
}) => {
  const w = words(PANEL);
  const { inner } = geo;
  const midY = (inner.top + inner.bottom) / 2;
  const btn = (s: Stop, bottom: boolean) => {
    const l = label?.(s) ?? {};
    const on = picked === s;
    return (
      <button
        key={s}
        type="button"
        className={cls("pn-lb", bottom && "bot")}
        style={{ left: geo.at[s][0], top: bottom ? inner.bottom + 12 : 0, width: widths ? (bottom ? widths.bottom : widths.top) : undefined }}
        aria-pressed={on}
        onClick={() => onPick?.(s)}
        data-stop={s}
      >
        <b>
          {w.stops[s]}
          {l.count ? <span className={cls("pn-n", l.countTone)}>{l.count}</span> : null}
        </b>
        {l.state}
        {l.line !== undefined && <span className="s">{l.line}</span>}
        {l.extra}
      </button>
    );
  };
  return (
    <section className={cls("pn-cir", paused && "paused", compact && "compact")} aria-label={w.circuit} ref={boxRef} data-circuito>
      <svg className="pn-trk" width={geo.w} height={geo.h} aria-hidden>
        <path className="halo" d={geo.track} />
        <path className="base" d={geo.track} />
        {geo.lanes.map((d, i) => (
          <path key={i} className="ln" d={d} />
        ))}
        {under}
      </svg>
      <Arrow p={[geo.w * 0.5, inner.top]} d="M3.5 1.5 7 5 3.5 8.5" />
      <Arrow p={[geo.w * 0.45, inner.bottom]} d="M6.5 1.5 3 5l3.5 3.5" />
      <Arrow p={[inner.left, midY - 9]} d="M1.5 6.5 5 3l3.5 3.5" />
      {[...TOP, ...BOTTOM.filter((s) => geo.lanes.length === 0 || (s !== "pruebas" && s !== "visto")), "hecho" as Stop].map((s) => (
        <span key={s} className={cls("pn-stp", ring[s], picked === s && "sel")} style={at(geo.at[s])} aria-hidden data-ring={s} />
      ))}
      {geo.lanes.length === 0 && <span className={cls("pn-stp", ring.obra, picked === "obra" && "sel")} style={at(geo.at.obra)} aria-hidden data-ring="obra" />}
      {over}
      <span className="pn-valv" style={{ left: inner.right - 12, top: inner.top + 12 }} aria-hidden>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M4.2 2.5v7M7.8 2.5v7" />
        </svg>
      </span>
      <span className="pn-yo" style={at(geo.tu)} aria-hidden>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <circle cx="8" cy="5.5" r="2.5" />
          <path d="M3 13.5c.6-2.4 2.6-3.5 5-3.5s4.400 1.100 5 3.5" />
        </svg>
      </span>
      {TOP.map((s) => btn(s, false))}
      {mid}
      {BOTTOM.map((s) => btn(s, true))}
      {children}
    </section>
  );
};

/** The circuit's geometry for a measured box. */
export const geoFor = (box: { w: number; h: number }, lanes = 0): Geo => geoOf(box.w, Math.max(box.h, GEO.top + GEO.foot + 180), lanes);
