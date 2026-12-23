// The log, «Lo que hice», in the night look (canvas board ProgresoBitacora): search, the type and project filters,
// the months of the last year, then one glass list per day.
import { Link } from "react-router";
import { Btn, Empty, IconInfo, Kicker, ProjectLogo } from "@/components/bp-night";
import { LogEntryRow } from "@/components/progress/log-entry";
import { words } from "@/lib/i18n";
import { formatDayLong, monthsBack, typeChip } from "@/lib/progress";
import { PROGRESS_WORDS } from "@/lib/progress-words";
import type { ProgressLog, ProgressProjectCount } from "@/lib/types";

type Props = {
  log: ProgressLog;
  projects: ProgressProjectCount[];
  today: string;
  project: string;
  type: string;
  q: string;
  month: string | null;
  loadingMore: boolean;
  onProject: (slug: string) => void;
  onType: (type: string) => void;
  onSearch: (q: string) => void;
  onMonth: (month: string | null) => void;
  onMore: () => void;
  onClear: () => void;
};

const CHIP_ORDER = ["bug", "code", "initiative", "pr", "idea", "ops", "research", "decision-needed", "debt"];

export const LogList = ({ log, projects, today, project, type, q, month, loadingMore, onProject, onType, onSearch, onMonth, onMore, onClear }: Props) => {
  const w = words(PROGRESS_WORDS);
  const total = log.days.reduce((sum, day) => sum + day.entries.length, 0);
  const types = CHIP_ORDER.filter((id) => (log.counts[id] ?? 0) > 0 || id === type);
  const filtered = Boolean(q || type || project);
  const months = monthsBack(today, 12);
  const current = month ?? today.slice(0, 7);
  return (
    <section id="bitacora" className="bp-section bp-log scroll-mt-16" aria-labelledby="bp-log-h">
      <div className="bp-head">
        <div className="bp-head-main">
          <Kicker>{w.logLabel}</Kicker>
          <h2 id="bp-log-h" className="bp-h1">
            {w.logTitle}
          </h2>
          <p className="bp-sub">
            {log.from} – {log.to}
            {total > 0 && w.inView(total)}
          </p>
        </div>
      </div>
      <div className="bp-search">
        <input type="search" value={q} onChange={(event) => onSearch(event.target.value)} placeholder={w.searchPlaceholder} aria-label={w.searchLabel} />
        {filtered && (
          <Btn tone="quiet" small onClick={onClear}>
            {w.clearFilters}
          </Btn>
        )}
      </div>
      <div className="bp-filters">
        <div className="bp-filter" role="toolbar" aria-label={w.typeLabel}>
          <Kicker>{w.typeLabel}</Kicker>
          <button type="button" className="bp-pill" aria-pressed={!type} onClick={() => onType("")}>
            {w.all(log.counts.all ?? 0)}
          </button>
          {types.map((id) => (
            <button key={id} type="button" className="bp-pill" aria-pressed={type === id} onClick={() => onType(type === id ? "" : id)}>
              {typeChip(id)}
              <b>{log.counts[id] ?? 0}</b>
            </button>
          ))}
        </div>
        <div className="bp-filter" role="toolbar" aria-label={w.projectLabel}>
          <Kicker>{w.projectLabel}</Kicker>
          <button type="button" className="bp-pill" aria-pressed={!project} onClick={() => onProject("")}>
            {w.projects(projects.length)}
          </button>
          {projects.map((item) => (
            <button key={item.slug} type="button" className="bp-pill" aria-pressed={project === item.slug} onClick={() => onProject(project === item.slug ? "" : item.slug)}>
              <ProjectLogo slug={item.slug} title={item.title} small />
              {item.title}
            </button>
          ))}
        </div>
        <nav className="bp-filter" aria-label={w.monthsLabel}>
          <Kicker>{w.monthsLabel}</Kicker>
          {months
            .slice()
            .reverse()
            .map((m) => (
              <button
                key={m.key}
                type="button"
                className="bp-pill"
                aria-current={m.key === current ? "true" : undefined}
                aria-label={m.key}
                onClick={() => onMonth(m.key === month ? null : m.key)}
              >
                {m.label}
              </button>
            ))}
        </nav>
      </div>
      {q.trim() && <p className="bp-text">{w.results(total)}</p>}
      {log.days.length === 0 && (
        <div className="bp-empty-wrap">
          <Empty icon={<IconInfo />} title={q.trim() ? w.nothingWith(q.trim()) : w.nothingInPeriod} text={w.tryAnother} heading="h3">
            {filtered && <Btn onClick={onClear}>{w.clearFilters}</Btn>}
          </Empty>
        </div>
      )}
      <div className="bp-days">
        {log.days.map((day) => (
          <div key={day.date} className="bp-day">
            <div className="bp-day-h">
              <Link to={`/progreso/dia/${day.date}`}>{formatDayLong(day.date)}</Link>
              <p className="bp-text">
                {w.things(day.total)}
                {day.best && w.bestDay}
              </p>
            </div>
            <div className="bp-glass">
              <ul className="bp-rows tight">
                {day.entries.map((entry) => (
                  <LogEntryRow key={entry.id} entry={entry} q={q} />
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>
      {log.next_cursor && (
        <div>
          <button type="button" className="bp-link" onClick={onMore} disabled={loadingMore}>
            {loadingMore ? w.loading : w.earlierDays}
          </button>
        </div>
      )}
    </section>
  );
};

