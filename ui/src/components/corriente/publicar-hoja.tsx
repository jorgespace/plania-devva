// Publicar as one big sheet (canvas «Publicar · la herramienta nueva», boards 1 to 3). The body of the sheet before
// the click: who will see it, the path the changes take, every step by what was asked (each with its sentence, the
// screens it touches, its tests and its photo, which opens large and steps through the others), the changes that came
// from outside Plania, and what is already in order. hojas.tsx keeps the sheet itself: the ship call, its waits,
// refusals and the after-publish watch. Pure logic and words: lib/publicar-hoja.ts.
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { DecisionRelease, OrgProject } from "@/lib/api";
import { linkTo } from "@/lib/corriente";
import { HOJAS_WORDS } from "@/lib/hojas-words";
import { words } from "@/lib/i18n";
import { noDeploy } from "@/lib/publicar";
import { publicarHojaWords, publishChecks, publishRoute, publishSheet, type HojaStep } from "@/lib/publicar-hoja";
import { FotoMini, Grande } from "./fotos-cambio";
import { HIcon } from "./hojas-parts";

const hostOf = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url.includes("://") ? url : `https://${url}`).host || null;
  } catch {
    return null;
  }
};

const Thumb = ({ s }: { s: HojaStep }) =>
  s.foto ? (
    <span className="hn-pub-thumb">
      <FotoMini f={s.foto} />
    </span>
  ) : (
    <span className="hn-pub-thumb none" aria-hidden>
      <HIcon name="check" size={15} />
    </span>
  );

/** Where the release is on its path: before the click, merging, the host deploying, or live (board 3). */
export type CaminoFase = "before" | "publishing" | "deploying" | "live";
const stopState = (key: "copy" | "main" | "live", phase: CaminoFase): "done" | "now" | "next" => {
  if (key === "copy") return "done";
  if (key === "main") return phase === "before" ? "next" : phase === "publishing" ? "now" : "done";
  return phase === "live" ? "done" : phase === "deploying" ? "now" : "next";
};

