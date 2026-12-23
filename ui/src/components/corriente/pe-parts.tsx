// The night pieces of the pages inside a project (canvas «Dentro de un proyecto»): the line icons, a centred state (a
// round icon in its tone, a title, a line, the moves) and the frame a step or a question shows a state in (its head with
// the kind, the key and ✕). Styles: paso-night.css (.pe-).
import type { ReactNode } from "react";

const PATHS = {
  back: <path d="m15 18-6-6 6-6" />,
  next: <path d="m9 18 6-6-6-6" />,
  down: <path d="m6 9 6 6 6-6" />,
  x: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  img: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m21 16-5-5-8 8" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  warn: (
    <>
      <path d="M12 4 2.5 20h19z" />
      <path d="M12 10v4" />
      <path d="M12 17.2v.1" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 7.8v.1" />
    </>
  ),
  doc: (
    <>
      <path d="M7 3h7l5 5v13H7z" />
      <path d="M14 3v5h5" />
      <path d="M10 13h6" />
      <path d="M10 17h6" />
    </>
  ),
  git: (
    <>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <circle cx="18" cy="8" r="2.4" />
      <path d="M6 8.4v7.2" />
      <path d="M18 10.4c0 4-6 3-12 5.2" />
    </>
  ),
  ext: (
    <>
      <path d="M14 5h5v5" />
      <path d="M19 5 10 14" />
      <path d="M18 14v5H5V6h5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2.3 6.3" />
      <path d="M20 4v7h-7" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4" />
      <path d="M5 4h12l-2 4 2 4H5" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>
  ),
  pause: (
    <>
      <path d="M9 5v14" />
      <path d="M15 5v14" />
    </>
  ),
  folder: <path d="M3 6h7l2 2h9v11H3z" />,
} as const;

export type PeIconName = keyof typeof PATHS;

/** A line icon of the canvas kit (24 box, 2px stroke). */
export const PeIcon = ({ name, size = 16, className }: { name: PeIconName; size?: number; className?: string }) => (
  <svg className={className} aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {PATHS[name]}
  </svg>
);

export type PeTone = "blue" | "red" | "green" | "amber";

/** The centred state: empty, could not read, no longer there. */
export const PeState = ({ tone = "blue", icon = "info", title, text, children, className }: { tone?: PeTone; icon?: PeIconName; title: ReactNode; text?: ReactNode; children?: ReactNode; className?: string }) => (
  <div className={`pe-state${className ? ` ${className}` : ""}`} data-tone={tone}>
    <span className="pe-state-ic">
      <PeIcon name={icon} size={24} />
    </span>
    <h2 className="pe-state-t">{title}</h2>
    {text && <p className="pe-state-x">{text}</p>}
    {children && <div className="pe-state-acts">{children}</div>}
  </div>
);
