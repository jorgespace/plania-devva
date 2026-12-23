// PLA-I64 (PLA-IDEA28, boards A1-A4): a project from the inside, one screen. Every thing of the project in one list
// (lib/cosas.ts), one row each: its name, its steps and what it needs, grouped by what it needs (Te toca, Se mueve, En
// fila, Quieto), always in that order; Hecho and the shelf are one line each. A long group folds («Ver las otras N»).
// Redesign (canvas «Todo, Mapa y Marca redesign», boards Main, TodoFiltro … TodoMovilPausa): each thing is a glass
// card with its steps as segments that open; the counts above are pills that filter; a thing's quick look and a step
// open in a drawer floating at the right (todo-cajon.tsx, lado.tsx) without leaving the list; on a phone each thing is
// a card and its steps come up as a sheet (tramos.tsx). Styles: todo-night.css (td-). The rules: lib/fila.ts.
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ChevronDown, ChevronRight, ChevronUp, List, MessageSquarePlus, RefreshCw } from "lucide-react";
import type { Decision, OrgProject } from "@/lib/api";
import { COSAS_WORDS, cosasOf, grupoName, tipoName, type Cosa, type Cosas, type Grupo } from "@/lib/cosas";
import { anilloOf, capSolo, cuentaAria, cuentasOf, filaTono, filtrar, foldRows, paradaDe, puntosOf, segmentosOf, tokensLabel, tokensTitle, type Filtro } from "@/lib/fila";
import { Pasos } from "./hilo";
import { ladoFits } from "./lado";
import { useFicha } from "./listas";
import { getLanguage, words, type Language } from "@/lib/i18n";
import { TODO_WORDS } from "@/lib/todo-words";
import { TramosBoton, TramosHoja } from "./tramos";
import { Elegir, MandoLook, mandoRowProps } from "./mando";
import { pick as pickKeys, rangeOf } from "@/lib/mando";
import { tramosCuenta, tramoWords } from "@/lib/tramo";
import { CosaCajon } from "./todo-cajon";

export type TodoLinks = {
  /** Where a row opens (today's view of the thing: its ficha). */
  open: (c: Cosa) => string;
  hecha: (key: string) => string;
  idea: (key: string) => string;
  /** PLA-I3-4: where a step of a row's thread opens (the step's page). PLA-I3-5: with Todo's onPaso, a step opens
   *  in the drawer beside the list instead, and this is the phone's way (639 px and under). Absent: the thread stays
   *  decorative. */
  paso?: (key: string) => string;
  /** Everything done (the Hecho door). */
  hecho: string;
  /** The project's Reanudar (its sheet), for the phone's pause notice. */
  reanudar?: string;
};

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** The fold's measures (canvas): a row is 62 px and the 6 px gap under it; a group's head is 36 px and its gap; the
 *  column head 22 px and its gap; the Hecho and Guardadas lines 36 px each and their gap. The counts sit above the
 *  measured list. */
export const ROW_PX = { toca: 68, mueve: 68, fila: 68, quieto: 68, hecho: 42 } as const;
export const LINE_PX = { head: 28, cuentas: 0, group: 42, folded: 42 } as const;
export const FOLD = { perGroup: 3, hecho: 0, fallback: 420 } as const;
export function foldOf(c: Cosas, open: ReadonlySet<Grupo>, height: number = FOLD.fallback): Record<Grupo, number> {
  const tails = (c.hecho.iniciativas.length > 0 || c.hecho.sueltos > 0 ? 1 : 0) + (c.guardadas > 0 ? 1 : 0);
  const rows = foldRows(
    c.grupos.map((g) => ({ grupo: g.grupo, n: g.cosas.length })),
    open as ReadonlySet<string>,
    height,
    { row: ROW_PX.fila, head: LINE_PX.head, group: LINE_PX.group, tail: ROW_PX.hecho },
    tails,
    FOLD.perGroup,
  );
  return { ...rows, hecho: 0 };
}

