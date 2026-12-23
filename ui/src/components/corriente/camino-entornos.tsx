// PLA-I68-6: one environment of the project, any number of them. What runs there (a branch, each PR, another
// environment's tested build, tags), its address, its server and database picked from a catalog with honest badges
// (what it can do, what its rollback restores, anything paid shown before it is chosen), projects picked from what the
// saved key opens, the database's data, users, migration tool and history, when it migrates (Publicar reads it), SQL
// review, approval and backup, the variables it lacks (names only), the pages to open after releasing and a freeze
// window. Every edit is one staged change of the project's environments.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router";
import { api } from "@/lib/api";
import { caminoWords, catalog, findings, serviceName } from "@/lib/camino";
import { envOpen, envPath, fichaFix, fichaRows, fichaWords, isProblem, proposals, proposeWords, type FichaRow } from "@/lib/camino-ficha";
import { DATA_OPTS, notLiveYet, varsTable, dbOptions, detectedOf, healthSuggestion, isPath, pageChoices, detectedWhen, momentsFor, entornosWords, envChanges, envFocus, envSources, evidenceLine, KINDS, LISTABLE, newEnv, acceptableId, acceptedNow, acceptFp, prodRecommended, rollbackOf, touch, whoMigrates, type ValueSource } from "@/lib/camino-entornos";
import { dayOf as fmtDay } from "@/lib/cuarto";
import { refusalLine } from "@/lib/key-refusal";
import type { CaminoEnv, CaminoRead, EnvKind, MigrateWhen, ProviderId } from "@/lib/camino-types";
import { Btn } from "./parts";
import { Blk, Ed, Experto, Recom, type CaminoLinks } from "./camino";
import { Tg } from "./camino-cambios";
import type { Cambios } from "./camino-store";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** The environments as staged (or as read). */
export const envsOf = (r: CaminoRead, cambios: Cambios): CaminoEnv[] => (cambios.staged("envs") as { patch: { envs: CaminoEnv[] } } | undefined)?.patch.envs ?? r.config.envs;

/** One line per environment: what runs there, its server, its database and when it migrates. */
const sayEnvs = (envs: CaminoEnv[]): string =>
  envs.map((e) => [e.name, e.server.provider ?? "—", e.database ? `${e.database.provider ?? "—"} · ${e.database.migrate_when}` : "—"].join(" · ")).join(" | ") || "—";

export function useSetEnvs(r: CaminoRead, cambios: Cambios) {
  const w = entornosWords();
  return (next: CaminoEnv[], what: string) => {
    // Back to what was read: nothing to apply.
    if (JSON.stringify(next) === JSON.stringify(r.config.envs)) return cambios.drop("envs");
    const from = sayEnvs(r.config.envs);
    const to = sayEnvs(next);
    cambios.stage({ key: "envs", change: { kind: "config", label: w.label(what), patch: { envs: next } }, dest: "plania", from, to: to === from ? `${to} · ${w.edited}` : to, lines: envChanges(r.config.envs, next, undefined, (id) => serviceName(id as ProviderId)) });
  };
}

/** PLA-I79-1: where a value comes from. Supuesto is drawn grey and dashed: it is Plania's guess, never a fact. */
export const SrcTag = ({ s }: { s: ValueSource | undefined }) => {
  if (!s) return null;
  const w = entornosWords().src;
  const from = s.kind === "elegido" && s.at ? `${s.from ?? ""} · ${fmtDay(s.at)}` : s.from;
  return (
    <span className={cls("cam-vsrc", s.kind)} title={from ?? undefined} data-fuente={s.kind}>
      {w[s.kind]}
      {from ? <span className="cam-vsrc-f"> · {from}</span> : null}
    </span>
  );
};

