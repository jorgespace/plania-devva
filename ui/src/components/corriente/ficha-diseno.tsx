// PLA-I119-3 (PLA-IDEA54, canvas «Revisar un diseño en rondas»): the Diseño review. Frames first, in three columns:
// the strip of frames (under their option when Artist drew several), the frame he pins notes on, and his notes with
// the one button that says what happens next. Every round is kept: tabs go back to an earlier one, a frame compares
// with the same frame of the round before, and Artist's answer to each note sits beside it. Drafts stay on this
// device until he sends them. Logic: lib/diseno.ts; words: lib/diseno-words.ts; styles: ficha-diseno.css.
import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import type { DesignRound, IdeaFrame, IdeaNote } from "@/lib/api";
import { words } from "@/lib/i18n";
import { isOpenIdea } from "@/lib/ficha-mesa";
import { keepFocusIn } from "@/lib/foco";
import { DISENO_WORDS } from "@/lib/diseno-words";
import { EMPTY_DRAFT, actionOf, answerOf, answeredRound, draftKey, isEmptyDraft, optionOfFrame, optionsOf, phaseOf, pinAt, previousFrame, readDraft, sectionsOf, type Action, type DesignData, type DesignOption, type Draft } from "@/lib/diseno";
import { Btn } from "./parts";
import { EnHoja } from "./ficha-mesa-contexto";
import { hideBroken, type FichaPageProps } from "./ficha-page";

const say = () => words(DISENO_WORDS);
const store = (): Storage | null => (typeof window !== "undefined" && window.localStorage ? window.localStorage : null);

/** The rounds, also from a server that sends none: then the frames are round 1. */
export const roundsOfDetail = (d: FichaPageProps["d"]): DesignRound[] => (d.rounds?.length ? d.rounds : d.frames.length ? [{ ronda: 1, at: null, frames: d.frames, answer: null }] : []);

/** A draft kept on this device per round; written on every change, removed once sent. */
function useDraft(k: string | null): [Draft, (next: Draft) => void] {
  const [draft, setDraft] = useState<Draft>(() => (k ? readDraft(store(), k) : EMPTY_DRAFT));
  const loaded = useRef(k);
  useEffect(() => {
    if (loaded.current === k) return;
    loaded.current = k;
    setDraft(k ? readDraft(store(), k) : EMPTY_DRAFT);
  }, [k]);
  const set = (next: Draft) => {
    setDraft(next);
    const s = store();
    if (!s || !k) return;
    if (isEmptyDraft(next)) s.removeItem(k);
    else s.setItem(k, JSON.stringify(next));
  };
  return [draft, set];
}

const Pins = ({ notes, frame, first = 1 }: { notes: IdeaNote[]; frame: string; first?: number }) => (
  <>
    {notes.map((p, n) =>
      p.frame === frame ? (
        <i key={n} className="cor-pin dz-pin" style={{ left: `${p.x}%`, top: `${p.y}%` }} aria-hidden>
          {n + first}
        </i>
      ) : null,
    )}
  </>
);

/** One frame, whole, in a box; a click pins a note when he can. */
const Stage = ({ f, notes, onPin, label }: { f: IdeaFrame; notes: IdeaNote[]; onPin: ((e: MouseEvent<HTMLDivElement>) => void) | null; label: string }) => (
  <div className="dz-stage-box">
    <div
      className="dz-stage-frame"
      style={{ aspectRatio: `${f.width || 16} / ${f.height || 10}`, "--dz-ar": String(Math.round(((f.width || 16) / (f.height || 10)) * 1000) / 1000) } as CSSProperties}
      role={onPin ? "button" : undefined}
      tabIndex={onPin ? 0 : undefined}
      aria-label={label}
      onClick={onPin ?? undefined}
      data-pin={onPin ? "on" : undefined}
      data-control="ficha-clavar"
    >
      <img src={f.url} alt="" draggable={false} onError={hideBroken} />
      <Pins notes={notes} frame={f.frame} />
    </div>
  </div>
);

