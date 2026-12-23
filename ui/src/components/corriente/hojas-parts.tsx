// The sheets' small pieces in the night look (canvas «Compañía redesign», boards Hoja*, MovilHoja, Aviso*): the
// canvas kit's icons, the notice (amber waits on the owner, red stopped, outlined only), the green «done» line, the
// tick a sheet asks before a risky publish, and the label rows. Drawn by hojas-night.css.
import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { toast } from "sonner";

const PATHS = {
  x: ["M18 6 6 18", "m6 6 12 12"],
  check: ["M20 6 9 17l-5-5"],
  warn: ["M12 4 2.5 20h19z", "M12 10v4", "M12 17.2v.1"],
  pause: ["M9 5v14", "M15 5v14"],
  play: ["m7 4 13 8-13 8z"],
  refresh: ["M20 11a8 8 0 1 0-2.3 6.3", "M20 4v7h-7"],
  next: ["m9 18 6-6-6-6"],
  ext: ["M14 5h5v5", "M19 5 10 14", "M18 14v5H5V6h5"],
  doc: ["M7 3h7l5 5v13H7z", "M14 3v5h5", "M10 13h6", "M10 17h6"],
  rocket: ["M5 15c-1 1-1.5 4-1.5 4s3-.5 4-1.5", "M9 15l-1.5-1.5C9 8 13 4 20 4c0 7-4 11-9.5 12.5z"],
  info: ["M12 11v5", "M12 7.8v.1"],
  clip: ["m21 12-8.5 8.5a5 5 0 0 1-7-7L14 5a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4L15 8.5"],
  plus: ["M12 5v14", "M5 12h14"],
  back: ["m15 18-6-6 6-6"],
} as const;
export type HIconName = keyof typeof PATHS;

/** An icon of the canvas kit (24-unit grid, 2 px stroke). */
export const HIcon = ({ name, size = 16 }: { name: HIconName; size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}>
    {name === "info" && <circle cx="12" cy="12" r="9" />}
    {PATHS[name].map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);

export type AvisoTone = "amber" | "red" | "green" | "blue";

/** A notice inside a sheet: an icon, the words, and at most one way out on the right. */
export const Aviso = ({ tone, children, action, alert, className, ...rest }: { tone: AvisoTone; children: ReactNode; action?: ReactNode; alert?: boolean; className?: string } & Record<`data-${string}`, string | number | undefined>) => (
  <div className={`hn-aviso ${tone}${className ? ` ${className}` : ""}`} role={alert ? "alert" : "status"} {...rest}>
    <span className="hn-aviso-i">
      <HIcon name={tone === "red" ? "warn" : tone === "green" ? "check" : "pause"} />
    </span>
    <span className="hn-aviso-t">{children}</span>
    {action}
  </div>
);

/** The green line that says something is done. */
export const Ok = ({ children, ...rest }: { children: ReactNode } & Record<`data-${string}`, string | undefined>) => (
  <p className="hn-ok" {...rest}>
    <HIcon name="check" />
    <span>{children}</span>
  </p>
);

/** A checkbox drawn as the canvas's tick: a 20 px rounded box, blue when ticked, 44 px tall. */
export const Tick = ({ children, ...input }: { children: ReactNode } & InputHTMLAttributes<HTMLInputElement>) => (
  <label className="hn-tick">
    <input type="checkbox" {...input} />
    <span className="hn-tick-box" aria-hidden>
      <HIcon name="check" size={12} />
    </span>
    <span>{children}</span>
  </label>
);

/** A command for the owner to run in the Terminal, in mono, with its Copiar button (Plania never runs it). */
export const CopyRow = ({ command, copy, copied, failed }: { command: string; copy: string; copied: string; failed: string }) => {
  const [done, setDone] = useState(false);
  return (
    <div className="hn-copy">
      <code>{command}</code>
      <button
        type="button"
        className="cor-btn secondary small"
        onClick={() =>
          void navigator.clipboard.writeText(command).then(
            () => (setDone(true), window.setTimeout(() => setDone(false), 1500)),
            () => toast.error(failed),
          )
        }
        data-control="copiar-comando"
      >
        {done ? copied : copy}
      </button>
    </div>
  );
};

/** Label rows: a caption on the left (above, on a phone) and what it means. */
export const Filas = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="cor-hoja-rows hn-rows">
    {rows.map(([k, v]) => (
      <div key={k}>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    ))}
  </dl>
);
