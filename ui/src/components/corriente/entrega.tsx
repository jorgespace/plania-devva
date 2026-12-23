// PLA-I62-4: a delivery's review (board B4). PLA-I109-3: the builder's photos of the change, framed on the part that
// changed (FotosCambio), pins on a picture (Señalar algo) that go with Pedir ajuste, a question for Taller, and behind
// Más: Señalar algo and Pruébala en vivo (its own copy).
// Right: the decision (Aceptar, Pedir ajuste), «Se aprueba sola» and why it did not, the evidence (what changes,
// tests, the separate review with its PR, what is published) and the pins. The calls are /ceo's.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Decision, type Marca, type OrgProject, type ProbadorQA, type VivoRead } from "@/lib/api";
import { copiaControl, ENTER_POLL_MS, openBlank, sendTab } from "@/lib/copia-vivo";
import { acceptWords, evidenceView, MARK_MAX } from "@/lib/evidencia";
import { probadorWords, siAceptas } from "@/lib/probador";
import type { CorrienteActs } from "./acts";
import { Ajuste } from "./ajuste";
import { FotosCambio } from "./fotos-cambio";
import { Btn, Label, You } from "./parts";
import { PARTS } from "@/lib/corriente-parts-words";
import { AutoSwitches } from "./pendiente";
import { useProbadorRead, useQaRead } from "./reads";
import { useQuery } from "@tanstack/react-query";
import { words } from "@/lib/i18n";
import { ENTREGA_WORDS } from "@/lib/entrega-words";
import { paradaOf, PARADA_WORDS } from "@/lib/parada";
import { PeState } from "./pe-parts";
import { PE_WORDS } from "@/lib/pe-words";

const W = probadorWords();

