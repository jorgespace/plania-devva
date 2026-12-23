// PLA-I106-5: the parts of a loose step's ficha that the initiative's step page does not have (paso-ficha.tsx draws
// the frame and puts them on the page): «Qué pide» (the ticket's scope, as markdown), the owner's «eximir» on an open
// check, «Evidencia» (every result, newest first, and the PR as a named link), «En el tablero» (status, priority, who
// holds it, what it waits on, and the step's levers with «Pensarlo mejor»), the Historial page and the PR-and-docs
// page. The calls are the old step sheet's: POST …/checks/:n/waive, the building's writes (acts.ts), pensarlo.
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router";
import { api, type Decision, type OrgProject, type ProjectTicket } from "@/lib/api";
import { words } from "@/lib/i18n";
import { FICHA_SUELTO_WORDS } from "@/lib/ficha-suelto-words";
import { cierreOf, dijoLine, evidenciaOf, salidasOf, type Atasco, type TableroRow } from "@/lib/ficha-suelto";
import { PASO_FICHA_WORDS } from "@/lib/paso-ficha-words";
import { prChip } from "@/lib/paso";
import { offLine, PENSARLO_WORDS } from "@/lib/pensarlo";
import { TABLERO_WORDS } from "@/lib/tablero-words";
import { TASK } from "@/lib/task-words";
import { WAIVER_WORDS, waiverLine } from "@/lib/waiver";
import type { TaskDetail } from "@/lib/types";
import type { CorrienteActs } from "./acts";
import { Card } from "./ficha-paso";
import { Enlazado } from "./ficha-texto";
import { Btn, Label } from "./parts";
import { Pensarlo } from "./pensarlo";
import { logLine, PasoActs } from "./tablero";

const say = () => words(FICHA_SUELTO_WORDS);

/** PLA-I107-3: a stuck step's card, first on its page: who could not go on, what it said last, and the ways out that
 *  move it (src/api/destrabar.ts). Each button answers the step's open card and moves the step in one write; the
 *  watchdog's card stays below for an answer in words. */
/** palabras: the questions on this step, answered in words (Aqui), kept behind a quiet button inside this card so the
 *  page asks one thing; open from the start when the address points at one of them. Without questions, onDecir opens
 *  «Dile algo» instead. */
export const Salidas = ({ slug, k, s, acts, palabras, onDecir }: { slug: string; k: string; s: Atasco; acts: CorrienteActs; palabras?: ReactNode; onDecir?: () => void }) => {
  const w = say();
  const dijo = dijoLine(s);
  const busy = acts.busy === `destrabar-${k}`;
  const ways = salidasOf(s.agent.role);
  const [hint, setHint] = useState<string | null>(ways[0]!);
  const [open, setOpen] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("decision"));
  return (
    <section className="cor-aqui" aria-label={w.salidaLabel} data-salidas={k}>
      <article className="cor-pend big" data-kind="atorado">
        <div className="cor-pend-top">
          <Label tone="amber">{w.salidaLabel}</Label>
        </div>
        <div className="cor-pend-main">
          <div className="cor-pend-text">
            <h4 className="cor-pend-title">{w.salidaQ}</h4>
            {dijo && <p className="cor-text">{dijo}</p>}
            <div className="cor-acts">
              {ways.map((x, i) => (
                <Btn
                  key={x}
                  kind={i === 0 ? "primary" : x === "descartar" ? "quiet" : "secondary"}
                  disabled={busy}
                  onClick={() => acts.destrabar(slug, k, x)}
                  onMouseEnter={() => setHint(x)}
                  onFocus={() => setHint(x)}
                  data-control={`destrabar-${x}`}
                >
                  {w.salida[x]}
                </Btn>
              ))}
              <span className="cor-pend-hint" aria-live="polite">
                {busy ? "…" : hint ? w.salidaHint[hint] : ""}
              </span>
            </div>
            {(palabras || onDecir) && (
              <button
                type="button"
                className="fu-palabras"
                aria-expanded={palabras ? open : undefined}
                onClick={() => (palabras ? setOpen(!open) : onDecir?.())}
                onMouseEnter={() => setHint(null)}
                onFocus={() => setHint(null)}
                data-control="destrabar-palabras"
              >
                {palabras && open ? w.enPalabrasNo : w.enPalabras}
              </button>
            )}
          </div>
        </div>
      </article>
      {palabras && open && <div className="fu-palabras-q">{palabras}</div>}
    </section>
  );
};

