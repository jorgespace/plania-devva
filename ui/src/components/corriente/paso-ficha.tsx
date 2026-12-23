// PLA-209: a step's own address (ver=paso:<key>). A step of an initiative opens inside its initiative's ficha
// (ficha-paso.tsx PasoEnSuIniciativa); this file is what a loose ticket opens in.
// PLA-I106-5: the loose step opens in the ficha's frame (.fi), the same one an initiative, an idea and a request use:
// the head (its name, «Paso suelto», its key, the state chip, who works it, Dile algo, Reabrir, Acciones, Cerrar with
// Esc), a rail with the step's own road (Por hacer · Taller · QA · Revisión · Te toca · Hecho) and Historial and
// «PR y docs» at its foot, and the initiative's step page (the same cards: Listo cuando, Para probarlo, time, spend,
// photos or «Sin fotos», the owner's actions) plus Qué pide, Evidencia and En el tablero (ficha-suelto.tsx).
// Everything the older sheet held keeps a place; its tabs are gone. Calls: GET …/tasks/:key and the building's writes.
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import { api, ApiError, type Decision, type OrgProject } from "@/lib/api";
import { PARTS } from "@/lib/corriente-parts-words";
import { deliveryFor, etapaWord, holderWord } from "@/lib/etapas";
import { words } from "@/lib/i18n";
import { LOCALE } from "@/lib/locale";
import { PARTE, solaLine, soloAtOf, turnoOf } from "@/lib/ficha-paso";
import { holdView } from "@/lib/al-final";
import { FICHA_PASO_WORDS } from "@/lib/ficha-paso-words";
import { FICHA_WORDS } from "@/lib/ficha-words";
import { TABLERO_WORDS } from "@/lib/tablero-words";
import { atoradoAhora, atoradoStops, bloqueoLine, quienLoTiene, recorridoOf, sueltoHead, sueltoPage, sueltoPaso, tableroOf, type SueltoPage, type SueltoStop } from "@/lib/ficha-suelto";
import { FICHA_SUELTO_WORDS } from "@/lib/ficha-suelto-words";
import { PASO_FICHA_WORDS } from "@/lib/paso-ficha-words";
import { ahoraOf, etapaOf } from "@/lib/paso-ficha";
import { canReopen } from "@/lib/paso";
import type { TaskDetail } from "@/lib/types";
import { isDelivery, waitingOn, waitLine } from "@/lib/aqui";
import type { CorrienteActs } from "./acts";
import { Aqui } from "./aqui";
import { dayHm } from "./ficha";
import { Fotos, ListoCard, ProbarCard, Tiempo } from "./ficha-paso";
import { CloseFicha, Icon, useEscCloses } from "./ficha-riel";
import { cierreFoot, checkExtra, Docs, Evidencia, Historial, historiaOf, QuePide, Salidas, Tablero } from "./ficha-suelto";
import { GastoCard } from "./gasto";
import { Mando, MandoLook } from "./mando";
import { useProbadorRead } from "./reads";
import { Reabrir } from "./tablero";
import { Trabajo } from "./trabajo";
import { EnHoja } from "./ficha-mesa-contexto";
import { PeIcon, PeState } from "./pe-parts";
import { PE_WORDS } from "@/lib/pe-words";

export type PasoFichaLinks = { iniciativa: (key: string) => string; entrega: (d: Decision) => string; doc: (id: string) => string };
/** The rows before and after this one in the list it was opened from (their addresses), for the head's arrows. */
export type PasoVecinos = { prev: string | null; next: string | null };

const say = () => words(FICHA_SUELTO_WORDS);

const Grid = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
    <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="1.5" y="9" width="13" height="5.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

/** A station's icon: the rail's own, plus «stuck here» and «here, with nobody on it». */
const StopIcon = ({ icon }: { icon: SueltoStop["icon"] }) => (icon === "bad" || icon === "here" ? <i className={`fi-ic fu-ic ${icon}`} aria-hidden /> : <Icon icon={icon} />);

/** The rail: «El paso» on top (the step's page), its road as a list that is read, not clicked, and Historial and
 *  «PR y docs» as pages at its foot. Under 640px it folds behind one button, as the initiative's does. */
