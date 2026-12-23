// PLA-135 (PLA-IDEA35, canvas «Docs del proyecto en Ajustes», pass 2): the project's own docs in Ajustes, drawn as
// who reads what. Left, the three context notes: every run reads them before it starts, so they are wired to every
// seat with a solid line that flows. Middle, the team's seats. Right, the library: the project's other docs, wired
// with a dashed line because the team looks one up when a task asks. A doc opens across the whole page (DocLector):
// every doc on the left, a wide reading column, a margin with Editar and who reads it; Editar splits the page into
// the text and how it reads. A thing's paper (Idea, Research, Design, Plan) opens in the same reader from its ficha,
// read-only, with the way back to the thing. Words and pure logic: @/lib/docs-proyecto.
// Ajustes redesign (canvas boards AjDocs*, AjLector*, AjMovilDocs, AjMovilLector): the band's wires are two plain lines
// (solid to the team, dashed to the library) and the reader is a card between the index and the margin; on the phone
// the index folds under the page. The reader carries .ad-page.aj, so it is in the new look from Ajustes and from Todo.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link, useNavigate } from "react-router";
import { ApiError, api, type OrgProject } from "@/lib/api";
import { ajustesError, type Ajustes as AjustesRead, type AjustesContexto } from "@/lib/ajustes";
import { ctxRef, docDay, docMatches, docRefOf, docsWords, initials, LIB_SHOWN, notaEstado, seatLabel, sinTitulo, tituloOk } from "@/lib/docs-proyecto";
import { PARTS } from "@/lib/corriente-parts-words";
import { words } from "@/lib/i18n";
import { useFicha } from "./listas";
import { ajustesWords } from "@/lib/ajustes";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

export type Seat = { role: string };
type ProjectLike = { slug: string; title: string; team?: Seat[] };

const notaTitulo = (c: AjustesContexto) => ajustesWords().contexto[c.id].titulo;
/** A note's state for its card: missing (dashed), empty (nobody reads it) or written. */
const notaClase = (c: AjustesContexto) => (!c.doc_id ? "miss" : !c.markdown.trim() ? "vacia" : "ok");

const LUPA = (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3 3" />
  </svg>
);

/** The band in Ajustes. Ajustes redesign (canvas boards AjDocs, AjDocsBuscar, AjDocsVacia): the notes, a line to the
 *  team, a dashed line to the library; with nobody on the team there are no lines. */
