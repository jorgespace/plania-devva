// PLA-I102-4 (PLA-IDEA46): the «Investigar» tab, on the idea's desk (ficha-mesa.tsx). He writes a question (or taps one
// of Research's unknowns) and Research answers it in a short read-only run; the idea's stage does not move. The history
// shows each question with its state, the whole answer (PLA-I106-4: it used to be clamped behind «ver todo») and its sources. Data: lib/ficha-investigar.ts.
import { useState } from "react";
import { words } from "@/lib/i18n";
import { FICHA_INVESTIGAR_WORDS } from "@/lib/ficha-investigar-words";
import { QUESTION_MAX, canInvestigar, questionOf, safeUrl, unknownChips } from "@/lib/ficha-investigar";
import type { IdeaConsulta } from "@/lib/api";
import type { FichaPageProps } from "./ficha-page";

const say = () => words(FICHA_INVESTIGAR_WORDS);

const Row = ({ c, props, busy }: { c: IdeaConsulta; props: FichaPageProps; busy: boolean }) => {
  const t = say();
  const { acts, p, d, fmt } = props;
  return (
    <li className={`fq-row ${c.state}`} data-consulta={c.id}>
      <div className="fq-q">
        <span className="fq-q-t">{c.question}</span>
        <span className="fi-mono fq-at">{fmt(c.at)}</span>
      </div>
      {c.state === "waiting" && <span className="fi-chip fq-state">{t.waiting}</span>}
      {c.state === "running" && <span className="fi-chip live fq-state">{t.running}</span>}
      {c.state === "failed" && (
        <div className="fq-failed">
          <span>{t.failed}</span>
          {canInvestigar(d) && (
            <button type="button" className="fi-btn fq-retry" disabled={busy} onClick={() => acts.investigar(p.slug, d.key, c.question)} data-control="investigar-reintentar">
              {t.retry}
            </button>
          )}
        </div>
      )}
      {c.state === "answered" && c.answer && (
        <>
          <p className="fq-a">{c.answer}</p>
          {c.sources.length > 0 && (
            <ul className="fq-src" aria-label={t.sources}>
              {c.sources.map((s, i) => {
                const url = safeUrl(s.url);
                return (
                  <li key={i}>
                    <span className="fi-mono fq-src-n">{i + 1}</span>
                    {url ? (
                      <a href={url} target="_blank" rel="noreferrer noopener">
                        {s.line}
                      </a>
                    ) : (
                      <span>{s.line}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </li>
  );
};

export const Investigar = ({ props }: { props: FichaPageProps }) => {
  const t = say();
  const { acts, p, d } = props;
  const [text, setText] = useState("");
  const busy = acts.busy === `pedido-${d.key}:investigar`;
  const open = canInvestigar(d);
  const chips = open ? unknownChips(d) : [];
  const list = d.consultas ?? [];
  const q = questionOf(text);
  const send = (question: string) => {
    acts.investigar(p.slug, d.key, question);
    setText("");
  };
  return (
    <div className="fq" data-investigar>
      {open ? (
        <>
          <p className="fm-lead-line fq-lead">{t.lead}</p>
          <form
            className="fq-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (q && !busy) send(q);
            }}
          >
            <textarea
              className="fq-box"
              rows={3}
              maxLength={QUESTION_MAX}
              value={text}
              placeholder={t.placeholder}
              aria-label={t.label}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && q && !busy) {
                  e.preventDefault();
                  send(q);
                }
              }}
              data-control="investigar-pregunta"
            />
            <button type="submit" className="fi-btn primary fq-ask" disabled={!q || busy} data-control="investigar-preguntar">
              {t.ask}
            </button>
          </form>
          {chips.length > 0 && (
            <section className="fq-unknown" aria-label={t.unknown}>
              <h5 className="fi-mono fq-cap" title={t.unknownHint}>{t.unknown}</h5>
              {chips.map((u) => (
                <button key={u} type="button" className="fi-btn fq-chip" disabled={busy} title={t.unknownHint} onClick={() => send(u)} data-control="investigar-incognita">
                  {u}
                </button>
              ))}
            </section>
          )}
        </>
      ) : (
        <p className="fm-lead-line fq-lead">{t.closed}</p>
      )}
      {list.length > 0 ? (
        <section aria-label={t.history}>
          <h5 className="fi-mono fq-cap">{t.history}</h5>
          <ul className="fq-list">
            {list.map((c) => (
              <Row key={c.id} c={c} props={props} busy={busy} />
            ))}
          </ul>
        </section>
      ) : (
        open && <p className="fq-none">{t.none}</p>
      )}
    </div>
  );
};
