// Marca redesign (canvas «Todo, Mapa y Marca redesign», boards Marca* and MarcaPiezas): the small pieces Marca is
// drawn with. Buttons are Máquinas' (B, A from maquinas-partes: one white primary per view); the rest is the canvas's
// own kit: mono section heads, tags, the segmented control, notices, the question asked in place, the floating
// drawer with its foot (a sheet from the bottom on a phone), a file's row and its state. Styles: marca-night.css (mn-).
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { RowState } from "@/lib/marca";

export { A, B } from "./maquinas-partes";
const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

// Icons after the canvas (stroke 2, 24 grid).
const P: Record<string, string> = {
  back: '<path d="m15 18-6-6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>', down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m18 15-6-6-6 6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', plus: '<path d="M12 5v14"/><path d="M5 12h14"/>', check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12"/><path d="m7 11 5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  wand: '<path d="m4 20 11-11"/><path d="m14 6 4 4"/><path d="M18 2v3"/><path d="M20.5 3.5h-5"/><path d="M20 12v2"/><path d="M21 13h-2"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
};
export type IcName = keyof typeof P;
export const Ic = ({ n, size = 16 }: { n: IcName; size?: number }) =>
  n === "more" ? (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
  ) : (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: P[n] ?? "" }} />
  );

export type Tone = "blue" | "amber" | "green" | "violet" | "red" | "gray";
/** Mono caps label: section heads, counts. */
export const Mono = ({ children }: { children: ReactNode }) => <span className="mn-mono">{children}</span>;
/** A small status chip. */
export const Tag = ({ tone = "gray", children, dot, title }: { tone?: Tone; children: ReactNode; dot?: Tone | "off"; title?: string }) => (
  <span className={cls("mn-tag", tone)} title={title}>
    {dot ? <i className={cls("mn-dot", dot)} aria-hidden /> : null}
    {children}
  </span>
);
export const Badge = ({ n }: { n: number }) => <span className="mn-badge">{n}</span>;
export const Dot = ({ tone }: { tone: Tone | "off" }) => <i className={cls("mn-dot", tone)} aria-hidden />;
/** Section head inside a card or a drawer: mono label, and something on its right. */
export const Sect = ({ label, right }: { label: ReactNode; right?: ReactNode }) => (
  <div className="mn-sect">
    <Mono>{label}</Mono>
    {right ?? null}
  </div>
);
/** One of a few, as a pill-shaped segmented control. */
export function Seg<T extends string | number | boolean>({ label, value, opts, onPick, disabled }: { label: string; value: T; opts: [T, string][]; onPick: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="mn-seg" role="radiogroup" aria-label={label}>
      {opts.map(([v, l]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} disabled={disabled} onClick={() => onPick(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
/** A strip inside a page or drawer: dot, words, actions. */
export const Notice = ({ tone = "amber", children, acts, ...rest }: { tone?: Tone; children: ReactNode; acts?: ReactNode } & Record<`data-${string}`, string>) => (
  <div className={cls("mn-notice", tone)} role="status" {...rest}>
    <Dot tone={tone} />
    <span className="mn-notice-t">{children}</span>
    {acts ?? null}
  </div>
);
/** A question asked in place: what changes or deletes asks first, inside the card or drawer. */
export const Confirm = ({ tone = "amber", title, children, acts }: { tone?: Tone; title: string; children?: ReactNode; acts: ReactNode }) => (
  <div className={cls("mn-confirm", tone)} role="group" aria-label={title}>
    <b>{title}</b>
    {children ? <div className="mn-confirm-t">{children}</div> : null}
    <div className="mn-acts">{acts}</div>
  </div>
);
/** Key-value rows. */
export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="mn-facts">
    {rows.map(([k, v]) => (
      <div key={k}>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    ))}
  </dl>
);
export const Swatch = ({ c, size = 22, on }: { c: string; size?: number; on?: boolean }) => <span className={cls("mn-sw", on && "on")} title={c} style={{ width: size, height: size, background: c }} />;
/** A centred empty or error state. */
export const Empty = ({ icon, tone, title, text, acts }: { icon?: IcName; tone?: Tone; title: string; text?: string; acts?: ReactNode }) => (
  <div className="mn-empty">
    {icon ? <span className={cls("mn-empty-i", tone)} aria-hidden><Ic n={icon} size={22} /></span> : null}
    <h2>{title}</h2>
    {text ? <p>{text}</p> : null}
    {acts ? <div className="mn-acts">{acts}</div> : null}
  </div>
);
export const Skel = ({ className }: { className?: string }) => <span className={cls("mn-skel", className)} aria-hidden />;

/** A file's state as its round icon: in the repo, missing, wrong, from the old logo, on its way, optional. */
export type FileSt = RowState | "camino" | "opt";
export const StIcon = ({ st }: { st: FileSt }) => (
  <span className={cls("mn-st", st)} aria-hidden>
    {st === "ok" ? <Ic n="check" size={12} /> : st === "viejo" ? <Ic n="history" size={12} /> : st === "camino" ? <Ic n="next" size={12} /> : st === "mal" ? "!" : null}
  </span>
);
/** One icon file: its state, name, path or spec, and its state in a word. */
export const FileRow = ({ st, name, sub, note, word, onClick, ...rest }: { st: FileSt; name: string; sub?: string; note?: string; word: string; onClick?: () => void } & Record<`data-${string}`, string>) => {
  const inner = (
    <>
      <StIcon st={st} />
      <span className="mn-file-t">
        <b>{name}</b>
        {sub ? <code>{sub}</code> : null}
        {note ? <em>{note}</em> : null}
      </span>
      <span className="mn-file-w">{word}</span>
    </>
  );
  return (
    <li className={cls("mn-file", st)} {...rest}>
      {onClick ? <button type="button" onClick={onClick}>{inner}</button> : <div>{inner}</div>}
    </li>
  );
};

/** The floating drawer at the right (a thing's detail), from top 116 to 24 above the bottom; on a phone, a sheet
 * from the bottom over a scrim. Esc and ✕ close it; focus goes to ✕ when it opens. */
export function Drawer({ title, badge, sub, lead, width = 400, foot, onClose, closeLabel, children, className, ...rest }: { title: ReactNode; badge?: ReactNode; sub?: ReactNode; lead?: ReactNode; width?: 400 | 500 | 600; foot?: ReactNode; onClose: () => void; closeLabel: string; children: ReactNode; className?: string } & Record<`data-${string}`, string>) {
  const close = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);
  const shut = useRef(onClose);
  shut.current = onClose;
  // Focus goes to ✕ once, when the drawer opens; Esc closes it and stops there (the page's own Esc must not run).
  useEffect(() => {
    close.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      shut.current();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, []);
  // The drawer floats from the screen's first row (12 px under the page's top) to 24 px above the window's bottom.
  useLayoutEffect(() => {
    const el = box.current;
    const page = el?.closest(".mn");
    if (!el || !page) return;
    const place = () => el.style.setProperty("--mn-dtop", `${Math.max(12, page.getBoundingClientRect().top + 12)}px`);
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, []);
  const label = typeof title === "string" ? title : undefined;
  return (
    <>
      <button type="button" className="mn-scrim" aria-label={closeLabel} tabIndex={-1} onClick={onClose} />
      <aside ref={box} className={cls("mn-drawer", `w${width}`, className)} aria-label={label} {...rest}>
        <span className="mn-grip" aria-hidden />
        <header className="mn-dh">
          {lead ?? null}
          <div className="mn-dht">
            <h2>
              {title}
              {badge ?? null}
            </h2>
            {sub ? <span>{sub}</span> : null}
          </div>
          <button ref={close} type="button" className="mq-ico mn-x" aria-label={closeLabel} onClick={onClose} data-control="marca-cerrar">
            <Ic n="x" />
          </button>
        </header>
        <div className="mn-db">{children}</div>
        {foot ? <footer className="mn-df">{foot}</footer> : null}
      </aside>
    </>
  );
}
