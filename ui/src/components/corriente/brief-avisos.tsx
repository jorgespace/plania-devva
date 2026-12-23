// PLA-379: what Asistente tells the owner, inside the Brief (it had a page of its own): what its two-hour check found, what
// «Mandar a Plania» left, and where a request without a project went. Read only: a request goes in Pedir and a question
// in Te toca. Opening it marks the notices as read (GET /api/threads/:id does).
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type ThreadMessage } from "@/lib/api";
import type { BriefLanguage } from "@/lib/brief";
import { avisosOf } from "@/lib/brief-avisos";
import { BRIEF_PAGE_WORDS } from "@/lib/brief-words";
import { hrefOf } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { waitsOnOwner } from "@/lib/org";
import { plainWords } from "@/lib/plain-words";
import { ago } from "@/lib/time";

export function AvisosList({ messages, language, now }: { messages: ThreadMessage[]; language: BriefLanguage; now: number }) {
  const w = words(BRIEF_PAGE_WORDS, language);
  const list = avisosOf(messages);
  if (!list.length) return <p className="cor-bf-menu-none">{w.noAvisos}</p>;
  return (
    <ol className="cor-bf-avisos" tabIndex={0} aria-label={w.avisosMenu}>
      {list.map((m) => (
        <li key={m.id} data-aviso={m.id}>
          <time dateTime={m.at}>{ago(m.at, now)}</time>
          <p>{plainWords(m.body, language)}</p>
          {(m.question_id || waitsOnOwner(m)) && (
            <Link className="cor-inline" to={hrefOf({ view: "tetoca" })}>
              {w.avisosTeToca}
            </Link>
          )}
        </li>
      ))}
    </ol>
  );
}

export function Avisos({ threadId, language, now }: { threadId: string; language: BriefLanguage; now: number }) {
  const w = words(BRIEF_PAGE_WORDS, language);
  const client = useQueryClient();
  const thread = useQuery({ queryKey: ["thread", threadId], queryFn: () => api.thread(threadId) });
  // The server marked them read: the count on the button is asked again.
  useEffect(() => {
    if (thread.dataUpdatedAt) void client.invalidateQueries({ queryKey: ["company"] });
  }, [client, thread.dataUpdatedAt]);
  if (thread.data) return <AvisosList messages={thread.data.messages} language={language} now={now} />;
  return (
    <p className="cor-bf-menu-none" role="status">
      {thread.isError ? w.avisosFailed : w.avisosLoading}
    </p>
  );
}
