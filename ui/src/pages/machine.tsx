import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlumbingMissing } from "@/components/compania/plumbing";
import { Head } from "@/components/corriente/header";
import { listedProjects } from "@/lib/proyectos-visibles";
import { todosOf } from "@/lib/todos";
import { Plomeria, PlomeriaError, PlomeriaLeyendo } from "@/components/corriente/plomeria";
import { Btn } from "@/components/corriente/parts";
import { ClockIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { CopyCommand } from "@/components/copy-command";
import { ProjectMark } from "@/components/plania-mark";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { MACHINE_PAGE } from "@/lib/machine-words";
import { ageSource, formatKb, groupItems, isPrimary, nameOf, sizeOf, sourceWord, stateWord, whyLine, type Group, type TicketNode } from "@/lib/machine";
import { ago, span } from "@/lib/time";
import type { FootprintItem, FootprintKind, FootprintState, MachineBackup } from "@/lib/types";
import { cn } from "@/lib/utils";

// What runs and is stored on this machine for agent work, from the machine job (observed) and from
// register_footprint (declared). It shows the teardown command, it never runs one. The owner may take a row
// off the list (PLA-335): bookkeeping only, nothing on the machine changes.

// PLA-335 / night look (boards QueCorre, QueCorreVacio): each row is the thing's kind as a chip, its name and state,
// what it is and since when, and «Soltar». Styles in maquina-night.css, under .mqn.

// The colour of a row's state chip: in use green, what needs a look amber, Plania's own violet, the rest grey.
const STATE_TONE: Record<FootprintState, "green" | "amber" | "violet" | ""> = {
  live: "green",
  orphan: "amber",
  stale: "amber",
  ghost: "",
  gone: "",
  released: "",
  self: "violet",
  system: "",
};

// Re-render now and then so "hace 5 min" keeps moving without a refetch.
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: "green" | "amber" | "violet" | "" }) {
  return (
    <span className={cn("mqn-chip", tone)}>
      {tone && <i aria-hidden />}
      {children}
    </span>
  );
}

function CopyTeardown({ command, declared }: { command: string; declared: boolean }) {
  const w = words(MACHINE_PAGE);
  return (
    <div className="mqn-cmd">
      <CopyCommand command={command} caption={declared ? w.declared : w.suggested} />
    </div>
  );
}

// PLA-335: «Soltar» asks once, in place under the row, then releases it; the list refetches and the row leaves.
function ReleaseAsk({ id, onCancel }: { id: string; onCancel: () => void }) {
  const w = words(MACHINE_PAGE);
  const qc = useQueryClient();
  const release = useMutation({
    mutationFn: () => api.releaseFootprint(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["machine"] }),
  });
  return (
    <div role="group" aria-label={w.release} className="mqn-inv-ask full">
      <span className={release.isError ? "bad" : undefined}>{release.isError ? w.releaseFailed : w.releaseAsk}</span>
      <Btn kind="amber" small disabled={release.isPending} onClick={() => release.mutate()}>
        {w.releaseYes}
      </Btn>
      <Btn kind="quiet" small disabled={release.isPending} onClick={onCancel}>
        {w.releaseNo}
      </Btn>
    </div>
  );
}

