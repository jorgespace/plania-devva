// PLA-I102-1 (PLA-IDEA46): an idea's Resumen. PLA-I117 (canvas «La idea en una hoja: una cosa a la vez», Main board)
// draws it as its own page, three columns under a slim top bar (ficha.tsx):
//   - left: the idea's name and who writes it, his request with its pictures, «Cómo llegó aquí» (each stop and what it
//     left, lib/ficha-hoja.ts) and «De dónde sale» at the foot;
//   - center: the turn as the page's one card (the idea's own bar: Constrúyelo, answers, Restaurar, Despertar, same
//     words), what the stage is finding while it works, a question on the idea, and the deck of what was taken for
//     granted (ficha-mesa-baraja.tsx);
//   - right: «La idea en una hoja», each part from the stage that delivers it (or one line saying who writes it now or
//     when it comes), with Research's paths under the proposal.
// Asking Research opens from a link under the sheet. No tabs. Data: lib/ficha-mesa.ts.
import { Enlazado } from "./ficha-texto";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { words } from "@/lib/i18n";
import { FICHA_MESA_WORDS } from "@/lib/ficha-mesa-words";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { FICHA_HOJA_WORDS } from "@/lib/ficha-hoja-words";
import { mesaOf, type Mesa, type OptionChip, type SheetPart } from "@/lib/ficha-mesa";
import { pathOf } from "@/lib/ficha-hoja";
import { FICHA_FUENTES_WORDS } from "@/lib/ficha-fuentes-words";
import { sourcesOf } from "@/lib/ficha-fuentes";
import type { FichaPageProps } from "./ficha-page";
import { hideBroken } from "./ficha-page";
// PLA-I117-5: No cuadra and Supuestos are one deck under the turn now.
import { Baraja } from "./ficha-mesa-baraja";
import { EnMesa } from "./ficha-mesa-contexto";
import { Cites, FuentesCol } from "./ficha-mesa-fuentes";
import { Investigar } from "./ficha-mesa-investigar";
import { Llegando } from "./ficha-mesa-llegando";

const say = () => words(FICHA_MESA_WORDS);

const Part = ({ part, go, props, after = null }: { part: SheetPart; go: FichaPageProps["go"]; props: FichaPageProps; after?: ReactNode }) => {
  const t = say();
  const stopName = words(FICHA_RIEL_WORDS).stops[part.stop];
  const body: ReactNode[] = [];
  if (part.text) body.push(<p key="t" className="fm-txt">{part.lead && <b className="fm-lead">{part.lead} </b>}<Enlazado text={part.text} /></p>);
  if (part.inout)
    body.push(
      <div key="io" className="fm-io">
        {part.inout.goes.length > 0 && (
          <div className="fm-io-col">
            <span className="fi-mono fm-io-t in">{t.goesIn}</span>
            <ul>{part.inout.goes.map((g, i) => <li key={i}><Enlazado text={g} /></li>)}</ul>
            {part.inout.more > 0 && (
              <button type="button" className="fm-see fm-more" onClick={() => go(part.stop)} data-control="mesa-ver-mas-pasos">
                {t.andMore(part.inout.more, stopName)} ›
              </button>
            )}
          </div>
        )}
        {part.inout.out && (
          <div className="fm-io-col">
            <span className="fi-mono fm-io-t out">{t.staysOut}</span>
            <p className="fm-txt"><Enlazado text={part.inout.out} /></p>
          </div>
        )}
      </div>,
    );
  if (part.frames?.length)
    body.push(
      <div key="f" className="fm-frames">
        {part.frames.map((f) => (
          <button key={f.id} type="button" className="fm-frame" title={f.name} onClick={() => go("diseno")} data-control="mesa-marco">
            <img src={f.url} alt={f.name} loading="lazy" onError={hideBroken} />
          </button>
        ))}
        {(part.framesMore ?? 0) > 0 && (
          <button type="button" className="fm-see fm-more" onClick={() => go("diseno")} data-control="mesa-ver-mas-marcos">
            {t.andMore(part.framesMore!, stopName)} ›
          </button>
        )}
      </div>,
    );
  if (part.chips && part.chips.length > 1 && part.text)
    body.push(
      <div key="c" className="fm-chips" aria-hidden>
        {part.chips.map((c) => (
          <span key={c.n} className={`fm-chip${c.followed ? " followed" : c.rec ? " rec" : ""}`} title={c.title}>
            {c.letter}
          </span>
        ))}
      </div>,
    );
  return (
    <section className={`fm-part${part.wait ? " waits" : ""}`} data-parte={part.key}>
      <h4 className="fi-mono fm-cap">
        <span className="fm-cap-t">
          {part.label}
          <Cites props={props} part={part.key} />
        </span>
        {!part.wait && (
          <button type="button" className="fm-see" onClick={() => go(part.stop)} data-control={`mesa-ver-${part.key}`}>
            {t.readStop(stopName)}
          </button>
        )}
      </h4>
      {part.wait ? <p className="fm-wait" data-espera>{part.wait}</p> : body}
      {after}
    </section>
  );
};