export function PublicarCamino({ r, phase }: { r: DecisionRelease; phase: CaminoFase }) {
  const route = publishRoute(r);
  return (
    <ol className="hn-inset hn-pub-route" aria-label={route.map((x) => x.title).join(" → ")} data-publish-route={phase}>
      {route.map((x, i) => {
        const st = stopState(x.key, phase);
        return (
          <li key={x.key} data-stop={x.key} data-state={st}>
            <span className={`hn-pub-stop ${st}`} aria-hidden>
              {st === "done" ? <HIcon name="check" size={14} /> : st === "now" ? <span className="hn-dot violet big" /> : i + 1}
            </span>
            <span className="hn-pub-stop-t">
              <b>{x.title}</b>
              <span>{x.sub}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** After the click: what went out, each step with its photo (board 3). */
export function PublicarSalio({ p, r }: { p: OrgProject; r: DecisionRelease }) {
  const sheet = publishSheet(r, p.tablero?.initiatives ?? []);
  return (
    <ul className="hn-pub-went" data-publish-went={sheet.steps.length + sheet.outside.length}>
      {sheet.steps.map((s) => (
        <li key={s.key}>
          <Thumb s={s} />
          <span className="hn-pub-item-t">
            <b>{s.title}</b>
            {s.where.length > 0 && <span>{s.where.join(", ")}</span>}
          </span>
        </li>
      ))}
      {sheet.outside.map((o) => (
        <li key={o.id}>
          <span className="hn-pub-item-t">
            <b>{o.title}</b>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PublicarCuerpo({ p, r, n, notes, phase = "before", onClose }: { p: OrgProject; r: DecisionRelease; n: number; notes?: ReactNode; phase?: CaminoFase; onClose: () => void }) {
  const w = publicarHojaWords();
  const sheet = publishSheet(r, p.tablero?.initiatives ?? []);
  const checks = publishChecks(r, sheet.steps);
  const items: ({ kind: "step"; id: string; s: HojaStep } | { kind: "outside"; id: string; title: string; reviewed: boolean })[] = [
    ...sheet.steps.map((s) => ({ kind: "step" as const, id: s.key, s })),
    ...sheet.outside.map((o) => ({ kind: "outside" as const, id: o.id, title: o.title, reviewed: o.reviewed })),
  ];
  const firstOutside = sheet.outside.find((o) => !o.reviewed);
  const [sel, setSel] = useState<string | null>(null);
  const [grande, setGrande] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const cur = items.find((x) => x.id === sel) ?? items[0];
  const fotos = sheet.steps.filter((s) => s.foto);
  const live = hostOf(r.deploy_host?.url);
  const lead = noDeploy(r) ? w.leadPlain(n) : w.lead(n, live ?? w.production);
  const pick = (id: string) => setSel(id);
  const at = cur ? items.indexOf(cur) + 1 : 0;
  const curFoto = cur?.kind === "step" ? cur.s.foto : null;
  const step = (d: 1 | -1) => {
    if (!curFoto || fotos.length < 2) return;
    const i = fotos.findIndex((s) => s.foto === curFoto);
    const next = fotos[(i + d + fotos.length) % fotos.length]!;
    setSel(next.key);
  };
  const close = () => {
    setGrande(false);
    const el = opener.current;
    requestAnimationFrame(() => el?.focus());
  };
  return (
    <>
      <p className="hn-txt hn-pub-lead">{lead}</p>
      <PublicarCamino r={r} phase={phase} />
      {notes}
      <div className="hn-pub-body">
        <section className="hn-pub-list" aria-label={w.whatGoes} data-publish-steps-list={items.length}>
          <span className="hn-cap">{w.whatGoes}</span>
          {sheet.groups.map((g) => (
            <div key={g.key} className="hn-pub-group" data-group={g.title ? "iniciativa" : "sueltos"}>
              <span className="hn-pub-group-t">{g.title ?? w.loose}</span>
              {g.steps.map((s) => (
                <button key={s.key} type="button" className="hn-pub-item" aria-pressed={cur?.id === s.key} onClick={() => pick(s.key)} data-publish-step={s.key}>
                  <Thumb s={s} />
                  <span className="hn-pub-item-t">
                    <b>{s.title}</b>
                    {s.where.length > 0 && <span>{s.where.join(", ")}</span>}
                  </span>
                </button>
              ))}
            </div>
          ))}
          {sheet.outside.length > 0 && (
            <div className="hn-pub-group" data-group="fuera">
              <span className="hn-pub-group-t">{w.outside}</span>
              {sheet.outside.map((o) => (
                <button key={o.id} type="button" className={`hn-pub-item${o.reviewed ? "" : " amber"}`} aria-pressed={cur?.id === o.id} onClick={() => pick(o.id)} data-publish-row={o.reviewed ? "outside" : "unreviewed"}>
                  <span className="hn-pub-item-t">
                    {!o.reviewed && <span className="hn-chip amber">{words(HOJAS_WORDS).unreviewedMark}</span>}
                    <b>{o.title}</b>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {cur && (
          <section className="hn-inset hn-pub-step" aria-live="polite" data-publish-shown={cur.id}>
            <span className={`hn-cap${cur.kind === "outside" && !cur.reviewed ? " amber" : ""}`}>{w.stepOf(at, items.length)}</span>
            <h3 className="hn-h3">{cur.kind === "step" ? cur.s.title : cur.title}</h3>
            {cur.kind === "step" && cur.s.frase && <p className="hn-txt">{cur.s.frase}</p>}
            {cur.kind === "outside" && <p className="hn-txt">{cur.reviewed ? w.outsideReviewed : w.outsideWhy}</p>}
            <div className="hn-pub-step-row">
              {cur.kind === "step" && cur.s.foto ? (
                <button
                  type="button"
                  className="hn-pub-photo"
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    setGrande(true);
                  }}
                  data-control="publicar-foto"
                >
                  <FotoMini f={cur.s.foto} />
                  <span className="hn-pub-photo-btn">
                                        {w.seeLarge}
                  </span>
                </button>
              ) : (
                <div className="hn-pub-photo none">
                  <p className="hn-txt">{cur.kind === "outside" ? w.outsideNoPhoto : cur.s.seVe === false ? w.noScreen : w.noPhoto}</p>
                </div>
              )}
              {cur.kind === "step" && (
                <dl className="hn-pub-facts">
                  {cur.s.where.length > 0 && (
                    <div>
                      <dt className="hn-cap">{w.whereSeen}</dt>
                      <dd>{cur.s.where.join(", ")}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="hn-cap">{w.tested}</dt>
                    <dd>{cur.s.tests ? w.testsLine(cur.s.tests.pass, cur.s.tests.total) : w.noTests}</dd>
                  </div>
                  <div>
                    <Link className="hn-link" to={linkTo({ slug: p.slug, ver: { kind: "paso", key: cur.s.key } })} onClick={onClose}>
                      {w.openStep}
                    </Link>
                  </div>
                  {cur.s.foto?.part && <p className="hn-note">{w.partMarked}</p>}
                </dl>
              )}
            </div>
          </section>
        )}
      </div>

      {checks.length > 0 && (
        <div className="hn-pub-checks" data-publish-checks={checks.length}>
          <span className="hn-cap">{firstOutside || r.open_checks > 0 || r.before > 0 || r.alerts ? w.toLook : w.inOrder}</span>
          <ul>
            {checks.map((c) => (
              <li key={c}>
                <HIcon name="check" size={13} />
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}

      {grande && curFoto && cur?.kind === "step" && (
        <Grande
          f={{ ...curFoto, step: { key: cur.s.key, title: cur.s.title, frase: cur.s.frase } }}
          pins={[]}
          onClose={close}
          caption={cur.s.frase}
          nav={fotos.length > 1 ? { at: w.photoOf(fotos.findIndex((s) => s.foto === curFoto) + 1, fotos.length), prev: w.prev, next: w.next, onPrev: () => step(-1), onNext: () => step(1) } : undefined}
        />
      )}
    </>
  );
}
