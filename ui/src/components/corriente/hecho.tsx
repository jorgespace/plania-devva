// PLA-I64-6 (PLA-IDEA28, board B3): Hecho, what happened day by day: steps done per day for 14 days, the initiatives
// closed, and a summary per day capped at a few titles (the rest counted); «Ver antes» walks back 14 days at a time.
// PLA-135: it lived beside Archivo; Archivo is gone and Hecho opens from Todo as before.
// Redesign (canvas «Todo, Mapa y Marca redesign», boards TodoHecho, TodoHechoAntes, TodoHechoVacio): night blue, a
// pill back to Todo, the bars and the closed initiatives as cards on the left, «Día por día» as one card on the right:
// a sentence per day saying what its steps belonged to, and each step as a chip that opens it.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Check, ChevronLeft, History } from "lucide-react";
import { api, type OrgProject } from "@/lib/api";
import { ReadError } from "./parts";
import { LOCALE } from "@/lib/locale";
import { words } from "@/lib/i18n";
import { HECHO_WORDS } from "@/lib/hecho-words";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
const dayShort = (iso: string | null, timeZone?: string) => (iso ? new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", timeZone }).format(new Date(iso)).replace(".", "") : "");
const ymd = (d: string) => new Date(`${d}T12:00:00Z`);

export type HechoLinks = { iniciativa: (key: string) => string; paso: (key: string) => string; antes: (hasta: string) => string; ahora: string; todo?: string };

export const HechoView = ({ p, hasta, links, timeZone }: { p: OrgProject; hasta: string | null; links: HechoLinks; timeZone?: string }) => {
  const q = useQuery({ queryKey: ["hecho", p.slug, hasta ?? ""], queryFn: () => api.hecho(p.slug, hasta), staleTime: 30_000 });
  const w = words(HECHO_WORDS);
  const today = !hasta;
  const top = (
    <div className="td-hecho-top">
      {links.todo && (
        <Link className="td-pill" to={links.todo} data-control="hecho-volver">
          <ChevronLeft size={15} aria-hidden />
          {w.back}
        </Link>
      )}
      <span className="td-flex" />
      {!today && (
        <Link className="td-b sm" to={links.ahora} data-control="ver-ultimos">
          {w.backToLatest}
        </Link>
      )}
    </div>
  );
  if (q.isError)
    return (
      <div className="td-hecho td-hecho-page nv-page">
        {top}
        <ReadError what={w.readDone} onRetry={() => void q.refetch()} />
      </div>
    );
  if (!q.data)
    return (
      <div className="td-hecho td-hecho-page nv-page">
        {top}
        <div className="td-skel td-hecho-skel" role="status" aria-busy="true" aria-label={w.readingDone} />
      </div>
    );
  const h = q.data;
  // Every day of the window, oldest first, for the bars.
  const span: { day: string; n: number }[] = [];
  for (let d = ymd(h.from); d <= ymd(h.to); d = new Date(d.getTime() + 86_400_000)) {
    const k = d.toISOString().slice(0, 10);
    span.push({ day: k, n: h.days.find((x) => x.day === k)?.n ?? 0 });
  }
  const max = Math.max(1, ...span.map((d) => d.n));
  const fromPedido = h.initiatives.filter((i) => i.origin === "owner").length;
  const short = (d: string) => dayShort(`${d}T12:00:00Z`, "UTC").toLowerCase();
  const sentence = w.summary({ total: h.total, today, from: short(h.from), to: short(h.to), initiatives: h.initiatives.length, fromPedido });
  // An initiative's title from its key: the closed ones here, the open and done ones the project page already read.
  const titles = new Map<string, string>();
  for (const i of [...(p.tablero?.initiatives ?? []), ...(p.tablero?.done_initiatives ?? []), ...h.initiatives]) titles.set(i.key, i.title);
  const headOf = (day: string) => (day === h.to && today ? w.todayWord : short(day));
  return (
    <div className="td-hecho td-hecho-page nv-page" data-hecho={p.slug} data-desde={h.from}>
      {top}
      <div className="td-hecho-cols">
        <div className="td-hecho-left">
          <header className="td-hecho-head">
            <h2>{w.doneTitle(p.title)}</h2>
            <p>{sentence}</p>
          </header>
          <figure className="td-card td-hecho-chart">
            <figcaption className="td-sect">
              {w.perDay}
              {today && <span className="td-hecho-hoy">{w.perDayToday}</span>}
            </figcaption>
            <div className="td-hecho-bars" role="img" aria-label={w.perDayAria(span.map((d) => `${short(d.day)} ${d.n}`).join(", "))}>
              {span.map((d, i) => (
                <span key={d.day} className="td-hecho-bar">
                  <b>{d.n || ""}</b>
                  <i className={cls(d.n === 0 && "z", today && i === span.length - 1 && "hoy")} style={{ height: d.n ? Math.round((d.n / max) * 62) + 6 : 3 }} />
                </span>
              ))}
            </div>
            <div className="td-hecho-ends" aria-hidden>
              <span>{short(h.from)}</span>
              <span>{short(h.to)}</span>
            </div>
          </figure>
          <section className="td-hecho-closed" aria-label={w.closed} data-cerradas={h.initiatives.length}>
            <h3 className="td-sect">{h.initiatives.length ? w.closedCount(h.initiatives.length) : w.closed}</h3>
            {h.initiatives.length === 0 ? (
              <p className="td-hecho-none">{w.noneClosed}</p>
            ) : (
              <ul>
                {h.initiatives.slice(0, 6).map((i) => (
                  <li key={i.key}>
                    <Link to={links.iniciativa(i.key)} className="td-card td-hecho-ini" data-cerrada={i.key}>
                      <span className="td-hecho-ini-d">
                        <i aria-hidden />
                        {w.doneOn(dayShort(i.done_at, timeZone).toLowerCase())}
                      </span>
                      <b>{i.title}</b>
                      <span className="td-hecho-ini-m">
                        <span>{w.stepsWord(i.steps)}</span>
                        {i.origin === "owner" && <span className="amber">{w.yourRequest}</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section className="td-card td-hecho-days" aria-label={w.dayByDay} data-dias={h.days.length}>
          <h3 className="td-sect">{w.dayByDay}</h3>
          {h.days.length === 0 ? (
            <p className="td-hecho-none big">{w.nothingLanded}</p>
          ) : (
            <ol>
              {h.days.slice(0, 5).map((d) => (
                <li key={d.day} className="td-hecho-day" data-dia={d.day}>
                  <span className="td-hecho-day-h">{w.dayHead2(headOf(d.day), d.n)}</span>
                  <span className="td-hecho-day-b">
                    <span className="td-hecho-day-t">
                      {w.daySentence({ n: d.n, parents: d.steps.map((s) => (s.parent ? (titles.get(s.parent) ?? s.parent) : null)), closed: d.initiatives.map((i) => i.title), prs: d.prs })}
                      {d.more > 0 ? w.more(d.more) : ""}
                    </span>
                    <span className="td-hecho-chips">
                      {d.steps.map((s) => (
                        <Link key={s.key} to={links.paso(s.key)} className="td-hecho-chip" data-paso={s.key}>
                          <Check size={12} aria-hidden />
                          {s.title}
                        </Link>
                      ))}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
          {h.before && (
            <div className="td-hecho-nav">
              <Link className="td-b sm" to={links.antes(h.before)} data-control="ver-antes">
                <History size={15} aria-hidden />
                {w.before(short(h.from))}
              </Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
