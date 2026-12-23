// La ciudad: Inicio's night skyline. Each open initiative is a tower in its project's district;
// its windows are its tickets, lit from the ground up as they close. A crane means agents are on
// it, a red beacon that it is shipping, scaffolding that it is still being planned, and a
// searchlight that it waits on the owner. Tapping a tower opens the initiative on its project page.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { accentInk, projectAccent } from "@/components/plan/visuals";
import { towerLabel, type District, type Tower, type WindowTone } from "@/lib/city";
import type { Headline } from "@/lib/home";
import type { InboxItem } from "@/lib/types";
import { Ico } from "@/components/noche-ico";
import { words } from "@/lib/i18n";
import { HOME_CITY } from "@/lib/home-pieces-words";
import { HOME_PAGE } from "@/lib/home-words";
import { cn } from "@/lib/utils";


// Fixed so the sky doesn't reshuffle on every render: [left %, top %, delay s].
const STARS: [number, number, number][] = [
  [6, 9, 0.2], [14, 22, 2.4], [23, 7, 1.1], [31, 30, 3.3], [37, 16, 2], [45, 5, 0.9], [52, 24, 0.6], [58, 12, 2.7],
  [61, 33, 1.7], [68, 6, 3.6], [74, 19, 2.8], [79, 36, 0.4], [83, 10, 0.9], [88, 27, 2.1], [93, 8, 2.3], [97, 21, 1.4],
];

function useWide() {
  const query = "(min-width: 48rem)";
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

/**
 * While the city is off screen or the tab is hidden, its loops hold still (`data-quiet`, index.css): the stars, the
 * beams, the cranes and the flicker of work in progress cost nothing on a page left open all day.
 */
function useQuiet(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let seen = true;
    const set = () => el.toggleAttribute("data-quiet", !seen || document.hidden);
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([e]) => {
      seen = !!e?.isIntersecting;
      set();
    });
    io?.observe(el);
    document.addEventListener("visibilitychange", set);
    return () => {
      io?.disconnect();
      document.removeEventListener("visibilitychange", set);
    };
  }, [ref]);
}

// The city lights up (index.css) once per app load, the first time each city is drawn: each tower builds from the
// street after the one before it, then its windows switch on from the ground up. Coming back to Inicio later, the city
// is just there. The stagger stops growing after eight towers and twelve windows, so a big city lights in about a
// second and a half and never holds anything up: the towers are links from the first frame.
const encendida = { inicio: false, oficina: false };
function useEnciende(cual: keyof typeof encendida): boolean {
  const [enciende] = useState(() => !encendida[cual]);
  useEffect(() => {
    encendida[cual] = true;
  }, [cual]);
  return enciende;
}
const towerDelay = (index: number) => 120 + Math.min(index, 8) * 70;
const windowDelay = (td: number, n: number) => td + 300 + Math.min(n, 12) * 32;

/**
 * Floors from the top down, each `cols` wide; the top floor is padded so the grid fills bottom-left first. Each cell
 * keeps `n`, its window's place counted from the ground (the ticket's order), so it is keyed by its ticket and not by
 * where it sits on the grid: a new ticket adds one window instead of redrawing the tower.
 */
function floorsOf(windows: WindowTone[], cols: number): ({ tone: WindowTone; n: number } | null)[] {
  const list = (windows.length > 0 ? windows : Array.from({ length: cols }, () => "dark" as const)).map((tone, n) => ({ tone, n }));
  const floors: ({ tone: WindowTone; n: number } | null)[][] = [];
  for (let i = 0; i < list.length; i += cols) floors.push(list.slice(i, i + cols));
  const top = floors[floors.length - 1]!;
  while (top.length < cols) top.push(null);
  return floors.reverse().flat();
}

