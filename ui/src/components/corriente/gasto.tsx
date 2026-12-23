// PLA-I96-3: what a step, an initiative and an agent spent. One figure, closed by default; the split and the list
// price behind a click (words and logic in lib/gasto.ts, the read in src/api/gasto.ts).
//   GastoCard   the step's «Lo que gastó» card (the step page and the loose step's ficha)
//   TokensRow   the initiative's «Tokens» line in Avance, opening what spent most and what came before building
//   SemanaRow   the agent's «Esta semana» row in Perfil, opening per run, share, time and price
import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type OrgMember } from "@/lib/api";
import { words } from "@/lib/i18n";
import { GASTO_WORDS, corridaRow, cuanto, gastoLine, precioLine, semanaOf } from "@/lib/gasto";

const useGasto = (slug: string, key: string) => useQuery({ queryKey: ["gasto", slug, key], queryFn: () => api.gasto(slug, key), refetchInterval: 30_000 });

/** PLA-I106-6: the spend could not be read: one line where it happened, with «Reintentar» (it was «…» for ever, or
 *  nothing at all on the initiative's row). */
const Fallo = ({ q, row }: { q: { refetch: () => unknown; isFetching: boolean }; row?: boolean }) => {
  const w = words(GASTO_WORDS);
  return (
    <p className={`gs-fail${row ? " row" : ""}`} role="alert" data-gasto-fallo>
      <span className="gs-fail-t">{w.readFailed}</span>
      <button type="button" className="gs-retry" disabled={q.isFetching} onClick={() => void q.refetch()} data-control="gasto-reintentar">
        {q.isFetching ? w.retrying : w.retry}
      </button>
    </p>
  );
};

// level: the heading's level where the card sits (the step page's cards are h4; the loose step's ficha has h2 above).
export const GastoCard = ({ slug, k, className = "fs-card", level = 4 }: { slug: string; k: string; className?: string; level?: 3 | 4 }) => {
  const H = `h${level}` as const;
  const w = words(GASTO_WORDS);
  const q = useGasto(slug, k);
  const [open, setOpen] = useState(false);
  const id = useId();
  const g = q.data;
  return (
    <section className={`${className} gs-card`} aria-label={w.title} data-gasto={k}>
      <H className="fi-mono fi-num fs-h">{w.title}</H>
      {!g && q.isError ? (
        <Fallo q={q} />
      ) : (
        <p className={g && g.sum.runs ? "gs-line" : "fs-muted"} data-gasto-total={g?.sum.total ?? 0} role={g ? undefined : "status"}>
          {g ? gastoLine(g.sum) : w.reading}
        </p>
      )}
      {g && g.sum.runs > 0 && (
        <>
          <button type="button" className="gs-open" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-control="gasto-corridas">
            {open ? w.close : w.open} <span aria-hidden>{open ? "‹" : "›"}</span>
          </button>
          {open && (
            <div id={id} className="gs-drop">
              {/* PLA-I106-6: the list is as tall as its rows (the page scrolls), so it is no tab stop of its own. */}
              <ul className="gs-runs" aria-label={w.open}>
                {g.runs.map((r) => {
                  const row = corridaRow(r);
                  return (
                    <li key={r.id} className="gs-run" data-run={r.id}>
                      <span className="gs-who">{row.who}</span>
                      <span className="gs-n cor-mono">{row.tokens}</span>
                      <span className="gs-t cor-mono">{row.time}</span>
                      <span className="gs-parts">{row.parts}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="gs-price">{precioLine(g.sum)}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
};

export const TokensRow = ({ slug, k }: { slug: string; k: string }) => {
  const w = words(GASTO_WORDS);
  const q = useGasto(slug, k);
  const [open, setOpen] = useState(false);
  const id = useId();
  const g = q.data;
  if (!g) return q.isError ? <Fallo q={q} row /> : null;
  const rows = [...(g.steps ?? []).map((s) => ({ key: s.key, label: s.title, total: s.total, runs: s.runs })), ...(g.before && g.before.runs ? [{ key: "antes", label: w.before, total: g.before.total, runs: g.before.runs, hint: w.beforeHint }] : [])];
  return (
    <div className="gs-tokens" data-gasto={k} onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className="fr-kv gs-kv" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} disabled={!g.sum.runs} data-control="resumen-tokens" data-gasto-total={g.sum.total}>
        <span className="fr-kv-k">{w.tokens}</span>
        <span className="fr-kv-v">
          {g.sum.runs ? cuanto(g.sum.total) : "0"}
          {g.sum.runs > 0 && <span aria-hidden> {open ? "‹" : "›"}</span>}
        </span>
      </button>
      {open && (
        <div id={id} className="gs-drop" role="region" aria-label={w.tokens}>
          <p className="gs-line">{gastoLine(g.sum)}</p>
          <ul className="gs-steps" aria-label={w.tokens}>
            {rows.map((r) => (
              <li key={r.key} className="gs-step" data-step={r.key}>
                <span className="gs-who">
                  {r.label}
                  {/* PLA-I106-6: what «Antes de construir» covers is written, not kept in a tooltip. */}
                  {"hint" in r && r.hint && <span className="gs-hint"> · {r.hint}</span>}
                </span>
                <span className="gs-n cor-mono">{cuanto(r.total)}</span>
                <span className="gs-t">{w.tries(r.runs)}</span>
              </li>
            ))}
          </ul>
          <p className="gs-price">{precioLine(g.sum)}</p>
        </div>
      )}
    </div>
  );
};

export const SemanaRow = ({ m }: { m: OrgMember }) => {
  const w = words(GASTO_WORDS);
  const s = semanaOf(m.used_week);
  const [open, setOpen] = useState(false);
  const id = useId();
  // Opened, the detail is a second dd on a line of its own (a dl's group may hold several dd).
  return (
    <div className="gs-semana" data-semana={m.agent}>
      <dt>{w.week}</dt>
      <dd>
        {s.open ? (
          <button type="button" className="cor-btn link gs-week" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-control="agente-semana">
            {s.line} <span aria-hidden>{open ? "‹" : "›"}</span>
          </button>
        ) : (
          <span className="cor-cap">{s.line}</span>
        )}
      </dd>
      {open && s.open && (
        <dd id={id} className="gs-drop gs-week-drop">
          <div className="gs-grid" role="list">
            {[
              [w.perRun, s.open.perRun],
              [w.share, s.open.share],
              [w.working, s.open.working],
            ].map(([k, v]) => (
              <div key={k} role="listitem">
                <span className="gs-grid-k">{k}</span>
                <span className="gs-grid-v cor-mono">{v}</span>
              </div>
            ))}
          </div>
          <p className="gs-price">{s.open.price}</p>
        </dd>
      )}
    </div>
  );
};
