// PLA-I94-3: «El recorrido en el tiempo», the initiative's timeline on Resumen (replaces the river, rio.tsx, on the
// initiative ficha). Lanes per role with bars on real times, his decisions as diamonds, ghosts up to «publicado ≈»,
// the «ahora» line, the Turno ribbon with its totals and a Todo / Construcción switch. Every bar and diamond is a
// button: hover or focus shows its tooltip, a click opens its page. The data and the scale are in
// lib/ficha-tiempo.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PageId } from "@/lib/ficha-riel";
import { LANES, barLabel, laneRows, factorText, fitLabels, fitsWrapped, hmOf, labelW, placeOf, scaleOf, screenRows, subOf, ticksOf, timelineOf, totalsLine, type Lbl, type TItem, type Zoom } from "@/lib/ficha-tiempo";
import { FICHA_TIEMPO_WORDS } from "@/lib/ficha-tiempo-words";
import { words } from "@/lib/i18n";
import type { FichaPageProps } from "./ficha-page";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const pc = (x: number) => `${x.toFixed(3)}%`;

export function Tiempo(props: FichaPageProps) {
  const { d, now, timeZone, compact, riel, go } = props;
  const t = words(FICHA_TIEMPO_WORDS);
  const [zoom, setZoom] = useState<Zoom>("todo");
  const [hover, setHover] = useState<string | null>(null);
  const axis = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useIsoLayoutEffect(() => {
    const el = axis.current;
    if (!el) return;
    const on = () => setWidth(el.clientWidth || 1000);
    on();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tl = useMemo(() => timelineOf(d, now), [d, now]);
  const sc = useMemo(() => scaleOf(tl, zoom), [tl, zoom]);
  const hm = (x: number) => hmOf(x, timeZone);
  const n = LANES.length;
  // A page the rail does not have (an initiative that never was an idea has no stops) falls back to the nearest one.
  const open = (id: PageId) => go(riel.order.includes(id) ? id : id.startsWith("paso:") || id === "publicado" ? "construccion" : "resumen");
  const placed = tl.items.map((it) => ({ it, at: placeOf(sc, it) })).filter((x): x is { it: TItem; at: { l: number; w: number } } => x.at !== null);
  // PLA-I94-6: rows by drawn extent, so bars at their minimum width never cover each other.
  const rows = useMemo(() => screenRows(placed, width), [placed, width]);
  // PLA-I106-3: a lane whose bars stack is that many rows tall; the lines over the lanes follow where each lane starts.
  const lr = laneRows(LANES, placed, rows);
  const hovered = placed.find((x) => x.it.id === hover) ?? null;

  // The axis: ticks, the idea part's label, «ahora» and «publicado», placed so none touch.
  const px = (pct: number) => (pct / 100) * width;
  const labels: (Lbl & { text: string; cls: string })[] = [];
  for (const k of ticksOf(sc, width, timeZone)) if (k.x >= 0) labels.push({ id: `k${k.t}`, x: px(k.x), w: labelW(k.label), anchor: "center", prio: 1, text: k.label, cls: "ft-tick" });
  if (sc.split !== null) {
    const text = t.ideaPart(factorText(sc.factor));
    labels.push({ id: "idea", x: px(sc.split / 2), w: labelW(text), anchor: "center", prio: 2, text, cls: "ft-idea-l" });
  }
  const nowText = t.now(hm(now));
  if (tl.open) labels.push({ id: "now", x: px(sc.at(now)), w: labelW(nowText, 10), anchor: "center", prio: 3, text: nowText, cls: "ft-now-l" });
  const endAt = tl.published ?? (tl.open ? tl.eta : null);
  const endText = endAt === null ? "" : tl.published !== null ? t.published(hm(endAt)) : t.eta(hm(endAt));
  if (endAt !== null && endAt >= sc.from) labels.push({ id: "end", x: px(sc.at(endAt)) + 4, w: labelW(endText), anchor: sc.at(endAt) > 80 ? "end" : "center", prio: 3, text: endText, cls: "ft-end-l" });
  const fit = fitLabels(labels, width);

  const ribbon = tl.ribbon.map((p) => ({ p, at: placeOf(sc, { from: p.from, to: p.to, kind: "work" }) })).filter((x): x is { p: (typeof tl.ribbon)[number]; at: { l: number; w: number } } => !!x.at && x.at.w > 0);
  const empty = !tl.items.length;
  const gap = tl.gap ? placeOf(sc, { ...tl.gap, kind: "work" }) : null;
  const tipLane = hovered ? LANES.indexOf(hovered.it.lane) : 0;

  return (
    <section className={`ft${compact ? " ft-compact" : ""}`} aria-labelledby="ft-title" data-zoom={zoom} data-inline-ok onKeyDown={(e) => {
        // Esc with a tooltip showing closes only the tooltip; without one it reaches the ficha (which then closes).
        if (e.key !== "Escape" || hover === null) return;
        e.preventDefault();
        e.stopPropagation();
        setHover(null);
      }}>
      <div className="ft-head">
        <h2 className="ft-title" id="ft-title">
          {t.title}
        </h2>
        <div className="ft-seg" role="group" aria-label={t.zoom}>
          {(["todo", "obra"] as Zoom[]).map((z) => (
            <button key={z} type="button" className={`ft-seg-b${zoom === z ? " ft-on" : ""}`} aria-pressed={zoom === z} onClick={() => (setZoom(z), setHover(null))} data-control={`tiempo-${z}`}>
              {z === "todo" ? t.todo : t.obra}
            </button>
          ))}
        </div>
        <div className="ft-fill" />
        <ul className="ft-legend">
          {(["work", "redo", "wait", "dia", "ghost"] as const).map((k) => (
            <li key={k} className="ft-lg">
              <i className={`ft-sw ft-sw-${k}`} aria-hidden="true" />
              {k === "dia" ? t.legend.decision : t.legend[k]}
            </li>
          ))}
        </ul>
      </div>

      <div className="ft-rib">
        <div className="ft-who ft-mono">{t.turno}</div>
        <div className="ft-rib-track">
          {ribbon.map(({ p, at }) => (
            <i key={`${p.from}-${p.turn}`} className={`ft-rib-p ft-t-${p.turn}`} style={{ left: pc(at.l), width: pc(at.w) }} title={`${t.turnName[p.turn]} · ${hm(p.from)} – ${hm(p.to)}`} data-turn={p.turn} data-ms={p.to - p.from} />
          ))}
        </div>
        <div className="ft-rib-txt" data-control="tiempo-totales">
          {totalsLine(tl.totals)}
        </div>
      </div>

      <div className="ft-lanes" role="group" aria-label={t.lanesLabel}>
        {LANES.map((lane, li) => (
          <div key={lane} className="ft-lane" data-lane={lane} data-rows={lr.rows[li]! > 1 ? lr.rows[li] : undefined}>
            <div className="ft-who">
              <b className={`ft-av ft-av-${lane}`} aria-hidden="true">
                {t.ini[lane]}
              </b>
              {t.lanes[lane]}
            </div>
            <div className="ft-track">
              {placed
                .filter((x) => x.it.lane === lane)
                .map(({ it, at }) => {
                  const sub = subOf(it, timeZone);
                  const common = {
                    type: "button" as const,
                    "aria-label": `${it.title}, ${sub}`,
                    onClick: () => open(it.open),
                    onMouseEnter: () => setHover(it.id),
                    onMouseLeave: () => setHover((h) => (h === it.id ? null : h)),
                    onFocus: () => setHover(it.id),
                    onBlur: () => setHover((h) => (h === it.id ? null : h)),
                    "data-open": it.open,
                    "data-kind": it.kind,
                  };
                  if (it.kind === "mark") return <button key={it.id} {...common} className={`ft-dia${hover === it.id ? " ft-sel" : ""}`} style={{ left: pc(at.l) }} />;
                  const rw = rows.get(it.id) ?? { row: 0, rows: 1 };
                  // PLA-I106-3: the label only when all of it fits the bar; never a cut word.
                  const label = rw.rows === 1 ? barLabel(it.label, px(at.w)) : "";
                  const band = rw.rows > 1 ? { top: `calc(${(rw.row * 100) / rw.rows}% + 1px)`, bottom: "auto", height: `calc(${100 / rw.rows}% - 2px)` } : {};
                  return (
                    <button key={it.id} {...common} className={`ft-bar ft-${lane} ft-k-${it.kind}${hover === it.id ? " ft-sel" : ""}`} style={{ left: pc(at.l), width: pc(at.w), ...band }} data-row={rw.rows > 1 ? `${rw.row}/${rw.rows}` : undefined}>
                      {label || null}
                    </button>
                  );
                })}
            </div>
          </div>
        ))}
        <div className="ft-over">
          {sc.split !== null && <i className="ft-split" style={{ left: pc(sc.split) }} aria-hidden="true" />}
          {endAt !== null && endAt >= sc.from && <i className={`ft-end${tl.published !== null ? " ft-end-done" : ""}`} style={{ left: pc(sc.at(endAt)) }} aria-hidden="true" />}
          {tl.open && (
            <>
              <i className="ft-now" style={{ left: pc(sc.at(now)) }} aria-hidden="true" />
              <i className="ft-now-dot" style={{ left: pc(sc.at(now)) }} aria-hidden="true" />
            </>
          )}
          {empty && <div className="ft-empty">{t.empty}</div>}
          {!empty && gap && gap.w > 0 && (
            <div className="ft-gap" style={{ left: pc(gap.l), width: pc(gap.w), top: pc(lr.tops[n - 2]!) }} title={t.gap} data-gap>
              {fitsWrapped(t.gap, px(gap.w)) ? <span className="ft-gap-t">{t.gap}</span> : <span className="sr-only">{t.gap}</span>}
            </div>
          )}
          {hovered && (
            <div
              className="ft-tip"
              role="tooltip"
              style={{
                left: pc(hovered.at.l),
                ...(tipLane >= n - 3 ? { bottom: pc(100 - lr.tops[tipLane]!) } : { top: pc(lr.tops[tipLane + 1]!) }),
                transform: hovered.at.l > 70 ? "translateX(-100%)" : "translateX(-12%)",
              }}
            >
              <div className="ft-tip-h">
                <i className={`ft-tip-sw ft-${hovered.it.lane} ft-k-${hovered.it.kind}`} />
                <div className="ft-tip-t">{hovered.it.title}</div>
              </div>
              <div className="ft-tip-s">{subOf(hovered.it, timeZone)}</div>
              <div className="ft-tip-o">{t.open}</div>
            </div>
          )}
        </div>
      </div>

      <div className="ft-axis" ref={axis}>
        <span className="sr-only">{[tl.open ? nowText : null, endText || null].filter(Boolean).join(" · ")}</span>
        {fit.map((f) => {
          const l = labels.find((x) => x.id === f.id)!;
          return (
            <div key={f.id} className={`ft-al ${l.cls}`} style={{ left: `${f.left.toFixed(1)}px` }} data-label={f.id} aria-hidden="true">
              {l.text}
            </div>
          );
        })}
      </div>
    </section>
  );
}
