// PLA-I62-8: Plomería (board D3), the plumbing that lives on /machine, redrawn in place with everything it has and in
// plain words: the company's state with Detener la compañía (with what it closes) and Reanudar; the plan's brake
// (Mover el freno, its own small form; «Seguir aunque el plan esté alto»); what the models spent this week; each
// project with Pausar / Reanudar and its app's switch, Configurar su app and Apagar todas las apps (the building's
// tablero); the last runs; the owner's code row. The calls are the ones /machine and the tablero make. P5: «Conectar
// Claude Code», the line with a token of its own.
// Night look (canvas «Compañía redesign», boards Plomeria … MovilPlomeria): a big headline, glass cards, the brake as a
// bar with its line, the foot in one card. Styles in maquina-night.css, under .mqn.
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PauseIcon, PlayIcon, TriangleAlertIcon } from "lucide-react";
import { OWNER_CODE_WORDS, isOwnerCode } from "@/components/compania/sheets";
import { ApiError, api, type MachinePlumbing } from "@/lib/api";
import { planUnknownText, tokens, type CompanyProjectRow, type RunBrief } from "@/lib/compania";
import { seatName, thousands } from "@/lib/corriente";
import { tableroView } from "@/lib/maquinas";
import { logWords } from "@/lib/calidad";
import { AYUDA, EXPORT_ALL_URL, HELP_REPORT_URL } from "@/lib/ayuda";
import { PLOMERIA } from "@/lib/plomeria-words";
import { slowLine } from "@/lib/maquina-lenta";
import { getLanguage, words, type Language } from "@/lib/i18n";
import { NOVEDADES, versionLine } from "@/lib/version";
import { ACTUALIZAR, pendingKit } from "@/lib/actualizar";
import { Btn, BtnLink, Logo, Switch } from "./parts";
import { LIMITS_LINK, LIMITS_PATH } from "@/lib/limites";
import { PLANIA_LIGHT_WORDS, lightLine } from "@/lib/plania-light";
import { LanguageSwitch } from "@/components/language-sync";
import { LOCALE } from "@/lib/locale";
import { LimitesCorrida } from "./limites-corrida";
import { CopyCommand } from "@/components/copy-command";
import { claudeMcpAddLine, conectarClaudeWords } from "@/lib/conectar-claude";
import { projectGradient } from "@/components/plania-mark";

export const weekParts = (plumbing: MachinePlumbing) => {
  const w = plumbing.usage.week;
  const rows = [plumbing.usage.asistente, ...plumbing.usage.projects.map((p) => p.usage)];
  const sum = (k: "input" | "output" | "cache_read" | "cache_create") => (w ? (w[k] ?? 0) : rows.reduce((n, u) => n + (u[k] ?? 0), 0));
  return { main: w ? w.used : rows.reduce((n, u) => n + u.used, 0), cache_read: sum("cache_read"), cache_create: sum("cache_create") };
};

/** The headline: whether the company runs, and with or without the plan's brake. */
export function plumbingHead(p: MachinePlumbing, language: Language = getLanguage()): { title: string; sub: string; tone: "ok" | "warn" | "stop" } {
  const w = words(PLOMERIA, language);
  const n = p.usage.projects.filter((x) => !x.paused).length;
  if (p.company.paused) return { title: w.stoppedTitle, sub: w.stoppedSub, tone: "stop" };
  if (p.plan.override) return { title: w.overrideTitle, sub: w.overrideSub(n), tone: "warn" };
  const pct = p.plan.five_hour_pct;
  if (pct !== null && pct >= p.plan.guard_pct) return { title: w.brakedTitle, sub: w.brakedSub(Math.round(pct), p.plan.guard_pct), tone: "warn" };
  return { title: w.runningTitle, sub: w.runningSub(n), tone: "ok" };
}

