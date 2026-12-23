// PLA-I118-1 (PLA-IDEA53, canvas «Initiative pages redesign», Main board): an initiative wears the idea's frame
// (PLA-I117). This file holds what only an initiative draws in it:
//   - ObraLeft: the left column every page keeps: the name, who builds it and when he asked, his request with its
//     pictures, «Cómo va» (the rail, with the idea's stops folded in «De la idea al plan») and what he decided, read only
//     («Ver ›» opens Entendido: the build already uses those answers, so they are not changed here);
//   - ObraSheet: the Resumen's right column: El problema, Para quién, Avance (slot), Qué entra y qué no, Cómo se verá,
//     and «Preguntar a Taller» at its foot, which leaves his question on the initiative (a note Taller reads).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { words } from "@/lib/i18n";
import { FICHA_RESUMEN_WORDS } from "@/lib/ficha-resumen-words";
import { FICHA_MESA_WORDS } from "@/lib/ficha-mesa-words";
import { FICHA_HOJA_WORDS } from "@/lib/ficha-hoja-words";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { mesaOf, type SheetPart } from "@/lib/ficha-mesa";
import { chipOf, decisionsOf } from "@/lib/ficha-resumen";
import { seatName } from "@/lib/corriente";
import type { FichaPageProps } from "./ficha-page";
import { hideBroken } from "./ficha-page";
import { Icon, Rail } from "./ficha-riel";
import { Enlazado } from "./ficha-texto";

const say = () => words(FICHA_RESUMEN_WORDS);
/** The idea's sheet, read from the initiative; an older read without the idea's research still draws. */
const sheetOf = (d: FichaPageProps["d"]) => mesaOf({ ...d, research: d.research ?? { recommendation: null, options: [], unknown: [] } });

/** When he asked: his request's stop, else nothing. */
const askedAt = (props: FichaPageProps): string | null => {
  const at = props.d.stops.find((s) => s.stop === "buzon")?.at;
  return at ? props.fmt(at) : null;
};

export const ObraLeft = ({ props, title }: { props: FichaPageProps; title: string }) => {
  const { d, go, page, riel, compact } = props;
  const w = say();
  const t = words(FICHA_MESA_WORDS);
  const h = words(FICHA_HOJA_WORDS);
  const m = sheetOf(d);
  const decs = decisionsOf(d);
  const risk = d.plan?.risks?.[0] ?? null;
  const hasEntendido = riel.order.includes("entendido");
  return (
    <aside className="fh-left" data-obra-left>
      <div className="fh-id">
        {page !== "resumen" && (
          <button type="button" className="fh-link fh-back" onClick={() => go("resumen")} data-control="hoja-resumen">
            ‹ {h.back}
          </button>
        )}
        <h1 className="fh-title">{title}</h1>
        <span className="fh-by">{w.byline(seatName("taller"), askedAt(props))}</span>
      </div>
      <section className={`fh-src${page === "buzon" ? " on" : ""}`} aria-label={m.quote.from}>
        <span className="fi-mono fh-cap">{m.quote.from}</span>
        <blockquote className="fh-quote">
          <Enlazado text={t.quoted(m.quote.text)} />
        </blockquote>
        {m.quote.pictures.length > 0 && (
          <div className="fh-pics">
            {m.quote.pictures.slice(0, 4).map((x) => (
              <a key={x.id} href={x.url} target="_blank" rel="noreferrer" className="fh-pic" data-control="mesa-imagen">
                <img src={x.url} alt="" loading="lazy" onError={hideBroken} />
              </a>
            ))}
          </div>
        )}
        {riel.order.includes("buzon") && (
          <div className="fh-src-foot">
            {m.quote.images > 0 && <span className="fi-mono fh-n">{t.pictures(m.quote.images)}</span>}
            <button type="button" className="fh-link" onClick={() => go("buzon")} aria-current={page === "buzon" ? "page" : undefined} data-control="mesa-ver-pedido">
              {t.readAsked}
            </button>
          </div>
        )}
      </section>
      <section className="fh-como" aria-label={w.howGoes} data-como-va>
        <span className="fi-mono fh-cap">{w.howGoes}</span>
        <Rail riel={riel} page={page} go={go} compact={compact} />
      </section>
      <section className="fh-decs" aria-label={w.decided} data-decisiones>
        <div className="fh-cap-row">
          <span className="fi-mono fh-cap">{w.decided}</span>
          {hasEntendido && (
            <button type="button" className="fh-link" onClick={() => go("entendido")} data-control="resumen-ver-decisiones">
              {w.see}
            </button>
          )}
        </div>
        {decs.length === 0 && <p className="fh-muted">{w.noDecisions}</p>}
        {decs.length > 0 && (
          <ul className="fh-dec-list">
            {decs.map((x, i) => (
              <li key={i} className="fh-dec">
                <span className="fh-dec-a">
                  <Enlazado text={x.a} />
                </span>{" "}
                <span className="fh-dec-b">
                  <Enlazado text={x.b} />
                </span>
              </li>
            ))}
          </ul>
        )}
        {risk && (
          <p className="fh-risk">
            <b>{w.risk}</b> <Enlazado text={risk} />
          </p>
        )}
      </section>
    </aside>
  );
};

