// PLA-I106-5: a question asked from Pedir · Preguntar (a consulta) opens as a ficha, in the same frame as an
// initiative, an idea and a step, with no rail: the head (the question's first sentence, «Duda», its state, Cerrar
// with Esc), then «Lo que preguntaste» (his words, whole), «La respuesta» and «Cómo lo sabe» (why, how sure, what the
// PO read and where it saw it, behind a click as in the thread), and «Seguir con esto»: ask something more, and, when
// the answer proposes something to do, ask for it (Hacerlo ya or Darle forma, with the answer attached).
// The calls are the Pedir thread's own: GET /company/projects/:slug/consultas (read again every few seconds while
// one is being answered) and POST …/ask (a follow-up is mode pregunta; «Pedirlo» carries consulta=<id>).
import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type AskResult, type ConsultaView, type OrgProject } from "@/lib/api";
import { ASK_MAX, modesOf, type AskInput, type AskMode } from "@/lib/corriente";
import { PARTS } from "@/lib/corriente-parts-words";
import { askedLine } from "@/lib/edificio";
import { canAsk, comoOf, dudaEye, dudaHead, dudaTitle, esperaLine } from "@/lib/ficha-duda";
import { FICHA_DUDA_WORDS } from "@/lib/ficha-duda-words";
import { words } from "@/lib/i18n";
import { PEDIR } from "@/lib/pedir-words";
import { dayHm } from "./ficha";
import { CloseFicha, useEscCloses } from "./ficha-riel";
import { Enlazado } from "./ficha-texto";
import { PeState } from "./pe-parts";
import { PE_WORDS } from "@/lib/pe-words";

export type DudaLinks = { duda: (id: string) => string; thing: (key: string) => string };
const pending = (c: ConsultaView) => c.state === "cola" || c.state === "leyendo";

/** «Seguir con esto»: the thread's two actions. A follow-up asks again about this question; «Pedirlo» turns the
 *  answer's proposal into a request, with the answer attached, after he reads (and may change) what will be asked. */
const Seguir = ({ p, c, onAsk, links }: { p: OrgProject; c: ConsultaView; onAsk: (slug: string, input: AskInput) => Promise<AskResult>; links: DudaLinks }) => {
  const w = words(FICHA_DUDA_WORDS);
  const pw = words(PEDIR);
  const [more, setMore] = useState("");
  const [mode, setMode] = useState<Exclude<AskMode, "pregunta"> | null>(null);
  const [fix, setFix] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: "ok" | "bad" | "wait"; text: string; to?: string; toLabel?: string } | null>(null);
  const a = c.answer;
  const send = async (input: AskInput, done: (r: AskResult) => void) => {
    if (busy) return;
    setBusy(true);
    setSaid(input.mode === "pregunta" ? { tone: "wait", text: w.asking } : null);
    try {
      done(await onAsk(p.slug, input));
    } catch {
      setSaid({ tone: "bad", text: w.askFailed });
    } finally {
      setBusy(false);
    }
  };
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (!canAsk(more)) return setSaid({ tone: "bad", text: w.tooShort });
    // The thread's own follow-up: «Sobre «<question>»: <more>», as a new question.
    void send({ text: pw.about(c.text.slice(0, 200), more.trim()).slice(0, ASK_MAX), mode: "pregunta" }, (r) => {
      setMore("");
      setSaid({ tone: "ok", text: askedLine({ ...r, mode: "pregunta" }, p.title), to: r.consulta ? links.duda(r.consulta) : undefined, toLabel: w.openNew });
    });
  };
  const pedir = (e: FormEvent) => {
    e.preventDefault();
    if (!mode || !fix.trim()) return;
    void send({ text: fix.trim().slice(0, ASK_MAX), mode, consulta: c.id }, (r) => {
      setMode(null);
      setSaid({ tone: "ok", text: askedLine(r, p.title) + pw.answerAttached, to: r.key ? links.thing(r.key) : undefined, toLabel: w.openThing });
    });
  };
  const open = (m: Exclude<AskMode, "pregunta">) => {
    setSaid(null);
    setFix((a?.fix ?? "").slice(0, ASK_MAX));
    setMode(mode === m ? null : m);
  };
  const modeName = (m: AskMode) => modesOf().find((x) => x.id === m)?.name ?? "";
  return (
    <section className="fs-card fd-more" aria-label={w.more} data-duda-seguir>
      <h4 className="fi-mono fs-h">{w.more}</h4>
      {a && (
        <form className="fd-ask" onSubmit={ask}>
          <input className="cor-input fd-in" value={more} maxLength={400} placeholder={pw.askMorePlaceholder} aria-label={pw.askMore} onChange={(e) => setMore(e.target.value)} data-control="duda-mas" />
          <button type="submit" className="fs-b" disabled={busy} data-control="duda-preguntar">
            {pw.ask}
          </button>
        </form>
      )}
      {a?.fix && (
        <div className="fd-fix" role="group" aria-label={w.fixLabel}>
          <button type="button" className="fs-b" aria-expanded={mode === "ya"} disabled={busy} onClick={() => open("ya")} data-control="pedirlo-ya">
            {pw.pedirloYa}
          </button>
          <button type="button" className="fs-b" aria-expanded={mode === "forma"} disabled={busy} onClick={() => open("forma")} data-control="pedirlo-forma">
            {pw.pedirloForma}
          </button>
        </div>
      )}
      {a?.fix && mode && (
        <form className="fd-pedir" onSubmit={pedir} data-duda-form={mode}>
          <label className="fd-label" htmlFor={`duda-fix-${c.id}`}>
            {w.fixLabel} · {modeName(mode)}
          </label>
          <textarea id={`duda-fix-${c.id}`} className="cor-textarea fd-area" value={fix} maxLength={ASK_MAX} rows={3} onChange={(e) => setFix(e.target.value)} autoFocus data-control="duda-fix" />
          <p className="fd-hint">{pw.carriesAnswer}</p>
          <div className="fd-row">
            <button type="submit" className="fs-b amber" disabled={busy || !fix.trim()} data-control="duda-pedir">
              {busy ? w.sending : w.send}
            </button>
            <button type="button" className="fs-b quiet" onClick={() => setMode(null)}>
              {w.cancel}
            </button>
          </div>
        </form>
      )}
      {said && (
        <p className={`fs-note fd-said ${said.tone === "bad" ? "bad" : said.tone === "ok" ? "ok" : ""}`} role={said.tone === "bad" ? "alert" : "status"} data-duda-said={said.tone}>
          {said.text}
          {said.to && (
            <>
              {" "}
              <Link className="fi-link" to={said.to} data-control="duda-abrir-nueva">
                {said.toLabel}
              </Link>
            </>
          )}
        </p>
      )}
      <p className="fd-hint">{a?.fix ? w.hintFix : w.hint}</p>
    </section>
  );
};

