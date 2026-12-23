// PLA-I117-5: what the idea takes for granted, one card at a time under the turn on its Resumen. It replaces the
// Supuestos and No cuadra tabs and brings Entendido's decisions here, with Entendido's own words and calls: nothing waits
// on him («La marcada se aplica si no la cambias»), «Así está bien» confirms, «Cambiar» opens the options with where the
// change goes and an optional why, «Pídele pruebas» asks Research. No cuadra cards go first. Data: lib/ficha-baraja.ts.
import { useState, type ReactNode } from "react";
import type { IdeaAssumption } from "@/lib/api";
import { words } from "@/lib/i18n";
import { DECISIONES_WORDS } from "@/lib/decisiones-words";
import { FICHA_CUADRA_WORDS } from "@/lib/ficha-cuadra-words";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { FICHA_BARAJA_WORDS } from "@/lib/ficha-baraja-words";
import { changeChoices, currentAnswer, norm } from "@/lib/ficha-cuadra";
import { deckCounts, deckOf, type DeckCard } from "@/lib/ficha-baraja";
import { decisionWords, forwardOf } from "./decisiones";
import { pidelePruebas } from "./ficha-mesa-cuadra";
import type { FichaPageProps } from "./ficha-page";

const say = () => words(FICHA_BARAJA_WORDS);
const isOpen = (d: FichaPageProps["d"]) => d.status === "Open" && !d.promoted_to;

const Marks = ({ a }: { a: IdeaAssumption | null }) => {
  const c = words(FICHA_CUADRA_WORDS);
  if (!a) return null;
  return (
    <p className="fb-marks">
      {c.assumedBy(c.by[a.by] ?? a.by)} {c.marks(a.importance ? c.importance[a.importance]! : c.importanceNone, a.evidence ? c.evidence[a.evidence]! : c.evidenceNone)}
    </p>
  );
};

/** One card. `eye` is its line on top; the card keeps its own «Cambiar» form open while he is on it. Its buttons and the
 *  deck's arrows share the bottom row, and the deck's foot closes the card (the canvas's Main board). */
