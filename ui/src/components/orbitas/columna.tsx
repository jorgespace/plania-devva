// PLA-I90-3/5 (PLA-IDEA42): what the Panel's drawer shows. «Te toca»: every thing that waits on the owner, one card
// each with its own lever (the list's Palanca, so every button is a call that already exists); and the thing picked on
// the orbits with its steps and its lever. Plain words: no keys, no agent names.
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router";
import type { Cosa } from "@/lib/cosas";
import { tipoName } from "@/lib/cosas";
import type { Orbitas, Punto } from "@/lib/orbitas";
import { ORBITAS } from "@/lib/orbitas-words";
import { words } from "@/lib/i18n";
import { ago } from "@/lib/time";
import { COLOR } from "./glifo";

export type ColumnaLinks = {
  /** Where a thing opens (its ficha), coming back to the Panel. */
  open: (c: Cosa) => string;
  /** The list (Todo). */
  todo: string;
};

/** PLA-I90-5: «Te toca» in the Panel's drawer: every thing that waits on the owner, one card each, its title and what
 *  it waits for in full, its lever under them so no title is cut to make room for the buttons. */
export function TocaLista({
  o,
  now,
  onSelect,
  actOf,
  mandoOf,
  hot = null,
  onHot,
}: {
  o: Orbitas;
  now: number;
  onSelect: (id: string) => void;
  actOf?: (c: Cosa, primary: boolean) => ReactNode;
  mandoOf?: (c: Cosa) => ReactNode;
  hot?: string | null;
  onHot?: (id: string | null) => void;
}) {
  const w = words(ORBITAS);
  if (!o.toca.length) return <p className="ob-card hint">{w.tocaEmpty}</p>;
  return (
    <ol className="ob-tl">
      {o.toca.map((c, i) => {
        const d = drawnOf(o, c);
        return (
          <li key={`${c.key}-${i}`} className={hot && d === hot ? "hot" : undefined} style={{ "--i": i } as CSSProperties} onMouseEnter={() => onHot?.(d)} onMouseLeave={() => onHot?.(null)}>
            <button type="button" className="ob-tt" onClick={() => onSelect(idOf(o, c))} onFocus={() => onHot?.(d)} onBlur={() => onHot?.(null)}>
              <span className="ob-eye dim">
                {tipoName(c.tipo)}
                {c.since ? ` · ${ago(c.since, now)}` : ""}
              </span>
              <b>{c.title}</b>
              <span>{c.espera}</span>
            </button>
            {actOf && <div className="ob-lever">{actOf(c, true)}</div>}
            {mandoOf && <div className="ob-menu">{mandoOf(c)}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** The glyph a thing is drawn as: its own, or the «+N» cluster it is folded into. */
const drawnOf = (o: Orbitas, c: Cosa): string | null => o.puntos.find((p) => p.cosa === c || p.folded?.includes(c))?.id ?? null;
const idOf = (o: Orbitas, c: Cosa): string => [...o.byId.values()].find((p) => p.cosa === c)?.id ?? c.key;

export function Picked({ p, o, now, links, actOf, onSelect }: { p: Punto; o: Orbitas; now: number; links: ColumnaLinks; actOf?: (c: Cosa, primary: boolean) => ReactNode; onSelect: (id: string) => void }) {
  const w = words(ORBITAS);
  const c = p.cosa;
  const color = COLOR[p.estado];
  const chip = { "--c": color } as CSSProperties;
  if (p.folded) {
    return (
      <section className="ob-card pick" aria-labelledby="ob-pick-h">
        <h2 id="ob-pick-h" className="ob-title">{w.clusterTitle(p.ring, p.folded.length)}</h2>
        <ul className="ob-fold">
          {p.folded.map((f) => (
            <li key={f.key}>
              <button type="button" onClick={() => onSelect(idOf(o, f))}>
                <i aria-hidden="true" style={{ "--c": COLOR[o.byId.get(idOf(o, f))?.estado ?? "queued"] } as CSSProperties} />
                <span>{f.title}</span>
                <em>{tipoName(f.tipo)}</em>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  if (!c) return null;
  // The step under way and the one after it; the whole list is in the ficha.
  const nowStep = p.pasos.find((x) => x.s === "now") ?? null;
  const nextStep = p.pasos.find((x) => x.s === "next") ?? null;
  // What waits on the owner or is stopped carries its lever in the card.
  // It is the card's one decision, so its first button is the screen's white one.
  const lever = c.palanca && (p.estado === "stopped" || p.estado === "owner") ? actOf?.(c, true) : null;
  return (
    <section className="ob-card pick" aria-labelledby="ob-pick-h" data-estado={p.estado}>
      <div className="ob-head">
        <p className="ob-state" style={chip}>
          {p.estado === "stopped" ? w.stoppedFor(p.stoppedDays ?? 0) : w.estados[p.estado]}
          <span> · {tipoName(c.tipo)}</span>
        </p>
        <h2 id="ob-pick-h" className="ob-title" title={c.full ?? c.title}>{c.title}</h2>
        <p className="ob-line">{c.espera}</p>
      </div>
      {p.total > 1 && (
        <div className="ob-prog">
          <div className="top">
            <span className="ob-eye">{w.stepsTitle}</span>
            <span className="count">{w.ofSteps(p.done, p.total)}</span>
          </div>
          <div className="segs" aria-hidden="true" style={chip}>
            {p.pasos.map((s, i) => (
              <i key={i} className={s.s} />
            ))}
          </div>
        </div>
      )}
      {p.total > 1 && c.hilo.tramos.length > 0 && (nowStep || nextStep) && (
        <dl className="ob-nx">
          {nowStep && (
            <div className="now" style={chip}>
              <dt>{w.stepNow}</dt>
              <dd>{nowStep.title}</dd>
            </div>
          )}
          {nextStep && (
            <div>
              <dt>{w.stepNext}</dt>
              <dd>{nextStep.title}</dd>
            </div>
          )}
        </dl>
      )}
      {lever && <div className="ob-lever">{lever}</div>}
      <footer>
        {p.movedAt ? <span className="ob-eye">{w.moved(ago(p.movedAt, now))}</span> : <span />}
        <Link to={links.open(c)} className="ob-open">
          {w.open} →
        </Link>
      </footer>
    </section>
  );
}
