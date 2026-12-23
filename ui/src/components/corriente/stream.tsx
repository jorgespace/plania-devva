// PLA-I120 (canvas «Plania · Todos rediseño», approved 2026-12-21): Todos, every project on one page. The headline says
// who works and what waits on the owner. One panel holds the active projects, one row each, across seven stages: a card
// per thing on the stage where it stands, with the path it took (a check per stage it went through, a ring per one it
// skipped). Amber waits on him and carries its one action; violet is being worked on; red is overdue; green is what was
// done today. Paused projects sit in one strip. What each row holds is lib/todos.ts; this file only draws it.
// A phone (todos.css) gets the same rows in its own shape: seven bars and what waits on him.
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { OrgProject } from "@/lib/api";
import { COLUMNS, columnName, type Column } from "@/lib/corriente-stream";
import { words } from "@/lib/i18n";
import { NEW_PROJECT_CONTROL, STREAM_WORDS } from "@/lib/stream-words";
import { actOf, type TodoItem, type TodoRow, type Todos } from "@/lib/todos";
import { TODOS_WORDS } from "@/lib/todos-words";
import type { CorrienteActs } from "./acts";
import { Ancla } from "./ancla";
import { busyKey } from "./palanca";
import { Btn, Logo } from "./parts";
import { CnIcon, CnRh } from "./cn-icons";
import { CnState } from "./cn-states";
import type { PendLinks } from "./pendiente";
import { Responder } from "./responder";

// The night look draws the plus as an icon; the words keep their «+» for the places that still print it.
const plusless = (s: string) => s.replace(/^\+\s*/, "");

export type StreamLinks = {
  project: (slug: string) => string;
  /** The project's list, where everything of a long row is. */
  list: (slug: string) => string;
  /** Where a thing opens (its ficha, its step, the teammate). */
  thing: (slug: string, item: TodoItem) => string;
  /** Where its action is taken, when that is not one press here. */
  open: (slug: string, item: TodoItem) => string;
  idea: (slug: string, key: string) => string;
  step: (slug: string, key: string) => string;
  /** An action of the server's "why nobody works" (a path, or a #hash this screen handles). */
  reason: (slug: string, href: string) => string;
  toca: string;
};

/** Runs what one press does: today's calls (acts.ts), nothing new. */
export function runTodo(slug: string, item: TodoItem, acts: CorrienteActs): void {
  const l = item.cosa?.palanca;
  if (!l) return;
  if (l.kind === "construir") acts.pedido(slug, l.key, "construir");
  else if (l.kind === "empezar") acts.empezar(slug, l.key);
  else if (l.kind === "despertar") acts.despertar(slug, l.key);
  else if (l.kind === "reenviar") acts.resend(slug, l.key);
  else if (l.kind === "entregar") acts.entregar(slug, l.key);
  else if (l.kind === "cerrar" && l.version != null) acts.cerrar(slug, l.key, l.version);
  else if (l.kind === "jugada" && l.action.kind === "start") acts.start(slug, l.action.agent, false, l.action.key ?? null);
  else if (l.kind === "jugada" && l.action.kind === "plan") acts.plan(slug, l.action.text);
}

type Opened = { slug: string; anchor: HTMLElement } & ({ kind: "answer"; item: TodoItem } | { kind: "landed" });
type Hands = { acts: CorrienteActs; links: StreamLinks; onGoal: (slug: string) => void; onOpen: (o: Opened) => void; opened: Opened | null };

/** The one action of something that waits on him: a press, the answer panel, or the place where it is reviewed. */
export const YouAction = ({ slug, item, hands }: { slug: string; item: TodoItem; hands: Pick<Hands, "acts" | "links" | "onGoal" | "onOpen"> }) => {
  const w = words(TODOS_WORDS);
  const act = actOf(item);
  const label = w.actionFor(act.word, item.title);
  if (act.kind === "open")
    return (
      <Link className="tds-act" to={hands.links.open(slug, item)} aria-label={label} data-act="open">
        {act.word}
      </Link>
    );
  const l = item.cosa?.palanca ?? null;
  const key = l ? busyKey(slug, l) : null;
  const busy = act.kind === "call" && !!key && hands.acts.busy === key;
  return (
    <button
      type="button"
      className="tds-act"
      aria-label={label}
      aria-haspopup={act.kind === "answer" ? "dialog" : undefined}
      disabled={busy}
      data-act={act.kind === "call" ? l?.kind : act.kind}
      onClick={(e) => (act.kind === "goal" ? hands.onGoal(slug) : act.kind === "answer" ? hands.onOpen({ kind: "answer", slug, item, anchor: e.currentTarget }) : runTodo(slug, item, hands.acts))}
    >
      {busy ? "…" : act.word}
    </button>
  );
};

