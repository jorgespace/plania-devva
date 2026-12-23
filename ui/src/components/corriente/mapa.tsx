// PLA-I110-1: the Mapa door, between Todo and Equipo: how the project's app is built, read from its code. Its four
// states: not read yet, no screens, a failed read, a read map.
// PLA-I110-3: the read map drawn by the owner's rule (lib/mapa-layout.ts): the home page at the centre, the menu bar's
// tabs on a ring, each other part next to the tab that opens it most, outside and few-use parts in the corners.
// PLA-I110-4: a part open (ver=parte:<key>) shows its groups, ways in and shared pieces; a screen open
// (ver=pantalla:<route>) its photo, address, files, ways in and out, what it shares and «Pedir un cambio aquí».
// Mapa redesign (canvas «Todo, Mapa y Marca redesign», boards Mapa*): the map takes the whole screen; what was the side
// card is the chips on top and the floating drawer («Cómo está hecha», «Pantallas sin camino», «Renombrar partes»);
// a part or a screen opens in the same drawer over the map instead of changing page; on a phone the drawer is a sheet
// and the parts outside the ring are lists under it. Rules and words: lib/mapa-vista.ts, lib/mapa-door.ts, lib/mapa.ts.
// The door never shows a change, step or initiative.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, CircleHelp, Eye, FileText, Image as ImageIcon, Layers, MessageSquarePlus, Monitor, RefreshCw, TriangleAlert, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { mapaDoorCount, mapaHead, mapaState, mapaWords, type MapaFotos, type MapaRead } from "@/lib/mapa";
import { mainScreen, mapaDoorWords, mapaFacts, missingRoutes, namesUpTo, partView, pedirFromScreen, photoTour, screenFotoLine, screenName, screenView, sinCamino, tourStep, type MapaFotoGrande, type MapaMap, type MapaScreenView } from "@/lib/mapa-door";
import { mapaLayout, type MapaLayout } from "@/lib/mapa-layout";
import { cajonOf, fotosNews, mapaChips, mapaFocus, mapaVistaWords, newsKey, phoneSplit, toggleOwn, type MapaNews, type MapaOwn } from "@/lib/mapa-vista";
import type { PedirAqui } from "@/lib/pedir-aqui";
import { Dibujo, NoFoto, Thumb } from "./mapa-dibujo";

// PLA-I114-4: while photos are being taken the map is read every few seconds, so it fills in as they land.
export const useMapa = (slug: string) =>
  useQuery({ queryKey: ["mapa", slug], queryFn: () => api.mapa(slug), staleTime: 60_000, refetchInterval: (q) => (q.state.data?.fotos?.state === "taking" ? 4000 : 120_000) });

export type MapaOpen = { kind: "parte"; key: string } | { kind: "pantalla"; route: string } | null;
// PLA-I114-3: onPedirAqui opens the project's Pedir with the screen's card; without it, «Pedir un cambio aquí» is the
// old link to the Pedir page with the screen named in the box.
type Hrefs = { hrefOf: (ver: Exclude<MapaOpen, null> | null) => string; pedirHref: (texto: string) => string; onPedirAqui?: (a: PedirAqui) => void };
type P = { slug: string; title: string };

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** A phone: the drawer comes up as a sheet and the parts outside the ring are lists. */
function usePhone() {
  const q = "(max-width: 720px)";
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setPhone(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return phone;
}

/** PLA-I110-2: «Leer otra vez»: reads the start branch's code now and shows the new map. */
function useReleer(slug: string) {
  const w = mapaWords();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      client.setQueryData(["mapa", slug], await api.mapaLeer(slug));
    } catch (e) {
      setError(e instanceof ApiError && e.code === "MAP_NO_REPO" ? w.noRepo : w.failed);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}
type Releer = ReturnType<typeof useReleer>;

/**
 * PLA-I114-4: «Tomar fotos». On the map and on a part: the screens without a photo. On a screen: that one, again if it
 * has a photo. The pass goes on in the background on the test copy; the map fills in as it reads again.
 */
function useTomar(slug: string) {
  const d = mapaDoorWords();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (ask: { routes?: string[]; route?: string }) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.mapaFotos(slug, ask);
      client.setQueryData<MapaRead>(["mapa", slug], (old) => (old ? { ...old, fotos: r.fotos } : old));
    } catch (e) {
      setError(e instanceof ApiError && e.code === "PHOTOS_RUNNING" ? d.fotosRunning : d.tomarError);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, clear: () => setError(null) };
}
type Tomar = ReturnType<typeof useTomar>;

export function Mapa({ p, open = null, hrefOf, pedirHref, onPedirAqui }: { p: P; open?: MapaOpen } & Hrefs) {
  const q = useMapa(p.slug);
  const releer = useReleer(p.slug);
  if (!q.data) return <div className="mpn nv-page" data-mapa={p.slug} aria-busy={q.isLoading || undefined} />;
  const r = q.data;
  const state = mapaState(r);
  if (state === "map" && r.read) return <Lienzo p={p} r={r} map={r.read} open={open} releer={releer} hrefOf={hrefOf} pedirHref={pedirHref} onPedirAqui={onPedirAqui} />;
  return <Vacio slug={p.slug} state={state} r={r} releer={releer} />;
}

// ---- before a map: not read, reading, no screens, a failed read (boards MapaSinLeer, MapaLeyendo, MapaSinPantallas,
// MapaError)

