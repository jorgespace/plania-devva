import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import ReactMarkdown from "react-markdown";
import { Bars, Btn, Card, Empty, Head, IconBack, IconCheck, IconInfo, IconRetry, IconWarn, KeyChip, Kicker, NightPage, Shots, Stat, Tag } from "@/components/bp-night";
import { DetailBack, useProgressScroll } from "@/components/progress/detail-frame";
import { LogEntryRow } from "@/components/progress/log-entry";
import { ProjectsCard, RhythmCard, WinCard } from "@/components/progress/recap";
import { api, ApiError } from "@/lib/api";
import { PARTS } from "@/lib/corriente-parts-words";
import { words } from "@/lib/i18n";
import { formatDay, formatDayLong, isGif } from "@/lib/progress";
import { PROGRESS_WORDS } from "@/lib/progress-words";
import type { ProgressItem, ProgressSummary } from "@/lib/types";

// Progreso's detail pages in the night look (canvas boards ProgresoDia, ProgresoAnio, ProgresoProyecto,
// ProgresoTicket, ProgresoNoCuenta).

/** "sáb 31 oct" → "31 oct", for the narrow date column. */
const shortDay = (day: string) => formatDay(day).split(" ").slice(1).join(" ");

/** What does not count, does not exist or did not open: a card with the way back. */
const Missing = ({ text, line, failed, onRetry }: { text: string; line?: string; failed?: boolean; onRetry?: () => void }) => {
  const w = words(PROGRESS_WORDS);
  const navigate = useNavigate();
  return (
    <div className="bp-missing">
      <div className="bp-glass bp-empty-card" role={failed ? "alert" : undefined}>
        <Empty icon={failed ? <IconWarn /> : <IconInfo />} tone={failed ? "red" : undefined} title={text} text={line}>
          {onRetry ? (
            <Btn tone="primary" onClick={onRetry}>
              <IconRetry size={15} />
              {words(PARTS).retry}
            </Btn>
          ) : (
            <Btn onClick={() => void navigate("/progreso")}>
              <IconBack size={15} />
              {w.backToProgress}
            </Btn>
          )}
        </Empty>
      </div>
    </div>
  );
};

const Loading = ({ label }: { label: string }) => (
  <div role="status" aria-busy="true" aria-label={label} className="bp-loading">
    <span aria-hidden className="bp-skel" style={{ width: 320, maxWidth: "100%", height: 44 }} />
    <div className="bp-grid">
      <span aria-hidden className="bp-skel" style={{ height: 260, borderRadius: 18 }} />
      <span aria-hidden className="bp-skel" style={{ height: 260, borderRadius: 18 }} />
    </div>
  </div>
);

export const ProgressDayPage = () => {
  const w = words(PROGRESS_WORDS);
  useProgressScroll();
  const { date = "" } = useParams();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const summary = useQuery({
    queryKey: ["progress", "summary", "day", date],
    queryFn: () => api.progressSummary("day", date),
    enabled: valid,
  });
  const log = useQuery({
    queryKey: ["progress", "log", date, date],
    queryFn: () => api.progressLog({ from: date, to: date }),
    enabled: valid,
  });
  if (!valid) {
    return (
      <NightPage>
        <h1 className="bp-sr">{w.noSuchDay}</h1>
        <DetailBack label={w.backToProgress} />
        <Missing text={w.noSuchDay} />
      </NightPage>
    );
  }
  const day = log.data?.days[0];
  const entries = log.data?.days.flatMap((block) => block.entries) ?? [];
  const projects = new Set(day?.entries.map((entry) => entry.project) ?? []).size;
  return (
    <NightPage>
      <DetailBack />
      <Head kicker={w.yourDay} title={formatDayLong(date)} sub={day ? w.dayHint(day.total, projects) : undefined} />
      {summary.isPending && <Loading label={w.yourDay} />}
      {summary.isError && <Missing text={w.dayFailed} failed onRetry={() => void summary.refetch()} />}
      {summary.data && (
        <div className="bp-grid side">
          <div className="bp-cards g14">
            <div className="bp-stats">
              <Stat label={w.finishedLabel} value={summary.data.finished} tone="blue" />
              <Stat label={w.prsMerged} value={summary.data.prs} />
            </div>
            {summary.data.biggest_win && <WinCard win={summary.data.biggest_win} size="h120" />}
            <RhythmCard data={summary.data} />
          </div>
          <div className="bp-cards">
            {entries.length > 0 && (
              <div className="bp-glass">
                <ul className="bp-rows tight">
                  {entries.map((entry) => (
                    <LogEntryRow key={entry.id} entry={entry} q="" />
                  ))}
                </ul>
              </div>
            )}
            {log.data && entries.length === 0 && (
              <div className="bp-glass bp-empty-card">
                <Empty icon={<IconInfo />} title={w.nothingThatDay} heading="h3" />
              </div>
            )}
          </div>
        </div>
      )}
    </NightPage>
  );
};

