// PLA-I62-8: the sheets (board A5). Each opens alone over the dimmed screen and says what happens before the click:
//   Agregar un proyecto  where its code is (Local, Nube, SSH, Sin código), name and goal; its key, its PO and that it
//                  starts paused (POST /company/projects); its ready state
//                   (NEWPROJ-4: the readiness list, and «listo» only when nothing stops a run). F2: with a repository
//                   given, whether gh can write to GitHub, and the fix.
//   Pausar          what closes (the runs live now), what does not start, what stays; Pausar <proyecto>.
//   Reanudar        a paused project, or the company stopped (that one is resumed from Plomería). NEWPROJ-4: a project
//                   with no steps is started, not resumed, and the sheet names what will make the first run fail.
//                   F6: with both paused, its one button resumes the project and the company.
//   Publicar        what goes out (the release's steps and its reel), what blocks it (open checks, a step of yours
//                   first) and the ship call's progress, result and refusal words (POST …/release/ship).
//   Meta            the goal and its date (the goal routes /ceo's dialog uses).
// Esc and Cancelar close; focus starts inside and returns where it was.
import { publishWait } from "@/lib/publicar-espera";
import { deployAfterLine, deploySentence, elapsedClock, migrationLine, noDeploy, prodFixLink, prodWaits, productionHas, publicarWords, publishRows } from "@/lib/publicar";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { refreshAfter } from "@/lib/refresco";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, api, type Decision, type OrgProject } from "@/lib/api";
import { linkTo, seatName } from "@/lib/corriente";
import { META_MAX, NOMBRE_MAX, agregarError, agregarWords, codigoOpciones, fondoMouseDown, nuevoProyectoSinTexto } from "@/lib/nuevo-proyecto";
import { creadoTitulo, listoAviso, reanudarAlReanudar, reanudarFalla } from "@/lib/listo";
import { ListoLista, ListoSecciones } from "@/components/listo";
import { useAgregarProyecto } from "@/components/agregar/use-agregar-proyecto";
import type { GoalWrite } from "@/components/goals/model";
import { words } from "@/lib/i18n";
import { HOJAS_WORDS } from "@/lib/hojas-words";
import { explainSql, migracionWords } from "@/lib/migracion-words";
import { pausaDe, pausasWords } from "@/lib/pausas";
import { githubAvisoWords } from "@/lib/github-aviso";
import { SHELL } from "@/lib/shell-words";
import { Btn, Key, Label } from "./parts";
import { publicarHojaWords } from "@/lib/publicar-hoja";
import { PublicarCamino, PublicarCuerpo, PublicarSalio } from "./publicar-hoja";
import { Aviso, CopyRow, Filas, HIcon, Ok, Tick } from "./hojas-parts";

// NEWPROJ-6: the readiness list's way to the project's Ajustes door (opening it closes the sheet).
const AjustesLink = ({ slug }: { slug: string }) => (
  <Link className="cor-btn secondary cor-listo-ajustes" to={linkTo({ slug, tab: "ajustes" })} data-control="ir-ajustes">
    {words(HOJAS_WORDS).openSettings}
  </Link>
);

// NEWPROJ-7: borrar is Borrar proyecto (hoja-borrar.tsx).
export type HojaKind = "nuevo" | "pausar" | "reanudar" | "publicar" | "meta" | "borrar";

