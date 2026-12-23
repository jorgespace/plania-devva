// Progreso's recap in the night look (canvas boards Progreso, MovilProgreso, ProgresoVacio): the numbers, the rhythm,
// the projects, the biggest win and the year in cells.
import { Link } from "react-router";
import { Bars, Card, Empty, IconBolt, IconFlag, Kicker, ProjectLogo, Shots, Stat } from "@/components/bp-night";
import { projectBrandAccent } from "@/components/plania-mark";
import { cosasCaption, deltaText, formatDayLong, isGif, monthName, projectColor, rhythmTitle } from "@/lib/progress";
import { words } from "@/lib/i18n";
import { PROGRESS_WORDS } from "@/lib/progress-words";
import type { ProgressProjectCount, ProgressSummary, ProgressWin } from "@/lib/types";

type W = (typeof PROGRESS_WORDS)["es"];

const streakCopy = (streak: ProgressSummary["streak"], w: W): { title: string; line: string } => {
  if (streak.current <= 0) return { title: w.noStreak, line: w.noStreakLine };
  return { title: w.streakDays(streak.current), line: streak.is_best ? w.bestStreak : w.bestOfYear(streak.best_year) };
};

/** The numbers: five cards on a wide screen; on the phone the big number, two cards and the streak. */
export const RecapNumbers = ({ data }: { data: ProgressSummary }) => {
  const w = words(PROGRESS_WORDS);
  const delta = deltaText(data.delta_pct, data.range);
  const streak = streakCopy(data.streak, w);
  const lit = data.streak.current > 0;
  return (
    <>
      <section className="bp-glass bp-hero" aria-label={data.label}>
        <b>{data.finished}</b>
        <span>{cosasCaption(data.finished, 0)}</span>
        {delta && <p className="bp-text">{delta.text}</p>}
      </section>
      <div className="bp-stats">
        <Stat className="wide-only" label={w.finishedLabel} value={data.finished} tone="blue" sub={delta?.text} />
        <Stat label={w.bugsFixed} value={data.bugs} />
        <Stat label={w.prsMerged} value={data.prs} />
        <Stat className="wide-only" label={w.initiatives} value={data.initiatives} />
        <Stat className="wide-only" label={w.streak} value={lit && data.streak.current > 1 ? w.days(data.streak.current) : streak.title} tone={lit ? "amber" : undefined} sub={streak.line} />
      </div>
      <section className="bp-glass bp-streak" aria-label={w.streak}>
        <div>
          <Kicker>{w.streak}</Kicker>
          <b style={lit ? undefined : { color: "var(--bp-ink)" }}>{streak.title}</b>
          <p className="bp-text">{streak.line}</p>
        </div>
        <span className="bp-ico">
          <IconBolt />
        </span>
      </section>
    </>
  );
};

type Bar = { key: string; label: string; when: string; total: number };

const barsOf = (data: ProgressSummary): Bar[] => {
  if (data.range === "day") {
    return data.hours.map((h) => {
      const label = String(h.hour).padStart(2, "0");
      return { key: String(h.hour), label: [0, 6, 12, 18, 23].includes(h.hour) ? label : "\u00a0", when: `${label} h`, total: h.total };
    });
  }
  if (data.range === "year") return data.year.months.map((m) => ({ key: m.month, label: m.label.slice(0, 1), when: m.label, total: m.total }));
  return data.buckets.map((d) => ({ key: d.date, label: d.label, when: d.weekday, total: d.total }));
};

/** The rhythm of the period: one bar per day (hour, month), the best in full blue. */
export const RhythmCard = ({ data }: { data: ProgressSummary }) => {
  const w = words(PROGRESS_WORDS);
  const bars = barsOf(data);
  const max = Math.max(0, ...bars.map((b) => b.total));
  const peak = bars.find((b) => b.total > 0 && b.total === max);
  const title = rhythmTitle(data.range);
  return (
    <Card title={title} aside={w.things(data.finished)}>
      <Bars bars={bars.map((b) => ({ key: b.key, label: b.label, total: b.total, title: `${b.when}: ${b.total}` }))} label={`${title}: ${bars.map((b) => `${b.when} ${b.total}`).join(", ")}`} />
      {peak && (
        <p className="bp-text">
          {w.peakLine(peak.when, peak.total)}
          {data.range === "week" && w.bestDay}
        </p>
      )}
    </Card>
  );
};