/** The address ver=duda:<id>: one question of the project, open over the list. */
export const DudaFicha = ({ p, id, now, timeZone, onAsk, links, onClose }: { p: OrgProject; id: string; now: number; timeZone?: string; onAsk: (slug: string, input: AskInput) => Promise<AskResult>; links: DudaLinks; onClose: () => void }) => {
  const w = words(FICHA_DUDA_WORDS);
  const pw = words(PEDIR);
  const q = useQuery({
    queryKey: ["consultas", p.slug],
    queryFn: () => api.consultas(p.slug),
    refetchInterval: (x) => (x.state.data?.consultas.some(pending) ? 3000 : false),
  });
  useEscCloses(onClose);
  const [again, setAgain] = useState<{ busy: boolean; said: string | null; to: string | null }>({ busy: false, said: null, to: null });
  const c = q.data?.consultas.find((x) => x.id === id) ?? null;
  // A read that failed, a read on its way and a question that is gone show in the frame's card, its head with «Duda».
  const stateFrame = (body: ReactNode, attrs: Record<string, string | undefined>) => (
    <div className="cor-idea" data-duda={id}>
      <section className="fi fd-ficha pe-frame" aria-label={w.theDuda} {...attrs}>
        <header className="fi-head">
          <div className="fi-head-id">
            <span className="fi-kind" data-kind="duda">
              {w.kind}
            </span>
          </div>
          <CloseFicha onClose={onClose} label={w.closeAria} />
        </header>
        <div className="pe-frame-body">{body}</div>
      </section>
    </div>
  );
  if (q.isError && !q.data)
    return stateFrame(
      <PeState tone="red" icon="warn" title={words(PE_WORDS).readTitle(w.theDuda)} text={words(PE_WORDS).asleep}>
        <button data-pe-icon="refresh" type="button" className="pe-btn white" onClick={() => void q.refetch()} data-control="ficha-reintentar">
          {words(PARTS).retry}
        </button>
        <button type="button" className="pe-btn" onClick={onClose} data-control="ficha-cerrar">
          {w.close}
        </button>
      </PeState>,
      { role: "alert", "data-error": w.theDuda },
    );
  if (!q.data)
    return stateFrame(
      <div className="fi-state" role="status" aria-busy="true" aria-label={w.reading}>
        <i className="fi-state-dot" aria-hidden />
        <p className="fi-state-t">{w.reading}…</p>
      </div>,
      {},
    );
  if (!c)
    return stateFrame(
      <PeState icon="info" title={w.gone}>
        <button data-pe-icon="back" type="button" className="pe-btn white" onClick={onClose} data-control="ficha-cerrar">
          {w.backToList}
        </button>
      </PeState>,
      { role: "status", "data-duda-ausente": "" },
    );
  const fmt = (iso: string) => dayHm(iso, now, timeZone);
  const title = dudaTitle(c.text);
  const head = dudaHead(c);
  const po = pw.poOf(p.title);
  const a = c.answer;
  const como = comoOf(c);
  const wait = esperaLine(c, po, fmt);
  const reading = pending(c);
  // The thread's «Preguntar otra vez»: the same question, asked again.
  const askAgain = async () => {
    if (again.busy) return;
    setAgain({ busy: true, said: null, to: null });
    try {
      const r = await onAsk(p.slug, { text: c.text.slice(0, ASK_MAX), mode: "pregunta" });
      setAgain({ busy: false, said: askedLine({ ...r, mode: "pregunta" }, p.title), to: r.consulta ? links.duda(r.consulta) : null });
    } catch {
      setAgain({ busy: false, said: w.askFailed, to: null });
    }
  };
  return (
    <div className="cor-idea" data-duda={id}>
      <section className="fi fd-ficha" data-ficha={id} data-state={c.state} aria-label={w.ficha(title)}>
        <header className="fi-head">
          <div className="fi-head-id">
            <h2 className="fi-title">{title}</h2>
            <span className="fi-kind" data-kind="duda">
              {w.kind}
            </span>
            <span className="fi-key">{w.readOnly}</span>
          </div>
          <span className={`fi-chip big ${head.tone}`} data-estado={head.tone}>
            <i className="fi-dt" aria-hidden />
            {head.text}
          </span>
          {/* PLA-365: no team badge in the head; the ✕ closes this window. */}
          <CloseFicha onClose={onClose} label={w.closeAria} />
        </header>
        <div className="fi-body">
          <section className="fi-main fd-main" data-panel="duda" aria-label={title} aria-live="polite">
            <div className="fi-ph">
              <div className="fi-ph-t">
                <div className="fi-mono fi-num fi-ph-eye">{dudaEye(c, fmt)}</div>
                <h3 className="fi-ph-title">{w.asked}</h3>
              </div>
            </div>
            <section className="fs-card fd-q" data-duda-pregunta>
              <b className="fd-you" aria-hidden>
                {w.you}
              </b>
              <div className="fd-q-body">
                <p className="fd-q-text">{c.text}</p>
                <p className="fd-chips">
                  <span className="fi-chip">{w.from}</span>
                  <time className="fi-mono fi-num" dateTime={c.asked_at}>
                    {fmt(c.asked_at)}
                  </time>
                </p>
              </div>
            </section>
            {wait && (
              <section className={`fs-card fd-wait ${c.state}`} role="status" data-duda-espera={c.state}>
                {reading && <i className="fi-state-dot" aria-hidden />}
                <p className="fd-wait-t">{wait}</p>
                {c.state === "sin_respuesta" && (
                  <button type="button" className="fs-b" disabled={again.busy} onClick={() => void askAgain()} data-control="consulta-otra-vez">
                    {pw.askAgain}
                  </button>
                )}
                {again.said && (
                  <p className="fs-note fd-said" role="status">
                    {again.said}
                    {again.to && (
                      <>
                        {" "}
                        <Link className="fi-link" to={again.to} data-control="duda-abrir-nueva">
                          {w.openNew}
                        </Link>
                      </>
                    )}
                  </p>
                )}
              </section>
            )}
            {/* While the PO reads, what it has read so far (the thread shows the same lines). */}
            {reading && c.trail.length > 0 && (
              <section className="fs-card fd-how" data-duda-rastro={c.trail.length}>
                <h4 className="fi-mono fs-h">{w.readingNow}</h4>
                <ol className="fd-trail">
                  {c.trail.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ol>
              </section>
            )}
            {a && (
              <div className={`fd-two${como ? "" : " one"}`}>
                <section className="fs-card fd-answer" data-duda-respuesta>
                  <h4 className="fi-mono fs-h">{w.answer}</h4>
                  <p className="fd-answer-t">
                    <Enlazado text={a.short} />
                  </p>
                </section>
                {como && (
                  <section className="fs-card fd-how" data-duda-como>
                    <h4 className="fi-mono fs-h">{w.how}</h4>
                    {como.why.map((x, i) => (
                      <p key={i} className="fs-text">
                        <Enlazado text={x} />
                      </p>
                    ))}
                    {como.sure && <p className="fd-sure">{como.sure}</p>}
                    {/* PLA-I82-9: what it opened and the file paths stay behind a click, out of the owner's answer. */}
                    {(como.trail.length > 0 || como.sources.length > 0) && (
                      <details className="fd-det" data-control="consulta-rastro">
                        <summary className="fd-sum">{como.trail.length ? w.trailOpen(como.trail.length) : w.whereSeen}</summary>
                        {como.trail.length > 0 && (
                          <ol className="fd-trail">
                            {como.trail.map((t, i) => (
                              <li key={i}>{t}</li>
                            ))}
                          </ol>
                        )}
                        {como.sources.length > 0 && (
                          <>
                            <p className="fi-mono fd-src-h">{w.whereSeen}</p>
                            <ul className="fd-src">
                              {como.sources.map((s, i) => (
                                <li key={i}>
                                  <code className="fd-path">{s.path}</code>
                                  {s.note && <span className="fd-src-n"> · {s.note}</span>}
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </details>
                    )}
                  </section>
                )}
              </div>
            )}
            {a && <Seguir p={p} c={c} onAsk={onAsk} links={links} />}
          </section>
        </div>
      </section>
    </div>
  );
};