// NEWPROJ-8: closeOnBack false keeps the sheet open on a mouse-down on the dimmed background (Esc still closes).
// PLA-I3-7: bottom draws it from the foot of a phone, above the app's tab bar (an initiative's steps, tramos.tsx); its
// label may carry a key.
// Night look (canvas boards Hoja*, MovilHoja; hojas-night.css): the floating glass sheet, a small label on top (tone:
// amber for pausing and resuming, red for deleting), the close cross, one white button; from the foot on a phone. mid is
// 560 px (Agregar un proyecto), wide 680; top is how far down the sheet starts on a desktop.
// xl is Publicar's big sheet (1200 px, publicar-hoja.tsx).
export const Hoja = ({ label, title, onClose, children, wide, mid, xl, bottom, tone, top, closeOnBack = true }: { label: ReactNode; title: string; onClose: () => void; children: ReactNode; wide?: boolean; mid?: boolean; xl?: boolean; bottom?: boolean; tone?: "amber" | "red"; top?: number; closeOnBack?: boolean }) => {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("input, textarea, button:not([data-x])")?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A photo opened large over the sheet (Publicar) takes Esc and Tab first: Esc closes the photo, not the sheet.
      if (document.querySelector("[data-lightbox]")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
      if (e.key === "Tab" && box.current) {
        const f = [...box.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input, textarea, select")];
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) (e.preventDefault(), f.at(-1)!.focus());
        else if (!e.shiftKey && document.activeElement === f.at(-1)) (e.preventDefault(), f[0]!.focus());
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (back?.isConnected) back.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="cor-hoja-back" onMouseDown={fondoMouseDown(closeOnBack, onClose)} style={top !== undefined ? ({ "--hn-top": `${top}px` } as CSSProperties) : undefined}>
      <div ref={box} className={`cor-hoja hn ${xl ? "xl" : wide ? "wide" : mid ? "mid" : bottom ? "abajo" : ""}`} role="dialog" aria-modal="true" aria-labelledby="hoja-t">
        <span className="hn-grab" aria-hidden />
        <div className="hn-head">
          <div className="hn-titles">
            <Label className={`hn-label${tone ? ` ${tone}` : ""}`}>{label}</Label>
            <h2 id="hoja-t" className="cor-h2 hn-title">
              {title}
            </h2>
          </div>
          <button type="button" className="hn-x" data-x aria-label={words(HOJAS_WORDS).close} onClick={onClose}>
            <HIcon name="x" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

const Rows = Filas;

export const NuevoProyecto = ({ onClose, onOpen }: { onClose: () => void; onOpen: (slug: string) => void }) => {
  const w = words(HOJAS_WORDS);
  const ag = agregarWords();
  // The form's state and calls are shared with step 2 of the first-delivery wizard (components/agregar).
  const { name, setName, setNameTouched, goal, setGoal, codigo, elegir, carpeta, setCarpeta, repo, setRepo, ssh, setSsh, sinVentana, code, pideMeta, follow, usaGithub, github, aviso, ventana, make, err, sinRama, send, busy } =
    useAgregarProyecto();
  // NEWPROJ-4: what the new project still lacks. Until it answers, the title says only that it was created.
  const listo = useQuery({ queryKey: ["readiness", make.data?.slug], queryFn: () => api.readiness(make.data!.slug), enabled: !!make.data });
  if (make.data) {
    const aviso = listo.data ? listoAviso(listo.data) : null;
    const resumen = (
      <>
        <div className="hn-inset hn-mini">
          <div>
            <span className="hn-cap">{w.key}</span>
            <Key>{make.data.key_prefix}</Key>
          </div>
          <div>
            <span className="hn-cap">{w.po}</span>
            <span>{make.data.po}</span>
          </div>
          <div>
            <span className="hn-cap">{w.paused}</span>
            <span>{w.pausedRow}</span>
          </div>
        </div>
        {goal.trim() ? <p className="hn-txt">{w.quoted(goal.trim())}</p> : null}
        {aviso && (
          <Aviso tone="amber" data-listo-aviso="">
            {aviso}
          </Aviso>
        )}
      </>
    );
    return (
      <Hoja label={w.newProject} title={creadoTitulo(name.trim(), listo.data ?? null)} onClose={onClose} mid>
        {/* The added project in three sections (Resumen, Falta, Listo), so the sheet stays short. */}
        {listo.data ? (
          <ListoSecciones r={listo.data} resumen={resumen} ajustes={<AjustesLink slug={make.data.slug} />} />
        ) : (
          <>
            {resumen}
            {listo.isError ? <p className="hn-note">{w.readinessFailed}</p> : <div className="cor-skel hn-skel" style={{ height: 80 }} aria-busy="true" />}
          </>
        )}
        <div className="cor-acts">
          <Btn kind="primary" onClick={() => onOpen(make.data!.slug)} data-control="abrir-proyecto">
            {w.openProject}
          </Btn>
          <Btn kind="quiet" onClick={onClose}>
            {w.close}
          </Btn>
        </div>
      </Hoja>
    );
  }
  const gw = githubAvisoWords();
  return (
    <Hoja label={w.newProject} title={w.whatBuild} onClose={onClose} mid top={60} closeOnBack={nuevoProyectoSinTexto([name, goal, carpeta, repo, ssh])}>
      <form
        className="cor-hoja-form cor-hoja-nuevo"
        onSubmit={(e) => {
          e.preventDefault();
          send(sinRama);
        }}
      >
        <fieldset className="cor-hoja-codigo" data-codigo={codigo ?? "none"}>
          <legend className="hn-cap">{w.whereCode}</legend>
          <div className="hn-where" role="radiogroup" aria-label={w.whereCodeLabel}>
            {codigoOpciones().map((o) => (
              <button key={o.key} type="button" role="radio" aria-checked={codigo === o.key} onClick={() => elegir(o.key)} data-codigo-opcion={o.key}>
                {o.label}
              </button>
            ))}
          </div>
          {codigo && <p className="hn-note">{codigoOpciones().find((o) => o.key === codigo)!.hint}</p>}
        </fieldset>
        {codigo === "carpeta" && (
          <div className="hn-field">
            <label className="hn-fl" htmlFor="hn-carpeta">
              {w.folder}
            </label>
            <span className="cor-hoja-carpeta">
              <input
                id="hn-carpeta"
                className="cor-input cor-mono"
                value={carpeta}
                onChange={(e) => {
                  setCarpeta(e.target.value);
                  follow("carpeta", e.target.value);
                }}
                placeholder={w.folderPlaceholder}
                autoComplete="off"
                spellCheck={false}
                required
                data-campo="carpeta"
              />
              <Btn disabled={ventana.isPending} onClick={() => ventana.mutate()} data-control="elegir-carpeta">
                {ventana.isPending ? ag.eligiendo : ag.elegir}
              </Btn>
            </span>
            {sinVentana && <span className="hn-note">{ag.sinVentana}</span>}
          </div>
        )}
        {codigo === "github" && (
          <label className="hn-field">
            <span className="hn-fl">{w.githubRepo}</span>
            <input
              className="cor-input cor-mono"
              value={repo}
              onChange={(e) => {
                setRepo(e.target.value);
                follow("github", e.target.value);
              }}
              placeholder={ag.nubePlaceholder}
              autoComplete="off"
              spellCheck={false}
              required
              aria-invalid={repo.trim() && !code ? true : undefined}
              data-campo="repo"
            />
            {repo.trim() && !code && <span className="hn-note bad">{ag.repoMal}</span>}
          </label>
        )}
        {codigo === "ssh" && (
          <label className="hn-field">
            <span className="hn-fl">{ag.sshLabel}</span>
            <input
              className="cor-input cor-mono"
              value={ssh}
              onChange={(e) => {
                setSsh(e.target.value);
                follow("ssh", e.target.value);
              }}
              placeholder={ag.sshPlaceholder}
              autoComplete="off"
              spellCheck={false}
              required
              aria-invalid={ssh.trim() && !code ? true : undefined}
              data-campo="ssh"
            />
            {ssh.trim() && !code && <span className="hn-note bad">{ag.sshMal}</span>}
          </label>
        )}
        {usaGithub && github.isPending && (
          <p className="hn-live" aria-busy="true">
            <span className="hn-dot violet" aria-hidden />
            {gw.revisando}
          </p>
        )}
        {aviso && (
          <div className="hn-stack" data-github-aviso>
            <Aviso tone="amber">
              <b>{gw.titulo}</b> {aviso.por}. {aviso.arregla}
            </Aviso>
            {aviso.comando && <CopyRow command={aviso.comando} copy={w.copy} copied={w.copied} failed={words(SHELL).copyFailed} />}
            <p className="hn-note">{gw.puedes}</p>
          </div>
        )}
        <span className="cor-hoja-two hn-two">
          <label className="hn-field">
            <span className="hn-fl">{w.name}</span>
            <input
              className="cor-input"
              value={name}
              maxLength={NOMBRE_MAX}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              placeholder={w.namePlaceholder}
              required
              data-campo="nombre"
            />
          </label>
          <label className="hn-field">
            <span className="hn-fl">{pideMeta || !codigo ? w.goal : ag.metaOpcional}</span>
            <input className="cor-input" value={goal} maxLength={META_MAX} onChange={(e) => setGoal(e.target.value)} placeholder={w.goalPlaceholder} required={pideMeta} data-campo="meta" />
          </label>
        </span>
        <div className="hn-inset hn-mini">
          {(
            [
              [w.key, w.keyRow],
              [w.po, w.poRow],
              [w.paused, w.pausedRow],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <span className="hn-cap">{k}</span>
              <span>{v}</span>
            </div>
          ))}
        </div>
        {make.isError &&
          (sinRama ? (
            <Aviso tone="amber" alert className="cor-hoja-refusal" data-refusal={err?.code ?? "red"}>
              {err ? agregarError(err.code, err.detail) : agregarError(null)}
            </Aviso>
          ) : (
            <p className="hn-note bad cor-hoja-refusal" role="alert" data-refusal={err?.code ?? "red"}>
              {err ? agregarError(err.code, err.detail) : agregarError(null)}
            </p>
          ))}
        <div className="cor-acts">
          {sinRama ? (
            <Btn kind="primary" type="submit" disabled={make.isPending || !name.trim() || !code} data-control="crear-rama-y-agregar">
              {busy ?? ag.crearRama}
            </Btn>
          ) : (
            <Btn kind="primary" type="submit" disabled={make.isPending || !name.trim() || !code || (pideMeta && !goal.trim())} data-control="crear-proyecto">
              {busy ?? w.create}
            </Btn>
          )}
          <Btn kind="quiet" onClick={onClose}>
            {w.cancel}
          </Btn>
        </div>
      </form>
    </Hoja>
  );
};

export const Pausar = ({ p, onClose, onDone }: { p: OrgProject; onClose: () => void; onDone: () => void }) => {
  const w = words(HOJAS_WORDS);
  const live = p.team.filter((m) => m.state === "running");
  const pause = useMutation({ mutationFn: () => api.setProjectPaused(p.slug, true), onSuccess: () => (toast(w.pausedToast(p.title)), onDone()), onError: () => toast.error(w.pauseFailed) });
  return (
    <Hoja label={w.pause} title={w.pauseQ(p.title)} onClose={onClose} tone="amber">
      <Rows
        rows={[
          [w.closes, live.length ? w.closesLive(live.map((m) => seatName(m.role)).join(", "), live.length) : w.nothingRunning],
          [w.noStart, w.noStartRow(p.title)],
          [w.stays, w.staysRow],
        ]}
      />
      <p className="hn-note">{w.undo}</p>
      <div className="cor-acts">
        <Btn kind="primary" disabled={pause.isPending} onClick={() => pause.mutate()} data-control="pausar-si">
          <HIcon name="pause" size={15} />
          {pause.isPending ? w.pausing : w.pauseIt(p.title)}
        </Btn>
        <Btn kind="quiet" onClick={onClose}>
          {w.cancel}
        </Btn>
      </div>
    </Hoja>
  );
};

export const Reanudar = ({ p, companyPaused, onClose, onDone, plomeriaTo }: { p: OrgProject | null; companyPaused: boolean; onClose: () => void; onDone: () => void; plomeriaTo: string }) => {
  const w = words(HOJAS_WORDS);
  // F6: with the company stopped too, the one button resumes both (the project first, then the company).
  const both = !!p && pausaDe(companyPaused, p.paused) === "ambas";
  const go = useMutation({
    mutationFn: async () => {
      await api.setProjectPaused(p!.slug, false);
      if (both) await api.setCompanyPaused(false);
    },
    onSuccess: () => (toast(both ? pausasWords().ambasHecho(p!.title) : w.resumedToast(p!.title)), onDone()),
    onError: () => toast.error(w.resumeFailed),
  });
  // NEWPROJ-4: whether there is anything to take back up, and what will make the first run fail. Resuming stays allowed.
  const listo = useQuery({ queryKey: ["readiness", p?.slug], queryFn: () => api.readiness(p!.slug), enabled: !!p });
  const falla = reanudarFalla(listo.data ?? null);
  const [lacks, setLacks] = useState(false);
  const lacksBtn = listo.data && listo.data.blocking > 0 && (
    <button type="button" className="hn-link" aria-expanded={lacks} onClick={() => setLacks((x) => !x)} data-control="ver-que-falta">
      {w.whatLacks}
    </button>
  );
  return (
    <Hoja label={w.resumeLabel} title={p ? w.isPaused(p.title) : w.companyStopped} onClose={onClose} tone="amber" top={60}>
      <Rows
        rows={[
          [w.onResume, reanudarAlReanudar(listo.data ?? null)],
          [w.ifAll, w.ifAllRow],
        ]}
      />
      {falla ? (
        <Aviso tone="red" action={lacksBtn} data-reanudar-falla="">
          {falla}
        </Aviso>
      ) : (
        lacksBtn
      )}
      {lacks && listo.data && listo.data.blocking > 0 && (
        <div className="hn-inset hn-lista" data-reanudar-lista>
          <ListoLista r={listo.data} look="cor" ajustes={p && <AjustesLink slug={p.slug} />} />
        </div>
      )}
      {companyPaused && <Aviso tone="amber">{both ? pausasWords().ambasNota : w.companyStoppedNote}</Aviso>}
      <div className="cor-acts">
        {p && (
          <Btn kind="primary" disabled={go.isPending} onClick={() => go.mutate()} data-control="reanudar-si">
            <HIcon name="play" size={15} />
            {go.isPending ? w.resuming : both ? pausasWords().ambasBoton(p.title) : w.resumeIt(p.title)}
          </Btn>
        )}
        <Link className="cor-btn secondary" to={plomeriaTo} data-control="ir-plomeria">
          {w.goPlomeria}
        </Link>
        <Btn kind="quiet" onClick={onClose}>
          {w.close}
        </Btn>
      </div>
    </Hoja>
  );
};

const publishError = (code: string, detail: Record<string, unknown> = {}): string => {
  const w = words(HOJAS_WORDS);
  if (code === "RELEASE_NOT_READY") {
    const why = String(detail.reason ?? "");
    if (why === "open_checks") return w.openChecks;
    if (why === "before_steps") return w.beforeSteps;
    if (why === "merged" || why === "nothing_to_ship") return w.alreadyMerged;
    if (why === "mode_command") return w.byCommand;
    if (why === "prod_migration_unhandled") return publicarWords().prodUnset("");
    if (why === "freeze") return w.freeze;
    return w.notHere;
  }
  if (code === "RELEASE_MERGE_FAILED") return w.githubRefused(detail.output ? String(detail.output) : null);
  if (code === "CAMINO_RULE_BLOCKS") return w.ruleBlocks(Array.isArray(detail.checks) ? detail.checks.join(", ") : "");
  return w.publishFailed(code);
};

// PLA-I68-6: Camino's production environment reviews the SQL and asks for the owner's approval of the exact file of a
// destructive migration; the sheet lists them, approves each one, and Publicar can then run again.
// PLA-195: said for someone who does not read SQL: one sentence per statement that loses data (and, quieter, what the
// file reshapes without loss), what protects the data, «Entiendo, se pueden perder esos datos»; the file name and the
// SQL wait behind «Ver el detalle técnico». The card wraps inside the sheet; Publicar waits until every file is accepted.
type HoldFile = { path: string; sha256?: string; statements?: string[]; also?: string[]; issues?: { rule: string; message: string }[] };
export const holdFiles = (detail: Record<string, unknown>): HoldFile[] => (Array.isArray(detail.files) ? detail.files : []) as HoldFile[];
const MigrationHold = ({ p, code, detail, accepted, onAccepted }: { p: OrgProject; code: string; detail: Record<string, unknown>; accepted: Set<string>; onAccepted: (path: string) => void }) => {
  const mw = migracionWords();
  const files = holdFiles(detail);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (code === "CAMINO_SQL_REVIEW")
    return (
      <div className="hn-inset hn-hold amber" role="alert" data-publish-hold={code}>
        <p className="hn-hold-head">
          <HIcon name="warn" size={18} />
          <span className="hn-txt">{mw.review}</span>
        </p>
        <details className="cor-migra-tech">
          <summary>{mw.technical}</summary>
          {files.map((f) => (
            <div key={f.path} data-migracion={f.path}>
              <p className="cor-migra-file">{f.path}</p>
              <pre className="cor-migra-sql">{(f.issues ?? []).map((i) => `${i.rule}: ${i.message}`).join("\n")}</pre>
            </div>
          ))}
        </details>
      </div>
    );
  const backup = typeof detail.backup === "string" ? (mw.backup[detail.backup] ?? mw.noBackup) : mw.noBackup;
  const accept = (f: HoldFile) => {
    setBusy(f.path);
    setFailed(null);
    api
      .caminoApprove(p.slug, f.path, f.sha256!)
      .then(() => onAccepted(f.path))
      .catch(() => setFailed(f.path))
      .finally(() => setBusy(null));
  };
  return (
    <div className="hn-inset hn-hold red" role="alert" data-publish-hold={code}>
      <p className="hn-hold-head">
        <HIcon name="warn" size={18} />
        <span className="hn-h3">{mw.title}</span>
      </p>
      <p className="hn-txt">{mw.lead(p.title)}</p>
      {files.map((f) => (
        <div key={f.path} className="cor-migra-file-block" data-migracion={f.path}>
          <ul className="cor-migra-list">
            {(f.statements ?? []).map((x) => (
              <li key={x}>{explainSql(x)}</li>
            ))}
          </ul>
          {!!f.also?.length && (
            <>
              <p className="cor-migra-also">{mw.also}</p>
              <ul className="cor-migra-list quiet">
                {f.also.map((x) => (
                  <li key={x}>{explainSql(x)}</li>
                ))}
              </ul>
            </>
          )}
          <details className="cor-migra-tech">
            <summary>{mw.technical}</summary>
            <p className="cor-migra-file">{f.path}</p>
            <pre className="cor-migra-sql">{[...(f.statements ?? []), ...(f.also ?? [])].join(";\n")}</pre>
          </details>
          {f.sha256 && (
            <div className="cor-migra-acts">
              <Btn kind="danger" disabled={accepted.has(f.path) || busy === f.path} onClick={() => accept(f)} data-control={`aprobar-${f.path}`}>
                {accepted.has(f.path) ? mw.accepted : busy === f.path ? "…" : mw.accept}
              </Btn>
              {!accepted.has(f.path) && files.length === 1 && <span className="hn-note">{mw.thenPublish}</span>}
              {failed === f.path && <span className="cor-migra-fail">{mw.acceptFailed}</span>}
            </div>
          )}
        </div>
      ))}
      <p className="cor-migra-note">{backup}</p>
      {files.length > 1 && files.some((f) => !accepted.has(f.path)) && <p className="cor-migra-note">{mw.thenPublish}</p>}
    </div>
  );
};

// entrando (PLA-I108 browser pass): «Aprobar y publicar» on the owner's final card opens this sheet at once, while his
// approval is still landing the initiative: until it has, the sheet says so instead of «Ya no hay nada por publicar».
export const Publicar = ({ p, release, first, firstTo, entrando = false, aprobadoAt = null, onClose }: { p: OrgProject; release: Decision | null; first: Decision | null; firstTo: string | null; entrando?: boolean; aprobadoAt?: number | null; onClose: () => void }) => {
  const w = words(HOJAS_WORDS);
  const client = useQueryClient();
  const [kept] = useState(release);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [since, setSince] = useState<number | null>(null);
  const [t, setT] = useState(Date.now());
  const [alertsSeen, setAlertsSeen] = useState(false);
  const [unreviewedSeen, setUnreviewedSeen] = useState(false);
  useEffect(() => {
    if (since === null) return;
    const id = window.setInterval(() => setT(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [since]);
  const ship = useMutation({
    mutationFn: (opts: { skip_backup?: boolean } = {}) => api.shipRelease(p.slug, opts),
    // PLA-I92-8: the clock starts from now; t was the sheet's last tick, before the click (it read «-1:-24»).
    onMutate: () => {
      const now = Date.now();
      setSince(now);
      setT(now);
    },
    onSuccess: () => toast.success(w.publishedToast(p.title)),
    // PLA-I82-20 (guided test 4): right after publishing the screen still said «17 cambios listos para publicar».
    onSettled: () => void refreshAfter(client, "publicar", p.slug),
  });
  const r = (release ?? kept)?.release ?? null;
  // PLA-I92-8: after publishing on a project a host deploys, the sheet watches production reach the merge commit
  // (Despliegue's environment record, written by the deploy pollers) and says when it has.
  // PLA-330: by Despliegue's host alone; release_on «branch» does not stop a host from deploying.
  const host = r?.deploy_host ?? null;
  const mergeSha = ship.isSuccess ? ship.data.merge_sha : null;
  const prodRead = useQuery({
    queryKey: ["publicar-deploy", p.slug, mergeSha],
    queryFn: () => api.camino(p.slug),
    enabled: !!host && !!mergeSha,
    refetchInterval: (q) => (productionHas(mergeSha, q.state.data?.plania?.envs, r?.env ?? "prod") ? false : 5000),
    retry: false,
  });
  const live = !!mergeSha && productionHas(mergeSha, prodRead.data?.plania?.envs, r?.env ?? "prod");
  useEffect(() => {
    if (!host || !mergeSha || live) return;
    const id = window.setInterval(() => setT(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [host, mergeSha, live]);
  // PLA-160 (F-35): an empty sheet asks GitHub once more (the server throttles it), then reads the plan again.
  // PLA-347: and after the owner's approval it keeps asking until the merged steps show, or says why they do not
  // (lib/publicar-espera.ts decides; this only keeps the clock and makes the calls).
  const [opened] = useState(() => Date.now());
  const [again, setAgain] = useState<number | null>(null);
  const [ask, setAsk] = useState<{ lastAskAt: number | null; asking: boolean; behind: boolean; cleanReads: number }>({ lastAskAt: null, asking: false, behind: false, cleanReads: 0 });
  const [tick, setTick] = useState(() => Date.now());
  // An approval older than this sheet is not the one it waits for.
  const approvedAt = aprobadoAt !== null && aprobadoAt >= opened ? aprobadoAt : null;
  const wait = publishWait({ hasPlan: !!r, approving: entrando, approvedAt, behind: ask.behind, since: again ?? opened, lastAskAt: ask.lastAskAt, cleanReads: ask.cleanReads, asking: ask.asking, now: tick });
  const { askInMs, afterApproval } = wait;
  const slug = p.slug;
  useEffect(() => {
    if (askInMs === null) return;
    const id = window.setTimeout(() => {
      const at = Date.now();
      setAsk((a) => ({ ...a, lastAskAt: at, asking: true }));
      api
        .releaseRecheck(slug, afterApproval)
        .then(async (out) => {
          await client.invalidateQueries({ queryKey: ["company"] });
          return out;
        })
        .then(
          (out) => setAsk((a) => ({ lastAskAt: at, asking: false, behind: !!out.behind, cleanReads: afterApproval && out.checked && !out.behind ? a.cleanReads + 1 : a.cleanReads })),
          () => setAsk((a) => ({ ...a, asking: false })),
        )
        .finally(() => setTick(Date.now()));
    }, askInMs);
    return () => window.clearTimeout(id);
  }, [askInMs, afterApproval, slug, client, ask.lastAskAt]);
  // The limit passes with no ask pending: the clock still has to move for the sheet to say so.
  const waiting = wait.state === "checking";
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [waiting]);
  if (!r) {
    const said = wait.state === "approving" ? w.approvingFirst : wait.state === "late" ? w.lateMerged : wait.state === "empty" ? w.nothingToPublish(p.title) : approvedAt !== null ? w.waitingMerged : ask.behind ? w.waitingBehind : w.recheckingPublish;
    // Board HojaPublicarNada: what is still arriving carries the violet light; «Revisar otra vez» sits in its box.
    const moving = wait.state !== "late" && wait.state !== "empty";
    return (
      <Hoja label={w.publish} title={w.publishIt(p.title)} onClose={onClose} wide top={40}>
        <div className="hn-inset hn-said" role="status" data-publish-empty={wait.state}>
          {moving && <span className="hn-dot violet big" aria-hidden />}
          <p className="hn-txt">{said}</p>
          {wait.state === "late" && (
            <Btn
              small
              onClick={() => {
                const now = Date.now();
                setAgain(now);
                setTick(now);
                setAsk((a) => ({ ...a, lastAskAt: null }));
              }}
              data-control="publicar-revisar"
            >
              <HIcon name="refresh" size={15} />
              {w.lookAgain}
            </Btn>
          )}
        </div>
        <div className="cor-acts">
          <Btn kind="primary" onClick={onClose}>
            {w.close}
          </Btn>
        </div>
      </Hoja>
    );
  }
  // PLA-272: every change that ships counts and shows, the ones no ticket here says included (marked, and confirmed).
  // PLA-I116-2: an initiative's steps are one row, by its title.
  const rows = publishRows(r, 4, p.tablero?.initiatives ?? []);
  const n = rows.n;
  const blocked = r.open_checks > 0 || r.before > 0;
  // PLA-I68-1: migrations with nobody named for production: the sheet offers the setting instead of Publicar.
  const waits = prodWaits(r);
  const pw = publicarWords();
  const prodFix = prodFixLink(r);
  const done = ship.isSuccess ? ship.data : null;
  // Night look: the owner never reads a branch name; the published copy is «la versión principal».
  const deploy = deploySentence({ ...r, into: w.mainVersion });
  const after = host && done && since !== null ? deployAfterLine(host, live, t - since) : null;
  // PLA-195: a held migration keeps Publicar waiting until every file is accepted; a broken one until it is fixed.
  const holdErr = ship.isError && ship.error instanceof ApiError ? ship.error : null;
  const held = !!holdErr && (holdErr.code === "CAMINO_SQL_REVIEW" || (holdErr.code === "CAMINO_NEEDS_APPROVAL" && holdFiles(holdErr.detail).some((f) => !accepted.has(f.path))));
  return (
    <Hoja label={w.publish} title={w.publishIt(p.title)} onClose={onClose} xl top={32}>
      {done ? (
        <>
          <PublicarCamino r={r} phase={!after || after.state === "live" ? "live" : "deploying"} />
          <div className="hn-inset hn-done" role="status" data-publish-done>
            <Ok>
              {w.published(n, done.merge_sha.slice(0, 7))}
              {done.migrate === "auto" ? w.migrateAuto : ""}
              {done.prod_migrations && !noDeploy({ ...r, by_branch: done.by_branch }) ? ` ${pw.prod[done.prod_migrations]}` : ""}
              {done.backup ? ` ${w.backupDone(done.backup.path.replace(/^\/Users\/[^/]+/, "~"), done.backup.bytes > 1e6 ? `${(done.backup.bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(done.backup.bytes / 1e3))} KB`)}` : ""}
            </Ok>
            {after ? (
              <p className="hn-live" data-publish-deploy={after.state}>
                <span className={`hn-dot ${after.state === "live" ? "green" : "violet"}`} aria-hidden />
                <span>{after.text}</span>
                <a className="hn-link" href={done.pr.url} target="_blank" rel="noreferrer">
                  {w.seeGithub}
                </a>
              </p>
            ) : (
              <p className="hn-live">
                <a className="hn-link" href={done.pr.url} target="_blank" rel="noreferrer">
                  {w.seeGithub}
                </a>
              </p>
            )}
          </div>
          <PublicarSalio p={p} r={r} />
        </>
      ) : (
        // Publicar as one big sheet (canvas «Publicar · la herramienta nueva»): the path, every step with its photo, the
        // changes from outside Plania and what is in order (publicar-hoja.tsx). The notes below stay this sheet's own.
        <PublicarCuerpo
          p={p}
          r={r}
          n={n}
          phase={ship.isPending ? "publishing" : "before"}
          onClose={onClose}
          notes={
            <>
              {rows.unreviewed > 0 && (
                <p className="hn-txt" data-publish-unreviewed={rows.unreviewed}>
                  {w.unreviewedLead(rows.unreviewed, n)}
                </p>
              )}
              {/* PLA-I92-8: the deploy sentence from the server's one rule (Despliegue's): a host deploys it, or nothing does. */}
              {deploy && (
                <p className="hn-note" data-publish-by-branch={deploy.kind === "branch" ? "" : undefined} data-publish-host={deploy.kind === "host" ? host!.provider : undefined} data-publish-unwatched={deploy.kind === "unwatched" ? r.deploy_host_unread!.provider : undefined}>
                  {deploy.text}
                </p>
              )}
              {!!r.migrations?.length && !waits && (
                <p className="hn-note" data-publish-migrations={r.migrate ?? ""} data-publish-prod={r.prod_migrations ?? "unset"}>
                  {migrationLine(r.migrations, r.migrate ?? null, p.title, undefined, r.prod_migrations ?? null, noDeploy(r))}
                </p>
              )}
            </>
          }
        />
      )}
      {rows.unreviewed > 0 && !done && (
        <Tick checked={unreviewedSeen} onChange={(e) => setUnreviewedSeen(e.target.checked)} data-control="publicar-sin-revisar-visto">
          {w.unreviewedOk(rows.unreviewed)}
        </Tick>
      )}
      {/* Board HojaPublicarSinDestino: what Publicar waits for, in one amber notice under what goes out. */}
      {waits && !done && (
        <Aviso tone="amber">
          {!!r.migrations?.length && (
            <span data-publish-migrations={r.migrate ?? ""} data-publish-prod={r.prod_migrations ?? "unset"}>
              {migrationLine(r.migrations, r.migrate ?? null, p.title, undefined, r.prod_migrations ?? null, noDeploy(r))}
            </span>
          )}
          {prodFix.why && (
            <span data-publish-prod-fix={prodFix.focus ?? ""}>
              {" "}
              {prodFix.why}
            </span>
          )}
        </Aviso>
      )}
      {r.alerts && !done && (
        <div className="hn-stack" data-publish-alerts={r.alerts.critical + r.alerts.high}>
          <Aviso
            tone="red"
            action={
              <a className="hn-link" href={r.alerts.url} target="_blank" rel="noreferrer">
                {w.alertsSee}
              </a>
            }
          >
            {w.alertsWarn(r.alerts.critical, r.alerts.high)}
          </Aviso>
          <Tick checked={alertsSeen} onChange={(e) => setAlertsSeen(e.target.checked)} data-control="publicar-alertas-visto">
            {w.alertsOk}
          </Tick>
        </div>
      )}
      {blocked && !done && (
        <Aviso
          tone="amber"
          data-publish-blocked=""
          action={
            firstTo && (
              <Link className="cor-btn amber small" to={firstTo}>
                {w.doItFirst}
              </Link>
            )
          }
        >
          {r.open_checks > 0 ? w.openPoints(r.open_checks) : first ? w.yourStepFirst(first.kind === "deliverable" || first.kind === "pr" ? w.acceptRef(first.ref ?? null) : first.title) : w.yourSteps(r.before)}
        </Aviso>
      )}
      {ship.isPending && since !== null && (
        <p className="hn-inset hn-working" role="status" data-publish-working>
          <span className="hn-dot violet big" aria-hidden />
          <span>
            {w.publishingGithub} {w.proposalOpens(r.from, r.into)}
          </span>
          <span className="hn-mono">{elapsedClock(t - since)}</span>
        </p>
      )}
      {ship.isError && ship.error instanceof ApiError && (ship.error.code === "CAMINO_NEEDS_APPROVAL" || ship.error.code === "CAMINO_SQL_REVIEW") ? (
        <MigrationHold p={p} code={ship.error.code} detail={ship.error.detail} accepted={accepted} onAccepted={(path) => setAccepted((x) => new Set(x).add(path))} />
      ) : ship.isError && ship.error instanceof ApiError && ship.error.code === "RELEASE_BACKUP_FAILED" ? (
        // PLA-I79-9: the copy failed; nothing merged. The owner decides whether to go on without it.
        <div className="hn-stack" data-publish-backup="failed">
          <Aviso
            tone="red"
            alert
            action={
              <Btn kind="danger" small onClick={() => ship.mutate({ skip_backup: true })} data-control="publicar-sin-copia">
                {w.backupSkip}
              </Btn>
            }
          >
            {w.backupFailed(w.backupWhy[String(ship.error.detail.reason)] ?? String(ship.error.detail.reason), ship.error.detail.output ? String(ship.error.detail.output) : null)}
          </Aviso>
          <p className="hn-note">{w.backupSkipNote}</p>
        </div>
      ) : (
        ship.isError && (
          <Aviso tone="red" alert data-publish-error="">
            {ship.error instanceof ApiError ? publishError(ship.error.code, ship.error.detail) : w.notNow}
          </Aviso>
        )
      )}
      <div className="cor-acts">
        {done ? (
          <Btn kind="primary" onClick={onClose} data-control="publicar-listo">
            {w.done}
          </Btn>
        ) : (
          <>
            {waits ? (
              // PLA-158 (F-25): to Camino's production environment, on the field that is missing.
              <Link className="cor-btn primary" to={prodFix.env ? `${linkTo({ slug: p.slug, tab: "camino", ver: { kind: "camino", sec: `env:${prodFix.env}` } })}#${prodFix.focus}` : `${linkTo({ slug: p.slug, tab: "camino" })}`} onClick={onClose} data-control="publicar-ajustes">
                {prodFix.label}
                <HIcon name="next" size={14} />
              </Link>
            ) : (
              <Btn kind="primary" disabled={ship.isPending || blocked || held || (!!r.alerts && !alertsSeen) || (rows.unreviewed > 0 && !unreviewedSeen)} onClick={() => ship.mutate({})} data-control="publicar-si">
                {!ship.isPending && <HIcon name="rocket" size={15} />}
                {ship.isPending ? w.publishing : n ? publicarHojaWords().publishN(n) : w.publishChanges}
              </Btn>
            )}
            <Btn kind="quiet" disabled={ship.isPending} onClick={onClose}>
              {w.close}
            </Btn>
            {!waits && <span className="hn-pub-howlong">{publicarHojaWords().howLong}</span>}
          </>
        )}
      </div>
    </Hoja>
  );
};

export const Meta = ({ p, onClose }: { p: OrgProject; onClose: () => void }) => {
  const w = words(HOJAS_WORDS);
  const client = useQueryClient();
  const goalId = p.rumbo?.goal_id ?? null;
  const [title, setTitle] = useState(p.rumbo?.goal ?? "");
  const [date, setDate] = useState(p.rumbo?.target_on ?? "");
  const save = useMutation({
    mutationFn: (body: GoalWrite) => (goalId ? api.patchGoal(goalId, body) : api.createGoal({ ...body, project: p.slug })),
    onSuccess: () => {
      toast(goalId ? w.goalUpdated : w.goalCreated);
      void client.invalidateQueries({ queryKey: ["company"] });
      void client.invalidateQueries({ queryKey: ["goals"] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? w.goalFailedCode(e.code) : w.goalFailed),
  });
  return (
    <Hoja label={w.goalLabel} title={w.whereGoes(p.title)} onClose={onClose} wide>
      <form
        className="cor-hoja-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) save.mutate({ title: title.trim(), why: p.rumbo?.why ?? "", status: "active", target_on: date.trim() ? date.trim() : null });
        }}
      >
        <span className="cor-hoja-two hn-two meta">
          <label className="hn-field">
            <span className="hn-fl">{w.goal}</span>
            <input className="cor-input" value={title} maxLength={240} onChange={(e) => setTitle(e.target.value)} required data-control="meta-titulo" />
            <span className="hn-note" aria-live="polite">
              {w.goalCount(title.length, 240)}
            </span>
          </label>
          <label className="hn-field">
            <span className="hn-fl">{w.date}</span>
            <input type="date" className="cor-input" value={date} onChange={(e) => setDate(e.target.value)} data-control="meta-fecha" />
          </label>
        </span>
        <p className="hn-note">{w.goalHint}</p>
        <div className="cor-acts">
          <Btn kind="primary" type="submit" disabled={save.isPending || !title.trim()} data-control="guardar-meta">
            {save.isPending ? w.saving : w.saveGoal}
          </Btn>
          <Btn kind="quiet" onClick={onClose}>
            {w.cancel}
          </Btn>
        </div>
      </form>
    </Hoja>
  );
};

/** A doc linked from a message or a role (?doc=<id>, the address lib/org.ts gives company docs). */
export const DocHoja = ({ id, onClose }: { id: string; onClose: () => void }) => {
  const w = words(HOJAS_WORDS);
  const q = useQuery({ queryKey: ["prompt-doc", id], queryFn: () => api.promptDoc(id) });
  return (
    <Hoja label={q.data ? `Doc · v${q.data.version}` : "Doc"} title={q.data?.title ?? "Doc"} onClose={onClose} wide>
      {q.isError ? (
        <div className="hn-state" role="alert">
          <span className="hn-state-i red">
            <HIcon name="warn" size={24} />
          </span>
          <h3>{w.docFailed}</h3>
        </div>
      ) : q.data ? (
        <div className="cor-md cor-hoja-doc hn-inset hn-doc" tabIndex={0} role="region" aria-label={q.data.title}>
          <Markdown remarkPlugins={[remarkGfm]}>{q.data.markdown}</Markdown>
        </div>
      ) : (
        <div className="cor-skel hn-skel" style={{ height: 200 }} aria-busy="true" />
      )}
      <div className="cor-acts">
        <Btn kind="primary" onClick={onClose}>
          {w.close}
        </Btn>
      </div>
    </Hoja>
  );
};