type Tone = "green" | "red" | "amber" | "violet" | undefined;
// PLA-I2-10: a run's outcome, in the screen's language, and the colour of its chip.
const runWord = (status: string, language: Language = getLanguage()): [string, Tone] | undefined => {
  const w = words(PLOMERIA, language);
  const all: Record<string, [string, Tone]> = { ok: [w.runOk, "green"], fail: [w.runFail, "red"], stopped: [w.runStopped, "amber"], skipped: [w.runSkipped, undefined], running: [w.runRunning, "violet"] };
  return all[status];
};
const hm = (iso: string | null, tz?: string) => (iso ? new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(iso)) : "");
const mins = (a: string | null, b: string | null) => (a && b ? Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 60_000)) : null);

const Chip = ({ tone, children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`mqn-chip ${tone ?? ""}`}>
    {tone && <i aria-hidden />}
    {children}
  </span>
);

/** A card with its title and, at the right, a short note. */
const Sec = ({ title, note, label, block, className, children }: { title: string; note?: ReactNode; label?: string; block: string; className?: string; children: ReactNode }) => (
  <section className={`mqn-card mqn-sec ${className ?? ""}`} aria-label={label ?? title} data-block={block}>
    <div className="mqn-sec-h">
      <h2 className="mqn-h3">{title}</h2>
      {note ? <span className="mqn-mono">{note}</span> : null}
    </div>
    {children}
  </section>
);

// P5: «Conectar Claude Code». A token of its own, made on the press and shown this once inside the line to run.
const ConectarClaude = () => {
  const w = conectarClaudeWords();
  const make = useMutation({ mutationFn: api.connectClaudeCode, onError: () => toast.error(w.fallo) });
  return (
    <section className="mqn-col" style={{ gap: 12 }} aria-label={w.titulo} data-block="conectar-claude">
      <div className="mqn-row wrap">
        <div className="mqn-col" style={{ flex: "1 1 300px" }}>
          <b>{w.titulo}</b>
          <p className="mqn-note">{w.texto}</p>
        </div>
        <Btn kind="secondary" small disabled={make.isPending} onClick={() => make.mutate()} data-control="conectar-claude">
          {make.isPending ? w.creando : make.data ? w.otra : w.boton}
        </Btn>
      </div>
      {make.data && (
        <>
          <div className="mqn-cmd">
            <CopyCommand command={claudeMcpAddLine(make.data.url, make.data.secret)} />
          </div>
          <div className="mqn-row wrap">
            <p className="mqn-note mqn-grow">{w.unaVez}</p>
            <Link to="/tokens" className="mqn-link">
              {w.revocar}
            </Link>
          </div>
        </>
      )}
    </section>
  );
};

const OwnerCode = () => {
  const client = useQueryClient();
  const owner = useQuery({ queryKey: ["owner-code"], queryFn: api.ownerCode, staleTime: 60_000 });
  const enrol = useMutation({ mutationFn: api.enrolOwnerCode, onSuccess: () => void client.invalidateQueries({ queryKey: ["owner-code"] }) });
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const enrolled = owner.data?.enrolled ?? null;
  const w = words(PLOMERIA);
  const error = enrol.error instanceof ApiError ? (enrol.error.code === "INVALID_PASSWORD" ? w.wrongPassword : (OWNER_CODE_WORDS[enrol.error.code] ?? w.couldNot(enrol.error.code))) : null;
  return (
    <div className="mqn-col" style={{ gap: 12 }} data-owner-code-row={enrolled ? "1" : "0"}>
      <div className="mqn-row wrap">
        <b>{w.ownerCode}</b>
        <span className="mqn-note">{enrolled == null ? "…" : enrolled ? w.ownerEnrolled : w.ownerNotEnrolled}</span>
        <span className="mqn-grow" />
        <Btn kind="secondary" small className={open ? "blue" : undefined} aria-expanded={open} onClick={() => setOpen((x) => !x)} data-control="codigo-dueno">
          {enrolled ? w.change : w.configure}
        </Btn>
      </div>
      {open && (
        <div className="mqn-inset mqn-col" style={{ gap: 10, padding: 14 }}>
          {!enrol.data && (
            <form
              className="mqn-pl-owner"
              onSubmit={(e) => {
                e.preventDefault();
                if (password) enrol.mutate({ password, code: enrolled ? code : undefined });
              }}
            >
              <div className="mqn-field">
                <label htmlFor="dueno-clave">{w.yourPassword}</label>
                <input id="dueno-clave" type="password" className="mqn-input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" aria-label={w.password} aria-invalid={error ? true : undefined} />
              </div>
              {enrolled && (
                <div className="mqn-field">
                  <label htmlFor="dueno-codigo">{w.currentCode}</label>
                  <input id="dueno-codigo" inputMode="numeric" maxLength={6} className="mqn-input mono" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" />
                </div>
              )}
              <Btn kind="primary" className="tall" type="submit" disabled={enrol.isPending || !password || (!!enrolled && !isOwnerCode(code))}>
                {w.generateCode}
              </Btn>
            </form>
          )}
          {enrol.data && (
            <>
              <p className="mqn-note">{w.secretLead}</p>
              <p className="mqn-inset mqn-pl-secret" data-owner-secret>
                {enrol.data.secret_base32}
              </p>
            </>
          )}
          {error && <p className="mqn-note bad">{error}</p>}
        </div>
      )}
    </div>
  );
};