function Vacio({ slug, state, r, releer }: { slug: string; state: ReturnType<typeof mapaState>; r: MapaRead; releer: Releer }) {
  const w = mapaWords();
  const v = mapaVistaWords();
  // A read asked for and refused (no repository) is a failed read too.
  const failed = state === "failed" || !!releer.error;
  const kind = releer.busy ? "leyendo" : failed ? "error" : state === "none" ? "none" : "unread";
  const again = (primary: boolean) => (
    <button type="button" className={cls("mpn-b", primary ? "primary" : "secondary")} onClick={() => void releer.run()} disabled={releer.busy} data-control="mapa-leer">
      <RefreshCw size={16} aria-hidden />
      {w.reread}
    </button>
  );
  return (
    <div className="mpn mpn-vacio nv-page" data-mapa={slug} data-state={kind === "leyendo" ? "reading" : kind === "error" ? "failed" : state}>
      <span className="mpn-ghost" aria-hidden />
      <span className="mpn-ghost far" aria-hidden />
      {kind === "leyendo" && (
        <>
          {[[0, -190, 44], [285, -59, 38], [176, 154, 34], [-176, 154, 42], [-285, -59, 42]].map(([x, y, s], i) => (
            <span key={i} className="mpn-skel" style={{ left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)`, width: 2 * s!, height: 2 * s! }} aria-hidden />
          ))}
        </>
      )}
      <div className="mpn-empty" role={kind === "leyendo" ? "status" : undefined} aria-busy={kind === "leyendo" || undefined}>
        <span className="mpn-eye">{w.eyebrow}</span>
        {kind === "leyendo" ? (
          <>
            <span className="mpn-spin" aria-hidden>
              <RefreshCw size={26} />
            </span>
            <h2>{v.reading}</h2>
          </>
        ) : (
          <>
            <span className={cls("mpn-eic", kind === "error" && "red")} aria-hidden>
              {kind === "error" ? <TriangleAlert size={22} /> : kind === "none" ? <Monitor size={22} /> : <Layers size={22} />}
            </span>
            <h2>{kind === "error" ? w.failed : kind === "none" ? w.none : w.unread}</h2>
            <p>{kind === "error" ? (releer.error ?? r.read?.error ?? "") : kind === "none" ? w.noneLine : w.unreadLine}</p>
            <div className="mpn-acts center">{again(kind !== "none")}</div>
          </>
        )}
      </div>
    </div>
  );
}

// ---- the read map (boards Mapa, MapaLeyenda, MapaFotos, MapaHecha, MapaParte, MapaPantalla, MapaPantallaLleva,
// MapaSinCamino, MapaRenombrar, MapaMovil*)

/** The stage's size, measured, so the layout is drawn for the room the screen has. */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const b = el.getBoundingClientRect();
      setSize((s) => (s && Math.abs(s.w - b.width) < 1 && Math.abs(s.h - b.height) < 1 ? s : { w: Math.floor(b.width), h: Math.floor(b.height) }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function Lienzo({ p, r, map, open, releer, hrefOf, pedirHref, onPedirAqui }: { p: P; r: MapaRead; map: MapaMap; open: MapaOpen; releer: Releer } & Hrefs) {
  const w = mapaWords();
  const d = mapaDoorWords();
  const v = mapaVistaWords();
  const phone = usePhone();
  const navigate = useNavigate();
  const tomar = useTomar(p.slug);
  const [own, setOwn] = useState<MapaOwn | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [grande, setGrande] = useState<string | null>(null);
  const cajon = cajonOf(map, open, own);
  const drawer = cajon && cajon.kind !== "leyenda" ? cajon : null;
  const focus = useMemo(() => mapaFocus(map, cajon, editing), [map, cajon, editing]);
  const chips = useMemo(() => mapaChips(map), [map]);
  const head = mapaHead(r);
  const fotos = r.fotos ?? null;
  const taking = fotos?.state === "taking";

  // A drawer of the screen's own and a part or screen in the address never show together.
  const choose = (want: MapaOwn["kind"]) => {
    setOwn((now) => toggleOwn(cajon?.kind === want ? now : null, want));
    if (open) void navigate(hrefOf(null));
  };
  const close = useCallback(() => {
    setOwn(null);
    setEditing(null);
    if (open) void navigate(hrefOf(null));
  }, [open, navigate, hrefOf]);
  useEffect(() => {
    if (open) setOwn(null);
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !grande && cajon) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cajon, grande, close]);

  // The photo pass's news, told until closed; an error asking for photos is told the same way.
  const [shut, setShut] = useState<string | null>(null);
  const key = newsKey(fotos);
  const [barRef, barSize] = useSize<HTMLDivElement>();
  const [newsRef, newsSize] = useSize<HTMLDivElement>();
  const news: MapaNews[] = [...(tomar.error ? [{ tone: "red" as const, text: tomar.error }] : []), ...(key && key !== shut ? fotosNews(fotos) : [])];
  const closeNews = () => {
    tomar.clear();
    setShut(key);
  };

  const missingAll = chips.missing;
  const tomarAll = missingAll.length ? () => void tomar.run({ routes: missingAll }) : null;
  const partTo = (k: string) => hrefOf({ kind: "parte", key: k });
  const screenTo = (route: string) => hrefOf({ kind: "pantalla", route });

  return (
    <div
      className={cls("mpn nv-page", drawer && "open", phone && "phone")}
      data-mapa={p.slug}
      data-state="map"
      data-cajon={cajon?.kind}
      style={
        {
          // The bar starts 12px down and leaves 12px under it; one row of chips is the 60px the CSS falls back to.
          ...(barSize?.h ? { "--mpn-bar": `${barSize.h + 24}px` } : null),
          ...(newsSize?.h ? { "--mpn-news-h": `${newsSize.h + 10}px` } : null),
        } as CSSProperties
      }
    >
      <div className="mpn-top" ref={barRef}>
        <div className="mpn-chips" role="group" aria-label={v.chipsLabel}>
          <button type="button" className={cls("mpn-chip", cajon?.kind === "hecha" && "on")} aria-expanded={cajon?.kind === "hecha"} onClick={() => choose("hecha")} data-control="hecha">
            <Layers size={14} aria-hidden />
            <span>
              <b>{chips.screens}</b> {v.screensNoun(chips.screens)} · <b>{chips.parts}</b> {v.partsNoun(chips.parts)}
            </span>
          </button>
          {chips.sin > 0 && (
            <button type="button" className={cls("mpn-chip amber", cajon?.kind === "sin" && "on")} aria-expanded={cajon?.kind === "sin"} onClick={() => choose("sin")} data-control="ver-sin">
              <i className="mpn-dotc" aria-hidden />
              {v.sinChip(chips.sin)}
            </button>
          )}
          <span className="mpn-chip still" data-chip="fotos">
            <ImageIcon size={14} aria-hidden />
            <span>
              <b>{chips.withPhoto}</b> {v.fotosChip(chips.photographable)}
            </span>
          </span>
          {(taking || tomarAll) && (
            <button type="button" className="mpn-chip dashed" onClick={tomarAll ?? undefined} disabled={taking || tomar.busy} data-control="tomar-faltan">
              {taking ? d.tomandoCorto : d.tomarFaltan(missingAll.length)}
            </button>
          )}
          <button type="button" className={cls("mpn-chip", cajon?.kind === "leyenda" && "on")} aria-expanded={cajon?.kind === "leyenda"} onClick={() => choose("leyenda")} data-control="leyenda">
            <CircleHelp size={14} aria-hidden />
            {v.legendChip}
          </button>
        </div>
        <div className="mpn-chips end">
          {head?.from && <code className="mpn-from">{head.from}</code>}
          <button type="button" className={cls("mpn-chip", cajon?.kind === "renombrar" && "on")} aria-expanded={cajon?.kind === "renombrar"} onClick={() => choose("renombrar")} data-control="renombrar">
            {d.rename}
          </button>
          <button type="button" className="mpn-chip" onClick={() => void releer.run()} disabled={releer.busy} data-control="mapa-leer">
            <RefreshCw size={14} aria-hidden />
            {releer.busy ? w.rereading : w.reread}
          </button>
        </div>
      </div>
      {/* Always there, so its height is measured: the map moves down under the strips, as on the canvas. */}
      <div className="mpn-news" ref={newsRef}>
        {releer.error && <Notice tone="red">{releer.error}</Notice>}
        {news.map((n, i) => (
          <Notice key={i} tone={n.tone} onClose={n.tone === "blue" ? undefined : closeNews}>
            {n.text}
          </Notice>
        ))}
      </div>
      <Stage map={map} phone={phone} focus={focus} partTo={partTo} sinWord={d.factSin.toLowerCase()} />
      {phone && <Listas map={map} partTo={partTo} />}
      {cajon?.kind === "leyenda" && <Leyenda />}
      {drawer && phone && <button type="button" className="mpn-scrim" aria-label={v.close} tabIndex={-1} onClick={close} />}
      {drawer?.kind === "hecha" && <Hecha p={p} map={map} chips={chips} taking={taking} tomar={tomar} onSin={() => setOwn({ kind: "sin" })} onRename={() => setOwn({ kind: "renombrar" })} onClose={close} partTo={partTo} />}
      {drawer?.kind === "sin" && <Sin map={map} onBack={() => setOwn({ kind: "hecha" })} onClose={close} screenTo={screenTo} />}
      {drawer?.kind === "renombrar" && <Renombrar p={p} map={map} onEditing={setEditing} onClose={close} />}
      {drawer?.kind === "parte" && <Parte map={map} partKey={drawer.key} phone={phone} taking={taking} tomar={tomar} onClose={close} hrefOf={hrefOf} />}
      {drawer?.kind === "pantalla" && (
        <Pantalla map={map} route={drawer.route} fotos={fotos} tomar={tomar} onClose={close} hrefOf={hrefOf} pedirHref={pedirHref} onPedirAqui={onPedirAqui} onGrande={() => setGrande(drawer.route)} />
      )}
      {grande && <FotoGrande {...photoTour(map, grande, Date.now())} onClose={() => setGrande(null)} />}
    </div>
  );
}

function Stage({ map, phone, focus, partTo, sinWord }: { map: MapaMap; phone: boolean; focus: ReturnType<typeof mapaFocus>; partTo: (k: string) => string; sinWord: string }) {
  const d = mapaDoorWords();
  const [ref, size] = useSize<HTMLDivElement>();
  const drawn = useMemo(() => (phone ? phoneSplit(map).ring : map), [map, phone]);
  // Opening and closing a drawer swaps between two stage sizes: each size's drawing is kept for this map.
  const drawings = useMemo(() => new Map<string, MapaLayout>(), [drawn, d, sinWord]);
  const layout = useMemo(() => {
    if (!size || size.w <= 120 || size.h <= 120) return null;
    const k = `${size.w}x${size.h}`;
    let L = drawings.get(k);
    if (!L) {
      L = mapaLayout(drawn, { w: size.w, h: size.h, words: { screens: d.screens, homeSub: d.homeSub, ringTag: d.ringTag, fueraTag: d.fueraTag, pocosTag: d.pocosTag, sin: sinWord } });
      drawings.set(k, L);
    }
    return L;
  }, [drawn, size, d, sinWord, drawings]);
  return (
    <div className={cls("mpn-stage", phone && drawn.parts.length <= 1 && "solo")} ref={ref} data-mapa-field>
      {layout && <Dibujo layout={layout} map={map} focus={focus} small={phone} hrefOf={partTo} sinWord={sinWord} />}
    </div>
  );
}

/** Phone: the parts outside the ring, as chips by where they sit (board MapaMovil). */
function Listas({ map, partTo }: { map: MapaMap; partTo: (k: string) => string }) {
  const w = mapaWords();
  const d = mapaDoorWords();
  const { lists } = useMemo(() => phoneSplit(map), [map]);
  if (!lists.length) return null;
  return (
    <div className="mpn-listas">
      {lists.map((l) => (
        <section key={l.place} className="mpn-lista" data-lista={l.place}>
          <h3 className="mpn-eye">{w.place[l.place]}</h3>
          <div>
            {l.parts.map((x) => {
              const main = mainScreen(map, x.key);
              const photo = main ? (map.photos?.[main.route]?.url ?? null) : null;
              return (
                <Link key={x.key} to={partTo(x.key)} className={cls("mpn-pchip", l.place !== "abre" && "dashed")} data-part={x.key}>
                  <Thumb url={photo} w={40} h={28} />
                  <span>
                    <b>{x.name}</b>
                    <em>{d.screens(x.screens)}</em>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---- small pieces: a notice strip, the drawer's frame, a fact

function Notice({ tone, children, action, onClose }: { tone: MapaNews["tone"]; children: ReactNode; action?: ReactNode; onClose?: () => void }) {
  const v = mapaVistaWords();
  return (
    <div className={cls("mpn-notice", tone)} role="status" data-fotos-line={tone}>
      <i aria-hidden />
      <span>{children}</span>
      {action}
      {onClose && (
        <button type="button" className="mpn-x sm" aria-label={v.close} onClick={onClose}>
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

function Cajon({ title, sub, badge, lead, width, full, onClose, children, foot, ...rest }: { title: string; sub?: ReactNode; badge?: ReactNode; lead?: ReactNode; width: number; full?: boolean; onClose: () => void; children: ReactNode; foot?: ReactNode } & Record<`data-${string}`, string>) {
  const v = mapaVistaWords();
  const x = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    x.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <aside className={cls("mpn-cajon", full && "full")} style={{ width }} aria-label={title} {...rest}>
      <span className="mpn-grip" aria-hidden />
      <header className={cls("mpn-ch", lead ? "lead" : null)}>
        {lead}
        <div className="mpn-cht">
          <h2>
            {title}
            {badge}
          </h2>
          {sub && <span>{sub}</span>}
        </div>
        <button ref={x} type="button" className="mpn-x" aria-label={v.close} onClick={onClose} data-control="cerrar-cajon">
          <X size={16} aria-hidden />
        </button>
      </header>
      {children}
      {foot && <footer className="mpn-cf">{foot}</footer>}
    </aside>
  );
}

const Fact = ({ label, warn, children, ...rest }: { label: string; warn?: boolean; children: ReactNode } & Record<`data-${string}`, string>) => (
  <div className={cls("mpn-fact", warn && "warn")} {...rest}>
    <span className="mpn-eye">{label}</span>
    <p>{children}</p>
  </div>
);

/** One screen as a row: its photo, its name (with «principal» or «sin enlace»), its address, its part. */
function Fila({ map, route, to, main, out, part, on }: { map: MapaMap; route: string; to: string; main?: boolean; out?: boolean; part?: string; on?: boolean }) {
  const v = mapaVistaWords();
  const d = mapaDoorWords();
  return (
    <Link to={to} className={cls("mpn-fila", on && "on")} aria-current={on ? "true" : undefined} data-screen={route}>
      <Thumb url={map.photos?.[route]?.url ?? null} w={52} h={36} />
      <span className="mpn-filat">
        <b>
          {screenName(route)}
          {out && <span className="mpn-tag2 amber">{d.outChip}</span>}
          {main && <span className="mpn-tag2 blue">{v.mainChip}</span>}
        </b>
        <code>{route}</code>
        {part && <span>{part}</span>}
      </span>
      <ChevronRight size={16} aria-hidden />
    </Link>
  );
}

// ---- the legend (board MapaLeyenda)

function Leyenda() {
  const v = mapaVistaWords();
  const li = (glyph: ReactNode, text: ReactNode) => (
    <li>
      <span aria-hidden>{glyph}</span>
      <span>{text}</span>
    </li>
  );
  const lead = ([b, rest]: readonly [string, string]) => (
    <>
      <b>{b}</b>
      {rest}
    </>
  );
  return (
    <section className="mpn-leyenda" aria-label={v.legendTitle} data-leyenda>
      <h2>{v.legendTitle}</h2>
      <h3>{v.legendWhere}</h3>
      <ul>
        {li(<i className="lg-c home" />, lead(v.legendCentre))}
        {li(<i className="lg-ring" />, lead(v.legendRing))}
        {li(<i className="lg-c" />, lead(v.legendNext))}
        {li(<i className="lg-c dashed" />, lead(v.legendCorners))}
      </ul>
      <h3 className="sep">{v.legendSays}</h3>
      <ul>
        {li(
          <span className="lg-two">
            <i className="lg-c small" />
            <i className="lg-c" />
          </span>,
          v.legendSize,
        )}
        {li(<i className="lg-dot" />, v.legendDots)}
        {li(<i className="lg-line" />, v.legendLines)}
        {li(<i className="lg-line weak" />, v.legendWeak)}
        {li(<NoFoto w={22} h={16} />, v.legendNoPhoto)}
        {li(<i className="lg-c amber" />, lead(v.legendSin))}
      </ul>
      <p>{v.legendFoot}</p>
    </section>
  );
}

// ---- «Cómo está hecha» (board MapaHecha)

function Hecha({ p, map, chips, taking, tomar, onSin, onRename, onClose, partTo }: { p: P; map: MapaMap; chips: ReturnType<typeof mapaChips>; taking: boolean; tomar: Tomar; onSin: () => void; onRename: () => void; onClose: () => void; partTo: (k: string) => string }) {
  const d = mapaDoorWords();
  const v = mapaVistaWords();
  const f = useMemo(() => mapaFacts(map), [map]);
  const led = Object.keys(map.redirects ?? {}).length;
  return (
    <Cajon
      title={d.sideTitle(p.title)}
      sub={v.hechaSub(chips.screens, chips.parts)}
      width={420}
      full
      onClose={onClose}
      data-drawer="hecha"
      foot={
        <>
          {f.biggest && (
            <Link className="mpn-b primary" to={partTo(f.biggest.part.key)} data-control="abrir-grande">
              {d.openPart(f.biggest.part.name)}
            </Link>
          )}
          <button type="button" className="mpn-b quiet" onClick={onRename} data-control="renombrar-desde-hecha">
            {d.rename}
          </button>
        </>
      }
    >
      <div className="mpn-cb">
        <Fact label={d.factBar} data-fact="barra">
          {f.bar.length ? d.bar(f.bar) : d.noBar}
        </Fact>
        {f.biggest && (
          <Fact label={d.factBiggest} data-fact="grande">
            {d.biggest(f.biggest.part.name, f.biggest.part.screens, f.biggest.from)}
          </Fact>
        )}
        <Fact label={d.factPieces} data-fact="piezas">
          {f.pieces.length ? f.pieces.map((x) => d.piece(x.name, x.n)).join(" · ") : d.noPieces}
        </Fact>
        <div className="mpn-factb">
          <Fact label={d.factSin} warn={f.sin.length > 0} data-fact="sin">
            {f.sin.length ? (
              <>
                <b>{d.sinCount(f.sin.length)}</b> {d.sinRest(f.sin.length)}
              </>
            ) : (
              d.sinNone
            )}
          </Fact>
          {f.sin.length > 0 && (
            <span>
              <button type="button" className="mpn-b amber sm" onClick={onSin} data-control="ver-sin-cajon">
                {d.verSin(f.sin.length)}
              </button>
            </span>
          )}
        </div>
        <div className="mpn-factb">
          <Fact label={d.photos} data-fact="fotos">
            {/* PLA-I114-7: a screen that only leads elsewhere is told apart, not counted as still missing. */}
            {d.photosLine(chips.withPhoto, chips.photographable)}
            {led > 0 && `. ${d.llevanLine(led)}`}
          </Fact>
          {(chips.missing.length > 0 || taking) && (
            <>
              <span>
                <button type="button" className="mpn-b secondary sm" onClick={() => void tomar.run({ routes: chips.missing })} disabled={taking || tomar.busy} data-control="tomar-faltan-cajon">
                  <ImageIcon size={16} aria-hidden />
                  {taking ? d.tomandoCorto : d.tomarFaltan(chips.missing.length)}
                </button>
              </span>
              <p className="mpn-cap">{d.tomarHint}</p>
            </>
          )}
        </div>
      </div>
    </Cajon>
  );
}

// ---- «Pantallas sin camino» (board MapaSinCamino)

function Sin({ map, onBack, onClose, screenTo }: { map: MapaMap; onBack: () => void; onClose: () => void; screenTo: (r: string) => string }) {
  const d = mapaDoorWords();
  const sin = useMemo(() => sinCamino(map), [map]);
  const partName = (k: string) => map.parts.find((x) => x.key === k)?.name ?? k;
  return (
    <Cajon
      title={d.sinTitle}
      sub={mapaWords().eyebrow}
      badge={<span className="mpn-badge">{sin.length}</span>}
      width={420}
      onClose={onClose}
      data-drawer="sin"
      foot={
        <button type="button" className="mpn-b quiet" onClick={onBack} data-control="sin-volver">
          {d.sinBack}
        </button>
      }
    >
      <div className="mpn-cb">
        <p className="mpn-p">
          <b>{d.sinCount(sin.length)}</b> {d.sinRest(sin.length)}
        </p>
        <ul className="mpn-filas" data-sin-list>
          {sin.map((s) => (
            <li key={s.route}>
              <Fila map={map} route={s.route} to={screenTo(s.route)} part={partName(s.part)} />
            </li>
          ))}
        </ul>
      </div>
    </Cajon>
  );
}

// ---- «Renombrar partes» (board MapaRenombrar): one field per part; Guardar sends the changed names in one call

function Renombrar({ p, map, onEditing, onClose }: { p: { slug: string }; map: MapaMap; onEditing: (k: string | null) => void; onClose: () => void }) {
  const w = mapaWords();
  const d = mapaDoorWords();
  const client = useQueryClient();
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(map.parts.map((x) => [x.key, x.name])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = map.parts.filter((x) => (names[x.key] ?? "").trim() !== x.name);
  // Home first, then the bar in its order, then the rest as the map lists them.
  const order = useMemo(() => [...map.parts].sort((a, b) => rank(a) - rank(b) || (a.menuOrder ?? 1e9) - (b.menuOrder ?? 1e9)), [map]);
  const save = async () => {
    if (changed.some((x) => !(names[x.key] ?? "").trim())) return setError(d.renameEmpty);
    setBusy(true);
    setError(null);
    try {
      // PLA-I110-5's endpoint takes every changed name in one call (POST …/mapa/partes {names}).
      await api.mapaRenombrar(p.slug, changed.map((x) => ({ part: x.key, name: (names[x.key] ?? "").trim() })));
      await client.invalidateQueries({ queryKey: ["mapa", p.slug] });
      onClose();
    } catch (e) {
      setError(e instanceof ApiError && e.code === "MAP_PART_NAME" ? d.renameEmpty : d.renameError);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="mpn-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Cajon
        title={d.renameTitle}
        sub={w.eyebrow}
        width={420}
        full
        onClose={() => {
          onEditing(null);
          onClose();
        }}
        data-drawer="renombrar"
        foot={
          <>
            <button type="submit" className="mpn-b primary" disabled={busy || !changed.length} data-control="renombrar-guardar">
              {busy ? d.saving : d.save}
            </button>
            <button type="button" className="mpn-b quiet" onClick={onClose} data-control="renombrar-cancelar">
              {d.cancel}
            </button>
            <span className="mpn-grow" />
            <span className="mpn-cap">{w.nameLimit(60)}</span>
          </>
        }
      >
        <div className="mpn-cb">
          <p className="mpn-p">{d.renameLine}</p>
          {error && (
            <p className="mpn-error" role="alert">
              {error}
            </p>
          )}
          <div className="mpn-rename">
            {order.map((x) => (
              <label key={x.key} className={cls((names[x.key] ?? "") !== x.name && "edited")}>
                <span>
                  <span>
                    {w.place[x.place]} · {d.screens(x.screens)}
                  </span>
                  {x.nameBy === "po" && <em>{w.proposed}</em>}
                </span>
                <input value={names[x.key] ?? ""} maxLength={60} onFocus={() => onEditing(x.key)} onChange={(e) => setNames((n) => ({ ...n, [x.key]: e.target.value }))} data-rename={x.key} />
              </label>
            ))}
          </div>
        </div>
      </Cajon>
    </form>
  );
}
const rank = (x: { place: string }) => ({ inicio: 0, barra: 1, abre: 2, fuera: 3, pocos: 4 })[x.place] ?? 5;

// ---- a part (boards MapaParte, MapaMovilParte)

function Parte({ map, partKey, phone, taking, tomar, onClose, hrefOf }: { map: MapaMap; partKey: string; phone: boolean; taking: boolean; tomar: Tomar; onClose: () => void } & Pick<Hrefs, "hrefOf">) {
  const w = mapaWords();
  const d = mapaDoorWords();
  const v = mapaVistaWords();
  const pv = useMemo(() => partView(map, partKey), [map, partKey]);
  if (!pv) return null;
  const missing = missingRoutes(map, partKey);
  const outside = new Set(pv.outside.map((s) => s.route));
  return (
    <Cajon
      title={pv.part.name}
      sub={phone ? v.partSubShort(pv.part.screens, pv.groups.length) : v.partSub(w.place[pv.part.place], pv.part.screens, pv.groups.length)}
      width={440}
      full
      onClose={onClose}
      data-drawer="parte"
      data-parte={partKey}
      foot={
        <>
          {pv.main && (
            <Link className="mpn-b primary" to={hrefOf({ kind: "pantalla", route: pv.main.route })} data-control="abrir-pantalla">
              {d.openScreen(screenName(pv.main.route))}
            </Link>
          )}
          <Link className="mpn-b quiet" to={hrefOf(null)} data-control="volver-mapa">
            {d.backMap}
          </Link>
        </>
      }
    >
      <div className="mpn-cb">
        {pv.main && !phone && <p className="mpn-p">{d.partLine(pv.main.route)}</p>}
        {pv.groups.map((g) => (
          <section key={g.key || "_rest"} className="mpn-group" data-group={g.key || "rest"}>
            <h3 className="mpn-eye">
              {g.name}
              <span>{g.screens.length}</span>
            </h3>
            {g.screens.map((s) => (
              <Fila key={s.route} map={map} route={s.route} to={hrefOf({ kind: "pantalla", route: s.route })} main={s.route === pv.main?.route} out={outside.has(s.route)} />
            ))}
          </section>
        ))}
        {phone ? (
          <Fact label={d.comeFrom} data-fact="desde">
            {d.comeFromLine(namesUpTo(pv.from, 4))}
          </Fact>
        ) : (
          <>
            <span className="mpn-sep" aria-hidden />
            <div className="mpn-grid2">
              <Fact label={d.comeFrom} data-fact="desde">
                {d.comeFromLine(namesUpTo(pv.from, 4))}
              </Fact>
              <Fact label={d.fromOutside} data-fact="fuera">
                {d.outsideLine(namesUpTo(pv.outside.map((s) => screenName(s.route)), 3))}
              </Fact>
              <Fact label={d.photos} data-fact="fotos">
                {d.photosLine(pv.photos, pv.part.screens)}
                {(missing.length > 0 || taking) && (
                  <>
                    {". "}
                    <button type="button" className="mpn-link" onClick={() => void tomar.run({ routes: missing })} disabled={taking || tomar.busy} data-control="tomar-parte">
                      {taking ? d.tomandoCorto : d.tomarFaltan(missing.length)}
                    </button>
                  </>
                )}
              </Fact>
              <Fact label={d.shares} data-fact="piezas">
                {pv.pieces.length ? pv.pieces.slice(0, 3).map((x) => v.sharePiece(x.name, x.n)).join(" · ") : d.noShares}
              </Fact>
            </div>
          </>
        )}
      </div>
    </Cajon>
  );
}

// ---- a screen (boards MapaPantalla, MapaPantallaLleva, MapaMovilPantalla)

/** PLA-I114-3: the screen as Pedir's card shows it. */
export const pedirAquiOf = (v: MapaScreenView): PedirAqui => ({
  route: v.screen.route,
  name: v.name,
  part: v.part.name,
  where: mapaWords().place[v.part.place],
  photo: v.photo?.url ?? null,
});

function Pantalla({ map, route, fotos, tomar, onClose, hrefOf, pedirHref, onPedirAqui, onGrande }: { map: MapaMap; route: string; fotos: MapaFotos | null; tomar: Tomar; onClose: () => void; onGrande: () => void } & Hrefs) {
  const d = mapaDoorWords();
  const v = mapaVistaWords();
  const [files, setFiles] = useState(false);
  const sv = useMemo(() => screenView(map, route, Date.now()), [map, route]);
  useEffect(() => setFiles(false), [route]);
  if (!sv) return null;
  const taking = fotos?.state === "taking";
  const has = !!sv.photo || !!sv.leads;
  // PLA-I115-3 / PLA-I114-7: what the last pass says of this screen, and why its last photo did not come out.
  const own = screenFotoLine(fotos, route);
  const failedWhy = fotos?.failedRoutes.includes(route) && !taking ? (fotos.failedWhy?.[route] ?? null) : null;
  const fallo = own ? null : sv.fallo ? d.fotoFalloPor(sv.fallo) : fotos?.failedRoutes.includes(route) && !taking ? (failedWhy ? d.fotoFalloPor(failedWhy) : d.fotoFallo) : null;
  const again = (
    <button type="button" className="mpn-link" onClick={() => void tomar.run({ route })} disabled={taking || tomar.busy} data-control="tomar-una">
      {taking ? d.tomandoCorto : has ? d.tomarOtra : d.tomarUna}
    </button>
  );
  return (
    <Cajon
      title={sv.name}
      sub={d.screenEye(sv.part.name)}
      lead={
        <Link className="mpn-x" to={hrefOf({ kind: "parte", key: sv.part.key })} aria-label={d.backPart(sv.part.name)} data-control="volver-parte">
          <ChevronLeft size={16} aria-hidden />
        </Link>
      }
      width={440}
      full
      onClose={onClose}
      data-drawer="pantalla"
      data-route={route}
      foot={
        <>
          {onPedirAqui ? (
            <button type="button" className="mpn-b primary" onClick={() => onPedirAqui(pedirAquiOf(sv))} data-control="pedir-aqui">
              <MessageSquarePlus size={16} aria-hidden />
              {d.pedir}
            </button>
          ) : (
            <Link className="mpn-b primary" to={pedirHref(pedirFromScreen(route))} data-control="pedir-aqui">
              <MessageSquarePlus size={16} aria-hidden />
              {d.pedir}
            </Link>
          )}
          <button type="button" className="mpn-b quiet" onClick={() => setFiles((x) => !x)} data-control="sus-archivos" aria-pressed={files}>
            {files ? d.hideFiles : d.itsFiles}
          </button>
        </>
      }
    >
      <div className="mpn-cb">
        {sv.photo ? (
          // PLA-I114-2: the photo opens big.
          <button type="button" className="mpn-photo" onClick={onGrande} aria-label={d.grandeOf(sv.name)} data-control="foto-grande">
            <img alt="" src={sv.photo.url} />
            <span aria-hidden>
              <Eye size={14} />
              {d.verGrande}
            </span>
          </button>
        ) : sv.leads ? (
          // PLA-I114-7: a screen that only leads elsewhere shows where, with that screen's photo.
          <div className="mpn-leads" data-leads={sv.leads.path}>
            <span className="mpn-eye">{d.llevaEye}</span>
            {sv.leads.screen ? (
              <Link to={hrefOf({ kind: "pantalla", route: sv.leads.screen.route })} data-control="lleva-a">
                <Thumb url={sv.leads.photo} w={116} h={78} />
                <span>
                  {d.llevaA} <b>{sv.leads.name}</b> <code>{sv.leads.path}</code>
                </span>
              </Link>
            ) : (
              <p className="mpn-p">{d.llevaFuera(sv.leads.path)}</p>
            )}
          </div>
        ) : (
          <NoFoto label={d.noPhoto} />
        )}
        {own && <Notice tone="amber">{own}</Notice>}
        {fallo && (
          <Notice
            tone="red"
            action={
              <button type="button" className="mpn-b danger sm" onClick={() => void tomar.run({ route })} disabled={taking || tomar.busy} data-control="tomar-otra-vez">
                {d.tomarOtra}
              </button>
            }
          >
            {fallo}
          </Notice>
        )}
        <dl className="mpn-rows">
          <dt>{d.address}</dt>
          <dd>
            <code>{route}</code>
          </dd>
          <dt>{d.madeOf}</dt>
          <dd>{d.filesLine(sv.screen.files.length, sv.own)}</dd>
          <dt>{d.lastPhoto}</dt>
          <dd>
            {sv.photo ? sv.photo.ago : d.noPhoto}
            {again}
          </dd>
        </dl>
        <span className="mpn-sep" aria-hidden />
        {files ? (
          <div className="mpn-files" data-files>
            <span className="mpn-eye">{v.fileList}</span>
            <ul>
              {sv.screen.files.map((f) => (
                <li key={f}>
                  <FileText size={14} aria-hidden />
                  <code>{f}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <Fact label={d.arriveFrom} data-fact="desde">
              {sv.from.length
                ? sv.from.slice(0, 4).map((s, i) => (
                    <span key={s.route}>
                      {i > 0 && ", "}
                      <Link to={hrefOf({ kind: "pantalla", route: s.route })}>{screenName(s.route)}</Link>
                    </span>
                  ))
                : d.nothingIn}
              {sv.from.length > 4 && `, ${d.andMore(sv.from.length - 4)}`}
            </Fact>
            <Fact label={d.leadsTo} data-fact="lleva">
              {sv.to.length ? namesUpTo(sv.to.map((s) => screenName(s.route)), 4).join(", ") : d.nothingOut}
            </Fact>
            <Fact label={d.sharesWith} data-fact="comparte">
              {sv.shares.length ? sv.shares.slice(0, 3).map((x) => d.shareLine(x.name, x.others)).join(" · ") : d.nothingShared}
            </Fact>
          </>
        )}
      </div>
    </Cajon>
  );
}

// ---- a screen's photo, big (board MapaFotoGrande): stepping through the part's other photographed screens

function FotoGrande({ list, at, onClose }: { list: MapaFotoGrande[]; at: number; onClose: () => void }) {
  const d = mapaDoorWords();
  const [i, setI] = useState(at);
  const back = useRef<Element | null>(null);
  const focus = useCallback((el: HTMLDivElement | null) => {
    if (el) {
      back.current = document.activeElement;
      el.focus();
    }
  }, []);
  useEffect(() => setI(at), [at]);
  const shut = () => {
    onClose();
    requestAnimationFrame(() => (back.current as HTMLElement | null)?.focus?.());
  };
  const f = list[i];
  if (!f) return null;
  const many = list.length > 1;
  return createPortal(
    <div
      className="mpn-grande"
      role="dialog"
      aria-modal="true"
      aria-label={d.grandeOf(f.name)}
      tabIndex={-1}
      ref={focus}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          shut();
        } else if (many && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
          e.preventDefault();
          setI((x) => tourStep(x, list.length, e.key === "ArrowRight" ? 1 : -1));
        }
      }}
      data-mapa-grande={f.route}
    >
      <div className="mpn-gbar">
        <b>{f.name}</b>
        <code>{f.route}</code>
        <span>
          {d.grandeAge(f.ago)}
          {many && ` · ${d.grandePos(i + 1, list.length)}`}
        </span>
        <span className="mpn-grow" />
        <button type="button" className="mpn-b secondary sm" onClick={shut} data-control="grande-cerrar">
          <X size={16} aria-hidden />
          {d.grandeClose}
        </button>
      </div>
      <div className="mpn-gstage" onClick={(e) => e.target === e.currentTarget && shut()}>
        {many && (
          <button type="button" className="mpn-x big" aria-label={d.grandePrev} onClick={() => setI((x) => tourStep(x, list.length, -1))} data-control="grande-antes">
            <ChevronLeft size={16} aria-hidden />
          </button>
        )}
        <img src={f.url} alt={d.grandeOf(f.name)} />
        {many && (
          <button type="button" className="mpn-x big" aria-label={d.grandeNext} onClick={() => setI((x) => tourStep(x, list.length, 1))} data-control="grande-despues">
            <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </div>
      <p className="mpn-gkeys">{many ? d.grandeKeys : ""}</p>
    </div>,
    document.body,
  );
}

/** The count beside the door: «9 PANTALLAS» once read. */
export function MapaCount({ slug }: { slug: string }) {
  const q = useMapa(slug);
  const n = mapaDoorCount(q.data);
  return n ? <span className="n">{n}</span> : null;
}