function Row({ it, nowMs, showTicket }: { it: FootprintItem; nowMs: number; showTicket: boolean }) {
  const w = words(MACHINE_PAGE);
  const [asking, setAsking] = useState(false);
  const { name, detail } = nameOf(it);
  const size = sizeOf(it);
  const age = ageSource(it);
  const gone = it.state === "gone";
  const why = whyLine(it, nowMs);
  const purpose = it.purpose || it.lease?.purpose || "";
  const holder = it.holder ?? it.lease?.holder ?? null;
  const d = it.details;
  const session = it.session_id ?? holder?.session_id ?? null;
  const meta: React.ReactNode[] = [];
  if (gone && it.last_seen_at) meta.push(<span key="seen">{w.lastSeen(ago(it.last_seen_at, nowMs))}</span>);
  else if (age) meta.push(<span key="age">{age.active ? w.active(span(age.iso, nowMs)) : `${age.label} ${ago(age.iso, nowMs)}`}</span>);
  if (size) meta.push(<span key="size" className="mqn-ink">{size}</span>);
  if (showTicket && it.task_key && it.project) {
    meta.push(
      <span key="task">
        <Link to={`/p/${it.project}?task=${encodeURIComponent(it.task_key)}`}>{it.task_key}</Link>
        {it.task_title ? ` ${it.task_title}` : ""}
      </span>,
    );
  }
  if (session) meta.push(<span key="session" className="mqn-mono" style={{ fontSize: 11.5 }}>{holder?.agent ? `${holder.agent} · ` : ""}{session.length > 14 ? `${session.slice(0, 8)}…` : session}</span>);
  meta.push(<span key="source">{sourceWord(it.source)}</span>);

  return (
    <li className={cn("mqn-inv-row", gone && "gone")}>
      <Chip>{w.kinds[it.kind]}</Chip>
      <div className="mqn-col" style={{ gap: 3 }}>
        <div className="mqn-row wrap" style={{ gap: "4px 8px" }}>
          <span className={cn("name", it.kind === "server" && "mono")}>{name}</span>
          {detail && <span className="meta">{detail}</span>}
          <Chip tone={STATE_TONE[it.state]}>{stateWord(it.state)}</Chip>
          {isPrimary(it) && <Chip tone="green">{w.primary}</Chip>}
          {d.on_secondary_server === true && <Chip tone="amber">{w.secondaryServer}</Chip>}
          {it.kind === "worktree" && d.dirty === true && <Chip tone="amber">{w.unsaved}</Chip>}
          {it.kind === "worktree" && d.merged === true && <Chip>{w.merged}</Chip>}
        </div>
        <p className="meta">
          {meta.map((m, i) => <Fragment key={i}>{i > 0 && " · "}{m}</Fragment>)}
        </p>
        {why && <p className={cn("why", it.state === "stale" && "stale")}>{why}</p>}
        {purpose && (
          <p className="purpose">
            {purpose}
            {!it.purpose && it.lease && <span className="meta">{w.portBy(it.lease.holder.agent)}</span>}
          </p>
        )}
      </div>
      {/* The command sits on the row before «Soltar», as board QueCorre has it; a long one wraps in its column. */}
      {it.teardown ? <div className="cmd"><CopyTeardown command={it.teardown} declared={it.source !== "observed"} /></div> : <span />}
      {!asking ? (
        <Btn kind="quiet" small onClick={() => setAsking(true)}>
          {w.release}
        </Btn>
      ) : (
        <span />
      )}
      {asking && <ReleaseAsk id={it.id} onCancel={() => setAsking(false)} />}
    </li>
  );
}

function SubHeader({ k, title, depth }: { k: string; title: string; depth: 0 | 1 }) {
  return (
    <li className={cn("mqn-inv-sub", depth === 1 && "deep")}>
      <b>{k}</b>
      <span>{title}</span>
    </li>
  );
}

function TicketRows({ t, nowMs, depth }: { t: TicketNode; nowMs: number; depth: 0 | 1 }) {
  return (
    <>
      <SubHeader k={t.key} title={t.title} depth={depth} />
      {t.items.map((it) => <Row key={it.id} it={it} nowMs={nowMs} showTicket={false} />)}
    </>
  );
}