const Play = ({ label, title, disabled, onClick, ...rest }: { label: string; title: string; disabled?: boolean; onClick: () => void } & Record<`data-${string}`, string | undefined>) => (
  <button type="button" className="tds-play" aria-label={label} title={title} disabled={disabled} onClick={onClick} {...rest}>
    <CnIcon name="play" size={15} />
  </button>
);

/** Start a ready step now; when nobody can take it now, put it first. */
const StartNow = ({ slug, item, acts }: { slug: string; item: TodoItem; acts: CorrienteActs }) => {
  const w = words(TODOS_WORDS);
  if (!item.start) return null;
  const { key, agent } = item.start;
  const word = agent ? w.start : w.first;
  return <Play label={w.actionFor(word, item.title)} title={word} disabled={acts.busy === (agent ? `${slug}:start` : `next-${key}`)} onClick={() => (agent ? acts.start(slug, agent, false, key) : acts.pickNext(slug, key))} data-start={key} />;
};

const Mark = ({ kind }: { kind: TodoItem["kind"] }) => (kind === "you" ? <CnRh /> : <span className="tds-dot" aria-hidden />);

export const TodoCard = ({ slug, item, hands }: { slug: string; item: TodoItem; hands: Hands }) => {
  const on = hands.opened?.kind === "answer" && hands.opened.item.id === item.id;
  return (
    <div className={`tds-card ${item.kind}${on ? " on" : ""}`} data-item={item.id} data-kind={item.kind}>
      <Mark kind={item.kind} />
      <Link className="tds-card-t" to={hands.links.thing(slug, item)} title={item.hint ?? undefined}>
        <b>{item.title}</b>
        <span>{item.sub}</span>
      </Link>
      {item.kind === "you" ? <YouAction slug={slug} item={item} hands={hands} /> : <StartNow slug={slug} item={item} acts={hands.acts} />}
    </div>
  );
};

const at = (c: Column) => COLUMNS.indexOf(c) + 1;
const IDEA_COLS: ReadonlySet<Column> = new Set(["idea", "investigacion", "diseno", "plan"]);

/** One thing on its line: the stages behind it, the line that joins them, and its card. */
const Path = ({ slug, item, hands }: { slug: string; item: TodoItem; hands: Hands }) => {
  const w = words(TODOS_WORDS);
  const here = at(item.col);
  const past = [...item.done, ...item.skipped].sort((a, b) => at(a) - at(b));
  return (
    <>
      {past[0] && <i className={`tds-line ${item.kind}`} aria-hidden style={{ gridColumn: `${at(past[0])} / ${here}` }} />}
      {past.map((c) => (
        <span key={c} className="tds-step" style={{ gridColumn: at(c) }}>
          {item.skipped.includes(c) ? (
            <span className="tds-skip" role="img" aria-label={w.stageSkipped(columnName(c))} title={w.stageSkipped(columnName(c))} data-skip={c} />
          ) : (
            <Link className="tds-past" to={IDEA_COLS.has(c) && item.idea ? hands.links.idea(slug, item.idea) : hands.links.thing(slug, item)} aria-label={w.stagePast(columnName(c))} title={columnName(c)} data-past={c}>
              <CnIcon name="check" size={10} />
            </Link>
          )}
        </span>
      ))}
      <div className="tds-at" style={{ gridColumn: `${here} / ${here === COLUMNS.length ? -1 : Math.min(here + 3, COLUMNS.length + 1)}` }}>
        <TodoCard slug={slug} item={item} hands={hands} />
      </div>
    </>
  );
};