function Crane({ lights }: { lights: number }) {
  // Where the lights hang on the jib, up to four.
  const spots: CSSProperties[] = [
    { left: "85%", top: "36%" },
    { left: "23%", top: "23%" },
    { left: "64%", top: "20%" },
    { left: "41%", top: "3%" },
  ];
  return (
    <span className="city-crane" aria-hidden>
      <svg viewBox="0 0 110 64" className="absolute inset-0 size-full" fill="none" stroke="#8d94aa" strokeWidth="1.5">
        <path d="M46 64V10M46 10H96M46 10L28 18M56 15L46 10M66 16l-20 -6M76 17L46 10M96 10v16M46 18l6 -8M46 26l6 -8M46 34l6 -8M46 42l6 -8M46 50l6 -8M46 58l6 -8M52 10v54" />
      </svg>
      {spots.slice(0, Math.min(4, lights)).map((s, i) => <i key={i} style={{ ...s, animationDelay: `${i * 0.35}s` }} />)}
    </span>
  );
}

function TowerView({ t, projectTitle, index, enciende }: { t: Tower; projectTitle: string; index: number; enciende: boolean }) {
  const [accent] = projectAccent(t.slug);
  const cells = floorsOf(t.windows, t.columns);
  const searchlight = t.waits && !t.awaitsGo && t.agents.length === 0;
  // The entrance is fixed when the tower mounts: a re-render while it plays (a query landing) never changes its delays
  // or cuts it short, and once it has played the same values leave the finished animations alone.
  const [entra] = useState(enciende);
  const td = entra ? towerDelay(index) : 0;
  const bld = useRef<HTMLSpanElement>(null);
  // After that, a window whose ticket changed state (a ticket closes, work starts) relights once, alone, with the same
  // glow in its new colour. Through the Web Animations API, so it needs no attribute to toggle, and on filter, which
  // the window's own 300ms colour ease does not use.
  const antes = useRef<Map<number, WindowTone> | null>(null);
  const tonos = t.windows.join(",");
  useEffect(() => {
    const prev = antes.current;
    antes.current = new Map(t.windows.map((tone, n) => [n, tone]));
    if (!prev || !bld.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    t.windows.forEach((tone, n) => {
      if (tone === "dark" || !prev.has(n) || prev.get(n) === tone) return;
      const el = bld.current!.querySelector<HTMLElement>(`[data-n="${n}"]`);
      const color = el ? getComputedStyle(el).getPropertyValue("--tone").trim() : "";
      if (!el || !color || typeof el.animate !== "function") return;
      el.animate(
        [{ filter: "drop-shadow(0 0 0 transparent)" }, { filter: `drop-shadow(0 0 9px ${color})`, offset: 0.45 }, { filter: "drop-shadow(0 0 0 transparent)" }],
        { duration: 460, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tonos]);
  const sweep = `${-(index * 1.7) % 7}s`;
  return (
    <Link
      to={`/p/${t.slug}?task=${encodeURIComponent(t.key)}`}
      data-key={t.key}
      data-stage={t.stage}
      data-paused={t.stage === "paused" || undefined}
      aria-label={towerLabel(t, projectTitle)}
      className="city-tower"
      style={{ "--cols": t.columns, "--td": `${td}ms` } as CSSProperties}
    >
      {searchlight && <span className="city-beam" aria-hidden style={{ animationDelay: entra ? `${td + 420}ms, ${sweep}` : sweep }} />}
      {t.agents.length > 0 && (
        <span className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-status-now/15 px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap text-ink-now">
          <span className="city-dot" aria-hidden />
          {words(HOME_CITY).agents(t.agents.length)}
        </span>
      )}
      {t.agents.length > 0 && <Crane lights={t.agents.length} />}
      {t.awaitsGo && (
        <span className="mb-2 rounded-full border border-dashed border-status-owner/55 px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap text-ink-owner">{words(HOME_CITY).awaitsGo}</span>
      )}
      {t.stage === "shipping" && t.agents.length === 0 && <span className="city-beacon" aria-hidden />}
      <span ref={bld} className="city-bld" aria-hidden>
        {cells.map((c, i) =>
          c ? (
            <span
              key={c.n}
              className="city-win"
              data-n={c.n}
              data-tone={c.tone}
              data-switch={entra || undefined}
              style={entra ? ({ "--wd": `${windowDelay(td, c.n)}ms` } as CSSProperties) : undefined}
            />
          ) : (
            <span key={`pad-${i}`} />
          ),
        )}
        <span className="city-door" />
      </span>
      <span className="city-lbl grid h-[60px] w-full content-start justify-items-center gap-0.5 px-1 pt-2 text-center" aria-hidden>
        <span className="font-mono text-[10px] tracking-wide" style={{ color: accentInk(accent) }}>{t.key}</span>
        <span className="line-clamp-2 text-[11px] leading-tight text-foreground/75 md:text-xs">{t.title}</span>
      </span>
    </Link>
  );
}

function Legend() {
  const w = words(HOME_CITY);
  const win = (tone: WindowTone) => <span className="city-win !h-2.5 w-2.5 !animate-none" data-tone={tone} aria-hidden />;
  return (
    <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] text-muted-foreground" aria-label={w.legend}>
      <li className="flex items-center gap-1.5">{win("lit")}{w.done}</li>
      <li className="flex items-center gap-1.5">{win("now")}{w.now}</li>
      <li className="flex items-center gap-1.5">{win("review")}{w.review}</li>
      <li className="flex items-center gap-1.5">{win("ready")}{w.ready}</li>
      <li className="flex items-center gap-1.5">{win("dark")}{w.backlog}</li>
      <li className="flex items-center gap-1.5"><span className="city-dot" aria-hidden />{w.crane}</li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="h-0 w-0 border-x-[5px] border-b-[11px] border-x-transparent border-b-status-owner/70" />{w.beam}
      </li>
    </ul>
  );
}

// PLA-31, PLA-I77-2: the legend opens from an «i» in the sky's top-right corner; Esc or a second click closes it and
// focus goes back to the «i». Inicio and Compañía's Oficina share it.
function LegendButton({ id }: { id: string }) {
  const w = words(HOME_CITY);
  const [open, setOpen] = useState(false);
  const iRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      iRef.current?.focus();
    };
    // A click anywhere outside the «i» and its card closes it too.
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [open]);
  return (
    <div ref={boxRef} className="pointer-events-auto relative flex-none">
      <button
        ref={iRef}
        type="button"
        className="city-i"
        aria-expanded={open}
        aria-controls={id}
        aria-label={w.legendButton}
        title={w.legendButton}
        onClick={() => setOpen((x) => !x)}
        data-control="city-legend"
      >
        i
      </button>
      <div id={id} className="city-legend" hidden={!open}>
        <Legend />
      </div>
    </div>
  );
}

// Inicio's city in the night look (board Inicio): one tower per initiative standing in the skyline, one floor per step
// coloured by where the step stands (done at the bottom, backlog on top), a crane over the towers agents work on and an
// amber beam over the ones that wait on the owner. Each tower opens its initiative on the project's page.
const FLOOR_TONE: Record<WindowTone, string> = { lit: "hecho", review: "revision", now: "curso", owner: "toca", blocked: "parado", ready: "lista", dark: "backlog" };

function TorreNoche({ t, projectTitle, index, enciende }: { t: Tower; projectTitle: string; index: number; enciende: boolean }) {
  const w = words(HOME_CITY);
  // The entrance is fixed when the tower mounts (as TowerView's): a query landing mid-entrance never restarts it.
  const [entra] = useState(enciende);
  const td = entra ? towerDelay(index) : 0;
  const floors = t.windows.length > 0 ? t.windows.map((tone, n) => ({ tone, n })) : [{ tone: "dark" as WindowTone, n: 0 }];
  const beam = t.waits && t.agents.length === 0;
  return (
    <Link
      to={`/p/${t.slug}?task=${encodeURIComponent(t.key)}`}
      data-key={t.key}
      data-stage={t.stage}
      data-paused={t.stage === "paused" || undefined}
      aria-label={towerLabel(t, projectTitle)}
      className="in-torre"
      style={{ "--td": `${td}ms` } as CSSProperties}
    >
      {t.agents.length > 0 ? (
        <span className="in-grua" aria-hidden>
          <Ico name="bolt" size={12} />
          {w.agents(t.agents.length)}
        </span>
      ) : beam ? (
        <span className="in-haz" aria-hidden />
      ) : null}
      <span className="in-pisos" aria-hidden>
        {/* Top floor first: the list is bottom-up, so it is drawn reversed. Keyed by the step's place from the ground. */}
        {[...floors].reverse().map((f) => (
          <span key={f.n} className="in-piso" data-tone={FLOOR_TONE[f.tone]} data-switch={entra || undefined} style={entra ? ({ "--wd": `${windowDelay(td, f.n)}ms` } as CSSProperties) : undefined} />
        ))}
      </span>
      <b className="in-torre-nombre" aria-hidden>{t.title}</b>
      <span className={cn("in-torre-pie", t.awaitsGo && "toca")} aria-hidden>
        {projectTitle} · {t.awaitsGo ? w.awaitsGo : w.ofTotal(t.closed, t.total)}
      </span>
    </Link>
  );
}

function LeyendaNoche() {
  const w = words(HOME_CITY);
  const tone = (t: string) => <span className="in-ley-piso" data-tone={t} aria-hidden />;
  return (
    <ul className="in-leyenda" aria-label={w.legend}>
      <li>{tone("hecho")}{w.done}</li>
      <li>{tone("curso")}{w.now}</li>
      <li>{tone("revision")}{w.review}</li>
      <li>{tone("lista")}{w.ready}</li>
      <li>{tone("backlog")}{w.backlog}</li>
      <li><span className="in-ley-grua" aria-hidden><Ico name="bolt" size={12} /></span>{w.crane}</li>
      <li><span className="in-ley-haz" aria-hidden />{w.beam}</li>
    </ul>
  );
}

export function Ciudad({ districts, loose, onPedir }: { districts: District[]; loose: InboxItem[]; onPedir?: () => void }) {
  const w = words(HOME_CITY);
  const sky = useRef<HTMLElement>(null);
  useQuiet(sky);
  const enciende = useEnciende("inicio");
  const towers = districts.flatMap((d) => d.towers.map((t) => ({ t, title: d.title })));
  if (towers.length === 0) {
    // Asleep (board InicioDuerme): the sun, the line and the way to ask for something.
    return (
      <section ref={sky} aria-label={w.cityLabel} className="in-card in-duerme" data-ciudad="duerme">
        <span className="in-sol" aria-hidden>
          <Ico name="sun" size={24} />
        </span>
        <h2>{w.asleep}</h2>
        <p>{w.asleepHint}</p>
        {loose.length > 0 ? (
          <Link to="/inbox" className="in-suelta">
            {w.loose(loose.length)}
          </Link>
        ) : null}
        {/* The palette's Pedir, from here too (it exists once there is a project to ask). */}
        {onPedir ? (
          <button type="button" className="in-b primary" onClick={onPedir} data-control="ciudad-pedir">
            <Ico name="pedir" size={15} />
            {words(HOME_PAGE).ask}
          </button>
        ) : null}
      </section>
    );
  }
  return (
    <section ref={sky} data-enciende={enciende || undefined} aria-labelledby="ciudad-titulo" className="in-card in-ciudad" data-ciudad="noche">
      <div className="in-card-cabeza">
        <h2 id="ciudad-titulo" className="in-h3">{w.officeLabel}</h2>
        <span className="flex-1" />
        {loose.length > 0 ? (
          <Link to="/inbox" className="in-suelta">
            {w.loose(loose.length)}
          </Link>
        ) : null}
      </div>
      <div className="in-skyline" role="group" aria-label={w.cityLabel}>
        {towers.map(({ t, title }, i) => <TorreNoche key={t.key} t={t} projectTitle={title} index={i} enciende={enciende} />)}
      </div>
      <LeyendaNoche />
    </section>
  );
}

// PLA-31: the city as Compañía's Oficina view. The same towers; the header holds the greeting, the headline, its
// voice line and the building's links (no other status strip on the page), the legend opens from an «i», each
// district's plate is the page's own (goal, who works, the delivery's legs), and the paused projects sit under
// the street. It fills the height it is given; the skyline stands on the bottom.
export function CiudadOficina({ districts, pre, headline, links, plateFor, under }: {
  districts: District[];
  pre: string;
  headline: Headline;
  links?: ReactNode;
  plateFor: (d: District) => ReactNode;
  under?: ReactNode;
}) {
  const w = words(HOME_CITY);
  const wide = useWide();
  const sky = useRef<HTMLElement>(null);
  useQuiet(sky);
  const enciende = useEnciende("oficina");
  let offset = 0;
  return (
    <div className="city-of" data-city-oficina={districts.length}>
      <section ref={sky} data-enciende={enciende || undefined} aria-label={w.officeLabel} className="city dark relative flex min-h-0 flex-col overflow-hidden rounded-t-[22px] border border-b-0 border-white/[0.07] text-foreground">
        {STARS.map(([x, y, d], i) => <span key={i} aria-hidden className="city-star" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }} />)}

        <header className="relative z-[3] flex items-start justify-between gap-4 px-5 pt-4 md:px-7 md:pt-5">
          <div className="grid min-w-0 gap-1">
            <p className="font-mono text-[11px] tracking-[0.12em] text-muted-foreground uppercase" data-city-pre>{pre}</p>
            <h1 className="font-display text-[26px] leading-[1.02] font-extrabold tracking-[-0.03em] text-balance md:text-[34px]" data-city-title>{headline.title}</h1>
            <p className="font-voice text-lg leading-tight text-foreground/75 italic md:text-xl" data-city-voice>
              {headline.voice.map((part, i) => (
                <span key={i} className={part.tone === "owner" ? "text-ink-owner" : undefined}>{part.text}</span>
              ))}
            </p>
            {links && <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1.5" data-city-links>{links}</div>}
          </div>
          <LegendButton id="city-legend" />
        </header>

        <div className="relative min-h-0 flex-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className={cn("relative flex h-full min-h-[260px] min-w-full items-end justify-evenly gap-4 px-3 pt-16 md:gap-6 md:px-6", districts.length === 0 ? "w-full" : "w-max")}>
            <div aria-hidden className="absolute inset-x-0 bottom-0 border-t border-white/10" style={{ height: "var(--street-h)", background: "var(--street)" }} />
            {districts.length === 0 ? (
              <p className="relative z-[1] w-full pb-28 text-center font-voice text-2xl text-balance text-foreground/70 italic">{w.asleep}</p>
            ) : (
              districts.map((d) => {
                const view = (
                  <div key={d.slug} className="relative z-[1] flex flex-col" data-district={d.slug}>
                    <div className="flex items-end justify-center gap-1 px-1 md:gap-1.5">
                      {d.towers.map((t, i) => <TowerView key={t.key} t={t} projectTitle={d.title} index={offset + i} enciende={enciende} />)}
                    </div>
                    {plateFor(d)}
                  </div>
                );
                offset += d.towers.length;
                return view;
              })
            )}
          </div>
        </div>
        {!wide && <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-[2] w-10 bg-gradient-to-l from-[#0f1220] to-transparent" />}
      </section>
      {under}
    </div>
  );
}
