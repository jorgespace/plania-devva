// PLA-I104: Equipo › Revisiones, a project's checks (frames B1, B2, B3 of the PLA-IDEA45 canvas). A check comes from a
// lesson that repeats; only the owner makes it active. This place reads them (src/api/company-revisiones.ts).
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, api, type OrgProject, type ReviewCatchView, type ReviewCheckAction, type ReviewCheckEdit, type ReviewCheckView, type ReviewRunsOn, type ReviewSwitchAction, type ReviewSwitchInput, type ReviewTotals } from "@/lib/api";
import { seatName } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { catchLine, catchTitle, catchVerdict, checkError, offActions, offHead, placesOf, streamOf } from "@/lib/revisiones";
import { REVISIONES_WORDS } from "@/lib/revisiones-words";
import { Btn, Label, useSingleFlight } from "./parts";

export type RevisionesLinks = { check: (id: string) => string; home: string; lessons: string };

/** The empty stream: one band and a dashed grate where the first check will stand (frame B3). */
const EmptyStream = () => (
  <svg className="rev-empty-art" width="300" height="70" viewBox="0 0 300 70" aria-hidden="true">
    <path d="M10 35 L290 35" stroke="rgba(167,139,250,0.3)" strokeWidth="20" strokeLinecap="round" />
    {[-9, -3, 3, 9].map((d) => (
      <path key={d} d={`M${150 + d} 14 L${150 + d} 56`} stroke="rgba(255,255,255,0.5)" strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" />
    ))}
  </svg>
);

export const RevisionesEmpty = ({ lessons }: { lessons: string }) => {
  const w = words(REVISIONES_WORDS);
  return (
    <section className="rev-state rev-empty" data-rev-state="empty">
      <EmptyStream />
      <p className="rev-state-title">{w.emptyTitle}</p>
      <p className="cor-text">{w.emptyLine}</p>
      <Link className="cor-btn primary" to={lessons} data-control="ver-lecciones">
        {w.seeLessons}
      </Link>
    </section>
  );
};

export const RevisionesLoading = () => {
  const w = words(REVISIONES_WORDS);
  return (
    <section className="cor-card rev-state" data-rev-state="loading" aria-busy="true">
      <span className="rev-skel" style={{ width: "70%" }} />
      <span className="rev-skel" />
      <span className="rev-skel" style={{ width: "85%" }} />
      <p className="cor-cap" role="status">
        {w.loading}
      </p>
    </section>
  );
};

export const RevisionesError = ({ onRetry }: { onRetry: () => void }) => {
  const w = words(REVISIONES_WORDS);
  return (
    <section className="cor-card rev-state" data-rev-state="error" role="alert">
      <p className="rev-state-title">{w.errorTitle}</p>
      <p className="cor-text">{w.errorLine}</p>
      <Btn kind="secondary" onClick={onRetry} data-control="revisiones-reintentar">
        {w.retry}
      </Btn>
    </section>
  );
};

/** One check, in short: name, state and where it runs. */
export const CheckRow = ({ c, to, selected }: { c: ReviewCheckView; to: string; selected: boolean }) => {
  const w = words(REVISIONES_WORDS);
  return (
    <li>
      <Link className={`rev-chk ${selected ? "sel" : ""}`} to={to} aria-current={selected ? "true" : undefined} data-check={c.id} data-state={c.state}>
        <span className={`rev-grate ${c.state === "active" ? (c.runs_on === "photo" ? "wait" : "") : "off"}`} aria-hidden="true" />
        <span className="rev-chk-body">
          <b>{c.name}</b>
          <span className="cor-cap">
            {w.state[c.state]} · {w.runsOn[c.runs_on]}
          </span>
        </span>
        {c.state !== "proposed" && c.counts.caught > 0 && <span className="rev-chk-n">{w.rowCaught(c.counts.caught)}</span>}
      </Link>
    </li>
  );
};

const seatOf = (c: ReviewCheckView) => seatName(c.seat_role ?? "taller");

/** PLA-I104-3 (frame A2): the PO's proposal. What it checks, where it runs (the owner may choose the other place),
 *  what the agent is told, what approving does and why. Only the text scrolls: the four decisions stay in view. */