const Landed = ({ row, hands }: { row: TodoRow; hands: Hands }) => {
  const w = words(TODOS_WORDS);
  const n = row.landed.length;
  if (!n)
    return (
      <span className="tds-none" aria-label={w.noneToday}>
        0
      </span>
    );
  const on = hands.opened?.kind === "landed" && hands.opened.slug === row.slug;
  return (
    <button type="button" className={`tds-landed${on ? " on" : ""}`} aria-label={w.doneTodayAria(n, row.title)} aria-haspopup="dialog" aria-expanded={on} onClick={(e) => hands.onOpen({ kind: "landed", slug: row.slug, anchor: e.currentTarget })} data-landed={row.slug}>
      <CnIcon name="check" size={14} />
      {n}
    </button>
  );
};

const Idle = ({ row, links }: { row: TodoRow; links: StreamLinks }) =>
  row.idle ? (
    <p className="tds-idle" data-idle={row.slug}>
      {row.idle.text}
      {row.idle.action && (
        <Link className="cor-inline" to={links.reason(row.slug, row.idle.action.href)} data-idle-action={row.slug}>
          {row.idle.action.label}
        </Link>
      )}
    </p>
  ) : null;

const Row = ({ row, hands }: { row: TodoRow; hands: Hands }) => {
  const w = words(TODOS_WORDS);
  return (
    <div className="tds-row" data-row={row.slug} data-items={row.items.length}>
      <div className="tds-name">
        <Link to={hands.links.project(row.slug)}>
          <Logo slug={row.slug} title={row.title} />
          <span>
            <b>{row.title}</b>
            <span>{row.items.length ? w.onWay(row.items.length) : w.noWork}</span>
          </span>
        </Link>
        {row.hidden > 0 && (
          <Link className="tds-more" to={hands.links.list(row.slug)} data-more={row.hidden}>
            {w.seeMore(row.hidden)}
          </Link>
        )}
      </div>
      <div className="tds-lines">
        {row.lines.map((l) => (
          <div key={l[0]!.id} className="tds-lane">
            {l.map((i) => (
              <Path key={i.id} slug={row.slug} item={i} hands={hands} />
            ))}
          </div>
        ))}
        {!row.items.length && !row.idle && <p className="tds-idle">{w.nothing}</p>}
        <Idle row={row} links={hands.links} />
      </div>
      <div className="tds-today">
        <Landed row={row} hands={hands} />
      </div>
    </div>
  );
};

/** A phone's row: the project, its seven stages as bars, what waits on him, who works, what is overdue. */
const PhoneRow = ({ row, hands }: { row: TodoRow; hands: Hands }) => {
  const w = words(TODOS_WORDS);
  const first = row.items[0];
  const you = row.items.filter((i) => i.kind === "you");
  const agent = row.items.find((i) => i.kind === "agent");
  const late = row.items.find((i) => i.kind === "late");
  return (
    <div className="tds-mrow" data-mrow={row.slug}>
      <Link className="tds-mname" to={hands.links.project(row.slug)}>
        <Logo slug={row.slug} title={row.title} />
        <span>
          <b>{row.title}</b>
          <span>{[row.items.length ? w.onWay(row.items.length) : w.noWork, row.landed.length ? w.doneTodayN(row.landed.length) : null].filter(Boolean).join(" · ")}</span>
        </span>
        <CnIcon name="next" size={18} />
      </Link>
      {first && (
        <span className="tds-bars" aria-hidden>
          {COLUMNS.map((c) => (
            <i key={c} className={c === first.col ? first.kind : first.done.includes(c) ? "past" : undefined} />
          ))}
        </span>
      )}
      {you.map((i) => (
        <div key={i.id} className="tds-mitem you" data-mitem={i.id}>
          <Mark kind="you" />
          <Link to={hands.links.thing(row.slug, i)}>
            <b>{i.title}</b>
            <span>{i.sub}</span>
          </Link>
          <YouAction slug={row.slug} item={i} hands={hands} />
        </div>
      ))}
      {agent && (
        <div className="tds-mitem agent">
          <Mark kind="agent" />
          <Link to={hands.links.thing(row.slug, agent)}>
            <b>{agent.title}</b>
            <span>{agent.sub}</span>
          </Link>
        </div>
      )}
      {late && (
        <Link className="tds-mlate" to={hands.links.thing(row.slug, late)}>
          {late.title} · {late.sub[0]!.toLowerCase() + late.sub.slice(1)}
        </Link>
      )}
      <Idle row={row} links={hands.links} />
    </div>
  );
};