const Opciones = ({ m, props }: { m: Mesa; props: FichaPageProps }) => {
  const t = say();
  const { acts, p, d } = props;
  const [sure, setSure] = useState<number | null>(null);
  const busy = acts.busy === `pedido-${d.key}:respuesta`;
  const asked = d.stops.find((s) => s.stop === "investigacion")?.answer;
  const pickedNow = asked?.verdict === "opcion" ? m.options.find((o) => o.n === asked.option) : null;
  if (!m.options.length) return <p className="fm-wait">{t.optionsNone}</p>;
  const row = (o: OptionChip) => (
    <li key={o.n} className={`fm-opt${o.followed ? " followed" : o.rec ? " rec" : ""}`} data-opcion={o.n}>
      <span className="fm-opt-l">{o.letter}</span>
      <div className="fm-opt-b">
        <div className="fm-opt-t">
          <b className="fm-opt-name">{o.title}</b>
          {o.followed && <span className="fi-chip ok">{t.followed}</span>}
          {o.rec && !o.followed && <span className="fi-chip live">{t.recommended}</span>}
        </div>
        {o.text && <p className="fm-opt-x"><Enlazado text={o.text} /></p>}
        {m.canPick && !o.followed && (sure === o.n ? (
          <div className="fm-sure" role="group" aria-label={t.pickSure(o.letter)}>
            <span>{t.pickSure(o.letter)}</span>
            <button type="button" className="fi-btn primary" disabled={busy} onClick={() => { setSure(null); acts.respuesta(p.slug, d.key, { stop: "investigacion", verdict: "opcion", option: o.n }); }} data-control="mesa-opcion-si">
              {t.pickYes}
            </button>
            <button type="button" className="fi-btn" onClick={() => setSure(null)} data-control="mesa-opcion-no">
              {t.pickNo}
            </button>
          </div>
        ) : (
          <button type="button" className="fi-btn fm-pick" disabled={busy} onClick={() => setSure(o.n)} data-control="mesa-opcion">
            {t.pick}
          </button>
        ))}
      </div>
    </li>
  );
  return (
    <>
      <p className="fm-lead-line">{pickedNow ? t.picked(pickedNow.letter) : t.optionsLead}</p>
      <ul className="fm-opts">{m.options.map(row)}</ul>
    </>
  );
};

/** PLA-I117-6: asking Research (the old Investigar, whole), opened from «Preguntar a Research» under the sheet, in the
 *  center column. The owner asked for no bar at the bottom of the window. */
const Preguntas = ({ props, onClose }: { props: FichaPageProps; onClose: () => void }) => {
  const t = say();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("textarea, .fh-x")?.focus();
  }, []);
  return (
    <section ref={box} className="fh-glass fh-panel" id={`fh-ask-${props.d.key}`} aria-label={t.askTitle} data-preguntar>
      <div className="fh-eye">
        <span className="fi-mono">{t.askTitle}</span>
        <button type="button" className="fh-x" onClick={onClose} aria-label={t.askClose} data-control="mesa-preguntar-cerrar">
          ✕
        </button>
      </div>
      <Investigar props={props} />
    </section>
  );
};

/** PLA-I117-6: «De dónde sale» at the foot of the left column, with its count; open, the groups and «+ Agregar». */
const Fuentes = ({ props }: { props: FichaPageProps }) => {
  const f = words(FICHA_FUENTES_WORDS);
  const { d } = props;
  if (d.sources === undefined) return null;
  const n = sourcesOf(d).length;
  return (
    <details className="fh-fuentes" data-fuentes>
      <summary className="fh-fuentes-s" data-control="mesa-fuentes">
        <span className="fh-fuentes-t">
          {f.title} <span className="fi-mono">{f.count(n)}</span>
        </span>
        <span className="fh-fuentes-sub">{n ? sourcesOf(d).slice(0, 3).map((x) => x.line).join(", ") : f.none}</span>
      </summary>
      <FuentesCol props={props} />
    </details>
  );
};

/** «Cómo llegó aquí»: each stop of the idea with what it left; a touch opens the stop's page. */
const Camino = ({ props }: { props: FichaPageProps }) => {
  const h = words(FICHA_HOJA_WORDS);
  const { d, riel, go, page } = props;
  const rows = pathOf(d, riel);
  return (
    <nav className="fh-path" aria-label={h.path}>
      <span className="fi-mono fh-cap">{h.path}</span>
      <ol>
        {rows.map((r, i) => (
          <li key={r.id} className={`fh-stop ${r.icon}${i === rows.length - 1 ? " last" : ""}${page === r.id ? " on" : ""}`} data-camino={r.id}>
            <button type="button" className="fh-stop-b" onClick={() => go(r.id)} title={h.open(r.name)} aria-current={page === r.id ? "page" : undefined} data-control={`camino-${r.id}`}>
              <i className="fh-dot" aria-hidden />
              <span className="fh-stop-t">
                <span className="fh-stop-n">
                  {r.name}
                  {r.time && <time className="fh-stop-time"> {r.time}</time>}
                </span>
                {r.line && <span className="fh-stop-l">{r.line}</span>}
              </span>
              <span className="fh-stop-go" aria-hidden>
                ›
              </span>
            </button>
          </li>
        ))}
      </ol>
      {riel.idea && (
        <div className="fh-ahead" data-ahead>
          <span className="fh-ahead-t">{h.ahead}</span>
          <span className="fh-ahead-l">{h.aheadLine}</span>
        </div>
      )}
    </nav>
  );
};

