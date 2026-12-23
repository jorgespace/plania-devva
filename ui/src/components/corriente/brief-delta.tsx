// PLA-I63-2: the delta (PLA-IDEA26, sketch 2). One stream per project, drawn as an SVG curve into «Tú»; its lights are
// buttons (44px tall): a spark is a new idea, a violet light with its key is what follows, an amber rhombus with its
// verb is what waits on the owner, and a blocker is a dam that cuts the stream (dotted after it). What is settled leaves by
// the green river of Resuelto, whose lights can be picked too. Particles run along each stream and stop at a dam; the
// picked light pulses to Tú. Only transform and offset-path move; nothing moves with prefers-reduced-motion.
import { useEffect, useRef, useState } from "react";
import { CrossMark } from "@/components/plania-mark";
import { CROSS } from "@/lib/brief";
import type { Delta, Geo, Light } from "@/lib/brief-delta";
import { words } from "@/lib/i18n";
import { BRIEF_DELTA_WORDS } from "@/lib/brief-delta-words";
import { Logo } from "./parts";
import { CnIcon } from "./cn-icons";

/** The main area's size, measured (1440 × 650 until it is). */
export function useStage(): [React.RefObject<HTMLDivElement | null>, { w: number; h: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1440, h: 650 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      if (r.width > 0 && r.height > 0) setSize((s) => (Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: Math.round(r.width), h: Math.round(r.height) }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function LightButton({ l, sel, settled, onPick, arrive, flow, at }: { l: Light; sel: boolean; settled?: boolean; onPick: (id: string) => void; arrive?: boolean; flow?: boolean; at?: { x: number; y: number } }) {
  const w = words(BRIEF_DELTA_WORDS);
  const label = `${settled ? w.settled : w.kind[l.kind]}: ${l.title}`;
  // Where the marker's centre sits: the button starts this far to its left (its padding and half the marker).
  const off = settled ? 8 : l.kind === "idea" ? 19 : l.kind === "next" ? 11 : 12;
  const x = at?.x ?? l.x;
  const y = at?.y ?? l.y;
  return (
    <button
      type="button"
      className={`cor-bf-lt${flow ? " flow" : ""}${sel ? " sel" : ""}${settled ? " done" : ""}${arrive ? " arrive" : ""}`}
      style={flow ? undefined : { left: x - off, top: y }}
      aria-label={label}
      title={label}
      aria-pressed={sel}
      onClick={() => onPick(l.id)}
      data-light={l.id}
      data-kind={settled ? "done" : l.kind}
    >
      {settled ? (
        <span className="cor-bf-gone" aria-hidden />
      ) : l.kind === "idea" ? (
        <span className="cor-bf-spark" aria-hidden>
          <CnIcon name="bolt" size={13} />
        </span>
      ) : l.kind === "next" ? (
        <>
          <span className="cor-bf-dot" aria-hidden />
          {l.label === "key" && <span className="cor-bf-key" aria-hidden>{l.key}</span>}
        </>
      ) : (
        <>
          <span className="cor-you" aria-hidden />
          {l.label === "tag" && (
            <span className="cor-bf-tag" aria-hidden>
              <b>{l.verb}</b>
              <span className={l.kind === "block" ? "r" : undefined}>{l.sub}</span>
            </span>
          )}
        </>
      )}
    </button>
  );
}

export type DeltaProps = {
  delta: Delta;
  selected: string | null;
  onPick: (id: string) => void;
  /** Whether the light in hand is open (Tú links to the card). */
  inHand: boolean;
  /** The light that just settled (it drops into the river). */
  arrived?: string | null;
  /** Show "sin brief" under every stream (no brief yet). */
  quiet?: boolean;
  stageRef?: React.Ref<HTMLDivElement>;
};

// The canvas «Compañía redesign» (board Brief): one straight row per project, 124 px tall when there is room (64 at
// the least, then the stage scrolls), its name in a glass chip at the page's edge, the run from 196 px on into a
// collector line that meets «Tú», and Resuelto as a green row under them. The model still places each light along
// its run (lib/brief-delta.ts); here the run is moved right of the name chip and the rows take the board's height.
const EDGE = 40;
const RUN = EDGE + 196;
const BANDS_TOP = 158;
const BANDS_H = 28;
const ROW_MAX = 124;
const ROW_MIN = 64;

export function stageOf(g: Geo, n: number) {
  const cardLeft = g.w - EDGE - (g.w <= 1100 ? 360 : 400);
  const col = Math.max(RUN + 380, cardLeft - 80);
  const top = BANDS_TOP + BANDS_H;
  const room = g.h - top - 72;
  const row = n ? Math.max(ROW_MIN, Math.min(ROW_MAX, Math.floor(room / n))) : ROW_MAX;
  const rowsH = row * n;
  const river = top + rowsH + 28;
  const h = Math.max(g.h, river + 30);
  // The model's runs start at x0; ours start at RUN, with the first light 84 px in as on the board.
  const dx = RUN + 56 - g.x0;
  return { col, top, row, rowsH, river, h, dx, mid: top + rowsH / 2, y: (i: number) => top + i * row + row / 2, scroll: h > g.h };
}

export function BriefDelta({ delta, selected, onPick, inHand, arrived, quiet, stageRef }: DeltaProps) {
  const g = delta.geo;
  const c = delta.counts;
  const st = stageOf(g, delta.streams.length);
  const sel = delta.streams.flatMap((s) => s.lights).find((l) => l.id === selected);
  const selStream = sel ? delta.streams.find((s) => s.lights.includes(sel)) : undefined;
  const selRow = selStream ? delta.streams.indexOf(selStream) : -1;
  const free = c.toca === 0;
  const w = words(BRIEF_DELTA_WORDS);
  const at = (l: Light, i: number) => ({ x: l.x + st.dx, y: st.y(i) });
  const damX = (dam: number) => dam + st.dx - 22;
  const riverX = (k: number) => RUN + 64 + k * 22;
  return (
    <div className={`cor-bf-delta${st.scroll ? " scroll" : ""}`} ref={stageRef} role="group" aria-label={w.label} data-brief="delta">
      <div className="cor-bf-stage" style={{ width: g.w, height: st.h }}>
        <svg className="cor-bf-svg" width={g.w} height={st.h} viewBox={`0 0 ${g.w} ${st.h}`} aria-hidden>
          <defs>
            <linearGradient id="cn-bf-run" gradientUnits="userSpaceOnUse" x1={RUN} y1="0" x2={st.col} y2="0">
              <stop offset="0" stopColor="#a78bfa" stopOpacity=".15" />
              <stop offset="1" stopColor="#8fd0ff" stopOpacity=".55" />
            </linearGradient>
            <linearGradient id="cn-bf-col" gradientUnits="userSpaceOnUse" x1="0" y1={st.top + 8} x2="0" y2={st.top + st.rowsH - 8}>
              <stop offset="0" stopColor="#8fd0ff" stopOpacity="0" />
              <stop offset=".5" stopColor="#8fd0ff" stopOpacity=".6" />
              <stop offset="1" stopColor="#8fd0ff" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="cn-bf-river" gradientUnits="userSpaceOnUse" x1={RUN} y1="0" x2={st.col} y2="0">
              <stop offset="0" stopColor="#7fe0a8" stopOpacity=".1" />
              <stop offset="1" stopColor="#7fe0a8" stopOpacity=".6" />
            </linearGradient>
          </defs>
          <g fill="none">
            {delta.streams.map((s, i) => {
              const y = st.y(i);
              return s.dam !== null ? (
                <g key={s.slug} data-stream={s.slug} data-dam="">
                  <path d={`M ${RUN} ${y} L ${damX(s.dam)} ${y}`} stroke="url(#cn-bf-run)" strokeWidth="2" />
                  <path d={`M ${damX(s.dam) + 8} ${y} L ${st.col} ${y}`} stroke="rgba(255,255,255,.2)" strokeWidth="2" strokeDasharray="2 4" strokeLinecap="round" />
                </g>
              ) : (
                <path key={s.slug} data-stream={s.slug} d={`M ${RUN} ${y} L ${st.col} ${y}`} stroke="url(#cn-bf-run)" strokeWidth="2" opacity={s.open ? 1 : 0.55} />
              );
            })}
            {delta.streams.length > 0 && <path d={`M ${st.col} ${st.top + 8} L ${st.col} ${st.top + st.rowsH - 8}`} stroke="url(#cn-bf-col)" strokeWidth="2" data-brief="tu-link" opacity={inHand ? 1 : 0.7} />}
            <path d={`M ${RUN} ${st.river} L ${st.col} ${st.river}`} stroke="url(#cn-bf-river)" strokeWidth="2" />
          </g>
        </svg>

        {/* Particles: up to three per row, stopping at a dam; the picked light runs to Tú. */}
        <div className="cor-bf-pts" aria-hidden>
          {delta.streams.flatMap((s, i) => {
            const y = st.y(i);
            const d = `M ${RUN} ${y} L ${s.dam !== null ? damX(s.dam) - 8 : st.col} ${y}`;
            return Array.from({ length: Math.min(3, s.open) }, (_, k) => (
              <span key={`${s.slug}-${k}`} className="cor-bf-pt" style={{ offsetPath: `path('${d}')`, animationDuration: `${(s.dam !== null ? 4 : 6) + i * 0.7 + k * 1.3}s`, animationDelay: `-${(i * 1.7 + k * 2.3) % 6}s` }} />
            ));
          })}
          {sel && selStream && inHand && !(selStream.dam !== null && sel.x < selStream.dam) && (
            <span key={`hp-${sel.id}`} className="cor-bf-hp" style={{ offsetPath: `path('M ${sel.x + st.dx} ${st.y(selRow)} L ${st.col} ${st.y(selRow)} L ${st.col} ${st.mid}')` }} />
          )}
        </div>

        <p className="cn-bf-bands" style={{ left: RUN, top: BANDS_TOP }}>
          <span className="cor-bf-band">
            {w.bands.ideas}<b>{c.ideas}</b>
          </span>
          <span className="cor-bf-band">
            {w.bands.next}<b>{c.next}</b>
          </span>
          <span className={`cor-bf-band${c.toca ? " a" : ""}`}>
            {w.bands.toca}<b>{c.toca}</b>
          </span>
        </p>

        {delta.streams.map((s, i) => (
          <button
            key={s.slug}
            type="button"
            className={`cor-bf-who${selStream?.slug === s.slug ? " cur" : ""}`}
            style={{ left: EDGE, top: st.y(i) }}
            aria-label={`${s.name}: ${quiet ? w.noBrief : s.sub}`}
            onClick={() => {
              const first = [...s.lights].sort((a, b) => (a.kind === "block" ? -1 : b.kind === "block" ? 1 : a.kind === "toca" ? -1 : b.kind === "toca" ? 1 : 0))[0];
              if (first) onPick(first.id);
            }}
            disabled={!s.lights.length}
            data-who={s.slug}
          >
            {s.slug === CROSS ? <CrossMark className="cor-logo" /> : <Logo slug={s.slug} title={s.name} />}
            <span className="cor-bf-who-t">
              <span className="cor-bf-nm">{s.name}</span>
              <span className={`cor-bf-sub${s.amber && !quiet ? (s.dam !== null ? " r" : " a") : ""}`}>{quiet ? w.noBrief : s.sub}</span>
            </span>
          </button>
        ))}

        {delta.streams.map((s, i) => s.dam !== null && <span key={`dam-${s.slug}`} className="cor-bf-dam" style={{ left: damX(s.dam), top: st.y(i), height: Math.max(40, st.row - 52) }} aria-hidden data-dam={s.slug} />)}

        {delta.streams.flatMap((s, i) => s.lights.map((l) => <LightButton key={l.id} l={l} at={at(l, i)} sel={l.id === selected} onPick={onPick} />))}

        {delta.streams.map(
          (s, i) =>
            s.more && (
              <button key={`more-${s.slug}`} type="button" className="cor-bf-more" style={{ left: s.more.x + st.dx - 6, top: st.y(i) }} onClick={() => onPick(s.more!.first)} aria-label={w.more(s.more.n, s.name)} data-more={s.slug}>
                +{s.more.n}
              </button>
            ),
        )}

        {delta.streams.length > 0 && (
          <>
            <span className={`cor-bf-tu${free ? " free" : ""}`} style={{ left: st.col, top: st.mid }} aria-hidden data-brief="tu" />
            <span className={`cor-bf-gl${free ? " free" : ""}`} style={{ left: st.col, top: st.mid }}>
              {w.bands.you}
            </span>
          </>
        )}

        <span className="cor-bf-band g" style={{ left: EDGE, top: st.river }} data-brief="resuelto">
          {w.bands.settled}<b>
            {c.done} / {c.total}
          </b>
        </span>
        {delta.river.map((l, k) => (
          <LightButton key={l.id} l={l} at={{ x: riverX(k), y: st.river }} sel={l.id === selected} settled onPick={onPick} arrive={l.id === arrived} />
        ))}
        {delta.riverMore > 0 && (
          <span className="cor-bf-band g more" style={{ left: riverX(delta.river.length) + 4, top: st.river }}>
            +{delta.riverMore}
          </span>
        )}
      </div>
    </div>
  );
}

// ---- I63-4: the phone (under 640px). No curves: one list per project with the same lights in a row, the card under
// the stream of the chosen light, and Resuelto as a row at the end. The page scrolls, as the rest of Compañía there.
export function BriefPhone({ delta, selected, onPick, card }: { delta: Delta; selected: string | null; onPick: (id: string) => void; card: React.ReactNode }) {
  const c = delta.counts;
  const inRiver = delta.river.some((l) => l.id === selected);
  const w = words(BRIEF_DELTA_WORDS);
  return (
    <div className="cor-bf-phone" data-brief="delta" role="group" aria-label={w.label}>
      <p className="cor-bf-phone-bands">
        <span>
          {w.bands.ideas}<b>{c.ideas}</b>
        </span>
        <span>
          {w.bands.next}<b>{c.next}</b>
        </span>
        <span className={c.toca ? "a" : undefined}>
          {w.bands.toca}<b>{c.toca}</b>
        </span>
      </p>
      {delta.streams.map((s) => {
        const mine = s.lights.some((l) => l.id === selected);
        return (
          <section key={s.slug} className="cor-bf-pstream" aria-label={`${s.name}: ${s.sub}`} data-stream={s.slug}>
            <div className="cor-bf-phead">
              {s.slug === CROSS ? <CrossMark className="cor-logo" /> : <Logo slug={s.slug} title={s.name} />}
              <span className="cor-bf-who-t">
                <span className="cor-bf-nm">{s.name}</span>
                <span className={`cor-bf-sub${s.amber ? " a" : ""}`}>{s.sub}</span>
              </span>
            </div>
            {s.lights.length > 0 && (
              <div className={`cor-bf-prow${s.dam !== null ? " dam" : ""}`}>
                {s.lights.map((l) => (
                  <LightButton key={l.id} l={l} sel={l.id === selected} onPick={onPick} flow />
                ))}
                {s.more && (
                  <button type="button" className="cor-bf-more flow" onClick={() => onPick(s.more!.first)} aria-label={w.more(s.more.n, s.name)} data-more={s.slug}>
                    +{s.more.n}
                  </button>
                )}
              </div>
            )}
            {mine && <div className="cor-bf-pcard">{card}</div>}
          </section>
        );
      })}
      <section className="cor-bf-pstream river" aria-label={w.river(c.done, c.total)} data-stream="resuelto">
        <p className="cor-bf-band g flow" data-brief="resuelto">
          {w.bands.settled}<b>
            {c.done} / {c.total}
          </b>
          {delta.riverMore > 0 && <span> · +{delta.riverMore}</span>}
        </p>
        {delta.river.length > 0 && (
          <div className="cor-bf-prow">
            {delta.river.map((l) => (
              <LightButton key={l.id} l={l} sel={l.id === selected} settled onPick={onPick} flow />
            ))}
          </div>
        )}
        {(inRiver || !selected) && <div className="cor-bf-pcard">{card}</div>}
      </section>
    </div>
  );
}