// PLA-I2-17: which release this is, with its notes one click away (words in lib/version.ts).
export const ReleaseLine = () => {
  const release = useQuery({ queryKey: ["release"], queryFn: api.releaseInfo, staleTime: 5 * 60_000 });
  if (!release.data) return null;
  const nw = words(NOVEDADES);
  const aw = words(ACTUALIZAR);
  return (
    <span className="cor-text" data-version={release.data.version}>
      <span data-version-line>{versionLine(release.data)}</span>{" "}
      <BtnLink kind="link" to="/novedades" data-control="novedades">
        {nw.link}
      </BtnLink>
      {/* PLA-I2-8: after an update, the owner's kit edits that the release also changed wait on Novedades. */}
      {pendingKit(release.data.last_update) > 0 && (
        <span className="cor-amber" data-kit-pending>
          {" "}· {aw.hint(pendingKit(release.data.last_update))}
        </span>
      )}
    </span>
  );
};

/** One line of what the models spent: the mark, the name, the bar, the figure. */
const UseBar = ({ mark, name, color, share, value }: { mark: ReactNode; name: string; color: string; share: number; value: string }) => (
  <div className="mqn-use">
    <span>
      {mark}
      <span>{name}</span>
    </span>
    <i aria-hidden>
      <b style={{ width: `${Math.max(0, Math.min(100, share * 100))}%`, background: color }} />
    </i>
    <span className="mqn-mono">{value}</span>
  </div>
);

/** While /api/machine is on its way: the shape of the page, in bones. */
export const PlomeriaLeyendo = ({ label }: { label: string }) => (
  <div className="mqn mqn-pl-load" role="status" aria-busy="true" aria-label={label}>
    <span className="mqn-skel" style={{ width: 520, maxWidth: "100%", height: 40 }} />
    <span className="mqn-skel" style={{ width: 680, maxWidth: "100%", height: 18 }} />
    <div className="mqn-grid2">
      <span className="mqn-skel" style={{ height: 220 }} />
      <span className="mqn-skel" style={{ height: 220 }} />
    </div>
    <span className="mqn-skel" style={{ height: 200 }} />
  </div>
);

/** When /api/machine could not be read. */
export const PlomeriaError = ({ text }: { text: string }) => (
  <div className="mqn mqn-pl-error">
    <div className="mqn-state" role="alert">
      <i className="red" aria-hidden>
        <TriangleAlertIcon />
      </i>
      <h2>{text}</h2>
    </div>
  </div>
);

