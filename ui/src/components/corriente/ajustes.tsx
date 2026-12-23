// NEWPROJ-6: a project's Ajustes door: QA's verify list, plan approval, how the app starts, the three context notes
// each run reads, «Avanzado» and Borrar. PLA-132: where the code is, the release step and the production address
// moved to Despliegue (camino-codigo.tsx, camino-entornos.tsx), which already edited the same values. Every save
// sends the version it read (GET/PUT /api/company/projects/:slug/settings…, src/api/project-settings.ts); plan
// approval keeps the options route. After a save the readiness list and the floor read again.
// Wording and checks: @/lib/ajustes. Token fields are never shown here: they stay MCP-only, as variable names.
// PLA-135: the three context notes became «Docs del proyecto» (docs-proyecto.tsx), with the project's library beside
// them now that Archivo is gone.
// Ajustes redesign (canvas «Ajustes y Despliegue», boards Main, Aj*, AjMovil*): the door is a rail of sections, each
// with its value and the amber count of what is left there, and the open section beside it; on the phone, the list and
// then one section with a way back. PLA-I2-6: the open section is the address's hash (#ajustes-<section>), so the
// readiness list's links, the checklist's and Despliegue's still land on it. The look is ajustes-nuevo.css, under
// .ad-page.aj.
import { AjustesOpcionales } from "./ajustes-opcionales";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";
import { FORMAS_RAPIDAS, MAX_COMANDOS, ajustesError, ajustesWords, alCerrar, borrarBoton, comandosAviso, filasGuardar, filasIniciales, formaDe, formaRapida, formaSugerida, rapidoAviso, soloLoCambiado, type Ajustes as AjustesRead, type Cuando, type FilaComando, type FormaRapida } from "@/lib/ajustes";
import { words } from "@/lib/i18n";
import { PARTS } from "@/lib/corriente-parts-words";
import { AJUSTES_VIEW_WORDS } from "@/lib/ajustes-words";
import { ajustesOpcionalesWords, opcionalesDe, porHacer } from "@/lib/ajustes-opcionales";
import { ajustesRailWords, cuentasPorSeccion, resumenArranque, resumenAvanzado, resumenDocs, resumenOpcionales, resumenPlanes, resumenPregunta, resumenPruebas, seccionElegida, tituloSeccion, type SeccionAjustes } from "@/lib/ajustes-rail";
import { Arranque, Avanzado } from "./ajustes-avanzado";
import { DocsProyecto, type Seat } from "./docs-proyecto";
import { CuandoPregunta } from "./cuando-pregunta";

const errorOf = (e: unknown) => (e instanceof ApiError ? ajustesError(e.code, e.detail) : ajustesError(null));
const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** One save of the view: the answer becomes the read, the readiness list and the floor read again. */
export function useGuardar<I>(slug: string, fn: (input: I) => Promise<AjustesRead | unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      if (out && typeof out === "object" && "context" in out) client.setQueryData(["ajustes", slug], out);
      else void client.invalidateQueries({ queryKey: ["ajustes", slug] });
      void client.invalidateQueries({ queryKey: ["readiness", slug] });
      void client.invalidateQueries({ queryKey: ["company"] });
      toast(ajustesWords().guardado);
    },
  });
}

/** A section of the door: its card, its heading and lead, and what sits beside them (a search, a switch). */
export const Seccion = ({ id, titulo, texto, junto, peligro, children }: { id: string; titulo: string; texto: ReactNode; junto?: ReactNode; peligro?: boolean; children: ReactNode }) => (
  <section className={cls("aj-card", peligro && "peligro")} aria-labelledby={`ajustes-${id}-h`} id={`ajustes-${id}`} data-ajustes={id}>
    <div className="aj-card-head">
      <div className="aj-card-tx">
        <h2 id={`ajustes-${id}-h`} className="aj-h2">
          {titulo}
        </h2>
        <p className="aj-lead">{texto}</p>
      </div>
      {junto}
    </div>
    {children}
  </section>
);

/** A save the server refused: red, under the section (canvas board AjPiezas). */
export const Falla = ({ error }: { error: unknown }) =>
  error ? (
    <p className="aj-falla" role="alert">
      {errorOf(error)}
    </p>
  ) : null;

/** Something to fix before saving: amber, and the save button is off. */
export const Aviso = ({ children }: { children: ReactNode }) =>
  children ? (
    <p className="aj-aviso" role="alert">
      {children}
    </p>
  ) : null;