const PausedRow = ({ row, links, onResume, resuming }: { row: TodoRow; links: StreamLinks; onResume: (slug: string) => void; resuming: string | null }) => {
  const w = words(TODOS_WORDS);
  const you = row.items.filter((i) => i.kind === "you");
  const one = you[0];
  return (
    <div className={`tds-off${one ? " you" : ""}`} data-paused={row.slug}>
      <Link className="tds-off-t" to={links.project(row.slug)}>
        <Logo slug={row.slug} title={row.title} />
        <span>
          <b>{row.title}</b>
          {one ? (
            <span className="tds-off-y" title={one.hint ?? undefined}>
              <CnRh size={7} />
              <span>{you.length > 1 ? w.waitsN(you.length) : one.title}</span>
            </span>
          ) : (
            <span>{w.openCount(row.open)}</span>
          )}
        </span>
      </Link>
      {one && (
        <Link className="tds-act" to={you.length > 1 ? links.project(row.slug) : links.open(row.slug, one)} aria-label={w.actionFor(w.act.revisar, you.length > 1 ? row.title : one.title)}>
          {w.act.revisar}
        </Link>
      )}
      <Play label={w.resumeProject(row.title)} title={w.resume} disabled={resuming === row.slug} onClick={() => onResume(row.slug)} data-resume={row.slug} />
    </div>
  );
};

const clock = (iso: string, timeZone?: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(iso));