export const ProgressYearPage = () => {
  const w = words(PROGRESS_WORDS);
  useProgressScroll();
  const { year = "" } = useParams();
  const ok = /^\d{4}$/.test(year);
  const summary = useQuery({
    queryKey: ["progress", "summary", "year", year],
    queryFn: () => api.progressSummary("year", `${year}-07-01`),
    enabled: ok,
  });
  if (!ok) {
    return (
      <NightPage>
        <h1 className="bp-sr">{w.noSuchYear}</h1>
        <DetailBack label={w.backToProgress} />
        <Missing text={w.noSuchYear} />
      </NightPage>
    );
  }
  return (
    <NightPage>
      <h1 className="bp-sr">{w.yourYear(year)}</h1>
      <DetailBack side={<p className="bp-text">{w.onlyYou}</p>} />
      {summary.isPending && <Loading label={w.yourYear(year)} />}
      {summary.isError && <Missing text={w.openFailed} failed onRetry={() => void summary.refetch()} />}
      {summary.data && <YearBody data={summary.data} />}
    </NightPage>
  );
};

const YearBody = ({ data }: { data: ProgressSummary }) => {
  const w = words(PROGRESS_WORDS);
  const year = data.year;
  const best = year.project_of_year;
  return (
    <>
      <div className="bp-grid">
        <section className="bp-glass bp-card lit bp-year-card" aria-label={w.yearInPlania(year.year)}>
          <Kicker>{w.yearInPlania(year.year)}</Kicker>
          <span className="bp-year-n">{year.finished}</span>
          <span className="bp-year-t">{w.thingsFinishedDot}</span>
          <div className="bp-tags">
            <Tag tone="blue">
              {year.active_days} {w.activeDays}
            </Tag>
            <Tag tone="violet">
              {year.initiatives} {w.initiatives.toLowerCase()}
            </Tag>
            <Tag tone="green">
              {year.prs} {w.prs}
            </Tag>
          </div>
        </section>
        <div className="bp-cards">
          <Card title={w.records}>
            <div>
              <div className="bp-rec">
                <Kicker>{w.streak}</Kicker>
                <span>
                  {w.bestStreakLabel}
                  {w.days(year.best_streak)}
                </span>
              </div>
              {year.best_day && (
                <div className="bp-rec">
                  <Kicker>{w.dayLabel}</Kicker>
                  <span>
                    {w.bestDayLabel}
                    {w.dayCount(formatDay(year.best_day.date), year.best_day.count)}
                  </span>
                </div>
              )}
              <div className="bp-rec">
                <Kicker>{w.bugs}</Kicker>
                <span>
                  {w.bugsSquashed}
                  {year.bugs}
                </span>
              </div>
            </div>
          </Card>
          {data.biggest_win && (
            <Card title={w.biggestWin} aside={data.biggest_win.project_title}>
              <Link to={`/progreso/${data.biggest_win.project}/${data.biggest_win.key}`} className="bp-win-t">
                {data.biggest_win.title}
              </Link>
              <p className="bp-text">
                {w.ticketCount(data.biggest_win.tickets)} · {formatDayLong(data.biggest_win.day)}
              </p>
            </Card>
          )}
        </div>
      </div>
      <Card title={w.monthsTitle}>
        <Bars
          bars={year.months.map((m) => ({ key: m.month, label: m.label.slice(0, 1), total: m.total, title: `${m.label}: ${m.total}` }))}
          label={`${w.monthsTitle}: ${year.months.map((m) => `${m.label} ${m.total}`).join(", ")}`}
          height="h170"
          counts
          small
        />
      </Card>
      <ProjectsCard title={w.projectOfYear} aside={best ? `${best.title} · ${w.thingsCount(best.count)}` : w.noneYet} projects={year.by_project} linked />
    </>
  );
};