/** A switch with its state in words: «Un plan espera tu «Sí, empiecen» · encendido». Without a visible label (a row of
 *  Avanzado, whose title is beside it) it says only the state, and its name is the aria-label. */
export const AjSwitch = ({ on, label, mostrar = true, onChange, disabled, ...rest }: { on: boolean; label: string; mostrar?: boolean; onChange: (on: boolean) => void; disabled?: boolean } & Omit<React.HTMLAttributes<HTMLButtonElement>, "onChange">) => (
  <button type="button" role="switch" aria-checked={on} aria-label={mostrar ? undefined : label} className="aj-switch" onClick={() => onChange(!on)} disabled={disabled} {...rest}>
    <i aria-hidden />
    <span>
      {mostrar ? `${label} · ` : null}
      <span className="aj-switch-st">{on ? words(PARTS).on : words(PARTS).off}</span>
    </span>
  </button>
);

/** A select with the canvas' chevron. */
export const AjSelect = ({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <span className={cls("aj-select", className)}>
    <select {...rest}>{children}</select>
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m4 6 4 4 4-4" />
    </svg>
  </span>
);

const X = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
    <path d="m4.5 4.5 7 7m0-7-7 7" />
  </svg>
);

/** One row of QA's list: the command, when it runs, and its quick form when it checks only what changed. */
const FilaQA = ({ f, n, onCambio, onQuitar }: { f: FilaComando; n: number; onCambio: (patch: Partial<FilaComando>) => void; onQuitar: () => void }) => {
  const w = words(AJUSTES_VIEW_WORDS);
  const c = f.cmd.trim();
  const forma = formaDe(c, f.rapido);
  const elegir = (v: Cuando) => onCambio(v === "quick" && !f.rapido.trim() ? { cuando: v, rapido: formaRapida(formaSugerida(c), c) } : { cuando: v });
  return (
    <li className="aj-qa-row" data-comando={c}>
      <div className="aj-qa-line">
        <input className="aj-input mono aj-qa-cmd" aria-label={w.comando(n)} value={f.cmd} onChange={(e) => onCambio({ cmd: e.target.value })} spellCheck={false} autoComplete="off" data-campo={`comando-${n}`} />
        <AjSelect className="aj-qa-cuando" value={f.cuando} aria-label={w.cuando.etiqueta(c)} onChange={(e) => elegir(e.target.value as Cuando)} data-cuando={c}>
          <option value="step">{w.cuando.step}</option>
          <option value="quick">{w.cuando.quick}</option>
          <option value="close">{w.cuando.close}</option>
        </AjSelect>
        <button type="button" className="aj-x" aria-label={w.quitarComando(c)} onClick={onQuitar} data-control={`quitar-comando-${n}`}>
          {X}
        </button>
      </div>
      {f.cuando === "quick" && (
        <div className="aj-qa-rapido" data-rapido={c}>
          <p className="aj-cap">{w.cuando.quickTexto}</p>
          <AjSelect value={forma} aria-label={w.cuando.forma(c)} onChange={(e) => e.target.value !== "otro" && onCambio({ rapido: formaRapida(e.target.value as FormaRapida, c) })} data-forma={c}>
            {FORMAS_RAPIDAS.map((x) => (
              <option key={x} value={x}>
                {w.cuando.formas[x]}
              </option>
            ))}
            {forma === "otro" && <option value="otro">{w.cuando.formas.otro}</option>}
          </AjSelect>
          {/* «Otro comando» only when the saved quick command is none of the presets; then Modo experto comes open. */}
          <details className="aj-experto" data-experto={`rapido-${c}`} {...(forma === "otro" ? { open: true } : {})}>
            <summary>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m6 4 4 4-4 4" />
              </svg>
              {w.cuando.experto}
            </summary>
            <input className="aj-input mono" value={f.rapido} aria-label={w.cuando.rapido(c)} onChange={(e) => onCambio({ rapido: e.target.value })} spellCheck={false} autoComplete="off" data-campo={`rapido-${c}`} />
            <p className="aj-cap">{w.cuando.rapidoPista}</p>
          </details>
        </div>
      )}
    </li>
  );
};

