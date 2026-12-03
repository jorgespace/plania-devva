// PLA-I81-3 (PLA-IDEA40): the Panel's card. It opens on «Te toca»: every thing that waits on the owner, the longest
// waiting first, each with its lever (the list's own, components/corriente/palanca.tsx: the same calls, never a new
// write). Picking a stop on the circuit swaps the card to that stop: what it is for, what stands there, and the door
// that holds its detail; a link (and Esc) comes back to «Te toca».
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Circuito, Ficha, RunNow, Stop } from "@/lib/circuito";
import { tabName, type Tab } from "@/lib/corriente";
import type { Cosa } from "@/lib/cosas";
import { words } from "@/lib/i18n";
import { PANEL } from "@/lib/panel-words";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** The door that holds each stop's detail. */
export const STOP_DOOR: Record<Stop, Tab> = {
  buzon: "todo",
  entender: "equipo",
  investigar: "equipo",
  disenar: "equipo",
  planear: "equipo",
  lista: "todo",
  valvula: "todo",
  obra: "maquinas",
  pruebas: "maquinas",
  visto: "todo",
  integracion: "camino",
  publicar: "camino",
  produccion: "camino",
  hecho: "hecho",
};

export type FichaLinks = {
  /** Where a thing opens (its ficha, its step, its delivery), coming back to the Panel. */
  open: (c: Cosa) => string;
  door: (t: Tab) => string;
};

const Thing = ({ f, links, act }: { f: Ficha; links: FichaLinks; act?: ReactNode }) => (
  <li className={cls("pn-tk", f.tono)} data-thing={f.key}>
    <Link to={links.open(f.cosa)} className="pn-tk-tx" title={f.cosa.full ?? f.cosa.title} data-control="panel-abrir">
      <span className={cls("cor-label", f.tono === "toca" && "amber")}>{f.cosa.cap}</span>
      <b>{f.cosa.title}</b>
      <span className="pn-tk-why">{f.cosa.espera}</span>
    </Link>
    {act && <div className="pn-tk-act">{act}</div>}
  </li>
);

/** How many of the owner's things the card lists before it says «y N más» (the Panel may give fewer on a short
 *  screen, lib/circuito.ts fitCard). */
export const TOCA_ROWS = 3;

/** «Ahora mismo»: who works now, what on, since when, and how far the run is. */
export const RunsNow = ({ runs, max, moreTo }: { runs: RunNow[]; max: number; moreTo: string }) => {
  const w = words(PANEL);
  const shown = runs.slice(0, Math.max(0, max));
  return (
    <section className="pn-now" aria-label={w.now(runs.length)} data-ahora={runs.length}>
      <div className="pn-side-head">
        <span className="cor-label" style={{ color: "var(--cor-text)" }}>
          {w.now(runs.length)}
        </span>
        {runs.length > shown.length && (
          <Link className="pn-link pn-tall" to={moreTo} data-control="panel-equipo">
            {w.nowMore(runs.length - shown.length)}
          </Link>
        )}
      </div>
      {runs.length === 0 ? (
        <p className="pn-mu">{w.nowNone}</p>
      ) : (
        <ul className="pn-list">
          {shown.map((r) => (
            <li key={r.agent} className="pn-rn" data-run={r.agent}>
              <span className="pn-st on" aria-hidden />
              <b>{r.seat}</b>
              <span className="cor-ellipsis pn-bd" title={r.what}>
                {r.what}
              </span>
              <span className="t">{w.minutes(r.minutes)}</span>
              {r.progress !== null && <i style={{ width: `${Math.round(r.progress * 100)}%` }} aria-hidden />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export const PanelFicha = ({
  c,
  picked,
  onBack,
  links,
  actOf,
  extra,
  children,
  rows = TOCA_ROWS,
}: {
  c: Circuito;
  /** The stop picked on the circuit (null: «Te toca»). */
  picked: Stop | null;
  onBack: () => void;
  links: FichaLinks;
  /** A thing's lever; `primary` for the one white button of the screen. */
  actOf?: (c: Cosa, primary: boolean) => ReactNode;
  /** What a stop's card adds under its text (its numbers, its state). */
  extra?: (s: Stop) => ReactNode;
  /** What the card shows under «Te toca» (who works now). */
  children?: ReactNode;
  /** How many of the owner's things fit (TOCA_ROWS at most). */
  rows?: number;
}) => {
  const w = words(PANEL);
  // The list's own order: the row that carries the server's move first, then the longest waiting.
  const toca = c.fichas.filter((f) => f.tono === "toca");
  if (picked) {
    const here = c.at[picked];
    const door = STOP_DOOR[picked];
    const hot = here.some((f) => f.tono === "toca");
    const shown = here.slice(0, TOCA_ROWS);
    return (
      <aside className={cls("pn-side", hot && "hot")} aria-label={w.card} data-ficha={picked}>
        <div className="pn-side-head">
          <span className={cls("cor-label", hot && "amber")}>{here.length ? `${w.stops[picked]} · ${here.length}` : w.stops[picked]}</span>
          <button type="button" className="pn-link pn-tall" onClick={onBack} data-control="panel-volver">
            {w.backToToca}
          </button>
        </div>
        <p className="pn-bd">{w.about[picked]}</p>
        {extra?.(picked)}
        {here.length > 0 && (
          <ul className="pn-list">
            {shown.map((f, i) => (
              <Thing key={f.key} f={f} links={links} act={f.cosa.palanca ? actOf?.(f.cosa, i === 0 && f.tono === "toca") : undefined} />
            ))}
          </ul>
        )}
        {here.length === 0 && <p className="pn-mu">{w.nothingHere}</p>}
        <div className="pn-foot">
          {here.length > shown.length && (
            <Link className="pn-link pn-tall" to={links.door("todo")}>
              {w.tocaMore(here.length - shown.length)}
            </Link>
          )}
          <div className="pn-kv">
            <span>{w.detail}</span>
            <Link className="pn-link pn-tall" to={links.door(door)} data-control="panel-puerta">
              {w.seeDoor(tabName(door))}
            </Link>
          </div>
        </div>
      </aside>
    );
  }
  const shown = toca.slice(0, Math.max(1, Math.min(rows, TOCA_ROWS)));
  return (
    <aside className={cls("pn-side", toca.length > 0 && "hot")} aria-label={w.card} data-ficha="toca">
      <div className="pn-side-head">
        <span className={cls("cor-label", toca.length > 0 && "amber")}>{w.toca(toca.length)}</span>
        {toca.length > shown.length && (
          <Link className="pn-link pn-tall" to={links.door("todo")} data-control="panel-mas">
            {w.tocaMore(toca.length - shown.length)}
          </Link>
        )}
      </div>
      {toca.length === 0 ? (
        <p className="pn-mu">{w.tocaNone}</p>
      ) : (
        <ul className="pn-list">
          {shown.map((f, i) => (
            <Thing key={f.key} f={f} links={links} act={actOf?.(f.cosa, i === 0)} />
          ))}
        </ul>
      )}
      {children}
    </aside>
  );
};