const SheetText = ({ part, props }: { part: SheetPart | undefined; props: FichaPageProps }) => {
  const t = words(FICHA_MESA_WORDS);
  if (!part || (!part.text && !part.frames?.length)) return null;
  return (
    <section className="fm-part" data-parte={part.key}>
      <h4 className="fi-mono fm-cap">
        <span className="fm-cap-t">{part.label}</span>
        {props.riel.order.includes(part.stop) && (
          <button type="button" className="fm-see" onClick={() => props.go(part.stop)} data-control={`obra-ver-${part.key}`}>
            {t.readStop(words(FICHA_RIEL_WORDS).stops[part.stop])}
          </button>
        )}
      </h4>
      {part.text && (
        <p className="fm-txt">
          <Enlazado text={part.text} />
        </p>
      )}
      {!!part.frames?.length && (
        <div className="fm-frames">
          {part.frames.map((f) => (
            <button key={f.id} type="button" className="fm-frame" title={f.name} onClick={() => props.go("diseno")} data-control="obra-marco">
              <img src={f.url} alt={f.name} loading="lazy" onError={hideBroken} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
};

/** «Preguntar a Taller»: one field; what he writes stays on the initiative as his note. */
const PreguntarTaller = ({ props }: { props: FichaPageProps }) => {
  const w = say();
  const { p, d, acts } = props;
  const key = d.built?.key ?? d.key;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const busy = acts.busy === `note-${key}`;
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  return (
    <>
      <button type="button" className="fm-see fh-asklink" aria-expanded={open} aria-controls={`fh-ask-${key}`} onClick={() => setOpen(!open)} data-control="obra-preguntar">
        {open ? w.askTallerClose : `${w.askTaller} ›`}
      </button>
      {open && (
        <form
          id={`fh-ask-${key}`}
          className="fh-glass fh-panel fh-ask"
          aria-label={w.askTaller}
          onSubmit={(e) => {
            e.preventDefault();
            const q = text.trim();
            if (!q) return;
            acts.note(p.slug, key, q);
            setText("");
            setOpen(false);
          }}
        >
          <textarea ref={box} className="fh-ask-t" rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label={w.askTaller} />
          <p className="fh-muted">{w.askTallerHint}</p>
          <button type="submit" className="fi-btn primary" disabled={busy || !text.trim()} data-control="obra-preguntar-enviar">
            {w.askTallerSend}
          </button>
        </form>
      )}
    </>
  );
};

/** The Resumen's right column. avance is the ring the Resumen draws. */
export const ObraSheet = ({ props, avance, prevision }: { props: FichaPageProps; avance: ReactNode; prevision: ReactNode }) => {
  const w = say();
  const { d, riel, go } = props;
  const m = sheetOf(d);
  const part = (k: SheetPart["key"]) => m.sheet.find((x) => x.key === k);
  const out = part("inout")?.inout?.out ?? null;
  return (
    <article className="fh-right fm-sheet" aria-label={w.building}>
      <SheetText part={part("problem")} props={props} />
      <SheetText part={part("who")} props={props} />
      {avance}
      <section className="fm-part" data-parte="inout">
        <h4 className="fi-mono fm-cap">
          <span className="fm-cap-t">{w.inout}</span>
          <button type="button" className="fm-see" onClick={() => go("construccion")} data-control="resumen-construccion">
            {w.toObra}
          </button>
        </h4>
        {prevision}
        <span className="fi-mono fm-io-t in">{w.goesIn}</span>
        <div className="fr-steps-list">
          {riel.steps.map((s) => {
            const c = chipOf(s.icon);
            return (
              <button key={s.key} type="button" className="fr-step" onClick={() => go(s.id)} data-paso={s.key} data-tone={c.tone}>
                <span className="fr-ic-box">
                  <Icon icon={s.icon} />
                </span>
                <span className="fr-step-name">{s.name}</span>
                <span className={`fi-chip ${c.tone} fr-chip`}>{c.label}</span>
              </button>
            );
          })}
        </div>
        {out && (
          <>
            <span className="fi-mono fm-io-t out">{w.staysOut}</span>
            <p className="fm-txt">
              <Enlazado text={out} />
            </p>
          </>
        )}
      </section>
      <SheetText part={part("look")} props={props} />
      <PreguntarTaller props={props} />
    </article>
  );
};
