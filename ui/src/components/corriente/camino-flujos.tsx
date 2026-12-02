// PLA-I78-7..10: Pruebas › Flujos in plain words. Outside Modo experto each workflow is a card: one sentence, the strip
// file → job → what the PR shows → required, chips in labelled rows, its health, and every step with what it checks
// and where that meaning came from (editable, kept in Plania, never in the repo). Workflows GitHub runs without a file
// (Dependabot Updates) get a read-only card. Inside Modo experto the editable recipe stays; its warnings can be
// accepted with a reason (owner only, 90 days, back sooner when the file changes).
import { useState } from "react";
import { readWorkflow, warnings, type Step, type Warn, type Workflow } from "@/lib/camino-ci";
import { healthOf, isDynamic, isSetup, meaningOf, requiredWhere, riskFp, riskId, riskOf, sentenceOf, stepId, type Health } from "@/lib/camino-flujos";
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

export const Fichas = ({ r, cambios, stage, onDeps }: { r: CaminoRead; cambios: Cambios; stage: Stage; onDeps: () => void }) => {
  const w = pruebasWords().ficha;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  if (!g || (!g.workflow_files.length && !g.workflows.length)) return null;
  const dyn = g.workflows.filter((x) => isDynamic(x.path));
  return (
    <section className="cam-wfs" data-fichas={g.workflow_files.length + dyn.length} aria-label={w.title}>
      <h3 className="cam-cap">{w.title}</h3>
      <p className="cam-hint">{w.lead}</p>
      {g.workflow_files.map((f) => (
        <Ficha key={f.path} r={r} cambios={cambios} path={f.path} text={f.text} stage={stage} />
      ))}
      {dyn.map((d) => (
        <DynamicCard key={d.id} name={d.name} path={d.path} onDeps={onDeps} />
      ))}
    </section>
  );
};

export const DynamicCard = ({ name, path, onDeps }: { name: string; path: string; onDeps: () => void }) => {
  const w = pruebasWords().ficha.dyn;
  const dependabot = /dependabot/i.test(path) || /dependabot/i.test(name);
  return (
    <div className="cam-wf" data-flujo={path} data-flujo-dinamico>
      <div className="cam-wf-h">
        <span className="cam-acts">
          <b>{name}</b>
          <span className="cam-chip dim">{w.badge}</span>
        </span>
      </div>
      <p className="cam-hint">{dependabot ? w.text : w.other}</p>
      {dependabot && (
        <div className="cam-acts">
          <Btn kind="quiet" small onClick={onDeps} data-control="ver-actualizaciones">
            {w.see}
          </Btn>
        </div>
      )}
    </div>
  );
};

export const HealthLine = ({ hl, path, r, cambios, stage, original }: { hl: Health; path: string; r: CaminoRead; cambios: Cambios; stage: Stage; original: string }) => {
  const w = pruebasWords().ficha.health;
  const kept = useKept(r, cambios);
  if (!hl.h) return null;
  const h = hl.h;
  const isKept = kept.has(path);
  return (
    <div className="cam-health" data-salud={hl.unused ? (isKept ? "respaldo" : "sin-uso") : "en-uso"}>
      {h.last ? <span>{w.last(agoText(h.last.at, new Date()) ?? "", h.last.conclusion === "success" ? true : h.last.conclusion === "failure" ? false : null)}</span> : <span>{w.never}</span>}
      {h.total > 0 && <span className="cam-hint">{w.counts(h.success, h.total)}</span>}
      {h.recent.length > 0 && (
        <span className="cam-spark" aria-hidden>
          {h.recent
            .slice(0, 20)
            .reverse()
            .map((x, i) => (
              <i key={i} className={x.conclusion === "success" ? "ok" : x.conclusion === "failure" ? "bad" : ""} />
            ))}
        </span>
      )}
      {hl.unused && (
        <div className={cls("cam-box", isKept ? "info" : "warn")} style={{ flexBasis: "100%" }}>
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
              <div className="cam-acts">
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
      )}
    </div>
  );
};