/** «Qué pide»: the ticket's scope in full, as markdown. */
export const QuePide = ({ scope }: { scope: string | null | undefined }) => (
  <Card className="fu-pide" title={say().pide}>
    {scope?.trim() ? (
      <div className="cor-md fu-md">
        <Markdown remarkPlugins={[remarkGfm]}>{scope}</Markdown>
      </div>
    ) : (
      <p className="fs-muted">{words(PASO_FICHA_WORDS).noScope}</p>
    )}
  </Card>
);

// PLA-215 (guided test 4): the owner waives an open Done when item from the step itself. Same call and words as the
// old sheet (POST …/checks/:n/waive with the reason). PLA-I106-5: a 32px control, its form on its own line.
export const Eximir = ({ slug, k, n }: { slug: string; k: string; n: number }) => {
  const w = words(TASK);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const waive = useMutation({
    mutationFn: () => api.waiveCheck(slug, k, n, reason.trim()),
    onSuccess: () => {
      toast(w.checkWaived(n));
      setOpen(false);
      setReason("");
    },
    onError: () => toast.error(w.waiveFailed),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["task", slug, k] });
      void qc.invalidateQueries({ queryKey: ["project", slug] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim()) waive.mutate();
  };
  if (!open)
    return (
      <button type="button" className="fu-eximir" onClick={() => setOpen(true)} aria-label={say().eximirAria(n)} data-eximir={n}>
        {w.waiveLink}
      </button>
    );
  return (
    <form onSubmit={submit} className="fu-eximir-form">
      {/* Canvas «El paso y la entrega», PasoEximir: the field says what it asks above the line. */}
      <label className="fu-eximir-l" htmlFor={`eximir-${k}-${n}`}>
        {w.waivePlaceholder}
      </label>
      <input id={`eximir-${k}-${n}`} className="cor-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={w.waivePlaceholder} aria-label={w.waiveReason} autoFocus />
      <button type="submit" className="fi-btn" disabled={!reason.trim() || waive.isPending} data-control="paso-eximir">
        {w.waive}
      </button>
      <button type="button" className="fi-btn" onClick={() => setOpen(false)}>
        {w.cancel}
      </button>
    </form>
  );
};

/** What a check adds after its text on a loose step: who waived it and why (PLA-I74-11: never a bare «No aplica»),
 *  that the delivery's photos close it (PLA-I105-3), or the owner's «eximir» while it is open. */
export const checkExtra = (t: TaskDetail, slug: string, mayWaive: boolean, fmt: ((iso: string) => string) | null = null) => {
  // PLA-I107-4: a ticked check says which result ticked it and when.
  const cierre = cierreOf(t.checks.map((c) => ({ n: c.n, done: !!c.done })), t.results, fmt).each;
  return (j: number): ReactNode => {
    const c = t.checks[j];
    if (!c) return null;
    if (cierre[j])
      return (
        <span className="fs-waived fu-quiet" data-cerro>
          {cierre[j]}
        </span>
      );
    if (c.waived)
      return (
        <span className="fs-waived" data-waived-by>
          {waiverLine(c.waived)}
        </span>
      );
    if (c.waiting_photos && !c.done)
      return (
        <span className="fs-waived fu-quiet" data-waiting-photos-why>
          {words(WAIVER_WORDS).waitingPhotosWhy}
        </span>
      );
    return !c.done && mayWaive ? <Eximir slug={slug} k={t.key} n={c.n} /> : null;
  };
};

