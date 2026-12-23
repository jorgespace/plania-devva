import { useQuery } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import { NotesIcon, PageHead, PauseIcon, Status, WarnIcon } from "@/components/entrada/parts";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { NOVEDADES, versionLine, type ReleaseReading } from "@/lib/version";
import { ACTUALIZAR, kitFileLine, kitRoleLine, pendingKit, type UpdateReport } from "@/lib/actualizar";

// PLA-I2-17: the release notes in the owner's words (CHANGELOG.md, GET /api/release), under the version line.
// Night look (boards Novedades, NovedadesVacia): the notes and the last update side by side in glass cards; a
// version with no notes says so in the middle of the page. Styles: entrada.css (en-).

export function NovedadesPage() {
  const release = useQuery({ queryKey: ["release"], queryFn: api.releaseInfo, staleTime: 5 * 60_000 });
  const nw = words(NOVEDADES);
  return (
    <div className="en en-page">
      <div aria-hidden className="en-ground" />
      {release.isPending ? (
        <>
          <PageHead kicker={nw.kicker} title={nw.title} />
          <div className="en-news" aria-busy="true">
            <div className="en-wait" style={{ height: 260 }} />
            <div className="en-wait" style={{ height: 200 }} />
          </div>
        </>
      ) : release.isError ? (
        <>
          <PageHead kicker={nw.kicker} title={nw.title} />
          <Status tone="red" icon={<WarnIcon size={16} />}>
            {nw.error}
          </Status>
        </>
      ) : (
        <NovedadesView release={release.data} />
      )}
    </div>
  );
}

/** The reading apart from the query, so a test renders it. */
export function NovedadesView({ release }: { release: ReleaseReading }) {
  const nw = words(NOVEDADES);
  const notes = release.notes.trim();
  const update = release.last_update;
  return (
    <>
      <PageHead
        kicker={nw.kicker}
        title={nw.title}
        lead={
          <p data-version-line data-version={release.version}>
            {versionLine(release)}
          </p>
        }
      />
      {notes ? (
        <div className={update ? "en-news" : "en-news one"}>
          <div className="en-card en-notes">
            <ReactMarkdown>{release.notes}</ReactMarkdown>
          </div>
          {update ? <LastUpdate report={update} /> : null}
        </div>
      ) : (
        <>
          <div className="en-empty">
            <span className="en-empty-ic">
              <NotesIcon />
            </span>
            <h2>{nw.empty}</h2>
          </div>
          {update ? <LastUpdate report={update} /> : null}
        </>
      )}
    </>
  );
}

// PLA-I2-8: what the update to this version kept of the owner's own kit, and what to do about it.
function LastUpdate({ report }: { report: UpdateReport }) {
  const aw = words(ACTUALIZAR);
  const lines = [...report.kit_files.map((k) => ({ key: k.file, text: kitFileLine(k), todo: k.kind === "both" })), ...report.kit_roles.map((r) => ({ key: r.role, text: kitRoleLine(r), todo: true }))];
  const waiting = pendingKit(report);
  return (
    <section className="en-card en-update" data-last-update={report.to}>
      <h2>{aw.title}</h2>
      <p className="en-update-headline">{aw.headline(report)}</p>
      {waiting > 0 ? (
        <Status tone="amber" icon={<PauseIcon />}>
          {aw.hint(waiting)}
        </Status>
      ) : null}
      {lines.length === 0 ? (
        <p className="en-update-none">{aw.nothingKept}</p>
      ) : (
        <ul className="en-update-lines">
          {lines.map((l) => (
            <li key={l.key} className="en-inset" data-kit-todo={l.todo ? "1" : "0"}>
              {l.text}
            </li>
          ))}
        </ul>
      )}
      <p className="en-update-backup">{aw.backup(report.backup)}</p>
    </section>
  );
}