const Ficha = ({ r, cambios, path, text, stage }: { r: CaminoRead; cambios: Cambios; path: string; text: string; stage: Stage }) => {
  const pw = pruebasWords();
  const w = pw.ficha;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const wf: Workflow = readWorkflow(path, text);
  const hl = healthOf(r, path, wf);
  const names = wf.checkNames;
  const req = requiredWhere(r, names);
  const reqAll = [...new Set([...Object.values(r.config.required_checks).flat(), ...(g?.rules.list.filter((x) => x.enforcement === "active").flatMap((x) => x.required_checks) ?? [])])];
  const lastCommit = g?.commits[0]?.date;
  const quietDays = lastCommit ? Math.floor((Date.now() - new Date(lastCommit).getTime()) / 86_400_000) : null;
  const warns = warnings(wf, { required: reqAll, publicRepo: !!g && !g.repo.private, quietDays });
  const now = new Date();
  const accepted = warns.filter((x) => riskOf(r, path, wf, x, now)?.live).length;
  const meanings = useConfigEntry<StepMeaning>(r, cambios, "meanings");
  if (wf.error) return null;
  const readOnly = wf.permissions === "read" || wf.permissions === "none";
  return (
    <div className="cam-wf" data-ficha={path}>
      <div className="cam-wf-h">
        <span className="cam-acts">
          <b>{wf.name}</b>
          <span className="cor-mono cam-hint">{path}</span>
        </span>
      </div>
      <p className="cam-line" data-frase>
        {sentenceOf(wf)}
      </p>
      <HealthLine hl={hl} path={path} r={r} cambios={cambios} stage={stage} original={text} />
      <div className="cam-strip" data-tira>
        <div>
          <small>{w.strip.file}</small>
          <span>{path.split("/").pop()}</span>
        </div>
        <div>
          <small>{w.strip.job}</small>
          <span>{wf.jobs.map((j) => j.id).join(", ")}</span>
        </div>
        <div>
          <small>{w.strip.seen}</small>
          <span className={wf.on.pr ? "" : "cam-hint"}>{wf.on.pr ? names.join(", ") : w.health.notOnPr}</span>
        </div>
        <div data-exigida={req.length ? req.join(",") : "ninguna"}>
          <small>{w.strip.req}</small>
          <span className={req.length ? "ok-t" : "warn-t"}>{req.length ? w.reqIn(req) : w.reqNone}</span>
        </div>
      </div>
      <div className="cam-chiprow">
        <small>{w.rows.when}</small>
        <div className="cam-chips">
          {wf.on.pr && <span className="cam-chip">{pw.chips.pr(wf.on.pr === "*" ? pw.chips.all : wf.on.pr.join(", "))}</span>}
          {wf.on.push && <span className="cam-chip">{pw.chips.push(wf.on.push === "*" ? pw.chips.all : wf.on.push.join(", "))}</span>}
          {wf.on.dispatch && <span className="cam-chip">{pw.chips.dispatch}</span>}
          {wf.on.schedule.length > 0 && <span className="cam-chip">{pw.chips.schedule}</span>}
        </div>
        <small>{w.rows.touch}</small>
        <div className="cam-chips">
          <span className={cls("cam-chip", readOnly ? "ok" : "warn")} title={readOnly ? w.lock : undefined}>
            {readOnly ? "🔒 " : ""}
            {readOnly ? pw.chips.read : pw.chips.write}
          </span>
          <span className={cls("cam-chip", wf.secrets.length ? (hl.unused ? "dim" : "bad") : "ok")}>{wf.secrets.length ? pw.chips.secrets(wf.secrets.join(", ")) : pw.chips.noSecrets}</span>
        </div>
        <small>{w.rows.behave}</small>
        <div className="cam-chips">
          <span className={cls("cam-chip", wf.jobs.every((j) => j.timeout) ? "ok" : "warn")}>{w.timeout(wf.jobs.every((j) => j.timeout) ? Math.max(...wf.jobs.map((j) => j.timeout ?? 0)) : null)}</span>
          {wf.cancels && <span className="cam-chip ok">{pw.chips.cancels}</span>}
          {wf.actions.length > 0 && <span className={cls("cam-chip", wf.actions.every((a) => a.pinned) ? "ok" : "warn")}>{wf.actions.every((a) => a.pinned) ? pw.chips.pinned : pw.chips.tags}</span>}
        </div>
        <small>{w.rows.noticed}</small>
        <div className="cam-chips">
          <span className={cls("cam-chip", warns.length - accepted === 0 ? "ok" : hl.unused || hl.kept ? "dim" : "warn")} data-avisos={warns.length - accepted}>
            {w.noticed(warns.length - accepted)}
          </span>
          {accepted > 0 && <span className="cam-chip dim">{w.accepted(accepted)}</span>}
        </div>
      </div>
      {wf.jobs.map((j) => {
        const setup = j.steps.filter(isSetup);
        const rest = j.steps.filter((s) => !isSetup(s));
        return (
          <div key={j.id} className="cam-field" data-trabajo={j.id}>
            {wf.jobs.length > 1 && (
              <span className="cam-lab">
                {pw.job} <span className="cor-mono">{j.name}</span>
              </span>
            )}
            {setup.length > 0 && (
              <details className="cam-why">
                <summary>{w.prepare(setup.length + (j.services?.length ?? 0))}</summary>
                <ul className="cam-list">
                  {(j.services ?? []).map((sv) => (
                    <li key={sv} className="cor-mono cam-hint">
                      services: {sv}
                    </li>
                  ))}
                  {setup.map((s) => (
                    <li key={s.i} className="cor-mono cam-hint">
                      {s.uses ?? s.run}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <ol className="cam-list" aria-label={w.meaningsLabel}>
              {rest.map((s, k) => (
                <Meaning key={s.i} r={r} path={path} job={j.id} s={s} n={k + 1} meanings={meanings} />
              ))}
            </ol>
          </div>
        );
      })}
    </div>
  );
};

const Meaning = ({ r, path, job, s, n, meanings }: { r: CaminoRead; path: string; job: string; s: Step; n: number; meanings: ReturnType<typeof useConfigEntry<StepMeaning>> }) => {
  const w = pruebasWords().ficha;
  const id = stepId(path, job, s);
  const staged = meanings.cur[id];
  const m = staged ? { text: staged.text, source: staged.by } : meaningOf(r, path, job, s);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text ?? "");
  const title = s.name ?? s.run ?? s.uses ?? "";
  return (
    <li className={cls("cam-meaning", s.off && "off")} data-significado={m.source}>
      <span className="cam-step-n">{n}</span>
      {editing ? (
        <input className="cor-input" value={draft} maxLength={240} autoFocus aria-label={w.meaningLabel(title)} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (meanings.set(id, draft.trim() ? { text: draft.trim(), by: "owner" } : null), setEditing(false))} />
      ) : (
        <span className={m.text ? "" : "cam-hint"}>{m.text ?? title}</span>
      )}
      <span className="cam-acts">
        {editing ? (
          <Btn
            kind="secondary"
            small
            onClick={() => {
              meanings.set(id, draft.trim() ? { text: draft.trim(), by: "owner" } : null);
              setEditing(false);
            }}
            data-control={`guardar-significado-${n}`}
          >
            {w.save}
          </Btn>
        ) : (
          <Btn kind="quiet" small onClick={() => (setDraft(m.text ?? ""), setEditing(true))} aria-label={`${m.text ? w.edit : w.write}: ${title}`} data-control={`significado-${job}-${s.i}`}>
            {m.text ? w.edit : w.write}
          </Btn>
        )}
      </span>
      <small>
        <span className="cor-mono">{title}</span> · {w.src[m.source]}
      </small>
    </li>
  );
};

/** PLA-I78-10: a warning's «Aceptar el riesgo…», its accepted line, or the line that says why it came back. */
export const RiskControl = ({ r, cambios, path, wf, warn }: { r: CaminoRead; cambios: Cambios; path: string; wf: Workflow; warn: Warn }) => {
  const w = pruebasWords().ficha.risk;
  const risks = useConfigEntry<AcceptedRisk>(r, cambios, "risks");
  const id = riskId(path, warn.id);
  const st = riskOf(r, path, wf, warn, new Date());
  const stagedNew = risks.staged && risks.cur[id] && !r.config.risks?.[id];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<AcceptedRisk["reason"]>("github_actions");
  const [note, setNote] = useState("");
  if (stagedNew) {
    return (
      <span className="cam-find-s" data-riesgo="en-cambio">
        {w.staged}{" "}
        <Btn kind="quiet" small onClick={() => risks.set(id, null)}>
          {pruebasWords().cancel}
        </Btn>
      </span>
    );
  }
  if (st?.live) {
    return (
      <span className="cam-find-s" data-riesgo="aceptado">
        {w.line(w.reasons[st.risk.reason], fmtDay(st.risk.at), fmtDay(st.until), st.risk.note)}{" "}
        <Btn kind="quiet" small onClick={() => risks.set(id, null)} data-control={`quitar-riesgo-${warn.id}`}>
          {w.undo}
        </Btn>
      </span>
    );
  }
  return (
    <span className="cam-find-s" data-riesgo={st ? "volvio" : "abierto"}>
      {st && <span className="warn-t">{w.back(st.why === "expired" ? "expired" : "changed")} </span>}
      {!open ? (
        <Btn kind="quiet" small onClick={() => setOpen(true)} data-control={`aceptar-riesgo-${warn.id}`}>
          {w.accept}
        </Btn>
      ) : (
        <span className="cam-box info" role="group" aria-label={w.title} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 6 }}>
          <b>{w.title}</b>
          <select className="cor-input" value={reason} onChange={(e) => setReason(e.target.value as AcceptedRisk["reason"])} aria-label={w.title} data-campo={`motivo-${warn.id}`}>
            {(Object.keys(w.reasons) as AcceptedRisk["reason"][]).map((k) => (
              <option key={k} value={k}>
                {w.reasons[k]}
              </option>
            ))}
          </select>
          <input className="cor-input" value={note} maxLength={300} placeholder={w.note} aria-label={w.note} onChange={(e) => setNote(e.target.value)} />
          <Btn
            kind="primary"
            small
            disabled={reason === "other" && !note.trim()}
            onClick={() => {
              risks.set(id, { reason, note: note.trim(), fp: riskFp(wf, warn), at: new Date().toISOString(), by: "owner" });
              setOpen(false);
            }}
            data-control={`confirmar-riesgo-${warn.id}`}
          >
            {w.ok}
          </Btn>
          <Btn kind="quiet" small onClick={() => setOpen(false)}>
            {pruebasWords().cancel}
          </Btn>
        </span>
      )}
    </span>
  );
};