export const Entrega = ({ p, d, acts, back }: { p: OrgProject; d: Decision; acts: CorrienteActs; back: string }) => {
  const w = words(ENTREGA_WORDS);
  const read = useProbadorRead(p.slug, d.ref);
  const qa = useQaRead(p.slug, d.ref);
  const r = read.data;
  // PLA-127: an icons change shows on no page; its images are shown as they land in the repo.
  const imgs = useQuery({ queryKey: ["probador-imagenes", p.slug, d.ref], queryFn: () => api.probadorImagenes(p.slug, d.ref!), enabled: !!d.ref, staleTime: 30_000 });
  const files = imgs.data?.files ?? [];
  const imgUrl = (lado: "antes" | "despues", path: string) => `/api/projects/${encodeURIComponent(p.slug)}/probador/${encodeURIComponent(d.ref!)}/imagen?lado=${lado}&path=${encodeURIComponent(path)}`;
  // PLA-79: a held delivery (missing photos, a red check…) looked acceptable: a white «Aceptar» that did nothing. The
  // hold now leads like a blind sample: «Pedir ajuste» first, the reason said as a reason.
  const held = !!d.hold;
  // PLA-I101-5
  const parada = paradaOf(d);
  const pw = words(PARADA_WORDS);
  // PLA-I109-3: «Fotos del cambio»: the builder's own photos of the delivered commit, framed on the part that changed.
  const fotos = r?.mira ?? [];
  const [pins, setPins] = useState<Marca[]>([]);
  const [pinning, setPinning] = useState(false);
  const [more, setMore] = useState(false);
  const [ajuste, setAjuste] = useState(false);
  const [ask, setAsk] = useState("");
  const [asked, setAsked] = useState<ProbadorQA[]>([]);
  const [asking, setAsking] = useState(false);
  const [live, setLive] = useState(r?.entrega ?? null);
  const [starting, setStarting] = useState(false);
  const [vivo, setVivo] = useState<VivoRead | null>(null);
  // PLA-274: when «Pruébala en vivo» was asked (null: not yet) and the clock that ends «Entrando…».
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const tabRef = useRef<ReturnType<typeof openBlank>>(null);
  // Canvas «El paso y la entrega», MovilEntrega: on a phone «Tu decisión» is a sheet at the foot; its height lifts the
  // floating Pedir above it and leaves room under the photos (paso-night.css reads --pe-sheet).
  const sheetRo = useRef<ResizeObserver | null>(null);
  const sheetRef = (el: HTMLElement | null) => {
    sheetRo.current?.disconnect();
    sheetRo.current = null;
    const root = document.documentElement;
    if (!el || typeof ResizeObserver === "undefined") return void root.style.removeProperty("--pe-sheet");
    sheetRo.current = new ResizeObserver(() => root.style.setProperty("--pe-sheet", `${Math.round(el.getBoundingClientRect().height)}px`));
    sheetRo.current.observe(el);
  };
  useEffect(() => setLive(r?.entrega ?? null), [r?.entrega]);
  // PLA-91 (guided test PLA-86, F-14): the copy was live in seconds but the card said «Encendiendo la copia…» until a
  // reload. While it starts, the card asks every 2 s; it stops once the copy is live or failed.
  useEffect(() => {
    if (live?.phase !== "starting") return;
    const t = setInterval(() => {
      void api
        .entregaEstado(p.slug)
        .then((x) => x.entrega && setLive(x.entrega))
        .catch(() => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [live?.phase, p.slug]);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const onDown = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && setMore(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMore(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [more]);

  const ev = evidenceView(qa.data, d);
  const accept = d.actions.find((a) => a === "fusionar" || a === "aceptar");
  const busy = acts.decisions.busy?.id === d.id;
  const error = acts.decisions.errors[d.id];
  const pinsHere = pins.map((m, i) => ({ vista: m.vista, width: m.width, x: m.x, y: m.y, n: i + 1 }));
  const addPin = (pin: { vista: string; width: "desktop" | "phone"; x: number; y: number }) => {
    setPins((l) => [...l, { ...pin, note: "" }]);
    setPinning(false);
  };
  const qas = [...(r?.preguntas ?? []), ...asked.filter((a) => !(r?.preguntas ?? []).some((q) => q.id === a.id))];
  const send = async () => {
    const t = ask.trim();
    if (!t || !d.ref) return;
    setAsking(true);
    try {
      const out = await api.preguntar(p.slug, d.ref, t);
      setAsked((x) => [...x, { id: out.id, text: t, at: new Date().toISOString(), answer: null }]);
      setAsk("");
    } catch {
      // nothing was sent; the button stays
    } finally {
      setAsking(false);
    }
  };
  const encender = async () => {
    if (!d.ref) return;
    setStarting(true);
    try {
      setLive((await api.entregaEncender(p.slug, d.ref)).entrega);
    } catch {
      setLive((x) => (x ? { ...x, phase: "failed" } : x));
    } finally {
      setStarting(false);
    }
  };
  // PLA-111 (guided test PLA-86, F-33): «Pruébala en vivo» took two clicks, the first only got the address. The tab
  // opens inside the click (so the browser allows it) and goes to the copy once its address is known; where no tab
  // can open, the link stays on the card as before.
  // PLA-274: a blocked popup (window.open gave null, or threw) and a slow answer left the control on «Entrando…» for
  // minutes. While asked, the card also reads whether the signed-in copy already answers (every ENTER_POLL_MS), stops
  // waiting after ENTER_WAIT_MS, and then shows a plain link: the signed-in address, or the copy's own (copiaControl).
  const abrir = async () => {
    const tab = openBlank(typeof window !== "undefined" ? window.open.bind(window) : undefined);
    tabRef.current = tab;
    setVivo(null);
    setAskedAt(Date.now());
    setNow(Date.now());
    try {
      const got = (await api.vivo(p.slug)).vivo;
      setVivo((had) => (had?.url ? had : got));
      sendTab(tabRef.current, got.url ? got.url + (path ?? "") : null);
    } catch {
      sendTab(tabRef.current, null);
      setVivo((had) => (had?.url ? had : { url: null, local_url: null, tailnet: false, signed_in: false, user: null, error: w.liveFailed, hint: null }));
    } finally {
      tabRef.current = null;
    }
  };
  const path = fotos[0]?.path ?? null;
  const control = copiaControl({ live, vivo, path, askedAt, now });
  const opening = control.kind === "entering";
  useEffect(() => {
    if (!opening) return;
    const t = setInterval(() => {
      setNow(Date.now());
      void api
        .vivoEstado(p.slug)
        .then((x) => {
          if (!x.vivo?.url) return;
          setVivo(x.vivo);
          sendTab(tabRef.current, x.vivo.url + (path ?? ""));
          tabRef.current = null;
        })
        .catch(() => undefined);
    }, ENTER_POLL_MS);
    return () => clearInterval(t);
  }, [opening, p.slug, path]);
  // Review fix (PLA-274): when the wait ends on the copy's own address, the tab opened inside the click goes there
  // too, instead of staying blank until the slow sign-in answers (or forever, if it never does).
  const fallbackHref = control.kind === "link" && !control.signed ? control.href : null;
  useEffect(() => {
    if (opening || !tabRef.current) return;
    sendTab(tabRef.current, fallbackHref);
    tabRef.current = null;
  }, [opening, fallbackHref]);
  // PLA-274: a copy already signed in (asked earlier, or from another tab) is a link straight away.
  const copyOn = live?.phase === "live";
  useEffect(() => {
    if (!copyOn) return;
    let gone = false;
    void api
      .vivoEstado(p.slug)
      .then((x) => !gone && x.vivo?.url && setVivo((had) => had ?? x.vivo))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [copyOn, p.slug]);
  const liveUrl = control.kind === "link" ? control.href : null;
  const pr = (d.links ?? []).find((l) => l.kind === "pr")?.ref ?? ev.pr;

  const stage = () => {
    if (read.isPending) return <div className="cor-skel" style={{ position: "absolute", inset: 0 }} role="status" aria-busy="true" aria-label={w.readingPhotos} />;
    if (read.isError)
      return (
        <PeState tone="red" icon="warn" title={words(PE_WORDS).readTitle(w.thePhotos)} text={words(PE_WORDS).asleep} className="cor-entrega-error">
          <button data-pe-icon="refresh" type="button" className="pe-btn" onClick={() => void read.refetch()}>
            {words(PARTS).retry}
          </button>
        </PeState>
      );
    if (!fotos.length && files.length > 0)
      return (
        <div className="cor-imgs" data-stage="imagenes">
          <div className="cor-imgs-h">
            <b>{w.imagesTitle(files.length)}</b>
            <span className="cor-text">{w.imagesLead}</span>
          </div>
          <ul>
            {files.map((f) => (
              <li key={f.path} data-estado={f.estado}>
                <code>{f.path}</code>
                <span className="cor-imgs-st">{w.imageState[f.estado]}</span>
                <div className="cor-imgs-pair">
                  <figure>
                    {f.estado !== "nueva" ? <img src={imgUrl("antes", f.path)} alt="" /> : <i />}
                    <figcaption>{W.antes}</figcaption>
                  </figure>
                  <figure>
                    {f.estado !== "borrada" ? <img src={imgUrl("despues", f.path)} alt="" /> : <i />}
                    <figcaption>{W.despues}</figcaption>
                  </figure>
                </div>
              </li>
            ))}
          </ul>
        </div>
      );
    if (fotos.length) return <FotosCambio fotos={fotos} pins={pinsHere} onPin={pinning ? addPin : undefined} />;
    // PLA-I109-3: a step that changes no screen says so in one line; there is no photo frame to show.
    return (
      <div className="cor-noshot" data-stage="sin-fotos">
        <b>{w.noPhotos}</b>
        <span className="cor-text">{d.cambio === "no_se_ve" || r?.toca_pantalla === false ? w.judgeNoScreen : w.judgeOrAsk}</span>
      </div>
    );
  };

  return (
    <div className="cor-entrega" data-entrega={d.id}>
      <div className="cor-entrega-main">
        <div className="cor-entrega-head">
          <Link to={back} className="cor-strip-back" data-control="volver-ahora">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9.5 3.5 5 8l4.5 4.5" />
            </svg>
            {w.back}
          </Link>
          <You />
          {/* PLA-I82-8: no ticket key in the owner's heading. */}
          <h2 className="cor-ellipsis" title={d.title}>
            {d.title}
          </h2>
        </div>
        <div className="cor-entrega-fotos" data-stage={fotos.length ? "fotos-del-cambio" : undefined} data-pinning={pinning || undefined}>
          {pinning && (
            <p className="cor-cap" role="status">
              {w.tapPoint}
            </p>
          )}
          {stage()}
        </div>
        <div className="cor-entrega-foot">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input className="cor-input" value={ask} maxLength={400} placeholder={w.askPlaceholder} aria-label={w.askLabel} onChange={(e) => setAsk(e.target.value)} disabled={asking || !d.ref} />
            <Btn kind="secondary" type="submit" disabled={asking || !ask.trim() || !d.ref} data-control="preguntar">
              {asking ? w.sending : w.ask}
            </Btn>
          </form>
          <div className="cor-menu" ref={menu}>
            <Btn kind="secondary" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((x) => !x)} data-control="mas">
              {w.more}
            </Btn>
            {more && (
              <div className="cor-menu-list" role="menu">
                <Btn kind="quiet" role="menuitem" disabled={!fotos.length} onClick={() => (setPinning((x) => !x), setMore(false))} data-control="senalar">
                  {pinning ? w.stopPointing : w.point}
                </Btn>
                {liveUrl ? (
                  <a className="cor-btn quiet" role="menuitem" href={liveUrl} target="_blank" rel="noopener noreferrer" data-control="vivo">
                    {W.vivo} ↗
                  </a>
                ) : live?.phase === "live" ? (
                  <Btn kind="quiet" role="menuitem" onClick={() => (setMore(false), void abrir())} disabled={opening} data-control="abrir-vivo">
                    {opening ? w.entering : W.vivo}
                  </Btn>
                ) : (
                  <Btn kind="quiet" role="menuitem" onClick={() => (setMore(false), void encender())} disabled={starting || !d.ref || live?.phase === "starting"} data-control="encender">
                    {starting || live?.phase === "starting" ? W.encendiendo : `${W.vivo}: ${W.encender.toLowerCase()}`}
                  </Btn>
                )}
              </div>
            )}
          </div>
        </div>
        {/* PLA-91: the copy's state where it can be seen, not only inside «Más». */}
        {!liveUrl && (starting || live?.phase === "starting") && (
          <p className="cor-cap" role="status" data-copia="starting">
            {W.encendiendo}
          </p>
        )}
        {!liveUrl && !starting && live?.phase === "live" && (
          <p className="cor-cap" role="status" data-copia="live">
            {w.copyReady}{" "}
            <button type="button" className="cor-inline" onClick={() => void abrir()} disabled={opening} data-control="abrir-vivo-linea">
              {opening ? w.entering : W.vivo}
            </button>
          </p>
        )}
        {/* PLA-274: once the copy answers, a plain link with its address, so it opens with or without popups. */}
        {control.kind === "link" && (
          <p className="cor-cap" role="status" data-copia="abierta" data-signed={control.signed ? "" : undefined}>
            {control.signed ? w.copyReady : w.copySlow}{" "}
            <a className="cor-inline" href={control.href} target="_blank" rel="noopener noreferrer" data-control="abrir-copia">
              {w.openCopy} ↗
            </a>
          </p>
        )}
        {live?.phase === "failed" && (
          <p className="cor-cap" role="status" data-copia="failed">
            <span className="cor-state bad">{w.copyFailed}</span> {live.error ?? ""}
          </p>
        )}
        {vivo && (vivo.error || vivo.hint) && (
          <p className="cor-cap" role="status" data-vivo-note>
            {[vivo.error, vivo.hint].filter(Boolean).join(". ")}
          </p>
        )}
      </div>
      <aside className="cor-entrega-side" aria-label={w.decisionAndEvidence}>
        <section ref={sheetRef} className="cor-decide" data-decide>
          <Label tone="amber">{w.decision}</Label>
          {d.state ? (
            <p className="cor-state ok">{w.decided}</p>
          ) : (
            <>
              {/* PLA-I101-5: first, how long it has waited and why it stopped, in plain words; the files behind a click. */}
              {parada && (
                <div className="cor-parada" data-parada>
                  {/* PLA-359: a fixed-kind hold asks a question about the app; the rule and the code sit behind «Ver el código». */}
                  {parada.question ? (
                    <>
                      <p className="cor-cap" data-parada-espera>{parada.line}</p>
                      <p className="cor-parada-line" data-parada-pregunta>{parada.question.text}</p>
                      {parada.question.worst && <p className="cor-text" data-parada-peor>{parada.question.worst}</p>}
                      <p className="cor-text">{pw.ask}</p>
                      <details className="cor-parada-files">
                        <summary data-control="parada-codigo">{pw.code}</summary>
                        <p className="cor-cap">{parada.question.detail}</p>
                        {parada.files.length > 0 && (
                          <ul>
                            {parada.files.map((f) => (
                              <li key={f}>
                                <code>{f}</code>
                              </li>
                            ))}
                          </ul>
                        )}
                      </details>
                    </>
                  ) : (
                    <p className="cor-parada-line">{parada.line}</p>
                  )}
                  {parada.selfClearing && <p className="cor-cap" data-parada-sola>{pw.selfClearing}</p>}
                  {!parada.question && parada.files.length > 0 && (
                    <details className="cor-parada-files">
                      <summary data-control="parada-archivos">{pw.files(parada.files.length)}</summary>
                      <ul>
                        {parada.files.map((f) => (
                          <li key={f}>
                            <code>{f}</code>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}
              {/* PLA-359: under a question, what Aceptar does in one line; otherwise as before. */}
              <p className="cor-text">{parada?.question ? pw.ifAccepted : `${siAceptas(null, null)[0]} ${w.changesHint}`}</p>
              {/* PLA-70: every view came back the same, so the card shows nothing of the change (MIA-I9-1 showed the
                  list for «Ficha de una clienta»). Say so, and make asking for another sample the main move. */}
              <div className="cor-acts">
                {accept && (
                  <Btn kind={held ? "secondary" : "primary"} disabled={busy || !!d.hold} title={d.hold ?? acceptWords(d).aria} aria-label={acceptWords(d).aria} onClick={() => acts.decisions.decide(d, { action: accept }, "aceptar")} data-action={accept}>
                    {busy && acts.decisions.busy?.key === "aceptar" ? "…" : w.accept}
                  </Btn>
                )}
                {d.actions.includes("cambios") && (
                  <Btn kind={held ? "primary" : "secondary"} aria-expanded={ajuste} onClick={() => setAjuste((x) => !x)} disabled={busy} data-action="cambios">
                    {w.askChange}
                  </Btn>
                )}
              </div>
              {d.hold && d.hold !== parada?.reason && (
                <span className="cor-hold" data-hold>
                  {w.held(`${d.hold.charAt(0).toLowerCase()}${d.hold.slice(1)}`)}
                </span>
              )}
              {ajuste && <Ajuste d={d} acts={acts} marcas={pins} onDone={() => (setAjuste(false), setPins([]))} />}
            </>
          )}
          {error && (
            <p className="cor-state bad" role="alert">
              {error}
            </p>
          )}
        </section>
        <AutoSwitches p={p} acts={acts} compact said={parada?.reason} />
        <section className="cor-ev" aria-label={w.evidence} data-evidencia>
          <Label as="h2">{w.evidence}</Label>
          <dl>
            <div>
              <dt>{w.whatChanges}</dt>
              <dd>{r?.muestra?.frase ?? (d.cambio === "no_se_ve" ? w.nothingOnScreen : d.cambio === "se_comporta" ? w.behaviour : "—")}</dd>
            </div>
            <div>
              <dt>{w.tests}</dt>
              <dd data-ok={ev.tests.ok === null ? undefined : String(ev.tests.ok)}>{ev.loading ? w.readingQa : `${ev.tests.value}${ev.tests.sub ? ` · ${ev.tests.sub}` : ""}`}</dd>
            </div>
            <div>
              <dt>{w.review}</dt>
              <dd>
                {/* AUDIT-6: two verdicts, a line each; a review with one verdict reads as before. */}
                {ev.loading
                  ? "…"
                  : ev.axes.length === 0
                    ? ev.review.value
                    : ev.axes.map((a) => (
                        <div key={a.axis} data-eje={a.axis} data-ok={String(a.ok)}>
                          {a.text}
                          {a.sub ? ` · ${a.sub}` : ""}
                        </div>
                      ))}
                {!ev.loading && ev.walked && (
                  <div data-recorrido={String(ev.walked.ok)}>{ev.walked.text}</div>
                )}
                {pr && (
                  <>
                    {" "}
                    <a className="cor-inline" href={pr} target="_blank" rel="noreferrer" data-control="ver-pr">
                      {w.seePr}
                    </a>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>{w.published}</dt>
              <dd>{w.notYet}</dd>
            </div>
          </dl>
        </section>
        {pins.length > 0 && (
          <section aria-label={w.yourMarks} data-marcas-list={pins.length}>
            <Label as="h2">{w.marksCount(pins.length)}</Label>
            <ol className="cor-marcas">
              {pins.map((m, i) => (
                <li key={i}>
                  <b aria-hidden>{i + 1}</b>
                  <input className="cor-input" value={m.note} maxLength={MARK_MAX} placeholder={w.markPlaceholder} aria-label={w.markNote(i + 1)} onChange={(e) => setPins((l) => l.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                  <Btn kind="quiet" small aria-label={w.markRemove(i + 1)} onClick={() => setPins((l) => l.filter((_, j) => j !== i))}>
                    ×
                  </Btn>
                </li>
              ))}
            </ol>
          </section>
        )}
        {qas.length > 0 && (
          <section aria-label={w.yourQuestions} data-preguntas={qas.length}>
            <Label as="h2">{w.questions}</Label>
            {qas.map((q) => (
              <div key={q.id} className="cor-qa">
                <span>{q.text}</span>
                <span className="cor-muted">{q.answer ? q.answer.text : w.received}</span>
              </div>
            ))}
          </section>
        )}
      </aside>
    </div>
  );
};
