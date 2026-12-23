import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import {
  GROUPS,
  groupHint,
  groupLabel,
  kindWord,
  NONE,
  PERIODS,
  compact,
  count,
  decimal,
  fetchScoreboard,
  groupDetail,
  groupName,
  parseBy,
  parseDays,
  pct,
  reasonWord,
  resumen,
  roleWord,
  runWords,
  type GroupBy,
  type ReadItem,
  type ScoreGroup,
  type Scoreboard,
} from "@/lib/calidad";
import { CALIDAD_PAGE } from "@/lib/calidad-words";
import { words } from "@/lib/i18n";
import { ago, localTime } from "@/lib/time";
import { cn } from "@/lib/utils";

// AUDIT-5: Calidad. One screen over GET /api/scoreboard: what happened in sentences, four numbers, the groups in a
// table, and the list to read each week. Everything is read-only.
// Night look (boards Calidad, CalidadVacia): the filters as pills, four glass numbers, the table in a card, why runs
// failed beside what to read. Styles in maquina-night.css, under .mqn.

// A row of pills where one is on (the group and the period), its label before it.
function Choice<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label}>
      <span className="mqn-cap" aria-hidden>
        {label}
      </span>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onPick(o.id)} className="mqn-pill">
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: string }) {
  return (
    <div className="mqn-card mqn-cd-stat">
      <span className="mqn-cap">{label}</span>
      <b className={tone}>{value}</b>
      <span>{detail}</span>
    </div>
  );
}

// A number with the count it came from under it: "50 %" over "1 de 2".
function Num({ main, sub, title, bad }: { main: string; sub?: string | null; title?: string; bad?: boolean }) {
  return (
    <td className={cn("tabular-nums", bad && "bad")} title={title}>
      <span className={cn(main === NONE && "none")}>{main}</span>
      {sub && <small>{sub}</small>}
    </td>
  );
}

// PLA-I2-10: the columns' labels and hints are in lib/calidad-words.ts.

// A seat's colour in the table, as on the board: Taller violet, QA green, the PO amber, anyone else blue.
const SEAT_TONE: Record<string, string> = { taller: "var(--mq-violet)", qa: "var(--mq-green)", po: "var(--mq-amber)", producto: "var(--mq-amber)" };

function Row({ by, g, total }: { by: GroupBy; g: ScoreGroup; total?: boolean }) {
  const w = words(CALIDAD_PAGE);
  const reasons = g.failures.by_reason.map((r) => `${reasonWord(r.reason)}: ${count(r.count)}`).join("\n");
  const detail = total ? null : groupDetail(by, g.key);
  const name = total ? w.all : groupName(by, g.key);
  return (
    <tr className={cn(total && "total")}>
      <th scope="row">
        <span>
          {!total && by === "role" && g.key !== null && (
            <i className="mqn-avatar" style={{ ["--t" as string]: SEAT_TONE[g.key] ?? "var(--mq-blue)" }} aria-hidden>
              {name.charAt(0)}
            </i>
          )}
          <span className={cn(!total && (by === "model" || by === "prompt_version") && g.key !== null && "mqn-mono")} style={{ overflowWrap: "anywhere" }}>
            {name}
          </span>
        </span>
        {detail && <small>{detail}</small>}
      </th>
      <Num main={count(g.runs)} />
      <Num main={count(g.tickets_landed)} />
      <Num main={decimal(g.runs_per_ticket)} />
      <Num main={compact(g.tokens_per_ticket)} />
      <Num main={pct(g.qa_first.rate)} sub={g.qa_first.concluded ? w.of(count(g.qa_first.passed), count(g.qa_first.concluded)) : null} />
      <Num main={pct(g.sent_back.rate)} sub={g.sent_back.passed ? w.of(count(g.sent_back.count), count(g.sent_back.passed)) : null} />
      <Num main={count(g.failures.total)} sub={g.failures.max_turns ? w.byMaxTurns(count(g.failures.max_turns)) : null} title={reasons || undefined} bad={g.failures.total > 0} />
      <Num main={count(g.blocked_after_two)} />
      <Num main={pct(g.resumed.share)} sub={g.resumed.runs + g.resumed.fresh_runs ? w.of(count(g.resumed.runs), count(g.resumed.runs + g.resumed.fresh_runs)) : null} />
      <Num main={`${pct(g.resumed.ok_rate_resumed)} / ${pct(g.resumed.ok_rate_fresh)}`} />
      <Num main={compact(g.context_tokens_median)} />
    </tr>
  );
}

