// PLA-I120-3: a question of Todos answered in place, with the calls Te toca already makes: a plain question is one field
// and «Responder»; a choice, a plan, a step of his or a lesson brings its own card (pendiente.tsx) inside the panel.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import type { OrgProject } from "@/lib/api";
import { agoSpan } from "@/lib/compania";
import { columnName } from "@/lib/corriente-stream";
import { words } from "@/lib/i18n";
import type { TodoItem } from "@/lib/todos";
import { TODOS_WORDS } from "@/lib/todos-words";
import type { CorrienteActs } from "./acts";
import { Ancla } from "./ancla";
import { Btn, Logo } from "./parts";
import { Pendiente, type PendLinks } from "./pendiente";

const ANSWER_MAX = 2000;

export const Responder = ({ p, item, anchor, now, acts, links, openTo, onClose }: { p: OrgProject; item: TodoItem; anchor: HTMLElement; now: number; acts: CorrienteActs; links: PendLinks; openTo: string; onClose: () => void }) => {
  const w = words(TODOS_WORDS);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  const d = item.decisions[0] ?? null;
  const lever = item.cosa?.palanca ?? null;
  // A request's own question is no decision: it is answered on the request.
  const ask = !d && lever?.kind === "responder" ? lever : null;
  const key = ask ? `pedido-${ask.key}:answer` : null;
  const plain = !!ask || (d?.kind === "question" && !d.options?.length && d.actions.includes("responder"));
  const busy = ask ? acts.busy === key : acts.decisions.busy?.id === d?.id;
  const error = (key ? acts.failed[key] : d ? acts.decisions.errors[d.id] : null) || null;
  // Once the answer is in, the panel leaves; a refusal keeps it open with the words he wrote.
  useEffect(() => {
    if (sent && !busy) {
      if (error) setSent(false);
      else if (ask || !d || d.state) close.current();
    }
  }, [sent, busy, error, ask, d]);
  const send = (e: FormEvent) => {
    e.preventDefault();
    const said = text.trim();
    if (said.length < 2 || busy) return;
    if (ask) acts.answerQuestion(p.slug, ask.key, ask.question, said);
    else if (d) acts.decisions.decide(d, { action: "responder", text: said }, "responder");
    setSent(true);
  };
  const body = ask ? (item.hint ?? "") : (d?.body?.trim() || d?.title || "");
  const title = plain ? item.title : null;
  return (
    <Ancla anchor={anchor} label={w.actionFor(w.answerTitle, item.title)} className="tds-answer" onClose={onClose}>
      <div className="tds-pop-top">
        <Logo slug={p.slug} title={p.title} />
        <b>{p.title}</b>
        <span>{[columnName(item.col), item.since ? w.waitsAgo(agoSpan(item.since, now)) : null].filter(Boolean).join(" · ")}</span>
      </div>
      {plain ? (
        <form onSubmit={send} data-answer={item.id}>
          <h2>{title}</h2>
          {body && body !== title && <p className="tds-pop-text">{body}</p>}
          {d?.detail && d.detail !== body && <p className="tds-pop-text">{d.detail}</p>}
          <textarea className="cor-textarea" rows={3} value={text} maxLength={ANSWER_MAX} placeholder={w.yourAnswerHint} aria-label={w.yourAnswer} onChange={(e) => setText(e.target.value)} disabled={busy} />
          {error && (
            <p className="cor-state bad" role="alert">
              {error}
            </p>
          )}
          <div className="tds-pop-acts">
            <Btn kind="primary" type="submit" disabled={busy || text.trim().length < 2} data-action="responder">
              {busy ? "…" : w.send}
            </Btn>
            <Link className="cor-btn quiet" to={openTo}>
              {w.openIn(p.title)}
            </Link>
          </div>
        </form>
      ) : (
        d && (
          <div className="tds-pop-card">
            <Pendiente d={d} p={p} acts={acts} links={links} here />
            <Link className="cor-btn quiet" to={openTo}>
              {w.openIn(p.title)}
            </Link>
          </div>
        )
      )}
    </Ancla>
  );
};
