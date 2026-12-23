// PLA-I72-5 (redesign, canvas Equipo y Máquinas, boards Piezas and Piezas2): the small pieces Máquinas is drawn with.
// Pills with a dot, the numbers with their unit, sparklines, meters, the copy's ring, the pill buttons (one white
// primary per card or drawer; red is never filled), the floating drawer («cajón») and its sections, the callouts and
// the dashed frame for what deletes. Styles: maquinas.css (mq-).
import { useEffect, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";
import { ApiError } from "@/lib/api";
import { spark } from "@/lib/cuarto";
import { CUARTO_WORDS } from "@/lib/maquinas-words";
import { words } from "@/lib/i18n";

export const W = () => words(CUARTO_WORDS);
export const errText = (e: unknown, what: string) => (e instanceof ApiError ? (typeof e.detail.hint === "string" && e.detail.hint ? `${what}: ${e.detail.hint}` : W().errAct(what, e.code)) : W().errAsleep(what));
export const copyText = async (text: string, said: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* the browser refused: nothing to do */
  }
  toast.success(said);
};
export const num = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString());
const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

export type Tone = "ok" | "bad" | "live" | "warn" | "idle" | "";
export const Dot = ({ tone }: { tone: Tone }) => <span className={cls("mq-dot", tone)} aria-hidden />;
export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={cls("mq-pill", tone)}>
    <Dot tone={tone} />
    {children}
  </span>
);

/** A figure with its unit; a figure with no data is a dash, never a zero. */
export const Num = ({ n, unit, dim }: { n: string; unit?: string; dim?: boolean }) => (
  <b className={cls("mq-num", (dim || n === "—") && "dim")}>
    {n}
    {unit ? <small>{unit}</small> : null}
  </b>
);
export const Spark = ({ values }: { values: number[] }) => {
  const p = spark(values, 12);
  if (!p) return null;
  return (
    <svg className="mq-spark" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden>
      <path d={p.line} />
    </svg>
  );
};
/** One figure of a row of figures: its label, the figure, and its sparkline when there are samples. */
export const Fig = ({ label, n, unit, dim, samples }: { label: string; n: string; unit?: string; dim?: boolean; samples?: number[] }) => (
  <span className="mq-fig">
    <span>{label}</span>
    <Num n={n} unit={unit} dim={dim} />
    {samples ? <Spark values={samples} /> : null}
  </span>
);
/** A meter: amber when it asks for a look. */
export const Meter = ({ label, value, share, warn }: { label: string; value: string; share: number | null; warn?: boolean }) => (
  <span className="mq-meter">
    <span className="mq-mt">
      <span>{label}</span>
      <b>{value}</b>
    </span>
    <span className="mq-mb" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share ?? 0}>
      <i className={warn ? "warn" : ""} style={{ width: `${share ?? 0}%` }} />
    </span>
  </span>
);

/** The copy's ring around the project's mark: green answers, dashed blue starts, red did not start, grey is off,
 * dashed grey has no copy yet. The pill beside it says the same in words. */
export const Ring = ({ tone, children }: { tone: "on" | "starting" | "failed" | "off" | "never"; children: ReactNode }) => (
  <span className={cls("mq-ring", tone)} aria-hidden>
    <svg viewBox="0 0 44 44">
      <circle cx="22" cy="22" r="19.5" />
    </svg>
    <span className="mq-mark">{children}</span>
  </span>
);

