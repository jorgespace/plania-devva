// PLA-I78-7..10: Pruebas › Flujos in plain words. Outside Modo experto each workflow is a card: one sentence, the strip
// file → job → what the PR shows → required, chips in labelled rows, its health, and every step with what it checks
// and where that meaning came from (editable, kept in Plania, never in the repo). Workflows GitHub runs without a file
// (Dependabot Updates) get a read-only card. Inside Modo experto the editable recipe stays; its warnings can be
// accepted with a reason (owner only, 90 days, back sooner when the file changes).
// PLA-I91-4: the cards became four numbers and one row per workflow (Cifras, Filas); one row opens at a time.
import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { readWorkflow, warnings, type Step, type Warn, type Workflow } from "@/lib/camino-ci";
import { askOf, barsOf, ciNumbers, gapsOf, healthOf, isDynamic, isSetup, meaningOf, pinLinkOf, requiredWhere, riskFp, riskId, riskOf, sentenceOf, stepId, whenOf, type Health } from "@/lib/camino-flujos";
import { caminoKey } from "./camino-query";
import { pruebasWords } from "@/lib/camino-pruebas-words";
import { agoText, githubStale } from "@/lib/camino";
import type { AcceptedRisk, CaminoRead, StepMeaning } from "@/lib/camino-types";
import { LOCALE } from "@/lib/locale";
import { Btn } from "./parts";
import type { Cambios } from "./camino-store";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
type Stage = (path: string, before: string, after: string | null, label: string) => void;

/** One staged config map (meanings, risks) or list (kept_flows): edits merge, and going back to the read drops it. */
function useConfigEntry<T>(r: CaminoRead, cambios: Cambios, key: "meanings" | "risks") {
  const orig = (r.config[key] ?? {}) as Record<string, T>;
  const staged = (cambios.staged(key) as { patch: Record<string, Record<string, T>> } | undefined)?.patch[key];
  const cur = staged ?? orig;
  const label = key === "meanings" ? pruebasWords().label.meanings : pruebasWords().label.risks;
  const set = (id: string, v: T | null) => {
    const next = { ...cur };
    if (v === null) delete next[id];
    else next[id] = v;
    if (JSON.stringify(next) === JSON.stringify(orig)) cambios.drop(key);
    else cambios.stage({ key, change: { kind: "config", label, patch: { [key]: next } }, dest: "plania", from: String(Object.keys(orig).length), to: String(Object.keys(next).length) });
  };
  return { cur, orig, set, staged: !!staged };
}
export function useKept(r: CaminoRead, cambios: Cambios) {
  const orig = r.config.kept_flows ?? [];
  const cur = (cambios.staged("kept_flows") as { patch: { kept_flows: string[] } } | undefined)?.patch.kept_flows ?? orig;
  const toggle = (path: string) => {
    const next = cur.includes(path) ? cur.filter((x) => x !== path) : [...cur, path];
    if (next.length === orig.length && next.every((x) => orig.includes(x))) cambios.drop("kept_flows");
    else cambios.stage({ key: "kept_flows", change: { kind: "config", label: pruebasWords().label.kept, patch: { kept_flows: next } }, dest: "plania", from: orig.join(", ") || "—", to: next.join(", ") || "—" });
  };
  return { has: (p: string) => cur.includes(p), toggle };
}

const fmtDay = (iso: string) => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" }).format(new Date(iso));

