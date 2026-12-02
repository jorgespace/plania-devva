// PLA-209: a step (a loose ticket, or one step of an initiative) opens in the same ficha as a pedido, an idea and an
// initiative (ficha.tsx), instead of the older step page: the same frame and head (what it is, its key, «Paso 2 de 3
// de <initiative>», its name, Mando, Cerrar), the stations it goes through as a rail (Por hacer · Taller · QA ·
// Revisión · Te toca · Hecho) lit up to where it is, one panel with its parts as tabs (Qué pide, Hecho cuando,
// Evidencia, PR y docs, Historia), and «Ahora» at the bottom with its levers. «Dile algo» and «Reabrir» open in the
// panel from the head, as Nota does in the ficha. Calls: GET …/tasks/:key and the building's writes (acts.ts).
import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link, useLocation } from "react-router";
import { api, type Decision, type OrgProject } from "@/lib/api";
import { deliveryFor } from "@/lib/etapas";
import { words } from "@/lib/i18n";
import { PASO_FICHA_WORDS } from "@/lib/paso-ficha-words";
import { ahoraOf, etapaOf, firstTab, PASO_TABS, placeOf, stationsView, type PasoTab } from "@/lib/paso-ficha";
import { canReopen, prChip } from "@/lib/paso";
import { TABLERO_WORDS } from "@/lib/tablero-words";
import { TASK } from "@/lib/task-words";
import { WAIVER_WORDS, waiverLine } from "@/lib/waiver";
import type { TaskDetail } from "@/lib/types";
import type { CorrienteActs } from "./acts";
import { Bar } from "./ficha";
import { Mando } from "./mando";
import { Btn, Label, ReadError, State } from "./parts";
import { dayOf, logLine, PasoActs, Reabrir, RESULT_WORD } from "./tablero";
import { Trabajo } from "./trabajo";

export type PasoFichaLinks = { iniciativa: (key: string) => string; entrega: (d: Decision) => string; doc: (id: string) => string };
type Sub = PasoTab | "decir" | "reabrir";

const Rail = ({ cells, at, tone, label }: { cells: ReturnType<typeof stationsView>["cells"]; at: number; tone: string; label: string }) => {
  const n = cells.length;
  const pct = (i: number) => `${((i + 0.5) / n) * 100}%`;
  const finished = cells[at]?.state === "done";
  return (
    <div className={`cor-pf-rail ${tone}`} data-at={cells[at]?.id}>
      <span className="cor-pf-bed" style={{ left: pct(0), right: `${(0.5 / n) * 100}%` }} aria-hidden />
      <span className="cor-pf-water" style={{ left: pct(0), width: `${(at / n) * 100}%` }} aria-hidden />
      {!finished && <i className={`cor-ficha-mk ${tone === "you" ? "you" : tone === "live" ? "agent" : "grey"} cor-pf-mk`} style={{ left: pct(at) }} aria-hidden />}
      <ol className="cor-pf-stations" aria-label={label}>
        {cells.map((c) => (
          <li key={c.id} className={`cor-pf-st ${c.state}`} aria-current={c.state === "here" || (finished && c.id === cells[at]!.id) ? "step" : undefined} data-station={c.id}>
            <i className="cor-pf-dot" aria-hidden />
            <b>{c.name}</b>
            <span className={`cor-ficha-who ${c.state === "here" ? (tone === "you" ? "amber" : tone === "live" ? "live" : tone === "bad" ? "bad" : "") : c.state === "done" && finished ? "ok" : ""}`}>{c.who}</span>
          </li>
        ))}
      </ol>
    </div>
  );
};

const Rows = ({ children }: { children: ReactNode }) => <ul className="cor-ficha-rows cor-pf-rows">{children}</ul>;