/** One line per project: its mark and name, a bar in its colour, the count. */
export const ProjectsCard = ({ title, projects, aside, linked }: { title: string; projects: ProgressProjectCount[]; aside?: string; linked?: boolean }) => {
  const shown = projects.filter((p) => p.count > 0);
  const max = Math.max(1, ...shown.map((p) => p.count));
  if (shown.length === 0) return null;
  return (
    <Card title={title} aside={aside}>
      {shown.map((p) => {
        const inner = (
          <>
            <span className="bp-share-who">
              <ProjectLogo slug={p.slug} title={p.title} small />
              <span>{p.title}</span>
            </span>
            <span className="bp-share-track" aria-hidden>
              <i style={{ width: `${Math.max(2, Math.round((p.count / max) * 100))}%`, background: projectBrandAccent(p.slug) ?? projectColor(p.slug) }} />
            </span>
            <span className="bp-share-n">{p.count}</span>
          </>
        );
        return linked ? (
          <Link key={p.slug} to={`/progreso/proyecto/${p.slug}`} className="bp-share">
            {inner}
          </Link>
        ) : (
          <div key={p.slug} className="bp-share">
            {inner}
          </div>
        );
      })}
    </Card>
  );
};

/** The biggest win: its title, before and after, what changed; the PRs and the day stay as its quiet note. */
export const WinCard = ({ win, onSeeAll, size }: { win: ProgressWin; onSeeAll?: () => void; size?: "h120" }) => {
  const w = words(PROGRESS_WORDS);
  const prs = win.prs.slice(0, 4).map((pr) => `#${pr.number}`).join(" · ");
  const hasShots = Boolean(win.images.before || win.images.after);
  return (
    <Card title={w.biggestWin} aside={`${win.project_title} · ${w.ticketCount(win.tickets)}`}>
      <Link to={`/progreso/${win.project}/${win.key}`} className="bp-win-t">
        {win.title}
      </Link>
      {hasShots && (
        <Shots
          before={win.images.before}
          after={win.images.after}
          beforeLabel={w.before}
          afterLabel={w.after}
          beforeAlt={w.beforeAlt(win.title)}
          afterAlt={w.afterAlt(win.title)}
          size={size}
          isGif={isGif}
        />
      )}
      {win.change && (
        <p className="bp-p">
          {w.whatChanged}
          {win.change}
        </p>
      )}
      <p className="bp-text">{[prs, formatDayLong(win.day)].filter(Boolean).join(" · ")}</p>
      {onSeeAll && (
        <button type="button" className="bp-link" onClick={onSeeAll}>
          {w.seeAll}
        </button>
      )}
    </Card>
  );
};

const monthMarks = (dates: string[]): { index: number; label: string }[] => {
  const marks: { index: number; label: string }[] = [];
  let last = "";
  dates.forEach((date, index) => {
    const label = monthName(date);
    if (label && label !== last) {
      marks.push({ index: Math.floor(index / 7), label });
      last = label;
    }
  });
  if (marks.length <= 7) return marks;
  const step = Math.ceil(marks.length / 7);
  return marks.filter((_, i) => i % step === 0);
};

/** The last twelve months in cells, a week per column, brighter where more closed. */
export const YearCard = ({ data }: { data: ProgressSummary }) => {
  const w = words(PROGRESS_WORDS);
  const year = data.year;
  const max = data.heatmap.reduce((m, cell) => Math.max(m, cell.count), 0);
  const weeks = Math.max(1, Math.ceil(data.heatmap.length / 7));
  const marks = monthMarks(data.heatmap.map((cell) => cell.date));
  const level = (n: number) => (n === 0 || max === 0 ? "" : n / max > 0.66 ? "l3" : n / max > 0.33 ? "l2" : "l1");
  return (
    <section id="anio" className="bp-glass bp-card" aria-labelledby="bp-year-h">
      <div className="bp-card-h">
        <h2 id="bp-year-h">
          <Link to={`/progreso/anio/${year.year}`}>{w.yearLink(year.year)}</Link>
        </h2>
        <span className="bp-mono">{w.heatmapLabel(year.active_days)}</span>
      </div>
      <div className="bp-heat" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }} role="img" aria-label={w.heatmapLabel(year.active_days)}>
        {data.heatmap.map((cell) => (
          <span key={cell.date} className={level(cell.count)} title={cell.count ? `${cell.date}: ${cell.count}` : cell.date} />
        ))}
      </div>
      <div className="bp-heat-months" aria-hidden>
        {marks.map((mark) => (
          <span key={`${mark.index}-${mark.label}`} style={{ left: `${(mark.index / weeks) * 100}%` }}>
            {mark.label}
          </span>
        ))}
      </div>
      <p className="bp-text">
        {year.finished} {w.thingsFinished} · {w.yearLine(year.active_days, year.initiatives, year.prs)}
      </p>
    </section>
  );
};

/** Nothing closed yet. */
export const RecapEmpty = () => {
  const w = words(PROGRESS_WORDS);
  return (
    <div className="bp-empty-wrap p50">
      <Empty icon={<IconFlag />} title={w.emptyTitle} text={w.emptyLine} />
    </div>
  );
};
