// PLA-I94-2 (PLA-IDEA44, canvas pass 2): the initiative ficha's Resumen page, the one it opens on. Top row: the Te toca
// card (the step that waits on the owner, with Aceptar, its photos, Pedir cambios and the PR; or who has the work
// when nothing waits) and Avance (a ring with one arc per step, its legend, an estimate of when it is published).
// Then «El recorrido en el tiempo» (ficha-tiempo.tsx, PLA-I94-3, drawn into the slot here) and three panels: Qué se
// construye, Lo que decidiste and Lo último (Historial's newest rows, machine notices folded). The data is
// lib/ficha-resumen.ts; the calls are the ones the old ficha and the cards use (acts.ts, Ajuste, useCerrar).
//
// Accepting: the accept is sent at once, and the step shows as accepted at once too (the ficha's read is patched in
// the query cache, so the card, the ring and the rail move together). Where the call settles (watchAccept), a refusal or
// an answer that is not an accept puts the read back and reads it again; a refusal also says why in a toast. There is no «Deshacer» after accepting a
// step: the server cannot take back an accepted delivery (the only undo the old ficha had is an idea stop's «me
// gusta», which does not apply here).
// PLA-I106-3: every text on the page reads whole (the question, the step names, his decisions, the risk, the feed);
// the rows are as tall as what they hold and the page scrolls, so no panel scrolls inside.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ObraSheet } from "./ficha-obra-hoja";
import { timelineOf } from "@/lib/ficha-tiempo";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, type Decision, type DecisionResult, type IdeaDetail } from "@/lib/api";
import { ACTS_WORDS, decisionRefusalText } from "@/lib/acts-words";
import { evidenceView, acceptWords } from "@/lib/evidencia";
import { words } from "@/lib/i18n";
import { arranqueAvisoDe } from "@/lib/arranque";
import { seatName } from "@/lib/corriente";
import { FICHA_RESUMEN_WORDS } from "@/lib/ficha-resumen-words";
import { acceptAction, acceptedRead, tocaTone, acceptHolds, askedAgo, bare, chipsOf, deliveryOf, legendOf, photosOf, ringOf, tocaOf } from "@/lib/ficha-resumen";
import { AL_FINAL_WORDS, esFinal, internosLine, previsionLines } from "@/lib/al-final";
import type { FichaPageProps } from "./ficha-page";
import { Ajuste } from "./ajuste";
import { useProbadorRead, useQaRead } from "./reads";
import { useCerrar } from "./tablero";
import { TokensRow } from "./gasto";
import { Enlazado } from "./ficha-texto";
import { FotoMini } from "./fotos-cambio";
import { isDelivery, waitingOn } from "@/lib/aqui";

const say = () => words(FICHA_RESUMEN_WORDS);
type Just = { id: string; key: string; n: number; pr: boolean };
type Snapshot = [readonly unknown[], IdeaDetail | undefined][];

/**
 * Watches an accept's call in the query client's mutation cache (acts.ts runs it), so what Resumen showed at once is
 * put back where the call settles, even after the owner left Resumen or closed the ficha: on an error (a toast says
 * why) and on an answer that is not an accept (a clash sends the step back to Taller). Both read the ficha again.
 */
function watchAccept(client: QueryClient, slug: string, id: string, snapshot: Snapshot) {
  const since = Date.now();
  const restore = () => {
    for (const [qk, data] of snapshot) if (data) client.setQueryData(qk, data);
    void client.invalidateQueries({ queryKey: ["idea", slug] });
  };
  const stop = client.getMutationCache().subscribe((e) => {
    if (e.type !== "updated") return;
    const m = e.mutation;
    if ((m.state.variables as { d?: Decision } | undefined)?.d?.id !== id || m.state.submittedAt < since) return;
    if (m.state.status === "error") {
      stop();
      restore();
      const err = m.state.error;
      const aw = words(ACTS_WORDS);
      toast.error(err instanceof ApiError ? decisionRefusalText(err.code, err.detail, aw) : aw.sleepy);
    } else if (m.state.status === "success") {
      stop();
      const action = (m.state.data as DecisionResult | undefined)?.state?.action;
      if (action && action !== "aceptar" && action !== "fusionar") restore();
    }
  });
}

