// PLA-I68-2 (PLA-IDEA32, Camino v4): a project's door «Camino», configuration only. PLA-I91-1: the left rail leads with
// how ready the path is and when it was last checked (Volver a comprobar reads again), then the menu drawn as the path:
// a stop per section with its state and count. Right: the open section. Resumen draws the path strip and the findings by
// severity, each with its one fix; Conexiones y llaves shows every account with how it was connected, what it can do,
// expiry and last use, Probar and Cambiar, and the service catalog; Propuestas lists the PRs by destination branch;
// Historial lists every change with where it went and how to undo it. Every word and rule is in @/lib/camino.
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { ApiError, api, type OrgProject } from "@/lib/api";
import {
  ADD_ENV,
  agoText,
  caminoWords,
  cards,
  catalog,
  findings,
  githubConnected,
  githubRefused,
  isSetup,
  livePath,
  neonOrgOptions,
  proposalGroups,
  readyLine,
  sections,
  serviceName,
  setupList,
  type Card,
  type Finding,
  type Fix,
  type LiveStop,
  type NeonOrgOption,
  type Section,
  type SectionId,
  type Sev,
} from "@/lib/camino";
import type { CaminoRead } from "@/lib/camino-types";
import { codigoWords } from "@/lib/camino-codigo";
import { conexionesWords } from "@/lib/camino-conexiones-words";
import { LOCALE } from "@/lib/locale";
import { isCause, refusalLine } from "@/lib/key-refusal";
import { Btn, ReadError } from "./parts";
import { caminoKey, useCamino } from "./camino-query";
import { useCambios, type Cambios } from "./camino-store";
import { CambiosBar } from "./camino-cambios";
import { Codigo } from "./camino-codigo";
import { Commits } from "./camino-commits";
import { Pruebas } from "./camino-pruebas";
import { AgregarEntorno, Entorno } from "./camino-entornos";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
export type CaminoLinks = { hrefOf: (sec: SectionId) => string; prHref: (n: number) => string; ajustesHref: (sec: string) => string };

export const Dot = ({ sev }: { sev: Sev | "off" }) => <i className={cls("cam-dot", sev)} aria-hidden />;

/** A section's editor frame: its title, its lead and what is inside. */
export const Ed = ({ title, lead, right, children, id }: { title: string; lead: ReactNode; right?: ReactNode; children: ReactNode; id: string }) => (
  <section className="cam-ed" aria-labelledby={`cam-h-${id}`} data-camino-sec={id}>
    <header className="cam-ed-h">
      <div>
        <h2 id={`cam-h-${id}`}>{title}</h2>
        <p className="cor-text">{lead}</p>
      </div>
      {right}
    </header>
    {children}
  </section>
);