function Groups({ data }: { data: Scoreboard }) {
  const w = words(CALIDAD_PAGE);
  return (
    <section className="mqn-card mqn-sec" aria-labelledby="calidad-grupos">
      <div className="mqn-sec-h">
        <h2 id="calidad-grupos" className="mqn-h3">{w.byTitle(groupLabel(data.by).toLowerCase())}</h2>
        <span className="mqn-mono" aria-hidden>{w.caption(groupLabel(data.by).toLowerCase())}</span>
      </div>
      <div className="mqn-cd-table">
        <table>
          <caption className="sr-only">{w.caption(groupLabel(data.by).toLowerCase())}</caption>
          <thead>
            <tr>
              <th scope="col">{groupLabel(data.by)}</th>
              {w.columns.map((c) => (
                <th key={c.label} scope="col" title={c.hint}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.groups.map((g) => (
              <Row key={g.key ?? "\u0000"} by={data.by} g={g} />
            ))}
            {data.groups.length !== 1 && <Row by={data.by} g={data.total} total />}
          </tbody>
        </table>
      </div>
      <p className="mqn-note sm">
        {groupHint(data.by)}
        {w.byHint(NONE)}
      </p>
    </section>
  );
}

// A failure's bar colour: the turn cap amber, a machine signed out of Claude grey, any other failure red.
const REASON_COLOR = (reason: string) => (reason === "error_max_turns" ? "var(--mq-amber)" : reason === "signed out" ? "var(--mq-mute)" : "var(--mq-red)");

function Reasons({ total }: { total: ScoreGroup }) {
  const w = words(CALIDAD_PAGE);
  if (total.failures.total === 0) return null;
  // Each bar is that reason's part of all the failures, so the bars add up to one whole.
  const max = total.failures.total;
  return (
    <section className="mqn-card mqn-sec" aria-labelledby="calidad-motivos">
      <div className="mqn-sec-h">
        <h2 id="calidad-motivos" className="mqn-h3">{w.whyFailed}</h2>
      </div>
      {total.failures.by_reason.map((r) => (
        <div key={r.reason} className="mqn-use">
          <span style={{ width: 190 }} className="mqn-cd-reason">
            <i aria-hidden style={{ background: REASON_COLOR(r.reason) }}>
              {reasonWord(r.reason).charAt(0).toUpperCase()}
            </i>
            <span style={{ whiteSpace: "normal" }}>{reasonWord(r.reason)}</span>
          </span>
          <i aria-hidden>
            <b style={{ width: `${(r.count / max) * 100}%`, background: REASON_COLOR(r.reason) }} />
          </i>
          <span className="mqn-mono">{count(r.count)}</span>
        </div>
      ))}
    </section>
  );
}

const KIND_TONE: Record<ReadItem["kind"], string> = { failed: "red", returned: "blue", sent_back: "amber" };

function Quote({ who, tone, children, mono }: { who: string; tone: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="mqn-cd-quote">
      <span className={cn("mqn-chip", tone)}>{who}</span>
      <p className={cn(mono && "mqn-mono")}>{children}</p>
    </div>
  );
}

function Reading({ items, now }: { items: ReadItem[]; now?: number }) {
  const w = words(CALIDAD_PAGE);
  return (
    <section className="mqn-card mqn-sec" aria-labelledby="calidad-lectura">
      <div className="mqn-sec-h">
        <h2 id="calidad-lectura" className="mqn-h3">{w.readTitle}</h2>
        {items.length > 0 && <span className="mqn-mono">{count(items.length)}</span>}
      </div>
      <p className="mqn-note">{w.readLead}</p>
      {items.length === 0 ? (
        <p className="mqn-note">{w.readEmpty}</p>
      ) : (
        items.map((i, n) => (
          <article key={`${i.kind}-${i.at}-${n}`} className="mqn-inset mqn-cd-read">
            <header>
              <span className={cn("mqn-tag", KIND_TONE[i.kind])}>
                {kindWord(i.kind)}
                {i.kind === "returned" && i.attempt && i.attempt > 1 ? w.review(i.attempt) : ""}
              </span>
              <b>{i.title ?? (i.key ? w.untitled : w.noTask)}</b>
              <span className="mqn-note">{[i.project, i.key, i.role ? roleWord(i.role) : null].filter(Boolean).join(" · ")}</span>
              <time dateTime={i.at} title={localTime(i.at)} className="tabular-nums">{ago(i.at, now)}</time>
            </header>
            {i.owner_text && <Quote who={w.youAsked} tone="amber">{i.owner_text}</Quote>}
            {i.qa_notes && <Quote who={w.qaSaid} tone="blue">{i.qa_notes}</Quote>}
            {i.summary && <Quote who={w.theRun} tone="red">{runWords(i.summary)}</Quote>}
          </article>
        ))
      )}
    </section>
  );
}

function Empty({ narrowed }: { narrowed: boolean }) {
  const w = words(CALIDAD_PAGE);
  return (
    <div className="mqn-card mqn-cd-empty">
      <b>{w.emptyTitle}</b>
      <p className="mqn-txt">
        {w.emptyLead}
        {narrowed ? w.emptyNarrowed : w.emptyComing}
      </p>
      <ul className="mqn-cd-coming">
        {w.coming.map(({ title, line }) => (
          <li key={title} className="mqn-inset">
            <b>{title}</b>
            <span className="mqn-note">{line}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Everything under the controls, from one answer. Exported so a test can render it without a server.
export function CalidadView({ data, now }: { data: Scoreboard; now?: number }) {
  const w = words(CALIDAD_PAGE);
  if (data.empty) return <Empty narrowed={data.project !== null || data.days < 28} />;
  const t = data.total;
  return (
    <div className="mqn-col" style={{ gap: 18 }}>
      <section className="mqn-col" style={{ gap: 14 }} aria-label={w.summary}>
        <span className="mqn-cap">{w.summary}</span>
        <p className="mqn-lead">{resumen(t).join(" ")}</p>
        <div className="mqn-cd-stats">
          <Stat label={w.landed} value={count(t.tickets_landed)} detail={t.tickets_landed ? w.landedDetail(decimal(t.runs_per_ticket), compact(t.tokens_per_ticket)) : w.landedNone} tone="blue" />
          <Stat label={w.qaFirst} value={pct(t.qa_first.rate)} detail={t.qa_first.concluded ? w.qaFirstDetail(count(t.qa_first.passed), count(t.qa_first.concluded)) : w.qaFirstNone} tone="green" />
          <Stat label={w.sentBack} value={pct(t.sent_back.rate)} detail={t.sent_back.passed ? w.sentBackDetail(count(t.sent_back.count), count(t.sent_back.passed)) : w.sentBackNone} tone="amber" />
          <Stat
            label={w.failed}
            value={count(t.failures.total)}
            detail={t.failures.total ? w.failedDetail(count(t.runs), count(t.failures.max_turns)) : w.failedNone(count(t.runs))}
            tone={t.failures.total ? "red" : undefined}
          />
        </div>
      </section>

      <Groups data={data} />

      <div className="mqn-cd-pair">
        <Reasons total={t} />
        <Reading items={data.to_read} now={now} />
      </div>
    </div>
  );
}

const ALL = "__all__";

export function CalidadPage() {
  const w = words(CALIDAD_PAGE);
  const [params, setParams] = useSearchParams();
  const by = parseBy(params.get("por"));
  const days = parseDays(params.get("dias"));
  const project = params.get("proyecto") ?? undefined;
  const board = useQuery({ queryKey: ["scoreboard", by, days, project ?? ""], queryFn: () => fetchScoreboard({ by, days, project }), placeholderData: keepPreviousData });
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects, staleTime: 60_000 });

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="mqn mqn-page nv-page">
      <header className="mqn-head">
        <div>
          <span className="mqn-cap">{w.kicker}</span>
          <h1 className="mqn-title">{w.title}</h1>
          <p className="mqn-lead">{w.lead}</p>
        </div>
      </header>

      <div className="mqn-cd-filters">
        <Choice label={w.groupBy} value={by} options={GROUPS.map((g) => ({ id: g, label: groupLabel(g) }))} onPick={(v) => set("por", v === "role" ? null : v)} />
        <Choice label={w.period} value={days} options={PERIODS.map((d) => ({ id: d as number, label: w.days(d) }))} onPick={(v) => set("dias", v === 28 ? null : String(v))} />
        <div>
          <span id="calidad-proyecto" className="mqn-cap">{w.project}</span>
          <Select value={project ?? ALL} onValueChange={(v) => set("proyecto", v === ALL ? null : v)}>
            <SelectTrigger aria-labelledby="calidad-proyecto" className="mqn-cd-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{w.allProjects}</SelectItem>
              {(projects.data ?? []).map((p) => (
                <SelectItem key={p.slug} value={p.slug}>{p.title}</SelectItem>
              ))}
              {project && !projects.data?.some((p) => p.slug === project) && <SelectItem value={project}>{project}</SelectItem>}
            </SelectContent>
          </Select>
        </div>
      </div>

      {board.isPending ? (
        <div className="mqn-col" style={{ gap: 14 }} role="status" aria-busy="true">
          <span className="mqn-skel" style={{ width: 120, height: 14 }} />
          <div className="mqn-cd-stats">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="mqn-skel" style={{ height: 112, borderRadius: 18 }} />
            ))}
          </div>
          <span className="mqn-skel" style={{ height: 260, borderRadius: 18 }} />
        </div>
      ) : board.isError ? (
        <p className="mqn-notice red" role="alert">
          <TriangleAlertIcon aria-hidden />
          <span>{w.loadFailed}</span>
        </p>
      ) : (
        <div className={cn("transition-opacity", board.isPlaceholderData && "opacity-60")}>
          <CalidadView data={board.data} />
        </div>
      )}
    </div>
  );
}