/** The words beside a group's name. */
export function groupLine(g: Exclude<Grupo, "hecho">, n: number, paused: boolean, language: Language = getLanguage()): string {
  const w = words(TODO_WORDS, language);
  if (n === 0) return w.emptyLine[g];
  if (g === "toca") return w.tocaLine(n);
  if (g === "mueve") return w.mueveLine(n);
  if (g === "fila") return paused ? w.filaPaused : w.filaLive;
  return w.quietoLine;
}

// PLA-I3-3: an initiative's token figure beside its kind: violet with a dot while one of its steps is live.
const TokensLine = ({ c }: { c: Cosa }) => {
  const live = c.hilo.tramos.some((t) => t.tono === "vivo");
  // The canvas shows the figure once something was spent: «0 tokens» on a thing nobody touched is noise.
  if (!c.tokens || (c.tokens.used === 0 && !live)) return null;
  return (
    <span className={cls("td-tokens", live && "live")} title={tokensTitle(c.tokens)} data-tokens={c.tokens.used}>
      {live && <i aria-hidden />}
      {tokensLabel(c.tokens.used)}
    </span>
  );
};

/** PLA-I3-5: the step open in the drawer beside the list, how a step's click opens it, and how it closes. */
export type Lado = { open: string | null; onPaso: (key: string) => void; onClose?: () => void };

/** PLA-I3-7: an initiative's steps on a phone: one control on its card, and the sheet it opens. */
type Tramos = { open: string | null; onOpen: (key: string) => void };

/** PLA-I80-2: a row that can be chosen for the bar: whether it is, and how a click or «x» changes that. */
type Pick = { on: boolean; onPick: (range: boolean) => void };

/** A thing's steps as segments (each a button that opens the step), the ring of «Publicado» and «3 de 4»; an idea's
 *  six stops as dots and the stop it stands at. */
const Pasitos = ({ c, onOpen, openKey }: { c: Cosa; onOpen?: (k: string) => void; openKey?: string | null }) => {
  const ts = c.hilo.tramos;
  if (ts.length > 0) {
    const segs = segmentosOf(c);
    return (
      <span className="td-hilo" data-hilo={c.hilo.at}>
        {onOpen ? (
          <Pasos tramos={ts} fin={false} label={tramoWords().stepsOf(c.title)} onOpen={onOpen} openKey={openKey} segOf={(i) => segs[i] ?? "resto"} />
        ) : (
          <span className="td-segs" aria-hidden>
            {segs.map((s, i) => (
              <i key={i} className={s} />
            ))}
          </span>
        )}
        <i className={cls("td-ring", anilloOf(c))} aria-hidden />
        <span className="td-cuenta">{tramosCuenta(ts)}</span>
      </span>
    );
  }
  const stop = paradaDe(c.hilo);
  if (stop === null) return <span className="td-hilo" aria-hidden />;
  return (
    <span className="td-hilo idea" data-hilo={c.hilo.at}>
      <span className="td-dots" aria-hidden>
        {puntosOf(c.hilo).map((p, i) => (
          <i key={i} className={p} />
        ))}
      </span>
      <span className="td-cuenta">{stop}</span>
    </span>
  );
};