/** PLA-I91-4: the four numbers on top of Pruebas. */
export const Cifras = ({ r }: { r: CaminoRead }) => {
  const w = pruebasWords().ficha.nums;
  const now = new Date();
  const n = ciNumbers(r, now);
  if (!n) return null;
  const ago = n.last ? (agoText(n.last.at, now) ?? "") : "";
  return (
    <div className="cpr-nums" data-cifras>
      <div className="cpr-num" data-cifra="flujos">
        <span className="cpr-num-l">{w.flows}</span>
        <b>{n.flows}</b>
      </div>
      <div className="cpr-num" data-cifra="exigidas">
        <span className="cpr-num-l">{w.required(n.branch)}</span>
        <b>{n.required}</b>
      </div>
      <div className="cpr-num" data-cifra="ultima" data-estado={!n.last ? "nunca" : n.last.ok === true ? "paso" : n.last.ok === false ? "fallo" : "en-curso"}>
        <span className="cpr-num-l">{w.last}</span>
        <b className={cls("cpr-num-s", n.last?.ok === true && "ok-t", n.last?.ok === false && "bad-t")}>{!n.last ? w.none : n.last.ok === true ? w.ok(ago) : n.last.ok === false ? w.bad(ago) : w.going(ago)}</b>
      </div>
      <div className="cpr-num" data-cifra="avisos">
        <span className="cpr-num-l">{w.warns}</span>
        <b className={n.warnings ? "warn-t" : ""}>{n.warnings}</b>
      </div>
    </div>
  );
};

/** PLA-I91-4: one row per workflow (name, when it runs, required, its last 20 runs, warnings); one row open at a time
 * with its facts, warnings and every step. Replaces the PLA-I78-8 cards; the plain words and the meanings stay.
 * Ajustes y Despliegue redesign: the rows are a table card and the open workflow is its own card under it, with a
 * close button; a click on its row still toggles it. On the phone the rows fold to a list and say «Exigida» and
 * «Avisos» in words. */
export const Filas = ({ r, cambios, stage, onDeps }: { r: CaminoRead; cambios: Cambios; stage: Stage; onDeps: () => void }) => {
  const w = pruebasWords().ficha;
  const [open, setOpen] = useState<string | null>(null);
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  if (!g || (!g.workflow_files.length && !g.workflows.length)) return null;
  const dyn = g.workflows.filter((x) => isDynamic(x.path));
  const toggle = (path: string) => setOpen((o) => (o === path ? null : path));
  const close = () => setOpen(null);
  const openFile = g.workflow_files.find((f) => f.path === open);
  const openDyn = dyn.find((d) => d.path === open);
  return (
    <>
      <section className="cpr" data-fichas={g.workflow_files.length + dyn.length} aria-label={w.title}>
        <h3 className="cpr-h">{w.title}</h3>
        <p className="cpr-lead">{w.lead}</p>
        <div className="cpr-tbl">
          <div className="cpr-grid cpr-head" aria-hidden>
            <span>{w.cols.flow}</span>
            <span>{w.cols.when}</span>
            <span>{w.cols.req}</span>
            <span>{w.cols.runs}</span>
            <span>{w.cols.warns}</span>
          </div>
          {g.workflow_files.map((f) => (
            <Fila key={f.path} part="row" r={r} cambios={cambios} path={f.path} text={f.text} stage={stage} open={open === f.path} onToggle={() => toggle(f.path)} />
          ))}
          {dyn.map((d) => (
            <FilaDyn key={d.id} part="row" r={r} name={d.name} path={d.path} open={open === d.path} onToggle={() => toggle(d.path)} onDeps={onDeps} />
          ))}
        </div>
      </section>
      {openFile && <Fila key={`p-${openFile.path}`} part="panel" r={r} cambios={cambios} path={openFile.path} text={openFile.text} stage={stage} open onToggle={close} />}
      {openDyn && <FilaDyn key={`p-${openDyn.path}`} part="panel" r={r} name={openDyn.name} path={openDyn.path} open onToggle={close} onDeps={onDeps} />}
    </>
  );
};

const panelId = (path: string) => "cpr-" + path.replace(/[^a-z0-9]+/gi, "-");

const Bars = ({ r, path, last }: { r: CaminoRead; path: string; last: { conclusion: string | null; at: string } | null | undefined }) => {
  const w = pruebasWords().ficha;
  const bars = barsOf(r, path);
  if (!bars.length) return <span className="cpr-none">{w.noRuns}</span>;
  return (
    <>
      <span className="cpr-spark" aria-hidden>
        {bars.map((b, i) => (
          <i key={i} className={b} />
        ))}
      </span>
      {last && <span className="sr-only">{w.runsSr(last.conclusion === "success" ? true : last.conclusion === "failure" ? false : null, agoText(last.at, new Date()) ?? "")}</span>}
    </>
  );
};