const Picker = ({ r, provider, value, onPick, project, label, links }: { r: CaminoRead; provider: ProviderId; value: string | null; onPick: (v: string, url?: string | null) => void; project?: string; label: string; links: CaminoLinks }) => {
  const w = entornosWords();
  const q = useQuery({ queryKey: ["camino-list", r.slug, provider, project ?? ""], queryFn: () => api.caminoProviderList(r.slug, provider, project), staleTime: 60_000 });
  if (q.isPending) return <span className="cam-hint">{w.loading}</span>;
  if (!q.data?.connected) return null;
  // PLA-I70-23: a refused key says so, with the way to fix it.
  if (q.data.refused)
    return (
      <span className="cam-hint bad-t" role="alert" data-llave-rechazada>
        {/* PLA-I92-11: the most likely cause (expired, no access to the team), from the service's own answer. */}
        {refusalLine(serviceName(provider), q.data.cause)}{" "}
        <Link className="cor-inline" to={links.hrefOf("conn")}>
          {w.connect}
        </Link>
      </span>
    );
  if (!q.data.items.length) return <span className="cam-hint">{w.nothingThere}</span>;
  return (
    <label className="cam-field">
      <span className="cam-lab">{label}</span>
      <select className="cor-input cor-mono" value={value ?? ""} onChange={(e) => onPick(e.target.value, q.data!.items.find((x) => x.id === e.target.value || x.name === e.target.value)?.url ?? null)} data-campo={`lista-${provider}`}>
        <option value="">—</option>
        {q.data.items.map((x) => (
          <option key={x.id} value={x.name}>
            {x.name}
            {x.note ? ` · ${x.note}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
};

const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const ENV_RECORD = /^[a-z][a-z0-9_-]{0,29}$/;
type VercelCfg = { project_id: string; team_id: string | null; token_env: string | null; targets: Record<string, string> | null };

/** PLA-133: «Qué cuenta como publicado» (settings.release_on) and the environment that counts (settings.release_target),
 * moved here from Ajustes › Avanzado. Empty is Plania's default for each. */
const Publicado = ({ r, cambios, envs }: { r: CaminoRead; cambios: Cambios; envs: CaminoEnv[] }) => {
  const w = entornosWords();
  const staged = cambios.staged("release_rule") as { on: "env" | "branch" | null; target: string | null } | undefined;
  const read = { on: r.settings.release_on ?? null, target: r.settings.release_target ?? null };
  const cur = staged ?? read;
  const records = [...new Set(["prod", ...envs.map((x) => x.record).filter((x): x is string => !!x && ENV_RECORD.test(x)), ...(cur.target ? [cur.target] : [])])];
  const say = (x: typeof cur) => `${w.publishedOpts[x.on ?? "auto"]} · ${x.target ?? w.targetDefault}`;
  const put = (next: typeof cur) =>
    next.on === read.on && next.target === read.target
      ? cambios.drop("release_rule")
      : cambios.stage({ key: "release_rule", change: { kind: "release_rule", label: w.publishedLabel, ...next }, dest: "plania", from: say(read), to: say(next) });
  return (
    <div className="cen-grid" data-publicado>
      <label className="cam-field">
        <span className="cam-lab">{w.published}</span>
        <select className="cor-input" value={cur.on ?? ""} onChange={(ev) => put({ ...cur, on: (ev.target.value || null) as typeof cur.on })} data-campo="cuenta-publicado">
          <option value="">{w.publishedOpts.auto}</option>
          <option value="env">{w.publishedOpts.env}</option>
          <option value="branch">{w.publishedOpts.branch}</option>
        </select>
        <span className="cen-hint">{w.publishedSub}</span>
      </label>
      <label className="cam-field">
        <span className="cam-lab">{w.target}</span>
        {/* prod is the default: picking it on a project that never said keeps the setting unset. */}
        <select className="cor-input cor-mono" value={cur.target ?? "prod"} onChange={(ev) => put({ ...cur, target: ev.target.value === "prod" && read.target === null ? null : ev.target.value })} data-campo="entorno-cuenta">
          {records.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
};

/** PLA-133: which Vercel project the deploy poller reads (settings.vercel), moved here from Ajustes › Avanzado. Shown on
 * an environment whose server is Vercel. The poller keeps reading settings.vercel: this is where it is edited. */
const VercelLee = ({ r, cambios }: { r: CaminoRead; cambios: Cambios }) => {
  const w = entornosWords();
  const read: VercelCfg | null = r.settings.vercel_config ?? null;
  const staged = cambios.staged("vercel") as { config: VercelCfg | null } | undefined;
  const cur = staged ? staged.config : read;
  const [open, setOpen] = useState(!!cur);
  const [bad, setBad] = useState<string | null>(null);
  const on = open || !!cur;
  const sayCfg = (c: VercelCfg | null) => (c ? `${w.vercelOn} · ${c.project_id}${c.team_id ? ` · ${c.team_id}` : ""}${c.token_env ? ` · ${c.token_env}` : ""}` : w.vercelOff);
  const put = (next: VercelCfg | null) =>
    JSON.stringify(next) === JSON.stringify(read) ? cambios.drop("vercel") : cambios.stage({ key: "vercel", change: { kind: "vercel", label: w.vercelLabel, config: next }, dest: "plania", from: sayCfg(read), to: sayCfg(next) });
  const form = (el: HTMLElement) => {
    const box = el.closest("[data-vercel]")!;
    const val = (k: string) => ((box.querySelector(`[data-campo="${k}"]`) as HTMLInputElement | null)?.value ?? "").trim();
    const project_id = val("vercel-proyecto");
    const team_id = val("vercel-equipo") || null;
    const token_env = val("vercel-llave") || null;
    const prodT = val("vercel-produccion");
    const prevT = val("vercel-vista");
    if (!project_id) return setBad(w.vercelNeedsId);
    if (token_env && !ENV_NAME.test(token_env)) return setBad(w.varBad);
    if ((prodT && !ENV_RECORD.test(prodT)) || (prevT && !ENV_RECORD.test(prevT))) return setBad(w.vercelTargetBad);
    setBad(null);
    // Targets other than production and preview, set before, are kept.
    const { production: _p, preview: _v, ...rest } = cur?.targets ?? read?.targets ?? {};
    const targets = { ...rest, ...(prodT ? { production: prodT } : {}), ...(prevT ? { preview: prevT } : {}) };
    put({ project_id, team_id, token_env, targets: Object.keys(targets).length ? targets : null });
  };
  const field = (k: string, label: string, hint: string, value: string, placeholder?: string) => (
    <label className="cam-field">
      <span className="cam-lab">{label}</span>
      <input key={`${k}-${cambios.epoch}`} className="cor-input cor-mono" defaultValue={value} placeholder={placeholder} onBlur={(ev) => form(ev.target)} autoComplete="off" spellCheck={false} data-campo={k} />
      {hint && <span className="cen-hint">{hint}</span>}
    </label>
  );
  return (
    <div className="cen-sub" data-vercel={on ? "si" : "no"}>
      <Tg
        on={on}
        title={w.vercelRead}
        sub={w.vercelReadSub}
        onClick={() => {
          if (on) {
            setOpen(false);
            setBad(null);
            put(null);
          } else setOpen(true);
        }}
        data-control="leer-vercel"
      />
      {on && (
        <>
          <div className="cen-grid">
            {field("vercel-proyecto", w.vercelProject, w.vercelProjectHint, cur?.project_id ?? "", "prj_…")}
            {field("vercel-equipo", w.vercelTeam, w.vercelTeamHint, cur?.team_id ?? "", "team_…")}
            {field("vercel-llave", w.vercelKey, w.vercelKeyHint, cur?.token_env ?? "", "VERCEL_TOKEN")}
            {field("vercel-produccion", w.vercelProd, "", cur?.targets?.production ?? "", r.settings.release_target ?? "prod")}
            {field("vercel-vista", w.vercelPreview, "", cur?.targets?.preview ?? "", "preview")}
          </div>
          {bad && (
            <span className="cam-hint bad-t" role="alert">
              {bad}
            </span>
          )}
        </>
      )}
    </div>
  );
};

export const Entorno = ({ r, cambios, id, links }: { r: CaminoRead; cambios: Cambios; id: string; links: CaminoLinks }) => {
  const w = entornosWords();
  const cw = caminoWords();
  const xe = cw.expert.env;
  const envs = envsOf(r, cambios);
  const setEnvs = useSetEnvs(r, cambios);
  const navigate = useNavigate();
  const e = envs.find((x) => x.id === id);
  const orig = r.config.envs.find((x) => x.id === id);
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const mac = r.discovery?.mac;
  const cat = catalog();
  // PLA-158 (F-25): a link that names a part of this environment (#env-<id>-base, -cuando: «Decir quién migra», a
  // finding's fix) opens Modo experto and lands on that field.
  const location = useLocation();
  const [expert, setExpert] = useState<boolean | undefined>(undefined);
  const land = (anchor: string) => {
    setExpert(true);
    requestAnimationFrame(() => {
      const el = document.getElementById(anchor);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
    });
  };
  useEffect(() => {
    const h = decodeURIComponent(location.hash.replace(/^#/, ""));
    if (h === envFocus(id, "base") || h === envFocus(id, "cuando")) land(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash, id]);
  // PLA-I79-8: the Vercel project is the environment's own, else the one the deploy poller reads (settings.vercel).
  const vercelProject = e?.server.provider === "vercel" ? (e.server.project ?? r.settings.vercel_config?.project_id ?? null) : null;
  const vars = useQuery({
    queryKey: ["camino-vars", r.slug, e?.server.provider ?? "", vercelProject ?? ""],
    queryFn: () => api.caminoProviderVars(r.slug, "vercel", vercelProject!, e!.kind === "produccion" ? "production" : "preview"),
    enabled: !!vercelProject,
    staleTime: 60_000,
  });
  const localDb = e?.database?.provider === "local_postgres" && e.database.name ? e.database : null;
  // PLA-I79-1: what the local database shows about its data, counts only.
  const evidence = useQuery({
    queryKey: ["camino-evidence", r.slug, localDb?.name ?? "", (localDb as { port?: number | null } | null)?.port ?? null],
    queryFn: () => api.caminoDataEvidence(r.slug, localDb!.name!, (localDb as { port?: number | null }).port ?? null),
    enabled: !!localDb,
    staleTime: 5 * 60_000,
  });
  if (!e) return null;
  // PLA-I79-1: an edit makes the fields it changed the owner's (they leave the assumed list).
  const set = (patch: Partial<CaminoEnv>) => setEnvs(envs.map((x) => (x.id === id ? touch(x, { ...x, ...patch }) : x)), e.name);
  const setDb = (patch: Partial<NonNullable<CaminoEnv["database"]>>) => set({ database: { ...(e.database ?? { provider: null, name: null, data: "sin_confirmar", roles_split: false, migrate_when: "llegar", lock: false, sql_review: false, approve_destructive: false, backup: "ninguna" }), ...patch } });
  const src = envSources(e, r, detectedOf(e, r));
  const prod = e.kind === "produccion";
  const branches = g?.branches.map((b) => b.name).filter((n) => !/^(dependabot|renovate)\//.test(n)) ?? [r.config.branches.published];
  const server = e.server.provider ? cat.find((s) => s.id === e.server.provider) : null;
  const dbInfo = e.database?.provider ? cat.find((s) => s.id === e.database!.provider) : null;
  const saved = (p: ProviderId | null) => !!p && !!r.config.connections[p];
  const who = whoMigrates(e);
  // PLA-158 (F-25): a database service with a saved key counts as known for production's recommendation.
  const knownDb = (Object.keys(r.config.connections) as ProviderId[]).find((p) => cat.find((s) => s.id === p)?.kind === "db") ?? null;
  // PLA-I79-2: the moment the branch's code shows, if any, with its file.
  const seenWhen = detectedWhen(e, r);
  const rec = e.database ? prodRecommended(e.database, knownDb, seenWhen) : null;
  // PLA-132: «Fusionar desde Plania» (settings.release.mode), moved here from Ajustes.
  const release = r.settings.release;
  const merge = ((cambios.staged("release_mode") as { mode: "command" | "merge" } | undefined)?.mode ?? release?.mode ?? "command") === "merge";
  // PLA-I79-10: production with no server: only «elige dónde vivirá». Database, checks and copy wait for a server.
  if (notLiveYet(e, r.plania.envs))
    return (
      <Ed
        id={`env-${e.id}`}
        title={e.name}
        lead={w.notLiveLead}
        right={
          <span className="cpr-tag" data-aun-no-publicada>
            <i aria-hidden />
            {w.notLive}
          </span>
        }
      >
        <section className="cen-card" aria-label={w.notLivePick}>
          <h3 className="cpr-h">{w.notLivePick}</h3>
          <div className="cen-pills" role="group" aria-label={w.notLivePick}>
            {cat
              .filter((s) => s.kind === "server")
              .map((s) => (
                <button key={s.id} type="button" className="cam-pill" aria-pressed={false} onClick={() => set({ server: { provider: s.id, project: null, note: null } })} data-servidor={s.id}>
                  {s.name}
                  {s.paid ? ` · ${w.paid}` : ""}
                </button>
              ))}
          </div>
          <p className="cpr-note">{w.notLivePickNote}</p>
          <hr className="cpr-sep" />
          <div className="cpr-acts">
            <Btn
              kind="quiet"
              small
              className="cfl-del"
              onClick={() => {
                setEnvs(envs.filter((x) => x.id !== id), e.name);
                navigate(links.hrefOf("resumen"));
              }}
              data-control="quitar-entorno"
            >
              {w.remove}
            </Btn>
          </div>
        </section>
        <EnvPath r={r} links={links} current={e.id} />
      </Ed>
    );
  // The lead names the record Plania keeps for this environment, in code.
  const lead = (
    <>
      {w.leadKind[e.kind]}
      {e.record ? (
        <>
          {" · "}
          {w.recordOf} <code>{e.record}</code>
        </>
      ) : null}
    </>
  );
  return (
    <Ed id={`env-${e.id}`} title={e.name} lead={lead}>
      <section className="cen-card" aria-label={e.name}>
      <div className="cen-id">
        <label className="cam-field cen-name">
          <span className="cam-lab">{w.name}</span>
          <input key={`n-${cambios.epoch}`} className="cor-input" defaultValue={e.name} onBlur={(ev) => ev.target.value.trim() && ev.target.value.trim() !== e.name && set({ name: ev.target.value.trim() })} data-campo="nombre-entorno" />
        </label>
        <div className="cam-field">
          <span className="cam-lab">{w.kind}</span>
          {/* PLA-I91-5: one segmented control on one line; its meaning is the section's lead. */}
          <div className="cen-pills" role="group" aria-label={w.kind}>
            {KINDS.map((k) => (
              <button key={k} type="button" className="cam-pill" aria-pressed={e.kind === k} onClick={() =>
                // PLA-I70-18: the migration moment follows the kind: production has no «al llegar a la rama», the others no «dentro del build».
                set({ kind: k, ...(e.database ? { database: { ...e.database, migrate_when: momentsFor(e).includes(e.database.migrate_when) ? e.database.migrate_when : momentsFor(e)[0]! } } : {}) })
              }>
                {w.kindName[k]}
              </button>
            ))}
          </div>
        </div>
      </div>
      <EnvPath r={r} links={links} current={e.id} inCard />
      </section>
      {expert !== true && <Ficha rows={fichaRows(e, r, new Date())} e={e} onFix={(next) => setEnvs(envs.map((x) => (x.id === id ? next : x)), e.name)} />}
      {prod && e.database && rec && (
        <Recom
          lines={rec.lines}
          done={rec.done}
          onUse={() => {
            setDb(rec.patch);
            // PLA-158 (F-25): the service is the owner's to pick: open that part.
            if (rec.missing) land(envFocus(e.id, "base"));
          }}
        />
      )}
      <Experto id={`env-${e.id}`} open={expert} onToggle={setExpert}>
      <Blk cap={w.runs} hint={<SrcTag s={src.runs} />}>
        <div className="cen-grid">
          <label className="cam-field">
            <span className="cam-lab">{w.runs}</span>
            <select
              className="cor-input"
              value={e.runs.kind}
              onChange={(ev) => {
                const k = ev.target.value;
                set({ runs: k === "branch" ? { kind: "branch", branch: r.config.branches.published } : k === "pr" ? { kind: "pr" } : k === "promote" ? { kind: "promote", from: envs.find((x) => x.id !== e.id)?.id ?? "" } : k === "tags" ? { kind: "tags", pattern: "v*" } : { kind: "none" } });
              }}
              data-campo="corre"
            >
              {(["branch", "pr", "promote", "tags", "none"] as const).map((k) => (
                <option key={k} value={k}>
                  {w.runsOpts[k]}
                </option>
              ))}
            </select>
          </label>
          {e.runs.kind === "branch" && (
            <label className="cam-field">
              <span className="cam-lab">{w.branch}</span>
              <select className="cor-input cor-mono" value={e.runs.branch} onChange={(ev) => set({ runs: { kind: "branch", branch: ev.target.value } })} data-campo="rama-entorno">
                {[...new Set([e.runs.branch, ...branches])].map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
          )}
          {e.runs.kind === "promote" && (
            <label className="cam-field">
              <span className="cam-lab">{w.from}</span>
              <select className="cor-input" value={e.runs.from} onChange={(ev) => set({ runs: { kind: "promote", from: ev.target.value } })}>
                {envs
                  .filter((x) => x.id !== e.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {e.runs.kind === "tags" && (
            <label className="cam-field">
              <span className="cam-lab">{w.pattern}</span>
              <input key={`p-${cambios.epoch}`} className="cor-input cor-mono" defaultValue={e.runs.pattern} onBlur={(ev) => set({ runs: { kind: "tags", pattern: ev.target.value.trim() || "v*" } })} />
            </label>
          )}
        </div>
        {e.runs.kind === "promote" && <p className="cpr-note">{w.promoteNote}</p>}
      </Blk>

      <Blk cap={w.server} hint={<>{server && <span className={cls("cam-bdg", server.badge)}>{cw.conn.badge[server.badge]}</span>} <SrcTag s={src.server} /></>}>
        <div className="cen-pills" role="group" aria-label={w.server}>
          <button type="button" className="cam-pill" aria-pressed={!e.server.provider} onClick={() => set({ server: { provider: null, project: null, note: null } })}>
            {w.none}
          </button>
          {cat
            .filter((s) => s.kind === "server")
            .map((s) => (
              <button key={s.id} type="button" className="cam-pill" aria-pressed={e.server.provider === s.id} onClick={() => set({ server: { provider: s.id, project: null, note: null } })} data-servidor={s.id}>
                {s.name}
                {s.paid ? ` · ${w.paid}` : ""}
              </button>
            ))}
        </div>
        {server && (
          <>
            <ul className="cen-does">
              {server.does.map((t) => (
                <li key={t}>
                  <span className="ok-t" aria-hidden>
                    ✓
                  </span>
                  {t}
                </li>
              ))}
            </ul>
            {server.paid && <p className="cpr-note bad-t">{server.paid}</p>}
            {rollbackOf(server.id) && (
              <p className="cpr-note" data-volver-atras>
                {w.rollback}: {rollbackOf(server.id)!.rollback}
              </p>
            )}
            {LISTABLE.includes(server.id) &&
              (saved(server.id) || server.id === "github_releases" ? (
                <Picker r={r} provider={server.id} value={e.server.project} onPick={(v, url) => set({ server: { ...e.server, project: v || null }, ...(url && !e.url ? { url } : {}) })} label={w.project} links={links} />
              ) : (
                <p className="cpr-note">
                  {w.connectToPick(server.name)}{" "}
                  <Link className="cor-inline" to={links.hrefOf("conn")}>
                    {w.connect}
                  </Link>
                </p>
              ))}
          </>
        )}
        {server?.id === "vercel" && <VercelLee r={r} cambios={cambios} />}
        {server?.badge === "manual" && (
          // PLA-I70-19: a Manual service's own commands and checklist. Stored and shown; Plania never runs them.
          <div className="cen-sub" data-manual={server.id}>
            <span className="cpr-cap">{w.manualTitle}</span>
            <p className="cpr-note">{w.manualLead}</p>
            <label className="cam-field">
              <span className="cam-lab">{w.manualDeploy}</span>
              <input
                key={`md-${cambios.epoch}`}
                className="cor-input cor-mono"
                defaultValue={e.server.manual?.deploy ?? ""}
                onBlur={(ev) => (ev.target.value.trim() || null) !== (e.server.manual?.deploy ?? null) && set({ server: { ...e.server, manual: { deploy: ev.target.value.trim() || null, rollback: e.server.manual?.rollback ?? null, check: e.server.manual?.check ?? [] } } })}
                autoComplete="off"
                spellCheck={false}
                data-campo="manual-despliega"
              />
            </label>
            <label className="cam-field">
              <span className="cam-lab">{w.manualRollback}</span>
              <input
                key={`mr-${cambios.epoch}`}
                className="cor-input cor-mono"
                defaultValue={e.server.manual?.rollback ?? ""}
                onBlur={(ev) => (ev.target.value.trim() || null) !== (e.server.manual?.rollback ?? null) && set({ server: { ...e.server, manual: { deploy: e.server.manual?.deploy ?? null, rollback: ev.target.value.trim() || null, check: e.server.manual?.check ?? [] } } })}
                autoComplete="off"
                spellCheck={false}
                data-campo="manual-vuelve"
              />
            </label>
            <label className="cam-field">
              <span className="cam-lab">{w.manualCheck}</span>
              <textarea
                key={`mc-${cambios.epoch}`}
                className="cor-input cam-ta"
                defaultValue={(e.server.manual?.check ?? []).join("\n")}
                onBlur={(ev) => {
                  const check = ev.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 20);
                  if (check.join("\n") !== (e.server.manual?.check ?? []).join("\n")) set({ server: { ...e.server, manual: { deploy: e.server.manual?.deploy ?? null, rollback: e.server.manual?.rollback ?? null, check } } });
                }}
                data-campo="manual-comprobar"
              />
            </label>
          </div>
        )}
        <label className="cam-field cen-url">
          <span className="cam-lab">
            {w.url} <SrcTag s={src.url} />
          </span>
          <input className="cor-input cor-mono" defaultValue={e.url ?? ""} key={`${e.url ?? ""}-${cambios.epoch}`} onBlur={(ev) => (ev.target.value.trim() || null) !== e.url && set({ url: ev.target.value.trim() || null })} placeholder="https://" data-campo="url-entorno" />
          <span className="cen-hint">{w.urlHint}</span>
        </label>
      </Blk>

      {e.kind !== "versiones" && (
        <Blk id={envFocus(e.id, "base")} tabIndex={-1} cap={w.db} hint={<>{dbInfo && <span className={cls("cam-bdg", dbInfo.badge)}>{cw.conn.badge[dbInfo.badge]}</span>} <SrcTag s={src.db} /></>}>
          <div className="cen-pills" role="group" aria-label={w.db}>
            <button type="button" className="cam-pill" aria-pressed={!e.database} onClick={() => set({ database: null })}>
              {w.noneDb}
            </button>
            {cat
              .filter((s) => s.kind === "db")
              .map((s) => (
                <button key={s.id} type="button" className="cam-pill" aria-pressed={e.database?.provider === s.id} onClick={() => setDb({ provider: s.id, name: null, port: null })} data-base={s.id}>
                  {s.name}
                  {s.paid ? ` · ${w.paid}` : ""}
                </button>
              ))}
          </div>
          {e.database && (
            <>
              {dbInfo?.paid && <p className="cpr-note bad-t">{dbInfo.paid}</p>}
              {dbInfo && rollbackOf(dbInfo.id) && (
                <p className="cpr-note" data-volver-atras>
                  {w.rollback}: {rollbackOf(dbInfo.id)!.rollback} · {w.window}: {rollbackOf(dbInfo.id)!.window}
                </p>
              )}
              {e.database.provider === "local_postgres" &&
                (() => {
                  // PLA-I79-6: every local server by host:port; this project's bases first, the rest under «Otras bases».
                  const o = dbOptions(r, e.database);
                  const pg = mac?.postgres;
                  return (
                    <label className="cam-field">
                      <span className="cam-lab">{w.dbName}</span>
                      <select
                        className="cor-input cor-mono"
                        value={o.current}
                        onChange={(ev) => {
                          const pick = [...o.mine, ...o.others].find((x) => x.value === ev.target.value);
                          setDb({ name: pick?.name ?? null, port: pick?.port ?? null });
                        }}
                        data-campo="base-local"
                      >
                        <option value="">—</option>
                        {o.mine.length > 0 && (
                          <optgroup label={w.dbMine}>
                            {o.mine.map((d) => (
                              <option key={d.value} value={d.value}>
                                {d.name === pg?.own ? `${d.label} · ${w.ownDb}` : d.label}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {o.others.length > 0 && (
                          <optgroup label={w.dbOthers}>
                            {o.others.map((d) => (
                              <option key={d.value} value={d.value}>
                                {d.label}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <span className="cen-hint">{w.dbNameHint}</span>
                      {pg?.own_at && !pg.own_at.local && <span className="cen-hint" data-base-remota>{w.dbRemote(pg.own_at.host)}</span>}
                      {pg?.servers?.filter((x) => !x.ok).map((x) => (
                        <span key={x.port} className="cen-hint warn-t">
                          {w.dbDown(`${x.host}:${x.port}`)}
                        </span>
                      ))}
                    </label>
                  );
                })()}
              {e.database.provider === "neon" &&
                (saved("neon") ? <Picker r={r} provider="neon" value={e.database.name} onPick={(v) => setDb({ name: v || null })} label={w.project} links={links} /> : <p className="cpr-note">{w.connectToPick("Neon")}</p>)}
              <div className="cam-field" data-datos={e.database.data}>
                <span className="cam-lab">
                  {w.data} <SrcTag s={src.data} />
                </span>
                <div className="cen-pills" role="group" aria-label={w.data}>
                  {DATA_OPTS.map((v) => (
                    <button key={v} type="button" className="cam-pill" aria-pressed={e.database!.data === v} onClick={() => setDb({ data: v })} data-dato={v}>
                      {w.dataOpts[v]}
                    </button>
                  ))}
                </div>
                {localDb &&
                  (evidence.isPending ? (
                    <span className="cen-hint">{w.evidence.reading}</span>
                  ) : evidence.data ? (
                    (() => {
                      const l = evidenceLine(evidence.data, e.database.data);
                      return (
                        <span className={cls("cen-hint", l.tone === "warn" && "warn-t")} data-evidencia={evidence.data.ok ? evidence.data.other : "none"}>
                          {l.text} {w.evidence.privacy}
                        </span>
                      );
                    })()
                  ) : null)}
                {e.database.data === "real" && <p className="cam-box warn">{w.realNote}</p>}
                {e.database.data === "copia_real" && <p className="cam-box warn">{w.copiaRealNote}</p>}
              </div>
              <Migraciones r={r} e={e} />
              <hr className="cpr-sep" />
              <div className="cam-field cen-when" id={envFocus(e.id, "cuando")} tabIndex={-1}>
                <span className="cpr-cap">
                  {w.when} <SrcTag s={src.when} />
                </span>
                <div className="cen-choices" role="group" aria-label={w.when}>
                  {/* PLA-I79-2: only the moments this server has; the one the code shows is the recommended one. */}
                  {[...new Set([...momentsFor(e), ...(momentsFor(e).includes(e.database.migrate_when) ? [] : [e.database.migrate_when])])].map((k) => (
                    <button key={k} type="button" className="cen-choice" aria-pressed={e.database!.migrate_when === k} onClick={() => setDb({ migrate_when: k })} data-migrar={k}>
                      <span className="cen-choice-h">
                        <b>{w.whenOpts[k].name}</b>
                        {seenWhen?.value === k && <span className="cen-bdg rec">{w.recommended}</span>}
                        {orig?.database?.migrate_when === k && <span className="cen-bdg ok">{w.today}</span>}
                      </span>
                      <span className="cen-choice-s">{w.whenOpts[k].sub}</span>
                    </button>
                  ))}
                </div>
                {seenWhen ? (
                  <span className={cls("cen-hint", seenWhen.value !== e.database.migrate_when && "warn-t")} data-migra-visto={seenWhen.value}>
                    {seenWhen.value !== e.database.migrate_when && seenWhen.file
                      ? w.whenDiffers(w.whenOpts[e.database.migrate_when].name, w.whenOpts[seenWhen.value].name, seenWhen.file)
                      : seenWhen.file
                        ? w.whenSeen(seenWhen.file, seenWhen.line ?? "")
                        : w.whenPlania}
                    {seenWhen.value !== e.database.migrate_when && seenWhen.file && seenWhen.line ? <code className="cor-mono"> {seenWhen.line}</code> : null}
                  </span>
                ) : (
                  r.discovery?.repo && e.runs.kind === "branch" && r.discovery.repo[e.runs.branch]?.ok && <span className="cen-hint">{w.whenNone}</span>
                )}
                {prod && e.database.provider && (e.database.migrate_when === "build" || e.database.migrate_when === "mano") && (
                  <Accept r={r} cambios={cambios} kind={e.database.migrate_when === "build" ? "build-lock" : "by-hand"} env={e} envs={envs} seen={seenWhen?.value ?? null} />
                )}
              </div>
              {prod && (
                <>
                  <hr className="cpr-sep" />
                  <div className="cen-tgs">
                    <Tg on={e.database.sql_review} title={<>{w.sqlReview} <SrcTag s={src.sql} /></>} sub={w.sqlReviewSub} onClick={() => setDb({ sql_review: !e.database!.sql_review })} data-control="revisar-sql" />
                    <Tg on={e.database.approve_destructive} title={<>{w.approve} <SrcTag s={src.approve} /></>} sub={w.approveSub} onClick={() => setDb({ approve_destructive: !e.database!.approve_destructive })} data-control="aprobar-borrado" />
                  </div>
                  <label className="cam-field">
                    <span className="cam-lab">
                      {w.backup} <SrcTag s={src.backup} />
                    </span>
                    <select className="cor-input" value={e.database.backup} onChange={(ev) => setDb({ backup: ev.target.value as NonNullable<CaminoEnv["database"]>["backup"] })} data-campo="copia">
                      {(["proveedor", "dump", "ninguna"] as const).map((v) => (
                        <option key={v} value={v}>
                          {w.backupOpts[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {dbInfo && rollbackOf(dbInfo.id) && <p className="cpr-note" data-historia-servicio>{w.provHistory(rollbackOf(dbInfo.id)!.window, !dbInfo.paid)}</p>}
                  {(e.database.backup === "dump" || e.assumed?.includes("backup")) && (
                    <div className="cam-box warn" data-copia-mac>
                      {w.dumpWhere(r.settings.backup_dir ?? "~/plania-backups")} <b>{w.dumpPrivacy}</b> {w.dumpKeep} {w.dumpDelete(r.settings.backup_dir ?? "~/plania-backups")} {w.dumpFail}
                    </div>
                  )}
                  <p className="cam-box info">{w.restoreNote}</p>
                </>
              )}
            </>
          )}
          {prod && who && (
            <p className="cpr-note" data-quien-migra={who}>
              {w.publicar(w.who[who]!)}
            </p>
          )}
        </Blk>
      )}

      <Variables r={r} e={e} set={set} src={src} service={vars.data?.connected && !vars.data.refused ? vars.data.names : null} connected={!!vars.data?.connected} />

      {e.kind !== "versiones" && <Salud r={r} e={e} set={set} prod={prod} src={src} />}

      <Blk cap={w.whoPublishes}>
        <p className="cpr-lead">{w.onlyYou}</p>
        {prod && <Publicado r={r} cambios={cambios} envs={envs} />}
        {prod && release && (
          <Tg
            on={merge}
            title={w.merge}
            sub={w.mergeSub}
            onClick={() => cambios.stage({ key: "release_mode", change: { kind: "release_mode", label: w.merge, mode: merge ? "command" : "merge" }, dest: "plania", from: release.mode === "merge" ? w.mergeOn : w.mergeOff, to: merge ? w.mergeOff : w.mergeOn })}
            data-control="fusionar-desde-plania"
          />
        )}
        <hr className="cpr-sep" />
        <div className="cpr-acts">
          <Btn
            kind="quiet"
            small
            className="cfl-del"
            onClick={() => {
              setEnvs(envs.filter((x) => x.id !== id), e.name);
              // PLA-I70-39: the page this URL named is gone; go to Resumen.
              navigate(links.hrefOf("resumen"));
            }}
            data-control="quitar-entorno"
          >
            {w.remove}
          </Btn>
          <span className="cpr-note">{w.removeNote}</span>
        </div>
      </Blk>
      </Experto>
    </Ed>
  );
};

/** PLA-I79-11: the environment as the owner reads it: one row per question, its verdict and the evidence under it.
 * «Corregir» lists every write it would make; nothing is staged until the owner says so, and the change review still
 * comes before saving. Ajustes y Despliegue redesign: a card with its title in view and a table; the confirm box takes
 * the footer's place. */
const Ficha = ({ rows, e, onFix }: { rows: FichaRow[]; e: CaminoEnv; onFix: (next: CaminoEnv) => void }) => {
  const w = fichaWords();
  const [asking, setAsking] = useState(false);
  const fix = fichaFix(e, rows, undefined, (id) => serviceName(id as ProviderId));
  const open = rows.filter((x) => isProblem(x.verdict)).length;
  const accepted = rows.filter((x) => x.verdict === "aceptado").length;
  return (
    <section className="cen-card cen-ficha" aria-labelledby={`cen-ficha-${e.id}`} data-ficha={e.id}>
      <h3 className="cpr-h" id={`cen-ficha-${e.id}`}>
        {w.title}
      </h3>
      <p className="cpr-lead">{w.lead}</p>
      <div className="cen-tw">
        <table className="cen-tbl" aria-labelledby={`cen-ficha-${e.id}`}>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">{w.colQuestion}</span>
              </th>
              <th scope="col">{w.colRead}</th>
              <th scope="col">
                <span className="sr-only">{w.colVerdict}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.key} data-fila={x.key} data-veredicto={x.verdict}>
                <th scope="row">{x.label}</th>
                <td>
                  <span className="cen-v">{x.value}</span>
                  {x.evidence && <span className="cen-ev">{x.evidence}</span>}
                </td>
                {/* PLA-I91-5: only what is not certain carries a mark; a fact that holds needs none. */}
                <td>
                  {x.verdict === "cierto" || x.verdict === "activo" ? null : (
                    <span className={cls("cpr-tag cen-verdict", x.verdict)}>
                      <i aria-hidden />
                      {w.verdict[x.verdict]}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(open > 0 || accepted > 0) && !asking && (
        <div className="cen-ficha-foot">
          <span>{w.open(open, accepted)}</span>
          {fix.lines.length > 0 && (
            <Btn kind="primary" small onClick={() => setAsking(true)} data-control="corregir">
              {w.fixN(fix.lines.length)}
            </Btn>
          )}
        </div>
      )}
      {asking && (
        <div className="cex-ask" role="group" aria-label={w.fixTitle} data-corregir={fix.lines.length}>
          <h4 className="cpr-h">{w.fixTitle}</h4>
          <ul className="cen-fix-l">
            {fix.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <p className="cpr-note">{w.fixLead}</p>
          <div className="cpr-acts">
            <Btn kind="primary" small onClick={() => (onFix(fix.next), setAsking(false))} data-control="corregir-preparar">
              {w.fixDo}
            </Btn>
            <Btn kind="quiet" small onClick={() => setAsking(false)}>
              {w.fixCancel}
            </Btn>
          </div>
        </div>
      )}
    </section>
  );
};

/** PLA-I91-5: the verb an open item's button says: what the fix does, not «Abrir el entorno». */
const verbOf = (f: { id: string; fix: { label: string } | null }, w: ReturnType<typeof fichaWords>): string => {
  const kind = f.id.split(":")[0]!;
  if (kind in w.pathVerb) return w.pathVerb[kind as keyof typeof w.pathVerb];
  return f.fix && f.fix.label !== caminoWords().fix.env ? f.fix.label : w.pathSee;
};

/** PLA-I79-11: the whole path on the Entornos group: branch → environment → branch → production, each with its server,
 * database and one status, and the environments' open items underneath, failing first. In the environment's first
 * card (`inCard`), or as its own card when the environment is not published yet. */
const EnvPath = ({ r, links, current, inCard }: { r: CaminoRead; links: CaminoLinks; current: string; inCard?: boolean }) => {
  const w = fichaWords();
  const F = findings(r, new Date());
  const nodes = envPath(r, F);
  const open = envOpen(F);
  if (!nodes.some((n) => n.kind === "env")) return null;
  const body = (
    <>
      <h3 className="cpr-h">{w.pathTitle}</h3>
      <ol className="cen-path" aria-label={w.pathTitle} data-camino-entornos>
        {nodes.map((n, i) =>
          n.kind === "branch" ? (
            <li key={`b-${n.name}`} className="cen-node branch" data-rama={n.name}>
              <code>{n.name}</code>
              <small>
                {w.pathBranch}
                {n.protected ? " · " + w.pathProtected : ""}
              </small>
            </li>
          ) : (
            <li key={n.id} className={cls("cen-node env", n.id === current && "here", n.notLive && "off", nodes[i - 1]?.kind === "branch" && "after-branch")}>
              <Link to={links.hrefOf(`env:${n.id}`)} data-entorno={n.id} aria-current={n.id === current ? "page" : undefined}>
                <b>
                  <i className={cls("cen-dot", n.dot)} aria-hidden />
                  {n.name}
                </b>
                <small>{n.where}</small>
                {n.db && <small>{n.db}</small>}
              </Link>
            </li>
          ),
        )}
      </ol>
      {open.length ? (
        // PLA-I91-5: each open item is a callout in its own colour (blocks red, warns amber, to know grey) with its verb.
        <ul className="cen-open" aria-label={w.pathOpen}>
          {open.slice(0, 6).map((f) => (
            <li key={f.id} data-sev={f.sev} className={f.sev === "bad" ? "bad" : f.sev === "warn" ? "warn" : undefined}>
              <i aria-hidden />
              <span className="cen-open-t">
                <b>{f.title}</b>
                {f.detail && <small>{f.detail}</small>}
              </span>
              <Link className="cor-btn secondary small" to={`${links.hrefOf(f.fix?.go ?? f.sec)}${f.fix?.focus ? `#${f.fix.focus}` : ""}`}>
                {verbOf(f, w)}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="cpr-note">{w.pathNothing}</p>
      )}
    </>
  );
  if (inCard)
    return (
      <>
        <hr className="cpr-sep" />
        {body}
      </>
    );
  return (
    <section className="cen-card" aria-label={w.pathTitle}>
      {body}
    </section>
  );
};

/** PLA-I79-8: the names the code reads, with .env.example's, against the service when it is connected. Test-only,
 * platform and optional names never read «falta». Without a service, the owner ticks the ones already set. */
const Variables = ({ r, e, set, src, service, connected }: { r: CaminoRead; e: CaminoEnv; set: (p: Partial<CaminoEnv>) => void; src: ReturnType<typeof envSources>; service: string[] | null; connected: boolean }) => {
  const w = entornosWords();
  const rows = varsTable(e, r, service);
  const facts = e.runs.kind === "branch" ? r.discovery?.repo?.[e.runs.branch] : null;
  const vercelKey = !!r.config.connections.vercel;
  const missing = rows.filter((x) => x.kind === "needed" && x.present === false).length;
  return (
    <Blk cap={w.vars} hint={<>{w.varsHint} <SrcTag s={src.vars} /></>}>
      {rows.length === 0 ? (
        <p className="cpr-note">{w.varsNone}</p>
      ) : (
        <>
          {!service && (e.server.provider === "vercel" && vercelKey && !connected ? <p className="cpr-note">{w.varPickProject}</p> : !service && <p className="cpr-note">{w.varsNoKey}</p>)}
          <div className="cen-vars" data-variables={missing}>
            {rows.map((x) => {
              const label = `${x.name}${x.kind !== "needed" ? ` · ${w.varKind[x.kind]}` : ""}${!x.in_code ? ` · ${w.varOnlyExample}` : ""}`;
              if (service)
                return (
                  <span key={x.name} className={cls("cen-var", x.kind !== "needed" ? "dim" : x.present ? "ok" : "warn")} title={x.files.join(", ") || undefined} data-variable={x.name} data-estado={x.kind !== "needed" ? x.kind : x.present ? "ok" : "falta"}>
                    {x.kind !== "needed" ? label : x.present ? `✓ ${label}` : w.missing(label)}
                  </span>
                );
              const ok = e.vars.includes(x.name);
              return x.kind !== "needed" ? (
                <span key={x.name} className="cen-var dim" data-variable={x.name} data-estado={x.kind}>
                  {label}
                </span>
              ) : (
                <button key={x.name} type="button" className="cam-pill cen-var-b" aria-pressed={ok} title={x.files.join(", ") || undefined} onClick={() => set({ vars: ok ? e.vars.filter((n) => n !== x.name) : [...e.vars, x.name] })} data-variable={x.name}>
                  {label}
                </button>
              );
            })}
          </div>
          {facts?.ok && e.runs.kind === "branch" && (
            <p className="cpr-note">
              {w.varsCode(facts.vars.length, e.runs.branch)} · {w.varScanned(facts.scanned.read, facts.scanned.total)}
            </p>
          )}
        </>
      )}
    </Blk>
  );
};

/** PLA-I79-7: the health route (the one the code serves is suggested, never a made-up one), the pages to open (typed
 * paths too; the ones that need a session are marked and production does not offer them), and «Comprobar ahora». */
const Salud = ({ r, e, set, prod, src }: { r: CaminoRead; e: CaminoEnv; set: (p: Partial<CaminoEnv>) => void; prod: boolean; src: ReturnType<typeof envSources> }) => {
  const w = entornosWords();
  const seen = healthSuggestion(e, r);
  const [path, setPath] = useState("");
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Awaited<ReturnType<typeof api.caminoCheck>> | null>(null);
  useEffect(() => setOut(null), [e.id]);
  const facts = e.runs.kind === "branch" ? r.discovery?.repo?.[e.runs.branch] : null;
  const choices = pageChoices(e, r);
  const togglePage = (pg: string) => set({ health: { ...e.health, pages: e.health.pages.includes(pg) ? e.health.pages.filter((x) => x !== pg) : [...e.health.pages, pg] } });
  return (
    <Blk cap={w.health}>
      <label className="cam-field cen-url">
        <span className="cam-lab">
          {w.healthUrl} <SrcTag s={src.health} />
        </span>
        <input key={`h-${e.health.url ?? ""}`} className="cor-input cor-mono" defaultValue={e.health.url ?? ""} onBlur={(ev) => (ev.target.value.trim() || null) !== e.health.url && set({ health: { ...e.health, url: ev.target.value.trim() || null } })} placeholder={seen ?? ""} data-campo="salud" />
        <span className="cen-hint">{w.healthHint}</span>
      </label>
      {seen && seen !== e.health.url ? (
        <div className="cpr-acts">
          <Btn kind="secondary" small onClick={() => set({ health: { ...e.health, url: seen } })} data-control="usar-salud">
            {w.healthSeen(seen)}
          </Btn>
        </div>
      ) : !seen && facts?.ok ? (
        <p className="cpr-note">{w.healthNone}</p>
      ) : null}
      <div className="cam-field">
        <span className="cam-lab">
          {w.pages} <SrcTag s={src.pages} />
        </span>
        <div className="cen-pills" role="group" aria-label={w.pages}>
          {choices
            .filter((c) => c.offered)
            .map((c) => (
              <button key={c.path} type="button" className="cam-pill" aria-pressed={e.health.pages.includes(c.path)} onClick={() => togglePage(c.path)} data-pagina={c.path}>
                {c.path}
                {c.session ? ` · ${w.pageSession}` : ""}
              </button>
            ))}
        </div>
        <span className="cen-hint">
          {w.pagesHint}
          {prod && choices.some((c) => c.session) ? ` · ${w.pageSessionProd}` : ""}
        </span>
        <form
          className="cen-addpage"
          onSubmit={(ev) => {
            ev.preventDefault();
            const v = path.trim();
            if (!isPath(v)) return setBad(true);
            setBad(false);
            setPath("");
            if (!e.health.pages.includes(v)) togglePage(v);
          }}
        >
          <input className="cor-input cor-mono" value={path} onChange={(ev) => setPath(ev.target.value)} placeholder={w.pagePath} aria-label={w.pagePath} data-campo="pagina-libre" />
          <Btn kind="secondary" small type="submit" disabled={!path.trim()} data-control="agregar-pagina">
            {w.pageAdd}
          </Btn>
        </form>
        {bad && (
          <span className="cen-hint bad-t" role="alert">
            {w.pageBad}
          </span>
        )}
      </div>
      <div className="cen-sub" data-comprobar>
        <div className="cpr-acts">
          <Btn kind="secondary" small disabled={busy || !e.url} onClick={() => (setBusy(true), api.caminoCheck(r.slug, e.id).then(setOut).finally(() => setBusy(false)))} data-control="comprobar-ahora">
            {busy ? w.checking : w.check}
          </Btn>
          <span className="cpr-note">{e.url ? w.checkNote : w.checkNoUrl}</span>
        </div>
        {out && (
          <>
            <ul className="cen-checked" data-comprobado={out.items.length}>
              {out.items.map((it) => (
                <li key={`${it.what}-${it.url}`} data-resultado={it.result} className={it.result === "ok" ? undefined : "warn-t"}>
                  {w.checkWhat[it.what]} <span>{it.url.replace(/^https?:\/\//, "")}</span> · {it.status ?? "—"} · {w.checkResult[it.result]}
                  {it.ms !== null ? ` · ${it.ms} ms` : ""}
                  {it.location && it.result !== "ok" ? <span> → {it.location.replace(/^https?:\/\//, "")}</span> : null}
                </li>
              ))}
            </ul>
            <p className="cpr-note">{w.checkAt(new Date(out.at).toLocaleTimeString())}</p>
            {out.suggestion && (
              <p className="cpr-note warn-t" data-alias>
                {w.checkAlias(out.suggestion)}{" "}
                <Btn kind="link" small onClick={() => set({ url: out.suggestion })} data-control="usar-alias">
                  {w.useAlias}
                </Btn>
              </p>
            )}
          </>
        )}
      </div>
      {prod && <hr className="cpr-sep" />}
      {prod && <Tg on={e.freeze} title={<>{w.freeze} <SrcTag s={src.freeze} /></>} sub={w.freezeSub} onClick={() => set({ freeze: !e.freeze })} data-control="congelar" />}
    </Blk>
  );
};

/** PLA-I79-5: the migrations, counted where they are true: the files on the environment's branch on GitHub (the local
 * folder may be behind, and says so), and the ones applied read from the database itself; otherwise the record's
 * number, labelled as the record's. */
const Migraciones = ({ r, e }: { r: CaminoRead; e: CaminoEnv }) => {
  const w = entornosWords();
  const [applied, setApplied] = useState<Awaited<ReturnType<typeof api.caminoApplied>> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setApplied(null), [e.id]);
  const branch = e.runs.kind === "branch" ? e.runs.branch : null;
  const facts = branch ? r.discovery?.repo?.[branch] : null;
  const code = facts?.ok ? facts.migrations : null;
  const local = r.discovery?.mac.migrations;
  const head = r.discovery?.mac.folder?.head;
  const total = code?.count ?? (facts?.ok ? null : (local?.count ?? null));
  const rec = e.record ? r.plania.envs.find((x) => x.env === e.record) : null;
  const tool = code?.tool ?? local?.tool ?? null;
  if (!code && !local && !rec) return null;
  return (
    <div className="cen-sub" data-migraciones>
      <hr className="cpr-sep" />
      <span className="cpr-cap">{w.migrations}</span>
      {code && branch ? (
        <p className="cpr-note">
          {w.codeCount(code.count, branch, code.tool ?? "SQL")} <span className="cam-vsrc detectado">{w.src.detectado}</span>
        </p>
      ) : local ? (
        <p className="cpr-note">{w.codeLocal(local.count, local.tool ?? "SQL")}</p>
      ) : null}
      {head && branch && head.branch === branch && (head.behind ?? 0) > 0 && (
        <p className="cpr-note warn-t" data-carpeta-atras={head.behind}>
          {w.folderBehind(head.behind!, branch)}
        </p>
      )}
      {head && branch && head.branch === branch && head.behind == null && head.remote_sha && head.remote_sha !== head.sha && <p className="cpr-note warn-t">{w.folderOther(branch)}</p>}
      <p className="cpr-note" data-aplicadas={applied?.ok ? applied.source : rec?.migrations_applied != null ? "registro" : "no"}>
        {applied?.ok ? (
          <span className={total !== null && applied.count < total ? "warn-t" : "ok-t"}>{w.appliedRead(applied.count, total, applied.where)}</span>
        ) : applied && !applied.ok ? (
          <span>{w.appliedNot[applied.reason] ?? w.appliedNot.unreachable}</span>
        ) : rec?.migrations_applied != null ? (
          <span>{w.appliedRecord(rec.migrations_applied, total)}</span>
        ) : null}
      </p>
      {e.database?.provider === "neon" && <p className="cpr-note">{w.appliedNeon}</p>}
      {tool && (e.database?.provider === "local_postgres" || e.database?.provider === "neon") && e.database.name && !applied?.ok && (
        <div className="cpr-acts">
          <Btn kind="secondary" small disabled={busy} onClick={() => (setBusy(true), api.caminoApplied(r.slug, e.id).then(setApplied).finally(() => setBusy(false)))} data-control="leer-migraciones">
            {busy ? w.loading : w.historyRead}
          </Btn>
        </div>
      )}
    </div>
  );
};

/** PLA-I79-3: «Aceptar con razón» for a deliberate choice (migrating in the build with no lock, by hand). Staged like any
 * change of the page; the server stamps the date and the 90 days. Only the owner's screen can save it. */
const Accept = ({ r, cambios, kind, env, envs, seen }: { r: CaminoRead; cambios: Cambios; kind: "build-lock" | "by-hand"; env: CaminoEnv; envs: CaminoEnv[]; seen: MigrateWhen | null }) => {
  const w = entornosWords().accept;
  const id = acceptableId(kind, env.id);
  const fp = acceptFp(kind, env, envs, seen);
  const read = r.config.accepted ?? {};
  const cur = (cambios.staged("accepted") as { patch: { accepted: typeof read } } | undefined)?.patch.accepted ?? read;
  const live = acceptedNow(cur, id, fp, new Date());
  const pending = cur[id] && !read[id];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const say = (m: typeof read) => Object.keys(m).length ? Object.values(m).map((a) => a.reason).join(" · ") : "—";
  const put = (next: typeof read) =>
    JSON.stringify(next) === JSON.stringify(read) ? cambios.drop("accepted") : cambios.stage({ key: "accepted", change: { kind: "config", label: w.label, patch: { accepted: next } }, dest: "plania", from: say(read), to: say(next) });
  const drop = () => {
    const { [id]: _gone, ...rest } = cur;
    put(rest);
  };
  if (live || pending)
    return (
      <p className="cpr-note" data-aceptado={id}>
        {pending ? w.line(cur[id]!.reason, "—") : w.line(live!.reason, fmtDay(live!.until))}{" "}
        <Btn kind="quiet" small onClick={drop} data-control={`quitar-aceptado-${kind}`}>
          {w.remove}
        </Btn>
      </p>
    );
  if (!open)
    return (
      <Btn kind="link" small onClick={() => setOpen(true)} data-control={`aceptar-${kind}`}>
        {w.open}
      </Btn>
    );
  return (
    <div className="cex-ask" role="group" aria-label={w.title} data-aceptar={kind}>
      <h4 className="cpr-h">{w.title}</h4>
      <p className="cpr-note">{w.lead}</p>
      <label className="cam-field">
        <span className="cam-lab">{w.reasonLabel}</span>
        <textarea className="cor-input cam-ta" value={reason} maxLength={300} onChange={(ev) => setReason(ev.target.value)} data-campo={`razon-${kind}`} />
      </label>
      <div className="cpr-acts">
        <Btn
          kind="primary"
          small
          disabled={!reason.trim()}
          onClick={() => {
            // at/until are placeholders: the server stamps both with its own clock.
            const now = new Date().toISOString();
            put({ ...cur, [id]: { reason: reason.trim(), fp, by: "owner", at: now, until: now } });
            setOpen(false);
            setReason("");
          }}
          data-control={`guardar-aceptado-${kind}`}
        >
          {w.save}
        </Btn>
        <Btn kind="quiet" small onClick={() => (setOpen(false), setReason(""))}>
          {w.cancel}
        </Btn>
      </div>
    </div>
  );
};

/** «+ Agregar entorno»: what the repo and the saved keys suggest, or a name and a kind; staged, and the new
 * environment opens. Ajustes y Despliegue redesign: it opens as its own stop. `AgregarEntorno` is that stop's whole
 * section; the shell mounts it where the stop is current. */
const AgregarBody = ({ r, cambios, onAdded, onCancel }: { r: CaminoRead; cambios: Cambios; onAdded: (id: string) => void; onCancel: () => void }) => {
  const w = entornosWords();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<EnvKind>("permanente");
  const setEnvs = useSetEnvs(r, cambios);
  const pw = proposeWords();
  // PLA-I79-12: what the saved keys open, to match the repo's project on Vercel and Neon (names and addresses only).
  const vercel = useQuery({ queryKey: ["camino-list", r.slug, "vercel", ""], queryFn: () => api.caminoProviderList(r.slug, "vercel"), enabled: !!r.config.connections.vercel, staleTime: 60_000 });
  const neon = useQuery({ queryKey: ["camino-list", r.slug, "neon", ""], queryFn: () => api.caminoProviderList(r.slug, "neon"), enabled: !!r.config.connections.neon, staleTime: 60_000 });
  const found = proposals(r, envsOf(r, cambios), { vercel: vercel.data?.items, neon: neon.data?.items });
  const add = (e: CaminoEnv) => {
    const envs = envsOf(r, cambios);
    setEnvs([...envs, e], e.name);
    setName("");
    onAdded(e.id);
  };
  const cancel = () => {
    setName("");
    onCancel();
  };
  return (
    <div className="cen-add" data-agregar>
      {found.length > 0 && (
        <section className="cen-card cen-props" aria-label={pw.title} data-propuestas={found.length}>
          <span className="cpr-cap">{pw.title}</span>
          {found.map((p) => (
            <div key={p.id} className="cen-prop" data-propuesta={p.id}>
              <div className="cen-prop-b">
                <h3 className="cpr-h">{p.title}</h3>
                <ul className="cen-does">
                  {p.evidence.map((x) => (
                    <li key={x}>
                      <span className="ok-t" aria-hidden>
                        ✓
                      </span>
                      {x}
                    </li>
                  ))}
                </ul>
              </div>
              <Btn kind="primary" small onClick={() => add(p.env)} data-control={`agregar-${p.id}`}>
                {pw.add}
              </Btn>
            </div>
          ))}
          <p className="cpr-note">{pw.onlyPlania}</p>
        </section>
      )}
      <form
        className="cen-card cen-blank"
        aria-label={w.addTitle}
        onKeyDown={(ev) => {
          // PLA-I70-36: Esc closes the form.
          if (ev.key === "Escape") {
            ev.stopPropagation();
            cancel();
          }
        }}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!name.trim()) return;
          add(newEnv(envsOf(r, cambios), kind, name.trim(), kind === "produccion" ? r.config.branches.published : (r.config.branches.integration ?? r.config.branches.published)));
        }}
      >
        {found.length > 0 && <span className="cpr-cap">{pw.blank}</span>}
        <label className="cam-field cen-name">
          <span className="cam-lab">{w.addName}</span>
          <input className="cor-input" value={name} onChange={(ev) => setName(ev.target.value)} placeholder={w.addName} autoFocus data-campo="nuevo-entorno" />
        </label>
        {/* PLA-I91-5: the four kinds as cards with what each one is for. */}
        <div className="cen-kinds" role="radiogroup" aria-label={w.kind}>
          {KINDS.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className="cen-kind" onClick={() => setKind(k)} data-tipo={k}>
              <b>{w.kindName[k]}</b>
              <span>{w.leadKind[k]}</span>
            </button>
          ))}
        </div>
        <div className="cpr-acts">
          <Btn kind="secondary" small type="submit" disabled={!name.trim()} data-control="crear-entorno">
            {w.addCreate}
          </Btn>
          <Btn kind="quiet" small onClick={cancel} data-control="cancelar-entorno">
            {w.addCancel}
          </Btn>
        </div>
        {found.length === 0 && <p className="cpr-note">{pw.onlyPlania}</p>}
      </form>
    </div>
  );
};

/** The «+ Agregar entorno» stop: its head and its body. The shell renders it in the main column when the stop
 * «add-env» is current; `onAdded` opens the new environment's stop, `onCancel` leaves the stop (back in history
 * when not given). */
export const AgregarEntorno = ({ r, cambios, onAdded, onCancel }: { r: CaminoRead; cambios: Cambios; onAdded: (id: string) => void; onCancel?: () => void }) => {
  const w = entornosWords();
  return (
    <Ed id="add-env" title={w.addTitle} lead={w.addLead}>
      <AgregarBody r={r} cambios={cambios} onAdded={onAdded} onCancel={onCancel ?? (() => window.history.back())} />
    </Ed>
  );
};