const Row = ({ c, links, act, mando, pick, lado, tramos, abierta, onCosa }: { c: Cosa; links: TodoLinks; act?: ReactNode; mando?: ReactNode; pick?: Pick; lado?: Lado; tramos?: Tramos; abierta?: boolean; onCosa?: (k: string) => void }) => {
  const tono = filaTono(c);
  const navigate = useNavigate();
  const paso = links.paso;
  // PLA-I3-5: the drawer where it fits; on a phone the step's page.
  const onOpen = paso ? (k: string) => (lado && ladoFits() ? lado.onPaso(k) : navigate(paso(k))) : undefined;
  // PLA-I3-7: drawn only at 639 px and under, where it takes the segments' place.
  const control = !!paso && !!tramos && c.tipo === "iniciativa" && c.hilo.tramos.length > 0;
  // A plain click on the name opens the quick look beside the list (it fits); any other click follows the link to
  // the ficha, as before.
  const look = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!onCosa || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !ladoFits()) return;
    e.preventDefault();
    onCosa(c.key);
  };
  return (
    <li className={cls("td-row", tono, pick?.on && "elegida", abierta && "abierta")} data-cosa={c.key} data-grupo={c.grupo} {...mandoRowProps(mando ? c.key : null, pick ? () => pick.onPick(false) : undefined)}>
      <span className="td-pick">{pick && <Elegir k={c.key} title={c.title} on={pick.on} onPick={pick.onPick} />}</span>
      <Link to={links.open(c)} className="td-nm" onClick={look} data-control="abrir-cosa">
        <span className="td-ids">
          <span className="td-tipo">{tipoName(c.tipo)}</span>
          <TokensLine c={c} />
        </span>
        <b className="td-t" title={c.full ?? c.title}>
          {c.title}
        </b>
      </Link>
      <Pasitos c={c} onOpen={onOpen} openKey={lado ? lado.open : undefined} />
      <span className="td-que">
        <span className="td-cap">{capSolo(c.cap)}</span>
        <span className="td-espera" title={c.espera}>
          {c.espera}
        </span>
        {c.trabaja && (
          <span className="td-trabaja" data-trabaja>
            {c.trabaja}
          </span>
        )}
      </span>
      <span className="td-acts">
        {control && <TramosBoton c={c} open={tramos!.open === c.key} onOpen={() => tramos!.onOpen(c.key)} />}
        {act}
        {mando}
      </span>
    </li>
  );
};

/** PLA-I3-3: the counts above the list (Todo, Te toca, Se mueve, En fila, Quieto), each a pressed-state pill that
 *  filters it, and Hecho as the link to its door. */
export const Cuentas = ({ cosas, filtro, onFiltro, hechoHref }: { cosas: Cosas; filtro: Filtro; onFiltro: (f: Filtro) => void; hechoHref: string }) => {
  const { cuentas, hecho } = cuentasOf(cosas);
  return (
    <div className="td-cuentas" role="group" aria-label={words(TODO_WORDS).filterList} data-cuentas>
      {cuentas.map((k) => (
        <button key={k.id} type="button" className={cls("td-pill", k.n > 0 && k.id === "toca" && "toca", k.n > 0 && k.id === "mueve" && "mueve")} aria-pressed={filtro === k.id} aria-label={cuentaAria(k)} onClick={() => onFiltro(k.id)} data-control={`filtro-${k.id}`}>
          {k.n > 0 && (k.id === "toca" || k.id === "mueve") && <i className="td-dot" aria-hidden />}
          {k.label}
          <b>{k.n}</b>
        </button>
      ))}
      <span className="td-sep" aria-hidden />
      <Link className="td-pill hecho" to={hechoHref} aria-label={words(TODO_WORDS).doneAria(hecho)} data-control="filtro-hecho">
        {grupoName("hecho")}
        <b>{hecho}</b>
        <ChevronRight size={14} aria-hidden />
      </Link>
    </div>
  );
};

/** The column heads over the rows. */
const ColHead = () => {
  const w = words(TODO_WORDS);
  return (
    <div className="td-colhead" aria-hidden>
      <span />
      <span>{w.eachThing}</span>
      <span>{w.itsSteps}</span>
      <span>{w.whatsNext}</span>
    </div>
  );
};

