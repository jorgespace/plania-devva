// PLA-I94-5 (PLA-IDEA44, canvas pass 2): a step's page inside the initiative ficha, and the Docs page.
// The step: its head («Paso 2 de 4 · PR #306 · abierto · 50 min», its title, its state chip); on the left what makes it
// done («Listo cuando»), how to try it («Para probarlo») and where its time went; on the right its Probador photos (a
// numbered list, the large photo with its address, Antes / Después), or why it has none and how it was verified.
// When the step waits on the owner: Aceptar el paso, Pedir cambios, Preguntar and «Abrir la copia de prueba ↗», the
// same calls as the delivery card (entrega.tsx: acts.decisions.decide, Ajuste, api.preguntar, the live copy).
// Docs: every doc of the initiative, who wrote it, its version and its time, opening the full-page reader.
// PasoEnSuIniciativa: the old step address (ver=paso) of a step that belongs to an initiative lands on this page.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import { api, type EntregaRead, type OrgProject, type VivoRead } from "@/lib/api";
import { copiaControl } from "@/lib/copia-vivo";
import { acceptWords } from "@/lib/evidencia";
import { words } from "@/lib/i18n";
import { arranqueAviso } from "@/lib/arranque";
import { FICHA_PASO_WORDS } from "@/lib/ficha-paso-words";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { holdView } from "@/lib/al-final";
import { docsOf, pasoOf, pasoParent, sinFotosOf, turnoOf, type PasoView } from "@/lib/ficha-paso";
import { fotosCambioWords } from "@/lib/fotos-cambio";
import { FotosCambio } from "./fotos-cambio";
import { stepsOf } from "@/lib/ficha-texto";
import { Enlazado } from "./ficha-texto";
import { pasoKey } from "@/lib/ficha-riel";
import type { TaskDetail } from "@/lib/types";
import { Ajuste } from "./ajuste";
import { Aqui } from "./aqui";
import { isDelivery, waitingOn } from "@/lib/aqui";
import { deliveryFor, planWaits } from "@/lib/etapas";
import { PASO_FICHA_WORDS } from "@/lib/paso-ficha-words";
import { PALANCA } from "@/lib/corriente-parts-words";
import { useProbadorRead } from "./reads";
import { GastoCard } from "./gasto";
import type { FichaPageProps } from "./ficha-page";
import { Fallo, falloText } from "./ficha-fallo";
import { LoQueAlcanza } from "./lo-que-alcanza";

const say = () => words(FICHA_PASO_WORDS);

// ---- the step page

// PLA-I106-2: no card scrolls any more (the page does), so none is a tab stop of its own. note: what sits beside the
// caption in plain type («1 de 3 comprobados»).
export const Card = ({ title, note, children, className = "" }: { title: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`fs-card ${className}`}>
    <h4 className="fi-mono fi-num fs-h">
      {title}
      {note && <span className="fs-count">{note}</span>}
    </h4>
    {children}
  </section>
);

