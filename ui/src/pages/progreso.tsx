import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Btn, Empty, Head, IconRetry, IconWarn, NightPage, Seg } from "@/components/bp-night";
import { useProgressScroll } from "@/components/progress/detail-frame";
import { LogList } from "@/components/progress/log-list";
import { ProjectsCard, RecapEmpty, RecapNumbers, RhythmCard, WinCard, YearCard } from "@/components/progress/recap";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { cosasCaption, monthSpan, parseRange } from "@/lib/progress";
import { PROGRESS_WORDS } from "@/lib/progress-words";
import type { ProgressLog, ProgressRange, ProgressSummary } from "@/lib/types";

// Progreso in the night look (canvas boards Progreso, ProgresoBitacora, ProgresoVacio, MovilProgreso).

const RANGES: { id: ProgressRange; label: "today" | "week" | "year" }[] = [
  { id: "day", label: "today" },
  { id: "week", label: "week" },
  { id: "year", label: "year" },
];

const isEmpty = (data: ProgressSummary): boolean =>
  data.finished === 0 && data.year.finished === 0 && data.streak.current === 0;

const setParam = (params: URLSearchParams, key: string, value: string) => {
  const copy = new URLSearchParams(params);
  if (value) copy.set(key, value);
  else copy.delete(key);
  return copy;
};

/** "SEMANA 51 · 14 DIC – 20 DIC" reads as a sentence under the title. */
const sentence = (label: string) => {
  const lower = label.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
};

export const ProgresoPage = () => {
  const w = words(PROGRESS_WORDS);
  useProgressScroll();
  const [params, setParams] = useSearchParams();
  const range = parseRange(params.get("range"));
  const date = params.get("date") ?? undefined;
  const summary = useQuery({
    queryKey: ["progress", "summary", range, date ?? ""],
    queryFn: () => api.progressSummary(range, date),
  });

  const handleRange = (next: ProgressRange) => {
    const copy = new URLSearchParams(params);
    if (next === "week") copy.delete("range");
    else copy.set("range", next);
    setParams(copy, { replace: true });
  };

  const handleSeeAll = () => {
    document.getElementById("bitacora")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const data = summary.data;
  const empty = data ? isEmpty(data) : false;
  const full = data && !empty;
  const seg = <Seg label={w.rangeLabel} value={range} options={RANGES.map((r) => ({ id: r.id, label: w[r.label] }))} onChange={handleRange} />;

  return (
    <NightPage className={`bp-progreso${full ? "" : " empty"}`}>
      <Head
        kicker={w.pageTitle}
        title={full ? `${data.finished} ${cosasCaption(data.finished, 0)}` : w.pageTitle}
        sub={full ? `${sentence(data.label)} · ${w.projectsCount(data.projects_touched)}` : undefined}
        side={seg}
      />
      {summary.isPending && (
        <div role="status" aria-busy="true" aria-label={w.pageTitle} className="bp-loading">
          <div className="bp-stats">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} aria-hidden className="bp-skel" style={{ flex: 1, height: 92, borderRadius: 18 }} />
            ))}
          </div>
          <div className="bp-grid">
            <span aria-hidden className="bp-skel" style={{ height: 240, borderRadius: 18 }} />
            <span aria-hidden className="bp-skel" style={{ height: 240, borderRadius: 18 }} />
          </div>
        </div>
      )}
      {summary.isError && !data && (
        <div className="bp-empty-wrap p30" role="alert">
          <Empty icon={<IconWarn />} tone="red" title={w.loadFailed}>
            <Btn tone="primary" onClick={() => void summary.refetch()}>
              <IconRetry />
              {w.retry}
            </Btn>
          </Empty>
        </div>
      )}
      {data && empty && <RecapEmpty />}
      {full && (
        <>
          <RecapNumbers data={data} />
          <Btn wide className="bp-see-all" onClick={handleSeeAll}>
            {w.seeAll}
          </Btn>
          <div className="bp-grid">
            <div className="bp-cards">
              <RhythmCard data={data} />
              <ProjectsCard title={w.byProjectTitle} projects={data.by_project} />
            </div>
            {data.biggest_win && (
              <div className="bp-cards">
                <WinCard win={data.biggest_win} onSeeAll={handleSeeAll} />
              </div>
            )}
          </div>
          <YearCard data={data} />
          <Bitacora summary={data} />
        </>
      )}
    </NightPage>
  );
};

const Bitacora = ({ summary }: { summary: ProgressSummary }) => {
  const w = words(PROGRESS_WORDS);
  const [params, setParams] = useSearchParams();
  const month = params.get("mes");
  const project = params.get("proyecto") ?? "";
  const type = params.get("tipo") ?? "";
  const q = params.get("q") ?? "";
  const span = month && /^\d{4}-\d{2}$/.test(month) ? monthSpan(month) : { from: summary.from, to: summary.to };
  const log = useQuery({
    queryKey: ["progress", "log", span.from, span.to, project, type, q],
    queryFn: () => api.progressLog({ from: span.from, to: span.to, project: project || undefined, type: type || undefined, q: q || undefined }),
  });
  const [stamp, setStamp] = useState(`${span.from}|${span.to}|${project}|${type}|${q}`);
  const [older, setOlder] = useState<ProgressLog["days"]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const key = `${span.from}|${span.to}|${project}|${type}|${q}`;
  if (stamp !== key) {
    setStamp(key);
    setOlder([]);
    setCursor(undefined);
  }

  const handleMore = async () => {
    const next = cursor === undefined ? log.data?.next_cursor : cursor;
    if (!next || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.progressLog({
        from: span.from,
        to: span.to,
        project: project || undefined,
        type: type || undefined,
        q: q || undefined,
        cursor: next,
      });
      setOlder((prev) => [...prev, ...page.days]);
      setCursor(page.next_cursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const view = log.data
    ? { ...log.data, days: [...log.data.days, ...older], next_cursor: cursor === undefined ? log.data.next_cursor : cursor }
    : null;
  const projects = summary.year.by_project.filter((item) => item.count > 0);

  return (
    <>
      {log.isPending && <span aria-hidden className="bp-skel" style={{ height: 320, borderRadius: 18 }} />}
      {log.isError && !log.data && (
        <div className="bp-empty-wrap p30" role="alert">
          <Empty icon={<IconWarn />} tone="red" title={w.logFailed}>
            <Btn onClick={() => void log.refetch()}>
              <IconRetry />
              {w.retry}
            </Btn>
          </Empty>
        </div>
      )}
      {view && (
        <LogList
          log={view}
          projects={projects}
          today={summary.today}
          project={project}
          type={type}
          q={q}
          month={month}
          loadingMore={loadingMore}
          onProject={(slug) => setParams(setParam(params, "proyecto", slug), { replace: true })}
          onType={(next) => setParams(setParam(params, "tipo", next), { replace: true })}
          onSearch={(next) => setParams(setParam(params, "q", next.slice(0, 80)), { replace: true })}
          onMonth={(next) => setParams(setParam(params, "mes", next ?? ""), { replace: true })}
          onMore={handleMore}
          onClear={() => {
            const copy = new URLSearchParams(params);
            copy.delete("q");
            copy.delete("tipo");
            copy.delete("proyecto");
            setParams(copy, { replace: true });
          }}
        />
      )}
    </>
  );
};