const Recorrido = ({ stops, page, go, counts, turn }: { stops: SueltoStop[]; page: SueltoPage; go: (p: SueltoPage) => void; counts: { historial: number; docs: number }; turn: boolean }) => {
  const w = say();
  const navId = useId();
  const [open, setOpen] = useState(false);
  const pick = (x: SueltoPage) => {
    setOpen(false);
    go(x);
  };
  const label = page === "paso" ? w.elPaso : page === "historial" ? w.historial : w.docs;
  const at = stops.find((s) => s.on);
  return (
    <>
      <button type="button" className="fi-fold" aria-expanded={open} aria-controls={navId} onClick={() => setOpen((o) => !o)} data-control="ficha-paradas-fold">
        <Grid />
        <span className="fi-fold-txt">
          <span className="fi-mono">{w.fold}</span>
          <span className="fi-fold-name">{page === "paso" && at ? `${label} · ${at.name}` : label}</span>
        </span>
        <svg className="fi-fold-chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <nav id={navId} className={`fi-rail fu-rail${open ? " open" : ""}`} aria-label={w.rail}>
        <button type="button" className={`fi-resumen${page === "paso" ? " on" : ""}`} aria-current={page === "paso" ? "page" : undefined} onClick={() => pick("paso")} data-control="ficha-parada-paso">
          <PeIcon name="flag" />
          <span className="fi-resumen-name">{w.elPaso}</span>
          {turn && (
            <span className="fi-badge you" aria-hidden>
              1
            </span>
          )}
        </button>
        <div className="fi-sec">
          <span className="fi-mono">{w.rail}</span>
        </div>
        <ol className="fu-road" aria-label={w.rail}>
          {stops.map((s) => (
            <li key={s.id} className={`fi-ri fu-ri${s.meta ? " two" : ""}${s.on ? " on" : ""}`} aria-current={s.on ? "step" : undefined} data-station={s.id} data-icon={s.icon}>
              <i className={`fi-ln ${s.line}`} aria-hidden />
              <StopIcon icon={s.icon} />
              <span className="fi-ri-txt">
                <span className="fi-ri-name">{s.name}</span>
                {s.meta && <span className={`fi-ri-meta ${s.tone}`}>{s.meta}</span>}
              </span>
              {s.time && <time className="fi-ri-time">{s.time}</time>}
            </li>
          ))}
        </ol>
        <div className="fi-foot">
          <button type="button" className={`fi-foot-b${page === "historial" ? " on" : ""}`} aria-current={page === "historial" ? "page" : undefined} onClick={() => pick("historial")} data-control="ficha-parada-historial">
            <PeIcon name="clock" />
            <span className="fi-foot-name">{w.historial}</span>
            <span className="fi-mono fi-num">{counts.historial}</span>
          </button>
          <button type="button" className={`fi-foot-b${page === "docs" ? " on" : ""}`} aria-current={page === "docs" ? "page" : undefined} onClick={() => pick("docs")} data-control="ficha-parada-docs">
            <PeIcon name="doc" />
            <span className="fi-foot-name">{w.docs}</span>
            <span className="fi-mono fi-num">{counts.docs}</span>
          </button>
        </div>
      </nav>
    </>
  );
};

/** A page's head, as the initiative's (eyebrow, title, a line under it, the chip); its arrows go to the rows before
 *  and after this one in the list. */
const Head = ({ eye, title, sub, chip, vecinos }: { eye: string | null; title: string; sub?: string | null; chip?: { tone: string; text: string } | null; vecinos?: PasoVecinos }) => {
  const w = say();
  const arrow = (to: string | null, label: string, d: string, control: string) =>
    to ? (
      <Link className="fi-btn sq" to={to} aria-label={label} title={label} data-control={control}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </Link>
    ) : (
      <button type="button" className="fi-btn sq" disabled aria-label={label} data-control={control}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    );
  return (
    <div className="fi-ph">
      <div className="fi-ph-t">
        {eye && <div className="fi-mono fi-num fi-ph-eye">{eye}</div>}
        <h3 className="fi-ph-title">{title}</h3>
        {sub && <p className="fu-sub">{sub}</p>}
      </div>
      {chip && (
        <span className={`fi-chip ${chip.tone}`}>
          <i className="fi-dt" aria-hidden />
          {chip.text}
        </span>
      )}
      {vecinos && (vecinos.prev || vecinos.next) && (
        <span className="fi-arrows">
          {arrow(vecinos.prev, w.prev, "M7.5 2.5 4 6l3.5 3.5", "ficha-anterior")}
          {arrow(vecinos.next, w.next, "M4.5 2.5 8 6 4.5 9.5", "ficha-siguiente")}
        </span>
      )}
    </div>
  );
};