const Card = ({ card, eye, props, asked, onAsk, nav, foot }: { card: DeckCard; eye: string; props: FichaPageProps; asked: boolean; onAsk: () => void; nav: ReactNode; foot: ReactNode }) => {
  const t = say();
  const c = words(FICHA_CUADRA_WORDS);
  const dw = words(DECISIONES_WORDS);
  const { d, p, acts } = props;
  const open = isOpen(d);
  const busyDecision = acts.busy === `pedido-${d.key}:decision`;
  const busyAsk = acts.busy === `pedido-${d.key}:investigar`;
  const [changing, setChanging] = useState(false);
  const [marked, setMarked] = useState<number | null>(null);
  const [why, setWhy] = useState("");
  const askBtn = card.a && open && (
    <button type="button" className="fb-link" disabled={busyAsk || asked} onClick={() => { onAsk(); pidelePruebas(acts, p.slug, d.key, card.a!); }} data-control="baraja-pruebas">
      {c.ask}
    </button>
  );
  const right = card.kind === "cuadra" ? null : card.hot ? <span className="fi-mono fb-first">{t.first}</span> : card.kind === "decision" && card.decision.state === "decided" ? <span className="fi-mono fb-ok">{t.confirmed}</span> : null;
  let cls = "fb-card";
  let data: Record<string, string | number | undefined> = { "data-baraja": card.id };
  let body: ReactNode = null;
  let row: ReactNode = null;

  if (card.kind === "cuadra") {
    const stops = words(FICHA_RIEL_WORDS).stops as Record<string, string>;
    const x = card.dis;
    const mine = x.owner ? norm(x.owner.answer) : null;
    const busy = acts.busy === `pedido-${d.key}:cuadra`;
    cls += " bad";
    data = { ...data, "data-supuesto": x.id };
    body = (
      <>
        <h3 className="fb-q">{x.question}</h3>
        <dl className="fq-rows">
          {x.answers.map((a) => (
            <div key={a.stop} className={`fq-row${mine !== null && norm(a.answer) !== mine ? " off" : ""}`}>
              <dt className="fq-st">{stops[a.stop] ?? a.stop}</dt>
              <dd className="fq-an">{a.answer}</dd>
            </div>
          ))}
        </dl>
        {x.owner ? (
          <p className="fb-line strong" data-eleccion>{c.picked(x.owner.answer)}</p>
        ) : (
          <p className="fb-line">{c.lead} {open && c.keepLead}</p>
        )}
      </>
    );
    row = !x.owner && open && (
      <div className="fb-acts" role="group" aria-label={c.keepLead}>
        {x.choices.map((ch) => (
          <button key={ch} type="button" className="fb-btn" disabled={busy} title={c.keep(ch)} aria-label={c.keep(ch)} onClick={() => acts.cuadra(p.slug, d.key, { id: x.id, answer: ch })} data-control="cuadra-quedarme">
            {ch}
          </button>
        ))}
      </div>
    );
  } else if (card.kind === "supuesto") {
    const now = currentAnswer(card.a);
    data = { ...data, "data-supuesto": card.a.id };
    body = (
      <>
        <h3 className="fb-q">{card.a.question}</h3>
        {now && <p className="fb-line">{c.now(now)}</p>}
        <Marks a={card.a} />
        {asked && <p className="fb-asked">{c.asked}</p>}
      </>
    );
    row = askBtn && <div className="fb-acts">{askBtn}</div>;
  } else {
    const q = card.decision;
    const m = changing ? (marked ?? q.chosen) : q.chosen;
    const lines = decisionWords(q, m, forwardOf(d.stage));
    const send = (option: number, text?: string) => acts.decision(p.slug, d.key, { decision: q.n, option, question: q.question, ...(text ? { text } : {}) });
    const stop = () => {
      setChanging(false);
      setMarked(null);
      setWhy("");
    };
    data = { ...data, "data-decision": q.n, "data-state": q.state };
    body = (
      <>
        <h3 className="fb-q">{q.question}</h3>
        {changing && open && (
          <div className="fb-opts" role="radiogroup" aria-label={q.question}>
            {/* PLA-I106-4: the option in force says so (`chosen` is 1-based). */}
            {changeChoices(q).map((o) => (
              <button key={o.n} type="button" role="radio" aria-checked={m === o.n} className={`fb-opt${m === o.n ? " on" : ""}`} disabled={busyDecision} onClick={() => setMarked(o.n)} data-option={o.n} data-actual={o.current || undefined}>
                <i className="fb-dot" aria-hidden />
                <span>{dw.quote(o.label)}</span>
                {o.n === q.recommended && <small>· {dw.recommendedTag}</small>}
                {o.current && <small>· {c.current}</small>}
              </button>
            ))}
          </div>
        )}
        <p className="fb-line">{lines.line}</p>
        <Marks a={card.a} />
        {asked && <p className="fb-asked">{c.asked}</p>}
        {open && changing && (
          <form
            className="fb-change"
            onSubmit={(e) => {
              e.preventDefault();
              if (lines.act !== "change" || busyDecision) return;
              send(m, why.trim() || undefined);
              stop();
            }}
          >
            {lines.act === "change" && <input className="fb-in" maxLength={1000} value={why} aria-label={dw.whyLabel} placeholder={dw.whyPlaceholder} onChange={(e) => setWhy(e.target.value)} />}
            <div className="fb-acts">
              {lines.act === "change" && (
                <button type="submit" className="fb-btn primary" disabled={busyDecision} data-control="idea-decision-cambiar">
                  {lines.label}
                </button>
              )}
              <button type="button" className="fb-link" onClick={stop} data-control="baraja-cancelar">
                {c.cancel}
              </button>
            </div>
          </form>
        )}
      </>
    );
    row = open && !changing && (
      <div className="fb-acts">
        {lines.act === "confirm" && (
          <button type="button" className="fb-btn" disabled={busyDecision} onClick={() => send(q.chosen)} data-control="idea-decision-confirmar">
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden>
              <path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            {dw.fine}
          </button>
        )}
        <button type="button" className="fb-btn" disabled={busyDecision} onClick={() => setChanging(true)} data-control="baraja-cambiar">
          {c.change}
        </button>
        {askBtn}
      </div>
    );
  }
  return (
    <article className={cls} {...data}>
      <div className="fb-eye">
        <span className={`fi-mono${card.kind === "cuadra" ? " fb-bad" : ""}`}>{eye}</span>
        {right}
      </div>
      {body}
      {(row || nav) && (
        <div className="fb-bar">
          {row}
          <span className="fb-sp" />
          {nav}
        </div>
      )}
      {foot}
    </article>
  );
};