export const Pruebas = ({ a }: { a: AjustesRead }) => {
  // Ajustes redesign: one row per command; a row keeps its «cuándo corre» (PLA-I99-2) and its quick command
  // (PLA-I108-9) while its text changes. An empty row is not saved; two equal rows save as one.
  const [filas, setFilas] = useState<FilaComando[]>(() => filasIniciales(a.verify));
  const next = useRef(filas.length + 1);
  const { cmds, cuando, rapido } = filasGuardar(filas);
  const save = useGuardar(a.slug, (commands: string[]) => api.ajustesPruebas(a.slug, { version: a.version, commands, close: alCerrar(commands, cuando), quick: soloLoCambiado(commands, cuando, rapido) }));
  const w = words(AJUSTES_VIEW_WORDS);
  const falta = rapidoAviso(cmds, cuando, rapido);
  const aviso = comandosAviso(cmds) ?? (falta ? w.cuando[falta] : null);
  const lleno = filas.length >= MAX_COMANDOS;
  const cambiar = (id: number, patch: Partial<FilaComando>) => setFilas((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const S = ajustesWords().secciones;
  return (
    <Seccion id="pruebas" titulo={S.pruebas.titulo} texto={S.pruebas.texto}>
      <form
        className="aj-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!aviso) save.mutate(cmds);
        }}
      >
        <div className="aj-qa" data-campo="cuando">
          {filas.length > 0 ? <span className="aj-label">{w.cuando.titulo}</span> : !a.build?.on && <p className="aj-p muted">{w.noCommands}</p>}
          <ul className="aj-qa-list">
            {filas.map((f, i) => (
              <FilaQA key={f.id} f={f} n={i + 1} onCambio={(patch) => cambiar(f.id, patch)} onQuitar={() => setFilas((fs) => fs.filter((x) => x.id !== f.id))} />
            ))}
          </ul>
          <div className="aj-qa-add">
            <button type="button" className="aj-btn sec" disabled={lleno} onClick={() => setFilas((fs) => [...fs, { id: next.current++, cmd: "", cuando: "step", rapido: "" }])} data-control="anadir-comando">
              {w.anadir}
            </button>
          </div>
        </div>
        <p className="aj-cap">{w.cuando.texto}</p>
        {/* With 8 rows «+ Añadir un comando» turns off and says why. */}
        <Aviso>{aviso ?? (lleno ? ajustesWords().demasiados : null)}</Aviso>
        <Falla error={save.error} />
        <div className="aj-acts">
          <button type="submit" className="aj-btn white" disabled={!!aviso || save.isPending} data-control="guardar-pruebas">
            {save.isPending ? w.saving : w.save}
          </button>
        </div>
      </form>
      <Construccion a={a} commands={a.verify.map((v) => v.command)} />
    </Seccion>
  );
};

/** PLA-I74-9: the host's production build QA runs by default. Removing it asks why, and the reason stays shown.
 *  Ajustes redesign: «Cancelar» closes the question again. */
export const Construccion = ({ a, commands }: { a: AjustesRead; commands: string[] }) => {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState("");
  const save = useGuardar(a.slug, (no_build: string | null) => api.ajustesPruebas(a.slug, { version: a.version, commands, no_build }));
  const w = words(AJUSTES_VIEW_WORDS).build;
  const b = a.build;
  if (!b?.command) return null;
  if (b.off_reason)
    return (
      <div className="aj-build" data-build="off">
        <p className="aj-p">
          <b>{w.off}</b> · {w.offLine(b.off_reason)}
        </p>
        <Falla error={save.error} />
        <div className="aj-acts">
          <button type="button" className="aj-btn sec" disabled={save.isPending} onClick={() => save.mutate(null)} data-control="build-volver">
            {w.putBack}
          </button>
        </div>
      </div>
    );
  const ok = why.trim().length >= 3 && why.trim().length <= 240;
  return (
    <div className="aj-build" data-build={b.in_list ? "lista" : "on"}>
      <p className="aj-p">
        <b>{w.on}</b> · <code className="aj-code">{b.command}</code>
      </p>
      <p className="aj-cap">{b.in_list ? w.inList : w.onLine}</p>
      {!b.in_list &&
        (asking ? (
          <form
            className="aj-build-why"
            onSubmit={(e) => {
              e.preventDefault();
              if (ok) save.mutate(why.trim());
            }}
          >
            <label className="aj-field">
              <span className="aj-label">{w.why}</span>
              <input className="aj-input" value={why} maxLength={240} onChange={(e) => setWhy(e.target.value)} placeholder={w.whyHint} data-campo="build-razon" />
            </label>
            <Falla error={save.error} />
            <div className="aj-acts">
              <button type="submit" className="aj-btn red" disabled={!ok || save.isPending} data-control="build-quitar-confirmar">
                {w.confirm}
              </button>
              <button type="button" className="aj-btn quiet" onClick={() => (setAsking(false), setWhy(""), save.reset())} data-control="build-cancelar">
                {w.cancel}
              </button>
            </div>
          </form>
        ) : (
          <div className="aj-acts">
            <button type="button" className="aj-btn quiet bare" onClick={() => setAsking(true)} data-control="build-quitar">
              {w.remove}
            </button>
          </div>
        ))}
    </div>
  );
};

