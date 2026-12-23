import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Btn, Empty, Head, IconCheck, IconNext, IconRetry, IconTarget, IconWarn, KeyChip, Kicker, NightPage, ProjectLogo, Tag } from "@/components/bp-night";
import { HechoForm } from "@/components/hecho";
import { ReleaseRow } from "@/components/release-step";
import { DelegadaBadge } from "@/components/delegada-badge";
import { DelegationSwitch } from "@/components/delegation-switch";
import { api } from "@/lib/api";
import { PARTS } from "@/lib/corriente-parts-words";
import { words } from "@/lib/i18n";
import { actionWord, waitText } from "@/lib/inbox";
import { INBOX_PAGE } from "@/lib/inbox-words";
import { RESUME } from "@/lib/resume-words";
import { useQuestionAnswer } from "@/lib/use-question-answer";
import type { DelegatedReview, InboxGroup, InboxItem } from "@/lib/types";

// Everything waiting on the owner, in three tabs (2.10): Decisiones (questions to answer), Pasos
// (what only he can do: human actions and releases, each with Hecho) and Limpieza (what agents
// left on the machine). Logged moves sit in the delegated list, not in a group.
// The night look: canvas boards Bandeja, BandejaPasos, BandejaLimpieza, BandejaVacia, BandejaLeyendo, MovilBandeja.
// The boards' «Abrir» on each row is not the app's: the ticket's key is the link, as before.

// PLA-I2-10: the ids only; each tab's label and empty line are in lib/inbox-words.ts.
const TABS: { id: InboxGroup }[] = [{ id: "decisiones" }, { id: "pasos" }, { id: "limpieza" }];

const taskHref = (project: string, key: string) => `/p/${project}?task=${encodeURIComponent(key)}`;

function Tabs({ tab, counts, onChange }: { tab: InboxGroup; counts: Record<InboxGroup, number>; onChange: (t: InboxGroup) => void }) {
  const w = words(INBOX_PAGE);
  return (
    <div role="tablist" aria-label={w.tablist} className="bp-pills">
      {TABS.map((t) => {
        // Amber marks what waits on him; Limpieza never does.
        const waits = t.id !== "limpieza" && counts[t.id] > 0;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => onChange(t.id)}
            className={`bp-pill${waits ? " amber" : ""}`}
          >
            {w.tabs[t.id].label}
            <b className={waits ? "amber" : undefined}>{counts[t.id]}</b>
          </button>
        );
      })}
    </div>
  );
}

/** On the phone the row is a card; the arrow opens the ticket (the key it hides there). */
const Go = ({ project, itemKey }: { project: string; itemKey: string | null }) =>
  itemKey ? (
    <Link to={taskHref(project, itemKey)} className="bp-go" aria-label={itemKey}>
      <IconNext />
    </Link>
  ) : null;

