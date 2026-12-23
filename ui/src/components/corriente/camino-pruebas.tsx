// PLA-I68-5: «Pruebas (CI)». Flujos: each workflow read from the repo with its triggers, permissions, secrets, jobs and
// steps, its warnings each with a fix, steps paused/removed/reordered/added from package.json, on/off with the impact
// on rules shown first, a new workflow from the project's scripts, a workflow deleted; every edit is a PR in the change
// set, checked by actionlint first. Exigir: required checks picked only from the names GitHub reported. Corridas: the
// last runs, flaky ones, re-run what failed, minutes. Actualizaciones: the dependency bot, as a PR.
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { AUTO_PATCH_YML, dependabotYml, depsFormOf, fileDiff, readDependabot, versionUpdatesOn, edits, fixEdit, flaky, minutesOf, newWorkflow, readWorkflow, requiredIn, runOf, UNSAFE_SCRIPT, warnings, type DepsForm, type Warn, type Workflow } from "@/lib/camino-ci";
import { pruebasWords } from "@/lib/camino-pruebas-words";
import { agoText, baseBranch, baseBranches, caminoWords, githubStale, openProposalFor, protectedOn } from "@/lib/camino";
import { blockedOpen, landingOf, leftover, newRules, producers, proofOf, recommendGroups, recommendRequired, refusedPushes, requirable, ruleWords, rulesetsOn, todayOf, type Proof, type RuleWord } from "@/lib/camino-exigir";
import type { Staged } from "@/lib/camino-cambios";
import type { BranchRule, CaminoRead } from "@/lib/camino-types";
import { Btn } from "./parts";
import { Ed, Experto, Recom } from "./camino";
import { Tg } from "./camino-cambios";
import type { Cambios } from "./camino-store";
import { Cifras, DynamicCard, Filas, HealthLine, PinLink, RiskAct, RiskLine, useRisk } from "./camino-flujos";
import { failedStepText, healthOf, isDynamic, meaningOf, pmOf, riskOf, routeOf, settledBy } from "@/lib/camino-flujos";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
const TABS = ["flujos", "exigir", "corridas", "deps"] as const;
type Tab = (typeof TABS)[number];
const DEFAULT_RULE: BranchRule = { on: true, pr: true, nodel: true, agents: false };

/** Every check name some rule or Camino requires (on any branch). */
export function requiredNames(r: CaminoRead): string[] {
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  return [...new Set([...Object.values(r.config.required_checks).flat(), ...(g?.rules.list.filter((x) => x.enforcement === "active").flatMap((x) => x.required_checks) ?? [])])];
}

