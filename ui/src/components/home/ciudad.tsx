// La ciudad: Inicio's night skyline. Each open initiative is a tower in its project's district;
// its windows are its tickets, lit from the ground up as they close. A crane means agents are on
// it, a red beacon that it is shipping, scaffolding that it is still being planned, and a
// searchlight that it waits on the owner. Tapping a tower opens the initiative on its project page.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { ProjectMark } from "@/components/plania-mark";
import { accentInk, projectAccent } from "@/components/plan/visuals";
import { towerLabel, type District, type Tower, type WindowTone } from "@/lib/city";
import type { Headline } from "@/lib/home";
import type { InboxItem } from "@/lib/types";
import { words } from "@/lib/i18n";
import { HOME_CITY } from "@/lib/home-pieces-words";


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

/** Floors from the top down, each `cols` wide; the top floor is padded so the grid fills bottom-left first. */
function floorsOf(windows: WindowTone[], cols: number): (WindowTone | null)[] {
  const list: (WindowTone | null)[] = windows.length > 0 ? [...windows] : Array.from({ length: cols }, () => "dark" as const);
  const floors: (WindowTone | null)[][] = [];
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

function TowerView({ t, projectTitle, index }: { t: Tower; projectTitle: string; index: number }) {
  const [accent] = projectAccent(t.slug);
  const cells = floorsOf(t.windows, t.columns);
  const searchlight = t.waits && !t.awaitsGo && t.agents.length === 0;
  return (
    <Link
      to={`/p/${t.slug}?task=${encodeURIComponent(t.key)}`}
      data-key={t.key}
      data-stage={t.stage}
      data-paused={t.stage === "paused" || undefined}
      aria-label={towerLabel(t, projectTitle)}
      className="city-tower animate-rise"
      style={{ "--cols": t.columns, animationDelay: `${120 + index * 70}ms` } as CSSProperties}
    >
      {searchlight && <span className="city-beam" aria-hidden style={{ animationDelay: `${-(index * 1.7) % 7}s` }} />}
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
      <span className="city-bld" aria-hidden>
        {cells.map((w, i) => (w ? <span key={i} className="city-win" data-tone={w} /> : <span key={i} />))}
        <span className="city-door" />
      </span>
      <span className="city-lbl grid h-[60px] w-full content-start justify-items-center gap-0.5 px-1 pt-2 text-center" aria-hidden>
        <span className="font-mono text-[10px] tracking-wide" style={{ color: accentInk(accent) }}>{t.key}</span>
        <span className="line-clamp-2 text-[11px] leading-tight text-foreground/75 md:text-xs">{t.title}</span>
      </span>
    </Link>
  );
}

function DistrictView({ d, envLine, offset }: { d: District; envLine: string; offset: number }) {
  const [accent] = projectAccent(d.slug);
  return (
    <div className="relative z-[1] flex flex-col">
      <div className="flex items-end justify-center gap-1 px-1 md:gap-1.5">
        {d.towers.map((t, i) => <TowerView key={t.key} t={t} projectTitle={d.title} index={offset + i} />)}
      </div>
      <Link
        to={`/p/${d.slug}`}
        className="flex min-w-[190px] items-center gap-2.5 px-3 transition hover:brightness-125 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        style={{ height: "var(--street-h)", background: `linear-gradient(to bottom, color-mix(in oklab, ${accent} 17%, transparent), transparent 75%)` }}
      >
        <ProjectMark slug={d.slug} className="size-5 md:size-[22px]" />
        <span className="grid min-w-0">
          <span className="font-display text-[15px] leading-tight font-extrabold tracking-tight md:text-lg" style={{ color: accentInk(accent) }}>{d.title}</span>
          <span className="truncate text-[10.5px] text-muted-foreground md:text-[11.5px]">{envLine}</span>
        </span>
      </Link>
    </div>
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

// PLA-31, PLA-I77-2: the legend opens from an «i» in the sky's top-right corner; Esc, a second click or a click
// outside closes it and focus goes back to the «i». Inicio and Compañía's Oficina share it.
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

// Inicio's city: no headline over it (Hoy, under it, says what waits); the sky holds only the pile of loose
// decisions and the «i» for the legend, in its top right corner. It follows the app's theme (data-day): night in
// dark, day in light.
export function Ciudad({ districts, loose, envLines }: {
  districts: District[];
  loose: InboxItem[];
  envLines: Record<string, string>;
}) {
  const w = words(HOME_CITY);
  const wide = useWide();
  let offset = 0;
  return (
    <div className="grid gap-3">
      <section
        aria-label={w.cityLabel}
        data-day
        className="city relative overflow-hidden rounded-[22px] border border-foreground/[0.08] text-foreground md:rounded-[26px]"
      >
        {STARS.map(([x, y, d], i) => <span key={i} aria-hidden className="city-star" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }} />)}

        <div className="relative z-[3] flex items-center justify-end gap-3 px-5 pt-5 md:px-8 md:pt-6">
          {loose.length > 0 && (
            <Link
              to="/inbox"
              className="inline-flex min-h-9 items-center gap-2 rounded-full border border-status-owner/45 bg-status-owner/12 px-3 text-xs font-semibold text-ink-owner transition-[background-color,scale] active:scale-[0.97] motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:hover:bg-status-owner/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {w.loose(loose.length)}
            </Link>
          )}
          <LegendButton id="home-city-legend" />
        </div>

        <div className="relative -mt-8 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="relative flex w-max min-w-full items-end justify-between gap-4 px-3 pt-24 md:gap-8 md:px-8 md:pt-28">
            <div aria-hidden className="absolute inset-x-0 bottom-0 border-t border-foreground/10" style={{ height: "var(--street-h)", background: "var(--street)" }} />
            {districts.length === 0 ? (
              <p className="relative z-[1] w-full pb-32 text-center font-voice text-2xl text-foreground/70 italic">{w.asleep}</p>
            ) : (
              districts.map((d) => {
                const view = <DistrictView key={d.slug} d={d} envLine={envLines[d.slug] ?? ""} offset={offset} />;
                offset += d.towers.length;
                return view;
              })
            )}
          </div>
        </div>

        {/* On a phone the skyline scrolls sideways: a fade on the right says there is more city. */}
        {!wide && <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-[2] w-10 bg-gradient-to-l from-[var(--night-2)] to-transparent" />}
      </section>
    </div>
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
  let offset = 0;
  return (
    <div className="city-of" data-city-oficina={districts.length}>
      <section aria-label={w.officeLabel} className="city dark relative flex min-h-0 flex-col overflow-hidden rounded-t-[22px] border border-b-0 border-white/[0.07] text-foreground">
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
          <div className="relative flex h-full min-h-[260px] w-max min-w-full items-end justify-evenly gap-4 px-3 pt-16 md:gap-6 md:px-6">
            <div aria-hidden className="absolute inset-x-0 bottom-0 border-t border-white/10" style={{ height: "var(--street-h)", background: "var(--street)" }} />
            {districts.length === 0 ? (
              <p className="relative z-[1] w-full pb-28 text-center font-voice text-2xl text-foreground/70 italic">{w.asleep}</p>
            ) : (
              districts.map((d) => {
                const view = (
                  <div key={d.slug} className="relative z-[1] flex flex-col" data-district={d.slug}>
                    <div className="flex items-end justify-center gap-1 px-1 md:gap-1.5">
                      {d.towers.map((t, i) => <TowerView key={t.key} t={t} projectTitle={d.title} index={offset + i} />)}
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
