// One closed thing in the log, in the night look (canvas boards ProgresoBitacora, ProgresoDia): its key, its title
// (a link to its page) and what kind of close it was; under it, when the log has them, what changed, the before and
// after, an initiative's tickets and its pull requests.
import { Link } from "react-router";
import { IconCheck, KeyChip, Shots } from "@/components/bp-night";
import { words } from "@/lib/i18n";
import { PROGRESS_WORDS } from "@/lib/progress-words";
import { isGif } from "@/lib/progress";
import type { ProgressLogEntry } from "@/lib/types";

type Props = { entry: ProgressLogEntry; q: string; showTime?: boolean };

const Mark = ({ text, q }: { text: string; q: string }) => {
  const needle = q.trim();
  if (needle.length < 2) return <>{text}</>;
  const lower = text.toLowerCase();
  const n = needle.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const at = lower.indexOf(n, cursor);
    if (at < 0) {
      parts.push(text.slice(cursor));
      break;
    }
    if (at > cursor) parts.push(text.slice(cursor, at));
    parts.push(
      <mark key={at} className="bp-mark">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    cursor = at + needle.length;
  }
  return <>{parts}</>;
};

export const LogEntryRow = ({ entry, q, showTime = true }: Props) => {
  const w = words(PROGRESS_WORDS);
  const showChange = entry.change.trim() && entry.change.trim() !== entry.summary.trim();
  const hasShots = Boolean(entry.images.before || entry.images.after);
  const isInitiative = entry.kind === "initiative" && entry.child_total > 0;
  const more = showChange || hasShots || isInitiative || entry.prs.length > 0;
  return (
    <li>
      <div className="bp-row r52">
        {entry.key ? <KeyChip to={`/progreso/${entry.project}/${entry.key}`}>{entry.key}</KeyChip> : null}
        <span className="bp-row-x">
          {entry.key ? (
            <Link to={`/progreso/${entry.project}/${entry.key}`}>
              <Mark text={entry.title} q={q} />
            </Link>
          ) : (
            <Mark text={entry.title} q={q} />
          )}
          {entry.summary && entry.summary !== entry.title && <span className="bp-row-s bp-block">{entry.summary}</span>}
        </span>
        <span className="bp-row-r">
          {isInitiative ? `${entry.type_label} · ${w.tickets(entry.child_done, entry.child_total)}` : entry.type_label}
          {showTime && entry.time ? (
            <>
              {" · "}
              <time dateTime={entry.at}>{entry.time}</time>
            </>
          ) : null}
        </span>
      </div>
      {more && (
        <div className="bp-row-more flush">
          {showChange && (
            <p className="bp-text">
              {w.whatChanged}
              {entry.change}
            </p>
          )}
          {hasShots && (
            <Shots
              before={entry.images.before}
              after={entry.images.after}
              beforeLabel={w.before}
              afterLabel={w.after}
              beforeAlt={`${w.before}: ${entry.title}`}
              afterAlt={`${w.after}: ${entry.title}`}
              size="h120"
              isGif={isGif}
            />
          )}
          {isInitiative && (
            <ul className="bp-kids">
              {entry.children.map((child) => (
                <li key={child.key} className="bp-kid">
                  {child.status === "Done" ? <IconCheck size={14} /> : <span className="bp-dot" aria-hidden />}
                  <span className="bp-grow">{child.title}</span>
                  {child.pr_number && <span className="bp-mono">#{child.pr_number}</span>}
                </li>
              ))}
            </ul>
          )}
          {entry.prs.length > 0 && (
            <p className="bp-text bp-prs">
              {entry.prs.map((pr) => (
                <a key={pr.number} href={pr.url} target="_blank" rel="noreferrer" className="bp-link">
                  PR #{pr.number} ↗
                </a>
              ))}
            </p>
          )}
        </div>
      )}
    </li>
  );
};