const GroupHead = ({ name, n, tone, line, more, expanded, onMore, control }: { name: string; n: number; tone?: string; line: string; more?: string; expanded?: boolean; onMore?: () => void; control?: string }) => (
  <div className="td-grp">
    <h2 className={cls("td-grp-h", tone)}>{`${name} · ${n}`}</h2>
    <span className="td-grp-tx">{line}</span>
    {more && (
      <button type="button" className="td-more" aria-expanded={!!expanded} onClick={onMore} data-control={control}>
        {more}
        {expanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
      </button>
    )}
  </div>
);

// PLA-98: whether the list should take its overflow off the room once more (see the effect in Todo).
export const MAX_FIT_TRIES = 3;
export const shouldRefit = (extra: number, tries: number, over: number, room: number | undefined): boolean =>
  extra > 2 && tries < MAX_FIT_TRIES && (room === undefined || over < room);

/** The empty project: the ghost row says how a thing will look, and the way in (Arma el plan, Pedir). */
const Vacio = ({ plan }: { plan?: ReactNode }) => {
  const w = words(TODO_WORDS);
  const pedir = () => document.querySelector<HTMLButtonElement>(".cor-flota")?.click();
  return (
    <>
      <div className="td-row ghost" data-fantasma>
        <span />
        <span className="td-nm">
          <span className="td-tipo">{w.ghostLabel}</span>
          <b className="td-t">{w.ghostTitle}</b>
        </span>
        <span className="td-hilo idea" aria-hidden>
          <span className="td-dots">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <i key={i} className="resto" />
            ))}
          </span>
        </span>
        <span className="td-que">
          <span className="td-cap">{w.ghostNext}</span>
          <span className="td-espera">{w.ghostWait}</span>
        </span>
      </div>
      <div className="td-vacio">
        <span className="td-vacio-ic" aria-hidden>
          <List size={22} />
        </span>
        <h2>{w.nothingYet}</h2>
        <p>{w.planNudge}</p>
        <div className="td-vacio-acts">
          {plan}
          <button type="button" className="td-b quiet" onClick={pedir} data-control="vacio-pedir">
            <MessageSquarePlus size={16} aria-hidden />
            {w.askSomething}
          </button>
        </div>
      </div>
    </>
  );
};