// A question the team asked: its options are one click, or a free answer with an optional line for the decision log.
function QuestionRow({ item, title, anchor }: { item: InboxItem; title: string; anchor?: string }) {
  const w = words(INBOX_PAGE);
  const rw = words(RESUME);
  const flow = useQuestionAnswer(item.project, item.id);
  const [free, setFree] = useState("");
  const [decision, setDecision] = useState("");
  const pending = flow.send.isPending;
  const decided = decision.trim() || undefined;
  const handleChoose = (option: string) => flow.send.mutate({ answer: option, decision: decided });
  const handleSubmitFree = (e: FormEvent) => {
    e.preventDefault();
    if (free.trim()) flow.send.mutate({ answer: free.trim(), decision: decided });
  };
  const wait = w.waits(waitText(item.wait_s));
  return (
    <li id={anchor} className="scroll-mt-20">
      <div className="bp-row">
        <ProjectLogo slug={item.project} title={title} />
        <div className="bp-row-main">
          <div className="bp-row-top">
            {item.key && <KeyChip to={taskHref(item.project, item.key)}>{item.key}</KeyChip>}
            <b className="bp-row-t">{item.why}</b>
            <Tag tone="amber" dot>
              {w.question}
            </Tag>
          </div>
          <span className="bp-row-s bp-wide-only">{item.title ?? title}</span>
          <span className="bp-row-s bp-row-wait bp-mobile-only">{`${title} · ${wait}`}</span>
        </div>
        <span className="bp-row-r wait">{wait}</span>
        <Go project={item.project} itemKey={item.key} />
      </div>
      <div className="bp-row-more">
        <div className="bp-answer">
          {(item.options ?? []).length > 0 && (
            <div className="bp-answer-opts">
              {(item.options ?? []).map((o) => (
                <Btn key={o} small disabled={pending} onClick={() => handleChoose(o)}>
                  {o}
                </Btn>
              ))}
            </div>
          )}
          <form onSubmit={handleSubmitFree} className="bp-answer-free">
            <input className="bp-input" value={free} onChange={(e) => setFree(e.target.value)} placeholder={rw.otherAnswer} aria-label={rw.otherAnswer} />
            <Btn type="submit" small disabled={!free.trim() || pending}>
              {rw.answer}
            </Btn>
          </form>
          <input className="bp-input decision" value={decision} onChange={(e) => setDecision(e.target.value)} placeholder={rw.decisionPlaceholder} aria-label={rw.decision} />
        </div>
      </div>
    </li>
  );
}

// A human action a ticket waits on: the verb, the ticket, and Hecho with an optional note.
function ActionRow({ item, title, anchor }: { item: InboxItem; title: string; anchor?: string }) {
  const w = words(INBOX_PAGE);
  const parsed = item.target?.source === "parsed";
  const wait = w.waits(waitText(item.wait_s));
  return (
    <li id={anchor} className="scroll-mt-20">
      <div className="bp-row">
        <ProjectLogo slug={item.project} title={title} />
        <div className="bp-row-main">
          <div className="bp-row-top">
            {item.key && <KeyChip to={taskHref(item.project, item.key)}>{item.key}</KeyChip>}
            <b className="bp-row-t">{item.why}</b>
            {parsed && (
              <span className="bp-parsed" title={w.parsedTitle}>
                {w.parsed}
              </span>
            )}
          </div>
          <span className="bp-row-s">
            {[item.title, title].filter(Boolean).join(" · ")}
            {item.pr_url && (
              <>
                {" · "}
                <a href={item.pr_url} target="_blank" rel="noreferrer" className="bp-link">
                  PR
                </a>
              </>
            )}
          </span>
          <span className="bp-row-s bp-row-wait bp-mobile-only">{`${title} · ${wait}`}</span>
        </div>
        <span className="bp-row-r wait">{wait}</span>
        <HechoForm slug={item.project} id={item.id} taskKey={item.key} className="bp-hecho" />
        <Go project={item.project} itemKey={item.key} />
      </div>
    </li>
  );
}