export type BKind = "primary" | "secondary" | "quiet" | "danger" | "link";
export const B = ({ kind = "secondary", sm, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: BKind; sm?: boolean }) => (
  <button type={type} className={cls("mq-b", kind, sm && "sm", className)} {...rest} />
);
export const A = ({ kind = "secondary", sm, className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { kind?: BKind; sm?: boolean }) => (
  <a className={cls("mq-b", kind, sm && "sm", className)} target="_blank" rel="noreferrer" {...rest} />
);
/** «Abrir la app ↗»: a link while the app answers, a dim button otherwise. */
export const OpenApp = ({ url, sm, primary, label, ...rest }: { url: string | null; sm?: boolean; primary?: boolean; label?: string } & Record<`data-${string}`, string>) => {
  const w = W();
  return url ? (
    <A kind={primary ? "primary" : "secondary"} sm={sm} href={url} aria-label={label} {...rest}>
      {w.openApp}
    </A>
  ) : (
    <B sm={sm} disabled aria-label={label} {...rest}>
      {w.openApp}
    </B>
  );
};

/** The floating drawer. Esc and ✕ close it (Esc is handled by the door); focus goes to ✕ when it opens. */
export const Cajon = ({ title, pill, sub, wide, onClose, children, ...rest }: { title: string; pill?: [Tone, string] | null; sub?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode } & Record<`data-${string}`, string>) => {
  const w = W();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, [title]);
  return (
    <aside className={cls("mq-cajon", wide && "wide")} aria-label={title} {...rest}>
      <span className="mq-grip" aria-hidden />
      <header className="mq-ch">
        <div className="mq-cht">
          <h2>{title}</h2>
          {(pill || sub) && (
            <span className="mq-chs">
              {pill && <Pill tone={pill[0]}>{pill[1]}</Pill>}
              {sub ? <span>{sub}</span> : null}
            </span>
          )}
        </div>
        <button ref={close} type="button" className="mq-b secondary mq-x" aria-label={w.close} onClick={onClose} data-control="cerrar-cajon">
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="mq-cb">{children}</div>
    </aside>
  );
};
export const Sec = ({ title, aside, children, ...rest }: { title: string; aside?: ReactNode; children: ReactNode } & Record<`data-${string}`, string | number>) => (
  <section className="mq-sec" {...rest}>
    <h3>
      {title}
      {aside ? <span>{aside}</span> : null}
    </h3>
    {children}
  </section>
);
/** A callout inside a drawer: bold first words, the why, and its buttons. */
export const Call = ({ tone, children, acts }: { tone: "warn" | "bad" | "info"; children: ReactNode; acts?: ReactNode }) => (
  <div className={cls("mq-call", tone)}>
    <p>{children}</p>
    {acts ? <span className="mq-acts">{acts}</span> : null}
  </div>
);
/** What deletes goes last, in a dashed frame, with its consequence written. */
export const Danger = ({ title, children, acts }: { title: string; children: ReactNode; acts: ReactNode }) => (
  <div className="mq-danger">
    <h4>{title}</h4>
    <p>{children}</p>
    <span className="mq-acts">{acts}</span>
  </div>
);
/** One line of a drawer's list: a name over its sub, a value, an action. */
export const Li = ({ name, sub, value, act, tone, mono, ...rest }: { name: ReactNode; sub?: ReactNode; value?: ReactNode; act?: ReactNode; tone?: "warn" | "bad"; mono?: boolean } & Record<`data-${string}`, string | number>) => (
  <div className={cls("mq-li", tone)} {...rest}>
    <span className="mq-lit">
      <b className={mono ? "mono" : undefined}>{name}</b>
      {sub ? <span>{sub}</span> : null}
    </span>
    {value !== undefined ? <span className="mq-liv">{value}</span> : null}
    {act ?? null}
  </div>
);

/** A yes/no setting: the same pill switch as a copy's «Servidor», with its words beside it. */
export const Toggle = ({ on, onChange, disabled, sm, label, children, ...rest }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; sm?: boolean; label?: string; children: React.ReactNode } & Record<`data-${string}`, string | undefined>) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} className={cls("mq-sw", "set", sm && "sm")} disabled={disabled} onClick={() => onChange(!on)} {...rest}>
    <span className="mq-tr" aria-hidden />
    <span className="mq-swl">{children}</span>
  </button>
);