/** PLA-I107-4: under «Listo cuando», once, when one result closed every ticked check. */
export const cierreFoot = (t: TaskDetail, fmt: ((iso: string) => string) | null): ReactNode => {
  const all = cierreOf(t.checks.map((c) => ({ n: c.n, done: !!c.done })), t.results, fmt).all;
  return all ? (
    <p className="fu-cerro-all" data-cerro-todos>
      {all}
    </p>
  ) : null;
};

/** «Evidencia»: every result with its verdict, its whole text and when; the PR as a named link with its state. */
export const Evidencia = ({ t, fmt }: { t: TaskDetail; fmt: (iso: string) => string }) => {
  const w = say();
  const tw = words(TABLERO_WORDS);
  const rows = evidenciaOf(t.results, t.branch);
  const pr = t.pr?.url ? { url: t.pr.url, number: t.pr.number ?? null, state: prChip(t.status, t.pr.state) } : null;
  return (
    <Card className="fu-ev" title={w.evidencia} note={rows.length ? w.evidenceN(rows.length) : null}>
      {pr && (
        <p className="fu-pr" data-pr={pr.state}>
          <a className="fi-link" href={pr.url} target="_blank" rel="noreferrer" data-control="paso-pr">
            {w.prLink(pr.number)}
          </a>
          <span className={`fu-pill ${pr.state === "merged" ? "ok" : pr.state === "closed" ? "off" : "live"}`}>{{ merged: tw.merged, open: tw.open, closed: tw.closedPr }[pr.state]}</span>
        </p>
      )}
      {rows.length ? (
        <ul className="fu-ev-rows">
          {rows.map((r) => (
            <li key={r.id} className={`fu-ev-row${r.otherBranch ? " fu-ev-old" : ""}`} data-verdict={r.verdict} data-otra-rama={r.otherBranch || undefined}>
              <span className={`fu-pill ${r.verdict === "pass" ? "ok" : r.verdict === "fail" ? "bad" : "warn"}`}>{r.verdict === "pass" ? tw.pass : r.verdict === "fail" ? tw.fail : tw.warning}</span>
              <span className="fu-ev-t">
                <Enlazado text={r.cite} />
                {r.stale && <span className="fu-ev-stale"> · {words(PASO_FICHA_WORDS).stale}</span>}
                {r.otherBranch && <span className="fu-ev-why">{w.yaNoCuenta}</span>}
              </span>
              <time className="fi-mono fi-num fu-ev-at" dateTime={r.at}>
                {fmt(r.at)}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fs-muted">{tw.noEvidence}</p>
      )}
    </Card>
  );
};

/** «En el tablero»: what the board says of the step, and its levers (Hacer primero, Detener, Quitar, Pasar a Lista,
 *  Aceptar where no delivery card shows it), «Pensarlo mejor» with its panel under it, and «Ver la entrega». */
export const Tablero = ({ p, t, rows, onBoard, acts, decisions, noAccept, entrega }: { p: OrgProject; t: TaskDetail; rows: TableroRow[]; onBoard: ProjectTicket | null; acts?: CorrienteActs; decisions: Decision[]; noAccept: boolean; entrega: string | null }) => {
  const w = say();
  const [pensar, setPensar] = useState(false);
  // PLA-I86-5: «Pensarlo mejor» while the step is not Done; off, with its reason beside it, below «Siempre» or past
  // the week's cap. An open use still opens the panel (to see where it is).
  const thinkable = !!acts && t.kind === "ticket" && t.status !== "Done";
  const pq = useQuery({ queryKey: ["pensarlo", p.slug, t.key], queryFn: () => api.pensarlo(p.slug, t.key), enabled: thinkable });
  const off = !pq.data || (!pq.data.allowed && pq.data.why !== "open");
  const why = pq.data ? offLine(pq.data) : null;
  return (
    <Card className="fu-tab" title={w.tablero}>
      <dl className="fu-rows">
        {rows.map((r) => (
          <div key={r.id} className="fu-row" data-tablero={r.id}>
            <dt className="fu-dt">{r.label}</dt>
            <dd className="fu-dd">{r.value}</dd>
          </div>
        ))}
      </dl>
      {(acts || entrega) && (
        <div className="fu-levers">
          {acts && onBoard && <PasoActs p={p} t={onBoard} acts={acts} decisions={decisions} noAccept={noAccept} />}
          {thinkable && (
            <button type="button" className="fi-btn" aria-pressed={pensar} aria-expanded={pensar} disabled={off} onClick={() => setPensar((x) => !x)} data-control="paso-pensarlo" data-why={pq.data?.why ?? undefined}>
              {words(PENSARLO_WORDS).button}
            </button>
          )}
          {/* Rule 8: a control that is off says why beside it. */}
          {thinkable && off && why && <span className="fu-why">{why}</span>}
          {entrega && (
            <Link className="fi-btn" to={entrega} data-control="paso-ver-entrega">
              {words(PASO_FICHA_WORDS).seeDelivery}
            </Link>
          )}
        </div>
      )}
      {pensar && thinkable && (
        <div className="fu-panel" data-panel="pensar">
          <Pensarlo slug={p.slug} k={t.key} title={t.title} onClose={() => setPensar(false)} />
        </div>
      )}
    </Card>
  );
};

/** The history the owner reads, newest first (PLA-297: the machine's bookkeeping is left out). */
export const historiaOf = (log: TaskDetail["log"]) =>
  [...log]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((e) => ({ e, line: logLine(e) }))
    .filter((x): x is { e: (typeof log)[number]; line: string } => !!x.line);

export const Historial = ({ t, fmt }: { t: TaskDetail; fmt: (iso: string) => string }) => {
  const log = historiaOf(t.log);
  const older = (t.log_total ?? t.log.length) - t.log.length;
  return (
    <section className="fh-card fh-list" data-historia={log.length}>
      {log.length ? (
        <ul className="fh-rows">
          {log.map(({ e, line }) => (
            <li key={e.id} className="fh-row">
              <time className="fh-time fu-h-time" dateTime={e.at}>
                {fmt(e.at)}
              </time>
              <span className="fh-what">
                <Enlazado text={line} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fh-empty">{words(TABLERO_WORDS).noHistory}</p>
      )}
      {/* PLA-297: the older count would include the machine's bookkeeping, so no number. */}
      {older > 0 && <p className="fh-empty">{words(PASO_FICHA_WORDS).olderMoves}</p>}
    </section>
  );
};

const DocIcon = () => (
  <svg className="fh-doc-ic" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
    <path d="M3.5 1.5h5l2.5 2.5v8.5h-7.5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);

/** «PR y docs»: the step's PR (a named link, with its state) and each doc attached to it, opening the reader. */
export const Docs = ({ t, docTo, fmt }: { t: TaskDetail; docTo: (id: string) => string; fmt: (iso: string) => string }) => {
  const w = say();
  const tw = words(TABLERO_WORDS);
  const pr = t.pr?.url ? { url: t.pr.url, number: t.pr.number ?? null, state: prChip(t.status, t.pr.state) } : null;
  if (!pr && t.docs.length === 0) return <p className="fh-empty fu-line">{w.noDocs}</p>;
  return (
    <ul className="fh-card fh-docs">
      {pr && (
        <li className="fh-di">
          <a className="fh-doc" href={pr.url} target="_blank" rel="noreferrer" data-control="paso-pr">
            <DocIcon />
            <b className="fh-doc-t">{pr.number ? `PR #${pr.number}` : "PR"}</b>
            <span className="fh-doc-m">{{ merged: tw.merged, open: tw.open, closed: tw.closedPr }[pr.state]}</span>
            <span className="fh-read">{w.abrir}</span>
          </a>
        </li>
      )}
      {t.docs.map((d) => (
        <li key={d.id} className="fh-di">
          <Link className="fh-doc" to={docTo(d.id)} data-control="paso-doc">
            <DocIcon />
            <b className="fh-doc-t">{d.title}</b>
            <span className="fh-doc-m">{[w.version(d.version), d.updated_at ? fmt(d.updated_at) : null].filter(Boolean).join(" · ")}</span>
            <span className="fh-read">{w.leer}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
};
