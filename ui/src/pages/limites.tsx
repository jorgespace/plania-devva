import { useQuery } from "@tanstack/react-query";
import { TriangleAlertIcon, XIcon } from "lucide-react";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { LIMITS_WORDS, type LimitsPage } from "@/lib/limites";

// PLA-I2-7: what the team may never do, what only the owner does, where agents work, what leaves the machine and
// what the rules cannot stop. Built by GET /api/limits from the real rules; words in lib/limites.ts.
// Night look (boards Limites, Limites2, LimitesError): every rule a glass card with its red cross, two columns; the
// other four parts as cards below. Styles in maquina-night.css, under .mqn.

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mqn-card mqn-sec">
      <h2 className="mqn-h3">{title}</h2>
      {children}
    </section>
  );
}

export function LimitesPage() {
  const w = words(LIMITS_WORDS);
  const page = useQuery({ queryKey: ["limits"], queryFn: () => api.limits(), staleTime: 5 * 60_000 });
  return (
    <div className="mqn mqn-page nv-page">
      <header className="mqn-head">
        <div>
          <span className="mqn-cap">{w.kicker}</span>
          <h1 className="mqn-title">{w.link}</h1>
          {!page.isError && <p className="mqn-lead">{w.intro}</p>}
        </div>
      </header>
      {page.isPending ? (
        <div className="mqn-col" style={{ gap: 14 }} role="status" aria-busy="true" aria-label={w.link}>
          <span className="mqn-skel" style={{ width: 360, maxWidth: "100%", height: 24 }} />
          <div className="mqn-grid2">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="mqn-skel" style={{ height: 150, borderRadius: 18 }} />
            ))}
          </div>
        </div>
      ) : page.isError ? (
        <div className="mqn-state" style={{ padding: "80px 0" }} role="alert">
          <i className="red" aria-hidden>
            <TriangleAlertIcon />
          </i>
          <h2>{w.failed}</h2>
        </div>
      ) : (
        <LimitesView page={page.data} />
      )}
    </div>
  );
}

/** The page apart from the query, so a test renders it from limitsPage(). */
export function LimitesView({ page }: { page: LimitsPage }) {
  const w = words(LIMITS_WORDS);
  return (
    <>
      <h2 className="mqn-h3 big">{w.neverTitle}</h2>
      <div className="mqn-grid2" style={{ gap: 14 }}>
        {page.never.map((g) => (
          <article key={g.id} className="mqn-card mqn-rule" data-limit-group={g.id}>
            <div className="mqn-row top" style={{ gap: 10 }}>
              <XIcon aria-hidden />
              <b>{g.title}</b>
            </div>
            {g.extra ? <p className="extra">{g.extra}</p> : null}
            <p className="mqn-txt">{g.lead}</p>
            {g.items.length > 0 && (
              <ul>
                {g.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>

      <div className="mqn-grid2" style={{ gap: 14 }}>
        <Section title={w.ownerTitle}>
          <ul className="mqn-ulist">
            {page.owner_only.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Section>

        <Section title={w.whereTitle}>
          {page.where.map((line) => (
            <p key={line} className="mqn-txt" style={{ fontSize: 13.5 }}>
              {line}
            </p>
          ))}
        </Section>

        <Section title={w.outboundTitle}>
          <ul className="mqn-list">
            {page.outbound.map((o) => (
              <li key={o.id} className="mqn-erow" data-outbound={o.id}>
                <span className="mqn-cap">{o.name}</span>
                <div>
                  <span>{o.sentence}</span>
                  {o.status ? (
                    <span className="mqn-note" data-outbound-status>
                      {o.status}
                    </span>
                  ) : null}
                </div>
                {o.optional ? <span className="mqn-chip">{w.optional}</span> : null}
              </li>
            ))}
          </ul>
        </Section>

        <Section title={w.cannotTitle}>
          <div className="mqn-col" style={{ gap: 10 }} data-limits-honest>
            {page.cannot.map((line) => (
              <p key={line} className="mqn-txt" style={{ fontSize: 13.5 }}>
                {line}
              </p>
            ))}
          </div>
        </Section>
      </div>
    </>
  );
}