// PLA-132: the preview address left with the release step for Despliegue (its production environment); the plan
// switch stays. Ajustes redesign: «Despliegue» is a link, and the switch says it saves on change.
const Vista = ({ a, despliegueTo }: { a: AjustesRead; despliegueTo?: string }) => {
  const save = useGuardar(a.slug, (input: { plan_approval?: boolean }) => api.setProjectOptions(a.slug, input));
  const w = words(AJUSTES_VIEW_WORDS);
  const S = ajustesWords().secciones;
  const t = S.vistaEnlace;
  return (
    <Seccion
      id="vista"
      titulo={S.vista.titulo}
      texto={
        <>
          {t.antes}
          {despliegueTo ? (
            <Link to={despliegueTo} className="aj-link" data-control="ir-despliegue">
              {t.enlace}
            </Link>
          ) : (
            t.enlace
          )}
          {t.despues}
        </>
      }
    >
      <div className="aj-form tight">
        <AjSwitch on={a.plan_approval} label={w.planApproval} onChange={(plan_approval) => save.mutate({ plan_approval })} disabled={save.isPending} data-campo="aprobar-planes" />
        <p className="aj-cap">{w.alCambiar}</p>
        <Falla error={save.error} />
      </div>
    </Seccion>
  );
};

/** PLA-I3-2: Borrar proyecto opens from Ajustes (its sheet is ?hoja=borrar, unchanged). Red, never filled. */
export const AjustesBorrar = ({ title, to }: { title: string; to: string }) => (
  <Seccion id="borrar" titulo={ajustesWords().secciones.borrar.titulo} texto={ajustesWords().secciones.borrar.texto} peligro>
    <div className="aj-acts">
      <Link className="aj-btn red big" to={to} data-control="borrar">
        {borrarBoton(title)}
      </Link>
    </div>
  </Seccion>
);

const CHEVRON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m6.5 3.5 4.5 4.5-4.5 4.5" />
  </svg>
);
const BACK = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M9.5 3.5 5 8l4.5 4.5" />
  </svg>
);