/** The open workflow's own card: its name and file, and the button that closes it. */
const Panel = ({ id, name, path, onClose, children, ...rest }: { id: string; name: ReactNode; path: string; onClose: () => void; children: ReactNode } & React.HTMLAttributes<HTMLElement>) => {
  const w = pruebasWords().ficha;
  return (
    <section className="cpr-open" id={id} aria-label={path} {...rest}>
      <div className="cpr-open-h">
        <div className="cpr-open-t">
          <h3 className="cpr-h">{name}</h3>
          <code className="cpr-path">{path}</code>
        </div>
        <button type="button" className="cpr-close" aria-expanded aria-controls={id} aria-label={w.close(typeof name === "string" ? name : path)} onClick={onClose} data-cerrar={path}>
          <svg aria-hidden width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />
          </svg>
        </button>
      </div>
      {children}
    </section>
  );
};

const Fila = ({ part, r, cambios, path, text, stage, open, onToggle }: { part: "row" | "panel"; r: CaminoRead; cambios: Cambios; path: string; text: string; stage: Stage; open: boolean; onToggle: () => void }) => {
  const pw = pruebasWords();
  const w = pw.ficha;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const wf: Workflow = readWorkflow(path, text);
  const hl = healthOf(r, path, wf);
  const req = requiredWhere(r, wf.checkNames);
  const pub = r.config.branches.published;
  const reqAll = [...new Set([...Object.values(r.config.required_checks).flat(), ...(g?.rules.list.filter((x) => x.enforcement === "active").flatMap((x) => x.required_checks) ?? [])])];
  const lastCommit = g?.commits[0]?.date;
  const quietDays = lastCommit ? Math.floor((Date.now() - new Date(lastCommit).getTime()) / 86_400_000) : null;
  const warns = wf.error ? [] : warnings(wf, { required: reqAll, publicRepo: !!g && !g.repo.private, quietDays });
  const now = new Date();
  const live = warns.filter((x) => !riskOf(r, path, wf, x, now)?.live);
  const accepted = warns.length - live.length;
  const quiet = hl.unused || hl.kept;
  const meanings = useConfigEntry<StepMeaning>(r, cambios, "meanings");
  const readOnly = wf.permissions === "read" || wf.permissions === "none";
  const timed = wf.jobs.length > 0 && wf.jobs.every((j) => j.timeout);
  const id = panelId(path);
  if (part === "row")
    return (
      <div className={cls("cpr-row", open && "open")} data-ficha={path}>
        <button type="button" className="cpr-grid cpr-btn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle} data-fila={path}>
          <span className="cpr-name">
            <b>
              {wf.name}
              {hl.unused && !hl.kept && (
                <span className="cpr-tag">
                  <i aria-hidden />
                  {w.unusedChip}
                </span>
              )}
            </b>
            <span className="cpr-path">{path}</span>
          </span>
          <span className="cpr-when">
            <span className="cpr-l">{w.cols.when}: </span>
            {wf.error ? "—" : whenOf(wf)}
          </span>
          <span className="cpr-req" data-exigida={req.length ? req.join(",") : "ninguna"}>
            <span className="cpr-l">{w.cols.req}: </span>
            <span className={req.includes(pub) ? "ok-t" : undefined}>{req.includes(pub) ? w.reqYes : req.length ? w.reqElse(req) : w.reqNo}</span>
          </span>
          <span className="cpr-runs">
            <Bars r={r} path={path} last={hl.h?.last} />
          </span>
          <span className="cpr-warn" data-avisos={live.length}>
            <span className="cpr-l">{w.cols.warns}: </span>
            <b className={live.length && !quiet ? "warn-t" : undefined}>{live.length}</b>
          </span>
        </button>
      </div>
    );
  const pin = live.map((x) => (pinLinkOf(r, x) ? x : null)).find(Boolean);
  return (
    <Panel id={id} name={wf.name} path={path} onClose={onToggle} data-ficha-abierta={path}>
      {wf.error ? (
        <p className="cpr-err bad-t">{wf.error}</p>
      ) : (
        <>
          <p className="cpr-sentence" data-frase>
            {sentenceOf(wf)}
          </p>
          <div className="cpr-facts" data-tira>
            <span className={readOnly ? "" : "warn-t"} title={readOnly ? w.lock : undefined}>
              {readOnly ? w.facts.read : w.facts.write}
            </span>
            <span className={wf.secrets.length && !quiet ? "bad-t" : ""}>{wf.secrets.length ? w.facts.secrets(wf.secrets.join(", ")) : w.facts.noSecrets}</span>
            <span className={timed ? "" : "warn-t"}>{w.facts.timeout(timed ? Math.max(...wf.jobs.map((j) => j.timeout ?? 0)) : null)}</span>
            {wf.cancels && <span>{w.facts.cancels}</span>}
            {wf.actions.length > 0 && <span className={wf.actions.every((a) => a.pinned) ? "" : "warn-t"}>{wf.actions.every((a) => a.pinned) ? w.facts.pinned : w.facts.tags}</span>}
          </div>
          <UnusedBox hl={hl} path={path} r={r} cambios={cambios} stage={stage} original={text} />
          {(live.length > 0 || accepted > 0) && (
            <div className="cpr-warns">
              <span className="cpr-cap warn">{w.warnsTitle}</span>
              <ul>
                {live.map((x) => (
                  <li key={x.id} className={quiet ? "quiet" : undefined} data-aviso={x.id}>
                    <i aria-hidden />
                    <span>{x.text}</span>
                  </li>
                ))}
              </ul>
              <p className="cpr-note">
                {accepted > 0 ? w.accepted(accepted) + " · " : ""}
                {w.warnsFix}
              </p>
              {pin && (
                <p className="cpr-note">
                  <PinLink r={r} warn={pin} />
                </p>
              )}
            </div>
          )}
          {wf.jobs.map((j) => {
            const setup = j.steps.filter(isSetup);
            const rest = j.steps.filter((s) => !isSetup(s));
            return (
              <div key={j.id} className="cpr-job" data-trabajo={j.id}>
                <span className="cpr-cap">
                  {j.name} · {w.steps(j.steps.length)}
                </span>
                {setup.length > 0 && (
                  <details className="cpr-prep">
                    <summary>{w.prepare(setup.length + (j.services?.length ?? 0))}</summary>
                    <ul>
                      {(j.services ?? []).map((sv) => (
                        <li key={sv}>services: {sv}</li>
                      ))}
                      {setup.map((s) => (
                        <li key={s.i}>{s.uses ?? s.run}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <ol className="cpr-steps" aria-label={w.meaningsLabel}>
                  {rest.map((s, k) => (
                    <Meaning key={s.i} r={r} path={path} job={j.id} s={s} n={k + 1} meanings={meanings} />
                  ))}
                </ol>
              </div>
            );
          })}
          <AskMeanings r={r} path={path} wf={wf} />
        </>
      )}
    </Panel>
  );
};

/** PLA-I89-5 (PLA-I78-13): under the unpinned-actions warning, while the dependency bot does not watch the actions, a
 * link straight to that switch in Actualizaciones (#ci-deps.actions opens Modo experto on it). */
export const PinLink = ({ r, warn }: { r: CaminoRead; warn: Warn }) => {
  const href = pinLinkOf(r, warn);
  if (!href) return null;
  const w = pruebasWords().ficha.pinLink;
  return (
    <span className="cam-hint" data-fijar-enlace>
      {" "}
      {w.text}{" "}
      <a
        className="cor-inline"
        href={href}
        // The same hash twice fires no hashchange: say it again so a second click still lands.
        onClick={() => window.location.hash === href && window.dispatchEvent(new HashChangeEvent("hashchange"))}
        data-control="vigilar-acciones"
      >
        {w.link}
      </a>
    </span>
  );
};

/** PLA-I89-5: steps nobody explained get one line and a button: an agent writes them once, kept in Plania. */
const AskMeanings = ({ r, path, wf }: { r: CaminoRead; path: string; wf: Workflow }) => {
  const w = pruebasWords().ficha.ask;
  const client = useQueryClient();
  const gaps = gapsOf(r, path, wf);
  const ask = useMutation({ mutationFn: () => api.caminoAskMeanings(r.slug, path, gaps), onSuccess: (read) => client.setQueryData(caminoKey(r.slug), read) });
  if (askOf(r, path, new Date()) === "asking")
    return (
      <p className="cpr-note" role="status" data-pedido-agente="escribiendo">
        {w.asking}
      </p>
    );
  if (!gaps.length) return null;
  const err = ask.error instanceof ApiError && ask.error.code === "CAMINO_NO_AGENT" ? w.noAgent : ask.error ? w.failed : null;
  return (
    <div className="cpr-ask" data-pedido-agente={gaps.length}>
      <div className="cpr-acts">
        <Btn kind="secondary" small disabled={ask.isPending} onClick={() => ask.mutate()} data-control="pedir-significados">
          {w.btn(gaps.length)}
        </Btn>
      </div>
      <p className={err ? "cpr-note bad-t" : "cpr-note"} role={err ? "alert" : undefined}>
        {err ?? w.hint}
      </p>
    </div>
  );
};

const FilaDyn = ({ part, r, name, path, open, onToggle, onDeps }: { part: "row" | "panel"; r: CaminoRead; name: string; path: string; open: boolean; onToggle: () => void; onDeps: () => void }) => {
  const w = pruebasWords().ficha;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const id = panelId(path);
  const wid = g?.workflows.find((x) => x.path === path)?.id;
  const last = wid !== undefined ? g?.wf_health?.[String(wid)]?.last : null;
  const dependabot = /dependabot/i.test(path) || /dependabot/i.test(name);
  if (part === "row")
    return (
      <div className={cls("cpr-row", open && "open")} data-flujo={path} data-flujo-dinamico>
        <button type="button" className="cpr-grid cpr-btn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle} data-fila={path}>
          <span className="cpr-name">
            <b>{name}</b>
            <span className="cpr-path">{path}</span>
          </span>
          <span className="cpr-when">
            <span className="cpr-l">{w.cols.when}: </span>
            {w.dyn.when}
          </span>
          <span className="cpr-req">
            <span className="cpr-l">{w.cols.req}: </span>
            {w.reqNo}
          </span>
          <span className="cpr-runs">
            <Bars r={r} path={path} last={last} />
          </span>
          <span className="cpr-warn">
            <span className="cpr-l">{w.cols.warns}: </span>
            <b>0</b>
          </span>
        </button>
      </div>
    );
  return (
    <Panel id={id} name={name} path={path} onClose={onToggle} data-flujo-dinamico>
      <p className="cpr-sentence">{dependabot ? w.dyn.text : w.dyn.other}</p>
      {dependabot && (
        <div className="cpr-acts">
          <Btn kind="secondary" small onClick={onDeps} data-control="ver-actualizaciones">
            {w.dyn.see}
          </Btn>
        </div>
      )}
    </Panel>
  );
};

export const DynamicCard = ({ name, path, onDeps }: { name: string; path: string; onDeps: () => void }) => {
  const w = pruebasWords().ficha.dyn;
  const dependabot = /dependabot/i.test(path) || /dependabot/i.test(name);
  return (
    <section className="cfl-card" data-flujo={path} data-flujo-dinamico aria-label={name}>
      <div className="cfl-card-h">
        <div className="cfl-card-t">
          <span className="cfl-name">
            <h3 className="cpr-h">{name}</h3>
            <span className="cpr-tag">
              <i aria-hidden />
              {w.badge}
            </span>
          </span>
        </div>
      </div>
      <p className="cpr-note">{dependabot ? w.text : w.other}</p>
      {dependabot && (
        <div className="cpr-acts">
          <Btn kind="quiet" small onClick={onDeps} data-control="ver-actualizaciones">
            {w.see}
          </Btn>
        </div>
      )}
    </section>
  );
};

export const HealthLine = ({ hl, path, r, cambios, stage, original }: { hl: Health; path: string; r: CaminoRead; cambios: Cambios; stage: Stage; original: string }) => {
  const w = pruebasWords().ficha.health;
  if (!hl.h) return null;
  const h = hl.h;
  // PLA-I91-4: no «N de M pasaron»: the bars say it.
  return (
    <div className="cfl-health" data-salud={hl.unused ? (hl.kept ? "respaldo" : "sin-uso") : "en-uso"}>
      <p className="cpr-note">
        {h.last ? w.last(agoText(h.last.at, new Date()) ?? "", h.last.conclusion === "success" ? true : h.last.conclusion === "failure" ? false : null) : w.never}
        {h.recent.length > 0 && (
          <span className="cpr-spark" aria-hidden>
            {h.recent
              .slice(0, 20)
              .reverse()
              .map((x, i) => (
                <i key={i} className={x.conclusion === "success" ? "ok" : x.conclusion === "failure" ? "bad" : ""} />
              ))}
          </span>
        )}
      </p>
      <UnusedBox hl={hl} path={path} r={r} cambios={cambios} stage={stage} original={original} />
    </div>
  );
};

/** PLA-I78-9: a workflow that never passed: delete it, or keep it as a fallback (its warnings then stop counting). */
const UnusedBox = ({ hl, path, r, cambios, stage, original }: { hl: Health; path: string; r: CaminoRead; cambios: Cambios; stage: Stage; original: string }) => {
  const w = pruebasWords().ficha.health;
  const kept = useKept(r, cambios);
  if (!hl.unused) return null;
  const isKept = kept.has(path);
  return (
    <div className={cls("cam-box cpr-unused", isKept ? "info" : "warn")} data-sin-uso={isKept ? "respaldo" : "sin-uso"}>
      {isKept ? (
        <>
          {w.kept}{" "}
          <Btn kind="quiet" small onClick={() => kept.toggle(path)} data-control={`respaldo-${path}`}>
            {w.unkeep}
          </Btn>
        </>
      ) : (
        <>
          <b>{w.unused}.</b> {hl.missing.length ? w.missing(hl.missing) : ""} {w.quiet}
          <div className="cpr-acts">
            {!githubStale(r) && (
              <Btn kind="secondary" small onClick={() => stage(path, original, null, pruebasWords().label.del(path))} data-control={`borrar-flujo-${path}`}>
                {w.del}
              </Btn>
            )}
            <Btn kind="quiet" small onClick={() => kept.toggle(path)} data-control={`respaldo-${path}`}>
              {w.keep}
            </Btn>
          </div>
        </>
      )}
    </div>
  );
};

// PLA-I91-4: one line per step: number, what it checks (or its command, muted, when nobody explained it yet), and
// «Explicar» where nobody explained it, «Cambiar» where someone did. The command and where the meaning came from sit
// in the line's title.
const Meaning = ({ r, path, job, s, n, meanings }: { r: CaminoRead; path: string; job: string; s: Step; n: number; meanings: ReturnType<typeof useConfigEntry<StepMeaning>> }) => {
  const w = pruebasWords().ficha;
  const id = stepId(path, job, s);
  const staged = meanings.cur[id];
  const m = staged ? { text: staged.text, source: staged.by } : meaningOf(r, path, job, s);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text ?? "");
  const title = s.name ?? s.run ?? s.uses ?? "";
  const save = () => {
    meanings.set(id, draft.trim() ? { text: draft.trim(), by: "owner" } : null);
    setEditing(false);
  };
  return (
    <li className={cls("cpr-step", s.off && "off")} data-significado={m.source} title={title + " · " + w.src[m.source]}>
      <span className="cpr-step-n" aria-hidden>
        {n}
      </span>
      {editing ? (
        <input className="cor-input cpr-step-in" value={draft} maxLength={240} autoFocus aria-label={w.meaningLabel(title)} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      ) : m.text ? (
        <span className="cpr-step-t">{m.text}</span>
      ) : (
        <span className="cpr-step-t none">
          <code>{title}</code>
        </span>
      )}
      {editing ? (
        <Btn kind="secondary" small onClick={save} data-control={`guardar-significado-${n}`}>
          {w.save}
        </Btn>
      ) : (
        <Btn kind="link" small className="cpr-step-edit" onClick={() => (setDraft(m.text ?? ""), setEditing(true))} aria-label={`${m.text ? w.edit : w.write}: ${title}`} data-control={`significado-${job}-${s.i}`}>
          {m.text ? w.edit : w.write}
        </Btn>
      )}
    </li>
  );
};

/** PLA-I78-10: a warning's «Aceptar el riesgo…», its accepted line, or the line that says why it came back. The state
 * is one hook; the line (under the warning) and the buttons (beside its fix) draw from it. */
export function useRisk(r: CaminoRead, cambios: Cambios, path: string, wf: Workflow, warn: Warn) {
  const risks = useConfigEntry<AcceptedRisk>(r, cambios, "risks");
  const id = riskId(path, warn.id);
  const st = riskOf(r, path, wf, warn, new Date());
  const stagedNew = !!(risks.staged && risks.cur[id] && !r.config.risks?.[id]);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<AcceptedRisk["reason"]>("github_actions");
  const [note, setNote] = useState("");
  const accept = () => {
    risks.set(id, { reason, note: note.trim(), fp: riskFp(wf, warn), at: new Date().toISOString(), by: "owner" });
    setOpen(false);
  };
  return { warn, st, stagedNew, open, setOpen, reason, setReason, note, setNote, accept, drop: () => risks.set(id, null) };
}
type Risk = ReturnType<typeof useRisk>;

export const RiskLine = ({ k }: { k: Risk }) => {
  const w = pruebasWords().ficha.risk;
  if (k.stagedNew)
    return (
      <span className="cfl-risk" data-riesgo="en-cambio">
        {w.staged}
      </span>
    );
  if (k.st?.live)
    return (
      <span className="cfl-risk" data-riesgo="aceptado">
        {w.line(w.reasons[k.st.risk.reason], fmtDay(k.st.risk.at), fmtDay(k.st.until), k.st.risk.note)}
      </span>
    );
  return (
    <>
      {k.st && (
        <span className="cfl-risk warn-t" data-riesgo="volvio">
          {w.back(k.st.why === "expired" ? "expired" : "changed")}
        </span>
      )}
      {k.open && (
        <span className="cfl-accept" role="group" aria-label={w.title}>
          <b>{w.title}</b>
          <select className="cor-input" value={k.reason} onChange={(e) => k.setReason(e.target.value as AcceptedRisk["reason"])} aria-label={w.title} data-campo={`motivo-${k.warn.id}`}>
            {(Object.keys(w.reasons) as AcceptedRisk["reason"][]).map((x) => (
              <option key={x} value={x}>
                {w.reasons[x]}
              </option>
            ))}
          </select>
          <input className="cor-input" value={k.note} maxLength={300} placeholder={w.note} aria-label={w.note} onChange={(e) => k.setNote(e.target.value)} />
          <span className="cfl-acts">
            <Btn kind="primary" small disabled={k.reason === "other" && !k.note.trim()} onClick={k.accept} data-control={`confirmar-riesgo-${k.warn.id}`}>
              {w.ok}
            </Btn>
            <Btn kind="quiet" small onClick={() => k.setOpen(false)}>
              {pruebasWords().cancel}
            </Btn>
          </span>
        </span>
      )}
    </>
  );
};

export const RiskAct = ({ k }: { k: Risk }) => {
  const w = pruebasWords().ficha.risk;
  if (k.stagedNew)
    return (
      <Btn kind="quiet" small onClick={k.drop}>
        {pruebasWords().cancel}
      </Btn>
    );
  if (k.st?.live)
    return (
      <Btn kind="quiet" small onClick={k.drop} data-control={`quitar-riesgo-${k.warn.id}`}>
        {w.undo}
      </Btn>
    );
  if (k.open) return null;
  return (
    <Btn kind="quiet" small onClick={() => k.setOpen(true)} data-control={`aceptar-riesgo-${k.warn.id}`}>
      {w.accept}
    </Btn>
  );
};