function GroupCard({ g, nowMs }: { g: Group; nowMs: number }) {
  const w = words(MACHINE_PAGE);
  const flat = g.kind !== "project";
  return (
    <section className="mqn-card mqn-inv-group" aria-label={g.title}>
      <header>
        {g.kind === "project" && <ProjectMark slug={g.title} className="cor-logo sm" />}
        <h2>{g.title}</h2>
        {g.kind === "repo" && <span className="mqn-cap">repo</span>}
        <span className="mqn-mono" style={{ fontSize: 11.5 }}>{w.elements(g.count)}</span>
      </header>
      <ul>
        {/* Servers en uso lead the card; each still names its ticket. */}
        {g.servers.map((it) => <Row key={it.id} it={it} nowMs={nowMs} showTicket />)}
        {g.items.map((it) => <Row key={it.id} it={it} nowMs={nowMs} showTicket={flat} />)}
        {g.tickets.map((t) => <TicketRows key={t.key} t={t} nowMs={nowMs} depth={0} />)}
        {g.initiatives.map((i) => (
          <Fragment key={i.key}>
            <SubHeader k={i.key} title={i.title} depth={0} />
            {i.items.map((it) => <Row key={it.id} it={it} nowMs={nowMs} showTicket={false} />)}
            {i.tickets.map((t) => <TicketRows key={t.key} t={t} nowMs={nowMs} depth={1} />)}
          </Fragment>
        ))}
      </ul>
    </section>
  );
}

// The totals in one line under the title, as the board's lead: servers · databases · worktrees, then what needs a look.
function Totals({ machine }: { machine: NonNullable<ReturnType<typeof useMachine>["data"]> }) {
  const w = words(MACHINE_PAGE);
  const t = machine.totals;
  const parts = [w.servers(t.servers), w.databases(t.databases), w.inWorktrees(formatKb(t.worktree_kb))];
  return (
    <p className="mqn-lead">
      {parts.join(" · ")}
      {t.orphan > 0 && <span className="mqn-amber-ink"> · {w.orphan(t.orphan)}</span>}
      {t.stale > 0 && <span className="mqn-amber-ink"> · {w.stale(t.stale)}</span>}
    </p>
  );
}

const BACKUP_STALE_MS = 48 * 3600_000;

function formatBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

// The nightly pg_dump: one quiet line, red when the last attempt failed or the last copy is over 48 h old.
function BackupLine({ backup, nowMs }: { backup: MachineBackup | undefined; nowMs: number }) {
  const w = words(MACHINE_PAGE);
  if (!backup) return null;
  const stale = !backup.at || nowMs - new Date(backup.at).getTime() > BACKUP_STALE_MS;
  const bad = Boolean(backup.error) || (stale && Boolean(backup.attempted_at));
  const copy = backup.at ? w.lastCopy(ago(backup.at, nowMs), backup.bytes ? formatBytes(backup.bytes) : null) : w.noCopies;
  return (
    <p className={cn("mqn-inv-backup", bad && "bad")} title={backup.path ?? undefined}>
      {copy}
      {backup.error && w.copyFailed(backup.attempted_at ? ago(backup.attempted_at, nowMs) : "", backup.error)}
    </p>
  );
}