export const Ajustes = ({ p, borrarTo, docTo, despliegueTo }: { p: { slug: string; title: string; team?: Seat[] }; borrarTo?: string; docTo: (id: string) => string; despliegueTo?: string }) => {
  const q = useQuery({ queryKey: ["ajustes", p.slug], queryFn: () => api.ajustes(p.slug) });
  // The readiness list and the asking levels, read for the rail's lines (the same caches as their sections).
  const listo = useQuery({ queryKey: ["readiness", p.slug], queryFn: () => api.readiness(p.slug), staleTime: 30_000, refetchInterval: 60_000, retry: 0 });
  const asking = useQuery({ queryKey: ["asking", p.slug], queryFn: () => api.asking(p.slug) });
  const location = useLocation();
  const root = useRef<HTMLDivElement>(null);
  const [sinGuardar, setSinGuardar] = useState(0);
  const w = words(AJUSTES_VIEW_WORDS);
  const r = ajustesRailWords();
  const items = listo.data ? opcionalesDe(listo.data.items) : null;
  const conOpcionales = !!items && porHacer(items) > 0;
  const { sec, elegida } = seccionElegida(location.hash, { opcionales: conOpcionales, borrar: !!borrarTo });
  const cuentas = cuentasPorSeccion(items);
  // PLA-I2-6: a link lands on its section; changing section brings the door's top back into view if it scrolled away.
  const primera = useRef(true);
  useEffect(() => {
    if (primera.current && !elegida) return void (primera.current = false);
    primera.current = false;
    const el = root.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  }, [sec, elegida]);
  if (q.isError && !q.data)
    return (
      <div className="ad-page aj" data-ajustes-de={p.slug}>
        <section className="aj-card aj-error" role="alert" data-error={w.readWhat}>
          <p className="aj-p">{words(PARTS).readError(w.readWhat)}</p>
          <div className="aj-acts">
            <button type="button" className="aj-btn sec" onClick={() => void q.refetch()}>
              {words(PARTS).retry}
            </button>
          </div>
        </section>
      </div>
    );
  const a = q.data;
  const hash = (s: SeccionAjustes | "") => ({ search: location.search, hash: s ? `#ajustes-${s}` : "" });
  const linea = (s: SeccionAjustes): string => {
    if (!a) return "";
    switch (s) {
      case "opcionales":
        return items ? resumenOpcionales(items) : "";
      case "contexto":
        return resumenDocs(a);
      case "pruebas":
        return resumenPruebas(a);
      case "vista":
        return resumenPlanes(a.plan_approval);
      case "pregunta":
        return asking.data ? resumenPregunta(asking.data.kinds) : asking.isError ? r.noLeido : "";
      case "arranque":
        return resumenArranque(a.capture);
      case "avanzado":
        return resumenAvanzado(a.avanzado, sinGuardar);
      case "borrar":
        return r.borrar;
    }
  };
  const filas: SeccionAjustes[] = [...(conOpcionales ? (["opcionales"] as const) : []), "contexto", "pruebas", "vista", "pregunta", "arranque", "avanzado", ...(borrarTo ? (["borrar"] as const) : [])];
  // With no section in the address the checklist opens first; while the readiness list is still on its way the door waits.
  const esperando = !location.hash && listo.isPending;
  const seccion = (s: SeccionAjustes): ReactNode => {
    if (!a) return null;
    // The order of the sections, as the rail draws them (PLA-I86-10: «Cuándo me pregunta» between Planes and Arranque).
    if (s === "opcionales") return <AjustesOpcionales slug={p.slug} />;
    if (s === "contexto") return <DocsProyecto a={a} p={p} docTo={docTo} />;
    if (s === "pruebas") return <Pruebas a={a} />;
    if (s === "vista") return <Vista a={a} despliegueTo={despliegueTo} />;
    if (s === "pregunta") return <CuandoPregunta slug={p.slug} title={p.title} avanzadoTo={hash("avanzado")} />;
    if (s === "arranque") return <Arranque a={a} />;
    if (s === "avanzado") return <Avanzado key={a.version} a={a} onSinGuardar={setSinGuardar} />;
    return borrarTo ? <AjustesBorrar title={p.title} to={`${borrarTo}#ajustes-borrar`} /> : null;
  };
  return (
    <div ref={root} className="ad-page aj" data-ajustes-de={p.slug} data-elegida={elegida ? "1" : "0"}>
      <header className="aj-head">
        <h2 className="aj-title">{w.title(p.title)}</h2>
        <p className="aj-lead">
          {w.lead}
        </p>
      </header>
      {!a ? (
        <div className="aj-skel" style={{ height: 320 }} role="status" aria-busy="true" aria-label={w.loading} />
      ) : (
        <div className="aj-cols">
          <nav className="aj-rail" aria-label={r.rail}>
            {filas.map((s) => (
              <Link key={s} to={hash(s)} className={cls("aj-rail-row", s === "borrar" && "peligro")} aria-current={s === sec ? "true" : undefined} data-seccion={s}>
                <span className="aj-rail-tx">
                  <span className="aj-rail-t">{tituloSeccion(s)}</span>
                  <span className="aj-rail-v">{linea(s)}</span>
                </span>
                {cuentas[s] ? (
                  <span className="aj-n" aria-label={ajustesOpcionalesWords().porHacer(cuentas[s]!)}>
                    {cuentas[s]}
                  </span>
                ) : null}
                <span className="aj-rail-go">{CHEVRON}</span>
              </Link>
            ))}
          </nav>
          <div className="aj-main">
            <Link to={hash("")} className="aj-volver" data-control="volver-ajustes">
              {BACK}
              {r.volver}
            </Link>
            {esperando ? <div className="aj-skel" style={{ height: 320 }} role="status" aria-busy="true" aria-label={w.loading} /> : seccion(sec)}
          </div>
        </div>
      )}
    </div>
  );
};