const CheckMark = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
    <path d="M2.5 7.5 5.5 10.5 11.5 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Out = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
    <path d="M3 7 7 3M4 3h3v3" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>
);
export const ResumenPage = (props: FichaPageProps & { recorrido: ReactNode; aqui?: ReactNode }) => {
  const { p, d, riel, go, acts, decisions, links, now, compact, fmt, recorrido, aqui = null } = props;
  const w = say();
  const b = d.built!;
  const client = useQueryClient();
  const cerrar = useCerrar();
  const you = riel.steps.find((s) => s.icon === "you") ?? null;
  const dl = you ? deliveryOf(you.key, acts.decisions.withActed(decisions)) : null;
  // PLA-296: a question on the waiting step is answered right here (the Aqui card under this one).
  const asked = you && !dl ? (waitingOn(you.key, decisions).find((x) => !isDelivery(x)) ?? null) : null;

  // ---- accept: sent at once, shown at once, put back if refused (watchAccept, which outlives this page)
  const [just, setJust] = useState<Just | null>(null);
  const [asking, setAsking] = useState(false);
  const patch = (key: string) => client.setQueriesData<IdeaDetail>({ queryKey: ["idea", p.slug] }, (x) => (x && x.built?.key === b.key ? acceptedRead(x, key) : x));
  const accept = () => {
    if (!you || !dl || just) return;
    const action = acceptAction(dl);
    if (!action) return;
    setJust({ id: dl.id, key: you.key, n: you.n, pr: you.pr !== null });
    setAsking(false);
    watchAccept(client, p.slug, dl.id, client.getQueriesData<IdeaDetail>({ queryKey: ["idea", p.slug] }));
    patch(you.key);
    acts.decisions.decide(dl, { action }, "aceptar");
  };
  const inFlight = !!just && acts.decisions.busy?.id === just.id;
  const holds = !just || acceptHolds({ decision: acts.decisions.withActed(decisions).find((x) => x.id === just.id), step: b.steps.find((s) => s.key === just.key), inFlight });
  // A clash (the step went back to Taller) or a read that still has the step waiting ends «Aceptaste el paso N».
  useEffect(() => {
    if (!holds) setJust(null);
  }, [holds]);
  // A read that lands while the accept is on its way (the ficha reads again every 15 s) keeps the step accepted.
  useEffect(() => {
    if (just && inFlight && b.steps.some((s) => s.key === just.key && s.etapa !== "integrado")) patch(just.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, inFlight]);

  // ---- reads for the card: QA's evidence (the chips) and El Probador's photos (the strip, 1440 only)
  const qa = useQaRead(p.slug, you?.key ?? null);
  const chips = you ? chipsOf(evidenceView(qa.data, dl ?? { evidence: null, links: [] })) : [];
  const stripKey = you?.key ?? just?.key ?? null;
  const stripN = you?.n ?? just?.n ?? 0;
  const probador = useProbadorRead(p.slug, stripKey);
  const photos = photosOf(probador.data);
  const showStrip = !compact && !!stripKey && photos.strip.length > 0;

  // ---- what the card says
  // The same estimate the timeline draws (lib/ficha-tiempo.ts), so «Publicado ≈» agrees on the page.
  const eta = useMemo(() => timelineOf(d, now).eta, [d, now]);
  const etaText = eta !== null ? fmt(new Date(eta).toISOString()) : null;
  const liveStep = riel.steps.find((s) => s.icon === "live");
  const liveWho = liveStep ? p.team.find((m) => m.now?.ticket === liveStep.key)?.role : undefined;
  const toca = tocaOf(riel, b, {
    dl,
    asked,
    since: dl ? fmt(dl.at) : asked ? fmt(asked.at) : null,
    eta: etaText,
    publishedAt: b.published_at ? fmt(b.published_at) : null,
    justAccepted: just && !you ? { n: just.n, pr: just.pr } : null,
    live: seatName(liveWho ?? "taller"),
    review: acts.decisions.withActed(decisions).some((x) => esFinal(x) && x.ref === b.key),
  });
  const err = dl ? acts.decisions.errors[dl.id] : "";
  const busy = !!dl && acts.decisions.busy?.id === dl.id;
  const seeKey = toca.step?.key ?? just?.key ?? null;
  const seeN = toca.step?.n ?? just?.n ?? null;
  const youPr = you ? (b.steps.find((s) => s.key === you.key)?.pr ?? null) : null;

  // ---- Avance
  const ring = ringOf(riel.steps);
  const legend = legendOf(riel.steps);
  const ago = askedAgo(d, now);

  // ---- panels
  const prevision = previsionLines(d.prevision);
  const internos = internosLine(b.steps);
  const fallo = arranqueAvisoDe((p.tablero?.initiatives ?? []).find((i) => i.key === b.key)?.tickets ?? []);

  // PLA-I118-1: the idea's frame: the card, a question on the initiative and the timeline in the center; the sheet,
  // with Avance and what goes in, on the right. His decisions moved to the left column (ficha-obra-hoja.tsx).
  const avanceBox = (
        <section className="fr-avance" aria-label={w.avance}>
          <div className="fr-head">
            <h2 className="fr-h3">{w.avance}</h2>
            <span className="fr-flex" />
            {ago && <span className="fi-mono fr-ago">{ago}</span>}
          </div>
          <div className="fr-avance-body">
            <div className="fr-ring">
              <svg className="fr-ring-svg" viewBox="0 0 88 88" role="img" aria-label={w.ringAria(riel.done, riel.steps.length)}>
                <circle className="fr-arc base" cx="44" cy="44" r="36" />
                {ring.map((s, i) => (
                  <circle key={i} className={`fr-arc ${s.tone}`} cx="44" cy="44" r="36" strokeDasharray={s.dash} strokeDashoffset={s.offset} data-tone={s.tone} />
                ))}
              </svg>
              <div className="fr-ring-mid">
                <span className="fr-ring-n">
                  {riel.done}
                  <span className="fr-ring-of">/{riel.steps.length}</span>
                </span>
                <span className="fi-mono fr-ring-cap">{w.steps}</span>
              </div>
            </div>
            <div className="fr-legend">
              {legend.map((l) => (
                <div key={l.tone} className="fr-kv" data-legend={l.tone}>
                  <span className="fr-kv-k">
                    <i className={`fr-sw ${l.tone}`} aria-hidden />
                    {l.label}
                  </span>
                  <span className="fr-kv-v">{l.n}</span>
                </div>
              ))}
              {(etaText || b.published_at) && <div className="fr-sep" />}
              {b.published_at ? (
                <div className="fr-kv">
                  <span className="fr-kv-k">{w.publishedAt}</span>
                  <span className="fr-kv-v ok">{bare(fmt(b.published_at))}</span>
                </div>
              ) : (
                etaText && (
                  <div className="fr-kv" title={w.etaTip} data-eta={bare(etaText)}>
                    <span className="fr-kv-k">{w.eta}</span>
                    <span className="fr-kv-v">{w.etaAt(bare(etaText))}</span>
                  </div>
                )
              )}
              {/* PLA-I96-3: every token its steps and its earlier stages spent; what spent most behind a click. */}
              <TokensRow slug={p.slug} k={b.key} />
            </div>
          </div>
        </section>
  );
  const previsionBox = (
    <>
          {/* PLA-I108-6: once the plan is delivered, whether it will need him before the end and at which step. */}
          {prevision && (
            <div className="fr-prev" data-prevision={prevision.tone} role="note" aria-label={words(AL_FINAL_WORDS).previsionCap}>
              {prevision.lines.map((l, i) => (
                <p key={i} className="fr-prev-l">
                  {l}
                </p>
              ))}
              <p className="fr-prev-n">{prevision.note}</p>
            </div>
          )}
          {/* PLA-I111-5: internal steps that went in on green checks, counted once. */}
          {internos && (
            <p className="fr-prev-l fr-internos" data-internos>
              {internos}
            </p>
          )}
    </>
  );
  return (
    <>
      <main className="fh-center fr" data-resumen={toca.kind}>
        <section className={`fr-toca${toca.waits ? " waits" : ""}`} aria-label={toca.eye} data-toca={toca.kind}>
          <div className="fr-toca-main">
            <div className="fr-toca-eye">
              <span className={`fi-mono fr-eye ${tocaTone(toca)}`} data-tone={tocaTone(toca)}>{toca.eye}</span>
              <span className="fr-flex" />
              {chips.map((c) => (
                <span key={c} className="fi-chip ok fr-okchip">
                  <i className="fr-dt" aria-hidden />
                  {c}
                </span>
              ))}
            </div>
            <h2 className="fr-toca-title">{toca.title}</h2>
            {/* PLA-I106-6: an address inside any text an agent wrote is a named link («PR #345 ↗»), never the raw URL. */}
            <p className="fr-toca-body">
              <Enlazado text={toca.body} />
            </p>
            {/* PLA-349: a step's start failed: the card says which and why (it was only in Historial). */}
            {fallo && (
              <p className="fr-hold" role="note" data-resumen-arranque={fallo.key}>
                <strong>{fallo.capPaso ?? fallo.cap}:</strong> {fallo.text}
              </p>
            )}
            {err && (
              <p className="fr-err" role="alert">
                {err}
              </p>
            )}
            {/* PLA-I106-3: why Aceptar is off is written beside it, not only in a tooltip. */}
            {toca.kind === "you" && dl?.hold && !asked && (
              <p className="fr-hold" id="resumen-espera" data-espera-por>
                {dl.hold}
              </p>
            )}
            <div className="fr-flex" />
            <div className="fr-acts">
              {toca.kind === "you" && you && asked && (
                // PLA-296: the step's question is answered on the step's page, inside this ficha (one click, no Te toca).
                <button type="button" className="fr-btn amber" onClick={() => go(`paso:${you.key}`)} data-control="resumen-responder">
                  {w.answer}
                </button>
              )}
              {toca.kind === "you" && you && !asked && (
                <>
                  {dl && (
                    <button type="button" className="fr-btn amber" disabled={busy || !!dl.hold} aria-label={acceptWords(dl).aria} aria-describedby={dl.hold ? "resumen-espera" : undefined} onClick={accept} data-control="resumen-aceptar">
                      <CheckMark />
                      {w.acceptStep(you.n)}
                    </button>
                  )}
                  <button type="button" className={`fr-btn${dl ? "" : " light"}`} onClick={() => go(`paso:${you.key}`)} data-control="resumen-fotos">
                    {w.seePhotos(photos.all || null)}
                  </button>
                  {dl?.actions.includes("cambios") && (
                    <button type="button" className="fr-btn" aria-expanded={asking} disabled={busy} onClick={() => setAsking((x) => !x)} data-control="resumen-cambios">
                      {w.askChanges}
                    </button>
                  )}
                  <span className="fr-flex" />
                  {youPr?.url && (
                    <a className="fr-link" href={youPr.url} target="_blank" rel="noreferrer" data-control="resumen-pr">
                      {w.pr(youPr.number)} <Out />
                    </a>
                  )}
                </>
              )}
              {toca.kind === "close" && (
                <button type="button" className="fr-btn amber" disabled={cerrar.isPending} onClick={() => cerrar.mutate({ slug: p.slug, key: b.key, version: b.version })} data-control="resumen-cerrar">
                  {cerrar.isPending ? w.closing : w.closeIt}
                </button>
              )}
              {toca.kind === "failed" && (
                <button type="button" className="fr-btn amber" onClick={() => go("publicado")} data-control="resumen-publicado">
                  {w.seePublished}
                </button>
              )}
              {toca.kind === "published" && (
                // PLA-I94: published, the old ficha's way to ask for a tweak stays (Pedir, as a new request).
                <Link className="fr-btn light" to={links.pedir} data-control="ficha-ajuste">
                  {w.askTweak}
                </Link>
              )}
              {toca.kind !== "you" && toca.kind !== "close" && toca.kind !== "failed" && toca.kind !== "published" && seeKey && seeN !== null && (
                <button type="button" className="fr-btn light" onClick={() => go(`paso:${seeKey}`)} data-control="resumen-ver-paso">
                  {w.seeStep(seeN)}
                </button>
              )}
            </div>
          </div>
          {showStrip && (
            <div className="fr-strip">
              <div className="fr-strip-head">
                <span className="fi-mono">{w.photosOf(stripN)}</span>
                <span className="fi-mono fr-num">{w.nOfM(photos.strip.length, photos.all)}</span>
              </div>
              <div className="fr-thumbs">
                {photos.strip.map((ph) => (
                  <button key={ph.i} type="button" className="fr-thumb" title={w.photoTitle(ph.label)} aria-label={w.photoTitle(ph.label)} onClick={() => go(`paso:${stripKey}`, { foto: ph.i })} data-control={`resumen-foto-${ph.i}`}>
                    <span className="fr-thumb-img">
                      <FotoMini f={ph} />
                    </span>
                    <span className="fr-thumb-cap">{ph.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {asking && dl && (
            <div className="fr-ajuste" role="dialog" aria-label={w.askChanges}>
              <Ajuste d={dl} acts={acts} onDone={() => setAsking(false)} />
            </div>
          )}
        </section>
        {aqui}
        <div className="fr-tl">{recorrido}</div>
      </main>
      <ObraSheet props={props} avance={avanceBox} prevision={previsionBox} />
    </>
  );
};