// What the audit finds about the machine that no project audit holds: a card of amber notices under the header.
function Findings({ findings }: { findings: NonNullable<ReturnType<typeof useMachine>["data"]>["findings"] }) {
  const w = words(MACHINE_PAGE);
  if (!findings.length) return null;
  return (
    <section aria-label={w.findingsLabel} className="mqn-card mqn-sec">
      <div className="mqn-sec-h">
        <h2 className="mqn-h3">{w.findingsLabel}</h2>
        <span className="mqn-mono">{w.findings(findings.length)}</span>
      </div>
      <ul className="mqn-inv-findings">
        {findings.map((f, i) => (
          <li key={i} className="mqn-notice">
            <TriangleAlertIcon aria-hidden />
            {/* Paths and commands have no spaces: let them wrap anywhere, or they widen the page on phones. */}
            <span style={{ overflowWrap: "anywhere" }}>
              <code>{f.code}</code>
              {f.detail}
              <small>{f.fix_hint}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type TabId = "servidores" | "bases" | "worktrees" | "otros";
// PLA-I2-10: each tab's label and empty line are in lib/machine-words.ts.
const TABS: { id: TabId; kinds: FootprintKind[] }[] = [
  { id: "servidores", kinds: ["server"] },
  { id: "bases", kinds: ["database", "db_server"] },
  { id: "worktrees", kinds: ["worktree"] },
  // Services, browsers, containers, tunnels and caches: few, but they should not vanish.
  { id: "otros", kinds: ["service", "browser", "container", "tunnel", "cache"] },
];

function Tabs({ active, counts, onChange }: { active: TabId; counts: Record<TabId, number>; onChange: (id: TabId) => void }) {
  const w = words(MACHINE_PAGE);
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  // Arrow keys move between tabs (roving tabindex), as a tablist should.
  function onKeyDown(e: KeyboardEvent) {
    const i = TABS.findIndex((t) => t.id === active);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? TABS[0] : e.key === "End" ? TABS[TABS.length - 1] : step ? TABS[(i + step + TABS.length) % TABS.length] : null;
    if (!to) return;
    e.preventDefault();
    onChange(to.id);
    refs.current[to.id]?.focus();
  }
  return (
    <div role="tablist" aria-label={w.tablist} onKeyDown={onKeyDown} className="mqn-inv-tabs">
      {TABS.map(({ id }) => (
        <button
          key={id}
          ref={(el) => { refs.current[id] = el; }}
          id={`tab-${id}`}
          type="button"
          role="tab"
          aria-selected={active === id}
          aria-controls={`panel-${id}`}
          tabIndex={active === id ? 0 : -1}
          onClick={() => onChange(id)}
          className="mqn-pill"
        >
          {w.tabs[id].label}
          <b>{counts[id]}</b>
        </button>
      ))}
    </div>
  );
}

function useMachine() {
  // PLA-I33-3: the same GET /api/machine, read with its plumbing.
  return useQuery({ queryKey: ["machine"], queryFn: api.machinePlumbing, staleTime: 15_000, refetchInterval: 20_000 });
}

/** A centred empty line in a glass card: an icon, a title and, when there is one, a second sentence. */
function EmptyCard({ icon, text }: { icon: React.ReactNode; text: string }) {
  // The words are one string («Todavía no se ha visto nada. El servicio local …»): the first sentence is the title.
  const m = /^(.+?[.!?])\s+(.+)$/.exec(text);
  return (
    <div className="mqn-card mqn-inv-empty">
      <div className="mqn-state">
        <i aria-hidden>{icon}</i>
        <h2>{m ? m[1] : text}</h2>
        {m && <p>{m[2]}</p>}
      </div>
    </div>
  );
}

export function MachinePage() {
  const w = words(MACHINE_PAGE);
  const machine = useMachine();
  // En marcha's clocks tick by the second only while something runs.
  const nowMs = useNow(machine.data?.plumbing?.runs.live.length ? 1000 : 30_000);
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get("tab")) ?? TABS[0]!;
  // Stopped things wait a day before they are released; hidden unless asked for.
  const [showGone, setShowGone] = useState(false);
  const items = useMemo(() => machine.data?.items ?? [], [machine.data]);
  const counts = useMemo(
    () => Object.fromEntries(TABS.map((t) => [t.id, items.filter((i) => t.kinds.includes(i.kind) && i.state !== "gone").length])) as Record<TabId, number>,
    [items],
  );
  const inTab = useMemo(() => items.filter((i) => tab.kinds.includes(i.kind)), [items, tab]);
  const gone = inTab.filter((i) => i.state === "gone").length;
  const groups = useMemo(() => groupItems(showGone ? inTab : inTab.filter((i) => i.state !== "gone")), [inTab, showGone]);

  // PLA-I62-8: Plomería in La corriente's look (board D3); what runs on the machine stays below, behind «Ver qué corre».
  const company = useQuery({ queryKey: ["company"], queryFn: api.company, staleTime: 10_000, refetchInterval: 20_000 });
  // PLA-I120-1: the same count as Todos' headline.
  const waiting = useMemo(() => (company.data ? todosOf({ projects: listedProjects(company.data.projects), summaries: undefined, decisions: company.data.decisions, companyPaused: company.data.company.paused, now: nowMs }).waiting : 0), [company.data, nowMs]);
  const [inventory, setInventory] = useState(() => params.has("tab"));
  const t = machine.data?.totals;
  const macLine = t ? w.macLine(t.servers, t.databases, formatKb(t.worktree_kb), machine.data?.backup?.at ? ago(machine.data.backup.at, nowMs) : null) : "…";
  return (
    <div className="grid">
      <div className={`cor cn ${inventory ? "grow" : ""}`} data-corriente="plomeria">
        <Head
          view="plomeria"
          waiting={waiting}
          now={nowMs}
        />
        <div className="cor-main">
          {machine.data?.plumbing ? (
            <Plomeria plumbing={machine.data.plumbing} inventory={inventory} onInventory={() => setInventory((x) => !x)} macLine={macLine} />
          ) : machine.data ? (
            <div className="mqn mqn-pl nv-page">
              <PlumbingMissing />
            </div>
          ) : machine.isError ? (
            <PlomeriaError text={w.plumbingFailed} />
          ) : (
            <PlomeriaLeyendo label={w.title} />
          )}
        </div>
      </div>
      {inventory && (
      <div className="mqn mqn-page mqn-inv nv-page">
      <header className="mqn-head">
        <div>
          <span className="mqn-cap">{w.kicker}</span>
          <h1 className="mqn-title">{w.title}</h1>
          {machine.data && <Totals machine={machine.data} />}
          {machine.data && <p className="mqn-mono" style={{ overflowWrap: "anywhere" }}>{machine.data.machine}</p>}
          {machine.data && <BackupLine backup={machine.data.backup} nowMs={nowMs} />}
        </div>
        {/* PLA-I2-12: the machine check, what this machine lacks to run Plania. */}
        <Link to="/machine/falta" className="mqn-link">
          {w.lacks}
        </Link>
      </header>

      {machine.data && <Findings findings={machine.data.findings ?? []} />}

      {machine.isPending && (
        <div className="mqn-col" style={{ gap: 10 }} role="status" aria-busy="true">
          <span className="mqn-skel" style={{ width: 420, maxWidth: "100%", height: 36 }} />
          {[0, 1, 2].map((i) => <span key={i} className="mqn-skel" style={{ height: 84 }} />)}
        </div>
      )}
      {machine.isError && (
        <p className="mqn-notice red" role="alert">
          <TriangleAlertIcon aria-hidden />
          <span>{w.loadFailed}</span>
        </p>
      )}
      {machine.data && items.length === 0 && <EmptyCard icon={<ClockIcon />} text={w.nothingYet} />}
      {machine.data && items.length > 0 && (
        <>
          <div className="mqn-row wrap" style={{ gap: 6 }}>
            <Tabs active={tab.id} counts={counts} onChange={(id) => setParams(id === TABS[0]!.id ? {} : { tab: id }, { replace: true })} />
            <span className="mqn-grow" />
            {gone > 0 && (
              <Btn kind="quiet" small aria-pressed={showGone} onClick={() => setShowGone((v) => !v)}>
                {showGone ? w.hideStopped : w.showStopped(gone)}
              </Btn>
            )}
          </div>
          <div role="tabpanel" id={`panel-${tab.id}`} aria-labelledby={`tab-${tab.id}`}>
            {groups.length === 0 ? (
              <EmptyCard icon={<InfoIcon />} text={w.tabs[tab.id].empty} />
            ) : (
              <div className="mqn-inv-groups">
                {groups.map((g) => <GroupCard key={g.id} g={g} nowMs={nowMs} />)}
              </div>
            )}
          </div>
        </>
      )}
      </div>
      )}
    </div>
  );
}
