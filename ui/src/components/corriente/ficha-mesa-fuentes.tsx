// PLA-I102-3 (PLA-IDEA46): «De dónde sale», the sources column under his request on the idea's desk (ficha-mesa.tsx),
// and the numbers each part of the sheet cites. Sources come grouped (Tu pedido, En la app, Afuera, Del diseño), each
// «n · line»; a link opens in a new tab; a secondhand one says so. «+ Agregar una fuente» opens a small form. A cite
// chip opens its link, or marks its source in the column. Data: lib/ficha-fuentes.ts.
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { words } from "@/lib/i18n";
import { FICHA_FUENTES_WORDS } from "@/lib/ficha-fuentes-words";
import { canAddSource, citesOf, groupsOf, safeUrl, sourcesOf } from "@/lib/ficha-fuentes";
import type { PartKey } from "@/lib/ficha-mesa";
import type { FichaPageProps } from "./ficha-page";

const say = () => words(FICHA_FUENTES_WORDS);

// The source a cite chip marked, shared by the chips in the sheet and the column (siblings in ficha-mesa.tsx).
let marked: { key: string; n: number } | null = null;
const listeners = new Set<() => void>();
const mark = (key: string, n: number) => {
  marked = { key, n };
  listeners.forEach((l) => l());
  if (typeof document !== "undefined") document.querySelector(`[data-fuente="${n}"]`)?.scrollIntoView({ block: "nearest" });
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const useMarked = (key: string) => {
  const m = useSyncExternalStore(subscribe, () => marked, () => null);
  return m?.key === key ? m.n : null;
};

const AddForm = ({ props, done }: { props: FichaPageProps; done: () => void }) => {
  const t = say();
  const { acts, p, d } = props;
  const [line, setLine] = useState("");
  const [url, setUrl] = useState("");
  const busy = acts.busy === `pedido-${d.key}:fuente`;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!line.trim()) return;
    acts.fuente(p.slug, d.key, { line: line.trim(), ...(url.trim() ? { url: url.trim() } : {}) });
    done();
  };
  return (
    <form className="ff-form" onSubmit={submit}>
      <label className="ff-lab">
        <span className="fi-mono ff-lab-t">{t.line}</span>
        <input className="ff-in" value={line} maxLength={200} placeholder={t.linePh} onChange={(e) => setLine(e.target.value)} autoFocus data-control="fuente-que" />
      </label>
      <label className="ff-lab">
        <span className="fi-mono ff-lab-t">{t.url}</span>
        <input className="ff-in" type="url" inputMode="url" value={url} maxLength={500} placeholder="https://" onChange={(e) => setUrl(e.target.value)} data-control="fuente-enlace" />
      </label>
      <div className="ff-form-b">
        <button type="submit" className="fi-btn primary" disabled={busy || !line.trim()} data-control="fuente-agregar">
          {t.save}
        </button>
        <button type="button" className="fi-btn" onClick={done} data-control="fuente-cancelar">
          {t.cancel}
        </button>
      </div>
    </form>
  );
};

export const FuentesCol = ({ props }: { props: FichaPageProps }) => {
  const t = say();
  const { d } = props;
  const [adding, setAdding] = useState(false);
  const on = useMarked(d.key);
  if (d.sources === undefined) return null;
  const groups = groupsOf(d);
  const n = sourcesOf(d).length;
  return (
    <section className="ff" id="ficha-fuentes" aria-label={t.title}>
      <h4 className="fm-cap ff-head">
        <span className="ff-title">{t.title}</span>
        <span className="fi-mono ff-count">{t.count(n)}</span>
      </h4>
      <div className="ff-list">
        {!groups.length && <p className="fm-wait ff-none">{t.none}</p>}
        {groups.map((g) => (
          <div key={g.kind} className="ff-group">
            <h5 className="fi-mono ff-kind">{t.kinds[g.kind]}</h5>
            <ol className="ff-items">
              {g.items.map((s) => {
                const href = safeUrl(s.url);
                return (
                  <li key={s.n} className={`ff-item${on === s.n ? " on" : ""}`} data-fuente={s.n}>
                    <span className="fi-mono ff-n">{s.n}</span>
                    <span className="ff-line">
                      {href ? (
                        <a className="ff-a" href={href} target="_blank" rel="noreferrer noopener" data-control="fuente-enlace-abrir">
                          {s.line}
                        </a>
                      ) : (
                        s.line
                      )}
                      {s.secondhand && <span className="ff-second"> · {t.secondhand}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      {canAddSource(d) &&
        (adding ? (
          <AddForm props={props} done={() => setAdding(false)} />
        ) : (
          <button type="button" className="fi-btn ff-add" onClick={() => setAdding(true)} data-control="fuente-abrir">
            {t.add}
          </button>
        ))}
    </section>
  );
};

export const Cites = ({ props, part }: { props: FichaPageProps; part: PartKey }) => {
  const t = say();
  const { d } = props;
  const ns = citesOf(d, part);
  if (!ns.length) return null;
  const all = sourcesOf(d);
  return (
    <span className="ff-cites" aria-label={t.cites(ns.join(", "))}>
      {ns.map((n) => {
        const s = all.find((x) => x.n === n)!;
        const href = safeUrl(s.url);
        const title = t.cite(n, s.line);
        return href ? (
          <a key={n} className="fi-mono ff-cite" href={href} target="_blank" rel="noreferrer noopener" title={title} onClick={() => mark(d.key, n)} data-control="cita-enlace">
            {n}
          </a>
        ) : (
          <button key={n} type="button" className="fi-mono ff-cite" title={title} onClick={() => mark(d.key, n)} data-control="cita-fuente">
            {n}
          </button>
        );
      })}
    </span>
  );
};