export const DisenoRevision = (props: FichaPageProps) => {
  const { d, p, acts, fmt } = props;
  const w = say();
  const hoja = useContext(EnHoja);
  const rounds = useMemo(() => roundsOfDetail(d), [d]);
  const latest = rounds.at(-1);
  const stop = d.stops.find((s) => s.stop === "diseno");
  const data = (stop?.data ?? null) as DesignData | null;
  const phase = phaseOf(isOpenIdea(d), latest, stop?.answer ?? null);
  const [view, setView] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  const [compare, setCompare] = useState(false);
  const [grande, setGrande] = useState(false);
  const [adding, setAdding] = useState(false);
  const [whole, setWhole] = useState(false);
  const ronda = view ?? latest?.ronda ?? 1;
  const round = rounds.find((r) => r.ronda === ronda) ?? latest;
  const isLatest = !!latest && round?.ronda === latest.ronda;
  const [draft, setDraft] = useDraft(latest && phase === "review" ? draftKey(p.slug, d.key, latest.ronda) : null);
  // Notes added while Artist works start from what he sent; they are not kept on the device.
  const sent = stop?.answer ?? null;
  const [extra, setExtra] = useState<Draft>(EMPTY_DRAFT);
  const busy = acts.busy === `pedido-${d.key}:respuesta`;
  // Sent (the round has his answer now): the round's draft has gone out, and «Añadir otra nota» closes.
  const answeredAt = phase === "review" ? null : (sent?.at ?? phase);
  useEffect(() => {
    if (!answeredAt || !latest) return;
    store()?.removeItem(draftKey(p.slug, d.key, latest.ronda));
    setAdding(false);
  }, [answeredAt, latest?.ronda, p.slug, d.key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!latest || !round) return null;
  const frames = round.frames;
  const i = Math.min(at, frames.length - 1);
  const f = frames[i]!;
  const options = optionsOf(data, latest.frames);
  const recommended = (data?.recommended ?? options[0]?.group ?? "").toUpperCase();
  const editing = isLatest && (phase === "review" || (phase === "sent" && adding));
  const cur: Draft = phase === "sent" ? extra : draft;
  const setCur = phase === "sent" ? setExtra : setDraft;
  // The notes drawn on the frame: his draft, what he sent, or what he left on an earlier round.
  const shown: IdeaNote[] = editing ? cur.notes : isLatest ? (phase === "sent" ? (sent?.notes ?? []) : []) : (round.answer?.notes ?? []);
  const go = (n: number) => {
    setAt((n + frames.length) % frames.length);
  };
  const pin = (e: MouseEvent<HTMLDivElement>) => {
    const note = pinAt(f.frame, e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
    setCur({ ...cur, notes: [...cur.notes, note] });
  };
  const sections = sectionsOf(frames, isLatest ? options : optionsOf(data, frames));
  const chosen = options.length ? (cur.group ?? recommended) : null;
  const action: Action = phase === "sent" ? (sent?.group ? { kind: "option-notes", group: sent.group, n: cur.notes.length } : { kind: "notes", n: cur.notes.length }) : actionOf(cur, options, recommended);
  const send = () => {
    if (busy) return;
    acts.respuesta(p.slug, d.key, { stop: "diseno", ...answerOf(cur, action) });
  };
  const like = () => {
    if (busy) return;
    setDraft(EMPTY_DRAFT);
    acts.respuesta(p.slug, d.key, { stop: "diseno", verdict: "ok" });
  };
  const prevRound = answeredRound(rounds);
  const answers = data?.answers ?? [];
  const old = isLatest ? previousFrame(rounds, latest.ronda, f.frame) : null;
  const oldRound = old ? rounds.find((r) => r.frames.some((x) => x.id === old.id)) : null;
  const noteCount = (r: DesignRound) => (r.answer?.notes.length ?? 0) + (r.answer?.text ? 1 : 0);

  // ---- the columns
  const tabs = rounds.length > 1 && (
    <div className="dz-tabs" role="tablist" aria-label={w.roundsLabel}>
      {rounds.map((r) => (
        <button
          key={r.ronda}
          type="button"
          role="tab"
          aria-selected={r.ronda === round.ronda}
          className="dz-tab"
          onClick={() => {
            setView(r.ronda === latest.ronda ? null : r.ronda);
            setAt(0);
            setCompare(false);
          }}
          data-control="diseno-ronda"
          data-ronda={r.ronda}
        >
          <b>{r.ronda === latest.ronda ? w.roundNow(r.ronda) : w.round(r.ronda)}</b>
          {r.ronda !== latest.ronda && <small>{w.roundNotes(noteCount(r))}</small>}
          {r.ronda === latest.ronda && r.at && <small>{fmt(r.at)}</small>}
        </button>
      ))}
    </div>
  );

  const strip = (
    <nav className="dz-strip" aria-label={w.framesLabel} data-marcos={frames.length}>
      <p className="fi-mono dz-cap">{rounds.length > 1 ? `${w.round(round.ronda)} · ${w.framesCount(frames.length)}` : w.framesCount(frames.length)}</p>
      {sections.map((s, si) => (
        <div key={si} className="dz-sec" data-opcion={s.option?.group}>
          {s.option && (
            <p className="dz-sec-h">
              <b>{w.option(s.option.group)}</b>
              {isLatest && chosen === s.option.group ? <span className="dz-tag on">{w.chosen}</span> : s.option.group === recommended ? <span className="dz-tag">{w.recommended}</span> : null}
            </p>
          )}
          {s.frames.map((x) => {
            const n = frames.indexOf(x);
            const pins = shown.filter((q) => q.frame === x.frame).length;
            return (
              <button key={x.id} type="button" className="dz-thumb" aria-pressed={n === i} aria-label={w.frameNamed(x.frame, x.name)} onClick={() => go(n)} data-control="ficha-marco" data-frame={x.frame}>
                <span className="dz-thumb-img">
                  <img src={x.url} alt="" loading="lazy" draggable={false} onError={hideBroken} />
                </span>
                <span className="dz-thumb-name">
                  {x.frame} · {x.name}
                </span>
                {pins > 0 && <span className="dz-thumb-n">{pins}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  const opt = optionOfFrame(frames, options, f.frame);
  const center = (
    <section className="dz-center" aria-label={w.frameNamed(f.frame, f.name)}>
      <div className="dz-bar">
        <b className="dz-bar-t">
          {f.frame} · {f.name}
        </b>
        {opt && <span className="dz-tag">{w.option(opt.group)}</span>}
        <span className="dz-cap">{w.frameOf(i + 1, frames.length)}</span>
        {editing && shown.some((q) => q.frame === f.frame) && <span className="dz-cap dz-more">{w.tapAnother}</span>}
        <span className="dz-bar-acts">
          {old && oldRound && (
            <Btn kind="secondary" small aria-pressed={compare} onClick={() => setCompare(!compare)} data-control="diseno-comparar">
              {compare ? w.closeCompare : w.compare(oldRound.ronda)}
            </Btn>
          )}
          <Btn kind="quiet" small aria-label={w.prev} onClick={() => go(i - 1)}>
            ‹
          </Btn>
          <Btn kind="quiet" small aria-label={w.next} onClick={() => go(i + 1)}>
            ›
          </Btn>
          <Btn kind="secondary" small onClick={() => setGrande(true)} data-control="ficha-ampliar">
            {w.enlarge}
          </Btn>
        </span>
      </div>
      {compare && old && oldRound ? (
        <div className="dz-compare" data-comparar>
          <figure>
            <figcaption className="dz-cap">{w.compareOld(oldRound.ronda)}</figcaption>
            <Stage f={old} notes={oldRound.answer?.notes ?? []} onPin={null} label={w.frameNamed(old.frame, old.name)} />
          </figure>
          <figure>
            <figcaption className="dz-cap">{w.compareNew(round.ronda)}</figcaption>
            <Stage f={f} notes={shown} onPin={editing ? pin : null} label={editing ? w.tapFrame(f.frame) : w.frameNamed(f.frame, f.name)} />
          </figure>
        </div>
      ) : (
        <Stage f={f} notes={shown} onPin={editing ? pin : null} label={editing ? w.tapFrame(f.frame) : w.frameNamed(f.frame, f.name)} />
      )}
      {(f.hace || f.porque) && (
        <p className="dz-why">
          {f.hace && <span>{f.hace}</span>}
          {f.porque && <span className="dz-dim">{f.porque}</span>}
        </p>
      )}
    </section>
  );

  // ---- the notes panel
  const noteRow = (q: IdeaNote, n: number, edit: boolean) => {
    const o = optionOfFrame(frames, options, q.frame);
    const from = o && chosen && o.group !== chosen ? o.group : null;
    const fr = frames.find((x) => x.frame === q.frame);
    return (
      <li key={n} className="dz-note" data-nota={n + 1}>
        <b className="dz-note-n" aria-hidden>
          {n + 1}
        </b>
        <div className="dz-note-b">
          {edit ? (
            <textarea
              className="cor-input dz-note-in"
              rows={2}
              value={q.text}
              maxLength={600}
              placeholder={w.pinPlaceholder}
              aria-label={w.pinLabel(n + 1, q.frame)}
              autoFocus={n === cur.notes.length - 1 && !q.text}
              onChange={(e) => setCur({ ...cur, notes: cur.notes.map((x, j) => (j === n ? { ...x, text: e.target.value } : x)) })}
            />
          ) : (
            <p className="dz-note-t">{q.text}</p>
          )}
          <button type="button" className="dz-note-where" onClick={() => go(frames.findIndex((x) => x.frame === q.frame))}>
            {fr ? `${fr.frame} · ${fr.name}` : q.frame}
            {from && <span className="dz-from"> · {w.takenFrom(from)}</span>}
          </button>
        </div>
        {edit && (
          <Btn kind="quiet" small aria-label={w.removePin(n + 1)} onClick={() => setCur({ ...cur, notes: cur.notes.filter((_, j) => j !== n) })}>
            ×
          </Btn>
        )}
      </li>
    );
  };

  const wholeNote =
    whole || cur.text ? (
      <label className="dz-whole">
        <span className="fi-mono dz-cap">{w.whole}</span>
        <textarea className="cor-input dz-note-in" rows={2} maxLength={1000} value={cur.text} placeholder={w.wholePlaceholder} onChange={(e) => setCur({ ...cur, text: e.target.value })} autoFocus={whole && !cur.text} />
      </label>
    ) : (
      <button type="button" className="dz-link" onClick={() => setWhole(true)} data-control="diseno-nota-general">
        {w.wholeAdd}
      </button>
    );

  const n = cur.notes.filter((x) => x.text.trim()).length + (cur.text.trim() ? 1 : 0);
  const foot = (() => {
    const label =
      action.kind === "ok" ? (options.length ? w.goWith(recommended) : w.like) : action.kind === "pick" ? w.pick(action.group) : action.kind === "notes" ? w.sendNotes(action.n) : w.sendOption(action.group, action.n);
    const line =
      action.kind === "ok" ? (options.length ? w.goWithLine : w.likeLine) : action.kind === "pick" ? w.pickLine(action.group) : action.kind === "notes" ? w.sendNotesLine(latest.ronda + 1) : w.sendOptionLine(action.group);
    const clear = n > 0 && (options.length ? w.clearOption(chosen ?? recommended) : w.clearLike);
    return (
      <div className="dz-foot">
        <Btn kind="primary" disabled={busy || (phase === "sent" && n === 0)} onClick={action.kind === "ok" ? like : send} data-control="diseno-enviar" data-accion={action.kind}>
          {busy ? w.sending : phase === "sent" ? w.resend(n) : label}
        </Btn>
        <p className="dz-foot-line">{phase === "sent" ? w.addMoreLine : line}</p>
        {phase === "sent" ? (
          <button type="button" className="dz-link" onClick={() => setAdding(false)}>
            {w.cancel}
          </button>
        ) : (
          clear && (
            <button
              type="button"
              className="dz-link"
              disabled={busy}
              onClick={() => {
                // «Borrar las notas: va la A tal cual»: the chosen option as it is (the recommended one is «Me gusta»).
                const g = chosen ?? recommended;
                setDraft(EMPTY_DRAFT);
                if (options.length && g !== recommended) acts.respuesta(p.slug, d.key, { stop: "diseno", verdict: "opcion", group: g });
                else like();
              }}
              data-control="diseno-borrar-me-gusta"
            >
              {clear}
            </button>
          )
        )}
      </div>
    );
  })();

  const answersCard = isLatest && prevRound?.answer && prevRound.answer.notes.length + (prevRound.answer.text ? 1 : 0) > 0 && (
    <section className="dz-answers" data-respuestas={answers.length}>
      <p className="dz-panel-h">
        <b>{w.answersCap(noteCount(prevRound), prevRound.ronda)}</b>
        {answers.length > 0 && <span className="dz-cap">{w.answersDone(answers.filter((a) => a.done).length)}</span>}
      </p>
      <ol className="dz-notes">
        {prevRound.answer.notes.map((q, k) => {
          const a = answers.find((x) => x.note === k + 1);
          return (
            <li key={k} className="dz-note" data-hecho={a ? String(a.done) : undefined}>
              <b className="dz-note-n" aria-hidden>
                {k + 1}
              </b>
              <div className="dz-note-b">
                <p className="dz-note-t">
                  <span className={`dz-done${a?.done ? " on" : ""}`}>{a ? (a.done ? `✓ ${w.done}` : w.notDone) : w.noAnswer}</span> {w.quote(q.text)}
                </p>
                {a && <p className="dz-answer">{a.text}</p>}
                <button
                  type="button"
                  className="dz-note-where"
                  onClick={() => {
                    setView(prevRound.ronda);
                    setAt(Math.max(0, prevRound.frames.findIndex((x) => x.frame === q.frame)));
                  }}
                >
                  {w.seeOn(q.frame)}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );

  let panel;
  if (!isLatest) {
    const a = round.answer;
    const answered = prevRound?.ronda === round.ronda;
    panel = (
      <>
        <p className="dz-panel-h">
          <b>{w.pastRound(round.ronda)}</b>
        </p>
        {a?.group && <p className="dz-line">{w.pastPick(a.group)}</p>}
        <p className="dz-line">{w.pastNotes(noteCount(round))}</p>
        {a && a.notes.length > 0 && (
          <ol className="dz-notes">
            {a.notes.map((q, k) => {
              const ans = answered ? answers.find((x) => x.note === k + 1) : undefined;
              return (
                <li key={k} className="dz-note">
                  <b className="dz-note-n" aria-hidden>
                    {k + 1}
                  </b>
                  <div className="dz-note-b">
                    <p className="dz-note-t">{q.text}</p>
                    {ans && (
                      <p className="dz-answer">
                        <span className={`dz-done${ans.done ? " on" : ""}`}>{ans.done ? `✓ ${w.done}` : w.notDone}</span> {ans.text}
                      </p>
                    )}
                    <button type="button" className="dz-note-where" onClick={() => go(frames.findIndex((x) => x.frame === q.frame))}>
                      {q.frame}
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {a?.text && <p className="dz-line">{w.quote(a.text)}</p>}
        <button type="button" className="dz-link" onClick={() => setView(null)} data-control="diseno-volver">
          {w.backToNow}
        </button>
      </>
    );
  } else if (phase === "sent" && !adding) {
    const k = (sent?.notes.length ?? 0) + (sent?.text ? 1 : 0);
    panel = (
      <div className="dz-sent" data-enviada>
        <p className="dz-panel-h">
          <b>{w.sentTitle(latest.ronda + 1)}</b>
          {sent?.at && <span className="dz-cap">{w.sentAt(fmt(sent.at))}</span>}
        </p>
        {sent?.group && <p className="dz-line">{w.sentPick(sent.group)}</p>}
        <p className="dz-line">{w.sentLine(k)}</p>
        <p className="dz-line dz-dim">{w.sentWait}</p>
        {k > 0 && (
          <>
            <p className="fi-mono dz-cap">{w.whatYouSent}</p>
            <ol className="dz-notes">{(sent?.notes ?? []).map((q, j) => noteRow(q, j, false))}</ol>
            {sent?.text && <p className="dz-line">{w.quote(sent.text)}</p>}
          </>
        )}
        <Btn
          kind="secondary"
          onClick={() => {
            setExtra({ notes: sent?.notes ?? [], text: sent?.text ?? "", group: sent?.group ?? null });
            setAdding(true);
          }}
          data-control="diseno-otra-nota"
        >
          {w.addMore}
        </Btn>
      </div>
    );
  } else if (editing) {
    panel = (
      <>
        {answersCard}
        {options.length > 0 && phase === "review" && (
          <section className="dz-choice" data-eleccion={chosen}>
            <p className="dz-panel-h">
              <b>{w.yourChoice}</b>
            </p>
            <p className="dz-line">{w.artistOptions(options.length, recommended)}</p>
            <div className="dz-opts" role="radiogroup" aria-label={w.yourChoice}>
              {options.map((o: DesignOption) => (
                <button
                  key={o.group}
                  type="button"
                  role="radio"
                  aria-checked={chosen === o.group}
                  className="dz-opt"
                  onClick={() => {
                    setDraft({ ...draft, group: o.group === recommended ? null : o.group });
                    const first = frames.findIndex((x) => (x.group ?? "").toUpperCase() === o.group);
                    if (first >= 0) setAt(first);
                  }}
                  data-control="diseno-opcion"
                  data-opcion={o.group}
                >
                  <b className="dz-opt-g">{o.group}</b>
                  <span className="dz-opt-b">
                    <span className="dz-opt-name">
                      {o.name}
                      {o.group === recommended && <span className="dz-tag">{w.recommended}</span>}
                    </span>
                    <span className="dz-opt-line">{o.line}</span>
                  </span>
                </button>
              ))}
            </div>
            <p className="dz-line dz-dim">{w.optionsHow}</p>
          </section>
        )}
        <section className="dz-mine">
          <p className="dz-panel-h">
            <b>{w.yourNotes}</b>
            <span className="dz-cap">{n ? `${n} · ${w.draft}` : w.none}</span>
          </p>
          {cur.notes.length > 0 ? (
            <ol className="dz-notes">{cur.notes.map((q, j) => noteRow(q, j, true))}</ol>
          ) : (
            <div className="dz-empty">
              <b>{w.emptyTitle}</b>
              <span>{prevRound ? w.orPin : w.emptyLine}</span>
            </div>
          )}
          {wholeNote}
        </section>
        {foot}
      </>
    );
  } else {
    // «Me gusta» given, or the idea closed: what the frame does and why.
    panel = (
      <dl className="dz-facts">
        <dt className="fi-mono dz-cap">{f.frame}</dt>
        <dd>{f.hace ?? f.name}</dd>
        {f.porque && <dd className="dz-dim">{f.porque}</dd>}
      </dl>
    );
  }

  // ---- «Ampliar»: the frame large, with the same pins and notes.
  const big =
    grande &&
    createPortal(
      <div className={`cor-portal${hoja ? " fh-pop" : ""}`}>
        <div
          className="cor-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={w.frameNamed(f.frame, f.name)}
          tabIndex={-1}
          ref={focusOnOpen}
          onKeyDown={(e) => {
            if (keepFocusIn(e.currentTarget, e)) return;
            if (e.key === "Escape") setGrande(false);
            if (e.key === "ArrowRight") go(i + 1);
            if (e.key === "ArrowLeft") go(i - 1);
          }}
          data-lightbox
        >
          <div className="cor-lightbox-bar">
            <b>
              {f.frame} · {f.name}
            </b>
            <span className="cor-cap">{w.frameOf(i + 1, frames.length)}</span>
            <Btn kind="quiet" small aria-label={w.prev} onClick={() => go(i - 1)}>
              ‹
            </Btn>
            <Btn kind="quiet" small aria-label={w.next} onClick={() => go(i + 1)}>
              ›
            </Btn>
            <Btn kind="secondary" small onClick={() => setGrande(false)} data-control="ficha-cerrar-grande">
              {w.close}
            </Btn>
          </div>
          <div className="cor-lightbox-stage">
            <div className="cor-lightbox-frame" style={{ aspectRatio: `${f.width || 16} / ${f.height || 10}`, width: `min(100%, calc((100svh - 96px) * ${f.width || 16} / ${f.height || 10}))` } as CSSProperties} onClick={editing ? pin : undefined} data-control="ficha-clavar-grande">
              <img src={f.url} alt={w.frameNamed(f.frame, f.name)} draggable={false} />
              <Pins notes={shown} frame={f.frame} />
            </div>
          </div>
          {editing && cur.notes.some((q) => q.frame === f.frame) && (
            <ol className="cor-marcas cor-lightbox-notes">
              {cur.notes.map((q, j) =>
                q.frame === f.frame ? (
                  <li key={j}>
                    <b aria-hidden>{j + 1}</b>
                    <input
                      className="cor-input"
                      value={q.text}
                      maxLength={600}
                      placeholder={w.pinPlaceholder}
                      aria-label={w.pinLabel(j + 1, q.frame)}
                      autoFocus={j === cur.notes.length - 1 && !q.text}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) => setCur({ ...cur, notes: cur.notes.map((x, k) => (k === j ? { ...x, text: e.target.value } : x)) })}
                    />
                    <Btn kind="quiet" small aria-label={w.removePin(j + 1)} onClick={() => setCur({ ...cur, notes: cur.notes.filter((_, k) => k !== j) })}>
                      ×
                    </Btn>
                  </li>
                ) : null,
              )}
            </ol>
          )}
        </div>
      </div>,
      document.body,
    );

  return (
    <div className="dz" data-diseno={phase} data-ronda={round.ronda}>
      {tabs}
      <p className="dz-hint">{editing ? (phase === "sent" ? w.addMoreLine : cur.notes.length || cur.text ? w.drafts : options.length ? w.nothingYetOptions : w.nothingYet) : null}</p>
      <div className="dz-cols">
        {strip}
        {center}
        <aside className="dz-panel" data-panel={editing ? "notas" : phase}>
          {panel}
        </aside>
      </div>
      {big}
    </div>
  );
};

// A stable ref: the dialog takes the focus once, when it opens (PLA-90).
const focusOnOpen = (el: HTMLElement | null) => {
  if (el && !el.contains(document.activeElement)) el.focus();
};