export const ProgressProjectPage = () => {
  const w = words(PROGRESS_WORDS);
  useProgressScroll();
  const { slug = "" } = useParams();
  const summary = useQuery({
    queryKey: ["progress", "summary", "year", "now"],
    queryFn: () => api.progressSummary("year"),
  });
  const year = summary.data?.year.year;
  const log = useQuery({
    queryKey: ["progress", "log", "project", slug, year ?? 0],
    queryFn: () => api.progressLog({ from: `${year}-01-01`, to: `${year}-12-31`, project: slug }),
    enabled: slug.length > 0 && year !== undefined,
  });
  const project = summary.data?.year.by_project.find((item) => item.slug === slug);
  const best = summary.data?.year.project_of_year;
  const all = log.data?.counts.all ?? project?.count ?? 0;
  if (summary.data && !project) {
    return (
      <NightPage>
        <h1 className="bp-sr">{w.notInYear}</h1>
        <DetailBack label={w.backToProgress} />
        <Missing text={w.notInYear} line={w.noneYet} />
      </NightPage>
    );
  }
  return (
    <NightPage>
      <DetailBack />
      <Head
        kicker={year ? w.historyOf(year) : w.history}
        title={project?.title ?? slug}
        sub={project ? [best?.slug === slug ? w.projectOfYear : null, w.thingsCount(all)].filter(Boolean).join(" · ") : undefined}
      />
      {(summary.isPending || (Boolean(project) && log.isPending)) && <Loading label={w.history} />}
      {summary.isError && <Missing text={w.openFailed} failed onRetry={() => void summary.refetch()} />}
      {summary.data && project && log.data && <ProjectBody slug={slug} summary={summary.data} counts={log.data.counts} />}
    </NightPage>
  );
};

