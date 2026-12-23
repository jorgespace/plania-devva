// PLA-I90-2 (PLA-IDEA42): one thing on the Panel's orbits, drawn in the accepted style A («Anillo de pasos»): its edge
// is split into its steps (done in its state's colour, the current one white, the rest dim), the shape at its centre
// says what kind of thing it is, and only what is alive glows. A real button: Tab reaches it, Enter picks it.
import type { CSSProperties, KeyboardEvent } from "react";
import { corePath, edgeOf, circlePath, type Estado, type Punto } from "@/lib/orbitas";
import { ORBITAS } from "@/lib/orbitas-words";
import { landedOnly } from "@/lib/cosas";
import type { LabelAt } from "./sistema";
import { words } from "@/lib/i18n";

/** Each state's one colour (the new pages' tokens, ficha-hoja.css: --fh-violet, --fh-amber, --fh-red, --fh-cap,
 *  --fh-dim): violet only for work in progress, amber only for what waits on the owner. */
export const COLOR: Record<Estado, string> = { moving: "#a78bfa", owner: "#ffc46b", stopped: "#ff9a9a", queued: "#8b97ad", idea: "#6d7a93", new: "#ffffff" };
const LIT: ReadonlySet<Estado> = new Set(["moving", "owner", "stopped", "new"]);

/** The small line under a glyph's name. */
export function subOf(p: Punto, w = words(ORBITAS), paused = false): string {
  if (p.folded) return "";
  if (p.estado === "stopped") return w.stoppedFor(p.stoppedDays ?? 0);
  if (p.estado === "idea") return "";
  if (p.estado === "new") return w.estados.new;
  // PLA-I90-5 polish: while the project is paused nothing moves, and the words say so.
  const state = paused && p.estado === "moving" ? w.pausedState : w.estados[p.estado];
  // A thing with steps says how far it is: «4 de 6 · te espera». PLA-I116-1: every step landed and nothing else holds it
  // (it is not in the release, or it would be inside Publicar): what it waits for, never «listo · en fila».
  if (p.cosa && landedOnly(p.cosa)) return p.cosa.hilo.publicado ? w.landed.published : w.landed.toPublish;
  if (p.total <= 1) return state;
  return `${p.done >= p.total ? w.allDone : w.steps(p.done, p.total)} · ${state}`;
}

export function Glifo({
  p,
  x,
  y,
  i = 0,
  selected,
  hot = false,
  peek = false,
  label,
  onPick,
  onKey,
  onHot,
  paused = false,
}: {
  p: Punto;
  x: number;
  y: number;
  /** Its place in the drawing order, for the entrance's small stagger. */
  i?: number;
  selected: boolean;
  /** Lit from «Te toca» or by the pointer: a halo, the rest dim. */
  hot?: boolean;
  /** Its name floats above the others (shown only because it is hot). */
  peek?: boolean;
  /** Where its name sits, or null when it shows none. */
  label: LabelAt | null;
  onHot?: (id: string | null) => void;
  onPick: (id: string) => void;
  onKey?: (e: KeyboardEvent<HTMLButtonElement>, id: string) => void;
  paused?: boolean;
}) {
  const w = words(ORBITAS);
  const color = COLOR[p.estado];
  const lit = LIT.has(p.estado);
  const s = p.size;
  const stroke = s >= 40 ? 3.6 : 2.8;
  const dashed = !!p.folded || (p.estado === "idea" && p.cosa?.grupo !== "mueve");
  // Panel redesign (Piezas): something just asked for has no steps to show yet: a plain faint ring around its spark.
  const plain = !p.folded && p.estado === "new";
  const edge = dashed || plain ? { done: "", now: "", next: circlePath(s / 2, s / 2, s / 2 - stroke / 2 - 1) } : edgeOf(p.pasos, s, stroke);
  // PLA-I90-5 polish: the centre only marks what needs a second look (stopped, new); the kind is in the card.
  const core = p.folded ? "" : p.estado === "stopped" ? circlePath(s / 2, s / 2, s * 0.28) : p.forma === "new" ? corePath(p.forma, s) : "";
  const hollow = p.estado === "queued" || (p.forma === "idea" && p.estado !== "moving");
  const sub = subOf(p, w, paused);
  const name = p.folded ? w.more(p.folded.length) : p.title;
  const style = { left: x, top: y, width: s, height: s, "--c": color, "--i": i } as CSSProperties;
  return (
    <button
      type="button"
      className={["ob-g", lit ? "lit" : "", p.estado, `r-${p.ring}`, selected ? "sel" : "", hot ? "hot" : ""].filter(Boolean).join(" ")}
      style={style}
      aria-label={w.glyph(name, p.folded ? w.estados.queued : (sub || w.estados[p.estado]))}
      aria-pressed={selected}
      data-id={p.id}
      onClick={() => onPick(p.id)}
      onKeyDown={onKey ? (e) => onKey(e, p.id) : undefined}
      onMouseEnter={onHot ? () => onHot(p.id) : undefined}
      onFocus={onHot ? () => onHot(p.id) : undefined}
      onBlur={onHot ? () => onHot(null) : undefined}
    >
      <svg aria-hidden="true" width={s} height={s} className="ob-gs">
        <path d={edge.next} className={dashed ? "nx dash" : "nx"} strokeWidth={stroke} />
        <path d={edge.done} className="dn" strokeWidth={stroke} />
        <path d={edge.now} className="nw" strokeWidth={stroke} />
        {core && <path d={core} className={hollow ? "core hollow" : "core"} />}
      </svg>
      {(p.folded || p.estado === "stopped") && <span className="ob-gi" aria-hidden="true">{p.folded ? `+${p.folded.length}` : "!"}</span>}
      {label && (
        <span className={`ob-gl ${label.at}${peek ? " peek" : ""}${label.lines ? " wrap" : ""}${label.al ? ` al-${label.al}` : ""}${label.sl ? " wrap2" : ""}`} aria-hidden="true" style={label.dx || label.dy ? { translate: `${label.dx ?? 0}px ${label.dy ?? 0}px` } : undefined}>
          <span className="n" style={{ maxWidth: label.w }}>{p.folded ? w.more(p.folded.length) : p.title}</span>
          {sub && label.sl !== 0 && <span className="s" style={label.sl ? { maxWidth: label.w } : undefined}>{sub}</span>}
        </span>
      )}
    </button>
  );
}