export const Stream = ({
  todos,
  projects,
  now,
  timeZone,
  acts,
  links,
  pendLinks,
  onResume,
  onNew,
  onGoal,
  resuming,
  stopped,
  pedir,
}: {
  todos: Todos;
  projects: OrgProject[];
  now: number;
  timeZone?: string;
  acts: CorrienteActs;
  links: StreamLinks;
  pendLinks: PendLinks;
  onResume: (slug: string) => void;
  onNew?: () => void;
  onGoal: (slug: string) => void;
  resuming: string | null;
  /** The company is stopped: its one button resumes it. */
  stopped?: { busy: boolean; onResume: () => void } | null;
  pedir: ReactNode;
}) => {
  const w = words(TODOS_WORDS);
  const sw = words(STREAM_WORDS);
  const [opened, setOpened] = useState<Opened | null>(null);
  const { active, paused, headline } = todos;
  // ProyectosVacio: no project yet is one centred state with the page's one white button; the bar waits under it.
  if (!active.length && !paused.length && onNew)
    return (
      <>
        <div className="cn-page-state cn-empty-co">
          <CnState
            icon="folder"
            title={sw.noProjects}
            text={sw.noProjectsWhy}
            actions={
              <Btn kind="primary" className="big" onClick={onNew} data-control={NEW_PROJECT_CONTROL}>
                <CnIcon name="plus" size={15} />
                {plusless(sw.newProject)}
              </Btn>
            }
          />
        </div>
        {pedir}
      </>
    );
  const hands: Hands = { acts, links, onGoal, opened, onOpen: (o) => setOpened((was) => (was?.anchor === o.anchor ? null : o)) };
  const busyCols = new Set(active.flatMap((r) => r.lines.flat().map((i) => i.col)));
  const pausedYou = paused.reduce((n, r) => n + r.items.filter((i) => i.kind === "you").length, 0);
  const openRow = opened ? [...active, ...paused].find((r) => r.slug === opened.slug) : undefined;
  const openProject = opened ? projects.find((p) => p.slug === opened.slug) : undefined;
  // The panel follows the live thing (its answer, its error), and leaves with it.
  const openItem = opened?.kind === "answer" ? (openRow?.items.find((i) => i.id === opened.item.id) ?? null) : null;
  const strip = paused.map((r) => <PausedRow key={r.slug} row={r} links={links} onResume={onResume} resuming={resuming} />);
  return (
    <>
      <div className="tds-page" data-todos={active.length}>
        <section className="tds-hero" aria-label={sw.now}>
          <div>
            <h1 data-headline>
              {headline.now}
              {headline.you && (
                <>
                  {" "}
                  <Link to={links.toca}>{headline.you}</Link>
                </>
              )}
            </h1>
            {headline.why && <p>{headline.why}</p>}
          </div>
          {stopped && (
            <Btn kind="primary" className="big" disabled={stopped.busy} onClick={stopped.onResume} data-control="reanudar-compania">
              <CnIcon name="play" size={15} />
              {stopped.busy ? sw.resuming : w.resumeCompany}
            </Btn>
          )}
        </section>

        <section className="tds-sec" aria-label={sw.streamAria}>
          <div className="tds-sec-h">
            <h2>{w.active}</h2>
            <span>{active.length}</span>
            {onNew && (
              <Btn kind="quiet" small onClick={onNew} data-control={NEW_PROJECT_CONTROL}>
                <CnIcon name="plus" size={15} />
                {plusless(sw.newProject)}
              </Btn>
            )}
          </div>
          {active.length === 0 ? (
            <p className="tds-panel tds-idle tds-alone">{w.allPaused}</p>
          ) : (
            <>
              <div className="tds-scroll">
                <div className="tds-panel">
                  <div className="tds-cols" aria-hidden>
                    <span />
                    <div className="tds-lane">
                      {COLUMNS.map((c) => (
                        <span key={c} className={busyCols.has(c) ? "on" : undefined}>
                          {columnName(c)}
                        </span>
                      ))}
                    </div>
                    <span>{w.doneToday}</span>
                  </div>
                  {active.map((r) => (
                    <Row key={r.slug} row={r} hands={hands} />
                  ))}
                </div>
              </div>
              <div className="tds-panel tds-phone">
                {active.map((r) => (
                  <PhoneRow key={r.slug} row={r} hands={hands} />
                ))}
              </div>
            </>
          )}
        </section>

        {paused.length > 0 && (
          <>
            <section className="tds-sec tds-wide" aria-label={w.paused}>
              <div className="tds-sec-h">
                <h2>{w.paused}</h2>
                <span>{paused.length}</span>
              </div>
              <div className={`tds-panel tds-strip${paused.length === 1 ? " one" : ""}`}>{strip}</div>
            </section>
            <details className="tds-fold">
              <summary>
                <b>{w.paused}</b>
                <span>{paused.length}</span>
                {pausedYou > 0 && <span className="tds-fold-y">{w.waitsN(pausedYou)}</span>}
                <span className="tds-fold-l" aria-hidden>
                  {paused.slice(0, 5).map((r) => (
                    <Logo key={r.slug} slug={r.slug} title={r.title} />
                  ))}
                </span>
                <CnIcon name="down" size={18} />
              </summary>
              <div className="tds-panel tds-strip">{strip}</div>
            </details>
          </>
        )}
      </div>
      {pedir}
      {opened?.kind === "answer" && openItem && openProject && <Responder key={openItem.id} p={openProject} item={openItem} anchor={opened.anchor} now={now} acts={acts} links={pendLinks} openTo={links.open(opened.slug, openItem)} onClose={() => setOpened(null)} />}
      {opened?.kind === "landed" && openRow && openRow.landed.length > 0 && (
        <Ancla anchor={opened.anchor} label={w.doneTodayIn(openRow.title)} className="tds-done" onClose={() => setOpened(null)}>
          <div className="tds-pop-top">
            <Logo slug={openRow.slug} title={openRow.title} />
            <h2>{w.doneTodayIn(openRow.title)}</h2>
          </div>
          <ul>
            {openRow.landed.map((t) => (
              <li key={t.key}>
                <Link to={links.step(openRow.slug, t.key)}>
                  <CnIcon name="check" size={15} />
                  <span>{t.title}</span>
                  <time dateTime={t.at}>{clock(t.at, timeZone)}</time>
                  <CnIcon name="next" size={15} />
                </Link>
              </li>
            ))}
          </ul>
        </Ancla>
      )}
    </>
  );
};
