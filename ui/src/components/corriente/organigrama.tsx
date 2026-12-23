// PLA-I71-1: the project's org chart (PLA-IDEA34 board Main; redrawn with the canvas «Equipo y Máquinas», boards
// Main, EquipoPausa, EquipoMover). One nested list in the DOM (the owner, the PO, the seats under whoever they report
// to), so a screen reader hears the hierarchy and the arrow keys walk it; on a wide screen the same list items are
// placed as rings with their name and state beside them over one SVG of lines (lib/organigrama.ts), and below 640 px
// the list shows as it is, indented, one row per seat. The ring says the state and the text beside it repeats it.
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { OrgMember } from "@/lib/api";
import { seatName } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { LIST_BELOW, dotOf, layoutOf, moveFrom, treeOf, walkOrder, type Dot, type OrgNode, type Ring as RingBox } from "@/lib/organigrama";
import { ORGANIGRAMA_WORDS } from "@/lib/organigrama-words";
import { ROLE_LINE } from "./equipo-roles";

/** The ring's look: a seat's state, a proposal, the owner, the company's ghost. */
export type RingTone = Dot | "prop" | "tu" | "ghost" | "arrives" | "loose";

/** A ring with its glyph: the state in its stroke (dashed for what does not work yet), the glyph in the middle. */
export const RingMark = ({ d, glyph, tone, sel }: { d: number; glyph: string; tone: RingTone; sel?: boolean }) => (
  <span className={`org-ring ${tone} ${sel ? "sel" : ""}`} style={{ width: d, height: d, fontSize: Math.round(d * 0.29) }} aria-hidden>
    <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`}>
      <circle cx={d / 2} cy={d / 2} r={d / 2 - 2.5} />
    </svg>
    <span className="org-ring-g">{glyph}</span>
  </span>
);

/** The words a seat is read with in the panel: its job line. */
export const cardLine = (m: OrgMember) => ROLE_LINE[m.template ?? m.role] ?? m.name ?? "";

/** The state line beside a ring: «trabajando · 12 min», «te espera», «libre», «en pausa», «espera tu sí». */
export function stateLine(m: OrgMember, d: Dot, now: number, long: boolean): string {
  const w = words(ORGANIGRAMA_WORDS);
  if (m.agent.startsWith("propuesta:")) return w.proposalWaits;
  if (d === "vivo" && long && m.now?.since) {
    const min = Math.max(0, Math.round((now - Date.parse(m.now.since)) / 60_000));
    if (Number.isFinite(min)) return w.workingFor(min);
  }
  return w.line[d] ?? d;
}

/** PLA-I71-6: a chart drawn for a preview (adopting a team) names each seat's fate and colours the arrivals. */
export type CardLook = { line: (m: OrgMember) => string | null; tone: (m: OrgMember) => string | null };

const glyphOf = (name: string) => name.slice(0, 2);

const Card = ({ m, paused, selected, focusable, loose, onPick, ring, look, now }: { m: OrgMember; paused: boolean; selected: boolean; focusable: boolean; loose?: boolean; onPick: (agent: string) => void; ring?: RingBox; look?: CardLook; now: number }) => {
  const w = words(ORGANIGRAMA_WORDS);
  const proposal = m.agent.startsWith("propuesta:");
  const d = proposal ? "espera" : dotOf(m, paused);
  const name = m.puesto ?? (proposal && seatName(m.role) === m.role ? (m.name ?? m.role) : seatName(m.role));
  const lookTone = look?.tone(m) ?? "";
  const tone: RingTone = proposal ? "prop" : lookTone === "arrives" ? "arrives" : d;
  const line = look?.line(m) ?? (loose ? w.noBoss : stateLine(m, d, now, !!ring && ring.label === "right" && ring.lw >= 120));
  const size = ring?.d ?? 40;
  const style: React.CSSProperties | undefined = ring ? { position: "absolute", left: ring.cx - ring.d / 2, top: ring.cy - ring.d / 2, width: ring.d, height: ring.d } : undefined;
  return (
    <button
      type="button"
      className={["org-card", selected && "sel", loose && "loose", proposal && "proposal", lookTone, d, ring && `lab-${ring.label}`].filter(Boolean).join(" ")}
      style={style}
      aria-pressed={selected}
      tabIndex={focusable ? 0 : -1}
      data-org={m.agent}
      title={m.name && m.name !== name ? `${name} · ${m.name}` : undefined}
      onClick={() => onPick(m.agent)}
    >
      <RingMark d={size} glyph={proposal ? "+" : glyphOf(name)} tone={loose ? "loose" : tone} sel={selected} />
      <span className="org-who" style={ring ? { width: ring.lw } : undefined}>
        <b>{name}</b>
        <span className="org-line">{line}</span>
      </span>
      <span className="sr-only">{w.dot[d]}</span>
      <span className="org-go" aria-hidden>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </span>
    </button>
  );
};

/** The chart's width, and the height left under its top on the screen (the chart fits one screen at 100%). */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number, number] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, room: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, room: Math.max(0, el.clientHeight || window.innerHeight - el.getBoundingClientRect().top - 72) });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    window.addEventListener("resize", read);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", read);
    };
  }, []);
  return [ref, size.w, size.room];
}

export const Organigrama = ({ team, project, paused, selected, onPick, look, now = Date.now() }: { team: OrgMember[]; project: string; paused: boolean; selected: string | null; onPick: (agent: string) => void; look?: CardLook; now?: number }) => {
  const w = words(ORGANIGRAMA_WORDS);
  const tree = useMemo(() => treeOf(team), [team]);
  const order = useMemo(() => walkOrder(tree), [tree]);
  const [box, width, room] = useWidth<HTMLDivElement>();
  // The server render and the first paint have no width: the list shows until it is measured.
  const wide = width >= LIST_BELOW;
  const lay = useMemo(() => (wide ? layoutOf(tree, width, { maxH: room || undefined, tone: paused ? () => undefined : undefined }) : null), [tree, width, wide, room, paused]);
  const [focus, setFocus] = useState<string | null>(null);
  const tabbable = (focus && order.includes(focus) ? focus : null) ?? (selected && order.includes(selected) ? selected : order[0]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-org]")?.dataset.org;
    if (!from) return;
    const to = moveFrom(tree, from, e.key);
    if (!to) return;
    e.preventDefault();
    // The page's ↑/↓ change project: inside the chart they move between cards only.
    e.stopPropagation();
    setFocus(to);
    box.current?.querySelector<HTMLElement>(`[data-org="${CSS.escape(to)}"]`)?.focus();
  };
  const node = (n: OrgNode) => (
    <li key={n.m.agent} className="org-li">
      <Card m={n.m} paused={paused} selected={selected === n.m.agent} focusable={tabbable === n.m.agent} onPick={onPick} ring={lay?.rings.get(n.m.agent)} look={look} now={now} />
      {n.children.length > 0 && <ul className="org-ul">{n.children.map(node)}</ul>}
    </li>
  );
  const owner = lay?.rings.get("__owner");
  const ghost = lay?.rings.get("__ghost");
  const at = (r: RingBox | undefined): React.CSSProperties | undefined => (r ? { position: "absolute", left: r.cx - r.d / 2, top: r.cy - r.d / 2, width: r.d, height: r.d } : undefined);
  return (
    <div ref={box} className={`org ${wide ? "wide" : "list"} ${lay?.compact ? "compact" : ""} ${paused ? "paused" : ""}`} onKeyDown={onKey} data-organigrama={team.length}>
      <div className="org-stage" style={lay ? { height: lay.height } : undefined}>
        {lay && (
          <svg className="org-lines" width={lay.width} height={lay.height} aria-hidden>
            <defs>
              <linearGradient id="org-live" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#a78bfa" stopOpacity="0.15" />
                <stop offset="1" stopColor="#a78bfa" stopOpacity="1" />
              </linearGradient>
            </defs>
            {lay.lines.map((l, i) =>
              l.tone === "live" ? (
                <g key={i} className="live">
                  <path d={l.d} className="glow" />
                  <path d={l.d} className="core" />
                </g>
              ) : (
                <path key={i} d={l.d} className={l.dashed ? "dashed" : l.tone === "prop" ? "prop" : undefined} />
              ),
            )}
          </svg>
        )}
        <ul className="org-ul org-root" aria-label={w.chartOf(project)}>
          <li className="org-li">
            <div className={owner ? "org-card owner lab-right" : "org-card owner"} style={at(owner)}>
              <RingMark d={owner?.d ?? 48} glyph={w.you} tone="tu" />
              <span className="org-who" style={owner ? { width: owner.lw } : undefined}>
                <b>{w.you}</b>
                <span className="org-line">{w.youLine}</span>
              </span>
            </div>
            {tree.top.length > 0 && <ul className="org-ul">{tree.top.map(node)}</ul>}
          </li>
        </ul>
        {ghost && (
          <div className="org-card ghost lab-right" style={at(ghost)} data-ghost>
            <RingMark d={ghost.d} glyph={w.asistente.slice(0, 2)} tone="ghost" />
            <span className="org-who" style={{ width: ghost.lw }}>
              <b>{w.asistente}</b>
              <span className="org-line">{w.asistenteLine}</span>
            </span>
          </div>
        )}
        {tree.loose.length > 0 && (
          <ul className="org-ul org-loose" aria-label={w.noBoss}>
            {tree.loose.map((n) => (
              <li key={n.m.agent} className="org-li">
                <Card m={n.m} paused={paused} selected={selected === n.m.agent} focusable={tabbable === n.m.agent} loose onPick={onPick} ring={lay?.rings.get(n.m.agent)} now={now} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="sr-only">{w.keysHint}</p>
    </div>
  );
};

/** The foot of the chart: what it says in one line, and what each ring means. */
export const Legend = ({ headline }: { headline: string }) => {
  const w = words(ORGANIGRAMA_WORDS);
  const item = (tone: Dot, word: string) => (
    <span>
      <svg width="14" height="14" viewBox="0 0 14 14" className={`org-key ${tone}`} aria-hidden>
        <circle cx="7" cy="7" r="5.5" />
      </svg>
      {word}
    </span>
  );
  return (
    <p className="org-legend">
      <b>{headline}</b>
      {item("vivo", w.legendLive)}
      {item("espera", w.legendWaits)}
      {item("libre", w.legendFree)}
      {/* PLA-139: new and adopted seats arrive paused; the legend says what their mark means. */}
      {item("pausa", w.legendPaused)}
    </p>
  );
};

/** The few icons Equipo's places share (stroke icons on a 24 grid). */
const I = ({ s = 16, children }: { s?: number; children: React.ReactNode }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flex: "none" }}>
    {children}
  </svg>
);
export const XIcon = ({ s }: { s?: number }) => (
  <I s={s}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </I>
);
export const PlusIcon = ({ s }: { s?: number }) => (
  <I s={s}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </I>
);
export const BackIcon = ({ s = 14 }: { s?: number }) => (
  <I s={s}>
    <path d="M15 6l-6 6 6 6" />
  </I>
);