// PLA-215 (guided test 4): the owner waives an open Done when item from the step itself. Only the old task sheet had
// this, so a visual check the builder may not waive and the delivery could not skip left the step with nobody able
// to move it. Same call and words as the sheet (POST …/checks/:n/waive with the reason).
const Eximir = ({ slug, k, n }: { slug: string; k: string; n: number }) => {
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
      <button type="button" className="cor-cap cor-pf-eximir" onClick={() => setOpen(true)} data-eximir={n}>
        {w.waiveLink}
      </button>
    );
  return (
    <form onSubmit={submit} className="cor-pf-eximir-form">
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={w.waivePlaceholder} aria-label={w.waiveReason} autoFocus />
      <Btn type="submit" kind="primary" small disabled={!reason.trim() || waive.isPending}>{w.waive}</Btn>
      <Btn type="button" small onClick={() => setOpen(false)}>{w.cancel}</Btn>
    </form>
  );
};

const Part = ({ t, tab, links, slug }: { t: TaskDetail; tab: PasoTab; links: PasoFichaLinks; slug: string }) => {
  const w = words(PASO_FICHA_WORDS);
  const tw = words(TABLERO_WORDS);
  if (tab === "pide")
    return t.scope?.trim() ? (
      <div className="cor-md">
        <Markdown remarkPlugins={[remarkGfm]}>{t.scope}</Markdown>
      </div>
    ) : (
      <p className="cor-muted">{w.noScope}</p>
    );
  if (tab === "hecho")
    return (
      <Rows>
        {t.checks.map((c) => (
          <li key={c.n}>
            <State tone={c.done ? "ok" : undefined}>{c.done ? tw.done : c.waived ? words(WAIVER_WORDS).state : tw.missing}</State>
            <span className="cor-ficha-row-t cor-pf-wrap" title={c.waived ? `${c.text} · ${waiverLine(c.waived)}` : c.text}>
              {c.text}
              {/* PLA-I74-11: who waived it and why, never a bare «No aplica». */}
              {c.waived && <span className="cor-cap" data-waived-by> · {waiverLine(c.waived)}</span>}
            </span>
            {!c.done && !c.waived && <Eximir slug={slug} k={t.key} n={c.n} />}
          </li>
        ))}
        {t.checks.length === 0 && <li className="cor-muted">{tw.noChecks}</li>}
      </Rows>
    );
  if (tab === "evidencia")
    return (
      <Rows>
        {[...t.results]
          .sort((a, b) => b.at.localeCompare(a.at))
          .map((r) => {
            const [word, tone] = RESULT_WORD(r.verdict);
            return (
              <li key={r.id}>
                <State tone={tone}>{word}</State>
                <span className="cor-ficha-row-t cor-pf-wrap" title={r.cite}>
                  {r.cite}
                  {r.stale_for_head && <span className="cor-cap"> · {w.stale}</span>}
                </span>
                <span className="cor-cap">{dayOf(r.at)}</span>
              </li>
            );
          })}
        {t.results.length === 0 && <li className="cor-muted">{tw.noEvidence}</li>}
      </Rows>
    );
  if (tab === "pr")
    return (
      <Rows>
        {t.pr?.url && (
          <li>
            <a className="cor-pf-link" href={t.pr.url} target="_blank" rel="noreferrer" data-control="paso-pr">
              <State>{{ merged: tw.merged, open: tw.open, closed: tw.closedPr }[prChip(t.status, t.pr.state)]}</State>
              <span className="cor-ficha-row-t">
                <b>{t.pr.number ? `PR #${t.pr.number}` : "PR"}</b>
                {t.branch ? ` · ${t.branch}` : ""}
              </span>
            </a>
          </li>
        )}
        {t.docs.map((d) => (
          <li key={d.id}>
            <Link className="cor-pf-link" to={links.doc(d.id)} data-control="paso-doc">
              <State>{`v${d.version}`}</State>
              <span className="cor-ficha-row-t">{d.title}</span>
            </Link>
          </li>
        ))}
        {!t.pr?.url && t.docs.length === 0 && <li className="cor-muted">{tw.noPrDocs}</li>}
      </Rows>
    );
  const log = [...t.log].sort((a, b) => b.at.localeCompare(a.at));
  const older = (t.log_total ?? log.length) - log.length;
  return (
    <Rows>
      {log.map((e) => (
        <li key={e.id}>
          <span className="cor-cap cor-pf-day">{dayOf(e.at)}</span>
          <span className="cor-ficha-row-t cor-pf-wrap" title={logLine(e)}>
            {logLine(e)}
          </span>
        </li>
      ))}
      {log.length === 0 && <li className="cor-muted">{tw.noHistory}</li>}
      {older > 0 && <li className="cor-cap">{w.olderMoves(older)}</li>}
    </Rows>
  );
};

