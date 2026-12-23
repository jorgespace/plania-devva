// The night look's centred states and loading skeletons for Compañía's views (the canvas «Compañía redesign»: the
// state() piece and the …Leyendo boards). A state: a tinted round icon, the sentence at 22 px, an optional line and
// its actions. A skeleton draws the view's own shape in faint glass while the company is read.
import type { ReactNode } from "react";
import type { View } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { PARTS } from "@/lib/corriente-parts-words";
import { Btn } from "./parts";
import { CnIcon, type CnIconName } from "./cn-icons";

export type CnTone = "blue" | "amber" | "green" | "red";

export const CnState = ({ icon = "info", tone = "blue", title, text, actions, className, ...rest }: { icon?: CnIconName; tone?: CnTone; title: ReactNode; text?: ReactNode; actions?: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) => (
  <div className={className ? `cn-state ${className}` : "cn-state"} {...rest}>
    <span className={`cn-state-i ${tone}`} aria-hidden>
      <CnIcon name={icon} size={24} />
    </span>
    <h2>{title}</h2>
    {text ? <p>{text}</p> : null}
    {actions ? <div className="cn-state-acts">{actions}</div> : null}
  </div>
);

const Sk = ({ w, h, r, className }: { w: number | string; h: number; r?: number; className?: string }) => <span className={className ? `cn-skel ${className}` : "cn-skel"} aria-hidden style={{ width: typeof w === "number" ? `${w}px` : w, height: h, borderRadius: r ?? Math.min(10, h / 2) }} />;

/** The company could not be read (ProyectosError): the red state and Reintentar. */
export const CnReadError = ({ what, onRetry }: { what: string; onRetry: () => void }) => {
  const w = words(PARTS);
  const [first, ...rest] = w.readError(what).split(". ");
  return (
    <div className="cn-page-state" role="alert" data-error={what}>
      <CnState
        tone="red"
        icon="warn"
        title={`${first}.`}
        text={rest.join(". ") || undefined}
        actions={
          <Btn kind="primary" className="big" onClick={onRetry}>
            <CnIcon name="refresh" size={15} />
            {w.retry}
          </Btn>
        }
      />
    </div>
  );
};

/** While the company is read: each view's own shape (ProyectosLeyendo, TeTocaLeyendo, PedirLeyendo). */
export const CnLoading = ({ view, label }: { view: View; label: string }) => {
  if (view === "tetoca")
    return (
      <div className="cn-load cn-load-tt" role="status" aria-busy="true" aria-label={label}>
        <div className="cn-load-col">
          <Sk w={120} h={12} />
          <Sk w={520} h={36} />
          <Sk w={600} h={14} />
          <span className="cn-load-card" style={{ height: 300, borderRadius: 28 }} />
          <span className="cn-load-card" style={{ height: 64, borderRadius: 16 }} />
        </div>
        <div className="cn-load-side">
          <span className="cn-load-card" style={{ height: 230 }} />
          <span className="cn-load-card" style={{ height: 200 }} />
        </div>
      </div>
    );
  if (view === "pedir")
    return (
      <div className="cn-load cn-load-tt" role="status" aria-busy="true" aria-label={label}>
        <div className="cn-load-col">
          <Sk w={160} h={28} />
          <Sk w={520} h={120} r={18} />
          <Sk w={400} h={80} r={18} className="end" />
        </div>
        <div className="cn-load-side">
          <span className="cn-load-card" style={{ height: 200 }} />
          <span className="cn-load-card" style={{ height: 160 }} />
        </div>
      </div>
    );
  return (
    <div className="cn-load cn-load-pr" role="status" aria-busy="true" aria-label={label}>
      <Sk w={620} h={46} />
      <Sk w={110} h={18} />
      <div className="cn-load-panel">
        {[0, 1, 2].map((i) => (
          <span key={i} className="cn-load-row">
            <Sk w={34} h={34} />
            <span className="cn-load-col" style={{ gap: 8 }}>
              <Sk w={96} h={12} />
              <Sk w={64} h={8} />
            </span>
            <Sk w={286} h={52} r={14} />
          </span>
        ))}
      </div>
    </div>
  );
};