export const Tiempo = ({ v }: { v: PasoView }) => {
  const w = say();
  return (
    <Card className="fs-time" title={w.tiempo} note={v.time}>
      {v.bars.length ? (
        <>
          <div className="fs-bar" role="img" aria-label={v.bars.map((b) => `${b.label} ${b.text}`).join(", ")}>
            {v.bars.map((b) => (
              <i key={b.tramo} className={`fs-seg ${b.tramo}`} style={{ width: `${b.pct}%` }} />
            ))}
          </div>
          <ul className="fs-legend">
            {v.bars.map((b) => (
              <li key={b.tramo} className="fs-leg">
                <i className={`fs-sw ${b.tramo}`} aria-hidden />
                {b.label} · {b.text}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="fs-muted">{w.noTiempo}</p>
      )}
    </Card>
  );
};

/** The owner's turn on a step: the delivery card's calls, here. */
const Turno = ({ p, v, acts, decisions, copia }: { p: OrgProject; v: PasoView; acts: FichaPageProps["acts"]; decisions: FichaPageProps["decisions"]; copia: ReactNode }) => {
  const w = say();
  const [open, setOpen] = useState<"cambios" | "preguntar" | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<"ok" | "bad" | null>(null);
  // The decision with its state, open or just answered (withActed), so the page never says «sin entrega» right after.
  const turno = turnoOf(v.key, acts.decisions.withActed(decisions));
  const dl = turno?.d ?? null;
  const accept = dl?.actions.find((a): a is "fusionar" | "aceptar" => a === "fusionar" || a === "aceptar");
  const asked = waitingOn(v.key, decisions).some((x) => !isDelivery(x));
  const busy = !!dl && acts.decisions.busy?.id === dl.id;
  const error = dl ? acts.decisions.errors[dl.id] : null;
  const ask = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try {
      await api.preguntar(p.slug, v.key, t);
      setText("");
      setOpen(null);
      setSent("ok");
    } catch {
      setSent("bad");
    } finally {
      setSending(false);
    }
  };
  // PLA-303: it goes into the test copy by itself: no Aceptar, the line says so (and what it still waits on).
  if (turno?.state === "sola")
    return (
      <div className="fs-acts" data-paso-turno="sola">
        <p className="fs-ok" role="status">
          {w.entraSola(turno.d.sola?.motivo ?? null)}
        </p>
        <span className="fs-gap" />
        {copia}
      </div>
    );
  if (turno && turno.state !== "open")
    return (
      <div className="fs-acts" data-paso-turno={turno.state}>
        <p className={turno.state === "accepted" ? "fs-ok" : "fs-muted"} role="status">
          {turno.state === "accepted" ? w.aceptado : w.cambiosPedidos}
        </p>
        <span className="fs-gap" />
        {copia}
      </div>
    );
  return (
    <>
      {/* PLA-I106-6: why Aceptar is off is written above it, not only in its tooltip. */}
      {accept && dl?.hold && (
        <p className="fs-hold" id={`paso-espera-${v.key}`} data-espera-por>
          {dl.hold}
        </p>
      )}
      <div className="fs-acts" data-paso-turno={dl ? "entrega" : "sin-entrega"}>
        {accept && dl ? (
          <button type="button" className={dl.hold ? "fs-b" : "fs-b amber"} disabled={busy || !!dl.hold} title={dl.hold ? undefined : acceptWords(dl).aria} aria-label={acceptWords(dl).aria} aria-describedby={dl.hold ? `paso-espera-${v.key}` : undefined} onClick={() => acts.decisions.decide(dl, { action: accept }, "aceptar")} data-control="paso-aceptar" data-action={accept}>
            <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
              <path d="M2.5 7.5 5.5 10.5 11.5 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {busy && acts.decisions.busy?.key === "aceptar" ? w.aceptando : w.aceptar}
          </button>
        ) : (
          // PLA-296: a question waits instead (its card is above): no «su entrega ya no está abierta».
          !dl && !asked && <span className="fs-muted">{w.sinEntrega}</span>
        )}
        {dl?.actions.includes("cambios") && (
          <button type="button" className="fs-b" aria-expanded={open === "cambios"} disabled={busy} onClick={() => setOpen(open === "cambios" ? null : "cambios")} data-control="paso-cambios">
            {w.cambios}
          </button>
        )}
        <button type="button" className="fs-b" aria-expanded={open === "preguntar"} onClick={() => (setSent(null), setOpen(open === "preguntar" ? null : "preguntar"))} data-control="paso-preguntar">
          {w.preguntar}
        </button>
        <span className="fs-gap" />
        {copia}
      </div>
      {/* PLA-I106-2: a form opens under the button that opened it. */}
      {open === "cambios" && dl && (
        // A dialog, as Resumen's: Esc inside it closes the form, never the whole ficha.
        <div
          className="fs-form"
          role="dialog"
          aria-label={w.cambios}
          data-paso-form="cambios"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(null);
          }}
        >
          <Ajuste d={dl} acts={acts} onDone={() => setOpen(null)} />
        </div>
      )}
      {open === "preguntar" && (
        <form className="fs-form fs-ask" onSubmit={(e) => void ask(e)} data-paso-form="preguntar">
          {/* Canvas «El paso y la entrega», PasoPreguntar: the question it asks above the line. */}
          <label className="fs-ask-l" htmlFor={`paso-pregunta-${v.key}`}>
            {w.preguntaPlaceholder}
          </label>
          <input id={`paso-pregunta-${v.key}`} className="cor-input fs-ask-in" value={text} maxLength={1000} placeholder={w.preguntaPlaceholder} aria-label={w.preguntaLabel} onChange={(e) => setText(e.target.value)} autoFocus />
          <button type="submit" className="fs-b" disabled={sending || !text.trim()} data-control="paso-enviar-pregunta">
            {w.enviar}
          </button>
          <button type="button" className="fs-b quiet" onClick={() => setOpen(null)}>
            {w.cancelar}
          </button>
        </form>
      )}
      {(error || sent) && (
        <p className={`fs-note ${error || sent === "bad" ? "bad" : "ok"}`} role={error || sent === "bad" ? "alert" : "status"}>
          {error || (sent === "ok" ? w.preguntado : w.noPregunta)}
        </p>
      )}
    </>
  );
};