/** The address ver=paso:<key>. An initiative or an idea under that address opens in its own ficha (other). */
export const PasoFicha = ({ p, k, now, acts, decisions = [], links, onClose, other }: { p: OrgProject; k: string; now: number; acts?: CorrienteActs; decisions?: Decision[]; links: PasoFichaLinks; onClose: () => void; other?: () => ReactNode }) => {
  const w = words(PASO_FICHA_WORDS);
  const q = useQuery({ queryKey: ["task", p.slug, k], queryFn: () => api.task(p.slug, k), refetchInterval: 15_000 });
  const t = q.data as TaskDetail | undefined;
  const here = useLocation();
  const [chosen, setChosen] = useState<Sub | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (t && t.kind !== "ticket" && other) return <>{other()}</>;
  const inits = p.tablero?.initiatives ?? [];
  const onBoard = [...inits.flatMap((i) => i.tickets), ...(p.tablero?.loose ?? [])].find((x) => x.key === k) ?? null;
  const parentKey = t?.parent_key ?? onBoard?.parent_key ?? null;
  const parent = parentKey ? (inits.find((i) => i.key === parentKey) ?? null) : null;
  const place = placeOf(k, parent);
  const e = etapaOf(onBoard?.etapa, t?.status);
  const head = (
    <span className="cor-ficha-line">
      <Label tone={e?.etapa === "te_toca" ? "amber" : "violet"}>{place ? w.stepOf(place.n, place.total) : w.step}</Label>
      {parentKey && (
        // PLA-I82-8 (guided test 4): the initiative by its title; the step's own key is not shown.
        <Link className="cor-key cor-pf-parent cor-ellipsis" to={links.iniciativa(parentKey)} aria-label={w.stepOfAria(parent?.title ?? parentKey)} title={parent?.title} data-control="paso-iniciativa">
          {parent?.title ?? parentKey}
        </Link>
      )}
    </span>
  );
  if (q.isError)
    return (
      <div className="cor-idea" data-paso={k}>
        <section className="cor-ficha error" data-ficha={k} aria-label={w.theStep}>
          <ReadError what={w.theStep} onRetry={() => void q.refetch()} />
          <Btn kind="quiet" small onClick={onClose} data-control="ficha-cerrar">
            {w.close}
          </Btn>
        </section>
      </div>
    );
  if (!t) return <div className="cor-idea" data-paso={k}><div className="cor-ficha cor-skel" role="status" aria-busy="true" aria-label={w.reading} /></div>;
  const delivery = deliveryFor(k, decisions);
  const now_ = ahoraOf(e, { status: t.status, delivery: !!delivery, now });
  const rail = stationsView(e, now);
  const sub: Sub = chosen ?? firstTab(e, t);
  const reopen = canReopen(t);
  const counts: Partial<Record<PasoTab, string>> = {
    hecho: t.checks.length ? w.tabCount(t.checks.filter((c) => c.done || c.waived).length, t.checks.length) : undefined,
    evidencia: t.results.length ? String(t.results.length) : undefined,
    historia: t.log_total ? String(t.log_total) : undefined,
  };
  const onKey = (ev: KeyboardEvent<HTMLDivElement>) => {
    const i = PASO_TABS.indexOf(sub as PasoTab);
    const to = ev.key === "ArrowRight" ? i + 1 : ev.key === "ArrowLeft" ? i - 1 : ev.key === "Home" ? 0 : ev.key === "End" ? PASO_TABS.length - 1 : null;
    if (to === null) return;
    ev.preventDefault();
    const j = (to + PASO_TABS.length) % PASO_TABS.length;
    setChosen(PASO_TABS[j]!);
    refs.current[j]?.focus();
  };
  const tabbed = PASO_TABS.includes(sub as PasoTab);
  return (
    <div className="cor-idea" data-paso={k}>
      <section className={`cor-ficha cor-pficha ${now_.tone === "you" ? "you" : ""}`} data-ficha={k} data-sel={sub} aria-label={w.ficha(k, t.title)}>
        <div className="cor-ficha-head">
          <div className="cor-ficha-ids">
            {head}
            <h2 className="cor-ellipsis" title={t.title}>
              {t.title}
            </h2>
          </div>
          {acts && <Mando slug={p.slug} k={k} title={t.title} href={`${here.pathname}${here.search}`} acts={acts} trigger="label" />}
          {acts && (
            <Btn kind="quiet" small aria-pressed={sub === "decir"} onClick={() => setChosen(sub === "decir" ? null : "decir")} data-control="paso-dile">
              {w.say}
            </Btn>
          )}
          {reopen && (
            <Btn kind="quiet" small aria-pressed={sub === "reabrir"} onClick={() => setChosen(sub === "reabrir" ? null : "reabrir")} data-control="paso-reabrir-abrir">
              {w.reopen}
            </Btn>
          )}
          <Btn kind="quiet" small onClick={onClose} aria-label={w.closeAria} data-control="ficha-cerrar">
            {w.close}
          </Btn>
        </div>
        <Rail cells={rail.cells} at={rail.at} tone={now_.tone} label={w.stations} />
        <div role="tablist" aria-label={w.tabs} className="cor-pf-tabs" onKeyDown={onKey}>
          {PASO_TABS.map((x, i) => (
            <button
              key={x}
              ref={(el) => void (refs.current[i] = el)}
              type="button"
              role="tab"
              id={`paso-tab-${k}-${x}`}
              aria-selected={sub === x}
              aria-controls={`paso-panel-${k}`}
              tabIndex={sub === x || (!tabbed && i === 0) ? 0 : -1}
              className="cor-pf-tab"
              onClick={() => setChosen(x)}
              data-control={`paso-parte-${x}`}
            >
              {w.tab[x]}
              {counts[x] && <span className="cor-pf-count">{counts[x]}</span>}
            </button>
          ))}
        </div>
        <div className="cor-ficha-entrega cor-pf-panel" id={`paso-panel-${k}`} role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? `paso-tab-${k}-${sub}` : undefined} tabIndex={tabbed ? 0 : undefined} data-panel={sub}>
          {sub === "decir" && acts ? <Trabajo p={p} k={k} acts={acts} /> : sub === "reabrir" && reopen ? <Reabrir slug={p.slug} k={k} version={t.version} hasMuestra={!!t.muestra} /> : <Part t={t} tab={tabbed ? (sub as PasoTab) : "pide"} links={links} slug={p.slug} />}
        </div>
        <Bar
          tone={now_.tone}
          label={now_.label}
          side={
            <>
              {acts && onBoard && <PasoActs p={p} t={onBoard} acts={acts} decisions={decisions} noAccept={!!delivery} />}
              {delivery && (
                <Link className="cor-btn primary" to={links.entrega(delivery)} data-control="paso-ver-entrega">
                  {w.seeDelivery}
                </Link>
              )}
            </>
          }
        >
          {now_.text} {now_.detail && <span>{now_.detail}</span>}
        </Bar>
      </section>
    </div>
  );
};
