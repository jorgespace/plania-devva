// PLA-I94-4 (PLA-IDEA44, canvas pass 2): the initiative's own two stops as pages of its ficha. Construcción: a card
// per step (its state icon, «Listo cuando» from the plan, where its time went and its PR; a click opens the step) and
// the whole build's «Dónde se fue el tiempo». Publicado: what is left to go out, step by step, the deploy, when it
// went out and the due date. Data: lib/ficha-paradas.ts; the icons are the rail's (ficha-riel.tsx).
// PLA-I106-3: titles and «Listo cuando» whole on every card; a step nobody started says «Sin empezar».
import { Enlazado } from "./ficha-texto";
import { LOCALE } from "@/lib/locale";
import { obraView, pubView, type PubRow } from "@/lib/ficha-paradas";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { words } from "@/lib/i18n";
import type { RielIcon } from "@/lib/ficha-riel";
import type { CronoBar } from "@/lib/cronometro";
import type { FichaPageProps } from "./ficha-page";
import { Icon } from "./ficha-riel";
import { Empty, say } from "./ficha-paradas-parts";
import { DeployBar, DeployLog } from "./deploy-card";

const Ic = ({ icon }: { icon: RielIcon }) => (
  <span className="fp-ic-box">
    <Icon icon={icon} />
  </span>
);
const Bar = ({ bars, big = false }: { bars: CronoBar[]; big?: boolean }) => (
  <span className={`fp-bar${big ? " big" : ""}`} aria-hidden>
    {bars.map((b) => (
      <i key={b.tramo} className={`fp-t ${b.tramo}`} style={{ width: `${b.pct}%` }} />
    ))}
  </span>
);

export const ObraPage = (props: FichaPageProps) => {
  const { d, go, head } = props;
  const t = say();
  const v = obraView(d);
  return (
    <>
      {head(v.title, { eye: v.eye, chip: v.chip })}
      <div className="fp-body" data-parada="construccion">
        {v.cards.length ? (
          // PLA-I106-3: one kind of card whatever the number of steps: as many columns as fit (280px or wider), the
          // title, «Listo cuando» whole and its state; the page grows instead of the cards shrinking.
          <div className="fp-obra" data-pasos={v.cards.length}>
            {v.cards.map((c) => (
              <button key={c.key} type="button" className={`fp-card fp-sc ${c.icon}`} onClick={() => go(`paso:${c.key}`)} aria-label={t.openStep(c.n, c.title)} data-control="ficha-paso-tarjeta" data-step={c.key} data-icon={c.icon}>
                <span className="fp-sc-h">
                  <Ic icon={c.icon} />
                  <span className="fi-mono fi-num fp-sc-n">{t.stepN(c.n)}</span>
                  <span className="fp-grow" />
                  <span className={`fi-chip ${c.chip.tone}`}>{c.chip.text}</span>
                </span>
                <span className="fp-sc-t">{c.title}</span>
                {c.done && (
                  <span className="fp-sc-done">
                    <span className="fi-mono fp-cap">{t.doneWhen}</span>
                    <span className="fp-txt"><Enlazado text={c.done} /></span>
                  </span>
                )}
                <span className="fp-sc-f">
                  {c.started && <Bar bars={c.bars} />}
                  <span className="fp-sc-m fi-num">
                    <span data-tiempo={c.started ? "" : "sin-empezar"}>{c.time}</span>
                    <span>{c.pr}</span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <Empty>{t.noSteps}</Empty>
        )}
        {v.total.length > 0 && (
          <section className="fp-card fp-where" aria-label={`${t.whereTime}: ${v.legend}`}>
            <span className="fi-mono fp-where-h">{t.whereTime}</span>
            <Bar bars={v.total} big />
            <span className="fp-where-l fi-num">{v.legend}</span>
          </section>
        )}
      </div>
    </>
  );
};

/** PLA-I106-3: the steps toward production as one card of rows: the whole title and, on the right, its state as a
 *  pill (amber when it waits for him). Every step is listed: the page scrolls, so nothing folds into «+N más». */
const Rows = ({ rows, go }: { rows: PubRow[]; go: FichaPageProps["go"] }) => (
  <ul className="fp-card fp-rows">
    {rows.map((r) => (
      <li key={r.key} className="fp-row-li">
        <button type="button" className="fp-row" onClick={() => go(`paso:${r.key}`)} aria-label={`${say().openStep(r.n, r.title)}: ${r.text}`} data-control="ficha-publicado-paso" data-icon={r.icon}>
          <Ic icon={r.icon} />
          <span className="fi-num fp-row-n">{r.n}</span>
          <span className="fp-row-t">{r.title}</span>
          <span className={`fp-row-s ${r.icon}`}>{r.text}</span>
        </button>
      </li>
    ))}
  </ul>
);

/** A calendar day (YYYY-MM-DD) as the screen writes it: «12 dic». */
const fmtDay = (ymd: string) => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${ymd}T12:00:00Z`)).replace(".", "");
/** The server's day, in its time zone. */
const dayOf = (now: number, timeZone?: string) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(new Date(now));

export const PublicadoPage = (props: FichaPageProps) => {
  const { d, go, head, fmt, now, timeZone, p, links } = props;
  // PLA-I74-8 kept: a production build that failed, is building or is being checked shows its bar here («Pedir
  // arreglo», «Ver el arreglo») and, failed, the host's log.
  const b = d.built;
  const dep = b?.deploy && !b.published_at ? b.deploy : null;
  const t = say();
  const v = pubView(d, fmt, fmtDay, dayOf(now, timeZone));
  const chip = v.state === "done" ? { tone: "ok" as const, text: t.pubTitleDone } : v.state === "failed" ? { tone: "you" as const, text: words(FICHA_RIEL_WORDS).pubFailed } : null;
  return (
    <>
      {head(v.title, { eye: [words(FICHA_RIEL_WORDS).publicado, v.rows.length ? v.count : null, dep && v.due ? v.due.text : null].filter(Boolean).join(" · "), chip })}
      <div className="fp-body" data-parada="publicado">
        {b && dep && <DeployBar slug={p.slug} b={{ ...b, deploy: dep }} paso={links.paso} />}
        {/* PLA-I94-4: with a deploy bar the bar says where it stands (no second card); a failed build's log takes the
            left, the steps the right. PLA-I106-3: the log is as tall as its text and every step is listed. */}
        {!dep && (
          <section className={`fp-card fp-pub ${v.state}`} data-publicado={v.state}>
            <Ic icon={v.icon} />
            <p className="fp-txt fp-pub-line">
              <Enlazado text={v.line} />
            </p>
            {v.due && (
              <span className={`fi-chip fp-due${v.due.late ? " late" : ""}`} data-vence={v.due.late || undefined}>
                {v.due.text}
              </span>
            )}
          </section>
        )}
        {dep?.state === "error" ? (
          <div className="fp-pubsplit" data-publicado={v.state}>
            <div className="fp-loghost">
              <DeployLog d={dep} />
            </div>
            <Rows rows={v.rows} go={go} />
          </div>
        ) : v.rows.length ? (
          <Rows rows={v.rows} go={go} />
        ) : (
          <Empty>{t.noSteps}</Empty>
        )}
      </div>
    </>
  );
};