const join = (base: string, path: string | null) => base.replace(/\/+$/, "") + (path ? (path.startsWith("/") ? path : `/${path}`) : "");

/** «Abrir la copia de prueba ↗»: a plain link once the copy answers (signed in when it can be); else the control that
 *  turns it on, as the delivery card's «Pruébala en vivo» does. */
const Copia = ({ p, k, entrega, path, refetch }: { p: OrgProject; k: string; entrega: EntregaRead | null; path: string | null; refetch: () => void }) => {
  const w = say();
  const [vivo, setVivo] = useState<VivoRead | null>(null);
  const [starting, setStarting] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const live = entrega?.phase === "live";
  useEffect(() => {
    if (!live) return;
    let gone = false;
    void api
      .vivoEstado(p.slug)
      .then((x) => !gone && x.vivo?.url && setVivo(x.vivo))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [live, p.slug]);
  const c = copiaControl({ live: entrega, vivo, path, askedAt: null, now: 0 });
  const href = c.kind === "link" ? c.href : live && entrega?.url ? join(entrega.url, path) : null;
  if (href)
    return (
      <a className="fs-link" href={href} target="_blank" rel="noopener noreferrer" data-control="paso-copia">
        {w.copia}
      </a>
    );
  const on = async () => {
    setStarting(true);
    setFallo(null);
    try {
      await api.entregaEncender(p.slug, k);
    } catch (e) {
      // PLA-I106-6: said here, with «Reintentar» (the probador read still says how the copy is).
      setFallo(falloText(e, w.copiaFallo));
    } finally {
      setStarting(false);
      refetch();
    }
  };
  const wait = starting || entrega?.phase === "starting";
  if (fallo && !wait) return <Fallo text={fallo} onRetry={() => void on()} control="paso-copia" />;
  return (
    <button type="button" className="fs-link" disabled={wait} onClick={() => void on()} data-control="paso-copia-encender">
      {wait ? w.copiaEncendiendo : w.copiaEncender}
    </button>
  );
};

// strip (PLA-I106-2): the step has no photos to show, so this is one line across the page («Sin fotos», why, and the
// step's actions on the same row), not a box beside the text.
export const Fotos = ({ p, v, acts, decisions, strip }: { p: OrgProject; v: PasoView; foto?: number | undefined; acts: FichaPageProps["acts"]; decisions: FichaPageProps["decisions"]; strip: boolean }) => {
  const w = say();
  // A step not started has nothing to photograph: no read.
  const asks = v.icon !== "todo";
  const read = useProbadorRead(p.slug, asks ? v.key : null);
  const r = read.data;
  // PLA-I109-3: «Fotos del cambio»: the builder's own photos of the delivered commit, framed on the part that changed.
  const mira = r?.mira ?? [];
  const none = !mira.length;
  const reading = asks && read.isPending;
  const why = none && !reading ? sinFotosOf(r, v, { error: read.isError, note: deliveryFor(v.key, decisions ?? [])?.photos_note ?? null }) : null;
  const copia = <Copia p={p} k={v.key} entrega={r?.entrega ?? null} path={mira[0]?.path ?? null} refetch={() => void read.refetch()} />;
  return (
    <section className={`fs-card fs-fotos${strip ? " strip" : ""}`} aria-label={w.fotosTitle} data-fotos={mira.length}>
      <div className="fs-fh">
        <h4 className="fs-ft">{reading ? w.fotosTitle : none ? w.sinFotos : fotosCambioWords().title}</h4>
      </div>
      {!none ? (
        <div className="fs-cambio" data-fotos-cambio={mira.length}>
          <FotosCambio fotos={mira} compact />
        </div>
      ) : (
        <div className="fs-none" data-sin-fotos={reading ? "leyendo" : ""}>
          {reading ? (
            <p className="fs-muted" role="status">
              {w.readingPhotos}
            </p>
          ) : (
            why && (
              <>
                <p className="fs-why">
                  <Enlazado text={why.why} />
                </p>
                {why.how && (
                  <p className="fs-how">
                    <Enlazado text={why.how} />
                  </p>
                )}
              </>
            )
          )}
        </div>
      )}
      {/* PLA-303: a step going in by itself is no longer «te toca» on the rail; its line still shows here. */}
      {(v.waits || turnoOf(v.key, decisions)?.state === "sola") && <Turno p={p} v={v} acts={acts} decisions={decisions} copia={copia} />}
      {/* PLA-303: it went into the test copy by itself; nobody clicked Aceptar. */}
      {!v.waits && v.sola && (
        <div className="fs-acts" data-paso-sola>
          <p className="fs-ok" role="status">
            {v.sola}
          </p>
        </div>
      )}
    </section>
  );
};

/** «Listo cuando»: the step's checks, each with its state, and how many are proved. PLA-I106-5: shared with the loose
 *  step's ficha; after(j) is what it adds at the end of check j (the owner's «eximir»), empty what it says with none. */
export const ListoCard = ({ v, reading, after, empty, foot }: { v: PasoView; reading: boolean; after?: (j: number) => ReactNode; empty?: string; foot?: ReactNode }) => {
  const w = say();
  return (
          <Card className="fs-listo" title={w.listo} note={v.count ? w.comprobados(v.count.done, v.count.total) : null}>
            {v.listo.length === 0 ? (
              <p className="fs-muted">{reading ? w.readingTask : (empty ?? w.noListo)}</p>
            ) : v.listo.length === 1 && v.listo[0]!.done === null ? (
              <p className="fs-text">
                <Enlazado text={v.listo[0]!.text} />
              </p>
            ) : (
              <ul className="fs-checks">
                {v.listo.map((c, j) => (
                  <li key={j} className={`fs-check${c.done ? " done" : ""}${c.waived !== undefined ? " waived" : ""}`} data-waived={c.waived !== undefined ? "" : undefined}>
                    <i className="fs-tick" aria-hidden />
                    <span className="fs-check-t">
                      <Enlazado text={c.text} />
                    </span>
                    {/* PLA-I101-5: let go without proof; never the green of a done check. */}
                    {c.waived !== undefined && <span className="fs-waived">{c.waived ? w.waivedWhy(c.waived) : w.waived}</span>}
                    {c.waiting && <span className="fs-waived" data-waiting-photos>{w.waitingPhotos}</span>}
                    {after?.(j)}
                  </li>
                ))}
              </ul>
            )}
            {foot}
          </Card>
  );
};

/** «Para probarlo»: several sentences, lines or a written numbering read as numbered steps (PLA-I106-2). */
export const ProbarCard = ({ v, empty }: { v: PasoView; empty?: string }) => {
  const w = say();
  const probar = stepsOf(v.probar);
  return (
          <Card className="fs-probar" title={w.probar}>
            {probar.length > 1 ? (
              <ol className="fs-steps" data-pasos={probar.length}>
                {probar.map((x, j) => (
                  <li key={j} className="fs-step">
                    <span className="fs-step-t">
                      <Enlazado text={x} />
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className={probar.length ? "fs-text" : "fs-muted"}>{probar.length ? <Enlazado text={probar[0]!} /> : (empty ?? w.noProbar)}</p>
            )}
          </Card>
  );
};

const Paso = ({ props, k }: { props: FichaPageProps; k: string }) => {
  const { p, d, riel, head, acts, decisions, hint, compact } = props;
  // The ticket's checks, the read the old step ficha uses. PLA-I106-2: always read: the step's own checks, each with
  // its state, are what «Listo cuando» shows; the plan's paragraph stands in while they load or when there are none.
  const known = riel.steps.some((x) => x.key === k);
  const tq = useQuery({ queryKey: ["task", p.slug, k], queryFn: () => api.task(p.slug, k), enabled: known, refetchInterval: 15_000 });
  const t = tq.data as TaskDetail | undefined;
  // PLA-I101-5: the sample's ways to try it, when the plan gives none (the same read the photos use).
  const pr = useProbadorRead(p.slug, known ? k : null);
  const v = pasoOf(d, riel, k, t ? t.checks : null, props.fmt, pr.data?.muestra?.pasos ?? null);
  // PLA-I106-2: the photos stay in view right under the page's head, whatever its height (a title of two lines).
  const box = useRef<HTMLDivElement | null>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const head = box.current?.parentElement?.querySelector<HTMLElement>(":scope > .fi-ph");
    if (!head) return;
    const measure = () => setTop(Math.ceil(head.getBoundingClientRect().height) + 4);
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(head);
    return () => ro?.disconnect();
  }, [k]);
  if (!v) return <Gone props={props} />;
  // The same read Fotos makes: a step not started has nothing to photograph, and neither has one whose read is empty.
  const strip = v.icon === "todo" || !pr.data?.mira?.length;
  // PLA-301: the initiative was never started: no agent takes this step until the owner does, and he starts it here.
  const onBoard = (p.tablero?.initiatives ?? []).flatMap((i) => i.tickets).find((x) => x.key === v.key);
  const sinArranque = onBoard ? planWaits(onBoard) : null;
  const fallo = arranqueAviso(onBoard);
  // PLA-I108-6 (browser pass): why the automatic accept stopped on this step. It was drawn only on a loose step's page
  // (paso-ficha.tsx), and the steps the product owner approves under «Al final» are an initiative's. A wait that ended
  // (the step is accepted, landed, or goes in by itself) is no longer news.
  const espera = t ? holdView(t.accept_holds, props.fmt, ["Merged", "Released", "Done"].includes(t.status) || v.icon === "ok" || !!turnoOf(v.key, decisions)?.d.sola?.entra) : null;
  return (
    <>
      {head(v.title, { eye: v.eye, chip: v.chip.text ? v.chip : null })}
      {espera && (
        <p className="fu-line fu-espera" role="note" data-espera-sola={espera.more ? "varias" : "una"} title={espera.more ?? undefined}>
          <span className="fi-mono fu-espera-cap">{espera.cap}</span> {espera.reason} <span className="fi-mono">{espera.at}</span>
        </p>
      )}
      {/* PLA-349: the step's start failed: why, and what fixes it (it was only in Historial). */}
      {fallo && (
        <p className="fu-line fu-espera" role="note" data-paso-arranque={v.key}>
          <span className="fi-mono fu-espera-cap">{fallo.cap}</span> {fallo.text} {fallo.at && <span className="fi-mono">{`(${props.fmt(fallo.at)})`}</span>}
        </p>
      )}
      {sinArranque && (
        <div className="fs-acts" data-paso-turno="sin-arranque">
          <p className="fs-muted" role="status">
            {words(PASO_FICHA_WORDS).planWaits}
          </p>
          <span className="fs-gap" />
          <button type="button" className="fs-b amber" disabled={acts.busy === `empezar-${sinArranque}`} onClick={() => acts.empezar(p.slug, sinArranque)} data-control="paso-empezar-iniciativa">
            {words(PALANCA).start}
          </button>
        </div>
      )}
      {/* PLA-296: a question on this step is answered here; its delivery keeps the Turno row below. */}
      <Aqui p={p} k={v.key} decisions={decisions} acts={acts} asksOnly frame />
      <div className={`fs${compact ? " compact" : ""}${strip ? " nofotos" : ""}`} ref={box} style={top !== null ? ({ "--fs-top": `${top}px` } as CSSProperties) : undefined} data-paso={v.key} data-turno={v.waits ? "you" : undefined}>
        <div className="fs-left">
          <ListoCard v={v} reading={tq.isPending} />
          <ProbarCard v={v} />
          {/* PLA-I111-5: the parts of the app the step reaches, once the step's read carries the map (PLA-I111-4). */}
          <LoQueAlcanza alcance={t?.alcance} />
          {/* PLA-I106-2: time and spend side by side; they stack when the column is narrow. */}
          <div className="fs-duo">
            <Tiempo v={v} />
            {/* PLA-I96-3: what the step spent, the runs behind a click. */}
            <GastoCard slug={p.slug} k={v.key} />
          </div>
        </div>
        <Fotos key={v.key} p={p} v={v} foto={hint.foto} acts={acts} decisions={decisions} strip={strip} />
      </div>
    </>
  );
};

/** PLA-I106-2: the open page is a step this initiative no longer has (taken out of the plan, moved, an old link):
 *  one card that says so, with the way back. */
const Gone = ({ props }: { props: FichaPageProps }) => {
  const w = say();
  return (
    <>
      {props.head(w.yaNoEsta, { eye: w.yaNoEstaEye })}
      <section className="fs-card fs-gone" role="status" data-paso-ausente>
        <p className="fs-text">{w.yaNoEstaWhy}</p>
        <button type="button" className="fs-b" onClick={() => props.go("resumen")} data-control="paso-volver-resumen">
          {w.volverResumen}
        </button>
      </section>
    </>
  );
};

export const PasoPage = (props: FichaPageProps) => {
  const k = pasoKey(props.page);
  return k ? <Paso key={k} props={props} k={k} /> : null;
};

// ---- Docs

export const DocsPage = ({ d, head, links, fmt }: FichaPageProps) => {
  const w = say();
  const docs = docsOf(d);
  return (
    <>
      {head(words(FICHA_RIEL_WORDS).titles.docs, { eye: w.docsEye(docs.length) })}
      {docs.length ? (
        <ul className="fh-card fh-docs">
          {docs.map((x) => (
            <li key={x.id} className="fh-di">
              <Link className="fh-doc" to={links.doc(x.id)} data-control={`ficha-doc-${x.id}`}>
                <svg className="fh-doc-ic" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
                  <path d="M3.5 1.5h5l2.5 2.5v8.5h-7.5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                </svg>
                <b className="fh-doc-t">{x.title}</b>
                <span className="fh-doc-m">{[x.stop, x.who, x.version ? w.version(x.version) : null, x.at ? fmt(x.at) : null].filter(Boolean).join(" · ")}</span>
                <span className="fh-read">{w.leer}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fh-empty">{w.noDocs}</p>
      )}
    </>
  );
};

// ---- old step links

/** ver=paso of a step that belongs to an initiative opens the initiative's ficha at the step's page (to(parent) is that
 *  address); a loose ticket keeps the old step ficha (children). The board says it at once; a step off the board
 *  (a closed initiative) is known once its ticket is read. */
export const PasoEnSuIniciativa = ({ p, k, to, children }: { p: OrgProject; k: string; to: (parent: string) => string; children: ReactNode }) => {
  const board = pasoParent(k, p.tablero);
  const q = useQuery({ queryKey: ["task", p.slug, k], queryFn: () => api.task(p.slug, k), enabled: !board, refetchInterval: 15_000 });
  const t = q.data as TaskDetail | undefined;
  const parent = board ?? (t && t.kind === "ticket" ? (t.parent_key ?? null) : null);
  if (parent) return <Navigate replace to={to(parent)} />;
  return <>{children}</>;
};

