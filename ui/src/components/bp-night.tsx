// The night pieces Bandeja and Progreso share (canvas boards Bandeja* and Progreso*): the page with its sky, the head,
// pill buttons, the period switch, glass cards, numbers, empty and error states, and the board's line icons.
// Styles: bandeja-progreso.css, every class under bp-.
import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link } from "react-router";
import { ProjectMark } from "@/components/plania-mark";
import "@/bandeja-progreso.css";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

// ---- icons: the board's 24-unit line drawings, stroke 2

const Svg = ({ size = 16, children }: { size?: number; children: ReactNode }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);
export const IconBack = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
);
export const IconNext = ({ size = 18 }: { size?: number }) => (
  <Svg size={size}>
    <path d="m9 18 6-6-6-6" />
  </Svg>
);
export const IconCheck = ({ size = 15 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
export const IconRetry = ({ size = 15 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M20 11a8 8 0 1 0-2.3 6.3" />
    <path d="M20 4v7h-7" />
  </Svg>
);
export const IconWarn = ({ size = 24 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M12 4 2.5 20h19z" />
    <path d="M12 10v4" />
    <path d="M12 17.2v.1" />
  </Svg>
);
export const IconInfo = ({ size = 24 }: { size?: number }) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <path d="M12 7.8v.1" />
  </Svg>
);
export const IconFlag = ({ size = 24 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M5 21V4" />
    <path d="M5 4h12l-2 4 2 4H5" />
  </Svg>
);
export const IconBolt = ({ size = 22 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
  </Svg>
);
export const IconTarget = ({ size = 18 }: { size?: number }) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3" />
    <path d="M12 19v3" />
    <path d="M2 12h3" />
    <path d="M19 12h3" />
  </Svg>
);
export const IconPlay = ({ size = 10 }: { size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M7 4v16l13-8z" />
  </svg>
);

// ---- the page

/** The page in the night look: the sky behind it and the 1200 px column. */
export const NightPage = ({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cls("bp-page dark", className)} {...rest}>
    <div aria-hidden className="bp-sky" />
    {children}
  </div>
);

export const Kicker = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cls("bp-kicker", className)}>{children}</span>;

/** Kicker, the page's one heading, a line under it, and a control on the right. */
export const Head = ({ kicker, title, sub, side, titleHidden }: { kicker?: ReactNode; title: ReactNode; sub?: ReactNode; side?: ReactNode; titleHidden?: boolean }) => (
  <div className="bp-head">
    <div className="bp-head-main">
      {kicker ? <Kicker>{kicker}</Kicker> : null}
      <h1 className={titleHidden ? "bp-sr" : "bp-h1"}>{title}</h1>
      {sub ? <p className="bp-sub">{sub}</p> : null}
    </div>
    {side}
  </div>
);

export type BtnTone = "secondary" | "quiet" | "primary";
export const Btn = ({ tone = "secondary", small, wide, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: BtnTone; small?: boolean; wide?: boolean }) => (
  <button type={type} className={cls("bp-btn", tone !== "secondary" && tone, small && "sm", wide && "wide", className)} {...rest} />
);

/** The period switch (Hoy · Semana · Año), a tablist. */
export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <span role="tablist" aria-label={label} className="bp-seg">
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" aria-selected={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

/** A glass card with its heading and a quiet note on the right. */
export const Card = ({ title, aside, className, children, labelledBy, ...rest }: { title?: ReactNode; aside?: ReactNode; className?: string; children?: ReactNode; labelledBy?: string } & React.HTMLAttributes<HTMLElement>) => (
  <section className={cls("bp-glass bp-card", className)} aria-labelledby={labelledBy} {...rest}>
    {title || aside ? (
      <div className="bp-card-h">
        {title ? <h2 id={labelledBy}>{title}</h2> : <span />}
        {aside ? <span className="bp-mono">{aside}</span> : null}
      </div>
    ) : null}
    {children}
  </section>
);

export const Stat = ({ label, value, sub, tone, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "blue" | "amber"; className?: string }) => (
  <div className={cls("bp-glass bp-stat", className)}>
    <Kicker>{label}</Kicker>
    <span className={cls("bp-stat-n", tone)}>{value}</span>
    {sub ? <span className="bp-stat-sub">{sub}</span> : null}
  </div>
);

export const Tag = ({ tone, dot, children }: { tone?: "amber" | "blue" | "violet" | "green"; dot?: boolean; children: ReactNode }) => (
  <span className={cls("bp-tag", tone)}>
    {dot ? <i aria-hidden /> : null}
    {children}
  </span>
);

/** The ticket's key in its small frame; a link when it goes somewhere. */
export const KeyChip = ({ children, to, title }: { children: ReactNode; to?: string; title?: string }) =>
  to ? (
    <Link to={to} className="bp-key" title={title}>
      {children}
    </Link>
  ) : (
    <span className="bp-key" title={title}>
      {children}
    </span>
  );

/** The project's own mark, 28 px (22 px small), radius 8. */
export const ProjectLogo = ({ slug, title, small }: { slug: string; title?: string; small?: boolean }) => (
  <ProjectMark slug={slug} name={title} fallback className={cls("bp-logo", small && "sm")} />
);

/** Icon in a ring, a title, a line and the actions. */
export const Empty = ({ icon, tone, title, text, children, heading = "h2" }: { icon: ReactNode; tone?: "green" | "red"; title: ReactNode; text?: ReactNode; children?: ReactNode; heading?: "h2" | "h3" }) => {
  const H = heading;
  return (
    <div className="bp-empty">
      <span className={cls("bp-empty-ico", tone)}>{icon}</span>
      <H className="bp-empty-t">{title}</H>
      {text ? <p className="bp-empty-p">{text}</p> : null}
      {children ? <div className="bp-empty-acts">{children}</div> : null}
    </div>
  );
};

/** A before or after frame: the picture when there is one, else the board's quiet drawing of a screen. */
export const ShotFrame = ({ src, tone, alt, size, gif }: { src: string | null; tone: "before" | "after"; alt: string; size?: "h120" | "h220"; gif?: boolean }) => {
  const [broken, setBroken] = useState(false);
  const shows = Boolean(src) && !broken;
  return (
    <div role={shows ? undefined : "img"} aria-label={shows ? undefined : alt} className={cls("bp-shot-frame", tone === "before" && "before", size)}>
      <div className="l1" />
      <div className="l2" />
      <div className="l3" />
      <div className="l4" />
      {shows ? <img src={src!} alt={alt} loading="lazy" decoding="async" onError={() => setBroken(true)} /> : null}
      {shows && gif ? (
        <span className="bp-shot-gif">
          <IconPlay />
        </span>
      ) : null}
    </div>
  );
};

export const Shots = ({ before, after, beforeLabel, afterLabel, beforeAlt, afterAlt, size, isGif }: { before: string | null; after: string | null; beforeLabel: string; afterLabel: string; beforeAlt: string; afterAlt: string; size?: "h120" | "h220"; isGif?: (src: string) => boolean }) => (
  <div className="bp-shots">
    <div className="bp-shot">
      <ShotFrame src={before} tone="before" alt={beforeAlt} size={size} gif={before ? isGif?.(before) : false} />
      <Kicker>{beforeLabel}</Kicker>
    </div>
    <div className="bp-shot">
      <ShotFrame src={after} tone="after" alt={afterAlt} size={size} gif={after ? isGif?.(after) : false} />
      <Kicker>{afterLabel}</Kicker>
    </div>
  </div>
);

/** Bars on one baseline: the peak in full blue, the rest at a third; a count over each when asked. */
export const Bars = ({ bars, label, height, counts, small }: { bars: { key: string; label: string; total: number; title?: string }[]; label: string; height?: "h170" | "h180"; counts?: boolean; small?: boolean }) => {
  const max = Math.max(1, ...bars.map((b) => b.total));
  const peak = bars.find((b) => b.total > 0 && b.total === max)?.key ?? null;
  const room = height === "h180" ? 130 : height === "h170" ? 112 : 90;
  return (
    <div role="img" aria-label={label} className={cls("bp-bars", height, small && "small-labels", bars.length > 14 && "dense")}>
      {bars.map((b) => (
        <div key={b.key} className={cls("bp-bar", b.key === peak && "peak")} title={b.title ?? `${b.label}: ${b.total}`}>
          {counts ? <b>{b.total}</b> : null}
          <i style={{ height: b.total === 0 ? 4 : Math.max(8, Math.round((b.total / max) * room)) }} />
          <span>{b.label}</span>
        </div>
      ))}
    </div>
  );
};
