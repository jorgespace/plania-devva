// PLA-I65-3/4 (Una sola ficha, PLA-IDEA27 pass 3): a pedido, an idea and an initiative open the same ficha, in place.
// Head: what it is (Pedido tuyo, Idea, Iniciativa), its key (and the idea it was born from), its short name, and
// Recorrido, Nota, Guardar or Restaurar, Descartar and Cerrar, quiet. Then the current (rio.tsx) with the stops as
// HTML tabs over it, one full-width delivery panel for the chosen stop, and «Ahora»: one sentence and one white
// button (amber when it waits on the owner, violet when someone works it, grey when nothing does).
// Everything La idea abierta did (PLA-I61) stays: answers per stop, notes pinned on Artist's frames, Despertar, the
// team note with pictures, the trail, «visto». An initiative adds Construcción (its steps, stage and PR, Aceptar on
// the one that waits) and Publicado (when, and the evidence). Calls: GET …/ideas/:key (PLA-I65-1) and the
// building's writes (acts.ts).
import { Enlazado } from "./ficha-texto";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link, useLocation } from "react-router";
import { Mando, mandoRowProps } from "./mando";
import { api, type Decision, type IdeaAnswerInput, type IdeaBuilt, type IdeaDetail, type IdeaNote, type IdeaStop, type OrgProject, type PedidoStop, type PedidoTrailItem } from "@/lib/api";
import { cardActs, deliveryFor, etapaWord, type CardAct } from "@/lib/etapas";
import { acceptWords } from "@/lib/evidencia";
import type { CorrienteActs } from "./acts";
import { Decisiones, forwardOf } from "./decisiones";
import { Images } from "./images";
import { useRevision } from "./revision";
import { buildWarning } from "@/lib/revision";
import { Btn, Key, Label, Opt, State, type StateTone } from "./parts";
import { PARTS } from "@/lib/corriente-parts-words";
import { STOP_IDS, rioOf, type Chan, type RioModel } from "./rio-geo";
import { busyOf, run, useCerrar } from "./tablero";
import { DeployBar, DeployLog } from "./deploy-card";
import { firstStop, whoName } from "./idea";
import { LOCALE } from "@/lib/locale";
import { FICHA_WORDS } from "@/lib/ficha-words";
import { poExtras, sharesPage } from "@/lib/ficha-idea";
import { listaView, nextOnRoute } from "@/lib/ficha-paradas";
import { ideaName } from "@/lib/nombre";
import { stopBar } from "@/lib/ficha";
import { CONSTRUIR_WORDS, buildFacts } from "@/lib/construir";
import { CRONO_WORDS, cronoView, type CronoBar, type Cronometro as CronoData } from "@/lib/cronometro";
import { informeView, type RunReport } from "@/lib/informe";
import { words } from "@/lib/i18n";
import { AQUI_WORDS, isDelivery, stepWaitLine, waitingOn, waitLine, withDecision } from "@/lib/aqui";
import { AquiTira } from "./aqui";
import { SLOW_WAIT_MS, slowLine } from "@/lib/maquina-lenta";
import { firstPage, neighbours, pasoKey, rielOf, type PageId, type Riel } from "@/lib/ficha-riel";
import { HojaLeft, MesaPage } from "./ficha-mesa";
import { ObraLeft } from "./ficha-obra-hoja";
import { FICHA_RESUMEN_WORDS } from "@/lib/ficha-resumen-words";
import { EnHoja, EnMesa } from "./ficha-mesa-contexto";
import { optionLetter } from "@/lib/ficha-mesa";
import { HallazgosDe } from "./ficha-mesa-llegando";
import { falloAviso } from "@/lib/fallo";
import { usualLine } from "@/lib/ficha-llegando";
import { cuadraLine } from "@/lib/ficha-cuadra";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { CloseFicha, PageHead, Rail, useEscCloses } from "./ficha-riel";
import { FICHA_HOJA_WORDS } from "@/lib/ficha-hoja-words";
import type { FichaPageProps, PageHint } from "./ficha-page";
import { aloneSteps, pageFromSearch } from "@/lib/ficha-paso";
import { AL_FINAL_WORDS, previsionLines } from "@/lib/al-final";
import { ResumenPage } from "./ficha-resumen";
import { Tiempo } from "./ficha-tiempo";
import { ParadaPage } from "./ficha-paradas";
import { RutaBoton } from "./ficha-paradas-salto";
import { DocsPage, PasoPage } from "./ficha-paso";
import { HistorialPage } from "./ficha-historial";

/** PLA-356: why the idea's last run failed and what to do, or nothing. */
const falloLine = (d: Pick<IdeaDetail, "fallo">): string => {
  const f = falloAviso(d.fallo);
  return f ? `${f.por} ${f.sigue}` : "";
};

export type Sel = PedidoStop | "construccion" | "publicado";
const SEL_IDS: Sel[] = [...STOP_IDS, "construccion", "publicado"];
/** The ficha's words in the screen's language (PLA-I2-10). */
const say = () => words(FICHA_WORDS);
const selName = (x: Sel): string => say().sel[x];
const ANSWERABLE: PedidoStop[] = ["entendido", "investigacion", "diseno", "plan"];
const hm = (iso: string, timeZone?: string) => new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
export const dayHm = (iso: string, now: number, timeZone?: string) => {
  const day = (t: number) => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", timeZone }).format(new Date(t)).replace(".", "");
  return day(Date.parse(iso)) === day(now) ? say().today(hm(iso, timeZone)) : `${day(Date.parse(iso))} ${hm(iso, timeZone)}`;
};
const isOpen = (d: IdeaDetail) => d.status === "Open" && !d.promoted_to && d.kind !== "initiative";
const Md = ({ children }: { children: string }) => (
  <div className="cor-md">
    <Markdown remarkPlugins={[remarkGfm]}>{children}</Markdown>
  </div>
);

/** PLA-I88-4: opened through a promoted idea's own address (an old link, a note), the ficha shows the initiative it
 *  became; this line says so. Opened through the initiative's key, or an idea not promoted: nothing. */
export const becameLine = (d: Pick<IdeaDetail, "key" | "kind" | "built">): string | null => (d.built && d.kind !== "initiative" && d.key !== d.built.key ? say().became(d.key, d.built.key) : null);

/** What it is, in the head: an initiative once built, his own request, or an idea. */
export const kindWord = (d: Pick<IdeaDetail, "pedido" | "kind" | "built">) => (d.built || d.kind === "initiative" ? say().kindInitiative : d.pedido ? say().kindPedido : say().kindIdea);
/** The stop the ficha opens on: the building once it is built, else the newest delivery not seen, else where it is. */
export function selOf(d: Pick<IdeaDetail, "stops" | "stop" | "built">): Sel {
  if (d.built) return d.built.published_at || d.built.deploy?.state === "error" ? "publicado" : "construccion";
  return firstStop(d);
}
/** The recommended option: the one the recommendation names («opción N»), else the first. */
export function recommended(d: Pick<IdeaDetail, "research">): number | null {
  // AUDIT-8: Research's own data names it; a doc written by hand is read as before.
  if (d.research.recommended && d.research.options.some((o) => o.n === d.research.recommended)) return d.research.recommended;
  const n = Number(/opci[oó]n\s*(\d+)/i.exec(d.research.recommendation ?? "")?.[1] ?? NaN);
  return d.research.options.some((o) => o.n === n) ? n : (d.research.options[0]?.n ?? null);
}

// dec: the option he has marked on each of the PO's decisions (by its number) before sending; why: his words for a change.
export type Ui = { page: PageId; hint?: PageHint; sel: Sel; sub: "entrega" | "recorrido" | "nota"; frame: number; pins: IdeaNote[]; text: string; asking: boolean; pick: number | null; note: string; answer: string; dec: Record<number, number>; why: Record<number, string>; grande: boolean; decided: boolean };
/** PLA-62: «Constrúyelo» said and nobody is turning it into an initiative (no live run on it): stuck, as the list says. */
export const stuckOf = (p: Pick<OrgProject, "paused" | "team">, d: Pick<IdeaDetail, "key" | "state">) =>
  d.state === "valvula" && (p.paused || !p.team.some((m) => m.state === "running" && m.now?.ticket === d.key));
/** When he said «Constrúyelo» (the newest one), from the trail. */
export const orderedAt = (d: Pick<IdeaDetail, "trail">) => [...(d.trail ?? [])].reverse().find((t) => t.kind === "construir")?.at ?? null;