const ProjectBody = ({ slug, summary, counts }: { slug: string; summary: ProgressSummary; counts: Record<string, number> }) => {
  const w = words(PROGRESS_WORDS);
  const months = summary.year.months;
  const marks = summary.year.highlights.filter((item) => item.project === slug);
  const title = summary.year.by_project.find((item) => item.slug === slug)?.title ?? slug;
  const bars = months.map((m) => ({ key: m.month, label: m.label.slice(0, 1), total: m.by_project.find((p) => p.slug === slug)?.count ?? 0, title: m.label }));
  const others = summary.year.by_project.filter((item) => item.count > 0);
  return (
    <>
      <div className="bp-stats">
        <Stat label={w.finishedLabel} value={counts.all ?? 0} tone="blue" />
        <Stat label={w.bugs} value={counts.bug ?? 0} />
        <Stat label={w.prs} value={counts.pr ?? 0} />
        <Stat label={w.initiatives} value={counts.initiative ?? 0} />
      </div>
      <div className="bp-grid wide-left">
        <Card title={w.monthByMonth}>
          <Bars bars={bars.map((b) => ({ ...b, title: `${b.title}: ${b.total}` }))} label={`${w.monthByMonth} · ${title}: ${bars.map((b) => `${b.title} ${b.total}`).join(", ")}`} height="h180" counts small />
        </Card>
        <Card title={w.milestones} aside={marks.length ? String(marks.length) : undefined}>
          {marks.length === 0 ? (
            <p className="bp-text">{w.noMilestones}</p>
          ) : (
            <ul className="bp-rows bare">
              {marks.map((mark) => (
                <li key={mark.key}>
                  <div className="bp-row r48">
                    <span className="bp-when">{shortDay(mark.day)}</span>
                    <span className="bp-row-x">
                      <Link to={`/progreso/${mark.project}/${mark.key}`}>{mark.title}</Link>
                      {mark.change && mark.change !== mark.title && <span className="bp-row-s bp-block">{mark.change}</span>}
                    </span>
                    <Tag tone="green">{w.closed}</Tag>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {others.length > 1 && (
        <nav className="bp-filter" aria-label={w.projectLabel}>
          <Kicker>{w.projectLabel}</Kicker>
          {others.map((item) => (
            <Link key={item.slug} to={`/progreso/proyecto/${item.slug}`} className="bp-pill" aria-current={item.slug === slug ? "page" : undefined}>
              {item.title}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
};

export const ProgressItemPage = () => {
  const w = words(PROGRESS_WORDS);
  useProgressScroll();
  const { slug = "", key = "" } = useParams();
  const item = useQuery({
    queryKey: ["progress", "item", slug, key],
    queryFn: () => api.progressItem(slug, key),
    retry: false,
  });
  const notCounted = item.error instanceof ApiError && item.error.status === 404;
  return (
    <NightPage>
      {item.isPending && (
        <>
          <DetailBack />
          <Loading label={key} />
        </>
      )}
      {item.isError && (
        <>
          <h1 className="bp-sr">{notCounted ? w.notCounted : w.openFailed}</h1>
          <DetailBack label={w.backToProgress} />
          <Missing text={notCounted ? w.notCounted : w.openFailed} line={notCounted ? w.notCountedLine : undefined} failed={!notCounted} onRetry={notCounted ? undefined : () => void item.refetch()} />
        </>
      )}
      {item.data && <ItemBody item={item.data} />}
    </NightPage>
  );
};

const ItemBody = ({ item }: { item: ProgressItem }) => {
  const w = words(PROGRESS_WORDS);
  const when = item.day ? `${formatDayLong(item.day)}${item.time ? `, ${item.time}` : ""}` : w.noCloseDate;
  const sub = [item.day ? w.closed : null, when, item.kind === "initiative" && item.child_total > 0 ? w.tickets(item.child_done, item.child_total) : null].filter(Boolean).join(" · ");
  return (
    <>
      <DetailBack />
      <Head kicker={`${item.type_label} ${item.key} · ${item.project_title}`} title={item.title} sub={sub} />
      {item.summary && item.summary !== item.title && <p className="bp-p bp-lead">{item.summary}</p>}
      <div className="bp-grid wide-left">
        <div className="bp-cards">
          {(item.images.before || item.images.after) && (
            <Card title={w.beforeAndAfter}>
              <Shots
                before={item.images.before}
                after={item.images.after}
                beforeLabel={w.before}
                afterLabel={w.after}
                beforeAlt={w.beforeAlt(item.title)}
                afterAlt={w.afterAlt(item.title)}
                size="h220"
                isGif={isGif}
              />
            </Card>
          )}
          {item.change && (
            <Card title={w.whatChangedTitle}>
              <p className="bp-p">{item.change}</p>
              {item.doc && (
                <div className="bp-doc">
                  <ReactMarkdown>{item.doc}</ReactMarkdown>
                </div>
              )}
            </Card>
          )}
        </div>
        <div className="bp-cards">
          {item.kind === "initiative" && (
            <Card title={w.ticketsTitle} aside={w.tickets(item.child_done, item.child_total)}>
              <div className="bp-glass">
                <ul className="bp-rows inner">
                  {item.children.map((child) => (
                    <li key={child.key}>
                      <div className="bp-row r52 keep">
                        <KeyChip to={`/progreso/${item.project}/${child.key}`}>{child.key}</KeyChip>
                        <span className="bp-row-x">
                          <Link to={`/progreso/${item.project}/${child.key}`}>{child.title}</Link>
                          {child.summary && child.summary !== child.title && <span className="bp-row-s bp-block">{child.summary}</span>}
                        </span>
                        {child.pr_number && <span className="bp-mono">#{child.pr_number}</span>}
                        {child.status === "Done" ? (
                          <span className="bp-ico ok">
                            <IconCheck />
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
          {item.prs.length > 0 && (
            <Card title={w.pullRequests} aside={String(item.prs.length)}>
              <ul className="bp-rows bare">
                {item.prs.map((pr) => (
                  <li key={pr.number}>
                    <a href={pr.url} target="_blank" rel="noreferrer" className="bp-row r40 bp-pr">
                      <span className="bp-mono soft">
                        #{pr.number}
                      </span>
                      <span className="bp-row-x">{pr.title}</span>
                      <span aria-hidden className="bp-link">
                        ↗
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {item.timeline.length > 0 && (
            <Card title={w.timeline}>
              <div>
                {item.timeline.map((step, index) => (
                  <div key={`${step.day}-${step.time}-${index}`} className="bp-step">
                    <span className="bp-when">{shortDay(step.day)}</span>
                    <span aria-hidden className="bp-dot" />
                    <span className="bp-step-x">
                      {step.label}
                      {step.text && <small>{step.text}</small>}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}
          {item.parent && (
            <Link to={`/progreso/${item.project}/${item.parent.key}`} className="bp-link">
              {w.initiative(item.parent.key, item.parent.title)}
            </Link>
          )}
        </div>
      </div>
    </>
  );
};