export const Plomeria = ({ plumbing, inventory, onInventory, macLine }: { plumbing: MachinePlumbing; inventory: boolean; onInventory: () => void; macLine: string }) => {
  const client = useQueryClient();
  const w = words(PLOMERIA);
  const ayuda = words(AYUDA);
  const tz = plumbing.week.timezone;
  const canEdit = plumbing.viewer?.can_edit_limits ?? true;
  const [stopping, setStopping] = useState<{ kind: "company" } | { kind: "project"; p: CompanyProjectRow } | null>(null);
  const [guard, setGuard] = useState<string | null>(null);
  const [logAll, setLogAll] = useState(false);
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["machine"] });
    void client.invalidateQueries({ queryKey: ["company"] });
    void client.invalidateQueries({ queryKey: ["maquinas-tablero"] });
  };
  const titles = new Map(plumbing.usage.projects.map((p) => [p.slug, p.title]));
  const companySwitch = useMutation({
    mutationFn: (paused: boolean) => api.setCompanyPaused(paused),
    onSuccess: (r) => (toast(r.paused ? w.companyStopped(r.stopped) : w.companyRunning), setStopping(null), refresh()),
    onError: () => toast.error(w.switchFailed),
  });
  const projectSwitch = useMutation({
    mutationFn: ({ slug, paused }: { slug: string; paused: boolean }) => api.setProjectPaused(slug, paused),
    onSuccess: (r) => (toast(r.paused ? w.projectPaused(titles.get(r.project) ?? r.project) : w.projectResumed(titles.get(r.project) ?? r.project)), setStopping(null), refresh()),
    onError: () => toast.error(w.projectSwitchFailed),
  });
  const saveGuard = useMutation({
    mutationFn: (v: number) => api.setRunnerSettings({ plan_guard_pct: v }),
    onSuccess: () => (toast(w.saved), setGuard(null), refresh()),
    onError: () => toast.error(w.saveFailed),
  });
  const override = useMutation({ mutationFn: (on: boolean) => api.setRunnerSettings({ guard_override: on }), onSuccess: (_r, on) => (toast(on ? w.overrideOn : w.overrideOff), refresh()), onError: () => toast.error(w.saveFailed) });
  const tablero = useQuery({ queryKey: ["maquinas-tablero"], queryFn: () => api.tablero(), refetchInterval: 15_000, retry: 1 });
  const tv = tablero.data ? tableroView(tablero.data) : null;
  const [busy, setBusy] = useState<string | null>(null);
  const appRun = useMutation({
    mutationFn: async (x: { key: string; call: () => Promise<unknown> }) => x.call(),
    onMutate: (x) => setBusy(x.key),
    onError: () => toast.error(w.appFailed),
    onSettled: () => (setBusy(null), refresh(), void client.invalidateQueries({ queryKey: ["maquinas"] })),
  });
  const head = plumbingHead(plumbing);
  // PLA-I92-6: why runs wait when the machine is overloaded, and that clicks may take a while when writes stall.
  const slow = slowLine(plumbing.load);
  const week = weekParts(plumbing);
  const spent = [...plumbing.usage.projects.filter((p) => p.usage.used > 0)].sort((a, b) => b.usage.used - a.usage.used);
  const quiet = plumbing.usage.projects.filter((p) => p.usage.used === 0);
  const max = Math.max(1, plumbing.usage.asistente.used, ...spent.map((p) => p.usage.used));
  const pct = plumbing.plan.five_hour_pct;
  const high = pct !== null && pct >= plumbing.plan.guard_pct;
  const gv = guard === null ? null : Number(guard);
  const guardValid = gv !== null && Number.isInteger(gv) && gv >= 0 && gv <= 100;
  const live = plumbing.runs.live;
  const log: RunBrief[] = logAll ? plumbing.log : plumbing.log.slice(0, 5);
  const lightText = lightLine(plumbing.light ?? null);
  // The title goes amber when nothing new starts: the company stopped, or the brake on (not when it is ignored).
  const amber = head.tone === "stop" || (head.tone === "warn" && !plumbing.plan.override);
  return (
    <div className="mqn mqn-pl nv-page" data-plomeria={head.tone}>
      <section className="mqn-pl-hero" aria-label={w.stateLabel}>
        <div>
          <span className="mqn-cap">{w.kicker}</span>
          <h1 className={amber ? "amber" : undefined} data-pl-head>
            {head.title}
          </h1>
          <p className="mqn-lead">{head.sub}</p>
          {slow && (
            <p className="mqn-note" role="status" data-maquina-lenta>
              <b className="mqn-ink">{slow.label}</b>: {slow.text}
            </p>
          )}
        </div>
        {canEdit &&
          (plumbing.company.paused ? (
            <Btn kind="primary" className="big" disabled={companySwitch.isPending} onClick={() => companySwitch.mutate(false)} data-control="reanudar-compania">
              <PlayIcon aria-hidden />
              {w.resumeCompany}
            </Btn>
          ) : stopping?.kind === "company" ? (
            <div className="mqn-card mqn-pl-confirm" role="alertdialog" aria-label={w.stopQuestion} data-confirm="company">
              <b>{w.stopQuestion}</b>
              <p className="mqn-note">{w.stopBody(live.length)}</p>
              <div className="mqn-row" style={{ gap: 8 }}>
                <Btn kind="danger" small disabled={companySwitch.isPending} onClick={() => companySwitch.mutate(true)} data-control="detener-si">
                  {w.yesStop}
                </Btn>
                <Btn kind="quiet" small onClick={() => setStopping(null)}>
                  {w.cancel}
                </Btn>
              </div>
            </div>
          ) : (
            <span className="mqn-pl-stop">
              <Btn kind="danger" onClick={() => setStopping({ kind: "company" })} data-control="detener-compania">
                <PauseIcon aria-hidden />
                {w.stopCompany}
              </Btn>
              <span className="mqn-note">{w.stopCap}</span>
            </span>
          ))}
      </section>
      <div className="mqn-grid2">
        <Sec title={w.spentTitle} note={`${thousands(week.main)} ${w.tokensUnit}`} block="tokens" className="mqn-pl-gasto">
          {spent.map((p) => (
            <UseBar key={p.slug} mark={<Logo slug={p.slug} title={p.title} size="sm" />} name={p.title} color={projectGradient(p.slug)[0]} share={p.usage.used / max} value={tokens(p.usage.used)} />
          ))}
          <UseBar mark={<span className="mqn-mark sm" style={{ background: "var(--mq-green)" }} aria-hidden>A</span>} name="Asistente" color="var(--mq-green)" share={plumbing.usage.asistente.used / max} value={tokens(plumbing.usage.asistente.used)} />
          {quiet.map((p) => (
            <UseBar key={p.slug} mark={<Logo slug={p.slug} title={p.title} size="sm" />} name={p.title} color={projectGradient(p.slug)[0]} share={0} value={w.noReport} />
          ))}
          <p className="mqn-note">{w.noOwnLimit}</p>
          <p className="mqn-note sm">{w.cacheLine(thousands(week.cache_read), thousands(week.cache_create))}</p>
        </Sec>
        <Sec title={w.brakeTitle} note={w.brakeNote} block="freno" className="mqn-pl-freno">
          <div className="mqn-row base" style={{ gap: 10 }}>
            <span className="mqn-grow" style={{ fontSize: 14, color: "var(--mq-read)" }}>
              {w.planWindow}
            </span>
            <span className={`mqn-pl-pct ${high ? "amber" : ""}`}>{pct === null ? "—" : `${Math.round(pct)}%`}</span>
            {plumbing.plan.resets_at && <span className="mqn-mono">{w.resetsAt(hm(plumbing.plan.resets_at, tz))}</span>}
          </div>
          <div className="mqn-pl-meter" aria-hidden>
            <i className={high ? "amber" : undefined} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
            <u style={{ left: `${plumbing.plan.guard_pct}%` }} />
          </div>
          <p className={`mqn-note ${pct === null ? "warn" : ""}`}>{pct === null ? planUnknownText() : w.brakeLine(plumbing.plan.guard_pct)}</p>
          <div className="mqn-row">
            <span className="mqn-note mqn-grow">{w.weekUse(plumbing.plan.seven_day_pct === null ? "—" : `${Math.round(plumbing.plan.seven_day_pct)}%`)}</span>
            {canEdit && guard === null && (
              <Btn kind="secondary" small onClick={() => setGuard(String(plumbing.plan.guard_pct))} data-control="mover-guardia">
                {w.moveBrake}
              </Btn>
            )}
          </div>
          {guard !== null && (
            <form
              className="mqn-inset mqn-pl-brakeform"
              aria-label={w.brakeFormLabel}
              onSubmit={(e) => {
                e.preventDefault();
                if (guardValid) saveGuard.mutate(gv!);
              }}
              data-guard-form
            >
              <div className="mqn-field">
                <label htmlFor="freno-pct">{w.brakeField}</label>
                <input id="freno-pct" inputMode="numeric" className="mqn-input mono" value={guard} onChange={(e) => setGuard(e.target.value)} aria-invalid={guardValid ? undefined : true} autoFocus />
              </div>
              <Btn kind="primary" className="tall" type="submit" disabled={!guardValid || saveGuard.isPending} data-control="guardar-freno">
                {w.save}
              </Btn>
              <Btn kind="quiet" className="tall" onClick={() => setGuard(null)}>
                {w.cancel}
              </Btn>
            </form>
          )}
          <hr className="mqn-hr" />
          <label className="mqn-pl-over" data-inline-ok>
            <input type="checkbox" className="mqn-toggle" checked={plumbing.plan.override === true} disabled={!canEdit || override.isPending} onChange={(e) => override.mutate(e.target.checked)} data-control="seguir-sin-guardia" />
            <span className="mqn-col">
              <span style={{ fontSize: 14, color: "var(--mq-ink)" }}>{w.overrideLabel}</span>
              <span className="mqn-note sm" style={{ color: "var(--mq-cap)" }}>
                {plumbing.plan.override ? w.overrideOnCap : w.overrideOffCap}
              </span>
            </span>
          </label>
        </Sec>
      </div>
      <Sec title={w.projectsTitle} label={w.projectsLabel} block="proyectos" className="mqn-pl-projs">
        <ul className="mqn-list">
          {plumbing.usage.projects.map((p) => {
            const app = tv?.rows.find((r) => r.project === p.slug);
            const tag = p.paused ? ([w.projectPausedTag, "amber"] as const) : plumbing.company.paused ? ([w.companyStoppedTag, "amber"] as const) : ([w.runningTag, "green"] as const);
            return (
              <li key={p.slug} className="mqn-pl-proj" data-switch={p.slug}>
                <Logo slug={p.slug} title={p.title} />
                <span className="mqn-col mqn-grow">
                  <span className="mqn-row" style={{ gap: 8 }}>
                    <b>{p.title}</b>
                    <span className={`mqn-tag ${tag[1]}`}>{tag[0]}</span>
                  </span>
                </span>
                <span className="mqn-pl-app">
                  {app && !app.configured ? (
                    <Btn kind="link" disabled={busy === `cfg:${p.slug}`} onClick={() => appRun.mutate({ key: `cfg:${p.slug}`, call: () => api.configurar(p.slug) })} data-control="configurar-app">
                      {w.configureApp}
                    </Btn>
                  ) : app && app.phase === "running" && !app.managed ? (
                    <span className="mqn-tag">{w.appElsewhere}</span>
                  ) : app ? (
                    <Switch on={app.on} label={app.on ? w.appOn(app.port ? ` :${app.port}` : "") : w.appOff} onChange={(v) => appRun.mutate({ key: `sw:${p.slug}`, call: () => api.prueba(p.slug, v ? "encender" : "apagar") })} disabled={busy === `sw:${p.slug}`} data-control="app-switch" aria-label={w.appOf(p.title)} />
                  ) : null}
                </span>
                {canEdit &&
                  (p.paused ? (
                    <Btn kind="secondary" small disabled={projectSwitch.isPending} onClick={() => projectSwitch.mutate({ slug: p.slug, paused: false })} data-control="reanudar-proyecto">
                      {w.resume}
                    </Btn>
                  ) : stopping?.kind === "project" && stopping.p.slug === p.slug ? (
                    <Btn kind="amber" small disabled={projectSwitch.isPending} onClick={() => projectSwitch.mutate({ slug: p.slug, paused: true })} data-control="pausar-si">
                      {w.pauseYes}
                    </Btn>
                  ) : (
                    <Btn kind="secondary" small onClick={() => setStopping({ kind: "project", p })} data-control="pausar-proyecto">
                      {w.pause}
                    </Btn>
                  ))}
              </li>
            );
          })}
        </ul>
        <div className="mqn-row">
          <p className="mqn-note mqn-grow">{w.pauseCap}</p>
          {tv && tv.stoppable.length > 0 && (
            <Btn kind="quiet" small disabled={busy === "todo"} onClick={() => appRun.mutate({ key: "todo", call: () => Promise.all(tv.stoppable.map((slug) => api.prueba(slug, "apagar"))) })} data-control="apagar-todo">
              {w.stopAllApps}
            </Btn>
          )}
        </div>
      </Sec>
      <LimitesCorrida settings={plumbing.settings} canEdit={canEdit} onSaved={refresh} />
      <Sec title={w.logTitle} block="bitacora">
        {plumbing.log.length === 0 ? (
          <p className="mqn-note">{w.nothingRan}</p>
        ) : (
          <ul className={`mqn-list ${logAll ? "mqn-pl-scroll" : ""}`} tabIndex={logAll ? 0 : undefined}>
            {log.map((x) => {
              const [word, tone] = x.resolved ? ([w.runResolved, undefined] as [string, Tone]) : (runWord(x.status) ?? [x.status, undefined]);
              const m = mins(x.started_at, x.ended_at);
              const what = logWords(x.summary);
              return (
                <li key={x.id} className="mqn-pl-log">
                  <span className="mqn-mono">{w.when(hm(x.ended_at ?? x.started_at, tz), m)}</span>
                  <span className="who">
                    {seatName(x.role)} · {titles.get(x.project) ?? x.project}
                  </span>
                  <span className="what" title={what}>
                    {x.ticket && <span className="cor-key">{x.ticket}</span>}
                    {x.ticket && " · "}
                    {what}
                  </span>
                  <Chip tone={tone}>{word}</Chip>
                </li>
              );
            })}
          </ul>
        )}
        {plumbing.log.length > 5 && (
          <Btn kind="link" style={{ alignSelf: "flex-start" }} onClick={() => setLogAll((x) => !x)} data-control="bitacora">
            {logAll ? w.seeLess : w.seeAll}
          </Btn>
        )}
      </Sec>
      <div className="mqn-card mqn-pl-foot">
        <OwnerCode />
        <hr className="mqn-hr" />
        <div className="mqn-row wrap">
          <b>{w.onYourMachine}</b>
          <span className="mqn-note">{macLine}</span>
          <span className="mqn-grow" />
          <Btn kind="link" aria-expanded={inventory} onClick={onInventory} data-control="inventario">
            {inventory ? w.hideRunning : w.showRunning}
          </Btn>
        </div>
        <hr className="mqn-hr" />
        <ConectarClaude />
        <hr className="mqn-hr" />
        {/* PLA-I2-18: two downloads; the owner decides what to do with each file. */}
        <section className="mqn-col" style={{ gap: 10 }} aria-label={ayuda.title} data-block="ayuda">
          <div className="mqn-pl-downloads">
            <div>
              <a className="mqn-link" href={HELP_REPORT_URL} download data-control="informe-ayuda">
                {ayuda.report}
              </a>
              <span className="mqn-note sm">{ayuda.reportCap}</span>
            </div>
            <div>
              <a className="mqn-link" href={EXPORT_ALL_URL} download data-control="exportar-todo">
                {ayuda.exportAll}
              </a>
              <span className="mqn-note sm">{ayuda.exportAllCap}</span>
            </div>
          </div>
          <p className="mqn-note sm">{ayuda.leaveCap}</p>
        </section>
        <hr className="mqn-hr" />
        <div className="mqn-pl-meta">
          <ReleaseLine />
          {/* Plania Light: whether the read-only copy goes out, and what stopped the last send. */}
          {lightText && (
            <span className="cor-text" data-light={plumbing.light?.blocked.length ? "blocked" : plumbing.light?.error ? "failed" : "ok"}>
              <b>{words(PLANIA_LIGHT_WORDS).title}</b> · {lightText}
            </span>
          )}
          {/* PLA-I2-10: one language for the screen and the brief. */}
          <LanguageSwitch />
          {/* PLA-I2-7: the page of limits. */}
          <Link to={LIMITS_PATH} className="mqn-link" data-control="limites">
            {LIMITS_LINK}
          </Link>
        </div>
      </div>
    </div>
  );
};