// PLA-I119-3: the Diseño preview, its lightbox and their focus rules (PLA-90, PLA-114) moved to ficha-diseno.tsx.
const initialUi = (d: IdeaDetail, page: PageId | null = null): Ui => ({ page: page ?? firstPage(), sel: selOf(d), sub: "entrega", frame: 0, pins: [], text: "", asking: false, pick: null, note: "", answer: "", dec: {}, why: {}, grande: false, decided: false });
export type FichaLinks = { doc: (id: string) => string; paso: (key: string) => string; entrega: (d: Decision) => string; pedir: string };

// ---- the stops

const Eyebrow = ({ children, doc, links }: { children: ReactNode; doc?: { id: string; title: string } | null; links: FichaLinks }) => (
  <div className="cor-ficha-eb">
    <Label tone="violet">{children}</Label>
    {doc && (
      <Link className="cor-btn link small" to={links.doc(doc.id)} data-control="ficha-doc">
        {say().readDoc(doc.title)}
      </Link>
    )}
  </div>
);
/** PLA-I106-4: a stop with nothing to show yet says so in one line, in the frame's card (it was a label, a title and a
 *  sentence in an empty panel). */
const Empty = ({ title, line, children }: { title: string; line: string; children?: ReactNode }) => (
  <p className="fp-card fi-linea" data-stop-empty>
    <span>
      <b>{title}.</b> {line}
    </span>
    {children}
  </p>
);

const PlanSteps = ({ titles, chans, links, keys, mando }: { titles: string[]; chans?: Chan[]; links?: FichaLinks; keys?: string[]; mando?: (key: string, title: string) => ReactNode }) => {
  // Three per column up to four columns; more steps add rows (the panel scrolls inside).
  const w = say();
  const cols = Math.min(4, Math.max(1, Math.ceil(titles.length / 3)));
  const rows = Math.max(1, Math.ceil(titles.length / cols));
  return (
    <ol className="cor-ficha-pasos" style={{ gridTemplateRows: `repeat(${rows}, minmax(38px, auto))`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } as CSSProperties} data-pasos={titles.length}>
      {titles.map((t, k) => {
        const c = chans?.[k];
        const [word, tone, cls]: [string, StateTone, string] = c === "done" || c === "fin" ? [w.stepDone, "ok", ""] : c === "you" ? [w.stepYou, "amber", "cur"] : c === "live" ? [w.stepLive, "live", "liv"] : [w.stepTodo, undefined, ""];
        const inner = (
          <>
            {chans && <State tone={tone}>{word}</State>}
            <span className="cor-ficha-paso-t" title={keys?.[k] ? `${keys[k]} · ${t}` : t}>
              <Key>{String(k + 1)}</Key> <b>{t}</b>
            </span>
          </>
        );
        return (
          <li key={k} className={mando && keys ? `${cls} con-mando`.trim() : cls} {...mandoRowProps(mando && keys ? keys[k]! : null)}>
            {links && keys ? (
              <Link to={links.paso(keys[k]!)} className="cor-ficha-paso" data-control="ficha-paso">
                {inner}
              </Link>
            ) : (
              <span className="cor-ficha-paso">{inner}</span>
            )}
            {mando && keys && mando(keys[k]!, t)}
          </li>
        );
      })}
    </ol>
  );
};

