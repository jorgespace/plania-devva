// PLA-I86-5 «Pensarlo mejor» in the step ficha: the panel that opens in place when the owner presses the button (as
// «Dile algo» does). It reads GET …/tasks/:key/pensarlo (whether a use may start, and why not; the last use's status),
// and starts one with the question (prefilled with the step's title), the facts (one per line) and two or three sides.
// While a use is queued or running it reads again every 15 s; once done, the options reached the owner as a question
// on «Te toca». Never a draft, a critic's note or a run's text: the route does not return them.
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { words } from "@/lib/i18n";
import { offLine, PENSARLO_SIDES, PENSARLO_WORDS } from "@/lib/pensarlo";
import { Btn, ReadError, State } from "./parts";

const FACTS_MAX = 12;
const QUESTION_MAX = 600;

export const Pensarlo = ({ slug, k, title, onClose }: { slug: string; k: string; title: string; onClose: () => void }) => {
  const w = words(PENSARLO_WORDS);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["pensarlo", slug, k],
    queryFn: () => api.pensarlo(slug, k),
    refetchInterval: (query) => (query.state.data?.uses.some((u) => u.status === "queued" || u.status === "running") ? 15_000 : false),
  });
  const [question, setQuestion] = useState(title.slice(0, QUESTION_MAX));
  const [facts, setFacts] = useState("");
  const [sides, setSides] = useState<string[]>([...PENSARLO_SIDES]);
  const start = useMutation({
    mutationFn: () =>
      api.startPensarlo(slug, k, {
        question: question.trim(),
        facts: facts
          .split("\n")
          .map((f) => f.trim())
          .filter(Boolean)
          .slice(0, FACTS_MAX),
        sides,
      }),
    onSuccess: () => toast(w.started),
    onError: (e) => toast.error(e instanceof ApiError && e.code === "DELIBERATE_OPEN" ? w.open : w.startFailed),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["pensarlo", slug, k] }),
  });
  if (q.isError) return <ReadError what={w.title} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="cor-skel cor-pensar-skel" role="status" aria-busy="true" aria-label={w.title} />;
  const r = q.data;
  const last = r.uses[0] ?? null;
  const off = offLine(r);
  const toggle = (side: string) => setSides((s) => (s.includes(side) ? s.filter((x) => x !== side) : PENSARLO_SIDES.filter((x) => x === side || s.includes(x))));
  const ready = !!question.trim() && sides.length >= 2 && sides.length <= 3 && !start.isPending && r.allowed;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) start.mutate();
  };
  return (
    <section className="cor-pensar" aria-label={w.title} data-pensarlo={k}>
      <p className="cor-cap cor-pensar-help">{w.help}</p>
      {last && (
        <p className="cor-pensar-last" role="status" data-pensarlo-status={last.status}>
          <State tone={last.status === "done" ? "ok" : last.status === "failed" ? "bad" : undefined}>{w.status[last.status]}</State>
          <span className="cor-ellipsis" title={last.question}>
            {w.last}: «{last.question}»
          </span>
          {last.status === "done" && last.question_id && (
            <Link to="/inbox" className="cor-pensar-link" data-control="pensarlo-te-toca">
              {w.seeQuestion}
            </Link>
          )}
        </p>
      )}
      {off ? (
        <p className="cor-muted cor-pensar-off" data-pensarlo-why={r.why}>
          {off}
        </p>
      ) : (
        <form className="cor-pensar-form" onSubmit={submit}>
          <label className="cor-pensar-field">
            <span>{w.question}</span>
            <textarea className="cor-textarea" value={question} maxLength={QUESTION_MAX} rows={2} onChange={(e) => setQuestion(e.target.value)} data-control="pensarlo-pregunta" />
          </label>
          <label className="cor-pensar-field">
            <span>{w.facts}</span>
            <textarea className="cor-textarea" value={facts} rows={3} onChange={(e) => setFacts(e.target.value)} data-control="pensarlo-hechos" />
          </label>
          <fieldset className="cor-pensar-sides">
            <legend>
              {w.sides} <span className="cor-cap">{w.sidesHint}</span>
            </legend>
            {PENSARLO_SIDES.map((side) => (
              <label key={side} className="cor-pensar-side">
                <input type="checkbox" checked={sides.includes(side)} onChange={() => toggle(side)} data-side={side} />
                {w.side[side]}
              </label>
            ))}
          </fieldset>
          <span className="cor-pensar-actions">
            <Btn type="submit" kind="primary" small disabled={!ready} data-control="pensarlo-empezar">
              {w.start}
            </Btn>
            <Btn type="button" small onClick={onClose} data-control="pensarlo-cancelar">
              {w.cancel}
            </Btn>
          </span>
        </form>
      )}
    </section>
  );
};
