// PLA-I94-4 (PLA-IDEA44, canvas pass 2): the idea's six stops as pages of the initiative ficha. Buzón (his words, who
// asked, what the PO understood and what came next), Entendido (Problema, Para quién, Por qué ahora and his
// decisions), Investigación (what Research learned, what is unknown, the options with «Se hizo» and «Recomendó»),
// Diseño (the chosen approach, what goes in and what does not, Artist's frames opening large, «Cambió en el camino»),
// Plan (the steps with «Listo cuando» and «Para probarlo», risks, size and migration) and Lista (his yes, the steps
// and his decisions). Data: lib/ficha-paradas.ts.
// PLA-I106-3: every text reads whole. No clamp, no tooltip standing in for the text, no card with its own scroll: a
// page that does not fit grows, and the ficha's one scroll moves it.
import { Enlazado } from "./ficha-texto";
import { useState } from "react";
import type { PedidoStop } from "@/lib/api";
import { seatName } from "@/lib/corriente";
import { approachOf, buzonView, changedLine, changedOnTheWay, decisionView, designScope, entendidoCells, listaView, planView, researchView, stopEye, stopOf } from "@/lib/ficha-paradas";
import type { FichaPageProps } from "./ficha-page";
import { Empty, docLink, say } from "./ficha-paradas-parts";
import { DisenoRevision } from "./ficha-diseno";
import { words } from "@/lib/i18n";
import { DISENO_WORDS } from "@/lib/diseno-words";

/** The head of an idea stop's page, and the one line when the stop has not delivered yet. */
function stopHead(props: FichaPageProps, stop: PedidoStop, title: string, extra?: string | null) {
  return props.head(title, { eye: stopEye(props.d, stop, props.fmt, extra), doc: docLink(props, stop) });
}
const notDelivered = (props: FichaPageProps, stop: PedidoStop, title: string) =>
  stopOf(props.d, stop)?.delivered ? null : (
    <>
      {stopHead(props, stop, title)}
      <Empty>{say().notYet}</Empty>
    </>
  );

// ---- Buzón

export const BuzonPage = (props: FichaPageProps) => {
  const { d, riel } = props;
  const t = say();
  const title = d.pedido ? t.buzonTitle : t.buzonTitleAgent(seatName(d.who));
  const none = notDelivered(props, "buzon", title);
  if (none) return none;
  const v = buzonView(d, riel.construyelo);
  return (
    <>
      {stopHead(props, "buzon", title)}
      <div className="fp-body" data-parada="buzon">
        <section className="fp-card fp-quote">
          <b className={`fp-av${v.owner ? " you" : ""}`} aria-hidden>
            {v.ini}
          </b>
          <div className="fp-quote-t">
            <p className="fp-quote-text"><Enlazado text={t.quote(v.quote)} /></p>
            <div className="fp-chips">
              {v.chips.map((c) => (
                <span key={c.text} className={`fi-chip${c.tone === "done" ? " done" : ""}`}>
                  {c.tone === "done" && <i className="fi-dt" aria-hidden />}
                  {c.text}
                </span>
              ))}
            </div>
          </div>
        </section>
        {(v.understood || v.after) && (
          <div className="fp-two">
            {v.understood && (
              <section className="fp-card">
                <h4 className="fi-mono fp-cap">{t.understood}</h4>
                <p className="fp-txt"><Enlazado text={v.understood} /></p>
              </section>
            )}
            {v.after && (
              <section className="fp-card">
                <h4 className="fi-mono fp-cap">{t.afterwards}</h4>
                <p className="fp-txt"><Enlazado text={v.after} /></p>
              </section>
            )}
          </div>
        )}
      </div>
    </>
  );
};

// ---- Entendido

const Check = () => (
  <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2.5 6.2 5 8.6l4.5-5" />
  </svg>
);

/** PLA-I106-3: his decisions, read (the initiative is built with them). Each one: the question, the answer in force
 *  whole, who chose it, and behind a disclosure the PO's why and the options left out. */