// PLA-I73-1: where the time went, one bar for the whole initiative and one per step, in the fixed order of the pieces.
const CronoBars = ({ bars, big }: { bars: CronoBar[]; big?: boolean }) => (
  <div className={`cor-crono-bar${big ? " is-big" : ""}`} role="img" aria-label={bars.map((b) => `${b.label} ${b.text}`).join(", ")}>
    {bars.map((b) => (
      <span key={b.tramo} className={`cor-crono-${b.tramo}`} style={{ flexGrow: b.ms }} title={`${b.label}: ${b.text}`} />
    ))}
  </div>
);
const Cronometro = ({ c }: { c: CronoData | undefined }) => {
  const v = cronoView(c);
  if (!v) return null;
  const cw = words(CRONO_WORDS);
  return (
    <section className="cor-crono" aria-label={cw.title}>
      <h4 className="cor-crono-h">
        {cw.title} · {v.headline}
      </h4>
      {v.before ? <p className="cor-crono-before">{v.before}</p> : null}
      <CronoBars bars={v.total} big />
      <ul className="cor-crono-legend">
        {v.total.map((b) => (
          <li key={b.tramo}>
            <i className={`cor-crono-${b.tramo}`} />
            {b.label} <b>{b.text}</b>
          </li>
        ))}
      </ul>
      <ol className="cor-crono-steps">
        {v.steps.map((s) => (
          <li key={s.key}>
            <span className="cor-crono-name">{s.title}</span>
            <CronoBars bars={s.bars} />
            <span className="cor-crono-ms">{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
};

// PLA-I74-1: the run report under the stopwatch: what rescued it (Plania's fixes, his extra clicks, turns Plania freed),
// time per stop, the longest stretch with nobody's turn and the tokens per agent.
export const Informe = ({ r }: { r: RunReport | undefined }) => {
  const v = informeView(r);
  if (!v) return null;
  return (
    <section className="cor-informe" aria-label={v.title}>
      <h4 className="cor-crono-h">{v.title}</h4>
      <ul className="cor-informe-lines">
        <li>
          <b>{v.fixes}</b>
          {v.fixItems.length ? <span className="cor-informe-sub">{v.fixItems.join(" · ")}</span> : null}
        </li>
        <li>
          <b>{v.clicks}</b>
          {v.extra.length ? <span className="cor-informe-sub">{v.extra.map((e) => `${e.label} ×${e.n}`).join(" · ")}</span> : null}
          {v.estimated ? <span className="cor-informe-sub">{v.estimated}</span> : null}
        </li>
        <li>
          <b>{v.heals}</b>
        </li>
        <li>
          <b>{v.gap}</b>
        </li>
        {v.verify ? (
          <li>
            <b>{v.verify}</b>
          </li>
        ) : null}
      </ul>
      <div className="cor-informe-cols">
        <div>
          <h5 className="cor-informe-h">{v.stopsTitle}</h5>
          <dl className="cor-informe-dl">
            {v.stops.map((s) => (
              <div key={s.label}>
                <dt>{s.label}</dt>
                <dd>{s.text}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h5 className="cor-informe-h">{v.tokensTitle}</h5>
          {v.tokens.length ? (
            <dl className="cor-informe-dl">
              {v.tokens.map((t) => (
                <div key={t.agent}>
                  <dt>{whoName(t.agent) || t.agent}</dt>
                  <dd>{t.text}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="cor-crono-before">{v.noTokens}</p>
          )}
        </div>
      </div>
    </section>
  );
};

const Delivery = ({ d, m, ui, set, links, now, timeZone, acts, slug }: { d: IdeaDetail; m: RioModel; ui: Ui; set: (p: Partial<Ui>) => void; links: FichaLinks; now: number; timeZone?: string; acts: CorrienteActs; slug: string }) => {
  const w = say();
  const b = d.built ?? null;
  if (ui.sel === "construccion") {
    if (!b)
      return (
        <Empty title={w.notInitiative} line={d.stop === "lista" ? (d.state === "valvula" ? w.notInitiativeOrdered : w.notInitiativeLista) : w.notInitiativeYet} />
      );
    const open = b.prs.filter((p) => p.state === "open").map((p) => `#${p.number}`);
    const merged = b.prs.filter((p) => p.state === "merged").length;
    return (
      <>
        <Eyebrow links={links}>{[`${selName("construccion")} · ${b.key}`, w.builtDone(b.done, b.total), open.length ? w.prsOpen(open.join(", "), open.length) : null, merged ? w.prsMerged(merged) : null].filter(Boolean).join(" · ")}</Eyebrow>
        {b.steps.length ? (
          <PlanSteps titles={b.steps.map((s) => s.title)} keys={b.steps.map((s) => s.key)} chans={b.steps.map((s) => (b.published_at ? "fin" : s.status === "Done" || s.status === "Merged" || s.status === "Released" ? "done" : s.etapa === "te_toca" ? "you" : s.etapa && ["construyendo", "en_qa", "en_revision", "devuelto"].includes(s.etapa) ? "live" : "todo"))} links={links} mando={(key, title) => <Mando slug={slug} k={key} title={title} href={links.paso(key)} acts={acts} />} />
        ) : (
          <p className="cor-text">{w.noSteps}</p>
        )}
        <Cronometro c={b.tiempo} />
        <Informe r={b.informe} />
      </>
    );
  }
  if (ui.sel === "publicado") {
    // PLA-I74-8: a failed production build shows the host's log here.
    if (!b?.published_at && b?.deploy?.state === "error") return <DeployLog d={b.deploy} />;
    if (!b?.published_at) return <Empty title={w.notReleased} line={w.notReleasedLine} />;
    return (
      <>
        <Eyebrow links={links}>{w.releasedEyebrow(dayHm(b.published_at, now, timeZone), b.total)}</Eyebrow>
        <p className="cor-ficha-quote">{w.releasedQuote(d.short ?? d.title)}</p>
        <ul className="cor-ficha-rows">
          {b.evidence.map((e, i) => (
            <li key={i}>
              <State tone="ok">{w.passes}</State>
              <span className="cor-ficha-row-t" title={e.cite}>
                <Key>{e.key}</Key> <b>{e.kind}</b> · {e.cite}
                {e.commit ? ` · ${e.commit.slice(0, 7)}` : ""}
                {e.env ? ` · ${e.env}` : ""}
              </span>
            </li>
          ))}
          {b.prs
            .filter((p) => p.state === "merged")
            .slice(-2)
            .map((p) => (
              <li key={p.number}>
                <State tone="ok">{w.merged}</State>
                <a className="cor-ficha-row-t" href={p.url} target="_blank" rel="noreferrer">
                  <b>PR #{p.number}</b> · {b.steps.find((s) => s.key === p.key)?.title ?? p.key}
                </a>
              </li>
            ))}
          {b.evidence.length === 0 && <li className="cor-muted">{w.noEvidence}</li>}
        </ul>
        <Informe r={b.informe} />
      </>
    );
  }
  const s = d.stops.find((x) => x.stop === ui.sel)!;
  if (d.kind === "initiative" && !d.stops.some((x) => x.delivered)) return <Empty title={w.notFromIdea} line={w.notFromIdeaLine} />;
  // PLA-I106-4: an idea's stop draws the page the initiative draws (ficha-paradas-idea.tsx; lib/ficha-idea.ts says
  // when). What comes back from here goes under that page: only what the page does not have. The parts he can act on
  // (a decision to change, notes pinned on a frame, «Traer los marcos», «Despertar») and what the PO or Research wrote
  // that the page leaves out. A stop with no delivery is one line.
  if (s.stop === "buzon") return null;
  if (s.stop === "lista") {
    if (d.stop !== "lista" && !b) return <Empty title={w.notStarted(selName("lista"))} line={w.waits.lista!} />;
    // PLA-82 (F-16): after «Constrúyelo» the steps no longer wait for his yes: the page says what he said yes to.
    if (b || d.state === "valvula") return null;
    const v = listaView(d, { construyelo: null, caminoTime: null });
    return (
      <>
        <section className="fp-card" data-lista="espera">
          <h4 className="fi-mono fp-cap">{w.listaWhat}</h4>
          <p className="fp-txt">{d.plan_steps.length ? w.listaStepsQuote(d.plan_steps.length) : w.listaPlanQuote}</p>
          {/* PLA-I108-6: and whether building it will need him before the end. */}
          {previsionLines(d.prevision)?.lines.map((l, i) => (
            <p key={i} className="fp-txt fp-prev" data-prevision>
              {l}
            </p>
          ))}
          {d.prevision && <p className="fi-mono fp-prev-n">{words(AL_FINAL_WORDS).esPrevision}</p>}
        </section>
        {(v.steps.rows.length > 0 || v.decisions.rows.length > 0) && (
          <div className="fp-stats">
            {v.steps.rows.length > 0 && (
              <section className="fp-card fp-stat" data-lista="pasos" data-pasos={v.steps.rows.length}>
                <h4 className="fi-mono fp-cap">{v.steps.cap}</h4>
                <ol className="fp-list num">
                  {v.steps.rows.map((x, n) => (
                    <li key={n} className="fp-list-i">
                      <span><Enlazado text={x} /></span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {v.decisions.rows.length > 0 && (
              <section className="fp-card fp-stat" data-lista="decisiones">
                <h4 className="fi-mono fp-cap">{v.decisions.cap}</h4>
                <ul className="fp-list">
                  {v.decisions.rows.map((x) => (
                    <li key={x.question} className="fp-list-i">
                      <span>
                        <span className="fp-list-q"><Enlazado text={x.question} /></span>
                        <Enlazado text={x.answer} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </>
    );
  }
  // PLA-67: the stop it is at, with nobody stuck, is being worked on: it did not «not start».
  if (!s.delivered && s.state === "here" && !d.quiet_since)
    return <Empty title={w.inProgress(selName(s.stop))} line={w.workingNow(d.stage)} />;
  if (!s.delivered)
    return (
      <Empty title={w.notStarted(selName(s.stop))} line={s.state === "here" && d.fallo && !d.queued ? falloLine(d) : s.state === "here" && d.quiet_since ? w.quietSince(dayHm(d.quiet_since, now, timeZone), d.stage) : (w.waits[s.stop] ?? w.afterPrevious)}>
        {s.state === "here" && d.quiet_since && isOpen(d) && (
          <Btn kind="secondary" disabled={acts.busy === `pedido-${d.key}:despertar`} onClick={() => acts.despertar(slug, d.key)} data-control="ficha-despertar">
            {w.wake}
          </Btn>
        )}
      </Empty>
    );
  if (s.stop === "entendido") {
    // PLA-82 (F-10): only what the PO wrote. PLA-112 (F-5): from the PO's own doc, so Research's recommendation does
    // not show as the PO's «Solución». The page above already says the problem, for whom and why now.
    const po = poExtras(d);
    const editable = isOpen(d) && (d.decisions?.length ?? 0) > 0;
    if (!po.understood && !po.cells.length && !editable) return null;
    return (
      <>
        {(po.understood || po.cells.length > 0) && (
          <section className="fp-card fi-po" data-po-ficha>
            {po.understood && (
              <div className="fi-po-c" data-po-celda="entendio">
                <h4 className="fi-mono fp-cap">{w.understoodCap}</h4>
                <p className="fp-txt"><Enlazado text={po.understood} /></p>
              </div>
            )}
            {po.cells.map((c) => (
              <div key={c.key} className="fi-po-c" data-po-celda={c.key}>
                <h4 className="fi-mono fp-cap">{w.cells[c.key]}</h4>
                <div className="fp-txt">
                  <Md>{c.text}</Md>
                </div>
              </div>
            ))}
          </section>
        )}
        {/* AUDIT-8: the PO's open decisions, each with its recommended option in force until he marks another. Read
            only (closed, or already an initiative) they are the page's own cards. */}
        {editable && (
          <Decisiones
            decisions={d.decisions!}
            dec={ui.dec}
            why={ui.why}
            open
            busy={acts.busy === `pedido-${d.key}:decision`}
            forward={forwardOf(d.stage)}
            onMark={(n, option) => set({ dec: { ...ui.dec, [n]: option } })}
            onWhy={(n, text) => set({ why: { ...ui.why, [n]: text } })}
            onSend={(input) => acts.decision(slug, d.key, input)}
          />
        )}
      </>
    );
  }
  if (s.stop === "investigacion")
    // The options, what Research learned and what is unknown are the page's; its own words on which one and why are not.
    return d.research.recommendation ? (
      <section className="fp-card" data-recomienda>
        <h4 className="fi-mono fp-cap">{w.recommends}</h4>
        <div className="fp-txt">
          <Md>{d.research.recommendation}</Md>
        </div>
      </section>
    ) : null;
  if (s.stop === "plan") return null;
  // Diseño. PLA-I88-5: a design made before Plania kept frames is not Artist's miss; it offers to bring them.
  if (!d.frames.length)
    return d.frames_asked ? (
      <p className="fp-card fi-linea" data-marcos="pedidos">
        {w.framesAsked}
      </p>
    ) : d.frames_old ? (
      <p className="fp-card fi-linea" data-marcos="antiguos">
        <span>{w.framesOld}</span>
        <Btn kind="secondary" small disabled={acts.busy === `pedido-${d.key}:marcos`} onClick={() => acts.marcos(slug, d.key)} data-control="ficha-traer-marcos">
          {w.framesBring}
        </Btn>
      </p>
    ) : null;
  // PLA-I119-3: the frames, his notes and his answer are the Diseño page's own review (ficha-diseno.tsx).
  return null;
};

const Trail = ({ d, now, timeZone, set }: { d: IdeaDetail; now: number; timeZone?: string; set: (p: Partial<Ui>) => void }) => {
  const stopOf = (x: PedidoTrailItem): PedidoStop | null => {
    if (x.stop) return x.stop as PedidoStop;
    if (x.kind === "pedido") return "buzon";
    if (x.kind === "entendi") return "entendido";
    if (x.kind === "doc") return ({ Idea: "entendido", Research: "investigacion", Design: "diseno", Plan: "plan" } as Record<string, PedidoStop>)[x.doc?.title ?? ""] ?? null;
    return null;
  };
  const w = say();
  if (!d.trail.length) return <Empty title={w.noTrail} line={w.noTrailLine} />;
  return (
    <ol className="cor-trail" aria-label={w.trail} data-trail={d.trail.length}>
      {[...d.trail].reverse().map((x, i) => {
        const st = stopOf(x);
        return (
          <li key={i} className={x.who === "owner" ? "me" : ""}>
            <time className="cor-cap" dateTime={x.at}>
              {dayHm(x.at, now, timeZone)}
            </time>
            <span className="cor-state">{st ? selName(st) : ""}</span>
            <span className="cor-ellipsis" style={{ flex: 1 }} title={x.text}>
              <b>{whoName(x.who)}</b> · {x.kind === "pedido" ? w.youAsked(d.text) : x.text}
            </span>
            {st && x.kind !== "pedido" && x.kind !== "etapa" && (
              <Btn kind="link" onClick={() => set({ sub: "entrega", sel: st })}>
                {w.see}
              </Btn>
            )}
          </li>
        );
      })}
    </ol>
  );
};

const Nota = ({ d, ui, set, acts, slug }: { d: IdeaDetail; ui: Ui; set: (p: Partial<Ui>) => void; acts: CorrienteActs; slug: string }) => {
  const w = say();
  const [files, setFiles] = useState<File[]>([]);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const busy = acts.busy === `pedido-${d.key}:note`;
  // PLA-148 (F-5): after «Añadir» the box empties; say it went (unless the send failed).
  const [sent, setSent] = useState(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy && !acts.failed[`pedido-${d.key}:note`]) setSent(true);
    wasBusy.current = busy;
  }, [busy, acts.failed, d.key]);
  return (
    <form
      className="cor-ficha-nota"
      onSubmit={(e) => {
        e.preventDefault();
        const text = ui.note.trim().length >= 2 ? ui.note.trim() : files.length ? w.addedPictures(files.length) : "";
        if (!text || busy) return;
        acts.notePedido(slug, d.key, text, files);
        setFiles([]);
      }}
    >
      <label className="cor-label violet" htmlFor={`ficha-nota-${d.key}`}>
        {w.forTeam}
      </label>
      <textarea id={`ficha-nota-${d.key}`} ref={noteRef} rows={3} className="cor-input" value={ui.note} maxLength={1000} placeholder={d.pedido ? w.notePedido : w.noteIdea} onChange={(e) => (set({ note: e.target.value }), setSent(false))} />
      <div className="cor-acts" style={{ marginTop: 0 }}>
        {d.pedido && <Images files={files} onChange={setFiles} textarea={noteRef} disabled={busy} />}
        <Btn kind="secondary" type="submit" disabled={(ui.note.trim().length < 2 && !files.length) || busy} data-control="ficha-nota-enviar">
          {w.add}
        </Btn>
        <span className="cor-cap" role="status" data-nota-enviada={sent || undefined}>
          {sent ? w.noteSent : ""}
        </span>
      </div>
    </form>
  );
};

// ---- «Ahora»: one sentence and one white button

type Tone = "you" | "live" | "calm" | "bad" | "done";
/** PLA-62: the lever the thing's row in the list offered (Pasar a Lista, Hacer primero, Detener, Reenviar): the ficha's
 *  bar carries it too, before its own buttons, so opening a thing never loses what the row could do. */
export const FichaExtra = createContext<ReactNode>(null);

export const Bar = ({ tone, label, children, side }: { tone: Tone; label: string; children: ReactNode; side?: ReactNode }) => {
  const extra = useContext(FichaExtra);
  return (
    <div className={`cor-ficha-ahora ${tone}`} data-ahora={tone} role="region" aria-label={say().now(label)}>
      <i className="cor-ficha-gl" aria-hidden />
      <div className="cor-ficha-ahora-tx">
        <Label tone={tone === "you" ? "amber" : tone === "live" ? "violet" : undefined}>{label}</Label>
        <p>{children}</p>
      </div>
      {extra}
      {side}
    </div>
  );
};

const said = (s: IdeaStop, d: Pick<IdeaDetail, "research">) => {
  const a = s.answer!;
  const w = say();
  if (a.verdict === "ok") return s.stop === "entendido" ? w.saidOkEntendido : s.stop === "investigacion" ? w.saidOkInvestigacion : w.saidOkLiked(s.stop);
  if (a.verdict === "opcion") return w.saidOption(optionLetter(d, a.option));
  if (a.verdict === "corregir") return w.saidCorrected;
  return w.saidChanges(a.notes.length);
};

const InitiativeBar = ({ p, d, b, m, decisions, acts, links }: { p: OrgProject; d: IdeaDetail; b: IdeaBuilt; m: RioModel; decisions: Decision[]; acts: CorrienteActs; links: FichaLinks }) => {
  const w = say();
  const cerrar = useCerrar();
  // PLA-297: a step with a question (or any call that is not a delivery) for the owner is his turn too, and it
  // comes first: the work waits on it.
  const asks = (key: string) => waitingOn(key, decisions).filter((x) => !isDelivery(x));
  const you = b.steps.find((s) => asks(s.key).length > 0) ?? b.steps.find((s) => s.etapa === "te_toca");
  // PLA-341: the step someone builds comes before one that only waits on its review, and an accepted step of an
  // initiative built on one branch (still en_revision until the initiative lands) is not in work.
  const working = b.steps.filter((s) => !s.accepted && s.etapa && ["construyendo", "en_qa", "en_revision", "devuelto"].includes(s.etapa));
  const live = working.find((s) => s.etapa === "construyendo" || s.etapa === "devuelto") ?? working[0];
  if (b.published_at)
    return (
      <Bar tone="calm" label={w.nothingPending} side={<Link className="cor-btn secondary" to={links.pedir} data-control="ficha-ajuste">{w.askTweak}</Link>}>
        {w.released} <span>{w.releasedLine}</span>
      </Bar>
    );
  // PLA-I74-8: a production deploy that failed, builds or waits for its live answer says so before anything else.
  if (b.deploy) return <DeployBar slug={p.slug} b={{ ...b, deploy: b.deploy }} paso={links.paso} />;
  if (b.can_close)
    return (
      <Bar tone="you" label={w.yourTurn} side={<Btn kind="primary" disabled={cerrar.isPending} onClick={() => cerrar.mutate({ slug: p.slug, key: b.key, version: b.version })} data-control="ficha-cerrar-iniciativa">{cerrar.isPending ? w.closing : w.closeInitiative}</Btn>}>
        {w.allDone} <span>{w.allDoneLine}</span>
      </Bar>
    );
  if (you) {
    const n = b.steps.indexOf(you) + 1;
    const t = [...(p.tablero?.initiatives.flatMap((i) => i.tickets) ?? []), ...(p.tablero?.loose ?? [])].find((x) => x.key === you.key);
    const accept = t ? (cardActs(t, { team: p.team, decisions, orders: p.orders, nextFirst: p.next_first }).find((a) => a.kind === "aceptar") as Extract<CardAct, { kind: "aceptar" }> | undefined) : undefined;
    const dl = deliveryFor(you.key, decisions);
    const first = waitingOn(you.key, decisions)[0] ?? null;
    const asked = first && !isDelivery(first) ? first : null;
    return (
      <Bar
        tone="you"
        label={w.yourTurn}
        side={
          <>
            {/* PLA-93: a delivery is accepted on its card, after its before/after; here it is only opened. */}
            {accept && !dl && !asked && (
              <Btn kind="primary" disabled={busyOf(accept, acts) || !!accept.decision.hold} aria-label={acceptWords(accept.decision).aria} onClick={() => run(p.slug, accept, acts)} data-control="ficha-aceptar">
                {w.accept}
              </Btn>
            )}
            {asked ? (
              // PLA-296: the question opens in the step's ficha, answered there; never the company's Te toca.
              <Link className="cor-btn primary" to={withDecision(links.paso(you.key), asked.id)} data-control="ficha-ver-y-responder">
                {words(AQUI_WORDS).answerHere}
              </Link>
            ) : dl ? (
              <Link className="cor-btn primary" to={links.entrega(dl)} data-control="ficha-ver-entrega">
                {w.seeDelivery}
              </Link>
            ) : (
              <Link className={`cor-btn ${accept ? "quiet" : "primary"}`} to={links.paso(you.key)} data-control="ficha-ver-paso">
                {w.seeStep}
              </Link>
            )}
          </>
        }
      >
        {stepWaitLine(n, you.title, first, !!dl || !!accept || !!you.pr)} <span>{asked ? waitLine(asked) : you.pr ? `PR #${you.pr.number}.` : ""}</span>
      </Bar>
    );
  }
  if (live)
    return (
      <Bar tone="live" label={w.tallerBuildsLabel} side={<Link className="cor-btn secondary" to={links.paso(live.key)} data-control="ficha-ver-paso">{w.seeStep}</Link>}>
        {w.onStep(b.steps.indexOf(live) + 1, b.total, live.title)} <span>{w.stageNothingWaits(etapaWord(live.etapa!))}</span>
      </Bar>
    );
  const next = b.steps.find((s) => !["Merged", "Released", "Done"].includes(s.status));
  return (
    <Bar tone="calm" label={m.steps.total ? w.onBoard : w.noStepsLabel} side={next ? <Link className="cor-btn secondary" to={links.paso(next.key)} data-control="ficha-ver-paso">{w.seeStep}</Link> : undefined}>
      {next ? w.nextStep(b.steps.indexOf(next) + 1, next.title) : w.noStepsYet} <span>{next ? w.stageNobody(etapaWord(next.etapa ?? "lista")) : ""}</span>
    </Bar>
  );
};

const Ahora = ({ p, d, m, ui, set, acts, decisions, links }: { p: OrgProject; d: IdeaDetail; m: RioModel; ui: Ui; set: (x: Partial<Ui>) => void; acts: CorrienteActs; decisions: Decision[]; links: FichaLinks }) => {
  const w = say();
  // PLA-I74-6: «Constrúyelo» warns when the project's last check-up is red, more than a day old, or missing.
  const revision = useRevision(p.slug).data;
  const enMesa = useContext(EnMesa);
  const k = d.key;
  const busy = (a: string) => acts.busy === `pedido-${k}:${a}`;
  const send = (stop: PedidoStop, input: Omit<IdeaAnswerInput, "stop">) => acts.respuesta(p.slug, k, { stop, ...input });
  if (d.built) return <InitiativeBar p={p} d={d} b={d.built} m={m} decisions={decisions} acts={acts} links={links} />;
  if (d.guardada)
    return (
      <Bar tone="calm" label={w.saved} side={isOpen(d) && <Btn kind="primary" disabled={busy("restaurar")} onClick={() => acts.pedido(p.slug, k, "restaurar")} data-control="ficha-restaurar-ahora">{w.restore}</Btn>}>
        {w.outOfCurrent} <span>{w.outOfCurrentLine}</span>
      </Bar>
    );
  if (d.question && isOpen(d))
    return (
      <Bar
        tone="you"
        label={w.poAsks}
        side={
          <form
            className="cor-ficha-answer"
            onSubmit={(e) => {
              e.preventDefault();
              if (ui.answer.trim() && !busy("answer")) acts.answerQuestion(p.slug, k, d.question!.id, ui.answer.trim());
            }}
            data-pregunta={d.question.id}
          >
            {/* PLA-I106-4: every option, its whole label; his own words and their button stay together on the row. */}
            {d.question_options.map((o) => (
              <Btn key={o} kind="secondary" disabled={busy("answer")} onClick={() => acts.answerQuestion(p.slug, k, d.question!.id, o)} data-control="ficha-opcion-respuesta">
                {o}
              </Btn>
            ))}
            <span className="cor-ficha-free">
              <input className="cor-input" value={ui.answer} maxLength={1000} placeholder={w.answerHere} aria-label={w.answerLabel} onChange={(e) => set({ answer: e.target.value })} />
              <Btn kind="primary" type="submit" disabled={!ui.answer.trim() || busy("answer")} data-control="ficha-contestar">
                {w.answer}
              </Btn>
            </span>
          </form>
        }
      >
        <span className="cor-ficha-q" data-pregunta-texto>
          <Enlazado text={d.question.text} />
        </span>
      </Bar>
    );
  // PLA-68: an earlier stop the owner opened (Diseño, to pin notes) keeps its own answer bar; Lista keeps «Constrúyelo».
  const opened = ui.sel !== "lista" && STOP_IDS.includes(ui.sel as PedidoStop) ? d.stops.find((x) => x.stop === ui.sel) : null;
  const answering = !!opened && ANSWERABLE.includes(opened.stop) && opened.delivered && d.state !== "valvula";
  if (d.stop === "lista" && isOpen(d) && !answering) {
    if (d.state === "valvula" && stuckOf(p, d)) {
      const at = orderedAt(d);
      return (
        <Bar tone="you" label={w.stuck} side={<Btn kind="primary" disabled={busy("despertar")} onClick={() => acts.despertar(p.slug, k)} data-control="ficha-despertar-valvula">{busy("despertar") ? w.waking : w.wakePo}</Btn>}>
          {at ? w.orderedAt(hm(at)) : w.ordered} <span>{falloLine(d) || w.stuckLine}</span>
        </Bar>
      );
    }
    if (d.state === "valvula")
      return (
        <Bar tone="live" label={w.passing} side={<Btn kind="primary" disabled data-control="ficha-construir">{w.passingButton}</Btn>}>
          {w.ordered} <span>{w.passingLine}</span>
        </Bar>
      );
    // PLA-I82-12 (guided test 4): before «Constrúyelo», the size, whether it migrates the database, and what the PO
    // decided for him (each one changeable on Entendido).
    const facts = buildFacts(d);
    const cw = words(CONSTRUIR_WORDS);
    // PLA-I117-5: on the Resumen the deck under this card shows the decisions; the card keeps the size and the warning.
    const folded = !enMesa && facts.assumed.length + facts.confirmed.length > 0;
    const build = <Btn kind="primary" disabled={busy("construir")} onClick={() => acts.pedido(p.slug, k, "construir")} data-control="ficha-construir">{w.buildIt}</Btn>;
    return (
      <Bar
        tone="you"
        label={w.yourTurn}
        side={
          // PLA-I117-4: on the Resumen the button says, beside it, that nothing is built without it (the canvas's turn card).
          enMesa ? (
            <span className="fh-side">
              {build}
              <span className="fh-hint">{words(FICHA_HOJA_WORDS).nobodyBuilds}</span>
            </span>
          ) : (
            build
          )
        }
      >
        {w.needsBuild} <span>{w.needsBuildLine}</span>
        {/* PLA-I102-2: «Constrúyelo» still works, but he sees when the stages disagree first. */}
        {cuadraLine(d) && (
          <span className="cor-build-cuadra" data-no-cuadra>
            {cuadraLine(d)}
          </span>
        )}
        {/* PLA-I82-36: the size and the folded decisions share one line (they wrap when narrow), the warning follows;
            opened, the decisions scroll inside the bar, so it never runs past the ficha. */}
        <span className="cor-build-meta">
          {(facts.size || facts.migration !== null) && (
            <span className="cor-build-facts" data-construir-migracion={facts.migration === null ? "" : String(facts.migration)}>
              {[facts.size, facts.migration === null ? null : facts.migration ? cw.migration : cw.noMigration].filter(Boolean).join(" · ")}
            </span>
          )}
          {folded && (
            <span className="cor-build-fold" data-construir-decisiones={ui.decided ? "abiertas" : "cerradas"}>
              <span>{cw.fold(facts.assumed.length, facts.confirmed.length)}</span>
              {/* PLA-I106-4: the bar grows with the list (it used to scroll inside itself); the page scrolls. */}
              <button type="button" className="cor-inline" aria-expanded={ui.decided} aria-controls={`ficha-decisiones-${k}`} onClick={() => set({ decided: !ui.decided })} data-control="ficha-ver-decisiones">
                {ui.decided ? cw.close : cw.open}
              </button>
            </span>
          )}
        </span>
        {buildWarning(revision, Date.now()) && (
          <span className="cor-build-warn" role="note" data-aviso-revision>
            {buildWarning(revision, Date.now())}
          </span>
        )}
        {ui.decided && folded && (
          <span className="cor-build-list" id={`ficha-decisiones-${k}`}>
            {facts.assumed.length > 0 && (
              <span className="cor-build-assumed" data-construir-asumidas={facts.assumed.length}>
                <span>{cw.assumedHead(facts.assumed.length)}</span>
                {facts.assumed.map((a) => (
                  <span key={a.n} className="cor-build-assumed-row">
                    <span className="cor-build-line">{a.line}</span>
                    <button type="button" className="cor-inline" aria-label={cw.changeAria(a.question)} onClick={() => set({ sel: "entendido" })} data-control="ficha-cambiar-decision">
                      {cw.change}
                    </button>
                  </span>
                ))}
              </span>
            )}
            {/* PLA-I92-7: what he already confirmed stays in the summary, read as confirmed. */}
            {facts.confirmed.length > 0 && (
              <span className="cor-build-assumed" data-construir-confirmadas={facts.confirmed.length}>
                <span>{cw.confirmedHead(facts.confirmed.length)}</span>
                {facts.confirmed.map((a) => (
                  <span key={a.n} className="cor-build-assumed-row" data-construir-confirmada={a.n}>
                    <span className="cor-build-line">{a.line}</span>
                    <button type="button" className="cor-inline" aria-label={cw.changeAria(a.question)} onClick={() => set({ sel: "entendido" })} data-control="ficha-cambiar-decision">
                      {cw.change}
                    </button>
                  </span>
                ))}
              </span>
            )}
          </span>
        )}
      </Bar>
    );
  }
  // The chosen stop's answer, while it is open and delivered.
  const s = STOP_IDS.includes(ui.sel as PedidoStop) ? d.stops.find((x) => x.stop === ui.sel)! : null;
  if (s && ANSWERABLE.includes(s.stop) && s.delivered && isOpen(d)) {
    // PLA-148 (F-3): these stops go on by themselves; their bar invites a look and does not say «Te toca».
    const bar: { tone: Tone; label: string } = stopBar(s.stop) === "review" ? { tone: "calm", label: w.toReview } : { tone: "you", label: w.yourTurn };
    if (s.answer)
      return (
        <Bar tone="calm" label={selName(s.stop)} side={s.answer.verdict === "ok" && <Btn kind="secondary" disabled={busy("respuesta")} onClick={() => send(s.stop, { verdict: "deshacer" })} data-control="ficha-deshacer">{w.undo}</Btn>}>
          {said(s, d)} <span>{s.answer.verdict === "ok" ? w.nothingStops : w.backTo(selName(s.stop))}</span>
        </Bar>
      );
    if (s.stop === "entendido")
      return (
        <Bar
          tone={bar.tone}
          label={bar.label}
          side={
            <form
              className="cor-ficha-answer"
              onSubmit={(e) => {
                e.preventDefault();
                if (ui.text.trim() && !busy("respuesta")) send("entendido", { verdict: "corregir", text: ui.text.trim() });
              }}
            >
              <input className="cor-input" maxLength={1000} value={ui.text} aria-label={w.wrongLabel} placeholder={w.correctHere} onChange={(e) => set({ text: e.target.value })} />
              {ui.text.trim() ? (
                <Btn kind="primary" type="submit" disabled={busy("respuesta")} data-control="ficha-corregir">
                  {w.correct}
                </Btn>
              ) : (
                <Btn kind="primary" disabled={busy("respuesta")} onClick={() => send("entendido", { verdict: "ok" })} data-control="ficha-ok">
                  {w.thatsRight}
                </Btn>
              )}
            </form>
          }
        >
          {w.rightQ}{" "}
          <span>{d.stop === "entendido" || d.stop === "buzon" ? w.rightNext(selName(nextOnRoute(d, "entendido") ?? "investigacion")) : w.rightAlready(selName(d.stop))}</span>
        </Bar>
      );
    if (s.stop === "investigacion" && d.research.options.length) {
      const rec = recommended(d) ?? 1;
      const pick = ui.pick ?? rec;
      return (
        <Bar
          tone={bar.tone}
          label={bar.label}
          side={
            <form
              className="cor-ficha-answer"
              onSubmit={(e) => {
                e.preventDefault();
                // PLA-148 (F-5): his own words, like Entendido's correction: a note Research reads when it redoes it
                // (with the option he picked, when it is not the recommended one).
                const text = ui.text.trim();
                if (!text || busy("respuesta")) return;
                send("investigacion", pick === rec ? { verdict: "cambios", text } : { verdict: "opcion", option: pick, text });
              }}
            >
              <span className="cor-segbox" role="radiogroup" aria-label={w.optionsLabel}>
                {d.research.options.map((o) => (
                  <Opt key={o.n} on={pick === o.n} role="radio" aria-checked={pick === o.n} onClick={() => set({ pick: o.n })} title={o.title} data-option={o.n}>
                    {optionLetter(d, o.n)}
                  </Opt>
                ))}
              </span>
              <input className="cor-input" maxLength={1000} value={ui.text} aria-label={w.researchWrongLabel} placeholder={w.researchCorrectHere} onChange={(e) => set({ text: e.target.value })} />
              {ui.text.trim() ? (
                <Btn kind="primary" type="submit" disabled={busy("respuesta")} data-control="ficha-corregir">
                  {w.correct}
                </Btn>
              ) : pick === rec ? (
                <Btn kind="primary" disabled={busy("respuesta")} onClick={() => send("investigacion", { verdict: "ok" })} data-control="ficha-ok">
                  {w.goRecommended}
                </Btn>
              ) : (
                <Btn kind="primary" disabled={busy("respuesta")} onClick={() => send("investigacion", { verdict: "opcion", option: pick })} data-control="ficha-opcion">
                  {w.askOption(optionLetter(d, pick))}
                </Btn>
              )}
            </form>
          }
        >
          {w.researchRecommends(optionLetter(d, rec))} <span>{w.pickAnother}</span>
        </Bar>
      );
    }
    // PLA-I119-3: his notes and the button that sends them are at the foot of the notes, under the frames.
    if (s.stop === "diseno" && d.frames.length)
      return (
        <Bar tone={bar.tone} label={bar.label}>
          {w.artistLeft(d.frames.length)} <span>{w.reviewBelow}</span>
        </Bar>
      );
    return (
      <Bar
        tone={bar.tone}
        label={bar.label}
        side={
          ui.asking ? (
            <form
              className="cor-ficha-answer"
              onSubmit={(e) => {
                e.preventDefault();
                if (ui.text.trim() && !busy("respuesta")) send(s.stop, { verdict: "cambios", text: ui.text.trim() });
              }}
            >
              <input className="cor-input" maxLength={1000} value={ui.text} aria-label={w.changeLabel} placeholder={w.changeQ} onChange={(e) => set({ text: e.target.value })} autoFocus />
              <Btn kind="primary" type="submit" disabled={busy("respuesta") || !ui.text.trim()} data-control="ficha-cambios">
                {w.askChanges}
              </Btn>
            </form>
          ) : (
            <>
              <Btn kind="secondary" disabled={busy("respuesta")} onClick={() => set({ asking: true })} data-control="ficha-pide-cambios">
                {w.askChanges}
              </Btn>
              <Btn kind="primary" disabled={busy("respuesta")} onClick={() => send(s.stop, { verdict: "ok" })} data-control="ficha-ok">
                {w.like}
              </Btn>
            </>
          )
        }
      >
        {s.stop === "plan" ? w.planWritten : w.selDelivered(selName(s.stop))} <span>{w.noAnswerNeeded}</span>
      </Bar>
    );
  }
  // Nothing to answer here: what the thing is doing.
  // PLA-I102-5: the bar says how long that stage usually takes.
  if (d.state === "trabajando") return <Bar tone="live" label={w.someoneWorks(whoName(d.who))}>{w.onSel(selName(d.stop))} <span>{[usualLine(d), w.tellsYou].filter(Boolean).join(" · ")}</span></Bar>;
  if (d.queued) return <Bar tone="live" label={w.inQueue(whoName(d.queued))}>{w.takesNextTurn} <span>{w.nothingWaits}</span></Bar>;
  // PLA-356: its last run failed: the bar says why instead of «Quieta» or «En la fila del PO».
  const fallo = isOpen(d) ? falloAviso(d.fallo) : null;
  if (fallo)
    return (
      <Bar tone="calm" label={fallo.cap} side={<Btn kind="secondary" disabled={busy("despertar")} onClick={() => acts.despertar(p.slug, k)} data-control="ficha-despertar-ahora">{w.wake}</Btn>}>
        {fallo.por} <span>{fallo.sigue}</span>
      </Bar>
    );
  if (d.state === "cola")
    return (
      <Bar tone="calm" label={w.poQueue} side={isOpen(d) && <Btn kind="secondary" disabled={busy("despertar")} onClick={() => acts.despertar(p.slug, k)} data-control="ficha-despertar-ahora">{w.wakePo}</Btn>}>
        {w.nobodyTook} <span>{w.inInbox}</span>
      </Bar>
    );
  if (d.quiet_since && isOpen(d))
    return (
      <Bar tone="calm" label={w.quiet} side={<Btn kind="secondary" disabled={busy("despertar")} onClick={() => acts.despertar(p.slug, k)} data-control="ficha-despertar-ahora">{w.wake}</Btn>}>
        {w.nobodySince(hm(d.quiet_since))} <span>{w.wakeTakes(selName(d.stop))}</span>
      </Bar>
    );
  return <Bar tone="calm" label={w.nothingPending}>{isOpen(d) ? w.stillOn(selName(d.stop)) : d.status === "Open" ? w.onBoardAlready : w.ideaClosed} <span>{w.nothingWaits}</span></Bar>;
};

// ---- the ficha

export const Ficha = ({ p, k, now, timeZone, acts, decisions, links, onClose, extra = null }: { p: OrgProject; k: string; now: number; timeZone?: string; acts: CorrienteActs; decisions: Decision[]; links: FichaLinks; onClose: () => void; extra?: ReactNode }) => {
  const w = say();
  const q = useQuery({ queryKey: ["idea", p.slug, k], queryFn: () => api.idea(p.slug, k), refetchInterval: 15_000 });
  const d = q.data;
  // PLA-I92-6: a first read still not back after SLOW_WAIT_MS says the machine is slow instead of loading forever; a
  // read that came back says so too while the server reports slow writes, an overload or an old (cached) ficha.
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (d) return;
    const t = setTimeout(() => setWaited(SLOW_WAIT_MS), SLOW_WAIT_MS);
    return () => clearTimeout(t);
  }, [d, k]);
  const slow = slowLine(d?.load, { waitedMs: d ? 0 : waited, now });
  const slowRow = slow && (
    <p className="cor-cap fi-slow" role="status" data-maquina-lenta>
      <b>{slow.label}</b>: {slow.text}
    </p>
  );
  const here = useLocation();
  const [state, setUi] = useState<Ui | null>(null);
  // The first read decides where it opens; from then on the owner's clicks do.
  // PLA-I94-5: an old step link lands on that step's page (…&parte=paso:<key>).
  const ui = state ?? (d ? initialUi(d, pageFromSearch(here.search)) : null);
  const set = (x: Partial<Ui>) => setUi((u) => (u ? { ...u, ...x } : d ? { ...initialUi(d, pageFromSearch(here.search)), ...x } : u));
  const told = useRef(new Set<string>());
  // When the PO creates the initiative while it is open, the ficha moves to Construcción.
  const builtKey = d?.built?.key ?? null;
  // PLA-I94-5: undefined until the first read, so that read arriving is not taken for the initiative being created
  // (it would throw away the page an old step link asked for).
  const prevBuilt = useRef<string | null | undefined>(d ? builtKey : undefined);
  const loaded = !!d;
  useEffect(() => {
    if (!loaded) return;
    if (builtKey && prevBuilt.current === null) set({ page: "resumen", sel: "construccion", sub: "entrega" });
    prevBuilt.current = builtKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builtKey, loaded]);
  // A sent answer or note shows on the next read: clear what was typed then.
  const [trailN, setTrailN] = useState(0);
  useEffect(() => {
    if (!d) return;
    if (d.trail.length > trailN && trailN > 0) setUi((u) => (u ? { ...u, note: "", answer: "", text: "", asking: false, pins: [], dec: {}, why: {} } : u));
    setTrailN(d.trail.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.trail.length]);
  const s = d && ui && STOP_IDS.includes(ui.sel as PedidoStop) ? d.stops.find((x) => x.stop === ui.sel) : null;
  const shown = !!(ui?.sub === "entrega" && s?.delivered && !s.seen && s.stop !== "buzon" && d?.kind !== "initiative");
  useEffect(() => {
    if (!shown || !d || !s) return;
    const key = `${d.key}:${s.stop}:${s.at}`;
    if (told.current.has(key)) return;
    told.current.add(key);
    acts.visto(p.slug, d.key, s.stop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, s?.stop, d?.key]);
  // PLA-I106-4: a read that failed or is still on its way is one line in the frame's card, never an empty box; the
  // failed one offers «Reintentar» where it happened.
  if (q.isError)
    return (
      <section className="fi-state error" data-ficha={k} aria-label={w.ficha} role="alert" data-error={w.theFicha}>
        <p className="fi-state-t">{words(PARTS).readError(w.theFicha)}</p>
        <button type="button" className="fi-btn" onClick={() => void q.refetch()} data-control="ficha-reintentar">
          {words(PARTS).retry}
        </button>
        <button type="button" className="fi-btn" onClick={onClose} data-control="ficha-cerrar">
          {w.close}
        </button>
      </section>
    );
  if (!d || !ui)
    return (
      <div className="fi-state" data-ficha={k} role="status" aria-busy="true" aria-label={w.reading}>
        <i className="fi-state-dot" aria-hidden />
        <p className="fi-state-t">{w.reading}…</p>
        {slowRow}
      </div>
    );
  const m = rioOf(d);
  const you = m.front === "you";
  const busy = (a: string) => acts.busy === `pedido-${d.key}:${a}`;
  // PLA-I94-1: an initiative opens in its own frame, with the rail on the left; PLA-I102-1: a request and an idea too,
  // marked as an idea, with the desk as their Resumen.
  return (
    <FichaExtra.Provider value={extra}>
      <IniciativaFicha p={p} d={d} m={m} ui={ui} set={set} acts={acts} decisions={decisions} links={links} now={now} timeZone={timeZone} onClose={onClose} slowRow={slowRow} href={`${here.pathname}${here.search}`} />
    </FichaExtra.Provider>
  );
};

// ---- PLA-I94-1: the initiative in its own frame (PLA-IDEA44, canvas pass 2)

const rielSay = () => words(FICHA_RIEL_WORDS);
const STOP_SET = new Set<string>(STOP_IDS);
/** Under 1400px wide the rail keeps one line per stop, except for the steps that wait or are being built.
 *  PLA-I106-6: the width alone decides (the stylesheets' `max-width: 1399px`): the page scrolls now, so a short window
 *  no longer changes the layout. */
function useCompact() {
  const get = () => typeof window !== "undefined" && window.innerWidth < 1400;
  const [c, setC] = useState(get);
  useEffect(() => {
    const on = () => setC(get());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return c;
}

/** PLA-I102-1: an idea stop's eyebrow: the stop, who delivered it and when (or «todavía no»). */
const rielEye = (riel: Riel, page: PageId): string | null => {
  const it = riel.camino.find((c) => c.id === page);
  return it ? (it.time ? it.tip : rielSay().eyebrow.stopTodo(it.name)) : null;
};

const IniciativaFicha = ({ p, d: read, m, ui, set, acts, decisions, links, now, timeZone, onClose, slowRow, href }: { p: OrgProject; d: IdeaDetail; m: RioModel; ui: Ui; set: (x: Partial<Ui>) => void; acts: CorrienteActs; decisions: Decision[]; links: FichaLinks; now: number; timeZone?: string; onClose: () => void; slowRow: ReactNode; href: string }) => {
  // PLA-303: a step going into the test copy by itself is not «te toca» on the rail or in the head.
  const d = aloneSteps(read, decisions);
  const w = say();
  const r = rielSay();
  const b = d.built ?? null;
  // PLA-I102-1: a request or an idea is not an initiative yet: its own key, the idea's head and the desk as Resumen.
  const key = b?.key ?? d.key;
  const idea = !b;
  const open = isOpen(d);
  const compact = useCompact();
  useEscCloses(onClose);
  // The rail writes today's times bare (02:24), as the design does; other days keep their day.
  const riel = rielOf(d, (iso) => {
    const at = dayHm(iso, now, timeZone);
    return at === say().today(hm(iso, timeZone)) ? hm(iso, timeZone) : at;
  });
  // PLA-I106-2: a step this initiative no longer has keeps its page, which says so (ficha-paso.tsx), instead of
  // landing on Resumen without a word.
  const page: PageId = riel.order.includes(ui.page) || pasoKey(ui.page) ? ui.page : "resumen";
  // A stop's page shows that stop's delivery; Resumen (until PLA-I94-2) shows where the work is.
  const go = (id: PageId, hint: PageHint = {}) => set({ page: id, hint, sub: "entrega", asking: false, text: "", ...(STOP_SET.has(id) || id === "construccion" || id === "publicado" ? { sel: id as Sel } : id === "resumen" ? { sel: selOf(d) } : {}) });
  // The old pages move the ficha with set({ sel }); in this frame that opens the stop's page.
  const setHere = (x: Partial<Ui>) => (x.sel && !x.page ? set({ ...x, page: x.sel }) : set(x));
  const { prev, next } = neighbours(riel.order, page);
  const title = ideaName(d.summary || d.title) || d.title;
  const sel = page === "resumen" ? selOf(d) : ui.sel;
  // PLA-I94-2..5: each page draws itself from these; the old delivery, Ahora and trail stay at hand as a fallback.
  const props: FichaPageProps = {
    p,
    d,
    riel,
    page,
    go,
    hint: ui.hint ?? {},
    acts,
    decisions,
    links,
    now,
    timeZone,
    compact,
    fmt: (iso) => dayHm(iso, now, timeZone),
    head: (t, extra = {}) => <PageHead title={t} prev={prev} next={next} go={go} {...extra} />,
    legacy: {
      delivery: <Delivery d={d} m={m} ui={{ ...ui, sel }} set={setHere} links={links} now={now} timeZone={timeZone} acts={acts} slug={p.slug} />,
      ahora: <Ahora p={p} d={d} m={m} ui={{ ...ui, sel: idea ? (STOP_SET.has(page) ? (page as Sel) : d.stop) : selOf(d) }} set={setHere} acts={acts} decisions={decisions} links={links} />,
      trail: <Trail d={d} now={now} timeZone={timeZone} set={setHere} />,
    },
  };
  const body = (): ReactNode => {
    if (idea && ui.sub === "nota")
      return (
        <>
          {props.head(w.note)}
          <div className="fi-legacy" data-parada="nota">
            <Nota d={d} ui={ui} set={set} acts={acts} slug={p.slug} />
          </div>
        </>
      );
    // PLA-I106-4: an idea's stop is the page the initiative draws for that stop, with the turn right under its head,
    // and under it the idea's own parts (a decision to change, notes pinned on a frame, what the stage found).
    // PLA-I111-1: a stop the idea's route leaves out has nothing delivered: its page says why it was not needed.
    if (STOP_SET.has(page) && d.stops.find((s) => s.stop === page)?.skipped) return <ParadaPage {...props} />;
    if (idea && STOP_SET.has(page)) {
      const stop = page as PedidoStop;
      const own = (
        <div className="fi-legacy fi-own" data-parada={page}>
          {props.legacy.delivery}
          {/* PLA-I102-5: what the stage found while it worked stays with its delivery. */}
          <HallazgosDe props={props} stop={stop} />
          {/* PLA-I111-2: «No hace falta» on a stop of the route the idea has not reached. */}
          <RutaBoton {...props} stop={stop} />
        </div>
      );
      if (sharesPage(d, stop))
        return (
          <>
            <ParadaPage
              {...props}
              // An open idea changes its decisions in the block below; the page's read-only cards would say them twice.
              d={stop === "entendido" && open && d.decisions?.length ? { ...d, decisions: [] } : d}
              head={(t, extra = {}) => (
                <>
                  {props.head(t, extra)}
                  {props.legacy.ahora}
                </>
              )}
            />
            {own}
          </>
        );
      return (
        <>
          {props.head(r.titles[stop], { eye: rielEye(riel, page) })}
          {props.legacy.ahora}
          {own}
        </>
      );
    }
    if (page === "resumen") return <ResumenPage {...props} recorrido={<Tiempo {...props} />} />;
    if (STOP_SET.has(page) || page === "construccion" || page === "publicado") return <ParadaPage {...props} />;
    if (pasoKey(page)) return <PasoPage {...props} />;
    if (page === "historial") return <HistorialPage {...props} />;
    return <DocsPage {...props} />;
  };
  const mando = (trigger: "head" | "dots") => (
    <Mando
      slug={p.slug}
      k={key}
      title={title}
      href={href}
      acts={acts}
      trigger={trigger}
      onNote={idea && open ? () => set({ sub: "nota" }) : undefined}
      onDiscarded={idea ? onClose : undefined}
      extra={idea && open && d.pedido && !d.guardada ? [{ id: "guardar", label: w.save, key: "G", why: d.state === "valvula" ? w.saveOff : null, run: () => acts.pedido(p.slug, d.key, "guardar") }] : []}
    />
  );
  const aqui = <AquiTira p={p} k={key} decisions={decisions} acts={acts} skip={idea && d.question && open && !d.guardada ? [`q-${d.question.id}`] : []} />;
  // PLA-I117-4 (canvas «La idea en una hoja: una cosa a la vez», Main board): an idea's Resumen is its own page: a slim
  // top bar (the project, what it is, Historial, Docs, Acciones, ✕) over three columns (ficha-mesa.tsx). The rail is the
  // timeline in its left column; on a phone it stays the folded «Paradas» list (PLA-325).
  // PLA-I117 (the owner: «all pages»): every page of an idea keeps that frame and its left column; the page itself takes
  // the center and right columns.
  // PLA-I118-1 (PLA-IDEA53): an initiative wears the same frame; its left column is ObraLeft (ficha-obra-hoja.tsx) and
  // its Resumen draws the card in the center and the sheet on the right (ficha-resumen.tsx).
  {
    const hw = words(FICHA_HOJA_WORDS);
    const rw = words(FICHA_RESUMEN_WORDS);
    const statePill = b ? (rw.state[b.status] ?? null) : null;
    return (
      <EnHoja.Provider value>
      <section className={`fi${idea ? " idea" : " obra"} fh`} data-ficha={key} data-sel={ui.sel} data-page={page} aria-label={`${kindWord(d)} ${key}: ${title}`}>
        {slowRow}
        <header className="fh-top">
          <div className="fh-rail">
            <Rail riel={riel} page={page} go={go} compact={compact} />
          </div>
          <span className="fi-mono fh-proj">{p.title}</span>
          <span className={`fi-kind fh-kind${idea ? " idea" : ""}`} data-kind={idea ? "idea" : "initiative"}>
            {idea ? r.ideaKind : w.kindInitiative}
          </span>
          {statePill && (
            <span className="fh-kind fh-state" data-estado={b!.status}>
              {statePill}
            </span>
          )}
          <span className="fh-sp" />
          <button type="button" className={`fh-ic${page === "historial" ? " on" : ""}`} onClick={() => go("historial")} title={hw.historial} aria-current={page === "historial" ? "page" : undefined} data-control="ficha-parada-historial">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
              <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M12 7v5l3 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span className="fh-ic-t">{hw.historial}</span>
          </button>
          <button type="button" className={`fh-ic${page === "docs" ? " on" : ""}`} onClick={() => go("docs")} title={hw.docs} aria-current={page === "docs" ? "page" : undefined} data-control="ficha-parada-docs">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
              <path d="M7 3h7l5 5v13H7z M14 3v5h5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
            <span className="fh-ic-t">{hw.docs}</span>
            <span className="fi-mono fh-ic-n">{riel.docs}</span>
          </button>
          {mando("dots")}
          <CloseFicha onClose={onClose} label={r.closeFicha} />
        </header>
        {becameLine(d) && (
          <p className="cor-text fi-became" data-idea-promovida={d.key}>
            {becameLine(d)}{" "}
            <Btn kind="quiet" small onClick={() => go("entendido")} data-control="ficha-ver-idea">
              {w.readIdea}
            </Btn>
          </p>
        )}
        <section className="fi-main fh-page" id={`ficha-panel-${key}`} data-panel={page} aria-label={title}>
          <div className={`fh-grid${page === "resumen" && ui.sub !== "nota" ? "" : " wide"}`} data-mesa={page === "resumen" && idea ? d.key : undefined}>
            {idea ? <HojaLeft props={props} title={title} /> : <ObraLeft props={props} title={title} />}
            {page === "resumen" && ui.sub !== "nota" ? (
              idea ? <MesaPage {...props} bar={props.legacy.ahora} aqui={aqui} /> : <ResumenPage {...props} recorrido={<Tiempo {...props} />} aqui={aqui} />
            ) : (
              <div className="fh-center fh-wide">
                {body()}
                {aqui}
              </div>
            )}
          </div>
        </section>
      </section>
      </EnHoja.Provider>
    );
  }

};