export const Pruebas = ({ r, cambios }: { r: CaminoRead; cambios: Cambios }) => {
  const w = pruebasWords();
  // PLA-I78-4: a Resumen item lands on a tab with #ci-<tab> (e.g. #ci-deps), Modo experto open.
  const fromHash = (): Tab | null => {
    // PLA-I91-2: #ci-deps.alerts also lands on that switch.
    const h = typeof window === "undefined" ? "" : window.location.hash.replace(/^#ci-/, "").split(".")[0]!;
    return (TABS as readonly string[]).includes(h) ? (h as Tab) : null;
  };
  const [tab, setTab] = useState<Tab>(() => fromHash() ?? "flujos");
  const [open, setOpen] = useState(() => fromHash() !== null);
  useEffect(() => {
    const on = () => {
      const t = fromHash();
      if (t) {
        setTab(t);
        setOpen(true);
      }
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const k = typeof window === "undefined" ? "" : window.location.hash.split(".")[1];
    if (!open || tab !== "deps" || !k) return;
    const id = requestAnimationFrame(() => {
      // PLA-I89-5: #ci-deps.actions lands on the github-actions switch (data-ir), as the security rows do.
      const row = document.querySelector<HTMLElement>(`[data-seguridad="${CSS.escape(k)}"], [data-ir="${CSS.escape(k)}"]`);
      row?.scrollIntoView({ block: "center" });
      (row?.matches("button") ? row : row?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [open, tab]);
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const nw = useNewWorkflow(r, cambios);
  const req = useRequire(r, cambios);
  const stageFile = useStageFile(r, cambios);
  const nWf = g?.workflows.length ?? 0;
  const required = requiredNames(r);
  // PLA-I78-1: the recommendation is built from proof: every check that showed on all recent PRs into a branch.
  const rec = recommendRequired(r, baseBranches(r));
  const groups = recommendGroups(rec);
  const seeFlow = (path: string) => {
    setTab("flujos");
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-flujo="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "start" }));
  };
  const lines = !nWf ? [caminoWords().expert.ci.none] : [caminoWords().expert.ci.have(nWf), ...(required.length ? [] : groups.length ? groups.map((x) => w.recRequire(w.quoted(x.names), x.bases)) : [w.recNothing])];
  return (
    <Ed id="ci" title={caminoWords().sections.ci} lead={w.lead}>
      {/* PLA-I91-4: four numbers on top: workflows, required for the published branch, the last run, warnings. */}
      <Cifras r={r} />
      {/* PLA-I70-47: the recommendation first; the tabs wait behind «Modo experto». */}
      <Recom
        lines={lines}
        done={!!g && nWf > 0 && required.length > 0}
        disabled={githubStale(r) || nw.making || (nWf > 0 && !groups.length)}
        onUse={() => {
          if (!nWf) void nw.make();
          else {
            req.set(rec);
            setTab("exigir");
            setOpen(true);
          }
        }}
      />
      {/* PLA-I78-8: outside Modo experto each workflow is in plain language; Modo experto keeps the editable recipe.
          PLA-I91-4: one row per workflow, one open at a time. */}
      {/* Ajustes y Despliegue redesign: a repo with no workflow says so in its own card. */}
      {!open && g && nWf === 0 && !githubStale(r) && (
        <section className="cpr" data-sin-flujos>
          <h3 className="cpr-h">{caminoWords().f.noWorkflows[0]}</h3>
          <p className="cpr-lead">{caminoWords().f.noWorkflows[1]}</p>
        </section>
      )}
      {!open && <Filas
        r={r}
        cambios={cambios}
        stage={stageFile}
        onDeps={() => {
          setTab("deps");
          setOpen(true);
        }}
      />}
      <Experto id="ci" open={open} onToggle={setOpen}>
      {/* PLA-I70-36: the tabs pattern: one tab stop, arrows (and Home/End) move between them. */}
      <div
        className="cam-subtabs"
        role="tablist"
        aria-label={caminoWords().sections.ci}
        onKeyDown={(e) => {
          const i = TABS.indexOf(tab);
          const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
          if (next < 0) return;
          e.preventDefault();
          setTab(TABS[next]!);
          requestAnimationFrame(() => e.currentTarget.querySelector<HTMLElement>(`[data-subtab="${TABS[next]}"]`)?.focus());
        }}
      >
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" tabIndex={tab === t ? 0 : -1} aria-selected={tab === t} className="cam-subtab" onClick={() => setTab(t)} data-subtab={t}>
            {w.tabs[t]}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={w.tabs[tab]} className="cpr-panel">
        {tab === "flujos" && <Flujos r={r} cambios={cambios} onDeps={() => setTab("deps")} />}
        {tab === "exigir" && <Exigir r={r} cambios={cambios} req={req} onSeeFlow={seeFlow} />}
        {tab === "corridas" && <Corridas r={r} />}
        {tab === "deps" && <Deps r={r} cambios={cambios} />}
      </div>
      </Experto>
    </Ed>
  );
};

// ---- Flujos
type Lint = { text: string; available: boolean; errors: number };
const lintKey = (slug: string, path: string) => ["camino-lint", slug, path] as const;

function useStageFile(r: CaminoRead, cambios: Cambios) {
  const w = pruebasWords();
  const base = baseBranch(r);
  const client = useQueryClient();
  return (path: string, before: string, after: string | null, label: string) => {
    const key = `file:${path}`;
    if (after !== null && after === before) return cambios.drop(key);
    const staged: Staged = {
      key,
      change: { kind: "file_pr", label, path, content: after, base, title: w.prTitle(path), body: w.prBody },
      dest: "pr",
      from: before ? path : "—",
      to: after === null ? "—" : path,
      diff: { path, before, after: after ?? "" },
    };
    cambios.stage(staged);
    if (after !== null && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path))
      void api
        .caminoLint(r.slug, path, after)
        .then((out) => {
          // The card says what actionlint found for the text it checked (no errors, or not on this Mac).
          client.setQueryData<Lint>(lintKey(r.slug, path), { text: after, available: out.available, errors: out.errors.length });
          if (out.available && out.errors.length) cambios.stage({ ...staged, blocked: `${w.lintErrors(out.errors.length)} ${out.errors.map((e) => `${e.line}:${e.column} ${e.message}`).join(" · ")}` });
        })
        .catch(() => {});
  };
}

/** PLA-I70-24: a new workflow from the project's scripts, pinned to commits at once so it passes Plania's own pin check. */
function useNewWorkflow(r: CaminoRead, cambios: Cambios) {
  const stage = useStageFile(r, cambios);
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const mac = r.discovery?.mac;
  const pm = pmOf(r);
  const files = g?.workflow_files ?? [];
  const newPath = files.some((f) => f.path === ".github/workflows/ci.yml") ? ".github/workflows/ci-plania.yml" : ".github/workflows/ci.yml";
  const [making, setMaking] = useState(false);
  const make = async () => {
    setMaking(true);
    let text = newWorkflow(mac?.scripts ?? [], pm, baseBranches(r));
    try {
      const uses = [...text.matchAll(/uses: ([^\s@]+@[^\s]+)/g)].map((m) => m[1]!).filter((u) => !/@[0-9a-f]{40}$/.test(u));
      const shas = uses.length ? await api.caminoPins(r.slug, uses) : {};
      if (Object.keys(shas).length) text = edits.pin(text, shas);
    } catch {
      /* left unpinned: the card then offers «Fijar» */
    }
    setMaking(false);
    stage(newPath, "", text, pruebasWords().label.add(newPath));
  };
  return { make, making, newPath };
}

const Flujos = ({ r, cambios, onDeps }: { r: CaminoRead; cambios: Cambios; onDeps: () => void }) => {
  const w = pruebasWords();
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const stage = useStageFile(r, cambios);
  const files = g?.workflow_files ?? [];
  const dyn = g?.workflows.filter((x) => isDynamic(x.path)) ?? [];
  const stale = githubStale(r);
  const nw = useNewWorkflow(r, cambios);
  const newPath = nw.newPath;
  const stagedNew = cambios.staged(`file:${newPath}`) as { content: string } | undefined;
  return (
    <div className="cfl">
      {stale && (
        <p className="cam-box warn" data-obsoleto>
          {w.staleRead}
        </p>
      )}
      {files.length === 0 && !stagedNew && !stale && <p className="cpr-note">{w.noWorkflows}</p>}
      {files.map((f) => (
        <WorkflowCard key={f.path} r={r} cambios={cambios} path={f.path} original={f.text} stage={stage} />
      ))}
      {stagedNew && <WorkflowCard r={r} cambios={cambios} path={newPath} original="" stage={stage} />}
      {/* PLA-I78-7: a workflow GitHub runs with no file (Dependabot Updates) has its own read-only card. */}
      {dyn.map((d) => (
        <DynamicCard key={d.id} name={d.name} path={d.path} onDeps={onDeps} />
      ))}
      {!stagedNew && !stale && (
        <div className="cpr-acts">
          <Btn kind={files.length ? "secondary" : "primary"} small disabled={nw.making} onClick={() => void nw.make()} data-control="nuevo-flujo">
            {files.length ? w.newWfMore : w.newWf}
          </Btn>
        </div>
      )}
      <p className="cpr-note">{stagedNew ? w.newWfNote(baseBranch(r)) : w.prNote}</p>
    </div>
  );
};

/** Ajustes y Despliegue redesign: the workflow file, every line numbered. */
const YamlFile = ({ path, text }: { path: string; text: string }) => (
  <div className="cfl-code" role="region" aria-label={pruebasWords().fileOf(path)} tabIndex={0} data-archivo={path}>
    {text.split("\n").map((l, i) => (
      <span key={i} className="cfl-ln">
        <span className="cfl-ln-n" aria-hidden>
          {i + 1}
        </span>
        <span className="cfl-ln-m" aria-hidden>
          ·
        </span>
        <span className="cfl-ln-t">{l}</span>
      </span>
    ))}
  </div>
);

/** Ajustes y Despliegue redesign: the change to the file, added lines green and removed ones red, a few lines around. */
const YamlDiff = ({ path, before, after }: { path: string; before: string; after: string }) => (
  <div className="cfl-code" role="region" aria-label={pruebasWords().diffOf(path)} tabIndex={0} data-diferencia={path}>
    {fileDiff(before, after).map((x, i) =>
      x.t === "gap" ? (
        <span key={i} className="cfl-ln gap" aria-hidden>
          <span className="cfl-ln-n">⋯</span>
        </span>
      ) : (
        <span key={i} className={cls("cfl-ln", x.t === "+" && "add", x.t === "-" && "del")}>
          <span className="cfl-ln-n" aria-hidden>
            {x.n ?? ""}
          </span>
          <span className="cfl-ln-m">{x.t === " " ? <span aria-hidden>·</span> : x.t === "+" ? <><span aria-hidden>+</span><span className="sr-only">{pruebasWords().added}: </span></> : <><span aria-hidden>-</span><span className="sr-only">{pruebasWords().removed}: </span></>}</span>
          <span className="cfl-ln-t">{x.s}</span>
        </span>
      ),
    )}
  </div>
);

/** One warning in Modo experto › Flujos: its text, detail and risk line; its fix and «Aceptar el riesgo…» beside it. */
const WarnRow = ({ r, cambios, path, wf, warn, original, quiet, fix }: { r: CaminoRead; cambios: Cambios; path: string; wf: Workflow; warn: Warn; original: string; quiet: boolean; fix: ReactNode }) => {
  const w = pruebasWords();
  const k = useRisk(r, cambios, path, wf, warn);
  const accepted = !!riskOf(r, path, wf, warn, new Date())?.live;
  return (
    <li className={cls("cfl-warn", accepted ? "accepted" : quiet ? "quiet" : "warn")} data-aviso={warn.id}>
      <i aria-hidden />
      <span className="cfl-warn-b">
        <span className="cfl-warn-t">
          {warn.text}
          <PinLink r={r} warn={warn} />
        </span>
        <span className="cfl-warn-s">
          {warn.detail}
          {warn.fix && warn.fix.kind !== "env" ? ` ${w.ficha.fixTarget(baseBranch(r))}.` : ""}
        </span>
        {original && <RiskLine k={k} />}
      </span>
      <span className="cfl-acts">
        {fix}
        {original && <RiskAct k={k} />}
      </span>
    </li>
  );
};

const WorkflowCard = ({ r, cambios, path, original, stage }: { r: CaminoRead; cambios: Cambios; path: string; original: string; stage: (path: string, before: string, after: string | null, label: string) => void }) => {
  const w = pruebasWords();
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const mac = r.discovery?.mac;
  const staged = cambios.items.find((x) => x.key === `file:${path}`);
  const stagedContent = staged ? (staged.change.content as string | null | undefined) : undefined;
  const deleted = !!staged && stagedContent === null;
  const text = staged && !deleted ? (stagedContent ?? original) : original;
  const wf: Workflow = readWorkflow(path, text);
  const required = requiredNames(r);
  const ghWf = g?.workflows.find((x) => x.path === path);
  const stateKey = `wf:${ghWf?.id ?? path}`;
  const stagedState = cambios.staged(stateKey) as { enable: boolean } | undefined;
  const active = stagedState ? stagedState.enable : ghWf ? ghWf.state === "active" : true;
  const [confirmOff, setConfirmOff] = useState(false);
  const [pinErr, setPinErr] = useState(false);
  const lastCommit = g?.commits[0]?.date;
  const quietDays = lastCommit ? Math.floor((Date.now() - new Date(lastCommit).getTime()) / 86_400_000) : null;
  const warns = warnings(wf, { required, publicRepo: !!g && !g.repo.private, quietDays });
  const pm = pmOf(r);
  const hl = healthOf(r, path, wf);
  // PLA-I70-26: while a proposal for this file is open, a second edit would open a conflicting one.
  const open = openProposalFor(r, path);
  const set = (next: string) => (open ? undefined : stage(path, original, next, original ? w.label.edit(path) : w.label.add(path)));
  const pins = useMutation({
    mutationFn: () => api.caminoPins(r.slug, wf.actions.filter((a) => !a.pinned).map((a) => a.uses)),
    onSuccess: (shas) => {
      if (!Object.keys(shas).length) return setPinErr(true);
      set(edits.pin(text, shas));
    },
    onError: () => setPinErr(true),
  });
  const lint = useQuery<Lint | null>({ queryKey: lintKey(r.slug, path), queryFn: () => null, enabled: false, staleTime: Infinity });
  const lintNow = staged && !deleted && lint.data?.text === text ? lint.data : null;
  const needed = requiredIn(text, path, required);
  const changed = !!staged;
  const canDelete = !!original && !githubStale(r) && !open;
  const addable = (mac?.scripts?.length ?? 0) > 0;
  return (
    <section className={cls("cfl-card", deleted && "gone")} data-flujo={path} aria-label={wf.name}>
      <div className="cfl-card-h">
        <div className="cfl-card-t">
          <span className="cfl-name">
            <h3 className="cpr-h">{wf.name}</h3>
            {original && (
              <span className="cpr-tag">
                <i aria-hidden />
                {w.fromRepo}
              </span>
            )}
            {changed && (
              <span className="cpr-tag info">
                <i aria-hidden />
                {w.unapplied}
              </span>
            )}
            {open && (
              <a className="cpr-tag info" href={open.url} target="_blank" rel="noreferrer" data-propuesta-abierta={open.number}>
                <i aria-hidden />
                {w.openPr(open.number)}
              </a>
            )}
          </span>
          <code className="cpr-path">{path}</code>
        </div>
        {ghWf && (
          <Tg
            on={active}
            title={active ? w.active : w.inactive}
            onClick={() => {
              if (active) setConfirmOff(true);
              else cambios.stage({ key: stateKey, change: { kind: "workflow_state", label: w.label.on(wf.name), id: ghWf.id, name: wf.name, enable: true }, dest: "github", from: w.inactive, to: w.active });
            }}
            data-control={`flujo-activo-${path}`}
          />
        )}
      </div>
      {confirmOff && ghWf && (
        <div className="cfl-ask" role="alertdialog" aria-label={w.offTitle(wf.name)} data-impacto={needed.length ? "bloquea" : "nada"}>
          <h4 className="cpr-h">{w.offTitle(wf.name)}</h4>
          <p className="cpr-note">
            {needed.length ? w.offRequired(w.quoted(needed)) : w.offFree} {w.offApply}
          </p>
          <div className="cpr-acts">
            <Btn
              kind="primary"
              small
              onClick={() => {
                cambios.stage({ key: stateKey, change: { kind: "workflow_state", label: w.label.off(wf.name), id: ghWf.id, name: wf.name, enable: false }, dest: "github", from: w.active, to: w.inactive });
                setConfirmOff(false);
              }}
              data-control="confirmar-apagar"
            >
              {w.turnOff}
            </Btn>
            <Btn kind="quiet" small onClick={() => setConfirmOff(false)}>
              {w.cancel}
            </Btn>
          </div>
        </div>
      )}
      {wf.error ? (
        <p className="cpr-err bad-t">{wf.error}</p>
      ) : (
        <>
          <div className="cfl-chips">
            {wf.on.pr && <span>{w.chips.pr(wf.on.pr === "*" ? w.chips.all : wf.on.pr.join(", "))}</span>}
            {wf.on.push && <span>{w.chips.push(wf.on.push === "*" ? w.chips.all : wf.on.push.join(", "))}</span>}
            {wf.on.dispatch && <span>{w.chips.dispatch}</span>}
            {wf.on.schedule.length > 0 && <span>{w.chips.schedule}</span>}
            <span className={wf.permissions === "read" || wf.permissions === "none" ? undefined : "warn"}>{wf.permissions === "read" || wf.permissions === "none" ? w.chips.read : w.chips.write}</span>
            {wf.cancels && <span>{w.chips.cancels}</span>}
            {wf.actions.length > 0 && <span className={wf.actions.every((a) => a.pinned) ? undefined : "warn"}>{wf.actions.every((a) => a.pinned) ? w.chips.pinned : w.chips.tags}</span>}
            <span className={wf.secrets.length ? "bad" : undefined}>{wf.secrets.length ? w.chips.secrets(wf.secrets.join(", ")) : w.chips.noSecrets}</span>
            {wf.jobs.some((j) => j.ok) && <span>{w.chips.ok}</span>}
          </div>
          {original ? <HealthLine hl={hl} path={path} r={r} cambios={cambios} stage={stage} original={original} /> : null}
          {open && (
            <p className="cam-box warn" data-propuesta-nota>
              {w.openPrNote(open.number)}
            </p>
          )}
          {warns.length > 0 && (
            <ul className="cfl-warns">
              {warns.map((x) => (
                <WarnRow
                  key={x.id}
                  r={r}
                  cambios={cambios}
                  path={path}
                  wf={wf}
                  warn={x}
                  original={original}
                  quiet={hl.unused || hl.kept}
                  fix={
                    x.fix && (
                      <Btn kind="secondary" small className="cam-fix" disabled={x.fix.kind === "pin" && pins.isPending} onClick={() => (x.fix!.kind === "pin" ? pins.mutate() : set(fixEdit(x.id, text, wf)))} data-arreglo={x.id}>
                        {x.fix.label}
                      </Btn>
                    )
                  }
                />
              ))}
            </ul>
          )}
          {pinErr && <p className="cpr-note bad-t">{w.pinFailed}</p>}
          {staged?.blocked && (
            <p className="cpr-note bad-t" role="alert" data-actionlint>
              {staged.blocked}
            </p>
          )}
          {wf.jobs.map((j) => (
            <div key={j.id} className="cfl-job">
              <span className="cpr-cap">
                {w.job} {j.name}
              </span>
              <p className="cpr-note">{w.jobMeta(j.timeout, j.matrix?.join(", ") ?? null)}</p>
              <ol className="cfl-steps">
                {j.steps.map((s) => {
                  const m = s.uses ? null : meaningOf(r, path, j.id, s);
                  const cmd = s.uses ? `uses ${s.uses.replace(/@([0-9a-f]{7})[0-9a-f]{33}/, "@$1…")}` : (s.name ?? s.run ?? "");
                  return (
                    <li key={s.i} className={cls("cfl-step", s.off && "off")} data-paso={`${j.id}:${s.i}`} title={s.uses ? undefined : (s.run ?? s.name ?? undefined)}>
                      <span className="cfl-step-n" aria-hidden>
                        {s.i + 1}
                      </span>
                      <span className="cfl-step-c">
                        {m?.text ? <span>{m.text}</span> : <code>{cmd}</code>}
                        {s.off && (
                          <span className="cpr-tag">
                            <i aria-hidden />
                            {w.paused}
                          </span>
                        )}
                        {s.cont && (
                          <span className="cpr-tag">
                            <i aria-hidden />
                            {w.mayFail}
                          </span>
                        )}
                        {s.uses && (
                          <span className="cpr-tag">
                            <i aria-hidden />
                            {w.system}
                          </span>
                        )}
                      </span>
                      {!s.uses && (
                        <span className="cfl-step-a">
                          <Btn kind="quiet" small disabled={s.i === 0} onClick={() => set(edits.stepMove(text, j.id, s.i, -1))} aria-label={`${w.up}: ${s.run ?? s.name}`}>
                            {w.up}
                          </Btn>
                          <Btn kind="quiet" small disabled={s.i === j.steps.length - 1} onClick={() => set(edits.stepMove(text, j.id, s.i, 1))} aria-label={`${w.down}: ${s.run ?? s.name}`}>
                            {w.down}
                          </Btn>
                          <Btn kind="quiet" small onClick={() => set(edits.stepPause(text, j.id, s.i))} data-control={`pausar-${j.id}-${s.i}`}>
                            {s.off ? w.resume : w.pause}
                          </Btn>
                          <Btn kind="quiet" small className="cfl-del" onClick={() => set(edits.stepRemove(text, j.id, s.i))} data-control={`quitar-${j.id}-${s.i}`}>
                            {w.remove}
                          </Btn>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {!j.ok && addable && (
                <select className="cor-input cfl-add" value="" aria-label={w.addStep} onChange={(e) => e.target.value && set(edits.stepAdd(text, j.id, runOf(pm, e.target.value)))} data-campo={`agregar-${j.id}`}>
                  <option value="">{w.addStep}</option>
                  {(mac?.scripts ?? [])
                    // PLA-I78-7: scripts that start servers, deploy or touch a real database are left out, not listed greyed.
                    .filter((sc) => !j.steps.some((s) => s.run?.endsWith(` ${sc}`)) && !UNSAFE_SCRIPT.test(sc))
                    .map((sc) => (
                      <option key={sc} value={sc}>
                        {runOf(pm, sc)}
                      </option>
                    ))}
                </select>
              )}
            </div>
          ))}
          {canDelete && (
            <div className="cfl-foot">
              <Btn kind="quiet" small className={deleted ? undefined : "cfl-del"} onClick={() => (deleted ? cambios.drop(`file:${path}`) : stage(path, original, null, w.label.del(path)))} data-control={`borrar-flujo-${path}`}>
                {deleted ? w.undoDeleteWf : w.deleteWf}
              </Btn>
            </div>
          )}
          {/* The audit: one disclosure, its label says whether the file has unapplied changes. */}
          <details className="cfl-file">
            <summary>
              <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 3.5 8.5 7 5 10.5" />
              </svg>
              {changed ? w.seeDiff : w.seeFile}
            </summary>
            {changed ? <YamlDiff path={path} before={original} after={deleted ? "" : text} /> : <YamlFile path={path} text={original} />}
            <p className="cpr-note">{w.keepsComments}</p>
          </details>
          {lintNow && !staged?.blocked && (
            <p className={cls("cpr-note", lintNow.available && "ok-t")} data-actionlint={lintNow.available ? "ok" : "falta"}>
              {lintNow.available ? w.lintOk : w.lintMissing}
            </p>
          )}
        </>
      )}
    </section>
  );
};

// ---- Exigir (PLA-I78-1/2/11: one door per destination branch, every check with its proof)
type Ask = { names: string[]; pr: boolean; nodel: boolean };
/** Staging for Exigir, shared by the tab and «Usar lo recomendado». A tick that would create a ruleset asks first. */
function useRequire(r: CaminoRead, cambios: Cambios) {
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const [ask, setAsk] = useState<Record<string, Ask>>({});
  const staged = (cambios.staged("required") as { patch: { required_checks: Record<string, string[]> } } | undefined)?.patch.required_checks;
  const req = staged ?? r.config.required_checks;
  const fromRules = (b: string) => g?.rules.list.filter((x) => x.enforcement === "active" && x.branches.includes(b)).flatMap((x) => x.required_checks) ?? [];
  const current = (b: string) => req[b] ?? fromRules(b);
  const priv = !!g && !g.rules.available;
  // PLA-I70-13: what is staged is computed from the original read, so ticking and unticking leaves nothing behind.
  const orig = (b: string) => r.config.required_checks[b] ?? fromRules(b);
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((n) => y.includes(n));
  const stagedRule = (b: string) => (cambios.staged(`rule:${b}`) as { rule: BranchRule } | undefined)?.rule;
  const write = (lists: Record<string, string[]>, rules: Record<string, BranchRule | null>) => {
    const next = { ...req, ...lists };
    const label = pruebasWords().label.required(Object.keys(next).filter((k) => !same(next[k]!, orig(k))).join(", ") || Object.keys(lists).join(", "));
    if (Object.keys(next).every((k) => same(next[k]!, orig(k)))) cambios.drop("required");
    else cambios.stage({ key: "required", change: { kind: "config", label, patch: { required_checks: next } }, dest: "plania", from: Object.entries(r.config.required_checks).map(([k, v]) => `${k}: ${v.join(", ") || "—"}`).join(" · ") || "—", to: Object.entries(next).map(([k, v]) => `${k}: ${v.join(", ") || "—"}`).join(" · ") });
    // On a repo with rules, the branch's ruleset carries the checks (applied after the record, in the set's order).
    if (priv) return;
    const pw = pruebasWords();
    for (const [b, nextList] of Object.entries(lists)) {
      if (same(nextList, orig(b))) {
        cambios.drop(`rule:${b}`);
        continue;
      }
      const rule = rules[b] ?? stagedRule(b) ?? r.config.rules[b] ?? DEFAULT_RULE;
      const protects = !!r.config.rules[b]?.on || protectedOn(r, b);
      // PLA-I78-2: a new ruleset's line names every rule it brings, as confirmed.
      const extra = landingOf(r, b).kind === "new" ? [rule.pr ? pw.exigir.words.pr : null, rule.nodel ? pw.exigir.words.nodel : null, rule.nodel ? pw.exigir.words.noforce : null, pw.exigir.words.nobypass].filter(Boolean).join(" · ") : "";
      cambios.stage({ key: `rule:${b}`, change: { kind: "ruleset", label: protects ? pw.label.rule(b) : pw.label.protectRequire(b, nextList.join(", ") || "—"), branch: b, rule: { ...rule, on: true } }, dest: "github", from: orig(b).join(", ") || "—", to: (nextList.join(", ") || "—") + (extra ? " · " + extra : "") });
    }
  };
  /** PLA-I78-2: a branch whose first tick creates a Plania ruleset: confirm what it brings before staging. */
  const needsAsk = (b: string) => !priv && landingOf(r, b).kind === "new" && !stagedRule(b) && !r.config.rules[b]?.on;
  const set = (wanted: Record<string, string[]>) => {
    const now: Record<string, string[]> = {};
    const asks: Record<string, Ask> = { ...ask };
    for (const [b, list] of Object.entries(wanted)) {
      if (needsAsk(b) && list.length && !same(list, orig(b))) asks[b] = { names: list, pr: asks[b]?.pr ?? true, nodel: asks[b]?.nodel ?? true };
      else {
        delete asks[b];
        now[b] = list;
      }
    }
    setAsk(asks);
    if (Object.keys(now).length) write(now, {});
  };
  const toggle = (b: string, name: string, on: boolean) => {
    const list = ask[b]?.names ?? current(b);
    set({ [b]: on ? [...new Set([...list, name])] : list.filter((x) => x !== name) });
  };
  const confirm = (b: string) => {
    const a = ask[b];
    if (!a) return;
    write({ [b]: a.names }, { [b]: { on: true, pr: a.pr, nodel: a.nodel, agents: false } });
    setAsk((x) => {
      const y = { ...x };
      delete y[b];
      return y;
    });
  };
  const cancel = (b: string) =>
    setAsk((x) => {
      const y = { ...x };
      delete y[b];
      return y;
    });
  return { current: (b: string) => ask[b]?.names ?? current(b), orig, ask, setAsk, set, toggle, confirm, cancel, priv };
}

const Exigir = ({ r, cambios, req, onSeeFlow }: { r: CaminoRead; cambios: Cambios; req: ReturnType<typeof useRequire>; onSeeFlow: (path: string) => void }) => {
  const w = pruebasWords().exigir;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const cols = baseBranches(r);
  const noAdmin = !!g && !g.repo.admin && !req.priv;
  const okPending = !g?.checks.some((c) => c.name === "ci-ok") && (cambios.items.some((x) => x.change.kind === "file_pr" && String((x.change as { content?: string }).content ?? "").includes("ci-ok:")) || g?.workflow_files.some((f) => /\n\s{2}ci-ok:/.test(f.text)));
  const made = producers(r);
  const produced = Object.keys(made);
  return (
    <div className="cex">
      <p className="cpr-lead">{w.lead2}</p>
      {!cols.length && <p className="cpr-note">{w.noBranches}</p>}
      {g && cols.map((b) => <Door key={b} r={r} b={b} req={req} made={made} okPending={!!okPending} onSeeFlow={onSeeFlow} />)}
      {req.priv && <div className="cam-box warn">{w.private}</div>}
      <section className="cpr cex-rules" aria-label={w.existing}>
        <h3 className="cpr-h">{w.existing}</h3>
        {g?.rules.list.length ? (
          <ul className="cex-rule-list">
            {g.rules.list.map((x) => {
              const ghost = g ? leftover(g, x, produced) : [];
              const del = !!cambios.staged(`delrs:${x.id}`);
              const on = x.enforcement === "active";
              return (
                <li key={x.id} className={cls("cex-rule", ghost.length > 0 && "ghost")} data-regla-gh={x.name}>
                  <span className="cex-rule-b">
                    <span className="cex-rule-t">{ghost.length ? w.leftover(x.name, on ? w.on : w.off, pruebasWords().quoted(ghost)) : x.required_checks.length ? w.ruleLine(x.name, on ? w.on : w.off, x.required_checks.join(", ")) : w.ruleNoChecks(x.name, on ? w.on : w.off)}</span>
                    <span className="cex-rule-s">{ghost.length ? (on ? w.leftoverOn : w.leftoverOff) : ruleWords(x).map((y) => ruleWord(y)).join(" · ")}</span>
                  </span>
                  {ghost.length > 0 && !x.plania && (
                    <Btn
                      kind={del ? "quiet" : "danger"}
                      small
                      className={del ? "" : "cam-fix"}
                      disabled={noAdmin && !del}
                      title={noAdmin ? w.needAdmin : undefined}
                      onClick={() => (del ? cambios.drop(`delrs:${x.id}`) : cambios.stage({ key: `delrs:${x.id}`, change: { kind: "delete_ruleset", label: pruebasWords().label.delRuleset(x.name), id: x.id, name: x.name }, dest: "github", from: x.name, to: "—" }))}
                      data-control={`borrar-regla-${x.name}`}
                    >
                      {del ? w.undoDel : w.del}
                    </Btn>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="cpr-note">{w.none}</p>
        )}
        <hr className="cpr-sep" />
        <p className="cpr-note">{w.planiaToo}</p>
      </section>
    </div>
  );
};

function ruleWord(y: { id: RuleWord; n?: number }): string {
  const ww = pruebasWords().exigir.words;
  return y.id === "approvals" ? ww.approvals(y.n ?? 0) : y.id === "bypass" ? ww.bypass(y.n ?? 0) : ww[y.id];
}
function reasonOf(p: Proof): string {
  const rs = pruebasWords().exigir.reason;
  return p.state === "few" ? rs.few(p.of) : p.state === "partial" ? rs.partial(p.seen, p.of) : p.state === "after_merge" ? rs.after_merge : rs.never;
}

const Door = ({ r, b, req, made, okPending, onSeeFlow }: { r: CaminoRead; b: string; req: ReturnType<typeof useRequire>; made: ReturnType<typeof producers>; okPending: boolean; onSeeFlow: (path: string) => void }) => {
  const pw = pruebasWords();
  const w = pw.exigir;
  const g = r.discovery?.github;
  const list = req.current(b);
  const orig = req.orig(b);
  const today = todayOf(r, b, orig);
  const land = landingOf(r, b);
  const ask = req.ask[b];
  if (!g?.ok) return null;
  const proofs = g.checks.map((c) => proofOf(g, c.name, b));
  // Requirable checks first, then the greyed ones; a check already required stays listed whatever its proof.
  const rows = [...proofs.filter((p) => requirable(p) || list.includes(p.name)), ...proofs.filter((p) => !requirable(p) && !list.includes(p.name))];
  const changed = list.length !== orig.length || list.some((n) => !orig.includes(n));
  const blocked = changed ? blockedOpen(r, b, list.filter((n) => !orig.includes(n))) : [];
  const rules = rulesetsOn(g, b);
  const pushes = refusedPushes(r, b);
  return (
    <section className="cpr cex-door" data-puerta={b} aria-label={w.door(b)}>
      <h3 className="cpr-h">{w.door(b)}</h3>
      <p className={cls("cex-today", today.kind !== "requires" && "warn")} data-hoy={today.kind}>
        {today.kind === "unprotected" ? w.today.unprotected(b) : today.kind === "no_checks" ? w.today.noChecks(b) : w.today.requires(b, pw.quoted(today.names))}
      </p>
      <p className="cpr-note" data-destino={land.kind}>
        {land.kind === "existing" ? w.landExisting(land.name) : land.kind === "new" ? w.landNew(b, land.name) : w.landPlania}
      </p>
      <div className="cex-checks">
        {okPending && (
          <div className="cex-check off" data-prueba="ci-ok">
            <input type="checkbox" disabled aria-label="ci-ok" />
            <span className="cex-check-b">
              <span>{w.pendingSrc}</span>
              <span className="cex-check-s">{w.pending}</span>
            </span>
          </div>
        )}
        {rows.map((p) => {
          const can = requirable(p) || list.includes(p.name);
          const m = made[p.name];
          return (
            <div key={p.name} className={cls("cex-check", !can && "off")} data-prueba={p.name} data-prueba-estado={p.state}>
              <label className="cex-check-l">
                <input type="checkbox" checked={list.includes(p.name)} disabled={!can} onChange={(e) => req.toggle(b, p.name, e.target.checked)} data-exigir-en={can ? b : undefined} aria-label={`${w.require} ${p.name} · ${w.door(b)}`} />
                <span className="cex-check-b">
                  <span>{m ? w.madeBy(m.wf, m.job) : `${p.name} · ${w.outside}`}</span>
                  <span className="cex-check-s">
                    {can ? w.proof(p.seen, p.of, b) : reasonOf(p)}
                    {p.red > 0 && can ? ` · ${w.red(p.red)}` : ""}
                  </span>
                </span>
              </label>
              {m && (
                <button type="button" className="cor-inline cex-see" onClick={() => onSeeFlow(m.path)} data-ver-flujo={m.path}>
                  {w.seeFlow}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {ask && (
        <div className="cex-ask" role="alertdialog" aria-label={w.ask.title(land.kind === "new" ? land.name : b, b)} data-confirmar-regla={b}>
          <h4 className="cpr-h">{w.ask.title(land.kind === "new" ? land.name : b, b)}</h4>
          <p className="cpr-note">{w.ask.lead}</p>
          {newRules({ on: true, pr: ask.pr, nodel: ask.nodel, agents: false }, ask.names).map((x) =>
            x.optional ? (
              <Tg key={x.id} on={x.on} title={x.id === "pr" ? w.ask.pr : w.ask.nodel} onClick={() => req.setAsk({ ...req.ask, [b]: { ...ask, [x.id]: !x.on } })} data-regla-extra={x.id} />
            ) : (
              <span key={x.id} className="cex-ask-ok">
                ✓ {w.ask.checks(pw.quoted(ask.names))}
              </span>
            ),
          )}
          <p className="cpr-note">{w.ask.nobypass}</p>
          {ask.pr && pushes.length > 0 ? (
            <>
              <p className="cpr-note warn-t">{w.ask.pushes(pushes.length, b)}</p>
              <ul className="cex-pushes" data-empujes={pushes.length}>
                {pushes.slice(0, 5).map((x) => (
                  <li key={x.sha + x.at}>{w.ask.push(x.actor ?? "—", agoText(x.at, new Date()) ?? x.at, x.sha.slice(0, 7))}</li>
                ))}
              </ul>
            </>
          ) : ask.pr ? (
            <p className="cpr-note">{w.ask.noPushes(b)}</p>
          ) : null}
          <div className="cpr-acts">
            <Btn kind="primary" small onClick={() => req.confirm(b)} data-control={`confirmar-regla-${b}`}>
              {w.ask.ok}
            </Btn>
            <Btn kind="quiet" small onClick={() => req.cancel(b)}>
              {w.ask.cancel}
            </Btn>
          </div>
        </div>
      )}
      {changed && !ask && (
        <div className="cex-impact" data-impacto-exigir={b}>
          <span className="cpr-cap">{w.impact.title}</span>
          {blocked.length ? blocked.map((x) => <p key={x.number} className="cpr-note">{w.impact.blocked(x.number, x.head, pw.quoted(x.missing))}</p>) : <p className="cpr-note">{w.impact.none}</p>}
          {list.length > 0 && <p className="cpr-note">{w.impact.lost(pw.quoted(list))}</p>}
        </div>
      )}
      {rules.length > 0 && (
        <p className="cpr-note" data-otras-reglas={b}>
          <b>{w.otherRules}:</b> {rules.map((x) => `${x.name} (${ruleWords(x).map(ruleWord).join(", ") || x.required_checks.join(", ")})`).join(" · ")}
        </p>
      )}
    </section>
  );
};

// ---- Corridas (PLA-I78-12: from → to with the PR and ticket, the failing step, no re-run for what is already settled)
const Corridas = ({ r }: { r: CaminoRead }) => {
  const w = pruebasWords().corridas;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const runs = g?.runs ?? [];
  const days = g?.runs_days ?? 7;
  const fl = flaky(runs);
  const [asked, setAsked] = useState<Set<number>>(new Set());
  const rerun = useMutation({ mutationFn: (id: number) => api.caminoRerun(r.slug, id), onSuccess: (_d, id) => setAsked((s) => new Set(s).add(id)) });
  const title = pruebasWords().tabs.corridas!;
  if (!runs.length)
    return (
      <section className="cpr ccr" aria-label={title}>
        <h3 className="cpr-h">{title}</h3>
        <p className="cpr-note">{w.none}</p>
      </section>
    );
  const minutes = minutesOf(runs);
  return (
    <section className="cpr ccr" aria-label={title}>
      <h3 className="cpr-h">{title}</h3>
      <p className="cex-today">
        {w.summary(runs.length, runs.filter((x) => x.conclusion === "success").length, runs.filter((x) => x.conclusion === "failure").length, fl.size, minutes, days)} ·{" "}
        {g?.repo.private ? (
          // PLA-I70-34: «de pago» only when the month would pass the free 2,000 minutes.
          (minutes / days) * 30 > 2000 ? (
            <>
              {w.paidMonth(minutes, days)} <span className="cam-bdg paid">{w.paidBadge}</span>
            </>
          ) : (
            w.paidInsideDays(minutes, days)
          )
        ) : (
          w.free
        )}
      </p>
      <div className="cam-tw" tabIndex={0} role="region" aria-label={title}>
        <table className="cam-tbl ccr-tbl" data-corridas={runs.length}>
          <thead>
            <tr>
              <th scope="col">{w.cols.wf}</th>
              <th scope="col">{w.cols.branch}</th>
              <th scope="col">{w.cols.by}</th>
              <th scope="col">{w.cols.result}</th>
              <th scope="col">{w.cols.when}</th>
              <th scope="col">
                <span className="sr-only">{w.rerun}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {runs.slice(0, 20).map((x) => {
              const route = routeOf(r, x);
              const settled = settledBy(r, x);
              const step = x.conclusion === "failure" ? failedStepText(r, x) : null;
              const link = route.pr ? r.proposals.find((p) => p.number === route.pr)?.url : null;
              return (
                <tr key={x.id} data-corrida={x.id} data-resuelta={settled?.kind ?? ""}>
                  <th scope="row">
                    <a className="cor-inline" href={x.url} target="_blank" rel="noreferrer">
                      {x.name}
                    </a>
                  </th>
                  <td>
                    {route.to ? (
                      <>
                        <code>{route.from}</code> → {route.to}
                      </>
                    ) : (
                      w.route(route.from, route.to)
                    )}
                    {(route.pr || route.ticket) && (
                      <span className="ccr-pr">
                        {link ? (
                          <a className="cor-inline" href={link} target="_blank" rel="noreferrer">
                            {w.prTicket(route.pr, route.ticket)}
                          </a>
                        ) : (
                          w.prTicket(route.pr, route.ticket)
                        )}
                      </span>
                    )}
                  </td>
                  <td>{w.ev[x.event] ?? x.event}</td>
                  <td>
                    <span className={x.conclusion === "success" ? "ok-t" : x.conclusion === "failure" ? "bad-t" : undefined}>
                      {x.conclusion === "success" ? `✓ ${w.passed}` : x.conclusion === "failure" ? `✗ ${step ? w.failedAt(step) : w.failed}` : x.status}
                    </span>
                    {fl.has(x.id) && (
                      <span className="cpr-tag warn">
                        <i aria-hidden />
                        {w.flaky}
                      </span>
                    )}
                  </td>
                  <td>{agoText(x.updated_at, new Date())}</td>
                  <td>
                    {x.conclusion === "failure" &&
                      (settled ? (
                        <span className="ccr-done" data-ya-arreglada>
                          {settled.kind === "green" ? w.fixedGreen(settled.sha.slice(0, 7)) : w.fixedMerged(settled.number)}
                        </span>
                      ) : (
                        <Btn kind="secondary" small disabled={rerun.isPending || asked.has(x.id)} onClick={() => rerun.mutate(x.id)} data-control={`volver-a-correr-${x.id}`}>
                          {asked.has(x.id) ? w.rerunDone : rerun.isPending && rerun.variables === x.id ? w.rerunning : w.rerun}
                        </Btn>
                      ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {fl.size > 0 && <p className="cpr-note">{w.flakyHint}</p>}
    </section>
  );
};

// ---- Actualizaciones (PLA-I78-3/5/6/13: the real state first, then the owner's switches, then the file)
const DEPS_FILE = ".github/dependabot.yml";
const AUTO_FILE = ".github/workflows/dependabot-auto-merge.yml";
type SecSetting = "alerts" | "fixes";
const Deps = ({ r, cambios }: { r: CaminoRead; cambios: Cambios }) => {
  const w = pruebasWords().deps;
  const pw = pruebasWords();
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const stage = useStageFile(r, cambios);
  const existing = g?.dependabot?.text ?? "";
  const file = existing ? readDependabot(existing) : null;
  const def = g?.repo.default_branch ?? r.config.branches.published;
  const orig: DepsForm = depsFormOf(file, def);
  const f = (cambios.staged("deps") as { patch: { deps: DepsForm } } | undefined)?.patch.deps ?? orig;
  // The ecosystems the file already lists (never invented); a repo without a file gets the one its scripts show.
  const fileEcos = [...new Set((file?.entries ?? []).map((e) => e.ecosystem).filter((e) => e && e !== "github-actions"))];
  const baseEcos = fileEcos.length ? fileEcos : ["npm"];
  const ecosOf = (x: DepsForm) => [...baseEcos, ...(x.actions ? ["github-actions"] : [])];
  const required = (f.target && r.config.required_checks[f.target]?.length) || g?.rules.list.some((x) => x.enforcement === "active" && x.required_checks.length && f.target && x.branches.includes(f.target));
  const set = (patch: Partial<DepsForm>) => {
    const next = { ...f, ...patch };
    if (!required) next.auto_patch = false;
    cambios.stage({ key: "deps", change: { kind: "config", label: pw.label.depsCfg, patch: { deps: next } }, dest: "plania", from: orig.on ? `${orig.interval} → ${orig.target}` : "—", to: next.on ? `${next.interval} → ${next.target}` : "—" });
    stage(DEPS_FILE, existing, next.on ? dependabotYml(next, ecosOf(next)) : existing ? null : "", pw.label.deps);
    if (!next.on && !existing) cambios.drop(`file:${DEPS_FILE}`);
    const autoNow = g?.workflow_files.find((x) => x.path === AUTO_FILE)?.text ?? "";
    if (next.on && next.auto_patch) stage(AUTO_FILE, autoNow, AUTO_PATCH_YML, pw.label.autoMerge);
    else cambios.drop(`file:${AUTO_FILE}`);
  };
  const branches = baseBranches(r);
  const sec = g?.security;
  const staged = (k: SecSetting) => (cambios.staged(`sec:${k}`) as { enable: boolean } | undefined)?.enable;
  const stateOf = (k: SecSetting): "on" | "off" | "unknown" => (staged(k) !== undefined ? (staged(k) ? "on" : "off") : (sec?.[k].state ?? "unknown"));
  const [ask, setAsk] = useState<{ k: SecSetting; on: boolean } | null>(null);
  const what = (k: SecSetting) => (k === "alerts" ? w.alerts : w.fixes);
  const versionsOn = !!file && versionUpdatesOn(file);
  const versions = !file ? w.noFile : !versionUpdatesOn(file) ? w.offLimit : w.fileOn(w.intervals[orig.interval] ?? orig.interval, [...new Set(file.entries.filter((e) => e.limit !== 0).map((e) => e.ecosystem))].join(", "), orig.target ?? def);
  const unread = (["alerts", "fixes"] as const).map((k) => sec?.[k]).find((x) => x?.state === "unknown");
  const integ = r.config.model === "integ" ? r.config.branches.integration : null;
  const confirmBox = (k: SecSetting) =>
    ask && ask.k === k ? (
      <div className="cex-ask" role="alertdialog" aria-label={w.confirmTitle(what(ask.k), ask.on)} data-confirmar-seguridad={ask.k}>
        <h4 className="cpr-h">{w.confirmTitle(what(ask.k), ask.on)}</h4>
        <p className="cpr-note">{w.confirmBody}</p>
        <div className="cpr-acts">
          <Btn
            kind="primary"
            small
            onClick={() => {
              const was = sec?.[ask.k].state ?? "unknown";
              cambios.stage({ key: `sec:${ask.k}`, change: { kind: "security", label: w.label(what(ask.k), ask.on), setting: ask.k, enable: ask.on }, dest: "github", from: w.state[was], to: w.state[ask.on ? "on" : "off"] });
              setAsk(null);
            }}
            data-control="confirmar-seguridad"
          >
            {w.confirm}
          </Btn>
          <Btn kind="quiet" small onClick={() => setAsk(null)}>
            {pw.cancel}
          </Btn>
        </div>
      </div>
    ) : null;
  const secRow = (k: SecSetting) => {
    const st = stateOf(k);
    const reason = sec?.[k].reason ?? null;
    const isStaged = staged(k) !== undefined;
    const blocked = k === "fixes" && st !== "on" && stateOf("alerts") !== "on";
    return (
      <div key={k} className="cdp-row" data-seguridad={k} data-estado={st}>
        <span className="cdp-row-b">
          <span className="cdp-row-v">
            <b>{what(k)}:</b> <span className={st === "on" ? "ok-t" : st === "off" ? "warn-t" : "bad-t"}>{w.state[st]}</span>
            {k === "fixes" && sec?.fixes.paused && st === "on" ? ` · ${w.state.paused}` : ""}
            {st !== "on" && <span className="cdp-rec"> · {w.recommended(w.recAlerts)}</span>}
            {isStaged && (
              <span className="cpr-tag warn">
                <i aria-hidden />
                {w.staged}
              </span>
            )}
          </span>
          <span className="cdp-row-s">
            {k === "alerts" ? w.alertsSub : w.fixesSub(def, integ)}
            {st === "unknown" && reason ? ` ${w.reason[reason]}` : ""}
          </span>
          {blocked && <span className="cpr-note warn-t">{w.needAlerts}</span>}
          {k === "alerts" && stateOf("alerts") === "on" && sec?.alerts.state === "on" && (
            <span className="cdp-sevs" data-alertas-abiertas={sec.open ? sec.open.critical + sec.open.high + sec.open.medium + sec.open.low : "sin-leer"}>
              {sec.open ? (
                sec.open.critical + sec.open.high + sec.open.medium + sec.open.low === 0 ? (
                  <span className="cpr-note ok-t">{w.openNone}</span>
                ) : (
                  <>
                    {(["critical", "high", "medium", "low"] as const).map((s) =>
                      sec.open![s] > 0 ? (
                        <span key={s} className={cls("cpr-tag", s === "critical" || s === "high" ? "bad" : "warn")}>
                          <i aria-hidden />
                          {`${sec.open![s]} ${w.sev[s]}`}
                        </span>
                      ) : null,
                    )}
                    <a className="cor-inline" href={sec.open.url} target="_blank" rel="noreferrer">
                      {w.openSee}
                    </a>
                  </>
                )
              ) : (
                <span className="cpr-note">
                  {w.openUnread} {sec.open_reason === "no_scope" ? w.reason.no_scope : ""}
                </span>
              )}
            </span>
          )}
          {confirmBox(k)}
        </span>
        {st !== "unknown" && g?.repo.admin && (
          <Btn kind={st === "on" ? "quiet" : "secondary"} small disabled={blocked || githubStale(r)} title={blocked ? w.needAlerts : undefined} onClick={() => (isStaged ? cambios.drop(`sec:${k}`) : setAsk({ k, on: st !== "on" }))} data-control={`seguridad-${k}`}>
            {isStaged ? pw.cancel : st === "on" ? w.turnOff : w.turnOn}
          </Btn>
        )}
      </div>
    );
  };
  return (
    <div className="cdp">
      {g && (
        <section className="cpr" aria-label={w.secTitle} data-seguridad-gh>
          <h3 className="cpr-h">{w.secTitle}</h3>
          <div className="cdp-rows">
            {secRow("alerts")}
            {secRow("fixes")}
            <div className="cdp-row" data-seguridad="versions" data-estado={versionsOn ? "on" : "off"}>
              <span className="cdp-row-b">
                <span className="cdp-row-v">
                  <b>{w.versions}:</b> <span className={versionsOn ? "ok-t" : "warn-t"}>{versions}</span>
                  {!versionsOn && <span className="cdp-rec"> · {w.recommended(w.recVersions)}</span>}
                </span>
                <span className="cdp-row-s">{existing ? w.current : w.versionsSub}</span>
              </span>
            </div>
          </div>
          {unread && (
            <div className="cam-box warn" data-permiso-seguridad={unread.reason ?? ""}>
              {w.reason[unread.reason ?? "error"]}
            </div>
          )}
          <p className="cpr-note">{w.ownerOnly}</p>
        </section>
      )}
      <section className="cpr cdp-form" aria-label={w.formTitle}>
        <h3 className="cpr-h">{w.formTitle}</h3>
        {/* PLA-I89-5: with the bot off, the actions switch is not shown yet: the link from Flujos lands on this one. */}
        <Tg on={f.on} title={w.on} sub={w.onSub} onClick={() => set({ on: !f.on })} data-control="dependabot" data-ir={f.on ? undefined : "actions"} />
        {f.on && (
          <>
            <div className="cdp-grid">
              <div className="cdp-field">
                <span className="cpr-cap" id="cdp-intervalo">
                  {w.interval}
                </span>
                <div className="cdp-pills" role="radiogroup" aria-labelledby="cdp-intervalo" data-campo="intervalo">
                  {(["daily", "weekly", "monthly"] as const).map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={f.interval === v} className="cdp-pill" onClick={() => set({ interval: v })} data-intervalo={v}>
                      {w.intervals[v]}
                    </button>
                  ))}
                </div>
              </div>
              <label className="cdp-field">
                <span className="cpr-cap">{w.target}</span>
                <select className="cor-input cdp-select" value={f.target ?? def} onChange={(e) => set({ target: e.target.value })} data-campo="destino">
                  {[...new Set([def, ...branches])].map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
            </div>
            <Tg on={f.group} title={w.group} sub={w.groupSub} onClick={() => set({ group: !f.group })} />
            <Tg on={!!f.actions} title={w.actions} sub={w.actionsSub} onClick={() => set({ actions: !f.actions })} data-control="dependabot-acciones" data-ir="actions" />
            <Tg on={f.auto_patch} title={w.auto} sub={required ? w.autoSub : `${w.autoSub} ${w.autoNeeds}`} disabled={!required} onClick={() => set({ auto_patch: !f.auto_patch })} data-control="auto-parches" />
          </>
        )}
        <hr className="cpr-sep" />
        <p className="cpr-note" data-destino-archivo={baseBranch(r)}>
          {w.fileTarget(baseBranch(r))}
        </p>
      </section>
    </div>
  );
};