export const Blk = ({ cap, hint, children, ...rest }: { cap: string; hint?: ReactNode; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) => (
  <div className="cam-blk" {...rest}>
    <div className="cam-blk-h">
      <h3 className="cam-cap">{cap}</h3>
      {hint && <span className="cam-hint">{hint}</span>}
    </div>
    {children}
  </div>
);

/** PLA-I70-47: the section's recommendation, one button. `lines` are the things it does; `done` when the project already is that way. */
/** PLA-I79-2: a line may carry its own state, so a line already done shows ✓ while another is still open. */
/** PLA-I91-3: the same card in every section: how many changes it makes, where they go (`dest`) and that they can be
 * undone; «Aplicar los N» stages them. A pending line shows a small ring drawn in CSS, a done one ✓. */
export const Recom = ({ lines, done, onUse, disabled, dest }: { lines: (string | { text: string; done: boolean })[]; done: boolean; onUse: () => void; disabled?: boolean; dest?: "github" | "plania" | "pr" }) => {
  const w = codigoWords().recom;
  const all = lines.map((x) => (typeof x === "string" ? { text: x, done } : x));
  const n = done ? 0 : Math.max(1, all.filter((l) => !l.done).length);
  // PLA-I91-3: when everything recommended is already so, the card folds to one line; the list opens on a click.
  if (done)
    return (
      <details className="cam-rec-done" data-recomendado="hecho">
        <summary>
          <span className="ok-t" aria-hidden>
            ✓
          </span>{" "}
          <b>{w.title}</b> <span className="cam-hint">{w.allDone}</span>
        </summary>
        <ul className="cam-verbs cam-rec3-l">
          {all.map((l) => (
            <li key={l.text} data-linea="hecha">
              <span className="ok-t cam-rec3-m" aria-hidden>✓</span>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      </details>
    );
  return (
    <div className="cam-rec cam-rec3" data-recomendado="falta">
      <div className="cam-rec3-b">
        <div className="cam-rec3-h">
          <b>{w.title}</b>
          <span className="cam-hint">{done ? w.allDone : w.count(n, dest ? w.where[dest] : "")}</span>
        </div>
        <ul className="cam-verbs cam-rec3-l">
          {all.map((l) => (
            <li key={l.text} data-linea={l.done ? "hecha" : "falta"}>
              {l.done ? (
                <span className="ok-t cam-rec3-m" aria-hidden>✓</span>
              ) : (
                <i className="cam-ring" aria-hidden />
              )}
              <span className="sr-only">{l.done ? w.already : w.pending}: </span>
              <span>
                {l.text}
                {l.done && <span className="cam-hint"> · {w.already}</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Btn kind="primary" small disabled={disabled} onClick={onUse} data-control="usar-recomendado">
        {w.apply(n)}
      </Btn>
    </div>
  );
};

/** PLA-I70-47: everything beyond the recommendation, closed until the owner asks for it. */
export const Experto = ({ id, children, open, onToggle }: { id: string; children: ReactNode; open?: boolean; onToggle?: (open: boolean) => void }) => {
  const w = caminoWords().expert;
  return (
    <details className="cam-expert" data-experto={id} {...(open !== undefined ? { open } : {})} onToggle={(e) => onToggle?.((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <b>{w.title}</b> <span className="cam-hint">{w.hint}</span>
      </summary>
      <div className="cam-expert-b">{children}</div>
    </details>
  );
};

const FixButton = ({ fix, links, onRecheck, busy, kind = "secondary", cambios }: { fix: Fix; links: CaminoLinks; onRecheck: () => void; busy: boolean; kind?: "primary" | "secondary"; cambios?: Cambios }) => {
  // PLA-I91-2: «Crear la rama» goes into the change set like every other change; «Aplicar» creates it on GitHub.
  if (fix.act === "create-branch" && fix.branch && fix.from && cambios) {
    const w = caminoWords().fix;
    const key = `create:${fix.branch}`;
    if (cambios.staged(key)) return <span className="cam-chip warn" data-fix="create-branch-staged">{w.staged}</span>;
    return (
      <Btn kind={kind} small className="cam-fix" onClick={() => cambios.stage({ key, change: { kind: "create_branch", label: w.createLabel(fix.branch!, fix.from!), branch: fix.branch!, from: fix.from! }, dest: "github", from: "—", to: fix.branch! })} data-fix="create-branch">
        {fix.label}
      </Btn>
    );
  }
  if (fix.go) return <Link className={`cor-btn ${kind} small cam-fix`} to={`${links.hrefOf(fix.go)}${fix.focus ? `#${fix.focus}` : ""}`} data-fix={fix.go}>{fix.label}</Link>;
  if (fix.ajustes) return <Link className={`cor-btn ${kind} small cam-fix`} to={links.ajustesHref(fix.ajustes)} data-fix={`ajustes:${fix.ajustes}`}>{fix.label}</Link>;
  return (
    <Btn kind={kind} small className="cam-fix" disabled={busy} onClick={onRecheck} data-fix="recheck">
      {fix.label}
    </Btn>
  );
};

const FindingRow = ({ f, links, onRecheck, busy }: { f: Finding; links: CaminoLinks; onRecheck: () => void; busy: boolean }) => (
  <li className={cls("cam-find", f.sev)} data-finding={f.id} data-sev={f.sev}>
    <Dot sev={f.sev} />
    <span className="cam-find-t">{f.title}</span>
    {f.detail && <span className="cam-find-s">{f.detail}</span>}
    {f.fix && (
      <span className="cam-find-a">
        <FixButton fix={f.fix} links={links} onRecheck={onRecheck} busy={busy} />
      </span>
    )}
  </li>
);

// ---- Resumen
// PLA-I91-2: one small drawing per stop of the live path.
const STOP_ICON: Record<LiveStop["key"], ReactNode> = {
  work: <path d="M8 7 3 12l5 5M16 7l5 5-5 5" />,
  proposal: (
    <>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="18" cy="18" r="2.4" />
      <path d="M6 8.5V20M18 15.5V9a3 3 0 0 0-3-3h-4m2-3-3 3 3 3" />
    </>
  ),
  tests: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  main: (
    <>
      <circle cx="7" cy="6" r="2.4" />
      <circle cx="7" cy="18" r="2.4" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M7 8.5v7M17 11.5c0 3-4 3.5-8.5 5" />
    </>
  ),
  prod: (
    <>
      <rect x="4" y="4.5" width="16" height="6" rx="1.6" />
      <rect x="4" y="13.5" width="16" height="6" rx="1.6" />
      <path d="M8 7.5h.01M8 16.5h.01" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M16 5.8a3 3 0 0 1 0 5.4M17.5 14.6c1.6.6 2.6 2.2 3 4.4" />
    </>
  ),
};

const LivePath = ({ r, F, links }: { r: CaminoRead; F: Finding[]; links: CaminoLinks }) => {
  const w = caminoWords();
  const L = w.live;
  const { stops, segs } = livePath(r, F);
  return (
    <div className="cam-live" data-camino-camino>
      <div className="cam-live-h">
        <h3 className="cam-cap">{L.title}</h3>
        <span className="cam-live-key" aria-hidden>
          <span>
            <i className="live" />
            {L.legend.live}
          </span>
          <span>
            <i className="blocked" />
            {L.legend.blocked}
          </span>
          <span>
            <i className="idle" />
            {L.legend.idle}
          </span>
        </span>
      </div>
      <ol className="cam-live-row" style={{ gridTemplateColumns: `repeat(${stops.length}, minmax(0, 1fr))` }}>
        {segs.map((sg, i) => (
          <li key={`s${i}`} className={cls("cam-seg", sg)} aria-hidden style={{ left: `${((i + 0.5) / stops.length) * 100}%`, width: `${100 / stops.length}%` }}>
            {sg === "live" && (
              <>
                <i />
                <i />
                <i />
              </>
            )}
            {sg === "blocked" && <b>✕</b>}
          </li>
        ))}
        {stops.map((st) => {
          const inner = (
            <>
              <span className={cls("cam-live-o", st.state)}>
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
                  {STOP_ICON[st.key]}
                </svg>
              </span>
              <b>{st.label}</b>
              <small className={cls(st.mono && "cam-mono")}>{st.l1}</small>
              {st.l2 && <small className={cls("cam-live-l2", st.state === "bad" ? "bad-t" : st.state === "warn" ? "warn-t" : "")}>{st.l2}</small>}
            </>
          );
          return (
            <li key={st.key} className="cam-live-stop" data-parada={st.key} data-estado={st.state}>
              {st.go ? (
                <Link to={links.hrefOf(st.go)} aria-label={L.aria(st.label, L.state[st.state])}>
                  {inner}
                </Link>
              ) : (
                <span>{inner}</span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/** PLA-I91-2: a finding as a card: its weight, where it lives, what it is and the verb that fixes it. */
const FindingCard = ({ f, first, where, links, onRecheck, busy, cambios }: { f: Finding; first: boolean; where: string; links: CaminoLinks; onRecheck: () => void; busy: boolean; cambios: Cambios }) => {
  const w = caminoWords();
  return (
    <li className={cls("cam-fcard", f.sev)} data-finding={f.id} data-sev={f.sev}>
      <div className="cam-fcard-h">
        <i className={cls("cam-fcard-i", f.sev)} aria-hidden>
          {f.sev === "bad" ? "✕" : f.sev === "warn" ? "!" : "i"}
        </i>
        <span className={cls("cam-fcard-s", f.sev)}>{w.sevWord[f.sev]}</span>
        {where && <span className="cam-fcard-w">{where}</span>}
      </div>
      <h4 className="cam-fcard-t">{f.title}</h4>
      {f.detail && <p className="cam-fcard-d">{f.detail}</p>}
      {f.fix && (
        <span className="cam-fcard-a">
          <FixButton fix={f.fix} links={links} onRecheck={onRecheck} busy={busy} kind={first ? "primary" : "secondary"} cambios={cambios} />
        </span>
      )}
    </li>
  );
};

const Resumen = ({ r, F, links, onRecheck, busy, cambios }: { r: CaminoRead; F: Finding[]; links: CaminoLinks; onRecheck: () => void; busy: boolean; cambios: Cambios }) => {
  const w = caminoWords();
  const [all, setAll] = useState(false);
  const [good, setGood] = useState(false);
  const [saber, setSaber] = useState(false);
  // PLA-I91-2: one row of cards and the path fit at 1440×800; the rest of the cards and «Para saber» open behind a click.
  const FIRST = 3;
  // PLA-I70-28: «Por resolver» counts what blocks and what to improve, the same number as the menu and the tab; the rest is «Para saber».
  const top = F.filter((f) => f.sev === "bad" || f.sev === "warn");
  const know = F.filter((f) => f.sev === "info");
  const ok = F.filter((f) => f.sev === "ok");
  const setup = isSetup(r);
  const S = sections(r, F);
  const whereOf = (sec: SectionId) => (sec === "resumen" ? "" : ([...S.main, ...S.envs].find((x) => x.id === sec)?.name ?? ""));
  // Despliegue redesign (DesComprobando): before the first GitHub read there is nothing to say yet; the path and the
  // findings wait behind two skeletons.
  if (!r.discovery)
    return (
      <Ed id="resumen" title={w.sections.resumen} lead={w.resumen.lead}>
        <div className="cor-skel ad-skel" style={{ height: 170 }} role="status" aria-busy="true" aria-label={w.reading} />
        <div className="cor-skel ad-skel" style={{ height: 220 }} role="status" aria-busy="true" aria-label={w.reading} />
      </Ed>
    );
  // Despliegue redesign (DesEmpezar): a project that does not publish yet leads with «Para empezar».
  const setupBlk = setup && (
    <Blk cap={w.resumen.setup} data-camino-setup>
      <ul className="cam-list">
        {setupList(r).map((x) => (
          <li key={x.title} className={cls("cam-task", x.mark === "✓" && "done")} data-marca={x.mark === "✓" ? "hecho" : x.mark === "○" ? "falta" : "luego"}>
            <span className={cls("cam-mark", x.mark === "✓" ? "ok" : x.mark === "○" ? "warn" : "later")} aria-hidden>
              {x.mark === "✓" ? "✓" : ""}
            </span>
            <span>{x.title}</span>
            <small>{x.sub}</small>
            {/* The redesign: «+ Agregar entorno» is a stop of its own; «Abrir» goes there. */}
            <Link className="cor-btn secondary small" to={links.hrefOf(x.addEnv ? ADD_ENV : x.go)} aria-label={`${w.resumen.open}: ${x.title}`} data-control={x.addEnv ? "abrir-agregar-entorno" : undefined}>
              {w.resumen.open}
            </Link>
          </li>
        ))}
      </ul>
    </Blk>
  );
  return (
    <Ed id="resumen" title={w.sections.resumen} lead={setup ? w.resumen.leadSetup : w.resumen.lead}>
      {setupBlk}
      <LivePath r={r} F={F} links={links} />
      <section className="cam-finds" aria-labelledby="cam-h-resolver" data-camino-findings={top.length}>
        <div className="cam-finds-h">
          <h3 id="cam-h-resolver">{w.resumen.attention(top.length)}</h3>
          {ok.length > 0 && (
            <Btn kind="link" small className="ok-t" onClick={() => setGood((x) => !x)} aria-expanded={good} data-control="camino-bien">
              ✓ {w.good(ok.length)}
            </Btn>
          )}
          {know.length > 0 && (
            <Btn kind="link" small onClick={() => setSaber((x) => !x)} aria-expanded={saber} data-control="camino-saber">
              {w.resumen.know(know.length)}
            </Btn>
          )}
        </div>
        {good && (
          <ul className="cam-good" data-camino-bien={ok.length}>
            {ok.map((f) => (
              <li key={f.id} data-finding={f.id}>
                <span className="ok-t" aria-hidden>
                  ✓
                </span>{" "}
                {f.title}
              </li>
            ))}
          </ul>
        )}
        {top.length === 0 ? (
          <p className="cam-hint">{w.resumen.nothing}</p>
        ) : (
          <ul className="cam-fgrid">
            {(all ? top : top.slice(0, FIRST)).map((f, i) => (
              <FindingCard key={f.id} f={f} first={i === 0} where={whereOf(f.sec)} links={links} onRecheck={onRecheck} busy={busy} cambios={cambios} />
            ))}
          </ul>
        )}
        {top.length > FIRST && (
          <Btn kind="link" small className="cam-finds-more" onClick={() => setAll((x) => !x)} aria-expanded={all} data-control="camino-ver-todo">
            {all ? w.resumen.seeLess : w.resumen.seeAll(top.length)}
          </Btn>
        )}
      </section>
      {know.length > 0 && saber && (
        <Blk cap={w.resumen.know(know.length)} data-camino-saber={know.length}>
          <ul className="cam-list">
            {know.map((f) => (
              <FindingRow key={f.id} f={f} links={links} onRecheck={onRecheck} busy={busy} />
            ))}
          </ul>
        </Blk>
      )}
      {(saber || all || know.length === 0) && <p className="cam-hint">{w.resumen.foot}</p>}
    </Ed>
  );
};

// ---- Conexiones y llaves
function keyError(e: unknown, service?: string): string {
  const w = caminoWords();
  if (!(e instanceof ApiError)) return w.conn.unreachable;
  // PLA-I92-11: a refusal whose cause the service told (expired, no access to the team) says it in plain words.
  if (e.code === "CAMINO_KEY_REJECTED" && service && isCause(e.detail.cause)) return refusalLine(service, e.detail.cause);
  if (e.code === "CAMINO_KEY_REJECTED") return w.conn.rejected((e.detail.status as number | null) ?? null);
  if (e.code === "CAMINO_KEY_INVALID") return w.conn.invalid;
  if (e.code === "CAMINO_KEY_STORE") return w.conn.storeFailed;
  if (e.code === "CAMINO_NEON_ORG_MISSING") return w.conn.orgMissing;
  if (e.code === "CAMINO_NEON_ORG_CHOICE") return w.conn.orgPick;
  return w.conn.unreachable;
}

function keyDetail(e: unknown): string | undefined {
  return e instanceof ApiError && (e.code === "CAMINO_KEY_REJECTED" || e.code === "CAMINO_NEON_ORG_MISSING") && e.detail.message ? String(e.detail.message) : undefined;
}

/** PLA-I89-1: the Neon organizations to pick from, when saving answered CAMINO_NEON_ORG_CHOICE. */
const orgChoice = (e: unknown): NeonOrgOption[] => (e instanceof ApiError && e.code === "CAMINO_NEON_ORG_CHOICE" ? neonOrgOptions(e.detail.orgs) : []);

// PLA-I91-3: each service's tile. Despliegue redesign: the service's colour at 18 % with a border at 40 % and its
// initial in that colour; a database drawing for Postgres.
const SVC_TINT: Record<string, string> = {
  github: "#f4f7fc",
  github_releases: "#f4f7fc",
  vercel: "#8fd0ff",
  netlify: "#7fe0d4",
  render: "#a78bfa",
  railway: "#a78bfa",
  fly: "#a78bfa",
  cloudflare: "#ffc46b",
  mac_service: "#c6cfdf",
  own_server: "#c6cfdf",
  neon: "#7fe0a8",
  supabase: "#a78bfa",
  planetscale: "#f4f7fc",
  postgres: "#8fd0ff",
  mysql: "#8fd0ff",
  local_postgres: "#8fd0ff",
};
const SvcIcon = ({ id, name, small }: { id: string; name: string; small?: boolean }) => {
  const sz = small ? 15 : 18;
  return (
    <span className={cls("cam-svc", small && "small")} style={{ ["--svc" as string]: SVC_TINT[id] ?? "#c6cfdf" }} aria-hidden>
      {id === "local_postgres" || id === "postgres" ? (
        <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <ellipse cx="12" cy="6" rx="7" ry="3" />
          <path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />
        </svg>
      ) : (
        name.replace(/[^A-Za-z0-9]/g, "").slice(0, 1).toUpperCase() || "·"
      )}
    </span>
  );
};

/** PLA-133: the variable that holds the GitHub key (settings.github.token_env), moved here from Ajustes › Avanzado.
 * Staged like every other change; empty removes it. A value that is not a variable's name is never staged. */
const KeyEnv = ({ r, cambios, onHide }: { r: CaminoRead; cambios: Cambios; onHide: () => void }) => {
  const w = caminoWords();
  const staged = cambios.staged("github_key_env") as { name: string | null } | undefined;
  const value = staged ? staged.name : (r.settings.github_token_env ?? null);
  const [bad, setBad] = useState(false);
  const read = r.settings.github_token_env ?? null;
  // PLA-I91-3: the card shows this field after «Usar una variable»; it is open from the start when a variable is set or staged.
  const cw = conexionesWords();
  return (
    <div className="cam-field" data-llave-variable>
      <label className="cam-lab" htmlFor="cam-kenv">
        {w.conn.keyEnv}
      </label>
      <input
        id="cam-kenv"
        autoFocus={!value}
        key={`kenv-${cambios.epoch}`}
        className="cor-input cor-mono"
        defaultValue={value ?? ""}
        placeholder="GITHUB_TOKEN"
        onBlur={(e) => {
          const next = e.target.value.trim() || null;
          if (next && !/^[A-Z][A-Z0-9_]{0,63}$/.test(next)) return setBad(true);
          setBad(false);
          if (next === read) return cambios.drop("github_key_env");
          cambios.stage({ key: "github_key_env", change: { kind: "github_key_env", label: w.conn.keyEnvLabel, name: next }, dest: "plania", from: read ?? w.conn.keyEnvNone, to: next ?? w.conn.keyEnvNone });
        }}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={bad || undefined}
        data-campo="llave-variable-github"
      />
      <span className={cls("cam-hint", bad && "bad-t")} role={bad ? "alert" : undefined}>
        {bad ? w.conn.keyEnvBad : w.conn.keyEnvHint}
      </span>
      {!value && (
        <span className="cam-acts">
          <Btn kind="link" small onClick={onHide} aria-expanded data-control="usar-variable">
            {cw.hideVar}
          </Btn>
        </span>
      )}
    </div>
  );
};

// PLA-I89-1: a Neon key that opens several organizations: the owner picks one by name; the key stays in the field and
// is sent again with the pick. Nothing is saved until then.
const OrgPick = ({ orgs, picked, onPick, busy, onSave }: { orgs: NeonOrgOption[]; picked: string | null; onPick: (id: string) => void; busy: boolean; onSave: () => void }) => {
  const w = caminoWords();
  return (
    <div className="cam-box info cam-orgs" data-elegir-organizacion>
      <p id="cam-orgs-q">{w.conn.orgPick}</p>
      <div role="radiogroup" aria-labelledby="cam-orgs-q" className="cam-orgs-list">
        {orgs.map((o) => (
          <label key={o.id} className="cam-orgs-opt">
            <input type="radio" name="cam-neon-org" checked={picked === o.id} onChange={() => onPick(o.id)} data-control={`organizacion-${o.id}`} />
            <span>{o.name}</span>
          </label>
        ))}
      </div>
      <div className="cam-acts">
        <Btn kind="primary" small type="button" disabled={!picked || busy} onClick={onSave} data-control="guardar-con-organizacion">
          {busy ? w.conn.saving : w.conn.orgSave}
        </Btn>
      </div>
    </div>
  );
};

const CardView = ({ r, c, now, cambios }: { r: CaminoRead; c: Card; now: Date; cambios?: Cambios }) => {
  const w = caminoWords();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [tested, setTested] = useState<{ ok: boolean; text: string; detail?: string } | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: caminoKey(r.slug) });
  // PLA-I89-1: the Neon organization picked by name when the key opens several.
  const [org, setOrg] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (pick?: string) => api.caminoSaveKey(r.slug, c.id, value, pick ?? null),
    onSuccess: () => {
      setOpen(false);
      setValue("");
      setOrg(null);
      setTested(null);
      refresh();
    },
  });
  const orgs = save.isError ? orgChoice(save.error) : [];
  const test = useMutation({
    mutationFn: () => api.caminoTestKey(r.slug, c.id),
    onSuccess: (t) => {
      const notOk = t.reason === "org_missing" ? w.conn.orgMissing.replace(/ No se guardó\.| Not saved\./, "") : t.reason === "org_choice" ? w.conn.orgChoose : t.cause ? refusalLine(serviceName(c.id), t.cause) : w.conn.rejected(t.status).replace(/ No se guardó\.| Not saved\./, "");
      setTested({ ok: t.ok, text: t.ok ? `✓ ${w.conn.works}${t.account ? ` · ${t.account}` : ""}` : notOk, detail: t.ok ? undefined : t.message });
      refresh();
    },
    onError: (e) => setTested({ ok: false, text: keyError(e, serviceName(c.id)), detail: keyDetail(e) }),
  });
  const remove = useMutation({
    mutationFn: () => api.caminoRemoveKey(r.slug, c.id),
    onSuccess: () => {
      setConfirm(false);
      setTested(null);
      refresh();
    },
  });
  // PLA-I70-9: «Quitar» asks first, inside the card, naming what uses the key.
  const [confirm, setConfirm] = useState(false);
  const meta = r.config.connections[c.id] ?? null;
  const g = r.discovery?.github.ok ? r.discovery.github : null;
  const info = catalog().find((s) => s.id === c.id);
  const name = serviceName(c.id);
  const ghOn = githubConnected(r);
  const refused = c.id === "github" ? githubRefused(r) : !!meta?.test && !meta.test.ok;
  const on = c.saved || (c.id === "github" && ghOn) || (c.id === "github_releases" && ghOn) || c.via === "detected" || c.via === "mac" || (c.id === "github" && refused);
  const ghSrc = r.discovery && !r.discovery.github.ok ? r.discovery.github.source : null;
  const how = c.id === "github" && refused
    ? w.conn.ghRefused(meta ? (meta.store === "keychain" ? w.conn.keychain(meta.last4) : w.conn.file(meta.last4)) : (ghSrc ? w.conn.ghEnv(ghSrc) : w.conn.notConnected))
    : c.id === "github_releases"
    ? w.conn.releasesHow
    : meta
    ? meta.store === "keychain"
      ? w.conn.keychain(meta.last4)
      : w.conn.file(meta.last4)
    : c.via === "session"
      ? w.conn.ghSession
      : c.via === "file"
        ? w.conn.ghFile
        : c.via === "env" && g
          ? w.conn.ghEnv(g.token.source)
          : c.via === "detected"
            ? w.conn.detectedHow
            : c.via === "mac"
              ? w.conn.macHow
              : null;
  const cw = conexionesWords();
  // PLA-I91-3: «Usar una variable» opens the key variable field; open from the start when one is set or staged.
  const [varOpen, setVarOpen] = useState(() => !!((cambios?.staged("github_key_env") as { name: string | null } | undefined)?.name ?? r.settings.github_token_env));
  const scopes = c.id === "github" ? (g?.token.scopes ?? meta?.test?.scopes ?? null) : null;
  // PLA-I91-3: a key with «repo» can touch every repository of the account (the gh session's, or a classic token's).
  const allRepos = !!scopes?.includes("repo");
  const can = c.id === "github" ? (scopes ? (scopes.includes("repo") ? w.conn.allRepos(scopes.join(", ")) : scopes.join(", ") || w.conn.onlyProject) : w.conn.onlyProject) : c.id === "local_postgres" ? w.conn.localDbs(r.discovery?.mac.postgres?.databases.length ?? 0) : w.conn.onlyProject;
  // PLA-I70-34: «Puede» says what the key can do; the account it belongs to is its own line, and a service with no key has no «Puede».
  const account = c.id === "github" ? null : (meta?.test?.account ?? null);
  const hasKey = c.via === "key" || c.id === "github" || c.id === "local_postgres";
  const exp = meta?.expires_at ?? (c.id === "github" ? (g?.token.expires_at ?? null) : null);
  const lastUse = meta?.last_used_at ?? (c.id === "github" && g ? r.checked_at : null);
  const works = c.id === "github" ? w.conn.ghWorks : on ? (info?.does ?? []) : [];
  const more = c.id === "github" ? (g ? [g.repo.admin ? null : w.conn.ghNeedsAdmin].filter((x): x is string => !!x) : []) : !on && info?.badge === "native" ? [w.conn.providerMore] : [];
  const keyable = c.id === "github" || !!info?.keyed;
  const busy = save.isPending || test.isPending || remove.isPending;
  const days = exp ? Math.ceil((new Date(exp).getTime() - now.getTime()) / 86_400_000) : null;
  // PLA-I70-8: the chip says what the last test and the expiry say, not only that a key exists.
  const chip: { k: "ok" | "warn" | "bad"; t: string } = refused ? { k: "bad", t: w.conn.rejectedChip } : days != null && days <= 0 ? { k: "bad", t: w.conn.expiredChip } : days != null && days <= 14 ? { k: "warn", t: w.conn.expiresIn(days) } : on ? { k: "ok", t: w.conn.connected } : { k: "warn", t: w.conn.notConnected };
  const usedBy = [
    ...(c.id === "github" ? [w.conn.usedGithub] : []),
    ...r.config.envs.filter((e) => e.server.provider === c.id || e.database?.provider === c.id).map((e) => e.name),
  ];
  const keyField = open && (
    <form
      className="cam-keyform"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) save.mutate(undefined);
      }}
    >
      <div className="cam-field">
        <label className="cam-lab" htmlFor={`cam-key-${c.id}`}>
          {info?.token ?? w.conn.paste}
        </label>
        <input id={`cam-key-${c.id}`} className="cor-input cor-mono" type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={w.conn.paste} autoComplete="off" spellCheck={false} aria-invalid={(save.isError && orgs.length === 0) || undefined} data-campo={`llave-${c.id}`} />
        {orgs.length === 0 && <p className="cam-hint">{w.conn.keyNote}</p>}
      </div>
      {orgs.length > 0 ? (
        <OrgPick orgs={orgs} picked={org} onPick={setOrg} busy={save.isPending} onSave={() => org && save.mutate(org)} />
      ) : (
        <>
          {save.isError && (
            <div className="bad-t" role="alert" data-llave-error>
              {keyError(save.error, serviceName(c.id))}
              {keyDetail(save.error) && (
                <details className="cam-why">
                  <summary>{w.conn.detail}</summary>
                  {keyDetail(save.error)}
                </details>
              )}
            </div>
          )}
          <div className="cam-acts">
            <Btn kind="primary" small type="submit" disabled={!value.trim() || save.isPending} data-control={`guardar-llave-${c.id}`}>
              {save.isPending ? w.conn.saving : w.conn.save}
            </Btn>
          </div>
        </>
      )}
    </form>
  );
  return (
    <section className="cam-card cam-conn" data-conn={c.id} data-conectado={on ? "si" : "no"} aria-label={name}>
      {/* PLA-I91-3: the service's tile, its name and one line with the mode (and «De pago»), instead of coloured badges. */}
      <div className="cam-conn-h">
        <SvcIcon id={c.id} name={name} />
        <span className="cam-conn-n">
          <b>{name}</b>
          <small>
            {cw.mode[c.badge]}
            {info?.paid ? " · " + cw.paid : ""}
          </small>
        </span>
        <span className={cls("cam-chip", chip.k)} data-chip={chip.k}>{chip.t}</span>
      </div>
      {on && (
        <dl className="cam-kv">
          <dt>{w.conn.how}</dt>
          <dd>{how}</dd>
          {hasKey && (
            <>
              <dt>{scopes?.length ? cw.scopes : w.conn.can}</dt>
              {/* PLA-I91-3: the key's scopes; what they allow is the notice below. */}
              {scopes?.length ? (
                <dd className="cam-chips" data-permisos={scopes.join(",")}>
                  {scopes.join(", ")}
                </dd>
              ) : (
                <dd>{can}</dd>
              )}
            </>
          )}
          {account && (
            <>
              <dt>{w.conn.account}</dt>
              <dd>{account}</dd>
            </>
          )}
          {meta?.org && (
            <>
              <dt>{w.conn.org}</dt>
              <dd data-organizacion={meta.org.id}>{meta.org.name}</dd>
            </>
          )}
          {keyable && (
            <>
              <dt>{w.conn.expires}</dt>
              <dd>{exp ? new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric" }).format(new Date(exp)) : w.conn.neverExpires}</dd>
              <dt>{w.conn.lastUse}</dt>
              <dd>{agoText(lastUse, now) ?? "—"}</dd>
            </>
          )}
        </dl>
      )}
      {(works.length > 0 || more.length > 0) && (
        <ul className="cam-verbs">
          {works.map((t) => (
            <li key={t}>
              <span className="ok-t" aria-hidden>✓</span>
              {t}
            </li>
          ))}
          {more.map((t) => (
            <li key={t}>
              <span className="warn-t" aria-hidden>◐</span>
              {t}
            </li>
          ))}
        </ul>
      )}
      {allRepos && (
        <div className="ad-notice cam-conn-warn" role="note" data-todos-los-repos>
          <span>{cw.allRepos}</span>
        </div>
      )}
      {tested && (
        <div className={tested.ok ? "ok-t cam-tested" : "bad-t cam-tested"} role={tested.ok ? "status" : "alert"} data-prueba={tested.ok ? "ok" : "falla"}>
          {tested.text}
          {tested.detail && (
            <details className="cam-why">
              <summary>{w.conn.detail}</summary>
              {tested.detail}
            </details>
          )}
        </div>
      )}
      {keyable && (
        <div className="cam-acts">
          {c.saved ? (
            <>
              <Btn kind="secondary" small disabled={busy} onClick={() => test.mutate()} data-control={`probar-${c.id}`}>
                {test.isPending ? w.conn.testing : w.conn.test}
              </Btn>
              <Btn kind={refused || chip.k === "bad" ? "primary" : "secondary"} small disabled={busy} onClick={() => setOpen((x) => !x)} aria-expanded={open} data-control={`cambiar-${c.id}`}>
                {w.conn.change}
              </Btn>
              <Btn kind="quiet" small disabled={busy} onClick={() => setConfirm(true)} aria-expanded={confirm} data-control={`quitar-${c.id}`}>
                {w.conn.remove}
              </Btn>
            </>
          ) : (
            <Btn kind={refused ? "primary" : "secondary"} small disabled={busy} onClick={() => setOpen((x) => !x)} aria-expanded={open} data-control={on ? `cambiar-${c.id}` : `conectar-${c.id}`}>
              {on ? w.conn.change : w.conn.connect}
            </Btn>
          )}
          {c.id === "github" && cambios && !varOpen && (
            <Btn kind="link" small onClick={() => setVarOpen(true)} aria-expanded={false} data-control="usar-variable">
              {cw.useVar}
            </Btn>
          )}
        </div>
      )}
      {keyField}
      {confirm && (
        <div className="cam-box bad cam-confirm" role="alertdialog" aria-label={w.conn.remove} data-quitar-confirmar>
          <p>{usedBy.length ? w.conn.removeAsk(usedBy.join(", ")) : w.conn.removeNone}</p>
          <div className="cam-acts">
            <Btn kind="danger" small disabled={remove.isPending} onClick={() => remove.mutate()} data-control={`confirmar-quitar-${c.id}`}>
              {w.conn.removeYes}
            </Btn>
            <Btn kind="secondary" small onClick={() => setConfirm(false)} autoFocus>
              {w.conn.cancel}
            </Btn>
          </div>
        </div>
      )}
      {c.id === "github" && cambios && varOpen && <KeyEnv r={r} cambios={cambios} onHide={() => setVarOpen(false)} />}
      {info?.paid && <p className="cam-hint bad-t">{info.paid}</p>}
    </section>
  );
};

const Conexiones = ({ r, now, cambios }: { r: CaminoRead; now: Date; cambios: Cambios }) => {
  const w = caminoWords();
  const list = cards(r);
  const cat = catalog();
  const [adding, setAdding] = useState<string | null>(null);
  const cw = conexionesWords();
  const extra = adding && !list.some((c) => c.id === adding) ? [{ id: adding as Card["id"], badge: "native" as const, saved: false, via: null }] : [];
  return (
    <Ed id="conn" title={w.sections.conn} lead={r.plania.keys_store === "file" ? w.conn.leadFile : w.conn.lead}>
      <div className="cam-cards">
        {[...list, ...extra].map((c) => (
          <CardView key={c.id} r={r} c={c} now={now} cambios={cambios} />
        ))}
      </div>
      <Blk cap={w.conn.addTitle} hint={cw.addHint}>
        {/* PLA-I91-3: the catalog as tiles: initial or icon, name, one line with the mode, «De pago» only when it costs. */}
        {(["server", "db"] as const).map((kind) => (
          <div key={kind} className="cam-field">
            <span className="cam-lab">{kind === "server" ? cw.servers : cw.dbs}</span>
            <div className="cam-tiles">
              {cat
                .filter((s) => s.kind === kind)
                .map((s) => {
                  const added = list.some((c) => c.id === s.id);
                  // Despliegue redesign: a tile is its name, its mode and «+» or ✓, no picture.
                  const body = (
                    <>
                      <span className="cam-tile-t">
                        <b>{s.name}</b>
                        <small>
                          {cw.mode[s.badge]}
                          {s.paid && <span className="warn-t"> · {cw.paid}</span>}
                        </small>
                      </span>
                    </>
                  );
                  return s.keyed && !added ? (
                    <button key={s.id} type="button" className="cam-tile" onClick={() => setAdding(s.id)} aria-pressed={adding === s.id} aria-label={cw.add(s.name)} data-catalogo={s.id}>
                      {body}
                      <span className="cam-tile-plus" aria-hidden>+</span>
                    </button>
                  ) : (
                    <div key={s.id} className={cls("cam-tile", "still", added && "on")} data-catalogo={s.id}>
                      {body}
                      {added && (
                        <span className="cam-tile-plus ok-t" title={cw.added}>
                          <span aria-hidden>✓</span>
                          <span className="sr-only">{cw.added}</span>
                        </span>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        ))}
        <p className="cam-hint">{w.conn.manualNote}</p>
      </Blk>
    </Ed>
  );
};

// ---- Propuestas
const Propuestas = ({ r, links }: { r: CaminoRead; links: CaminoLinks }) => {
  const w = caminoWords();
  const groups = proposalGroups(r);
  return (
    <Ed id="propuestas" title={w.sections.propuestas} lead={w.prop.lead}>
      {/* PLA-I91-5: an empty section says what will appear in it. */}
      {groups.length === 0 && (
        <div className="cam-empty" data-vacio="propuestas">
          <b>{w.prop.none}</b>
          <span>{w.prop.noneSay}</span>
        </div>
      )}
      {groups.map((g) => (
        <Blk key={g.base ?? "-"} cap={g.base ? w.prop.into(g.base) : w.prop.noBase} hint={`${g.items.length}`} data-propuestas-hacia={g.base ?? ""}>
          <ul className="cam-list">
            {g.items.map((x) => (
              <li key={x.number} className="cam-pr" data-pr={x.number}>
                <Link to={links.prHref(x.number)} className="cam-pr-a">
                  <span className="cor-key">#{x.number}</span>
                  <span className="cor-ellipsis">{x.title}</span>
                </Link>
                {/* Despliegue redesign (DesPropuestas): open is blue, merged violet, closed grey; the checks and the branch keep
                    their own columns. */}
                <span className={cls("cam-chip", x.state === "open" ? "live" : x.merged_at ? "violet" : "dim")}>{x.state === "open" ? w.prop.open : x.merged_at ? w.prop.merged : w.prop.closed}</span>
                <span className={cls("cam-pr-ci", x.ci_state === "failure" ? "bad-t" : x.ci_state === "success" ? "ok-t" : "")}>{x.ci_state ? (w.prop.ci[x.ci_state] ?? x.ci_state) : ""}</span>
                {x.head_branch && <code className="cam-pr-br">{x.head_branch}</code>}
              </li>
            ))}
          </ul>
        </Blk>
      ))}
    </Ed>
  );
};

// ---- Historial
const Historial = ({ r, cambios }: { r: CaminoRead; cambios?: Cambios }) => {
  const w = caminoWords();
  const fmt = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <Ed id="hist" title={w.sections.hist} lead={w.hist.lead}>
      {r.history.length === 0 ? (
        <div className="cam-empty" data-vacio="historial">
          <b>{w.hist.none}</b>
          <span>{w.hist.noneSay}</span>
        </div>
      ) : (
        <div className="cam-tw" tabIndex={0} role="region" aria-label={w.hist.table}>
          <table className="cam-tbl" data-historial={r.history.length}>
            <thead>
              <tr>
                <th scope="col">{w.hist.when}</th>
                <th scope="col">{w.hist.who}</th>
                <th scope="col">{w.hist.what}</th>
                <th scope="col">{w.hist.where}</th>
                <th scope="col">{w.hist.undo}</th>
              </tr>
            </thead>
            <tbody>
              {r.history.map((h, i) => (
                <tr key={`${h.at}-${i}`}>
                  <th scope="row">{fmt.format(new Date(h.at))}</th>
                  <td>{h.who === "owner" ? w.hist.whoOwner : h.who === "outside" ? w.hist.whoOutside : h.who}</td>
                  <td>{h.label}</td>
                  <td>{w.hist.dest[h.dest] ?? h.dest}</td>
                  <td>
                    {h.undo ?? "—"}
                    {/* PLA-I78-5: a setting one button can put back (only the newest change of that setting). */}
                    {h.revert && cambios && r.history.findIndex((x) => x.revert?.setting === h.revert!.setting) === i && (
                      <>
                        {" "}
                        {cambios.staged(`sec:${h.revert.setting}`) ? (
                          <span className="cam-chip warn">{w.hist.undoStaged}</span>
                        ) : (
                          <Btn kind="secondary" small onClick={() => cambios.stage({ key: `sec:${h.revert!.setting}`, change: h.revert!, dest: "github", from: h.label, to: h.revert!.label })} data-control={`deshacer-${h.revert.setting}`}>
                            {w.hist.undoBtn}
                          </Btn>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Ed>
  );
};

const Pronto = ({ s }: { s: Section }) => (
  <Ed id={s.id} title={s.name} lead={s.sub}>
    <p className="cam-hint">{caminoWords().soon}</p>
  </Ed>
);

// ---- the door
export const Camino = ({ p, sec, hrefOf, prHref, ajustesHref }: { p: Pick<OrgProject, "slug" | "title">; sec: string } & CaminoLinks) => {
  const w = caminoWords();
  const q = useCamino(p.slug);
  const client = useQueryClient();
  const recheck = useMutation({ mutationFn: () => api.caminoRecheck(p.slug), onSuccess: (d) => client.setQueryData(caminoKey(p.slug), d) });
  const links: CaminoLinks = { hrefOf, prHref, ajustesHref };
  const cambios = useCambios(p.slug);
  const navigate = useNavigate();
  // On the phone the stops are a row that slides: bring the open stop into view (a no-op on the desktop rail).
  useEffect(() => {
    document.querySelector(".cam-route [aria-current=page]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [sec, q.data]);
  // The door keeps the new look while it reads and when the read fails: both carry the page marker.
  if (q.isError && !q.data)
    return (
      <div className="cor-camino ad-page">
        <ReadError what={w.readError} onRetry={() => void q.refetch()} />
      </div>
    );
  const read = q.data;
  // PLA-I68-6: environments staged in the change set already show in the strip and the sections.
  const stagedEnvs = (cambios.staged("envs") as { patch: { envs: CaminoRead["config"]["envs"] } } | undefined)?.patch.envs;
  // The editors and the review compare with what was read; the menu, the strip and the findings show what is staged.
  const r = read && stagedEnvs ? { ...read, config: { ...read.config, envs: stagedEnvs } } : read;
  if (!r)
    return (
      <div className="cor-camino ad-page">
        <div className="cor-skel" style={{ height: 420 }} role="status" aria-busy="true" aria-label={w.reading} />
      </div>
    );
  const now = new Date();
  const F = findings(r, now);
  const S = sections(r, F);
  const ready = readyLine(F);
  // PLA-I70-41: before the first GitHub read lands there is no verdict to give.
  if (!r.discovery) Object.assign(ready, { dot: "off", text: w.checking, more: null });
  const all = [...S.main, ...S.envs, S.hist];
  const adding = sec === ADD_ENV;
  const current = all.find((s) => s.id === sec) ?? S.main[0]!;
  const checking = recheck.isPending || r.checking;
  const ago = agoText(r.checked_at, now);
  const onRecheck = () => recheck.mutate();
  const body = (() => {
    // Despliegue redesign: «+ Agregar entorno» is a stop of its own; cancelling goes back to Todo el camino.
    if (adding)
      return (
        <div className="ad-add-env" data-camino-sec={ADD_ENV}>
          <AgregarEntorno r={read!} cambios={cambios} onAdded={(id) => void navigate(hrefOf(`env:${id}`))} onCancel={() => void navigate(hrefOf("resumen"))} />
        </div>
      );
    switch (current.id) {
      case "resumen":
        return <Resumen r={r} F={F} links={links} onRecheck={onRecheck} busy={checking} cambios={cambios} />;
      case "conn":
        return <Conexiones r={r} now={now} cambios={cambios} />;
      case "propuestas":
        return <Propuestas r={r} links={links} />;
      case "hist":
        return <Historial r={r} cambios={cambios} />;
      case "codigo":
        return <Codigo r={read!} cambios={cambios} />;
      case "commits":
        return <Commits r={read!} cambios={cambios} />;
      case "ci":
        return <Pruebas r={read!} cambios={cambios} />;
      default:
        return current.id.startsWith("env:") ? <Entorno key={current.id} r={read!} cambios={cambios} id={current.id.slice(4)} links={links} /> : <Pronto s={current} />;
    }
  })();
  // PLA-I91-1: the menu is the path itself, a stop per section on one line, coloured by its state, with its count.
  // Despliegue redesign (DesComprobando): before the first read every stop is grey and says nothing more.
  const unread = !r.discovery;
  const navRow = (s: Section) => {
    const dot = unread ? "off" : s.dot;
    const here = !adding && s.id === current.id;
    return (
      <Link key={s.id} to={hrefOf(s.id)} className={cls("cam-stop", dot)} aria-current={here ? "page" : undefined} data-sec={s.id}>
        <i className="cam-stop-o" aria-hidden />
        <span className="cam-stop-t">
          <b>{s.name}</b>
          {!unread && <small>{s.sub}</small>}
        </span>
        {!unread && s.n > 0 && (
          <span className={cls("cam-stop-n", s.dot)}>
            <span aria-hidden>{s.n}</span>
            <span className="sr-only">{w.ready.more(s.n)}</span>
          </span>
        )}
      </Link>
    );
  };
  return (
    <div className="cor-camino ad-page" data-camino-de={r.slug}>
      <div className="cam-cfg">
        <div className="cam-rail">
          {/* PLA-I91-1: the status leads the menu; «Volver a comprobar» shows its progress. */}
          <div className={cls("cam-status", ready.dot)} data-ready={ready.dot}>
            <div className="cam-status-h">
              <i className={cls("cam-status-o", ready.dot, ready.dot === "bad" && "pulse")} aria-hidden />
              <b>{ready.text}</b>
            </div>
            {/* PLA-I91-1: one reason line: why Taller cannot start, else how many to resolve (the first stop repeats the count). */}
            {F.some((f) => f.id === "start-missing") ? <span className="cam-status-m bad-t">{w.ready.taller}</span> : ready.more && <span className="cam-status-m">{ready.more}</span>}
            <div className="cam-checked" role="status">
              {checking && <i className="cam-spin" aria-hidden />}
              <span>{checking ? w.checking : ago ? w.checkedAgo(ago) : w.neverChecked}</span>
              <Btn kind="link" small disabled={checking} onClick={onRecheck} data-control="camino-recheck">
                {w.recheck}
              </Btn>
            </div>
          </div>
          <nav className="cam-route" aria-label={w.title(r.title)}>
            {navRow(S.main[0]!)}
            <div className="cam-route-gap" aria-hidden />
            {S.main.slice(1).map(navRow)}
            {S.envs.map(navRow)}
            {/* Despliegue redesign: «+ Agregar entorno» is a stop; its form opens in the pane. */}
            <Link to={hrefOf(ADD_ENV)} className="cam-stop cam-add-env" aria-current={adding ? "page" : undefined} data-sec={ADD_ENV} data-control="agregar-entorno">
              <i className="cam-stop-o add" aria-hidden />
              <span className="cam-stop-t">
                <b>{w.addEnv}</b>
              </span>
            </Link>
            <div className="cam-route-gap" aria-hidden />
            {navRow(S.hist)}
          </nav>
        </div>
        <div className="cam-main">
          {body}
          {/* Despliegue redesign: the bar of unapplied changes sits under the open stop and stays at the bottom. */}
          <CambiosBar r={read!} cambios={cambios} />
        </div>
      </div>
    </div>
  );
};