/** The address ver=paso:<key>. An initiative or an idea under that address opens in its own ficha (other). */
export const PasoFicha = ({ p, k, now, timeZone, acts, decisions = [], links, onClose, other, vecinos }: { p: OrgProject; k: string; now: number; timeZone?: string; acts?: CorrienteActs; decisions?: Decision[]; links: PasoFichaLinks; onClose: () => void; other?: () => ReactNode; vecinos?: PasoVecinos }) => {
  const w = say();
  const pw = words(PASO_FICHA_WORDS);
  const q = useQuery({ queryKey: ["task", p.slug, k], queryFn: () => api.task(p.slug, k), refetchInterval: 15_000, retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });
  const t = q.data as TaskDetail | undefined;
  const here = useLocation();
  const [page, setPage] = useState<SueltoPage>(() => sueltoPage(new URLSearchParams(here.search).get(PARTE)));
  const [sub, setSub] = useState<"decir" | "reabrir" | null>(null);
  useEscCloses(onClose);
  const isTicket = !!t && t.kind === "ticket";
  // The sample's ways to try it and the photos: the same read the step page's photos make.
  const pr = useProbadorRead(p.slug, isTicket ? k : null);
  // The photos stay in view right under the page's head, whatever its height (as on the initiative's step page).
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
  }, [k, page, isTicket]);
  if (t && t.kind !== "ticket" && other) return <>{other()}</>;
  // A read that failed, a step that is gone and a read on its way are one line in the frame's card.
  // A read that failed, a step that is gone and a read on its way show in the frame's card, its head with the kind and the key.
  const stateFrame = (body: ReactNode, attrs: Record<string, string | undefined>, head = true) => (
    <div className="cor-idea" data-paso={k}>
      <section className="fi fu-ficha pe-frame" data-ficha={k} aria-label={pw.theStep} {...attrs}>
        <header className="fi-head">
          {head ? (
            <div className="fi-head-id">
              <span className="fi-kind" data-kind="suelto">
                {pw.step}
              </span>
              <span className="fi-key">{k}</span>
            </div>
          ) : (
            <span className="pe-skel" aria-hidden />
          )}
          <CloseFicha onClose={onClose} label={pw.closeAria} />
        </header>
        <div className="pe-frame-body">{body}</div>
      </section>
    </div>
  );
  if (q.isError && !t) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return stateFrame(
      gone ? (
        <PeState icon="info" title={`${w.gone}.`} text={w.goneWhy}>
          <button data-pe-icon="back" type="button" className="pe-btn white" onClick={onClose} data-control="ficha-cerrar">
            {w.backToList}
          </button>
        </PeState>
      ) : (
        <PeState tone="red" icon="warn" title={words(PE_WORDS).readTitle(pw.theStep)} text={words(PE_WORDS).asleep}>
          <button data-pe-icon="refresh" type="button" className="pe-btn white" onClick={() => void q.refetch()} data-control="ficha-reintentar">
            {words(PARTS).retry}
          </button>
          <button type="button" className="pe-btn" onClick={onClose} data-control="ficha-cerrar">
            {pw.close}
          </button>
        </PeState>
      ),
      { role: gone ? "status" : "alert", "data-error": gone ? undefined : pw.theStep, "data-paso-ausente": gone ? "" : undefined },
    );
  }
  if (!t)
    return stateFrame(
      <div className="fi-state" role="status" aria-busy="true" aria-label={pw.reading}>
        <i className="fi-state-dot" aria-hidden />
        <p className="fi-state-t">{pw.reading}…</p>
      </div>,
      {},
      false,
    );
  const onBoard = [...(p.tablero?.initiatives ?? []).flatMap((i) => i.tickets), ...(p.tablero?.loose ?? [])].find((x) => x.key === k) ?? null;
  const e = etapaOf(onBoard?.etapa, t.status);
  const hm = (iso: string) => new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
  const fmt = (iso: string) => dayHm(iso, now, timeZone);
  // The rail writes today's times bare (07:41), as the initiative's does; other days keep their day.
  const railFmt = (iso: string) => {
    const at = fmt(iso);
    return at === words(FICHA_WORDS).today(hm(iso)) ? hm(iso) : at;
  };
  const delivery = deliveryFor(k, decisions);
  // PLA-297: what waits on the owner here is shown and answered here (Aqui), and the head says what it is.
  const waits = waitingOn(k, decisions);
  const ahora = ahoraOf(e, { status: t.status, delivery: !!delivery, now, waiting: waits[0] ? waitLine(waits[0]) : null, pr: !!t.pr_url });
  // PLA-303: a delivery that goes into the test copy by itself is not his call; one that went in says so, with the time.
  const turno = turnoOf(k, acts ? acts.decisions.withActed(decisions) : decisions);
  const soloAt = soloAtOf(t.log);
  // PLA-I107-2: a stuck step says so, whatever the board's «Lista para empezar» says; its card stays below.
  const now_ = t.stalled
    ? atoradoAhora(t.stalled, now, fmt)
    : turno?.state === "sola" && ahora.tone === "you"
      ? { ...ahora, tone: "calm" as const, label: etapaWord("en_revision"), text: words(FICHA_PASO_WORDS).entraSola(turno.d.sola?.motivo ?? null), detail: "" }
      : ahora.tone === "done" && soloAt
        ? { ...ahora, detail: solaLine(soloAt, fmt) ?? ahora.detail }
        : ahora;
  const v = sueltoPaso(t, e, now_, { now, fmt, pasos: pr.data?.muestra?.pasos ?? null });
  const stops0 = recorridoOf(e, now_.tone, t.log, now, railFmt);
  const stops = t.stalled ? atoradoStops(stops0, t.stalled) : stops0;
  const head = sueltoHead(now_);
  const holder = quienLoTiene(e?.live ? holderWord(e.holder) : null, t.owner_agent, t.stalled);
  const titleOf = (key: string) => [...(p.tablero?.initiatives ?? []).flatMap((i) => [i, ...i.tickets]), ...(p.tablero?.loose ?? [])].find((x) => x.key === key)?.title ?? null;
  const rows = tableroOf(t, holder, titleOf, fmt);
  const reopen = canReopen(t);
  const historia = historiaOf(t.log).length;
  const docs = t.docs.length + (t.pr?.url ? 1 : 0);
  // The same read Fotos makes: a step not started has nothing to photograph, and neither has one whose read is empty.
  const strip = v.icon === "todo" || !pr.data?.mira?.length; // PLA-I109-3
  const stuck = now_.tone === "bad";
  const espera = holdView(t.accept_holds, fmt, ["Merged", "Released", "Done"].includes(t.status) || !!turno?.d.sola?.entra);
  const asks = waits.some((d) => !isDelivery(d));
  const body = (): ReactNode => {
    if (page === "historial")
      return (
        <>
          <Head eye={w.historialEye(historia)} title={w.historial} vecinos={vecinos} />
          <Historial t={t} fmt={fmt} />
        </>
      );
    if (page === "docs")
      return (
        <>
          <Head eye={w.docsEye(docs)} title={w.docs} vecinos={vecinos} />
          <Docs t={t} docTo={links.doc} fmt={fmt} />
        </>
      );
    return (
      <>
        <Head eye={v.eye} title={now_.text} sub={stuck && !t.stalled ? null : now_.detail || null} vecinos={vecinos} />
        {/* A blocked step says why in one line, first. A stuck one says it in its head and its card. */}
        {stuck && !t.stalled && (
          <p className="fu-line bad" role="status" data-bloqueo>
            {e?.etapa === "bloqueado" ? bloqueoLine(e.reason, rows) : now_.detail || now_.text}
          </p>
        )}
        {/* PLA-I108-6: why the automatic accept stopped on this step, as it was recorded. */}
        {espera && (
          <p className="fu-line fu-espera" role="note" data-espera-sola={espera.more ? "varias" : "una"} title={espera.more ?? undefined}>
            <span className="fi-mono fu-espera-cap">{espera.cap}</span> {espera.reason} <span className="fi-mono">{espera.at}</span>
          </p>
        )}
        {/* PLA-I107-3: a stuck step offers the ways out that move it, before the card that asks in words. */}
        {/* PLA-I107-3: a stuck step offers the ways out that move it; its questions in words wait inside that card. */}
        {t.stalled && acts ? (
          <Salidas
            slug={p.slug}
            k={k}
            s={t.stalled}
            acts={acts}
            palabras={asks ? <Aqui p={p} k={k} decisions={decisions} acts={acts} asksOnly frame /> : undefined}
            onDecir={asks ? undefined : () => setSub("decir")}
          />
        ) : (
          /* PLA-296: a question on this step is answered here, first on the page; its delivery keeps the row below. */
          <Aqui p={p} k={k} decisions={decisions} acts={acts} asksOnly frame />
        )}
        {sub === "decir" && acts && (
          <section className="fs-card fu-panel" data-panel="decir">
            <Trabajo p={p} k={k} acts={acts} />
          </section>
        )}
        {sub === "reabrir" && reopen && (
          <section className="fs-card fu-panel" data-panel="reabrir">
            <Reabrir slug={p.slug} k={k} version={t.version} hasMuestra={!!t.muestra} />
          </section>
        )}
        <div className={`fs fu${strip ? " nofotos" : ""}`} ref={box} style={top !== null ? ({ "--fs-top": `${top}px` } as CSSProperties) : undefined} data-paso={k} data-turno={v.waits ? "you" : undefined}>
          <div className="fs-left">
            <QuePide scope={t.scope} />
            <ListoCard v={v} reading={false} after={checkExtra(t, p.slug, !!acts, fmt)} foot={cierreFoot(t, fmt)} empty={words(TABLERO_WORDS).noChecks} />
            <ProbarCard v={v} empty={w.noProbar} />
          </div>
          {/* The canvas «Dentro de un proyecto» (board Paso): the photos, the time and the evidence on the right. */}
          <div className="fs-right">
            {acts ? <Fotos key={k} p={p} v={v} foto={undefined} acts={acts} decisions={decisions} strip={strip} /> : null}
            {/* Time and spend side by side, as on the initiative's step page. */}
            <div className="fs-duo">
              <Tiempo v={v} />
              {/* PLA-I96-3: what the step spent, the runs behind a click. */}
              <GastoCard slug={p.slug} k={k} />
            </div>
            <Evidencia t={t} fmt={fmt} />
          </div>
        </div>
        <Tablero p={p} t={t} rows={rows} onBoard={onBoard} acts={acts} decisions={decisions} noAccept={!!turno || !!delivery} entrega={delivery && (waits.length === 0 || !acts) ? links.entrega(delivery) : null} />
      </>
    );
  };
  // EnHoja: what the frame opens outside itself (Acciones) wears the night sheet (.fh-pop).
  return (
    <EnHoja.Provider value>
    <div className="cor-idea" data-paso={k}>
      <section className="fi fu-ficha" data-ficha={k} data-page={page} data-tone={now_.tone} aria-label={pw.ficha(k, t.title)}>
        <header className="fi-head">
          <div className="fi-head-id">
            <h2 className="fi-title">{t.title}</h2>
            <span className="fi-kind" data-kind="suelto">
              {w.kind}
            </span>
            <span className="fi-key">{k}</span>
          </div>
          <span className={`fi-chip big ${head.tone}`} data-estado={head.tone}>
            <i className="fi-dt" aria-hidden />
            {head.text}
          </span>
          {acts && (
            <button data-pe-icon="chat" type="button" className="fi-btn" aria-pressed={sub === "decir"} onClick={() => (setPage("paso"), setSub(sub === "decir" ? null : "decir"))} data-control="paso-dile">
              {pw.say}
            </button>
          )}
          {reopen && (
            <button data-pe-icon="undo" type="button" className="fi-btn" aria-pressed={sub === "reabrir"} onClick={() => (setPage("paso"), setSub(sub === "reabrir" ? null : "reabrir"))} data-control="paso-reabrir-abrir">
              {pw.reopen}
            </button>
          )}
          {/* The step's Acciones menu is Todo's (canvas «El paso y la entrega»), with its head kept (paso-night.css .pe-pop). */}
          {acts && (
            <MandoLook.Provider value="td-pop pe-pop">
              <Mando slug={p.slug} k={k} title={t.title} href={`${here.pathname}${here.search}`} acts={acts} trigger="label" />
            </MandoLook.Provider>
          )}
          <CloseFicha onClose={onClose} label={pw.closeAria} />
        </header>
        <div className="fi-body">
          <Recorrido stops={stops} page={page} go={setPage} counts={{ historial: historia, docs }} turn={now_.tone === "you"} />
          <section className="fi-main" id={`ficha-panel-${k}`} data-panel={page} aria-label={t.title}>
            {body()}
          </section>
        </div>
      </section>
    </div>
    </EnHoja.Provider>
  );
};
