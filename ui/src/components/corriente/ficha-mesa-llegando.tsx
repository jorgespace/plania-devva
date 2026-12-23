// PLA-I102-5 (PLA-IDEA46): «Llegando», the live block at the top of the idea's sheet while a stage runs (ficha-mesa.tsx):
// who works and since when, what it looks at now, the newest findings of the stop and how long it usually takes. Never
// empty while a stage runs. HallazgosDe lists one stop's findings after its delivery (the lead mounts it on the idea's
// stop pages). Data: lib/ficha-llegando.ts.
import { words } from "@/lib/i18n";
import type { IdeaFinding, PedidoStop } from "@/lib/api";
import { FICHA_LLEGANDO_WORDS } from "@/lib/ficha-llegando-words";
import { aheadFailedLine, findingsOf, llegandoView, workerName } from "@/lib/ficha-llegando";
import type { FichaPageProps } from "./ficha-page";

const say = () => words(FICHA_LLEGANDO_WORDS);
const safeUrl = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname || null;
  } catch {
    return null;
  }
};

const Source = ({ f }: { f: IdeaFinding }) => {
  const url = safeUrl(f.url);
  const label = f.source ?? (url ? hostOf(url) : null);
  if (!label) return null;
  return url ? (
    <a className="fl-src" href={url} target="_blank" rel="noreferrer noopener" data-control="llegando-fuente">
      {label}
    </a>
  ) : (
    <span className="fl-src">{label}</span>
  );
};

/** PLA-350: the first step could not be built ahead: why, and that the build order still builds it. */
const AheadFailed = ({ props }: { props: FichaPageProps }) => {
  const line = aheadFailedLine(props.d);
  return line ? (
    <p className="fl-fallo" role="status" data-adelanto="fallo">
      {line}
    </p>
  ) : null;
};

export const Llegando = ({ props }: { props: FichaPageProps }) => {
  const v = llegandoView(props.d);
  if (!v) return <AheadFailed props={props} />;
  const t = say();
  const head = [t.working(v.who), v.since ? t.since(props.fmt(v.since)) : null, v.usual].filter(Boolean).join(" · ");
  return (
    <section className="fl" aria-label={t.label} data-llegando={props.d.key}>
      <p className="fi-mono fl-head">
        <span className="fl-dot" aria-hidden />
        <span className="fl-head-t">{head}</span>
        {v.total > 0 && <span className="fl-n">{t.count(v.total)}</span>}
      </p>
      {v.searching && (
        <p className="fl-buscando">
          <b>{t.searching}</b> {v.searching}
        </p>
      )}
      {v.shown.length > 0 ? (
        <ul className="fl-list" aria-live="polite">
          {v.shown.map((f) => (
            <li key={`${f.at}-${f.line}`} className="fl-item">
              <span className="fl-line">{f.line}</span>
              <Source f={f} />
            </li>
          ))}
          {v.more > 0 && <li className="fl-more">{t.more(v.more)}</li>}
        </ul>
      ) : (
        !v.searching && <p className="fl-none">{t.none}</p>
      )}
    </section>
  );
};

/** One stop's findings, kept with its delivery (compact, sources as links); nothing when the stop has none. */
export const HallazgosDe = ({ props, stop }: { props: FichaPageProps; stop: PedidoStop }) => {
  const list = findingsOf(props.d, stop);
  if (!list.length) return null;
  const t = say();
  return (
    <section className="fl-kept" aria-label={t.kept} data-hallazgos={stop}>
      <h4 className="fi-mono fl-kept-t">
        {t.kept} <span className="fl-n">{t.count(list.length)}</span>
      </h4>
      <ul className="fl-kept-list">
        {list.map((f) => (
          <li key={`${f.at}-${f.line}`} className="fl-kept-item">
            <p className="fl-kept-line">{f.line}</p>
            <span className="fl-kept-meta">
              <Source f={f} />
              <span className="fi-mono">{t.by(workerName(f.by), props.fmt(f.at))}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};