export const TodoList = ({
  p,
  cosas,
  links,
  companyPaused,
  actOf,
  mandoOf,
  barra,
  plan,
  lado,
  cosa,
  onCosa,
  nudge,
}: {
  p: OrgProject;
  cosas: Cosas;
  links: TodoLinks;
  timeZone?: string;
  companyPaused: boolean;
  actOf?: (c: Cosa) => ReactNode;
  /** PLA-I80-1: El mando on a row (null: none for this kind of row). */
  mandoOf?: (c: Cosa) => ReactNode;
  /** PLA-I80-2: the bar for the chosen rows (rows with El mando can be chosen); keep(keys) leaves only those chosen. */
  barra?: (chosen: Cosa[], clear: () => void, keep: (keys: string[]) => void) => ReactNode;
  lado?: Lado;
  /** PLA-I64-5: the empty project's «Arma el plan» (null: not offered, e.g. a plan is already asked for). */
  plan?: ReactNode;
  /** The thing whose quick look is open beside the list, and how a row's name opens it. */
  cosa?: string | null;
  onCosa?: (k: string) => void;
  /** The project's next move when nothing waits on him, at the right of the counts. */
  nudge?: ReactNode;
}) => {
  const w = words(TODO_WORDS);
  const [open, setOpen] = useState<Set<Grupo>>(new Set());
  // PLA-I3-3: the count pressed above the list; a group's count shows that group whole.
  const [filtro, setFiltro] = useState<Filtro>("todo");
  // PLA-I3-7: the initiative whose steps' sheet is open (a phone's control opens it).
  const [tramosDe, setTramosDe] = useState<string | null>(null);
  const tramos = { open: tramosDe, onOpen: setTramosDe };
  const hojaDe = tramosDe ? (cosas.grupos.flatMap((g) => g.cosas).find((c) => c.key === tramosDe) ?? null) : null;
  const vista = filtrar(cosas, filtro);
  // PLA-I80-2: the chosen rows (by key), and the last one clicked for shift+click. A chosen row that left the list
  // (discarded, done) is dropped from the bar.
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const elegibles = barra && mandoOf ? cosas.grupos.flatMap((g) => g.cosas).filter((c) => mandoOf(c) !== null) : [];
  const order = elegibles.map((c) => c.key);
  const chosenCosas = elegibles.filter((c) => chosen.has(c.key));
  const pickOf = (c: Cosa): Pick | undefined =>
    barra && order.includes(c.key)
      ? {
          on: chosen.has(c.key),
          onPick: (range) => {
            setChosen((s) => pickKeys(s, range ? rangeOf(order, anchor.current, c.key) : [c.key], range));
            anchor.current = c.key;
          },
        }
      : undefined;
  const clear = () => {
    setChosen(new Set());
    anchor.current = null;
  };
  const abiertos: ReadonlySet<Grupo> = filtro === "todo" ? open : new Set<Grupo>([filtro]);
  const paused = companyPaused || p.paused;
  // The room the list has (its scroll box), read on every resize.
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const box = ref.current?.closest(".cor-todo-scroll") as HTMLElement | null;
    if (!box || typeof ResizeObserver === "undefined") return;
    const read = () => {
      if (!ref.current) return;
      tries.current = 0;
      setOver(0);
      const pad = parseFloat(getComputedStyle(box).paddingBottom) || 0;
      setRoom(box.getBoundingClientRect().bottom - pad - ref.current.getBoundingClientRect().top + box.scrollTop);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  // PLA-62: rows wrap taller than the estimate on narrow screens; what still overflows after a render is taken off the
  // room once (until the box changes size), so the fold settles on what really fits. Opened groups may scroll.
  const [over, setOver] = useState(0);
  // PLA-98 (guided test PLA-86): it corrects at most MAX_FIT_TRIES times per box size, and never past the room itself;
  // what still overflows then scrolls.
  const tries = useRef(0);
  const shown = foldOf(vista, abiertos, room === undefined ? undefined : room - over);
  useLayoutEffect(() => {
    const box = ref.current?.closest(".cor-todo-scroll") as HTMLElement | null;
    if (!box || abiertos.size > 0) return;
    const extra = box.scrollHeight - box.clientHeight;
    if (!shouldRefit(extra, tries.current, over, room)) return;
    tries.current += 1;
    setOver((o) => o + extra);
  });
  const toggle = (g: Grupo) => setOpen((s) => (s.has(g) ? new Set([...s].filter((x) => x !== g)) : new Set([...s, g])));
  // PLA-I3-3: the counts say every group's size, so only groups with rows get a head; a pressed count whose group is
  // empty says so in its line.
  const grupos = vista.grupos.filter((g) => g.cosas.length > 0 || filtro !== "todo");
  const top = (
    <div className="td-top">
      <Cuentas cosas={cosas} filtro={filtro} onFiltro={setFiltro} hechoHref={links.hecho} />
      {nudge && <div className="td-nudge">{nudge}</div>}
    </div>
  );
  const pauseNote = p.paused && !companyPaused && links.reanudar && (
    <div className="td-notice amber td-phone-only" role="status" data-pausa-movil>
      <i aria-hidden />
      <span>{w.pausedLine(p.title)}</span>
      <Link className="td-b amber sm" to={links.reanudar} data-control="reanudar-movil">
        {w.resume}
      </Link>
    </div>
  );
  const hecho = vista.hecho;
  const guardadasOpen = open.has("guardadas" as Grupo);
  if (cosas.abiertas === 0 && hecho.iniciativas.length === 0 && hecho.sueltos === 0)
    return (
      <>
        {top}
        <div className="cor-todo-list td-list" ref={ref} data-todo={p.slug} data-abiertas={0} data-vacio>
          <ColHead />
          <Vacio plan={plan} />
        </div>
      </>
    );
  return (
    <>
      {top}
      <div className={cls("cor-todo-list td-list", order.length > 0 && "elegir")} ref={ref} data-todo={p.slug} data-abiertas={cosas.abiertas}>
        <ColHead />
        {pauseNote}
        {grupos.map((g) => {
          const n = g.cosas.length;
          const k = shown[g.grupo];
          const more = n - k;
          const tone = n > 0 && (g.grupo === "toca" || g.grupo === "mueve") ? g.grupo : undefined;
          return (
            <section key={g.grupo} aria-label={grupoName(g.grupo)} data-grupo={g.grupo}>
              <GroupHead
                name={grupoName(g.grupo)}
                n={n}
                tone={tone}
                line={groupLine(g.grupo, n, paused)}
                more={filtro === "todo" && (more > 0 || open.has(g.grupo)) ? (open.has(g.grupo) ? w.seeLess : k === 0 ? (n === 1 ? w.seeIt : w.seeAll(n)) : more === 1 ? w.seeOther : w.seeOthers(more)) : undefined}
                expanded={open.has(g.grupo)}
                onMore={() => toggle(g.grupo)}
                control={`ver-${g.grupo}`}
              />
              {k > 0 && (
                <ul className="td-rows">
                  {g.cosas.slice(0, k).map((c) => (
                    <Row key={c.key} c={c} links={links} act={actOf?.(c)} mando={mandoOf?.(c)} pick={pickOf(c)} lado={lado} tramos={tramos} abierta={cosa === c.key || (!!lado?.open && c.hilo.tramos.some((t) => t.key === lado.open))} onCosa={onCosa} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        {filtro === "todo" && (hecho.iniciativas.length > 0 || hecho.sueltos > 0) && (
          <section aria-label={grupoName("hecho")} data-grupo="hecho">
            <div className="td-grp">
              <h2 className="td-grp-h hecho">{[grupoName("hecho"), hecho.iniciativas.length ? w.initiatives(hecho.iniciativas.length) : null, hecho.sueltos ? w.looseSteps(hecho.sueltos) : null].filter(Boolean).join(" · ")}</h2>
              <Link className="td-more" to={links.hecho} data-control="ver-hecho">
                {w.seeAllDone}
                <ChevronRight size={14} aria-hidden />
              </Link>
            </div>
          </section>
        )}
        {vista.guardadas > 0 && (
          <section aria-label={w.saved} data-guardadas={cosas.guardadas}>
            <div className="td-grp">
              <h2 className="td-grp-h">{`${w.saved} · ${cosas.guardadas}`}</h2>
              <span className="td-grp-tx short">{w.savedLine}</span>
              <button type="button" className="td-more" aria-expanded={guardadasOpen} onClick={() => toggle("guardadas" as Grupo)} data-control="ver-guardadas">
                {guardadasOpen ? w.seeLess : cosas.guardadas === 1 ? w.seeIt : w.seeAll(cosas.guardadas)}
                {guardadasOpen ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              </button>
            </div>
            {guardadasOpen && (
              <ul className="td-rows">
                {cosas.guardadasList.map((g) => (
                  <li key={g.key} className="td-row sm" data-guardada={g.key}>
                    <span />
                    <Link to={links.idea(g.key)} className="td-nm">
                      <b className="td-t">{g.title}</b>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {hojaDe && links.paso && <TramosHoja c={hojaDe} paso={links.paso} onClose={() => setTramosDe(null)} />}
        {barra?.(chosenCosas, clear, (keys) => setChosen(new Set(keys)))}
      </div>
    </>
  );
};

/** While the ficha read is on its way: the counts' place, the column heads and rows as shapes. */
const Leyendo = () => {
  const w = words(TODO_WORDS);
  return (
    <>
      <div className="td-top" aria-hidden>
        <div className="td-cuentas">
          {[70, 92, 104, 86, 82].map((x, i) => (
            <span key={i} className="td-skel" style={{ width: x, height: 36, borderRadius: 18 }} />
          ))}
        </div>
      </div>
      <div className="td-list" role="status" aria-busy="true" aria-label={w.reading}>
        <ColHead />
        <div className="td-leyendo">{w.readingDots}</div>
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="td-row skel" style={{ opacity: 1 - i * 0.11 }} aria-hidden>
            <span />
            <span className="td-skel" style={{ width: 180 - (i % 3) * 30, height: 14, borderRadius: 7 }} />
            <span className="td-skel" style={{ width: 150, height: 8, borderRadius: 4 }} />
            <span className="td-skel" style={{ width: i % 2 ? "70%" : "52%", height: 14, borderRadius: 7 }} />
          </div>
        ))}
      </div>
    </>
  );
};

/** The list with its reads: the company's project (already loaded) and the ficha (ideas, promoted map). */
export const Todo = ({
  p,
  decisions,
  links,
  timeZone,
  companyPaused,
  actOf,
  mandoOf,
  barra,
  top,
  bottom,
  plan,
  lado,
  panel,
}: {
  p: OrgProject;
  decisions: Decision[];
  links: TodoLinks;
  timeZone?: string;
  companyPaused: boolean;
  actOf?: (c: Cosa, cosas: Cosas) => ReactNode;
  mandoOf?: (c: Cosa) => ReactNode;
  barra?: (chosen: Cosa[], clear: () => void, keep: (keys: string[]) => void) => ReactNode;
  /** The nudge at the right of the counts (Cabeza). */
  top?: (cosas: Cosas) => ReactNode;
  bottom?: (cosas: Cosas) => ReactNode;
  plan?: ReactNode;
  lado?: Lado;
  /** PLA-I3-5: the open step's drawer, floating over the list's right side. */
  panel?: (cosas: Cosas) => ReactNode;
}) => {
  const w = words(TODO_WORDS);
  const f = useFicha(p.slug);
  const cosas = cosasOf({ p, decisions, ficha: f.data ?? null, companyPaused });
  // The thing whose quick look is open (a plain click on its name). A step's drawer and the quick look are one place:
  // opening one closes the other.
  const [cosa, setCosa] = useState<string | null>(null);
  const abierta = cosa && !lado?.open ? (cosas.grupos.flatMap((g) => g.cosas).find((c) => c.key === cosa) ?? null) : null;
  const onCosa = (k: string) => {
    if (lado?.open) lado.onClose?.();
    setCosa(k);
  };
  const lad: Lado | undefined = lado && {
    ...lado,
    onPaso: (k) => {
      setCosa(null);
      lado.onPaso(k);
    },
  };
  const drawer = !!abierta || !!lado?.open;
  return (
    <MandoLook.Provider value="td-pop">
      <div className={cls("cor-todo td-page nv-page", drawer && "con-cajon")} data-todo-screen={p.slug}>
        <div className="cor-todo-mid">
          <div className="cor-todo-scroll">
            {f.isError && !f.data ? (
              <div className="td-notice red" role="status" data-todo-error>
                <i aria-hidden />
                <span>{w.readFailedLine}</span>
                <button type="button" className="td-b danger sm" onClick={() => void f.refetch()} data-control="reintentar-ideas">
                  <RefreshCw size={16} aria-hidden />
                  {w.retry}
                </button>
              </div>
            ) : null}
            {f.isLoading ? (
              <Leyendo />
            ) : (
              <TodoList p={p} cosas={cosas} links={links} timeZone={timeZone} companyPaused={companyPaused} actOf={actOf ? (c) => actOf(c, cosas) : undefined} mandoOf={mandoOf} barra={barra} plan={plan} lado={lad} cosa={abierta?.key ?? null} onCosa={onCosa} nudge={top?.(cosas)} />
            )}
          </div>
          {abierta && <CosaCajon c={abierta} act={actOf?.(abierta, cosas)} mando={mandoOf?.(abierta)} href={links.open(abierta)} onPaso={lad && links.paso ? lad.onPaso : undefined} onClose={() => setCosa(null)} />}
          {panel?.(cosas)}
        </div>
        {bottom?.(cosas)}
      </div>
    </MandoLook.Provider>
  );
};

// PLA-I77-6: no Reanudar here; the project bar resumes a paused project. The redesign puts the nudge at the right of
// the counts, with the sentence that says why.
export const Cabeza = ({ nudge, why }: { slug: string; nudge?: ReactNode; why?: string | null }) => {
  if (!nudge) return null;
  return (
    <div className="cor-cabeza td-cabeza" data-cabeza>
      {why && <span className="td-cabeza-tx">{why}</span>}
      {nudge}
    </div>
  );
};

/** The sentence beside the nudge: what the project's next move says it needs. */
export const nudgeWhy = (p: OrgProject, language: Language = getLanguage()): string | null => {
  const v = p.next_move?.verbo;
  return v ? (words(COSAS_WORDS, language).move[v] ?? null) : null;
};