export const ProposalCard = ({ c, project, slug, home }: { c: ReviewCheckView; project: string; slug: string; home: string }) => {
  const w = words(REVISIONES_WORDS);
  const client = useQueryClient();
  const seat = seatOf(c);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(c.name);
  const [what, setWhat] = useState(c.what);
  const [message, setMessage] = useState(c.message);
  const [command, setCommand] = useState(c.command ?? "");
  const [place, setPlace] = useState<ReviewRunsOn>(c.runs_on);
  const decide = useMutation({
    mutationFn: useSingleFlight(({ action, edit }: { action: ReviewCheckAction; edit?: ReviewCheckEdit }) => api.decideCheck(slug, c.id, action, edit)),
    onSuccess: (_d, v) => {
      if (v.action === "edit") setEditing(false);
      void client.invalidateQueries({ queryKey: ["revisiones", slug] });
      void client.invalidateQueries({ queryKey: ["lessons", slug] });
    },
  });
  const busy = decide.isPending;
  const err = decide.error ? checkError(decide.error instanceof ApiError ? decide.error.code : "NETWORK", decide.error instanceof ApiError && typeof decide.error.detail.field === "string" ? decide.error.detail.field : "") : null;
  const places = placesOf(c.runs_on);
  // The place travels with every decision that keeps the proposal, so choosing the other one needs no «Editar».
  const edit = (): ReviewCheckEdit => ({ runs_on: place, ...(editing ? { name, what, message } : {}), ...(place === "plania_step" ? { command: editing ? command : (c.command ?? command) } : {}) });
  const needsCommand = place === "plania_step" && !(editing ? command.trim() : (c.command ?? command).trim());
  const said = decide.isSuccess ? (decide.variables?.action === "postpone" ? w.postponed : null) : c.postponed ? w.postponed : null;
  return (
    <section className="cor-card rev-card proposal" aria-label={w.proposalHead} data-proposal={c.id}>
      <div className="rev-card-head">
        <div>
          <Label tone="amber">{w.proposalHead}</Label>
          <h3>{c.name}</h3>
        </div>
        <Link className="cor-btn quiet small" to={home} aria-label={w.close} data-control="cerrar-revision">
          ×
        </Link>
      </div>
      <div className="rev-card-scroll" tabIndex={0} aria-label={c.name}>
        {editing && (
          <div className="rev-field">
            <label htmlFor={`rev-name-${c.id}`}><Label>{w.nameLabel}</Label></label>
            <input id={`rev-name-${c.id}`} className="cor-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
        <div className="rev-field">
          <label htmlFor={`rev-what-${c.id}`}><Label>{w.whatLabel}</Label></label>
          {editing ? <textarea id={`rev-what-${c.id}`} className="cor-textarea" rows={3} maxLength={600} value={what} onChange={(e) => setWhat(e.target.value)} /> : <p id={`rev-what-${c.id}`}>{c.what}</p>}
        </div>
        <div className="rev-field">
          <Label id={`rev-where-${c.id}`}>{w.whereLabel}</Label>
          <div className="rev-where" role="group" aria-labelledby={`rev-where-${c.id}`}>
            {places.map((r) =>
              places.length > 1 ? (
                <button key={r} type="button" className={`rev-where-opt ${place === r ? "on" : ""}`} aria-pressed={place === r} disabled={busy} onClick={() => setPlace(r as ReviewRunsOn)} data-control={`donde-${r}`}>
                  <b>{w.runsOn[r]}</b>
                  {r === c.runs_on && <span className="rev-where-tag">{w.recommended}</span>}
                  <span>{w.whereLine[r]!(seat, project)}</span>
                </button>
              ) : (
                <div key={r} className="rev-where-opt on">
                  <b>{w.runsOn[r]}</b>
                  <span>{w.whereLine[r]!(seat, project)}</span>
                </div>
              ),
            )}
          </div>
        </div>
        {place === "plania_step" && (
          <div className="rev-field">
            <label htmlFor={`rev-cmd-${c.id}`}><Label>{w.commandLabel}</Label></label>
            {editing || !c.command ? <input id={`rev-cmd-${c.id}`} className="cor-input" maxLength={400} value={command} onChange={(e) => setCommand(e.target.value)} data-control="comando" /> : <p id={`rev-cmd-${c.id}`} className="rev-code">{c.command}</p>}
          </div>
        )}
        <div className="rev-field">
          <label htmlFor={`rev-msg-${c.id}`}><Label>{w.messageLabel(seat)}</Label></label>
          {editing ? <textarea id={`rev-msg-${c.id}`} className="cor-textarea" rows={3} maxLength={600} value={message} onChange={(e) => setMessage(e.target.value)} /> : <p id={`rev-msg-${c.id}`}>{c.message}</p>}
        </div>
        <div className="rev-field">
          <Label>{w.ifApproved}</Label>
          <p>{[w.approveLine[place]!(seat), w.lessonStays(seat), w.autoOff].join("\n")}</p>
        </div>
        {(c.why || c.lesson) && (
          <div className="rev-field">
            <Label>{w.whyLabel}</Label>
            <p>{[c.why, c.lesson ? w.fromLesson(c.lesson.text.replace(/\.$/, "")) : null].filter(Boolean).join("\n")}</p>
          </div>
        )}
      </div>
      <div className="rev-card-foot">
        <p className="cor-cap" role="status">
          {busy ? w.saving : err ? <span className="cor-state bad">{err}</span> : (said ?? "")}
        </p>
        {editing ? (
          <div className="rev-card-acts">
            <Btn kind="primary" disabled={busy || needsCommand || name.trim().length < 3 || what.trim().length < 3 || message.trim().length < 3} onClick={() => decide.mutate({ action: "approve", edit: edit() })} data-control="aprobar-editada">
              {w.approveEdited}
            </Btn>
            <Btn kind="secondary" disabled={busy || name.trim().length < 3} onClick={() => decide.mutate({ action: "edit", edit: edit() })} data-control="guardar-revision">
              {w.saveEdit}
            </Btn>
            <Btn kind="quiet" disabled={busy} onClick={() => setEditing(false)} data-control="cancelar-edicion">
              {w.cancelEdit}
            </Btn>
          </div>
        ) : (
          <div className="rev-card-acts">
            <Btn kind="primary" disabled={busy || needsCommand} onClick={() => decide.mutate({ action: "approve", edit: edit() })} data-control="aprobar-revision">
              {w.approve}
            </Btn>
            <Btn kind="secondary" disabled={busy} onClick={() => setEditing(true)} data-control="editar-revision">
              {w.edit}
            </Btn>
            <Btn kind="link" disabled={busy} onClick={() => decide.mutate({ action: "postpone" })} data-control="todavia-no">
              {w.notYet}
            </Btn>
            <Btn kind="link" disabled={busy} onClick={() => decide.mutate({ action: "keep-lesson" })} data-control="siga-leccion">
              {w.keepLesson}
            </Btn>
          </div>
        )}
      </div>
    </section>
  );
};

const errorOf = (e: unknown) => (e ? checkError(e instanceof ApiError ? e.code : "NETWORK", e instanceof ApiError && typeof e.detail.field === "string" ? e.detail.field : "") : null);

/** One catch on the card: the step it caught, the line the check printed, and «No sirve» (once) or what was said. */
const CatchRow = ({ k, seat, busy, onMark }: { k: ReviewCatchView; seat: (role: string) => string; busy: boolean; onMark: ((id: string) => void) | null }) => {
  const w = words(REVISIONES_WORDS);
  const title = catchTitle(k);
  const line = catchLine(k);
  return (
    <li className="rev-catch" data-catch={k.id} data-useful={k.not_useful ? "no" : "yes"}>
      <span className="rev-catch-body">
        <b>{title}</b>
        {line && <span className="rev-catch-line">{line}</span>}
      </span>
      {k.not_useful || !onMark ? (
        <span className={`rev-catch-said ${k.not_useful ? "no" : ""}`}>{catchVerdict(k, seat)}</span>
      ) : (
        <Btn kind="secondary" small disabled={busy} onClick={() => onMark(k.id)} aria-label={w.notUsefulFor(title)} data-control="no-sirve">
          {w.notUseful}
        </Btn>
      )}
    </li>
  );
};

/** PLA-I104-5 (frames B1 and B2): a check that is on, off or retired. On: where it runs, what it caught, let through
 *  and got wrong, its last catches with «No sirve», «Apagarla» and «Retirarla». Off: why, its last catches, that the
 *  lesson rides again, and the PO's fix to turn it on with. Only the text scrolls: the buttons stay in view. */
export const CheckCard = ({ c, project, home, slug = "" }: { c: ReviewCheckView; project: string; home: string; slug?: string }) => {
  const w = words(REVISIONES_WORDS);
  const client = useQueryClient();
  const seat = seatOf(c);
  const [sure, setSure] = useState(false);
  const [editing, setEditing] = useState(false);
  const [what, setWhat] = useState(c.fix?.what ?? c.what);
  const [message, setMessage] = useState(c.fix?.message ?? c.message);
  const [command, setCommand] = useState(c.fix?.command ?? c.command ?? "");
  const fresh = () => {
    void client.invalidateQueries({ queryKey: ["revisiones", slug] });
    void client.invalidateQueries({ queryKey: ["lessons", slug] });
  };
  const act = useMutation({
    mutationFn: useSingleFlight(({ action, input }: { action: ReviewSwitchAction; input?: ReviewSwitchInput }) => api.switchCheck(slug, c.id, action, input)),
    onSuccess: (_d, v) => {
      if (v.action === "fix") setEditing(false);
      setSure(false);
      fresh();
    },
  });
  const mark = useMutation({ mutationFn: useSingleFlight((id: string) => api.catchNotUseful(slug, id)), onSuccess: fresh });
  const busy = act.isPending || mark.isPending;
  const err = errorOf(act.error) ?? errorOf(mark.error);
  const said = mark.isSuccess ? (mark.data?.turned_off ? w.turnedOff : w.marked) : "";
  const off = c.state === "off";
  const noise = c.noise ?? { window: 0, not_useful: 0 };
  const head = off ? offHead(c) : `${w.state[c.state]} · ${w.runsOn[c.runs_on]}`;
  const acts = off ? offActions(c) : [];
  return (
    <section className={`cor-card rev-card ${off ? "is-off" : ""}`} aria-label={c.name} data-check-card={c.id} data-state={c.state}>
      <div className="rev-card-head">
        <div>
          <Label tone={off ? "amber" : undefined}>{head}</Label>
          <h3>{c.name}</h3>
        </div>
        <Link className="cor-btn quiet small" to={home} aria-label={w.close} data-control="cerrar-revision">
          ×
        </Link>
      </div>
      <div className="rev-card-scroll" tabIndex={0} aria-label={c.name}>
        {off && c.off_reason === "noisy" && (
          <div className="rev-field">
            <p className="rev-strong">{w.noiseLine(noise.not_useful, noise.window)}</p>
            <p>{w.noiseWhy}</p>
          </div>
        )}
        {!off && (
          <>
            <div className="rev-field">
              <Label>{w.whatLabel}</Label>
              <p>{c.what}</p>
            </div>
            <div className="rev-field">
              <Label>{w.whereLabel}</Label>
              <p>{w.whereLine[c.runs_on]!(seat, project)}</p>
            </div>
            <dl className="rev-counts">
              <div>
                <dd>{c.counts.caught}</dd>
                <dt>{w.counts.caught}</dt>
              </div>
              <div>
                <dd>{c.counts.passed}</dd>
                <dt>{w.counts.passed}</dt>
              </div>
              <div>
                <dd>{c.counts.not_useful}</dd>
                <dt>{w.counts.notUseful}</dt>
              </div>
            </dl>
          </>
        )}
        <div className="rev-field">
          <Label>{off ? w.lastAlerts : w.lastCaught}</Label>
          {c.last.length === 0 ? (
            <p>{c.state === "active" && c.runs_on === "product_test" && !c.counts.passed ? w.waitingTest(seat) : w.noCatches}</p>
          ) : (
            <ul className="rev-catches">
              {c.last.map((k) => (
                <CatchRow key={k.id} k={k} seat={seatName} busy={busy} onMark={c.state === "active" ? (id) => mark.mutate(id) : null} />
              ))}
            </ul>
          )}
        </div>
        {!off && (
          <div className="rev-field">
            <Label>{w.messageLabel(seat)}</Label>
            <p>{c.message}</p>
          </div>
        )}
        {off && c.lesson && c.lesson.state === "active" && <p className="rev-note">{w.lessonBack(seat)}</p>}
        {off && c.off_reason === "noisy" && (
          <div className="rev-field rev-fix" data-fix={c.fix ? "yes" : c.fix_asked ? "asked" : "none"}>
            <Label tone="violet">{w.fixHead}</Label>
            {editing ? (
              <>
                <label htmlFor={`fix-what-${c.id}`} className="cor-cap">{w.fixWhat}</label>
                <textarea id={`fix-what-${c.id}`} className="cor-textarea" rows={2} maxLength={600} value={what} onChange={(e) => setWhat(e.target.value)} />
                {c.runs_on === "plania_step" && (
                  <>
                    <label htmlFor={`fix-cmd-${c.id}`} className="cor-cap">{w.commandLabel}</label>
                    <input id={`fix-cmd-${c.id}`} className="cor-input" maxLength={400} value={command} onChange={(e) => setCommand(e.target.value)} />
                  </>
                )}
                <label htmlFor={`fix-msg-${c.id}`} className="cor-cap">{w.fixMessage}</label>
                <textarea id={`fix-msg-${c.id}`} className="cor-textarea" rows={2} maxLength={600} value={message} onChange={(e) => setMessage(e.target.value)} />
              </>
            ) : c.fix ? (
              <p>{[c.fix.note, c.fix.what && c.fix.what !== c.what ? `${w.fixWhat}: ${c.fix.what}` : null].filter(Boolean).join("\n")}</p>
            ) : (
              <p>{c.fix_asked ? w.fixWriting : w.fixNone}</p>
            )}
          </div>
        )}
        {c.state === "retired" && <p className="rev-note">{w.retiredLine}</p>}
      </div>
      {c.state !== "retired" && (
        <div className="rev-card-foot">
          <p className="cor-cap" role="status">
            {busy ? w.saving : err ? <span className="cor-state bad">{err}</span> : sure ? w.retireSure : said}
          </p>
          {sure ? (
            <div className="rev-card-acts">
              <Btn kind="primary" disabled={busy} onClick={() => act.mutate({ action: "retire" })} data-control="retirar-si">
                {w.retireYes}
              </Btn>
              <Btn kind="secondary" disabled={busy} onClick={() => setSure(false)} data-control="retirar-no">
                {w.retireNo}
              </Btn>
            </div>
          ) : editing ? (
            <div className="rev-card-acts">
              <Btn kind="primary" disabled={busy || what.trim().length < 3 || message.trim().length < 3 || (c.runs_on === "plania_step" && !command.trim())} onClick={() => act.mutate({ action: "fix", input: { what, message, ...(c.runs_on === "plania_step" ? { command } : {}) } })} data-control="guardar-arreglo">
                {w.saveFix}
              </Btn>
              <Btn kind="quiet" disabled={busy} onClick={() => setEditing(false)} data-control="cancelar-arreglo">
                {w.cancelEdit}
              </Btn>
            </div>
          ) : (
            <div className="rev-card-acts">
              {!off && (
                <Btn kind="secondary" disabled={busy} onClick={() => act.mutate({ action: "off" })} data-control="apagar-revision">
                  {w.turnOff}
                </Btn>
              )}
              {acts.includes("on-fix") && (
                <Btn kind="primary" disabled={busy} onClick={() => act.mutate({ action: "on", input: { with_fix: true } })} data-control="encender-con-arreglo">
                  {w.onWithFix}
                </Btn>
              )}
              {acts.includes("edit-fix") && (
                <Btn kind="secondary" disabled={busy} onClick={() => setEditing(true)} data-control="editar-arreglo">
                  {w.editFix}
                </Btn>
              )}
              {acts.includes("ask-fix") && c.off_reason === "noisy" && (
                <Btn kind="primary" disabled={busy} onClick={() => act.mutate({ action: "ask-fix" })} data-control="pedir-arreglo">
                  {w.askFix}
                </Btn>
              )}
              {acts.includes("on") && (
                <Btn kind="secondary" disabled={busy} onClick={() => act.mutate({ action: "on" })} data-control="encender-revision">
                  {w.onAsIs}
                </Btn>
              )}
              <Btn kind="link" disabled={busy} onClick={() => setSure(true)} data-control="retirar-revision">
                {w.retire}
              </Btn>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

/** The page's three numbers (frame B1). */
export const Totals = ({ t }: { t: ReviewTotals }) => {
  const w = words(REVISIONES_WORDS);
  return (
    <dl className="rev-totals" data-totals>
      <div>
        <dd>{t.caught_month}</dd>
        <dt>{w.totals.caught}</dt>
      </div>
      <div>
        <dd>{t.reached_you}</dd>
        <dt>{w.totals.reached}</dt>
      </div>
      <div>
        <dd>{t.off}</dd>
        <dt>{w.totals.off(t.off)}</dt>
      </div>
    </dl>
  );
};

/** The work flowing from the agents to the owner across one grate per check (frame B1). Each grate opens its check.
 *  The dots only move along the band, and stand still under reduced motion. */
export const Stream = ({ checks, links }: { checks: ReviewCheckView[]; links: RevisionesLinks }) => {
  const w = words(REVISIONES_WORDS);
  const { grates, more } = streamOf(checks);
  if (grates.length === 0) return null;
  const seats = [...new Set(checks.filter((c) => c.state === "active" || c.state === "off").map((c) => seatOf(c).toUpperCase()))].slice(0, 3).join(" · ");
  return (
    <section className="rev-stream" aria-label={w.streamLabel} data-stream>
      <span className="rev-end">{seats || w.agents}</span>
      <div className="rev-band">
        <span className="rev-flow" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {grates.map((g) => (
          <Link key={g.id} className={`rev-grate ${g.kind}`} to={links.check(g.id)} aria-label={w.grateLabel(g.name, g.caught, g.kind === "off" ? w.offTag : w.state.active!.toLowerCase())} data-grate={g.id} data-kind={g.kind}>
            <b className="rev-grate-n">{g.caught}</b>
            <span className={`rev-grate tall ${g.kind === "off" ? "off" : g.kind === "photo" ? "wait" : ""}`} aria-hidden="true" />
            <span className="rev-grate-name">{g.name}</span>
            {g.kind !== "active" && <span className="rev-grate-tag">{g.kind === "off" ? w.offTag : w.photoTag}</span>}
          </Link>
        ))}
      </div>
      <span className="rev-end you">{w.you}</span>
      {more > 0 && <span className="rev-more cor-cap">{w.moreChecks(more)}</span>}
    </section>
  );
};

export const RevisionesBody = ({ checks, open, links, project = "", slug = "" }: { checks: ReviewCheckView[]; open: string | null; links: RevisionesLinks; project?: string; slug?: string; totals?: ReviewTotals }) => {
  const w = words(REVISIONES_WORDS);
  if (checks.length === 0) return <RevisionesEmpty lessons={links.lessons} />;
  const sel = checks.find((c) => c.id === open) ?? null;
  const list = (
    <ul className="rev-list" aria-label={w.listLabel}>
      {checks.map((c) => (
        <CheckRow key={c.id} c={c} to={c.id === open ? links.home : links.check(c.id)} selected={c.id === open} />
      ))}
    </ul>
  );
  // With nothing open the stream stands above the list; with a check open the card takes its place, so its buttons
  // stay in view at 1440x800.
  if (!sel)
    return (
      <>
        <Stream checks={checks} links={links} />
        {list}
      </>
    );
  return (
    <div className="rev-split">
      {list}
      {sel.state === "proposed" ? <ProposalCard key={sel.id} c={sel} project={project} slug={slug} home={links.home} /> : <CheckCard key={sel.id} c={sel} project={project} home={links.home} slug={slug} />}
    </div>
  );
};

export const RevisionesPage = ({ p, open, nav, links }: { p: OrgProject; open: string | null; nav: ReactNode; links: RevisionesLinks }) => {
  const w = words(REVISIONES_WORDS);
  const q = useQuery({ queryKey: ["revisiones", p.slug], queryFn: () => api.revisiones(p.slug), staleTime: 15_000 });
  return (
    <div className="rev eqn nv-page" data-revisiones={p.slug}>
      <div className="eq-head">{nav}</div>
      <header className="rev-head">
        <div className="rev-head-text">
          <Label as="h2">{w.title(p.title)}</Label>
          <p className="cor-cap">{w.sub}</p>
        </div>
        {q.data?.totals && q.data.checks.length > 0 && <Totals t={q.data.totals} />}
      </header>
      {q.isPending ? <RevisionesLoading /> : q.isError ? <RevisionesError onRetry={() => void q.refetch()} /> : <RevisionesBody checks={q.data.checks} open={open} links={links} project={p.title} slug={p.slug} />}
    </div>
  );
};