const Decisions = ({ d }: { d: FichaPageProps["d"] }) => {
  const t = say();
  const list = (d.decisions ?? []).map(decisionView);
  if (!list.length) return null;
  return (
    <section className="fp-decs" data-decisiones={list.length} data-modo="read" aria-label={t.decisionsN(list.length)}>
      <div className="fp-decs-h">
        <h4 className="fp-h">{t.decisionsN(list.length)}</h4>
        <span className="fp-muted">{t.decisionsRead}</span>
      </div>
      <div className="fp-decs-list">
        {list.map((q) => (
          <div key={q.n} className="fp-card fp-dec" data-decision={q.n} data-eligio={q.by}>
            <h5 className="fp-dec-q"><Enlazado text={q.question} /></h5>
            <div className="fp-ans">
              <i className="fp-ans-ic" aria-hidden>
                <Check />
              </i>
              <span className="fp-ans-t"><Enlazado text={q.answer} /></span>
              <span className={`fp-tag${q.by === "you" ? " you" : ""}`}>{q.tag}</span>
            </div>
            {q.more && (
              <details className="fp-more" data-control="ficha-decision-mas">
                <summary className="fp-more-s">{q.more}</summary>
                <div className="fp-more-b">
                  {q.why && (
                    <div>
                      <span className="fi-mono fp-cap">{t.whyPO}</span>
                      <p className="fp-why"><Enlazado text={q.why} /></p>
                    </div>
                  )}
                  {q.others.length > 0 && (
                    <div>
                      <span className="fi-mono fp-cap">{t.othersN(q.others.length)}</span>
                      <ul className="fp-others">
                        {q.others.map((o) => (
                          <li key={o.text} className="fp-other">
                            <span>
                              <Enlazado text={o.text} />
                              {o.rec && q.by === "you" && <span className="fp-other-rec"> · {t.poRecommended}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};

export const EntendidoPage = (props: FichaPageProps) => {
  const { d } = props;
  const t = say();
  const none = notDelivered(props, "entendido", t.entendidoTitle);
  if (none) return none;
  const cells = entendidoCells(d);
  const quote = cells.length ? null : buzonView(d, null).understood;
  const nDec = d.decisions?.length ?? 0;
  const left = cells.length > 0 || !!quote;
  return (
    <>
      {stopHead(props, "entendido", t.entendidoTitle)}
      <div className={`fp-body${left && nDec ? " fp-ent" : ""}`} data-parada="entendido">
        {cells.length > 0 && (
          <div className="fp-card fp-cells">
            {cells.map((c) => (
              <section key={c.key} className="fp-cell" data-cell={c.key}>
                <h4 className="fi-mono fp-cap">{c.label}</h4>
                <p className="fp-txt"><Enlazado text={c.text} /></p>
              </section>
            ))}
          </div>
        )}
        {quote && (
          <section className="fp-card">
            <p className="fp-txt"><Enlazado text={quote} /></p>
          </section>
        )}
        <Decisions d={d} />
        {!left && !nDec && <Empty>{t.nothing}</Empty>}
      </div>
    </>
  );
};

// ---- Investigación

export const InvestigacionPage = (props: FichaPageProps) => {
  const { d } = props;
  const t = say();
  const v = researchView(d);
  const none = notDelivered(props, "investigacion", v.title);
  if (none) return none;
  const side = v.learned.length > 0 || v.unknown.length > 0;
  return (
    <>
      {stopHead(props, "investigacion", v.title)}
      <div className="fp-body" data-parada="investigacion">
        {v.empty ? (
          <Empty>{t.noResearch}</Empty>
        ) : (
          <div className={`fp-res${side && v.options.length ? "" : " one"}`}>
            {side && (
              <section className="fp-card fp-learn">
                {v.learned.length > 0 && (
                  <div className="fp-learn-g">
                    <h4 className="fp-h">{t.learned}</h4>
                    <ul className="fp-dots">
                      {v.learned.map((x) => (
                        <li key={x} className="fp-dot">
                          <Enlazado text={x} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {v.unknown.length > 0 && (
                  <div className="fp-learn-g">
                    <h4 className="fp-h">{t.unknown}</h4>
                    <ul className="fp-dots grey">
                      {v.unknown.map((x) => (
                        <li key={x} className="fp-dot">
                          <Enlazado text={x} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}
            {v.options.length > 0 && (
              <div className="fp-opts">
                {v.options.map((o) => (
                  <section key={o.n} className={`fp-card fp-opt${o.tone ? ` ${o.tone}` : ""}`} data-option={o.n} data-tags={o.tags.map((x) => x.label).join(",") || undefined}>
                    <div className="fp-opt-h">
                      <span className="fi-mono fi-num">{t.option(o.n)}</span>
                      {o.tags.map((x) => (
                        <span key={x.label} className={`fi-chip ${x.tone}`}>
                          {x.label}
                        </span>
                      ))}
                    </div>
                    <h5 className="fp-opt-t">{o.title}</h5>
                    {o.text && <p className="fp-txt"><Enlazado text={o.text} /></p>}
                  </section>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};

// ---- Diseño

export const DisenoPage = (props: FichaPageProps) => {
  const { d } = props;
  const t = say();
  const dw = words(DISENO_WORDS);
  const [details, setDetails] = useState(false);
  const n = d.frames.length;
  const title = n ? t.disenoTitle(n) : t.disenoNoFrames;
  const none = notDelivered(props, "diseno", title);
  if (none) return none;
  const approach = approachOf(d);
  const io = designScope(d);
  const changed = changedOnTheWay(d);
  return (
    <>
      {stopHead(props, "diseno", title)}
      <div className="fp-body" data-parada="diseno">
        {/* PLA-I119-3: the approach is one line; what the design takes on and leaves out opens under «Detalles». */}
        {approach && (
          <div className="dz-approach">
            <p className="dz-approach-t">
              <Enlazado text={approach} />
            </p>
            {(io.scope.length > 0 || io.out.length > 0) && (
              <button type="button" className="dz-link" aria-expanded={details} onClick={() => setDetails(!details)} data-control="diseno-detalles">
                {details ? dw.hideDetails : dw.details}
              </button>
            )}
          </div>
        )}
        {details && (io.scope.length > 0 || io.out.length > 0) && (
          <div className="fp-io" data-alcance>
            {io.scope.length > 0 && (
              <section className="fp-card" data-entra={io.scope.length}>
                <h4 className="fi-mono fp-cap">{t.scopeIn}</h4>
                <ul className="fp-io-l">
                  {io.scope.map((x) => (
                    <li key={x} className="fp-io-i">
                      <Enlazado text={x} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {io.out.length > 0 && (
              <section className="fp-card" data-no-entra={io.out.length}>
                <h4 className="fi-mono fp-cap">{t.scopeOut}</h4>
                <ul className="fp-io-l out">
                  {io.out.map((x) => (
                    <li key={x} className="fp-io-i">
                      <Enlazado text={x} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        {n > 0 ? <DisenoRevision {...props} /> : <Empty>{t.noFrames}</Empty>}
        {changed && (
          <p className="fp-changed" data-cambio={changed.kind}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="fp-changed-ic">
              <path d="M2 4h8l-2-2M12 10H4l2 2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>
              {t.changed} {changedLine(changed)}
            </span>
          </p>
        )}
      </div>
    </>
  );
};

// ---- Plan

export const PlanPage = (props: FichaPageProps) => {
  const { d, go } = props;
  const t = say();
  const v = planView(d);
  const none = notDelivered(props, "plan", v.title);
  if (none) return none;
  const version = stopOf(d, "plan")?.doc?.version ?? null;
  return (
    <>
      {stopHead(props, "plan", v.title, version && version > 1 ? t.version(version) : null)}
      <div className="fp-body" data-parada="plan">
        {!v.steps.length && !v.risks.length ? (
          <Empty>{t.noPlan}</Empty>
        ) : (
          <div className="fp-plan">
            <ol className="fp-steps" data-pasos={v.steps.length}>
              {v.steps.map((s) => (
                <li key={s.n} className="fp-card fp-step" data-plan-paso={s.n}>
                  <b className="fp-num fi-num" aria-hidden>
                    {s.n}
                  </b>
                  <div className="fp-step-t">
                    <div className="fp-step-h">
                      <h4 className="fp-step-title">{s.title}</h4>
                      {s.cambio && (
                        <span className={`fp-cambio ${s.cambio.kind}`} title={s.cambio.tip} data-cambio={s.cambio.kind}>
                          {s.cambio.label}
                        </span>
                      )}
                      {s.chip && <span className={`fi-chip ${s.chip.tone}`}>{s.chip.text}</span>}
                    </div>
                    {s.done && (
                      <div className="fp-step-done">
                        <span className="fi-mono fp-cap">{t.doneWhen}</span>
                        <p className="fp-txt"><Enlazado text={s.done} /></p>
                      </div>
                    )}
                    {s.try && (
                      <div className="fp-step-try">
                        <span className="fi-mono fp-cap">{t.tryIt}</span>
                        <p className="fp-txt"><Enlazado text={s.try} /></p>
                      </div>
                    )}
                    {s.cambio?.prueba && (
                      <div className="fp-step-try" data-prueba>
                        <span className="fi-mono fp-cap">{t.pruebaCap}</span>
                        <p className="fp-txt"><Enlazado text={s.cambio.prueba} /></p>
                      </div>
                    )}
                    {s.key && (
                      <button type="button" className="fp-go" onClick={() => go(`paso:${s.key}`)} data-control="ficha-plan-paso" data-step={s.key}>
                        {t.seeStep(s.n)} ›
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <section className="fp-card fp-risks">
              <h4 className="fp-h">{t.risks}</h4>
              {v.risks.length ? (
                <ul className="fp-dots red">
                  {v.risks.map((x) => (
                    <li key={x} className="fp-dot">
                      <Enlazado text={x} />
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="fp-muted">{t.noRisks}</span>
              )}
              <i className="fp-rule" aria-hidden />
              <div className="fp-kv">
                <span className="fp-kv-k">{t.size}</span>
                <b className="fp-kv-v">{v.size}</b>
              </div>
              <div className="fp-kv" data-migra={v.migrates || undefined}>
                <span className="fp-kv-k">{t.migration}</span>
                <b className="fp-kv-v">{v.migration}</b>
              </div>
            </section>
          </div>
        )}
      </div>
    </>
  );
};

// ---- Lista

export const ListaPage = (props: FichaPageProps) => {
  const { d, riel } = props;
  const t = say();
  const v = listaView(d, riel);
  const yes = riel.camino.find((c) => c.id === "lista");
  return (
    <>
      {props.head(v.title, { eye: [yes?.name ?? null, riel.construyelo ? t.yesEye : null, riel.construyelo].filter(Boolean).join(" · ") || null })}
      <div className="fp-body" data-parada="lista">
        <section className="fp-card fp-yes">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden className="fp-yes-ic">
            <circle cx="17" cy="17" r="16" className="fp-yes-bg" />
            <path d="M10 17.5 15 22.5 24.5 12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="fp-yes-t">
            <div className="fp-yes-title">{v.yes}</div>
            {(v.line || v.took) && <p className="fp-txt"><Enlazado text={[v.line, v.took].filter(Boolean).join(" ")} /></p>}
          </div>
        </section>
        {/* PLA-I106-3: what he said yes to, by name: the steps and his decisions with their answers. */}
        {(v.steps.rows.length > 0 || v.decisions.rows.length > 0) && (
          <div className="fp-stats">
            {v.steps.rows.length > 0 && (
              <section className="fp-card fp-stat" data-lista="pasos">
                <h4 className="fi-mono fp-cap">{v.steps.cap}</h4>
                <ol className="fp-list num">
                  {v.steps.rows.map((x, i) => (
                    <li key={i} className="fp-list-i">
                      <span><Enlazado text={x} /></span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {v.decisions.rows.length > 0 && (
              <section className="fp-card fp-stat" data-lista="decisiones">
                <h4 className="fi-mono fp-cap">{v.decisions.cap}</h4>
                <ul className="fp-list">
                  {v.decisions.rows.map((x) => (
                    <li key={x.question} className="fp-list-i">
                      <span>
                        <span className="fp-list-q"><Enlazado text={x.question} /></span>
                        <Enlazado text={x.answer} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </>
  );
};
