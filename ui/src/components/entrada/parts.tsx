// The pieces of the pages outside the app bar in the night look (login, first start, Falta, Novedades, no
// connection). Styles: entrada.css (en-). Buttons are the shared Btn from components/corriente/parts.
import type { ReactNode } from "react";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** The Plania mark as the night pages draw it: a white tile with the P. */
export const Mark = ({ large }: { large?: boolean }) => (
  <span aria-hidden className={cls("en-mark", large && "lg")}>
    P
  </span>
);

/** The floating sheet in the middle of the night ground. */
export const Sheet = ({ children, size, className, ...rest }: { children: ReactNode; size?: "wide" | "mid" | "center"; className?: string } & React.HTMLAttributes<HTMLElement>) => (
  <main className={cls("en-sheet", size, className)} {...rest}>
    {children}
  </main>
);

/** A whole page of its own: the ground and the sheet centred on it. */
export const Night = ({ children }: { children: ReactNode }) => <div className={cls("en", "en-night", "en-center")}>{children}</div>;

/** The sheet's head: the mark, the title, one line under it. */
export const SheetHead = ({ title, lead }: { title: string; lead: ReactNode }) => (
  <div className="en-sheet-head">
    <Mark />
    <h1>{title}</h1>
    <p>{lead}</p>
  </div>
);

/** A labelled input, its hint under it, red when the hint says what is wrong. */
export function Field({ id, label, hint, problem, mono, className, ...input }: { id: string; label: string; hint?: ReactNode; problem?: ReactNode; mono?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  const note = problem ?? hint;
  return (
    <div className={cls("en-field", className)}>
      <label htmlFor={id}>{label}</label>
      <input id={id} className={cls("en-input", mono && "mono")} aria-invalid={problem ? true : undefined} aria-describedby={note ? `${id}-note` : undefined} {...input} />
      {note ? (
        <p id={`${id}-note`} className={cls("en-hint", problem ? "bad" : null)}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** A status line: amber for what waits on the owner, red for what failed. An action may sit at its end. */
export const Status = ({ tone, icon, children, action, ...rest }: { tone: "amber" | "red" | "plain"; icon?: ReactNode; children: ReactNode; action?: ReactNode } & React.HTMLAttributes<HTMLDivElement>) => (
  <div role="status" className={cls("en-status", tone)} {...rest}>
    {icon ? <span className="ic">{icon}</span> : null}
    <span className="tx">{children}</span>
    {action}
  </div>
);

/** A page's head under the app bar: the kicker, the title, its line, and what sits at its right. */
export const PageHead = ({ kicker, title, lead, aside }: { kicker: string; title: string; lead?: ReactNode; aside?: ReactNode }) => (
  <div className="en-head">
    <div className="en-head-main">
      <span className="en-kicker">{kicker}</span>
      <h1>{title}</h1>
      {lead}
    </div>
    {aside ? <div className="en-head-aside">{aside}</div> : null}
  </div>
);

// ---- icons, as the boards draw them (24-unit grid, 2px stroke)

const Svg = ({ size, children, className }: { size: number; children: ReactNode; className?: string }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
    {children}
  </svg>
);

export const CheckIcon = ({ size = 17 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
export const WarnIcon = ({ size = 17 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M12 4 2.5 20h19z" />
    <path d="M12 10v4" />
    <path d="M12 17.2v.1" />
  </Svg>
);
export const InfoIcon = ({ size = 17 }: { size?: number }) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <path d="M12 7.8v.1" />
  </Svg>
);
export const PauseIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M9 5v14" />
    <path d="M15 5v14" />
  </Svg>
);
export const RetryIcon = ({ size = 15, spin }: { size?: number; spin?: boolean }) => (
  <Svg size={size} className={spin ? "en-spin" : undefined}>
    <path d="M20 11a8 8 0 1 0-2.3 6.3" />
    <path d="M20 4v7h-7" />
  </Svg>
);
export const ChevronDownIcon = ({ size = 14 }: { size?: number }) => (
  <Svg size={size} className="chev">
    <path d="m6 9 6 6 6-6" />
  </Svg>
);
export const BackIcon = ({ size = 15 }: { size?: number }) => (
  <Svg size={size}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
);
export const NotesIcon = ({ size = 24 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M7 3h7l5 5v13H7z" />
    <path d="M14 3v5h5" />
    <path d="M10 13h6" />
    <path d="M10 17h6" />
  </Svg>
);