/** PLA-I117-4: the left column every page of an idea keeps (canvas Main board): the idea's name, his request,
 *  «Cómo llegó aquí» with the open page marked, «De dónde sale». Off the Resumen, a link goes back to it. */
export const HojaLeft = ({ props, title }: { props: FichaPageProps; title: string }) => {
  const { go, page } = props;
  const t = say();
  const h = words(FICHA_HOJA_WORDS);
  const m = mesaOf(props.d);
  return (
    <aside className="fh-left">
      <div className="fh-id">
        {page !== "resumen" && (
          <button type="button" className="fh-link fh-back" onClick={() => go("resumen")} data-control="hoja-resumen">
            ‹ {h.back}
          </button>
        )}
        <h1 className="fh-title">{title}</h1>
        <span className="fh-by">{m.byline}</span>
      </div>
      <section className={`fh-src${page === "buzon" ? " on" : ""}`} aria-label={m.quote.from}>
        <span className="fi-mono fh-cap">{m.quote.from}</span>
        <blockquote className="fh-quote">
          <Enlazado text={t.quoted(m.quote.text)} />
        </blockquote>
        {m.quote.pictures.length > 0 && (
          <div className="fh-pics">
            {m.quote.pictures.slice(0, 4).map((x) => (
              <a key={x.id} href={x.url} target="_blank" rel="noreferrer" className="fh-pic" data-control="mesa-imagen">
                <img src={x.url} alt="" loading="lazy" onError={hideBroken} />
              </a>
            ))}
          </div>
        )}
        <div className="fh-src-foot">
          {m.quote.images > 0 && <span className="fi-mono fh-n">{t.pictures(m.quote.images)}</span>}
          <button type="button" className="fh-link" onClick={() => go("buzon")} aria-current={page === "buzon" ? "page" : undefined} data-control="mesa-ver-pedido">
            {t.readAsked}
          </button>
        </div>
      </section>
      <Camino props={props} />
      <Fuentes props={props} />
    </aside>
  );
};

/** The Resumen's center and right columns, and the bar to ask Research (the left column is HojaLeft's). */
export const MesaPage = (props: FichaPageProps & { bar: ReactNode; aqui?: ReactNode }) => {
  const { d, go, bar, aqui = null } = props;
  const t = say();
  const m = mesaOf(d);
  const [paths, setPaths] = useState(false);
  const [asking, setAsking] = useState(false);
  const stopName = words(FICHA_RIEL_WORDS).stops[d.stop];
  return (
    <>
      {/* PLA-I117-4: the turn is the page's one card (the old «Ahora» bar, same words and buttons), with the stop it is
          at on its right; under it what the stage is finding while it works, a question on the idea, and the deck. */}
      <main className="fh-center">
        <div className="fh-turn" aria-label={t.turn} data-parada-actual={d.stop}>
          <span className="fi-mono fh-turn-stop">{stopName}</span>
          <EnMesa.Provider value>{bar}</EnMesa.Provider>
          {/* EnCurso board: what the stage is finding sits inside the turn's card, under its line. */}
          <Llegando props={props} />
        </div>
        {aqui}
        <Baraja props={props} />
        {asking && <Preguntas props={props} onClose={() => setAsking(false)} />}
      </main>
      <article className="fh-right fm-sheet" aria-label={t.title}>
        {/* PLA-I117-4: a part whose stop was skipped is left out; «Cómo llegó aquí» already says it was not needed. */}
        {m.sheet.filter((x) => x.wait !== t.skipped).map((x) => (
          <Part
            key={x.key}
            part={x}
            go={go}
            props={props}
            after={
              x.key === "proposal" && m.options.length > 1 ? (
                <>
                  <button type="button" className="fm-see fh-paths" aria-expanded={paths} onClick={() => setPaths(!paths)} data-control="mesa-caminos">
                    {paths ? t.pathsHide : `${t.paths} ›`}
                  </button>
                  {paths && (
                    <div className="fh-opciones" data-tool="opciones">
                      <Opciones m={m} props={props} />
                    </div>
                  )}
                </>
              ) : null
            }
          />
        ))}
        <button type="button" className="fm-see fh-asklink" aria-expanded={asking} aria-controls={`fh-ask-${d.key}`} onClick={() => setAsking(!asking)} data-control="mesa-preguntar">
          {asking ? t.askClose : `${t.askTitle} ›`}
        </button>
      </article>
    </>
  );
};