// Something left on the machine that nobody claims, or whose ticket is long done: the command is for the owner to run.
function FootprintRow({ item, title, anchor }: { item: InboxItem; title: string; anchor?: string }) {
  const w = words(INBOX_PAGE);
  const teardown = typeof item.target?.teardown === "string" ? item.target.teardown : "";
  return (
    <li id={anchor} className="scroll-mt-20">
      <div className="bp-row r64">
        <span className="bp-ico">
          <IconTarget />
        </span>
        <div className="bp-row-main">
          <div className="bp-row-top">
            {item.key && item.project !== "machine" && <KeyChip to={taskHref(item.project, item.key)}>{item.key}</KeyChip>}
            <Link to="/machine" className="bp-row-t sm bp-path">
              {item.title}
            </Link>
          </div>
          <span className="bp-row-s">{[title, item.why, w.since(waitText(item.wait_s))].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      <div className="bp-row-more ico">{teardown ? <code className="bp-code">{teardown}</code> : <span className="bp-hint">{item.action_hint}</span>}</div>
    </li>
  );
}

function LeaseRow({ item, title, anchor }: { item: InboxItem; title: string; anchor?: string }) {
  const w = words(INBOX_PAGE);
  return (
    <li id={anchor} className="scroll-mt-20">
      <div className="bp-row r64">
        <span className="bp-ico">
          <IconTarget />
        </span>
        <div className="bp-row-main">
          <div className="bp-row-top">
            {item.key && <KeyChip to={taskHref(item.project, item.key)}>{item.key}</KeyChip>}
            <b className="bp-row-t sm">{item.title}</b>
          </div>
          <span className="bp-row-s">{[title, item.why, w.since(waitText(item.wait_s))].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      {item.action_hint && (
        <div className="bp-row-more ico">
          <span className="bp-hint">{item.action_hint}</span>
        </div>
      )}
    </li>
  );
}

// A logged answer or move the bot made for him: the «Delegada» badge keeps the quote and the time.
function DelegatedRow({ item, title, onSeen, busy }: { item: DelegatedReview; title: string; onSeen: () => void; busy: boolean }) {
  const w = words(INBOX_PAGE);
  const what = item.action ? actionWord(item.action) : w.question;
  const choice = item.answer;
  return (
    <li>
      <div className="bp-row r60">
        <ProjectLogo slug={item.project} title={title} />
        <div className="bp-row-main">
          <div className="bp-row-top">
            {item.key && <KeyChip to={taskHref(item.project, item.key)}>{item.key}</KeyChip>}
            <b className="bp-row-t sm">
              {what}
              {choice ? ` · ${choice}` : ""}
            </b>
          </div>
          <span className="bp-deleg">
            <DelegadaBadge quote={item.quote} at={item.at} />
          </span>
        </div>
        <Btn small disabled={busy} onClick={onSeen} aria-label={w.markSeen(item.key ?? "")}>
          <IconCheck />
          {w.seen}
        </Btn>
      </div>
    </li>
  );
}

export function InboxPage() {
  const w = words(INBOX_PAGE);
  const queryClient = useQueryClient();
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: () => api.inbox() });
  // The projects' names, from Inicio's cache, beside each logo.
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const titleOf = (slug: string) => (slug === "machine" ? w.machine : (projects.data?.find((p) => p.slug === slug)?.title ?? slug));

  // PLA-06: a seen delegated answer or move leaves this list; the record stays on the server.
  const seen = useMutation({
    mutationFn: (ids: string[]) => api.reviewDelegated(ids),
    onSuccess: (out) => toast(w.markedSeen(out.reviewed), { className: "bp-toast", icon: <IconCheck size={16} />, position: "bottom-center" }),
    onError: () => toast.error(w.markFailed),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["inbox"] }),
  });

  const [params, setParams] = useSearchParams();
  const counts = useMemo(() => {
    const out: Record<InboxGroup, number> = { decisiones: 0, pasos: 0, limpieza: 0 };
    for (const i of inbox.data?.items ?? []) out[i.group] += 1;
    return out;
  }, [inbox.data]);
  // ?tab= wins; otherwise the first tab with something in it.
  const asked = params.get("tab") as InboxGroup | null;
  const tab: InboxGroup = asked && TABS.some((t) => t.id === asked) ? asked : (TABS.find((t) => counts[t.id] > 0)?.id ?? "decisiones");
  const setTab = (t: InboxGroup) => setParams((p) => {
    const next = new URLSearchParams(p);
    next.set("tab", t);
    return next;
  }, { replace: true });

  const grouped = useMemo(() => {
    const items = (inbox.data?.items ?? []).filter((i) => i.group === tab);
    const projects = [...new Set(items.map((i) => i.project))];
    return projects.map((project) => ({
      project,
      questions: items.filter((i) => i.project === project && i.kind === "question"),
      releases: items.filter((i) => i.project === project && i.kind === "release"),
      actions: items.filter((i) => i.project === project && i.kind === "human_action"),
      footprints: items.filter((i) => i.project === project && i.kind === "footprint"),
      leases: items.filter((i) => i.project === project && (i.kind === "lease" || i.kind === "assign")),
    }));
  }, [inbox.data, tab]);

  if (inbox.isPending) {
    return (
      <NightPage className="bp-bandeja">
        <Head kicker={w.kicker} title={w.title} />
        <div role="status" aria-busy="true" aria-label={w.title} className="bp-loading">
          <span aria-hidden className="bp-skel" style={{ width: 300, maxWidth: "100%", height: 36 }} />
          <span aria-hidden className="bp-skel" style={{ height: 68 }} />
          <span aria-hidden className="bp-skel" style={{ height: 68 }} />
        </div>
      </NightPage>
    );
  }
  if (inbox.isError) {
    return (
      <NightPage className="bp-bandeja">
        <Head kicker={w.kicker} title={w.title} />
        <div className="bp-empty-wrap" role="alert">
          <Empty icon={<IconWarn />} tone="red" title={w.loadFailed}>
            <Btn tone="primary" onClick={() => void inbox.refetch()}>
              <IconRetry />
              {words(PARTS).retry}
            </Btn>
          </Empty>
        </div>
      </NightPage>
    );
  }

  const delegated = inbox.data.delegated;
  // The first row of each project carries its anchor (links land on /inbox?tab=pasos#slug).
  const rows = grouped.flatMap(({ project, questions, releases, actions, footprints, leases }) => {
    const title = titleOf(project);
    const out: React.ReactNode[] = [];
    const anchor = () => (out.length === 0 ? project : undefined);
    for (const item of releases) {
      out.push(
        <li key={item.id} id={anchor()} className="scroll-mt-20">
          <ul className="bp-release">
            <ReleaseRow item={item} />
          </ul>
        </li>,
      );
    }
    for (const item of actions) out.push(<ActionRow key={item.id} item={item} title={title} anchor={anchor()} />);
    for (const item of footprints) out.push(<FootprintRow key={item.id} item={item} title={title} anchor={anchor()} />);
    for (const item of leases) out.push(<LeaseRow key={item.id} item={item} title={title} anchor={anchor()} />);
    for (const item of questions) out.push(<QuestionRow key={item.id} item={item} title={title} anchor={anchor()} />);
    return out;
  });

  return (
    <NightPage className="bp-bandeja">
      <Head
        kicker={w.kicker}
        title={w.title}
        sub={w.count(inbox.data.count)}
        side={
          delegated.length > 0 ? (
            <Btn small disabled={seen.isPending} onClick={() => seen.mutate(delegated.map((d) => d.id))}>
              {w.markAllSeen}
            </Btn>
          ) : null
        }
      />
      <Tabs tab={tab} counts={counts} onChange={setTab} />

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {rows.length === 0 ? (
          <div className="bp-empty-wrap p90">
            <Empty icon={<IconCheck size={24} />} tone="green" title={w.tabs[tab].empty} text={w.emptyLine} />
          </div>
        ) : (
          <div className="bp-glass bp-list">
            <ul className="bp-rows">{rows}</ul>
          </div>
        )}
      </div>

      {delegated.length > 0 && (
        <section className="bp-section" aria-label={w.delegated}>
          <div className="bp-section-h">
            <Kicker>
              {w.delegated} <b>({delegated.length})</b>
            </Kicker>
          </div>
          <div className="bp-glass">
            <ul className="bp-rows">
              {delegated.map((item) => (
                <DelegatedRow key={item.id} item={item} title={titleOf(item.project)} busy={seen.isPending} onSeen={() => seen.mutate([item.id])} />
              ))}
            </ul>
          </div>
        </section>
      )}
      <div className="bp-switch">
        <DelegationSwitch />
      </div>
    </NightPage>
  );
}