export const Baraja = ({ props }: { props: FichaPageProps }) => {
  const t = say();
  const { d } = props;
  const cards = deckOf(d);
  const [at, setAt] = useState(0);
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState<string[]>([]);
  if (!cards.length) return null;
  const counts = deckCounts(d);
  const i = Math.min(at, cards.length - 1);
  const eyeOf = (card: DeckCard, k: number) => {
    if (card.kind === "cuadra") return t.noCuadra;
    const decisions = cards.filter((x) => x.kind === "decision");
    if (card.kind === "decision") return `${t.poDecided(counts.total)} · ${t.ofN(decisions.indexOf(card) + 1, decisions.length)}`;
    return `${t.takenForGranted} · ${t.ofN(k + 1, cards.length)}`;
  };
  const card = cards[i]!;
  const nav = cards.length > 1 && (
    <div className="fb-nav">
      <button type="button" className="fb-arrow" aria-label={t.prev} disabled={i === 0} onClick={() => setAt(i - 1)} data-control="baraja-anterior">
        ‹
      </button>
      <span className="fb-dots">
        {cards.map((x, k) => (
          <button key={x.id} type="button" className={`fb-pip${k === i ? " on" : ""}${x.kind === "cuadra" ? " bad" : ""}`} aria-label={t.goTo(k + 1)} aria-current={k === i || undefined} onClick={() => setAt(k)} data-control="baraja-punto" />
        ))}
      </span>
      <button type="button" className="fb-arrow" aria-label={t.next} disabled={i === cards.length - 1} onClick={() => setAt(i + 1)} data-control="baraja-siguiente">
        ›
      </button>
    </div>
  );
  const state = (x: DeckCard) => (x.kind === "cuadra" ? t.toCheck : x.hot ? t.first : x.kind === "decision" && x.decision.state === "decided" ? t.confirmedShort : x.kind === "decision" ? t.applied : "");
  const answer = (x: DeckCard) => (x.kind === "decision" ? x.decision.options[x.decision.chosen - 1] : x.kind === "supuesto" ? currentAnswer(x.a) : null);
  const c = words(FICHA_CUADRA_WORDS);
  const foot = (
    <div className="fb-foot">
      <span className="fb-foot-t">{counts.total > 0 && t.foot}</span>
      {cards.length > 1 && (
        <button type="button" className="fb-link" onClick={() => setAll(!all)} aria-pressed={all} data-control="baraja-todas">
          {all ? t.seeOne : `${t.seeAll(cards.length)} ›`}
        </button>
      )}
    </div>
  );
  return (
    <section className="fb" aria-label={t.title} data-baraja-n={cards.length}>
      {all ? (
        <div className="fb-card fb-list" data-baraja-todas>
          <div className="fb-eye">
            <span className="fi-mono">{counts.total ? t.poDecided(counts.total) : t.takenForGranted}</span>
          </div>
          <ol>
            {cards.map((x, k) => (
              <li key={x.id}>
                <button type="button" className="fb-row" onClick={() => { setAt(k); setAll(false); }} data-control="baraja-abrir">
                  <span className="fi-mono fb-n">{k + 1}</span>
                  <span className="fb-row-b">
                    <span className="fb-row-q">
                      {x.kind === "cuadra" ? x.dis.question : x.kind === "decision" ? x.decision.question : x.a.question}
                      {answer(x) ? <> → {words(DECISIONES_WORDS).quote(answer(x)!)}</> : null}
                    </span>
                    {x.a && <span className="fb-row-m">{c.marks(x.a.importance ? c.importance[x.a.importance]! : c.importanceNone, x.a.evidence ? c.evidence[x.a.evidence]! : c.evidenceNone).replace(/\.$/, "")}</span>}
                  </span>
                  <span className={`fb-row-s${x.kind === "cuadra" ? " bad" : x.hot ? " hot" : ""}`}>{state(x)}</span>
                </button>
              </li>
            ))}
          </ol>
          {foot}
        </div>
      ) : (
        <Card key={card.id} card={card} eye={eyeOf(card, i)} props={props} asked={asked.includes(card.id)} onAsk={() => setAsked((x) => [...x, card.id])} nav={nav || null} foot={foot} />
      )}
    </section>
  );
};