export const DocsProyecto = ({ a, p, docTo }: { a: AjustesRead; p: ProjectLike; docTo: (id: string) => string }) => {
  const w = docsWords();
  const [q, setQ] = useState("");
  const [todos, setTodos] = useState(false);
  const library = a.library ?? [];
  const seats = (p.team ?? []).filter((s, i, all) => all.findIndex((x) => x.role === s.role) === i);
  const found = library.filter((d) => docMatches(d, q));
  // The band stays about one screen tall: the newest pages, and the rest behind «Ver los N» (a search shows all).
  const shown = todos || q.trim() ? found : found.slice(0, LIB_SHOWN);
  return (
    <section className="aj-card" aria-labelledby="ajustes-contexto-h" id="ajustes-contexto" data-ajustes="contexto">
      <div className="aj-card-head">
        <div className="aj-card-tx">
          <h2 id="ajustes-contexto-h" className="aj-h2">
            {w.titulo}
          </h2>
          <p className="aj-lead">{w.texto(p.title)}</p>
        </div>
        <span className="aj-buscar">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={w.buscar} aria-label={w.buscar} data-campo="buscar-doc" />
          {LUPA}
        </span>
      </div>
      <div className="aj-docs-map">
        <div className="aj-docs-notes">
          <span className="aj-label violet">{w.notas}</span>
          {a.context.map((c) => (
            <Link key={c.id} to={docTo(ctxRef(c))} className={cls("aj-doc-card nota", notaClase(c))} data-contexto={c.id} data-existe={c.doc_id ? "1" : "0"}>
              <b>{notaTitulo(c)}</b>
              <span className="peek">{(c.markdown || ajustesWords().contexto[c.id].para).replace(/^#.*\n+/, "")}</span>
              <span className="st">{notaEstado(c, docDay(c.updated_at ?? null))}</span>
            </Link>
          ))}
        </div>
        {seats.length > 0 && (
          <div className="aj-wire" aria-hidden>
            <span className="s" />
          </div>
        )}
        <div className="aj-docs-team">
          <span className="aj-label">{w.equipo}</span>
          {seats.length === 0 ? (
            <p className="aj-p muted">{w.sinEquipo}</p>
          ) : (
            <div className="aj-seats">
              {seats.map((s) => (
                <span key={s.role} className="aj-seat" data-asiento={s.role}>
                  <span className="gl" aria-hidden>
                    {initials(seatLabel(s.role))}
                  </span>
                  <span className="aj-ellipsis">{seatLabel(s.role)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
        {seats.length > 0 && (
          <div className="aj-wire" aria-hidden>
            <span className="d" />
          </div>
        )}
        <div className="aj-docs-lib" data-biblioteca={library.length}>
          <span className="aj-label amber">{w.biblioteca(library.length)}</span>
          {library.length === 0 && <p className="aj-p muted">{w.vacia}</p>}
          {library.length > 0 && shown.length === 0 && <p className="aj-p muted">{w.ninguno(q.trim())}</p>}
          <div className="aj-docs-grid">
            {shown.map((d) => (
              <Link key={d.id} to={docTo(d.id)} className="aj-doc-card" data-doc={d.id}>
                <b>{d.title}</b>
                <span className="peek">{d.first}</span>
                <span className="st">{docDay(d.updated_at).toUpperCase()}</span>
              </Link>
            ))}
            <Link to={docTo("nuevo")} className="aj-doc-add" data-control="nuevo-doc">
              {`+ ${w.nuevo}`}
            </Link>
          </div>
          {!q.trim() && library.length > LIB_SHOWN && (
            <button type="button" className="aj-btn quiet bare" aria-expanded={todos} onClick={() => setTodos((x) => !x)} data-control="ver-biblioteca">
              {todos ? w.verMenos : w.verTodos(library.length)}
            </button>
          )}
        </div>
      </div>
      <div className="aj-docs-key">
        <span>
          <i aria-hidden />
          {w.leyendaNotas}
        </span>
        <span>
          <i className="d" aria-hidden />
          {w.leyendaBiblio}
        </span>
      </div>
    </section>
  );
};

/** The names of a project's things, for a paper's way back (no keys on the screen). */
const namesOf = (p: OrgProject): Map<string, string> =>
  new Map([...(p.tablero?.initiatives ?? []).map((i) => [i.key, i.title] as const), ...(p.tablero?.loose ?? []).map((t) => [t.key, t.title] as const), ...(p.tablero?.done_initiatives ?? []).map((i) => [i.key, i.title] as const)]);

/** The reader: a doc across the whole page. id is a doc id, ctx-<id> for a context note not written yet, or nuevo. */
export const DocLector = ({
  p,
  id,
  back,
  backTo,
  docTo,
  thingTo,
}: {
  p: OrgProject;
  id: string;
  back: "ajustes" | "todo";
  backTo: string;
  docTo: (id: string) => string;
  thingTo: (key: string) => string;
}) => {
  const w = docsWords();
  const navigate = useNavigate();
  const client = useQueryClient();
  const ref = docRefOf(id);
  const aj = useQuery({ queryKey: ["ajustes", p.slug], queryFn: () => api.ajustes(p.slug) });
  const body = useQuery({ queryKey: ["ficha-doc", p.slug, id], queryFn: () => api.projectDoc(p.slug, id), enabled: ref.kind === "doc" });
  const ficha = useFicha(p.slug, true);
  const a = aj.data;
  const ctx = a?.context.find((c) => (ref.kind === "ctx" ? c.id === ref.id : c.doc_id === id)) ?? null;
  const lib = a?.library?.find((d) => d.id === id) ?? null;
  const taskKey = body.data?.task_key ?? null;
  const kind: "ctx" | "lib" | "papel" | "nuevo" = ref.kind === "nuevo" ? "nuevo" : ctx ? "ctx" : taskKey ? "papel" : "lib";
  const editable = kind !== "papel";
  const [edit, setEdit] = useState<{ title: string; text: string } | null>(ref.kind === "nuevo" ? { title: "", text: "" } : null);
  const startEdit = () => setEdit({ title: ctx ? notaTitulo(ctx) : (body.data?.title ?? ""), text: ref.kind === "ctx" ? (ctx?.markdown || ctx?.template || "") : (body.data?.markdown ?? "") });
  // A context note not written yet opens straight into its template.
  if (ref.kind === "ctx" && ctx && !ctx.doc_id && !edit) setEdit({ title: notaTitulo(ctx), text: ctx.template });
  const save = useMutation({
    mutationFn: async (e: { title: string; text: string }) => {
      if (kind === "ctx" && ctx) return api.ajustesContexto(p.slug, ctx.id, ctx.doc_id ? { markdown: e.text, version: ctx.version! } : { markdown: e.text });
      if (kind === "nuevo") return api.ajustesDoc(p.slug, { title: e.title.trim(), markdown: e.text });
      return api.ajustesDoc(p.slug, { title: body.data!.title, markdown: e.text, version: body.data!.version });
    },
    onSuccess: (next, e) => {
      client.setQueryData(["ajustes", p.slug], next);
      void client.invalidateQueries({ queryKey: ["ficha-doc", p.slug] });
      void client.invalidateQueries({ queryKey: ["company-ficha", p.slug] });
      setEdit(null);
      // A new doc, or a note written for the first time, now has an id: the address follows it.
      const made = kind === "nuevo" ? next.library?.find((d) => d.title === e.title.trim())?.id : kind === "ctx" && ref.kind === "ctx" ? next.context.find((c) => c.id === ref.id)?.doc_id : null;
      if (made) navigate(docTo(made), { replace: true });
    },
  });
  const err = save.error ? (save.error instanceof ApiError ? ajustesError(save.error.code, save.error.detail) : ajustesError(null)) : null;

  const fallo = (aj.isError && !a) || body.isError;
  const loading = !a || (ref.kind === "doc" && !body.data);
  const title = kind === "nuevo" ? w.nuevoTitulo : ctx ? notaTitulo(ctx) : (body.data?.title ?? "");
  const markdown = sinTitulo(ref.kind === "ctx" ? (ctx?.markdown ?? "") : (body.data?.markdown ?? ""));
  const names = namesOf(p);
  const thingName = taskKey ? names.get(taskKey) || ficha.data?.ideas.find((i) => i.key === taskKey)?.title || title : "";
  const sibling = taskKey ? (ficha.data?.docs ?? []).filter((d) => d.task_key === taskKey) : [];
  const label = kind === "ctx" ? w.leen : kind === "papel" ? w.papel : w.consultan;
  const labelCls = kind === "ctx" ? "violet" : kind === "papel" ? "" : "amber";
  const updated = ctx?.updated_at ?? lib?.updated_at ?? ficha.data?.docs.find((d) => d.id === id)?.updated_at ?? null;
  const version = ctx?.version ?? body.data?.version ?? null;
  const seats = (p.team ?? []).map((m) => seatLabel(m.role)).filter((r, i, all) => all.indexOf(r) === i);
  const total = (a?.context.length ?? 0) + (a?.library?.length ?? 0) + sibling.length;
  const ix = (to: string, on: boolean, name: string, key: string, falta = false) => (
    <Link key={key} to={to} className={cls("aj-lector-ix", falta && "falta")} aria-current={on ? "page" : undefined} data-doc-ix={key}>
      <span className="aj-ellipsis">{name}</span>
    </Link>
  );
  const indice = (
    <>
      {sibling.length > 0 && (
        <>
          <span className="aj-label">{w.papeles}</span>
          {sibling.map((d) => ix(docTo(d.id), d.id === id, d.title, d.id))}
        </>
      )}
      <span className="aj-label violet">{w.notas}</span>
      {(a?.context ?? []).map((c) => ix(docTo(ctxRef(c)), c === ctx, notaTitulo(c), c.id, !c.doc_id))}
      <span className="aj-label amber">{w.biblioteca(a?.library?.length ?? 0)}</span>
      {(a?.library ?? []).map((d) => ix(docTo(d.id), d.id === id, d.title, d.id))}
      <Link to={docTo("nuevo")} className="aj-lector-nuevo" aria-current={kind === "nuevo" ? "page" : undefined} data-doc-ix="nuevo">
        {`+ ${w.nuevo}`}
      </Link>
    </>
  );
  const quien = (
    <div className="aj-lector-info">
      <div className="aj-lector-who">
        <span className="aj-label">{w.quien}</span>
        {kind === "papel" ? (
          <span className="v">{w.quienPapel(thingName)}</span>
        ) : (
          <>
            <span className="v">{kind === "ctx" ? w.quienNotas : w.quienBiblio}</span>
            {seats.length > 0 && <p className="aj-cap">{seats.join(" · ")}</p>}
          </>
        )}
      </div>
      {version !== null && (
        <div className="aj-lector-who">
          <span className="aj-label">{w.cambio}</span>
          <span className="v">{w.cambioEl(docDay(updated ?? null) || "—", version)}</span>
        </div>
      )}
    </div>
  );
  return (
    <div className={cls("ad-page aj aj-lector", edit && "editing")} data-lector={id} data-lector-kind={kind}>
      <Link to={backTo} className="aj-volver show" data-control={`volver-${back}`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M9.5 3.5 5 8l4.5 4.5" />
        </svg>
        {w.volver(back === "ajustes" ? w.ajustes : w.todo)}
      </Link>
      <div className="aj-lector-cols">
        <nav className="aj-lector-idx" aria-label={w.titulo}>
          {indice}
        </nav>
        {fallo ? (
          <section className="aj-lector-page" role="alert" data-error={w.elDoc}>
            <p className="aj-p">{words(PARTS).readError(w.elDoc)}</p>
            <div className="aj-acts">
              <button type="button" className="aj-btn sec" onClick={() => void (aj.isError ? aj.refetch() : body.refetch())}>
                {words(PARTS).retry}
              </button>
            </div>
          </section>
        ) : loading ? (
          <div className="aj-skel aj-lector-skel" role="status" aria-busy="true" aria-label={w.leyendo} />
        ) : edit ? (
          <>
            <form
              className="aj-lector-page"
              onSubmit={(e) => {
                e.preventDefault();
                if (kind === "nuevo" && !tituloOk(edit.title)) return;
                save.mutate(edit);
              }}
            >
              <span className={cls("aj-label", labelCls)}>{label}</span>
              <h2 className="aj-lector-h">{title}</h2>
              <div className="aj-lector-split">
                <div className="aj-lector-write">
                  <span className="aj-label">{w.escribes}</span>
                  <label className="aj-field">
                    <span className="aj-label">{w.tituloCampo}</span>
                    <input className={cls("aj-input", kind !== "nuevo" && "solo", kind === "nuevo" && edit.title.trim() !== "" && !tituloOk(edit.title) && "mal")} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} readOnly={kind !== "nuevo"} placeholder={w.tituloEjemplo} maxLength={120} data-campo="titulo-doc" />
                  </label>
                  {kind === "nuevo" && edit.title.trim() !== "" && !tituloOk(edit.title) && (
                    <p className="aj-aviso" role="alert">
                      {w.tituloMal}
                    </p>
                  )}
                  <label className="aj-field grow">
                    <span className="aj-label">{w.textoCampo}</span>
                    <textarea className="aj-input mono area aj-lector-area" rows={12} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} placeholder={w.textoEjemplo} spellCheck={false} data-campo="texto-doc" />
                  </label>
                </div>
                <div className="aj-lector-preview" aria-label={w.asi}>
                  <span className="aj-label">{w.asi}</span>
                  <div className="aj-lector-box">
                    <div className="aj-md">{edit.text.trim() ? <Markdown remarkPlugins={[remarkGfm]}>{sinTitulo(edit.text)}</Markdown> : <p className="aj-p dim">{w.sinTexto}</p>}</div>
                  </div>
                </div>
              </div>
              <p className="aj-cap">{kind === "ctx" ? w.notaNotas : kind === "nuevo" ? w.notaNuevo : w.notaBiblio}</p>
              {err && (
                <p className="aj-falla" role="alert">
                  {err}
                </p>
              )}
              <div className="aj-acts">
                <button type="submit" className="aj-btn white" disabled={save.isPending || (kind === "nuevo" && !tituloOk(edit.title))} data-control="guardar-doc">
                  {save.isPending ? w.guardando : w.guardar}
                </button>
                {/* Cancel on a new doc, or on a note not written yet, goes back to Ajustes; else it leaves editing. */}
                <button type="button" className="aj-btn quiet" onClick={() => (save.reset(), kind === "nuevo" || (ref.kind === "ctx" && !ctx?.doc_id) ? navigate(backTo) : setEdit(null))} data-control="cancelar-doc">
                  {w.cancelar}
                </button>
              </div>
            </form>
            <aside className="aj-lector-margin" aria-label={w.sobre}>
              {quien}
            </aside>
          </>
        ) : (
          <>
            <article className="aj-lector-page" aria-label={title}>
              <span className={cls("aj-label", labelCls)}>{label}</span>
              <h2 className="aj-lector-h">{title}</h2>
              <div className="aj-md" data-doc-body tabIndex={0} role="region" aria-label={title}>
                {markdown.trim() ? <Markdown remarkPlugins={[remarkGfm]}>{markdown}</Markdown> : <p className="aj-p dim">{w.sinTexto}</p>}
              </div>
            </article>
            <aside className="aj-lector-margin" aria-label={w.sobre}>
              <div className="aj-acts">
                {editable && (
                  <button type="button" className="aj-btn white" onClick={startEdit} data-control="editar-doc">
                    {w.editar}
                  </button>
                )}
                {kind === "papel" && taskKey && (
                  <Link className="aj-btn white" to={thingTo(taskKey)} data-control="ver-cosa">
                    {w.verla}
                  </Link>
                )}
                <Link className="aj-btn quiet" to={backTo}>
                  {w.cerrar}
                </Link>
              </div>
              {quien}
            </aside>
          </>
        )}
        {/* On the phone the index folds under the page. */}
        <details className="aj-lector-todos">
          <summary>
            {w.todos(total)}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m4 6 4 4 4-4" />
            </svg>
          </summary>
          <div className="aj-lector-todos-in">{indice}</div>
        </details>
      </div>
    </div>
  );
};
