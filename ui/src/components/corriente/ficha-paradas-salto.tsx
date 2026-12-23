// PLA-I111-1 («La ruta a medida»): the page of a stop the idea's route leaves out (board IdeaSinDiseno). Its head says
// who left it out and when; the title is the reason in one line («Sin diseño: no cambia ninguna pantalla»); the card
// under it gives the reason whole and what skipping it meant. Data: lib/ficha-paradas.ts skipView.
import { rutaAction, skipView } from "@/lib/ficha-paradas";
import type { PedidoStop } from "@/lib/api";
import type { FichaPageProps } from "./ficha-page";
import { say } from "./ficha-paradas-parts";

export const SaltoPage = (props: FichaPageProps & { stop: PedidoStop }) => {
  const v = skipView(props.d, props.stop, props.fmt);
  if (!v) return null;
  const t = say();
  return (
    <>
      {props.head(v.title, { eye: v.eye })}
      <div className="fp-body" data-parada={props.stop} data-saltada>
        <section className="fp-card fp-salto">
          <h4 className="fi-mono fp-cap">{t.skipWhyCap}</h4>
          <p className="fp-txt">{v.why ?? t.skipNoWhy}</p>
          {v.line && <p className="fp-txt fp-salto-line">{v.line}</p>}
        </section>
        <RutaBoton {...props} stop={props.stop} />
      </div>
    </>
  );
};

/** PLA-I111-2: «Pedir diseño de todas formas» on a skipped stop, «No hace falta» on a stop the idea has not reached. */
export const RutaBoton = (props: FichaPageProps & { stop: PedidoStop }) => {
  const a = rutaAction(props.d, props.stop);
  if (!a) return null;
  const busy = props.acts.busy === `pedido-${props.d.key}:ruta-${a.stage}`;
  return (
    <section className="fp-card fp-ruta" data-ruta={a.kind}>
      <button type="button" className={`fi-btn${a.kind === "pedir" ? " primary" : ""}`} disabled={busy} onClick={() => props.acts.ruta(props.p.slug, props.d.key, a.stage, a.kind === "pedir")} data-control={`ficha-ruta-${a.kind}-${props.stop}`}>
        {a.label}
      </button>
      <p className="fp-txt fp-salto-line">{a.line}</p>
    </section>
  );
};
